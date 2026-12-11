const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {Database}=require('../electron/database.cjs');
const {pageRun,summary}=require('../electron/history-pages.cjs');
const {cold}=require('../electron/task-history.cjs');

async function fixture(t){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'amble-schema-'));
  const db=new Database(dir);
  t.after(async()=>{await db.close();await fs.rm(dir,{recursive:true,force:true});});
  return db;
}
test('navigation and paged trace replay keep completed history out of the mutable store',async t=>{
  const db=await fixture(t),text='多语言😀'.repeat(9000);
  const run={id:'task',status:'completed',messages:[],tools:[]};
  for(let i=0;i<40;i++){
    const turnKey='u'+i;
    run.messages.push({id:turnKey,role:'user',text:turnKey},{id:'a'+i,role:'assistant',phase:'final_answer',text:'answer'});
    for(let j=0;j<32;j++)run.tools.push({id:i+'-'+j,turnKey,order:j,type:'commandExecution',status:'completed',detail:j===0?text:'tool'});
  }
  await db.call('saveRuns',[run]);
  const [task]=await db.readTaskNavigation();
  assert.equal(summary(task).id,'task');
  const page=pageRun(task);
  assert.equal(page.totalTurns,40);assert.equal(page.turnOffset,10);assert.equal(page.messages.length,60);
  assert.equal(page.tools.length,0);assert.equal(page.messages[0].historyTrace.count,32);
  assert.equal(pageRun(task,page.historyBefore).messages.length,20);
  const input={id:run.id,turnId:'u10'};
  const first=await db.call('readHistoryTraces',input);
  assert.equal(first.tools.length,30);assert.equal(first.tools[0].detail,text.slice(-2048));
  const next=await db.call('readHistoryTraces',{...input,cursor:first.cursor});
  assert.deepEqual(next.tools.map(v=>v.id),['10-30','10-31']);assert.equal(next.cursor,null);
  assert.ok(cold.has(task));assert.equal(db.textCache.stats().loads,0);
  task.title='changed';await db.call('saveRunUpdates',[task]);
  const restored=await db.call('readRun',{id:task.id});
  assert.deepEqual(restored.tools,run.tools);assert.deepEqual(restored.messages,run.messages);
});

test('failed upgrade rolls back version, preserves Unicode chunks and validates its backup',async t=>{
  const db=await fixture(t),text='中文😀'.repeat(9000);
  await db.call('saveRuns',[{id:'legacy',messages:[{id:'u',role:'user',text}]}]);
  await db.close();
  const sql=new DatabaseSync(db.file);
  sql.exec('DROP TABLE migration_journal; PRAGMA user_version=17; DROP VIEW execution_traces; CREATE VIEW execution_traces AS SELECT 1');
  const before=sql.prepare('SELECT hex(text) AS bytes FROM run_text_chunks ORDER BY seq').all();
  async function open(){const other=new Database(path.dirname(db.file));try{await other.call('ready');}finally{await other.close().catch(()=>{});}}
  await assert.rejects(open(),/对象冲突/);
  assert.equal(sql.prepare('PRAGMA user_version').get().user_version,17);
  sql.exec('DROP VIEW execution_traces');
  await open();
  assert.deepEqual(sql.prepare('SELECT hex(text) AS bytes FROM run_text_chunks ORDER BY seq').all(),before);
  const backup=sql.prepare('SELECT backup FROM migration_journal WHERE target=18').get().backup;
  const copy=new DatabaseSync(backup,{readOnly:true});
  try{assert.equal(copy.prepare('PRAGMA user_version').get().user_version,17);assert.deepEqual(copy.prepare('SELECT hex(text) AS bytes FROM run_text_chunks ORDER BY seq').all(),before);}
  finally{copy.close();sql.close();}
});

test('confirmed cleanup is scoped to the exact preview, preserves exclusive ownership and replays the receipt',async t=>{
  const db=await fixture(t),day=86400000,now=Date.now(),body='旧记录😀'.repeat(9000);
  function run(id,age){
    const finishedAt=new Date(now-age*day).toISOString();
    return {id,status:'completed',archivedAt:finishedAt,createdAt:finishedAt,updatedAt:finishedAt,messages:[
      {id:'u',role:'user',text:body,timing:{outcome:'completed',finishedAt}},
      {id:'r',role:'assistant',kind:'reasoning',text:body},
      {id:'a',role:'assistant',phase:'final_answer',text:body}],
      tools:[{id:'t',type:'commandExecution',status:'completed',order:3,turnKey:'u',detail:body}]};
  }
  const old=run('old',61),recent=run('recent',59),stale=run('stale',61);
  await db.call('saveRuns',[old,recent,stale]);
  const sql=new DatabaseSync(db.file);
  try{
    const {scan}=require('../electron/trace-maintenance.cjs');
    const exact=scan(sql,[],now-day);
    assert.equal(exact.candidates.length,0);
    const preview=await db.call('previewTraceCleanup',{ownerId:1});
    assert.equal(preview.count,4);
    assert.deepEqual((await db.call('readRun',{id:'old'})).tools,old.tools);
    await assert.rejects(db.call('executeTraceCleanup',{token:preview.token}),/确认/);
    await assert.rejects(db.call('executeTraceCleanup',{token:preview.token,ownerId:2,confirmed:true}),/失效/);
    stale.archivedAt=null;await db.call('saveRunUpdates',[stale]);
    const commit={token:preview.token,ownerId:1,confirmed:true};
    sql.exec("CREATE TRIGGER injected_failure BEFORE DELETE ON run_texts BEGIN SELECT RAISE(ABORT,'disk full'); END");
    await assert.rejects(db.call('executeTraceCleanup',commit),/disk full/);
    assert.deepEqual((await db.call('readRun',{id:'old'})).tools,old.tools);
    sql.exec('DROP TRIGGER injected_failure');
    const receipt=await db.call('executeTraceCleanup',commit);
    assert.equal(receipt.count,2);assert.equal(receipt.skipped,1);
    assert.equal((await db.call('executeTraceCleanup',commit)).bytes,receipt.bytes);
    const result=await db.call('readRun',{id:'old'});
    assert.equal(result.tools[0].historyCleared,true);assert.equal(result.messages[1].reasoningCleared,true);
    assert.deepEqual(result.messages[0],old.messages[0]);assert.deepEqual(result.messages[2],old.messages[2]);
    for(const run of [recent,stale])assert.deepEqual((await db.call('readRun',{id:run.id})).tools,run.tools);
  }finally{sql.close();}
});

test('unsequenced legacy commands and reasoning page by original position without loading a closed turn',async t=>{
  const db=await fixture(t);
  const messages=[{id:'u',role:'user',text:'user'},{id:'r2',role:'assistant',kind:'reasoning',text:'first'},{id:'r1',role:'assistant',kind:'reasoning',text:'second'},{id:'a',role:'assistant',text:'legacy final'}];
  const tools=['t2','t1'].map(id=>({id,type:'commandExecution',turnKey:'u',status:'completed',detail:id}));
  await db.call('saveRuns',[{id:'old',status:'completed',messages,tools}]);
  const [run]=await db.readTaskNavigation(),page=pageRun(run);
  assert.deepEqual(page.messages.map(m=>m.id),['u','a']);assert.equal(page.tools.length,0);
  const input={id:'old',turnId:'u',limit:2};
  const first=await db.call('readHistoryTraces',input),next=await db.call('readHistoryTraces',{...input,cursor:first.cursor});
  assert.deepEqual(first.messages.map(m=>m.id),['r2','r1']);assert.deepEqual(next.tools.map(t=>t.id),['t2','t1']);
  assert.ok(cold.has(run));assert.equal(next.cursor,null);
});

test('schema 0 with legacy settings is backed up and current-schema structural damage blocks writes',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'amble-legacy-zero-')),file=path.join(dir,'atelier.sqlite');
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  let sql=new DatabaseSync(file);
  sql.exec(`CREATE TABLE settings(key TEXT PRIMARY KEY,data TEXT NOT NULL);
    INSERT INTO settings VALUES('opaque','{"legacy":true}');`);sql.close();
  const migrated=new Database(dir);
  try{
    assert.deepEqual(await migrated.call('readSetting',{key:'opaque'}),{legacy:true});
    const report=await migrated.call('migrationReport');
    assert.equal(report.source,0);assert.equal(report.target,18);assert.equal(report.has_backup,1);
  }finally{await migrated.close();}
  sql=new DatabaseSync(file);sql.exec('DROP TABLE input_mutations');sql.close();
  const broken=new Database(dir);
  try{await assert.rejects(broken.call('ready'),/结构/);}finally{await broken.close().catch(()=>{});}
  sql=new DatabaseSync(file,{readOnly:true});
  try{assert.equal(sql.prepare("SELECT name FROM sqlite_schema WHERE name='input_mutations'").get(),undefined);}
  finally{sql.close();}
});

test('insufficient space stops preflight before writing a backup or switching the version',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'amble-low-space-')),file=path.join(dir,'atelier.sqlite');
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const sql=new DatabaseSync(file);
  try{
    sql.exec('CREATE TABLE settings(key TEXT PRIMARY KEY,data TEXT NOT NULL);PRAGMA user_version=10');
    t.mock.method(require('node:fs'),'statfsSync',()=>({bavail:0,bsize:4096}));
    assert.throws(()=>require('../electron/storage-schema.cjs').preflight(sql,file),/磁盘空间不足/);
    assert.equal(sql.prepare('PRAGMA user_version').get().user_version,10);
    assert.deepEqual(await fs.readdir(dir),['atelier.sqlite']);
  }finally{sql.close();}
});

test('an existing writer blocks the upgrade and the untouched profile can upgrade once the lock is released',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'amble-writer-lock-')),file=path.join(dir,'atelier.sqlite');
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const writer=new DatabaseSync(file);
  writer.exec("PRAGMA journal_mode=WAL; CREATE TABLE settings(key TEXT PRIMARY KEY,data TEXT NOT NULL); PRAGMA user_version=10; BEGIN IMMEDIATE");
  try{
    const blocked=new Database(dir);
    try{await assert.rejects(blocked.call('ready'),/locked|busy/i);}finally{await blocked.close().catch(()=>{});}
    assert.equal(writer.prepare('PRAGMA user_version').get().user_version,10);
  }finally{writer.exec('ROLLBACK');writer.close();}
  const migrated=new Database(dir);
  try{assert.equal((await migrated.call('ready')).schemaVersion,18);}finally{await migrated.close();}
});

test('cleanup checkpoints a partial turn, stays paused across reopen and rejects stale batch requests',async t=>{
  const db=await fixture(t),past='2022-01-01T00:00:00Z',body='同一正文😀'.repeat(2200);
  const run={id:'batch',status:'completed',archivedAt:past,messages:[],tools:[]};
  for(let n=0;n<3;n++){
    const turnKey='u'+n;
    run.messages.push({id:turnKey,role:'user',timing:{outcome:'completed',finishedAt:past},text:body},
      {id:'a'+n,role:'assistant',phase:'final_answer',text:body});
    for(let i=0;i<35;i++)run.tools.push({id:n+'-'+i,turnKey,type:'commandExecution',status:'completed',detail:body});
  }
  await db.call('saveRuns',[run]);
  const {token}=await db.call('previewTraceCleanup',{ownerId:7}),confirm={token,confirmed:true,ownerId:7};
  const first=await db.call('executeTraceCleanup',confirm);
  assert.equal(first.count,32);assert.equal(first.position,0);
  assert.equal((await db.call('executeTraceCleanup',confirm)).count,32);
  const paused=await db.call('controlTraceCleanup',{token,action:'pause'});
  await db.close();
  const reopened=new Database(path.dirname(db.file));
  try{
    assert.deepEqual(await reopened.call('traceCleanupStatus'),paused);
    assert.equal((await reopened.call('stepTraceCleanup',{token,sequence:paused.sequence})).count,32);
    const resumed=await reopened.call('controlTraceCleanup',{token,action:'resume'});
    assert.equal((await reopened.call('stepTraceCleanup',{token,sequence:first.sequence})).count,32);
    const second=await reopened.call('stepTraceCleanup',{token,sequence:resumed.sequence});
    assert.equal(second.count,64);assert.equal(second.position,1);
    const sql=new DatabaseSync(db.file);
    try{
      sql.prepare("UPDATE run_items SET data=json_set(data,'$.status','failed') WHERE collection='tools' AND item_key='1-33'").run();
      sql.exec("CREATE TRIGGER stop_batch BEFORE DELETE ON run_texts BEGIN SELECT RAISE(ABORT,'disk full'); END");
      await assert.rejects(reopened.call('stepTraceCleanup',{token,sequence:second.sequence}),/disk full/);
      assert.equal((await reopened.call('traceCleanupStatus')).count,64);
      sql.exec('DROP TRIGGER stop_batch');
    }finally{sql.close();}
    let job=second;
    while(job.status==='running')job=await reopened.call('stepTraceCleanup',{token,sequence:job.sequence});
    assert.equal(job.count,99);assert.equal(job.turns,2);assert.equal(job.skipped,1);
    const final=await reopened.call('executeTraceCleanup',confirm);
    assert.deepEqual(final,{...job,updates:[]});
    const saved=await reopened.call('readRun',{id:run.id});
    assert.deepEqual(saved.messages,run.messages);
    assert.equal(saved.tools.filter(tool=>tool.historyCleared).length,99);
    assert.equal(saved.tools.find(tool=>tool.id==='1-33').detail,body);
  }finally{await reopened.close();}
});

test('legacy embedded arrays, duplicate IDs and anchorless pages retain their physical order and bodies',async t=>{
  const db=await fixture(t);
  await db.call('saveRuns',[{id:'embedded',status:'completed'},{id:'orphan',status:'completed'}]);
  const sql=new DatabaseSync(db.file),text='中文😀'.repeat(4200);
  const messages=[{id:'u',role:'user',text:'1'},{id:'same',role:'assistant',text},
    {id:'u',role:'user',text:'2'},{id:'same',role:'assistant',text:text+'2'}];
  try{
    const set=sql.prepare("UPDATE runs SET data=json_set(data,'$.messages',json(?)) WHERE id=?");
    set.run(JSON.stringify(messages),'embedded');
    set.run(JSON.stringify(messages.map((m,i)=>({...m,id:'m'+i,role:'assistant'}))),'orphan');
  }finally{sql.close();}
  const runs=await db.readTaskNavigation({recover:true});
  const legacy=runs.find(r=>r.id==='embedded'),orphan=runs.find(r=>r.id==='orphan');
  const latest=pageRun(legacy,undefined,1),earlier=pageRun(legacy,latest.historyBefore,1);
  assert.deepEqual([...earlier.messages,...latest.messages].map(m=>m.text),messages.map(m=>m.text.slice(-8192)));
  assert.ok(latest.messages[1].historyItemKey);
  const last=pageRun(orphan,undefined,2),prev=pageRun(orphan,last.historyBefore,2);
  assert.deepEqual([...prev.messages,...last.messages].map(m=>m.id),['m0','m1','m2','m3']);
  assert.ok(cold.has(legacy)&&cold.has(orphan));
  assert.deepEqual((await db.call('readRun',{id:'embedded'})).messages,messages);
  assert.equal(legacy.messages.length,4);
  legacy.title='renamed';await db.call('saveRunUpdates',[legacy]);
  assert.deepEqual((await db.call('readRun',{id:'embedded'})).messages,messages);
});

test('a single large mixed-order legacy turn opens folded and replays complete original positions across trace pages',async t=>{
  const db=await fixture(t),turnKey='u',messages=[{id:turnKey,role:'user',text:'prompt'}],tools=[];
  for(let i=0;i<57;i++){
    messages.push({id:'r'+i,role:'assistant',kind:'reasoning',text:'reason '+i,...(i%3?{}:{order:55-i})});
    tools.push({id:'t'+i,type:'commandExecution',status:'completed',turnKey,detail:'tool '+i,...(i%2?{order:i}:{})});
  }
  messages.splice(7,0,{id:'update',role:'assistant',phase:'commentary',text:'update'});
  messages.push({id:'a',role:'assistant',text:'answer'});
  await db.call('saveRuns',[{id:'large',status:'completed',messages,tools}]);
  const [run]=await db.readTaskNavigation(),page=pageRun(run);
  assert.deepEqual(page.messages.map(m=>m.id),['u','update','a']);assert.equal(page.tools.length,0);
  const trace=page.messages[0].historyTrace;
  assert.equal(trace.count,114);assert.equal(trace.anchorKey,'u');
  const seen={messages:page.messages.slice(1),tools:[]};
  let cursor;
  do{
    const part=await db.call('readHistoryTraces',{id:'large',turnId:turnKey,anchorKey:trace.anchorKey,limit:13,cursor});
    assert.ok(part.messages.length+part.tools.length<=13);
    seen.messages.push(...part.messages);seen.tools.push(...part.tools);cursor=part.cursor;
  }while(cursor);
  function replay(ms,ts,projected){
    let index=0;const entries=[];
    for(const m of ms){
      if(m.id==='a')continue;
      entries.push([m.id,m.order??index+(m.historyHiddenBefore||0),m.text]);
      if(!m.historyDeferred)index++;
    }
    for(const [i,tool] of ts.entries())entries.push([tool.id,tool.order??(projected?tool.historyToolOrder:ms.length+i),tool.detail]);
    return entries.sort((a,b)=>a[1]-b[1]);
  }
  seen.messages.sort((a,b)=>a.historyPosition-b.historyPosition);seen.tools.sort((a,b)=>a.historyPosition-b.historyPosition);
  assert.deepEqual(replay(seen.messages,seen.tools,true),replay(messages.slice(1),tools,false));
  assert.ok(cold.has(run));
});

test('review evidence fingerprint streams the original JSON serialization including nested UTF-16 bodies',async t=>{
  const db=await fixture(t),body='跨块😀\ud800'.repeat(5500);
  const run={id:'review',messages:[{id:'u',role:'user',text:body}],tools:[{id:'agent',type:'analysis',nativeActivity:[{id:'log',text:body}]}],
    fileChanges:[{turnKey:'u',files:[{path:'a'}]}],workEvidence:[{id:'proof'}]};
  await db.call('saveRuns',[run]);
  const sql=new DatabaseSync(db.file,{readOnly:true});
  try{
    const {messages,tools,fileChanges,workEvidence}=run;
    const expected=require('node:crypto').createHash('sha256').update(JSON.stringify({messages,tools,fileChanges,workEvidence})).digest('hex');
    assert.equal(require('../electron/run-text-store.cjs').reviewFingerprint(sql,run.id,workEvidence),expected);
  }finally{sql.close();}
});

test('recovery retains superseded embedded questions without resurrecting them after deleting authoritative rows',async t=>{
  const db=await fixture(t);
  await db.call('saveRuns',[{id:'shadow',status:'running',messages:[{id:'u',role:'user'}],questions:[{id:'active'}]}]);
  const sql=new DatabaseSync(db.file);
  try{
    const superseded=[{id:'old',prompt:'旧问题😀'}];
    sql.prepare("UPDATE runs SET data=json_set(data,'$.questions',json(?)) WHERE id='shadow'").run(JSON.stringify(superseded));
    const [run]=await db.readTaskNavigation({recover:true});
    assert.ok(cold.has(run));assert.deepEqual(pageRun(run).questions,[]);
    const archive=sql.prepare("SELECT data FROM settings WHERE key GLOB 'storage.legacyShadow.*'").all();
    assert.deepEqual(archive.map(row=>JSON.parse(row.data)),[{runId:'shadow',collection:'questions',items:superseded}]);
    await db.readTaskNavigation({recover:true});
    assert.deepEqual(sql.prepare("SELECT data FROM settings WHERE key GLOB 'storage.legacyShadow.*'").all(),archive);
  }finally{sql.close();}
});

test('reused prompt IDs keep positional reasoning separate and replay linked tools only on the last matching prompt',async t=>{
  const db=await fixture(t);
  await db.call('saveRuns',[{id:'dup',status:'completed'}]);
  const sql=new DatabaseSync(db.file);
  try{
    const messages=[0,1].flatMap(i=>[{id:'u',role:'user',text:String(i)},...Array.from({length:35},(_,j)=>({id:i+'r'+j,role:'assistant',kind:'reasoning',text:'r'+j})),{id:'a',role:'assistant',text:'answer'+i}]);
    const tools=Array.from({length:39},(_,j)=>({id:'t'+j,turnKey:'u',type:'commandExecution',status:'completed',detail:'d'+j}));
    sql.prepare("UPDATE runs SET data=json_set(data,'$.messages',json(?),'$.tools',json(?)) WHERE id='dup'").run(JSON.stringify(messages),JSON.stringify(tools));
  }finally{sql.close();}
  const [run]=await db.readTaskNavigation(),page=pageRun(run);
  const anchors=page.messages.filter(m=>m.role==='user').map(m=>m.historyTrace);
  assert.deepEqual(anchors.map(a=>a.count),[35,74]);
  for(const [i,anchor] of anchors.entries()){
    const detail=await db.call('readHistoryTraces',{id:'dup',turnId:'u',anchorKey:anchor.anchorKey,limit:100});
    assert.equal(detail.tools.length,i?39:0);assert.equal(detail.messages.length,35);
  }
  assert.ok(cold.has(run));
});

test('active window preserves old input, historical pages and physical ids through hinted writes',async t=>{
  const db=await fixture(t),live=require('../electron/active-history.cjs');
  const context=require('../electron/conversation-context.cjs');
  const {resumeInputContext}=require('../electron/resume-input-context.cjs');
  const original='旧工具😀'.repeat(5000);
  await db.call('saveRuns',[{id:'scope',status:'completed',threadId:'thread',workerContextCursor:{threadId:'thread',messageId:'u1'},
    messages:[{id:'u1',role:'user',text:'初始要求'},{id:'r',role:'assistant',text:'',inputRecord:{state:'pending',questions:[{label:'选哪一项？'}]}},
      {id:'u2',role:'user',text:'继续',timing:{outcome:'completed'}},{id:'a2',role:'assistant',phase:'final_answer',text:'既有结论'}],
    tools:[{id:'shared',type:'commandExecution',turnKey:'u1',detail:original,status:'completed'}]}]);
  const [run]=await db.readTaskNavigation();
  const item={id:'supplement',runId:'scope',source:'user',text:'旧输入',state:'queued'};
  for(const state of ['queued','delivered','queued'])await db.call('recordHistoricalInput',{runId:run.id,item,turnKey:'u1',state,order:1});
  assert.ok(live.receipt(run,item.id,{delivered:true}));assert.ok(cold.has(run));
  const dbRun=await db.call('readRun',{id:run.id});
  assert.deepEqual(dbRun.messages.map(m=>m.id===dbRun.messages[2].id?m.userInputId:m.id),['u1','r','supplement','u2','a2']);
  live.begin(db,run);run.status='running';
  run.messages.push({id:'new',role:'user',text:'继续'});assert.equal(run.messages.length,1);
  assert.ok(context.snapshot(run,'new').history.some(m=>m.text==='既有结论'));
  assert.ok(context.workerHandoff(run,'new').history.some(m=>m.text==='旧输入'));
  assert.equal(await resumeInputContext(run,[],'new'),'');
  run.tools.push({id:'shared',type:'commandExecution',turnKey:'new',detail:'新工具',status:'running'});
  await db.call('saveRunUpdates',[run]);
  const current=pageRun(run,undefined,1);
  assert.equal(current.totalTurns,3);
  const key=current.tools[0].historyItemKey;assert.ok(key&&key!=='shared');
  run.tools[0].detail='已完成';
  await db.call('saveRunUpdates',[run],{hints:new Map([[run.id,new Set([JSON.stringify(['tools','shared'])])]])});
  assert.equal(live.lookup(run,'tools','shared').detail,original);
  assert.equal((await db.call('readToolText',{id:run.id,toolId:key})).text,'已完成');
  assert.equal(pageRun(run,'new',1).messages[0].id,'u2');
  assert.equal(live.diagnostics(run).messages[0].id,'u2');
  const full=live.fullView(run);assert.equal(full.tools.length,2);
  const acceptance=require('../core/workforce/acceptance.cjs');
  assert.equal(acceptance.rawResultHash(run),acceptance.rawResultHash(full));
  db.releaseRun(run);assert.equal(acceptance.rawResultHash(run),acceptance.rawResultHash(full));assert.ok(cold.has(run));
});

test('active resume keeps an unresolved historical native question across a bare continue',async t=>{
  const db=await fixture(t),live=require('../electron/active-history.cjs');
  await db.call('saveRuns',[{id:'q',messages:[{id:'u',role:'user',text:'旧要求'},{id:'r',role:'assistant',inputRecord:{state:'pending',questions:[{label:'要导出哪个项目'}]}}]}]);
  const [run]=await db.readTaskNavigation();live.begin(db,run);
  run.messages.push({id:'current',role:'user',text:'请继续'});
  const resume=require('../electron/resume-input-context.cjs').resumeInputContext;
  assert.match(await resume(run,[],'current'),/要导出哪个项目/);
  run.messages[0].text='导出项目 A';assert.equal(await resume(run,[],'current'),'');
});
