// Native Codex startup regression, without a remote model or real user data.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {setTimeout: delay} = require('node:timers/promises');
const {DatabaseSync} = require('node:sqlite');
const {CodexRPC, findCodex} = require('../electron/codex-rpc.cjs');
const {ENGINE_VERSION, prepareEngineHome} = require('../electron/engine.cjs');

const fixtureReply = 'ENGINE-HISTORY-FIXTURE-8127';
function stream(res) {
  const response = {id:randomUUID(),object:'response',status:'in_progress',output:[]};
  const item = {id:randomUUID(),type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:fixtureReply}]};
  let seq=0;
  res.writeHead(200,{'content-type':'text/event-stream'});
  const send=(type,data)=>res.write(`event: ${type}\ndata: ${JSON.stringify({type,sequence_number:seq++,...data})}\n\n`);
  send('response.created',{response});
  send('response.output_item.added',{output_index:0,item});
  send('response.output_item.done',{output_index:0,item});
  send('response.completed',{response:{...response,status:'completed',output:[item]}});
  res.end();
}
async function until(predicate,label,timeout=45000) {
  const end=Date.now()+timeout;
  while(Date.now()<end){const value=predicate();if(value)return value;await delay(50);}
  throw Error(`Timeout: ${label}`);
}
function checkDatabases(home) {
  const db=new DatabaseSync(path.join(home,'state_5.sqlite'),{readOnly:true});
  try {
    assert.equal(db.prepare('PRAGMA quick_check').get().quick_check,'ok');
    const migrations=db.prepare('SELECT version,success FROM _sqlx_migrations ORDER BY version').all();
    assert.ok(migrations.length>0&&migrations.every(row=>row.success===1));
    assert.equal(new Set(migrations.map(row=>row.version)).size,migrations.length);
    return {migrations:migrations.length};
  } finally {db.close();}
}

async function main(rounds,parallel,previous) {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'amble-engine-cold-'));
  const engine=await findCodex();
  const server=http.createServer(async(req,res)=>{
    if(req.method==='GET'){res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({object:'list',data:[{id:'fixture',object:'model'}]}));return;}
    for await(const _ of req){};stream(res);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const config={baseUrl:`http://127.0.0.1:${server.address().port}/v1`,model:'fixture',protocol:'responses'};
  const make=(exe,home,cwd)=>{
    const completed=[];
    const rpc=new CodexRPC({executable:exe,config,home,cwd,notification:event=>{if(event.method==='turn/completed')completed.push(event.params.turn);},request(){},exit(){}});
    return {rpc,completed};
  };
  async function start(client,cwd,raw,threadId) {
    const {rpc}=client,params={clientInfo:{name:'amble_cold_regression',version:'1.0.0'}};
    // Raw mode deliberately tests independent native processes, without the
    // Ambleloft per-home handshake lock. Host mode tests the production path.
    if(raw){rpc.start();await rpc.callRaw('initialize',params,45000);}
    else await rpc.call('initialize',params,45000);
    rpc.send({method:'initialized',params:{}});
    const reply=await rpc.call(threadId?'thread/resume':'thread/start',{model:'fixture',modelProvider:'atelier',cwd,sandbox:'read-only',approvalPolicy:'on-request',...(threadId?{threadId}:{})},45000);
    const thread=structuredClone(reply.thread);rpc.releaseResult(reply);assert.ok(thread.id);return thread;
  }
  async function turn(client,threadId,text) {
    const reply=await client.rpc.call('turn/start',{threadId,input:[{type:'text',text}]},45000);
    const id=reply.turn.id;client.rpc.releaseResult(reply);
    const done=await until(()=>client.completed.find(t=>t.id===id),'fixture turn');assert.equal(done.status,'completed',JSON.stringify(done));
  }
  async function concurrent(exe,home,cwd,raw,count,threads) {
    const clients=Array.from({length:count},()=>make(exe,home,cwd));
    try {
      const results=await Promise.allSettled(clients.map(async(client,i)=>{
        const thread=await start(client,cwd,raw,threads?.[i]);
        if(threads){assert.equal(thread.id,threads[i]);assert.ok(JSON.stringify(thread).includes(fixtureReply),'old turn missing after migration');}
        await turn(client,thread.id,threads?'Post-upgrade fixture turn':'Cold-start fixture turn');
        return thread.id;
      }));
      const errors=results.flatMap((result,index)=>result.status==='rejected'?[{index,error:result.reason.message,stderr:clients[index].rpc.tail}]:[]);
      assert.deepEqual(errors,[]);return results.map(r=>r.value);
    }finally{await Promise.allSettled(clients.map(c=>c.rpc.close()));}
  }
  try {
    for(let i=0;i<rounds;i++){
      const cwd=path.join(root,`cold-${i}`);await fs.mkdir(cwd);const home=await prepareEngineHome(cwd);
      const raw=i%2===0,started=performance.now();
      await concurrent(engine,home,cwd,raw,parallel);
      const db=checkDatabases(home);
      // Reopen immediately after process exit, with the same initialized DB.
      await concurrent(engine,home,cwd,raw,2);
      console.log(JSON.stringify({scenario:'cold-and-reopen',round:i+1,mode:raw?'native':'host',parallel,migrations:db.migrations,ms:Math.round(performance.now()-started)}));
    }
    if(previous){
      const cwd=path.join(root,'old-history');await fs.mkdir(cwd);const home=await prepareEngineHome(cwd);
      const threadIds=[];
      // Seed real persisted old-engine turns, intentionally one at a time.
      for(let i=0;i<parallel;i++){
        const client=make(previous,home,cwd);
        try{const thread=await start(client,cwd,false);threadIds.push(thread.id);await turn(client,thread.id,`Original history ${i}`);}finally{await client.rpc.close();}
      }
      const before=checkDatabases(home);
      await concurrent(engine,home,cwd,true,parallel,threadIds);
      const after=checkDatabases(home);assert.ok(after.migrations>=before.migrations);
      console.log(JSON.stringify({scenario:'old-history-concurrent-migration',threads:threadIds.length,before,after}));
    }
    console.log(JSON.stringify({result:'PASS',engine:ENGINE_VERSION,rounds,parallel,oldHistory:!!previous}));
  }finally{
    server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
    await fs.rm(root,{recursive:true,force:true,maxRetries:8,retryDelay:100});
  }
}
const rounds=Number(process.argv[2]||4),parallel=Number(process.argv[3]||4),previous=process.argv[4]?path.resolve(process.argv[4]):undefined;
assert.ok(Number.isSafeInteger(rounds)&&rounds>=1&&rounds<=30);
assert.ok(Number.isSafeInteger(parallel)&&parallel>=2&&parallel<=8);
main(rounds,parallel,previous).catch(error=>{console.error(error);process.exitCode=1;});
