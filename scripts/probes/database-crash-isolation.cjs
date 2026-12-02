// Kill only a child spawned by this probe, in its own fresh profile.
// node scripts/probes/database-crash-isolation.cjs
const {fork}=require('node:child_process');
const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict');
const {Database}=require('../../electron/database.cjs');
const count=40;
function fields(i){
  const seed='durable/'+i+' 归属😀 ';
  return {initial:seed.repeat(1400),message:(i+'/message/').repeat(17000),tool:(i+'/tool/').repeat(25000)};
}
async function write(directory){
  const db=new Database(directory);
  try{
    const runs=Array.from({length:count},(_,i)=>{const {initial}=fields(i);return {id:'crash-'+i,status:'running',messages:[{id:'answer',role:'assistant',text:initial}],tools:[{id:'tool',detail:initial}]};});
    await Promise.all(runs.map(r=>db.call('saveRunUpdates',[r])));
    process.send({baseline:count});
    await Promise.all(runs.map(async(r,i)=>{
      const value=fields(i);
      r.messages[0].text+=value.message;
      r.tools[0].detail+=value.tool;
      r.status='completed';
      await db.call('saveRunUpdates',[r]);
      process.send({committed:i});
    }));
  }finally{await db.close();}
}
async function probe(){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'amble-crash-test-'));
  const acknowledged=new Set();let baseline=0,db;
  const child=fork(__filename,['child',directory],{stdio:['ignore','ignore','inherit','ipc']});
  try{
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{child.kill('SIGKILL');reject(Error('Crash test timeout'));},30000);
      child.on('message',msg=>{
        if(msg.baseline)baseline=msg.baseline;
        if(msg.committed!==undefined){
          acknowledged.add(msg.committed);
          if(acknowledged.size===1)child.kill('SIGKILL');
        }
      });
      child.on('error',reject);
      child.on('exit',(code,signal)=>{clearTimeout(timer);if(signal==='SIGKILL')resolve();else reject(Error('Unexpected child exit: '+code));});
    });
    assert.equal(baseline,count);
    const walBytes=fs.statSync(path.join(directory,'atelier.sqlite-wal')).size;
    db=new Database(directory);let fullyUpdated=0;
    for(let i=0;i<count;i++){
      const {initial,message,tool}=fields(i),run=await db.call('readRun',{id:'crash-'+i});
      assert.equal(run.id,'crash-'+i);
      const updated=run.status==='completed';
      if(!updated)assert.equal(run.status,'running');
      if(acknowledged.has(i))assert.ok(updated,'Lost confirmed update');
      assert.equal(run.messages[0].text,updated?initial+message:initial);
      assert.equal(run.tools[0].detail,updated?initial+tool:initial);
      if(updated)fullyUpdated++;
    }
    const raw=new DatabaseSync(db.file,{readOnly:true});
    try{
      assert.deepEqual(raw.prepare('PRAGMA integrity_check').all().map(r=>r.integrity_check),['ok']);
      assert.deepEqual(raw.prepare('PRAGMA foreign_key_check').all(),[]);
    }finally{raw.close();}
    assert.ok(fullyUpdated>0&&fullyUpdated<count,'Test did not interrupt the batch');
    console.log(JSON.stringify({baseline,acknowledgedUpdates:acknowledged.size,fullyUpdated,originalOnly:count-fullyUpdated,walBytes,integrity:'ok',foreignKeyViolations:0}));
  }finally{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');await db?.close();fs.rmSync(directory,{recursive:true,force:true});}
}
(process.argv[2]==='child'?write(process.argv[3]):probe()).catch(error=>{console.error(error);process.exitCode=1;});
