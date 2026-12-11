const fs=require('node:fs');
const {createHash}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {catalog,columns,projection,definition}=require('./history-catalog.cjs');

// The main DB writer transaction spans all batches. Committed checkpoints live
// in a separate SQLite file; crashing never exposes a half-upgraded user DB.
function fingerprint(db){
  const hash=createHash('sha256');
  // The staged catalog depends only on these source columns and their rowids.
  // Other business tables and all chunks are kept in place by the final commit.
  for(const row of db.prepare('SELECT rowid,run_id,collection,item_key,position,turn_key,data FROM run_items ORDER BY rowid').iterate())
    hash.update(JSON.stringify(row)).update('\n');
  return hash.digest('hex');
}
function stageCatalog(db,file,backup,from,notify=()=>{}){
  const source=fingerprint(db);
  const stagePath=file+'.migration-v18-'+from+'-'+source+'.sqlite';
  if(!fs.existsSync(stagePath))fs.closeSync(fs.openSync(stagePath,'wx',0o600));
  const stage=new DatabaseSync(stagePath);
  try{
    stage.exec('PRAGMA synchronous=FULL');
    let state=stage.prepare("SELECT name FROM sqlite_schema WHERE name='progress'").get()&&stage.prepare('SELECT * FROM progress').get();
    if(state&&(state.source!==source||state.from_schema!==from))throw Error('历史记录在迁移中断后发生变化，请保留备份并重新检查迁移目录');
    if(!state){
      stage.exec('BEGIN; CREATE TABLE progress(from_schema INTEGER NOT NULL, source TEXT NOT NULL,backup TEXT NOT NULL, checkpoint INTEGER, copied INTEGER NOT NULL)');
      for(const c of catalog)stage.exec(definition(c,true));
      stage.prepare('INSERT INTO progress VALUES(?,?,?,NULL,0)').run(from,source,backup);
      stage.exec('COMMIT');
      state={checkpoint:null,copied:0};
    }
    const total=db.prepare('SELECT count(*) AS n FROM run_items').get().n;
    notify({phase:'copying',records:state.copied,total});
    const select=db.prepare('SELECT rowid AS id FROM run_items WHERE rowid>? ORDER BY rowid LIMIT 500');
    const first=db.prepare('SELECT rowid AS id FROM run_items ORDER BY rowid LIMIT 500');
    const batches=catalog.map(c=>{
      const read=db.prepare('SELECT '+projection(c)+' FROM run_items WHERE rowid BETWEEN ? AND ? AND ('+c.where+')');
      read.setReturnArrays(true);
      const write=stage.prepare('INSERT INTO '+c.name+' VALUES('+columns(c).split(',').map(()=>'?').join(',')+')');
      return {read,write};
    });
    for(;;){
      const rows=state.checkpoint===null?first.all():select.all(state.checkpoint);
      if(!rows.length)break;
      const last=rows.at(-1).id;
      stage.exec('BEGIN IMMEDIATE');
      for(const batch of batches)for(const row of batch.read.iterate(rows[0].id,last))batch.write.run(...row);
      state.copied+=rows.length;
      stage.prepare('UPDATE progress SET checkpoint=?,copied=?').run(last,state.copied);
      stage.exec('COMMIT');
      state.checkpoint=last;
      notify({phase:'copying',records:state.copied,total});
    }
    if(stage.prepare('PRAGMA quick_check').get().quick_check!=='ok')throw Error('迁移检查点校验失败');
  }finally{stage.close();}
  notify({phase:'validating'});
  db.prepare('ATTACH DATABASE ? AS staged_history').run(stagePath);
  for(const c of catalog){
    db.exec('INSERT OR IGNORE INTO main.'+c.name+' SELECT * FROM staged_history.'+c.name);
    // Check keys and all projected values in both directions before switching.
    const source='SELECT '+projection(c)+' FROM main.run_items WHERE '+c.where;
    const target='SELECT '+columns(c)+' FROM main.'+c.name;
    for(const [a,b] of [[source,target],[target,source]])
      if(db.prepare('SELECT 1 FROM ('+a+' EXCEPT '+b+') LIMIT 1').get())throw Error('迁移分类或顺序校验失败：'+c.name);
  }
  return stagePath;
}
module.exports={stageCatalog};
