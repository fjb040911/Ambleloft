// Run from a repository checkout. Both the old binary's Worker and every crash
// trial get a newly allocated profile. No installed application data is used.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {Worker}=require('node:worker_threads');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const sourceCommit='6766a88';
function snapshot(file){
  const sql=new DatabaseSync(file,{readOnly:true}),tables={};
  try{
    const names=sql.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
    for(const {name} of names){
      const hash=createHash('sha256');let count=0;
      // VACUUM may reassign non-PK rowids. Compare logical records by PK.
      const pk=sql.prepare('SELECT name FROM pragma_table_info(?) WHERE pk>0 ORDER BY pk').all(name);
      const select=sql.prepare('SELECT * FROM "'+name+'" ORDER BY '+(pk.length?pk.map(c=>'"'+c.name+'"').join(','):'rowid'));
      for(const row of select.iterate()){
        for(const field of Object.values(row)){
          const buf=ArrayBuffer.isView(field)?Buffer.from(field):Buffer.from(JSON.stringify(field));
          hash.update(typeof field+':'+buf.length+':').update(buf);
        }
        count++;
      }
      tables[name]={count,sha256:hash.digest('hex')};
    }
    assert.equal(sql.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    assert.equal(sql.prepare('PRAGMA foreign_key_check').get(),undefined);
    return {schema:sql.prepare('PRAGMA user_version').get().user_version,tables};
  }finally{sql.close();}
}
async function seed(oldRoot,dir){
  const {Database}=require(path.join(oldRoot,'electron/database.cjs')),db=new Database(dir);
  const text='中文 😀 split\ud800'.repeat(9000);
  try{
    const messages=[];
    for(let i=0;i<400;i++)messages.push({id:'u'+i,role:'user',text:'question '+i},{id:'r'+i,role:'assistant',kind:'reasoning',order:2,text:'trace '+i},{id:'a'+i,role:'assistant',phase:'final_answer',text:i===399?text:'answer '+i});
    await db.call('saveRuns',[{id:'duplicate-safe',threadId:'original-thread',status:'completed',messages,
      tools:[{id:'a399',type:'commandExecution',status:'completed',turnKey:'u399',order:3,detail:text}],approvals:[],questions:[]},
      {id:'other',status:'completed',messages:[{id:'u0',role:'user',text:'other'}]}]);
  }finally{await db.close();}
  const sql=new DatabaseSync(path.join(dir,'atelier.sqlite'));
  sql.prepare('INSERT INTO run_items VALUES(?,?,?,?,?,?)').run('other','future-format','u0',0,null,'{"opaque":true}');
  sql.prepare('INSERT INTO input_mutations VALUES(?,?,?,?,?)').run('other','submit','stable-id','expected-revision','{"state":"UNKNOWN"}');
  sql.close();
}
function crash(file,phase){
  const program=`
    const directory=require('node:path').dirname(require.resolve('./electron/database-worker.cjs'));
    const schema=require(directory+'/storage-schema.cjs'),coordinator=require(directory+'/storage-checkpoint.cjs');
    const kill=()=>{
      require('node:fs').writeFileSync(require('node:worker_threads').workerData.file+'.crash-phase',${JSON.stringify(phase)});
      process.kill(process.pid,'SIGKILL');
    };
    const preflight=schema.preflight,upgrade=schema.upgrade,stage=coordinator.stageCatalog;
    schema.preflight=(...args)=>{const result=preflight(...args);if(${JSON.stringify(phase)}==='backup')kill();return result;};
    coordinator.stageCatalog=(db,file,backup,from,notify)=>stage(db,file,backup,from,status=>{
      if(status.phase===${JSON.stringify(phase)}&&(status.phase!=='copying'||status.records===500))kill();
      notify(status);
    });
    schema.upgrade=(...args)=>{const result=upgrade(...args);if(${JSON.stringify(phase)}==='switching')kill();return result;};
    require(directory+'/database-worker.cjs');
  `;
  new Worker(program,{eval:true,workerData:{file}}).on('error',e=>{throw e;});
}
async function main(){
  if(process.argv[2]==='crash'){crash(process.argv[3],process.argv[4]);return;}
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'amble-migration-check-'));
  try{
    const oldRoot=path.join(tmp,'old-code'),oldDir=path.join(tmp,'profile17');
    fs.mkdirSync(oldRoot);fs.mkdirSync(oldDir);
    const archive=spawnSync('git',['archive',sourceCommit,'electron','core'],{cwd:root,maxBuffer:64*1024*1024});
    assert.equal(archive.status,0);
    assert.equal(spawnSync('tar',['-xf','-','-C',oldRoot],{input:archive.stdout}).status,0);
    fs.symlinkSync(path.join(root,'node_modules'),path.join(oldRoot,'node_modules'),'junction');
    await seed(oldRoot,oldDir);
    const before=snapshot(path.join(oldDir,'atelier.sqlite'));
    assert.equal(before.schema,17);
    for(const phase of ['backup','copying','validating','switching','changed-source']){
      const dir=path.join(tmp,phase),file=path.join(dir,'atelier.sqlite');
      fs.cpSync(oldDir,dir,{recursive:true});
      const stopped=spawnSync(process.execPath,[__filename,'crash',file,phase==='changed-source'?'copying':phase],{cwd:root,timeout:30000});
      assert.ifError(stopped.error);
      assert.equal(fs.readFileSync(file+'.crash-phase','utf8'),phase==='changed-source'?'copying':phase);
      // Windows reports TerminateProcess's exit code, without a POSIX signal.
      if(process.platform==='win32')assert.equal(stopped.status,1,String(stopped.stderr));
      else assert.equal(stopped.signal,'SIGKILL',String(stopped.stderr));
      const interrupted=snapshot(file);assert.deepEqual(interrupted,before);
      let expected=before;
      if(phase==='changed-source'){
        const source=new DatabaseSync(file);
        source.prepare('UPDATE run_items SET data=? WHERE run_id=? AND collection=? AND item_key=?').run('{"opaque":"updated-after-interruption"}','other','future-format','u0');
        source.close();expected=snapshot(file);
      }
      const {Database}=require('../electron/database.cjs');
      const progress=[];
      const db=new Database(dir,{onMigration:v=>progress.push(v)});
      const start=performance.now();
      try{await db.call('ready');}finally{await db.close();}
      const after=snapshot(file);assert.equal(after.schema,18);
      const stable=Object.keys(before.tables).filter(name=>name!=='continuity_source_scans');
      for(const table of stable)assert.deepEqual(after.tables[table],expected.tables[table],table);
      const prior=fs.readdirSync(dir).filter(f=>f.includes('.before-v18-'));
      for(const f of prior){
        const copy=snapshot(path.join(dir,f));
        assert.deepEqual(copy,copy.tables.run_items.sha256===before.tables.run_items.sha256?before:expected);
      }
      if(phase==='changed-source')assert.equal(progress.find(v=>v.phase==='copying').records,0);
      const oldClient=new(require(path.join(oldRoot,'electron/database.cjs')).Database)(dir);
      try{await assert.rejects(oldClient.call('ready'),/数据库版本高于/);}finally{await oldClient.close().catch(()=>{});}
      assert.deepEqual(snapshot(file),after);
      if(phase==='copying')assert.equal(progress.find(v=>v.phase==='copying').records,500);
      console.log(JSON.stringify({phase,originalSchema:before.schema,finalSchema:after.schema,checkedTables:stable.length,downgradeRefused:true,verifiedBackups:prior.length,
        resumeFrom:progress.find(v=>v.phase==='copying')?.records,elapsedMs:performance.now()-start,itemHash:after.tables.run_items.sha256,chunkHash:after.tables.run_text_chunks.sha256}));
    }
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
