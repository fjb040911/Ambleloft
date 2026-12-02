// Compare the same host progress writes on a fresh profile, then with completed task history.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Database}=require('../../electron/database.cjs');
const {runLoad}=require('./database-concurrent-writes.cjs');
async function main(){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'amble-progress-index-'));
  const db=new Database(dir),results=[];
  try{
    await db.call('readRuntimeRuns');
    const host={status:'running',activity:{phase:'responding',reasoning:''}};
    const key='workforce.spaces.v1',value={spaces:[],plans:[],documents:[],requests:[{id:'room',participants:[],host}]};
    async function measure(label,change){
      const samples=[];
      for(let i=0;i<12;i++){
        if(change)host.activity.reasoning+='进度';
        const t=performance.now();
        await db.call('writeSetting',{key,value});
        samples.push({wallMs:performance.now()-t,indexMs:db.lastTimings.databaseIndexMs||0});
      }
      results.push({label,samples});
    }
    await measure('empty-progress',true);
    await runLoad(db,'burst','index-probe');
    await db.waitForWrites();
    await measure('64-completed-progress',true);
    await measure('64-completed-identical',false);
    console.log(JSON.stringify(results));
  }finally{await db.close();fs.rmSync(dir,{recursive:true,force:true});}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
