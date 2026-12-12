// Recovery runs once on runtime startup. Touch item skeletons by their physical
// identity so updating a status never rewrites its UTF-16 body or its position.
const {randomUUID}=require('node:crypto');
const {collections}=require('./run-patches.cjs');
const busy=status=>['preparing','running','waiting','stopping'].includes(status);
const transitions=[
  ['modelChange','应用已重启，模型切换未确认生效。'],
  ['permissionChange','应用已重启，权限切换未确认生效。'],
];

function normalizeEmbedded(db){
  const hasEmbedded=collections.map(name=>"json_array_length(data,'$."+name+"')>0").join(' OR ');
  const runs=db.prepare('SELECT id FROM runs WHERE '+hasEmbedded).all();
  const exists=db.prepare('SELECT 1 FROM run_items WHERE run_id=? AND collection=? LIMIT 1');
  const put=db.prepare('INSERT INTO run_items(run_id,collection,item_key,position,turn_key,data) VALUES(?,?,?,?,?,?)');
  for(const {id} of runs)for(const name of collections){
    const path='$.'+name;
    // Normalized rows have always taken precedence over embedded shadow data.
    if(exists.get(id,name)){
      // An old save could leave a superseded embedded array alongside the
      // authoritative rows. Retain that exact JSON separately, including when
      // recovery clears the last authoritative question/approval.
      if(db.prepare('SELECT json_array_length(data,?) AS n FROM runs WHERE id=?').get(path,id).n>0){
        const archiveKey='storage.legacyShadow.'+randomUUID();
        db.prepare("INSERT INTO settings(key,data) SELECT ?,json_object('runId',id,'collection',?,'items',json_extract(data,?)) FROM runs WHERE id=?").run(archiveKey,name,path,id);
        db.prepare('UPDATE runs SET data=json_remove(data,?) WHERE id=?').run(path,id);
      }
      continue;
    }
    let turn=null,inserted=false;
    for(const row of db.prepare('SELECT j.key,j.value FROM runs,json_each(runs.data,?) j WHERE runs.id=? AND json_type(runs.data,?)=\'array\' ORDER BY j.key').iterate(path,id,path)){
      const item=JSON.parse(row.value);
      if(name==='messages'&&item.role==='user'&&!item.turnKey)turn=item.id;
      let key=String((name==='modelRequests'?item.requestId:item.id)||item.turnKey||row.key);
      // Preserve every occurrence when the old array reused an identifier.
      while(db.prepare('SELECT 1 FROM run_items WHERE run_id=? AND collection=? AND item_key=?').get(id,name,key))key+='~'+row.key;
      put.run(id,name,key,row.key,item.turnKey||(name==='messages'?turn:null)||null,row.value);
      inserted=true;
    }
    if(inserted)db.prepare('UPDATE runs SET data=json_remove(data,?) WHERE id=?').run(path,id);
  }
}

function recover(db,save,pause){
  const rows=require('./task-history.cjs').navigationRows(db);
  for(const row of rows){
    const meta=JSON.parse(row.data),id=meta.id,wasBusy=busy(meta.status);
    const pending=transitions.filter(([key])=>['switching','configured'].includes(meta[key]?.state));
    if(!row.recover&&!wasBusy&&!meta.storageBackpressure&&!pending.length)continue;
    if(meta.originHandoff)continue; // The investigation service owns this run.
    const patch={id,upserts:[],deletes:[]};
    function edit(collection,row,modify){
      if(!row)return;
      const item=JSON.parse(row.data);
      if(!modify(item))return;
      patch.upserts.push({collection,key:row.item_key,position:row.position,turnKey:row.turn_key,data:JSON.stringify(item),texts:[],removed:[]});
    }
    if(wasBusy){
      Object.assign(meta,{status:'interrupted',queued:false,retrying:false,error:'上次应用退出时任务未完成。请核实工具结果后再继续，不会自动重试。'});
      delete meta.queueReason;delete meta.observing;
      const last=db.prepare("SELECT i.* FROM turn_records t JOIN run_items i ON (i.run_id,i.collection,i.item_key)=(t.task_id,t.collection,t.id) WHERE t.task_id=? ORDER BY t.ordinal DESC,t.id DESC LIMIT 1").get(id);
      edit('messages',last,m=>{if(m.timing&&!m.timing.outcome){m.timing.outcome='interrupted';return true;}});
    }
    for(const [key,error] of pending){Object.assign(meta[key],{state:'failed',effective:null,error});pause(id);}
    for(const name of wasBusy?['questions','approvals']:['questions']){
      for(const {item_key} of db.prepare('SELECT item_key FROM run_items WHERE run_id=? AND collection=?').iterate(id,name))patch.deletes.push([name,item_key]);
    }
    for(const tool of db.prepare("SELECT * FROM run_items INDEXED BY recovery_analysis WHERE run_id=? AND collection='tools' AND json_extract(data,'$.type')='analysis' AND json_extract(data,'$.status') IN ('pending','running','waiting')").iterate(id)){
      edit('tools',tool,t=>{t.status='interrupted';return true;});
    }
    if(!wasBusy&&!pending.length&&!meta.storageBackpressure&&!patch.deletes.length&&!patch.upserts.length)continue;
    meta.storageBackpressure=false;
    patch.meta=JSON.stringify(meta);
    save({mutationId:randomUUID(),patches:[patch]});
  }
}
module.exports={normalizeEmbedded,recover};
