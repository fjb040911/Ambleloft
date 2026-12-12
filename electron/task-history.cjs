// Compatibility readers still receive a complete, mutable run. Navigation and
// paged chat use the DB projection without promoting the run to that state.
const {collections}=require('./run-patches.cjs');
const {install}=require('./runtime-text-cache.cjs');
const cold=new WeakMap();
const physicalKeys=new WeakMap(),locations=new WeakMap();

function navigationRows(db,id) {
  return db.prepare(`SELECT r.data,
    (SELECT started_at FROM turn_records WHERE task_id=r.id ORDER BY ordinal DESC,id DESC LIMIT 1) AS started,
    EXISTS(SELECT 1 FROM run_items WHERE run_id=r.id AND collection IN ('questions','approvals')) OR
    EXISTS(SELECT 1 FROM run_items INDEXED BY recovery_analysis WHERE run_id=r.id AND collection='tools' AND json_extract(data,'$.type')='analysis' AND json_extract(data,'$.status') IN ('pending','running','waiting')) AS recover
    FROM runs r ${id===undefined?'':'WHERE r.id=?'} ORDER BY updated_at DESC,id`).all(...id===undefined?[]:[id]);
}

function loadItems(cache,id,collection,where='',args=[],index='') {
  const db=cache.database();
  const rows=db.prepare(`SELECT i.position,i.turn_key,i.item_key,i.data,t.field,t.length,t.revision FROM run_items i ${index}
    LEFT JOIN run_texts t USING(run_id,collection,item_key)
    WHERE i.run_id=? AND i.collection=? ${where} ORDER BY i.position,i.item_key,t.field`);
  const items=[];
  let last,item;
  for(const row of rows.iterate(id,collection,...args)){
    if(last!==row.item_key){item=JSON.parse(row.data);items.push(item);last=row.item_key;physicalKeys.set(item,last);locations.set(item,{position:row.position,turnKey:row.turn_key});}
    if(row.field!==null)install(item,{runId:id,collection,itemKey:last,field:row.field,length:row.length,revision:row.revision},cache);
  }
  return items;
}

function attach(database,rows,existing) {
  return rows.map(row=>{
    const original=JSON.parse(row.data);
    const run=existing||{...original};
    function promote(){
      const cache=database.textCache,db=cache.database(),values={};
      db.exec('BEGIN');
      try{
        for(const name of collections){
          const items=loadItems(cache,run.id,name);
          values[name]=items.length?items:original[name]||[];
        }
      }finally{db.exec('ROLLBACK');}
      database.runPatches.seed([Object.assign({},original,values)],[],false);
      for(const name of collections)Object.defineProperty(run,name,{configurable:true,enumerable:true,writable:true,value:values[name]});
      cold.delete(run);
    }
    for(const name of collections)Object.defineProperty(run,name,{configurable:true,enumerable:true,get(){promote();return run[name];},set(value){promote();run[name]=value;}});
    require('./active-history.cjs').active.delete(run);
    cold.set(run,{original,started:row.started,cache:database.textCache});
    return run;
  });
}

function metadata(run){
  const meta={};
  for(const key of Object.keys(run))if(!collections.includes(key))meta[key]=run[key];
  return meta;
}
function navigation(run){
  const state=cold.get(run);
  if(!state)return;
  return {...metadata(run),...(state.generation?{historyGeneration:state.generation}:{}),lastTurnStartedAt:state.started||run.createdAt,messages:[],tools:[],approvals:[],summaryOnly:true};
}

module.exports={locations,physicalKeys,navigationRows,attach,navigation,cold,loadItems,metadata};
