// Same SQLite fixture, new process per sample. OS file cache is uncontrolled.
const {spawnSync}=require('node:child_process');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const root=path.resolve(__dirname,'..');
async function seed(db,count){
  const turns=Math.min(1000,count/2);
  for(let task=0;task<count/(turns*2);task++){
    const run={id:'task'+task,status:'completed',messages:[],tools:[]};
    for(let i=0;i<turns;i++){
      const turnKey='u'+i;
      run.messages.push({id:turnKey,role:'user',text:'任务 '+i},{id:'a'+i,role:'assistant',phase:'final_answer',text:'结果 😀 '+i});
      run.tools.push({id:'t'+i,type:'commandExecution',status:'completed',turnKey,order:2,detail:'output '.repeat(80)});
    }
    await db.call('saveRunUpdates',[run]);
  }
}
async function sample(mode,dir,count,codeRoot){
  const {Database}=require(path.join(codeRoot,'electron/database.cjs'));
  const {pageRun}=require(path.join(codeRoot,'electron/history-pages.cjs'));
  const start=performance.now(),db=new Database(dir);
  try{
    await db.call('ready');
    if(mode==='migrate')return;
    if(mode==='seed')return await seed(db,count);
    global.gc();
    const base=process.memoryUsage().heapUsed,started=performance.now();
    const runs=mode==='navigation'?await db.readTaskNavigation():await db.call('readRuntimeRuns');
    const loaded=performance.now();
    const page=mode==='navigation'?await db.call('readHistoryPage',{id:runs[0].id,generation:'00000000-0000-4000-8000-000000000000'}):pageRun(runs[0]);
    const opened=performance.now();
    global.gc();
    return {readyMs:started-start,loadMs:loaded-started,firstPageMs:opened-loaded,throughPageMs:opened-start,
      heapDelta:process.memoryUsage().heapUsed-base,ipcBytes:Buffer.byteLength(JSON.stringify(page)),toolsInPage:page.tools.length};
  }finally{await db.close();}
}
async function main(){
  const [mode,dir,size,codeRoot]=process.argv.slice(2);
  if(mode){console.log(JSON.stringify(await sample(mode,dir,Number(size),codeRoot)||{}));return;}
  const old=await fs.mkdtemp(path.join(os.tmpdir(),'amble-benchmark-code-'));
  try{
  const archive=spawnSync('git',['archive','6766a88','electron','core'],{cwd:root,maxBuffer:64*1024*1024});
  if(archive.status!==0||spawnSync('tar',['-xf','-','-C',old],{input:archive.stdout}).status!==0)throw Error('Cannot load schema 17 benchmark code');
  await fs.symlink(path.join(root,'node_modules'),path.join(old,'node_modules'),'junction');
  for(const count of [20,200,2000,10000,50000]){
    const directory=await fs.mkdtemp(path.join(os.tmpdir(),'amble-history-'));
    function child(mode){
      const child=spawnSync(process.execPath,['--expose-gc',__filename,mode,path.join(directory,['seed','compact'].includes(mode)?'v17':'v18'),String(count),['seed','compact'].includes(mode)?old:root],{encoding:'utf8'});
      if(child.status!==0)throw Error(child.stderr||String(child.error));
      return JSON.parse(child.stdout);
    }
    try{
      child('seed');
      await fs.cp(path.join(directory,'v17'),path.join(directory,'v18'),{recursive:true});child('migrate');
      const samples={compact:[],navigation:[]};
      for(let i=0;i<10;i++)for(const mode of i%2?['navigation','compact']:['compact','navigation'])samples[mode].push(child(mode));
      console.log(JSON.stringify({platform:process.platform,arch:process.arch,node:process.version,count,samples}));
    }finally{await fs.rm(directory,{recursive:true,force:true});}
  }
  }finally{await fs.rm(old,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
