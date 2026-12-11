// Generate the input with the old application's real database writer. Each
// timing sample starts in a fresh process with its own copy of the same DB.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),count=1200;
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function fixture(id,status){
  const messages=[],tools=[],text='正文😀\ud800'.repeat(2800);
  for(let i=0;i<count;i++){
    const turnKey='u'+i;
    messages.push({id:turnKey,role:'user',text:'prompt'+i,timing:{startedAt:'2024-01-01'}},
      {id:'r'+i,role:'assistant',kind:'reasoning',text:'trace'+i,...(i%2?{order:i%7}:{})},
      {id:'a'+i,role:'assistant',text:i===count-1?text:'reply'+i});
    tools.push({id:'t'+i,turnKey,type:'commandExecution',status:'completed',order:i%7,detail:'output'+i});
  }
  tools.push({id:'worker',turnKey:'u1199',type:'analysis',status:status==='running'?'waiting':'completed',detail:text});
  return {id,status,messages,tools,modelChange:status==='running'?{state:'configured'}:undefined,
    approvals:[{id:'approval'}],questions:status==='running'?[{id:'question'}]:[]};
}
async function cleanupSample(db){
  const finishedAt='2024-01-01T00:00:00Z',body='trace 😀'.repeat(1300),id='cleanup-timing';
  const run={id,status:'completed',archivedAt:finishedAt,messages:[
    {id:'u',role:'user',text:body,timing:{outcome:'completed',finishedAt}},
    {id:'a',role:'assistant',phase:'final_answer',text:body}],
    tools:Array.from({length:257},(_,i)=>({id:'t'+i,turnKey:'u',type:'commandExecution',status:'completed',detail:body}))};
  await db.call('saveRunUpdates',[run]);
  const start=performance.now(),preview=await db.call('previewTraceCleanup',{ownerId:1}),confirmed=performance.now();
  assert.equal(preview.count,257);
  const input={ownerId:1,token:preview.token,confirmed:true};
  let job=await db.call('executeTraceCleanup',input);
  const first=performance.now(),batchMs=[first-confirmed];
  while(job.status==='running'){
    const before=performance.now();
    job=await db.call('stepTraceCleanup',{token:preview.token,sequence:job.sequence});
    batchMs.push(performance.now()-before);
  }
  const end=performance.now();
  assert.equal(job.count,257);assert.equal(job.skipped,0);
  const persisted=await db.call('readRun',{id});
  assert.deepEqual(persisted.messages,run.messages);assert.equal(persisted.tools.filter(t=>t.historyCleared).length,257);
  assert.equal((await db.call('executeTraceCleanup',input)).bytes,job.bytes);
  return {previewMs:confirmed-start,committedMs:end-confirmed,batchMs,logicalBytes:job.bytes};
}
async function sample(code,dir,modern){
  const {Database}=require(path.join(code,'electron/database.cjs'));
  const {AgentRuntime}=require(path.join(code,'electron/agent-runtime.cjs'));
  const {pageRun}=require(path.join(code,'electron/history-pages.cjs'));
  const db=new Database(dir);
  try{
    await db.call('ready');global.gc();
    const heap=process.memoryUsage().heapUsed,start=performance.now();
    const runtime=new AgentRuntime({database:db,directory:dir});
    runtime.chatInputs={pause:runId=>db.call('chatInput',{action:'pause',runId})};
    await runtime.init();
    const recovered=performance.now(),run=runtime.runs.find(r=>r.id==='idle');
    const page=modern?await db.call('readHistoryPage',{id:run.id,limit:2}):pageRun(run,undefined,2);
    const opened=performance.now();global.gc();
    const retained=process.memoryUsage().heapUsed-heap;
    const recoveredTask=runtime.runs.find(r=>r.id==='recover');
    const cold=modern?require(path.join(code,'electron/task-history.cjs')).cold:null;
    if(modern)assert.ok(cold.has(recoveredTask)&&cold.has(run));
    const order=[],ids=[];
    let window=page;
    while(true){
      order.unshift(...window.messages.map(m=>m.id));ids.unshift(...window.tools.map(t=>t.id));
      if(!window.historyBefore)break;
      window=modern?await db.call('readHistoryPage',{id:run.id,before:window.historyBefore,limit:100}):pageRun(run,window.historyBefore,100);
    }
    const idle=fixture('idle','completed');
    assert.deepEqual(order,idle.messages.map(m=>m.id));
    assert.deepEqual(ids,idle.tools.map(t=>t.id));
    const expected=fixture('recover','running');
    expected.messages.at(-3).timing.outcome='interrupted';expected.tools.at(-1).status='interrupted';
    const saved=await db.call('readRun',{id:'recover'});
    assert.equal(hash(saved.messages),hash(expected.messages));assert.equal(hash(saved.tools),hash(expected.tools));
    assert.equal(saved.status,'interrupted');assert.deepEqual(saved.questions,[]);assert.deepEqual(saved.approvals,[]);
    assert.equal(saved.modelChange.state,'failed');assert.equal((await db.call('chatInput',{action:'snapshot',runId:'recover'})).policy.paused,true);
    const stable=await db.call('readRun',{id:'idle'});
    assert.equal(hash(stable.messages),hash(idle.messages));assert.equal(hash(stable.tools),hash(idle.tools));
    assert.deepEqual(stable.approvals,idle.approvals);
    const sql=new DatabaseSync(db.file,{readOnly:true});
    try{
      assert.equal(sql.prepare('SELECT result FROM input_mutations WHERE run_id=?').get('recover').result,'{"state":"UNKNOWN"}');
      assert.equal(sql.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
      assert.equal(sql.prepare('PRAGMA foreign_key_check').get(),undefined);
    }finally{sql.close();}
    const cleanup=fs.existsSync(path.join(code,'electron/trace-maintenance.cjs'))?await cleanupSample(db):null;
    return {cleanup,initMs:recovered-start,pageMs:opened-recovered,throughPageMs:opened-start,heapDelta:retained,
      pageMessages:page.messages.length,pageTools:page.tools.length,orderHash:hash([order,ids]),recoverBodyHash:hash([saved.messages,saved.tools])};
  }finally{await db.close();}
}
async function main(){
  if(process.argv[2]==='sample'){console.log(JSON.stringify(await sample(process.argv[3],process.argv[4],process.argv[5]==='after')));return;}
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'amble-recovery-ab-'));
  try{
    const old=path.join(temp,'old'),seed=path.join(temp,'seed');fs.mkdirSync(old);fs.mkdirSync(seed);
    const archive=spawnSync('git',['archive','6766a88','electron','core'],{cwd:root,maxBuffer:64e6});
    assert.equal(archive.status,0);assert.equal(spawnSync('tar',['-xf','-','-C',old],{input:archive.stdout}).status,0);
    fs.symlinkSync(path.join(root,'node_modules'),path.join(old,'node_modules'),'junction');
    const db=new(require(path.join(old,'electron/database.cjs')).Database)(seed);
    try{await db.call('saveRuns',[fixture('idle','completed'),fixture('recover','running')]);}finally{await db.close();}
    const sql=new DatabaseSync(path.join(seed,'atelier.sqlite'));
    assert.equal(sql.prepare('PRAGMA user_version').get().user_version,17);
    sql.prepare('INSERT INTO input_mutations VALUES(?,?,?,?,?)').run('recover','submit','mutation','revision','{"state":"UNKNOWN"}');sql.close();
    let baseline=process.argv[2]?path.resolve(process.argv[2]):old;
    let baselineSHA256;
    if(baseline.endsWith('.asar')){
      const asar=require('@electron/asar'),file=baseline;
      baselineSHA256=createHash('sha256').update(fs.readFileSync(file)).digest('hex');
      baseline=path.join(temp,'candidate');
      for(const entry of asar.listPackage(file)){
        const name=entry.replace(/^[/\\]/,'');
        if(!/^(electron|core)[/\\]/.test(name)||asar.statFile(file,name).files)continue;
        const target=path.join(baseline,name);
        fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,asar.extractFile(file,name));
      }
      fs.copyFileSync(path.join(path.dirname(file),'tools','plan-server.cjs'),path.join(baseline,'electron','plan-server.cjs'));
      fs.symlinkSync(path.join(root,'node_modules'),path.join(baseline,'node_modules'),'junction');
    }
    const output={baselineSHA256,node:process.version,platform:process.platform,turnsPerRun:count,source:'6766a88',baseline:process.argv[2]?'pre-followup candidate/workspace':'6766a88',before:[],after:[]};
    for(let i=0;i<7;i++)for(const mode of i%2?['after','before']:['before','after']){
      const dir=path.join(temp,mode+i);fs.cpSync(seed,dir,{recursive:true});
      const code=mode==='after'?root:baseline;
      const child=spawnSync(process.execPath,['--expose-gc',__filename,'sample',code,dir,mode],{encoding:'utf8'});
      assert.equal(child.status,0,child.stderr);output[mode].push(JSON.parse(child.stdout));
    }
    console.log(JSON.stringify(output,null,2));
  }finally{fs.rmSync(temp,{recursive:true,force:true});}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
