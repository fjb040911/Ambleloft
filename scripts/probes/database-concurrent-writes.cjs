// Opt-in load probe. Run one scenario per process for comparable RSS peaks:
// node scripts/probes/database-concurrent-writes.cjs baseline|normal|load|burst|soak|gib
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {DatabaseSync} = require('node:sqlite');
const {setTimeout: delay} = require('node:timers/promises');
const {Database} = require('../../electron/database.cjs');

const cases = {
  baseline: {writers:1, ticks:32, bytes:32768},
  normal: {writers:8, ticks:32, bytes:32768},
  load: {writers:32, ticks:64, bytes:32768},
  burst: {writers:64, ticks:8, bytes:262144},
  soak: {writers:16, ticks:240, bytes:32768, interval:250},
  gib: {writers:32, ticks:512, bytes:32768, interval:100},
  mixed: {writers:12, ticks:140, bytes:32768, interval:200},
};
function distribution(times) {
  const sorted = [...times].sort((a,b)=>a-b);
  const at = p => Number(sorted[Math.ceil(sorted.length*p)-1]?.toFixed(2));
  return {count:times.length,p50:at(.5),p95:at(.95),p99:at(.99),max:at(1)};
}
function block(runId,tick,kind,size) {
  const seed = runId+'/'+tick+'/'+kind;
  const header = seed+' 归属😀 ';
  const token = crypto.createHash('sha256').update(seed).digest('hex');
  const remaining = size-Buffer.byteLength(header);
  return header+token.repeat(Math.ceil(remaining/token.length)).slice(0,remaining);
}
const sha = text => crypto.createHash('sha256').update(text).digest('hex');
const size = file => fs.statSync(file,{throwIfNoEntry:false})?.size||0;
async function runLoad(db, scenario, prefix) {
  const {writers,ticks,bytes,interval=0}=cases[scenario];
  const write=[],read=[],terminal=[],manifest=[];
  let retries=0,highCrossings=0,pressured=false,queuePeak=0,peakWal=0,peakRss=process.memoryUsage.rss();
  const unsubscribe=db.subscribePressure((high,pending)=>{
    queuePeak=Math.max(queuePeak,pending);
    if(high&&!pressured)highCrossings++;
    pressured=high;
  });
  function sample() {peakWal=Math.max(peakWal,size(db.file+'-wal'));peakRss=Math.max(peakRss,process.memoryUsage.rss());}
  const timer=setInterval(sample,100),start=performance.now();
  async function save(method,args,options) {
    for(;;){
      try{return await db.call(method,args,options);}
      catch(error){
        if(error.code!=='DATABASE_BACKPRESSURE'||error.oversized)throw error;
        retries++;
        await db.waitForWrites(); // retry the same unacknowledged update
      }
    }
  }
  async function writer(index) {
    const id=prefix+'-'+index,run={id,status:'running',messages:[],tools:[]};
    const items=[];
    for(let tick=0;tick<ticks;tick++){
      const group=Math.floor(tick/4),turnKey='user-'+group;
      if(tick%4===0){
        run.messages.push({id:turnKey,role:'user',text:id+'/'+turnKey},
          {id:'answer-'+group,role:'assistant',turnKey,text:'',status:'streaming'});
        run.tools.push({id:'tool-'+group,type:'commandExecution',turnKey,detail:'',status:'running'});
      }
      const message=run.messages.at(-1),tool=run.tools.at(-1);
      message.text+=block(id,tick,'answer',bytes);
      tool.detail+=block(id,tick,'output',bytes);
      const last=tick%4===3;
      if(last){message.status=tool.status='completed';items.push({turnKey,answer:sha(message.text),output:sha(tool.detail)});}
      const hints=new Map([[id,new Set([['messages',message.id],['tools',tool.id],['messages',turnKey]].map(k=>JSON.stringify(k)))]]);
      const began=performance.now();
      await save('saveRunUpdates',[run],{hints});
      write.push(performance.now()-began);
      if(last){
        const offset=message.text.length-180,beginRead=performance.now();
        const page=await db.call('readToolText',{id,toolId:tool.id,offset,limit:180});
        read.push(performance.now()-beginRead);
        assert.equal(page.text,tool.detail.slice(offset));
      }
      if(interval)await delay(interval);
    }
    const beginCommit=performance.now();
    run.status='completed';run.terminalTurnId=items.at(-1).turnKey;
    await save('commitTurn',{runs:[run],runId:id,turnId:run.terminalTurnId,partial:true});
    terminal.push(performance.now()-beginCommit);
    manifest.push({id,items,bytes});
  }
  try{
    const results=await Promise.allSettled(Array.from({length:writers},(_,i)=>writer(i)));
    for(const result of results)if(result.status==='rejected')throw result.reason;
    const elapsedMs=performance.now()-start;sample();
    return {manifest,summary:{scenario,writers,ticks,bytesPerField:bytes,interval,elapsedMs,
      logicalMiB:writers*ticks*bytes*2/2**20,writeMs:distribution(write),readMs:distribution(read),
      commitMs:distribution(terminal),queuePeakMiB:queuePeak/2**20,highCrossings,retries,
      peakWalMiB:peakWal/2**20,peakRssMiB:peakRss/2**20,dbMiB:size(db.file)/2**20}};
  }finally{clearInterval(timer);unsubscribe();}
}
async function verify(db,manifest){
  const conversations=new Set();
  let fields=0;
  for(const {id,items,bytes} of manifest){
    const r=await db.call('readRun',{id});
    assert.equal(r?.id,id);assert.equal(r.status,'completed');assert.equal(r.terminalTurnId,items.at(-1).turnKey);
    assert.ok(r.conversationId&&!conversations.has(r.conversationId));conversations.add(r.conversationId);
    assert.equal(r.messages.length,items.length*2);assert.equal(r.tools.length,items.length);
    for(const [i,expected] of items.entries()){
      const [user,answer]=r.messages.slice(2*i,2*i+2),tool=r.tools[i];
      assert.equal(user.id,expected.turnKey);assert.equal(user.text,id+'/'+expected.turnKey);
      assert.equal(answer.id,'answer-'+i);assert.equal(tool.id,'tool-'+i);
      for(const item of [answer,tool]){assert.equal(item.turnKey,expected.turnKey);assert.equal(item.status,'completed');}
      for(const [name,text,digest] of [['answer',answer.text,expected.answer],['output',tool.detail,expected.output]]){
        const hash=crypto.createHash('sha256');
        for(let tick=4*i;tick<4*i+4;tick++)hash.update(block(id,tick,name,bytes));
        assert.equal(hash.digest('hex'),digest);assert.equal(sha(text),digest);fields++;
      }
    }
  }
  const conn=new DatabaseSync(db.file,{readOnly:true});
  try{
    assert.deepEqual(conn.prepare('PRAGMA integrity_check').all().map(r=>r.integrity_check),['ok']);
    assert.deepEqual(conn.prepare('PRAGMA foreign_key_check').all(),[]);
  }finally{conn.close();}
  return {runs:manifest.length,hashedFields:fields,integrity:'ok',foreignKeyViolations:0};
}
async function main(){
  const scenario=process.argv[2];assert.ok(Object.hasOwn(cases,scenario),'Choose '+Object.keys(cases).join(', '));
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'amble-db-stress-'));
  let db=new Database(directory);
  try{
    await db.call('readRuntimeRuns');
    const {summary,manifest}=await runLoad(db,scenario,crypto.randomUUID());
    await db.close();db=new Database(directory);
    console.log(JSON.stringify({...summary,reopened:await verify(db,manifest)}));
  }finally{await db.close();fs.rmSync(directory,{recursive:true,force:true});}
}
module.exports={runLoad,verify};
if(require.main===module)main().catch(error=>{console.error(error);process.exitCode=1;});
