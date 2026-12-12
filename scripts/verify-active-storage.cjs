// New temp profile for every sample. A separate process seeds the database so
// fixture generation does not contribute to the execution process's peak RSS.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const {DatabaseSync}=require('node:sqlite');
const {createHash}=require('node:crypto');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const size=2048;
async function waitFor(check){
  const end=Date.now()+15000;
  while(!check()){if(Date.now()>end)throw Error('timed out waiting for task');await new Promise(r=>setTimeout(r,5));}
}
function originalHash(db){
  const h=createHash('sha256');
  for(const table of ['run_items','run_texts','run_text_chunks']){
    for(const row of db.prepare("SELECT * FROM "+table+" WHERE run_id='long' AND item_key LIKE 'old-%' ORDER BY rowid").iterate()){
      for(const value of Object.values(row))h.update(ArrayBuffer.isView(value)?value:JSON.stringify(value));
    }
  }
  return h.digest('hex');
}
async function child(mode,code,dir){
  const {Database}=require(path.join(code,'electron/database.cjs')),db=new Database(dir);
  if(mode==='seed'){
    try{
      const messages=[],tools=[];
      for(let i=0;i<size;i++){
        const turnKey='old-u'+i;
        messages.push({id:turnKey,role:'user',text:'需求 '+i},{id:'old-a'+i,role:'assistant',phase:'final_answer',text:'答复 '+i});
        tools.push({id:'old-t'+i,turnKey,order:1,type:'commandExecution',status:'completed',detail:('编译 '+i+' 😀').repeat(1350)});
      }
      await db.call('saveRuns',[{id:'long',threadId:'thread',status:'completed',providerId:'fixture',model:'m',baseUrl:'http://127.0.0.1',title:'隔离长会话',messages,tools}]);
      const source=new DatabaseSync(db.file,{readOnly:true});
      try{fs.writeFileSync(path.join(dir,'original.sha256'),originalHash(source));}finally{source.close();}
    }finally{await db.close();}
    return;
  }
  const {AgentRuntime}=require(path.join(code,'electron/agent-runtime.cjs'));
  let hooks,resumed=false,responses=[];
  const runtime=new AgentRuntime({database:db,directory:dir,workspace:{read:async()=>({projects:[],tasks:[]})},
    provider:{secret:async()=>({id:'fixture',model:'m',baseUrl:'http://127.0.0.1',executable:process.execPath})},
    publishChanges(){},rpcFactory:opts=>{hooks=opts;return {close(){},send(value){responses.push(value);},async call(method){
      if(method==='thread/resume'){resumed=true;return {thread:{id:'thread'}};}
      if(method==='turn/start'){setImmediate(()=>opts.notification({method:'turn/started',params:{threadId:'thread',turn:{id:'live-turn'}}}));return {turn:{id:'live-turn'}};}
      return {};
    }};}});
  const sql=new DatabaseSync(db.file,{readOnly:true});
  try{
    await runtime.init();global.gc();
    const before=fs.readFileSync(path.join(dir,'original.sha256'),'utf8');
    const base=process.memoryUsage();let peakHeap=base.heapUsed;
    function sample(){peakHeap=Math.max(peakHeap,process.memoryUsage().heapUsed);}
    const start=performance.now();
    const view=await runtime.start({runId:'long',prompt:'继续核对工具结果'});sample();
    await waitFor(()=>{const run=runtime.runs.find(r=>r.id==='long');if(run?.status==='failed')throw Error(run.error||'启动失败');return runtime.active?.run?.turnId==='live-turn';});
    const admitted=performance.now(),ctx=runtime.active,turnKey=ctx.turnKey;
    assert.equal(ctx.run.threadId,'thread');assert.equal(resumed,true);
    const notify=(method,params)=>hooks.notification({method,params:{...params,threadId:'thread',turnId:'live-turn'}});
    notify('item/started',{item:{type:'commandExecution',id:'cmd',command:'echo fixture',status:'inProgress'}});
    hooks.request({id:42,method:'item/commandExecution/requestApproval',params:{command:'echo fixture'}});
    assert.equal(ctx.run.status,'waiting');sample();
    runtime.approve({runId:'long',approvalId:'42',decision:'accept'});
    assert.deepEqual(responses.find(r=>r.id===42).result,{decision:'accept'});
    notify('item/completed',{item:{type:'commandExecution',id:'cmd',command:'echo fixture',aggregatedOutput:'fixture output',status:'completed',exitCode:0}});
    notify('item/completed',{item:{type:'agentMessage',id:'answer',text:'完成 😀',phase:'final_answer'}});
    await runtime.flushPendingWrites();sample();
    const status=ctx.run.status;
    const activeMs=performance.now()-admitted;
    const peakRSSKiB=process.resourceUsage().maxRSS;
    const result={turns:size,residentMessages:ctx.run.messages.length,residentTools:ctx.run.tools.length,returnedMessages:view.messages.length,returnedTools:view.tools.length,startMs:admitted-start,eventsAndFlushMs:activeMs,
      peakRSSMiB:peakRSSKiB/1024,baseRSSMiB:base.rss/1048576,sampledPeakHeapMiB:peakHeap/1048576,heapIncreaseMiB:(peakHeap-base.heapUsed)/1048576};
    assert.equal(status,'running');
    const command=JSON.parse(sql.prepare("SELECT data FROM run_items WHERE item_key='cmd'").get().data);
    assert.equal(command.status,'completed');assert.match(command.detail,/fixture output/);
    assert.equal(command.turnKey,turnKey);
    assert.equal(JSON.parse(sql.prepare("SELECT data FROM run_items WHERE item_key='answer'").get().data).text,'完成 😀');
    if(mode==='crash'){
      hooks.request({id:43,method:'item/commandExecution/requestApproval',params:{command:'waiting at crash'}});
      await runtime.flushPendingWrites();
      assert.equal(JSON.parse(sql.prepare("SELECT data FROM runs WHERE id='long'").get().data).status,'waiting');
      assert.equal(sql.prepare("SELECT count(*) AS n FROM run_items WHERE run_id='long' AND collection='approvals'").get().n,1);
      fs.writeFileSync(path.join(dir,'expected.json'),JSON.stringify({before,turnKey}));
      process.kill(process.pid,'SIGKILL');return;
    }
    const finishStart=performance.now();
    await runtime.finish(ctx,'completed');await runtime.flushPendingWrites();sample();
    result.finishMs=performance.now()-finishStart;
    result.peakThroughCommitRSSMiB=process.resourceUsage().maxRSS/1024;
    result.peakThroughCommitSampledHeapMiB=peakHeap/1048576;
    assert.equal(originalHash(sql),before);
    assert.equal(sql.prepare("SELECT count(*) AS n FROM turn_records WHERE task_id='long'").get().n,size+1);
    console.log(JSON.stringify(result));
  }finally{sql.close();await runtime.shutdown();await db.close();}
}
function launch(mode,code,dir){return spawnSync(process.execPath,['--expose-gc',__filename,mode,code,dir],{encoding:'utf8',timeout:120000});}
async function main(){
  if(['seed','sample','crash'].includes(process.argv[2]))return child(...process.argv.slice(2));
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'amble-active-')),seed=path.join(dir,'seed');fs.mkdirSync(seed);
  try{
    let r=launch('seed',root,seed);assert.equal(r.status,0,r.stderr);
    const codes=process.argv[2]?{before:path.resolve(process.argv[2]),after:root}:{after:root},samples={};
    for(let i=0;i<5;i++)for(const [label,code] of (i%2?Object.entries(codes).reverse():Object.entries(codes))){
      const profile=path.join(dir,label+i);fs.cpSync(seed,profile,{recursive:true});r=launch('sample',code,profile);assert.equal(r.status,0,r.stderr);
      (samples[label]??=[]).push(JSON.parse(r.stdout));
    }
    const profile=path.join(dir,'crash');fs.cpSync(seed,profile,{recursive:true});r=launch('crash',root,profile);
    assert.ifError(r.error);
    if(process.platform==='win32')assert.equal(r.status,1,r.stderr);
    else assert.equal(r.signal,'SIGKILL',r.stderr);
    const expected=JSON.parse(fs.readFileSync(path.join(profile,'expected.json')));
    const db=new(require('../electron/database.cjs').Database)(profile);
    try{
      const [run]=await db.readTaskNavigation({recover:true});assert.equal(run.status,'interrupted');
      const sql=new DatabaseSync(db.file,{readOnly:true});
      try{
        assert.equal(originalHash(sql),expected.before);
        assert.equal(sql.prepare("SELECT count(*) AS n FROM run_items WHERE collection='approvals'").get().n,0);
        assert.equal(sql.prepare('SELECT status FROM turn_records WHERE id=?').get(expected.turnKey).status,'interrupted');
        assert.equal(sql.prepare('PRAGMA integrity_check').get().integrity_check,'ok');assert.equal(sql.prepare('PRAGMA foreign_key_check').get(),undefined);
      }finally{sql.close();}
    }finally{await db.close();}
    console.log(JSON.stringify({platform:process.platform,arch:process.arch,node:process.version,
      fixture:{turns:size,messages:size*2,tools:size,originalHash:expected.before,sqliteBytes:fs.statSync(path.join(seed,'atelier.sqlite')).size},
      samples,recovery:'SIGKILL while approval pending; history hash, interrupted timing, integrity and foreign keys verified'},null,2));
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
