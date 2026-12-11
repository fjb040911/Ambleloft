// The run writer owns only this turn and the explicitly imported control rows.
// Older physical keys stay outside its patch inventory, including on full saves.
const {randomUUID}=require('node:crypto');
const {collections}=require('./run-patches.cjs');
const repo=require('./task-history.cjs');
const active=new WeakMap();

function begin(database,run,inputId){
  const previous=repo.cold.get(run);
  if(!previous)return;
  const {cache}=previous,db=cache.database(),offsets={},values={},fixed=new WeakMap();
  const max=db.prepare('SELECT max(position) AS last FROM run_items WHERE run_id=? AND collection=?');
  for(const name of collections){
    offsets[name]=(max.get(run.id,name).last??-1)+1;
    values[name]=[];
  }
  for(const name of ['approvals','questions','modelRequests']){
    // Diagnostic retention and the approval/input state machines replace these
    // lists. Keep their own baseline so a removal remains an explicit delete.
    values[name]=repo.loadItems(cache,run.id,name);
    offsets[name]=0;
  }
  if(inputId){
    values.messages=repo.loadItems(cache,run.id,'messages'," AND coalesce(json_extract(data,'$.userInputId'),json_extract(data,'$.formSubmissionId'))=? AND coalesce(json_extract(data,'$.inputDeliveryState'),'')<>'delivered'",[inputId]);
    for(const item of values.messages)fixed.set(item,repo.locations.get(item));
  }
  const turnCount=db.prepare('SELECT count(*) AS n FROM turn_records WHERE task_id=?').get(run.id).n;
  const removedAnchors=values.messages.filter(m=>m.role==='user'&&!m.turnKey).length;
  const state={cache,offsets,fixed,turnCount:turnCount-removedAnchors,generation:randomUUID(),keys:new Map(),pages:new Map()};
  for(const name of collections)Object.defineProperty(run,name,{configurable:true,enumerable:true,writable:true,value:values[name]});
  repo.cold.delete(run);active.set(run,state);
  database.runPatches.seed([run],[],false);
}
function position(state,collection,item,index){
  return state.fixed.get(item)?.position??state.offsets[collection]+index;
}
function key(state,id,name,item,natural){
  const existing=repo.physicalKeys.get(item);
  if(existing!==undefined)return existing;
  if(!state||!state.offsets[name])return natural;
  const lookup=JSON.stringify([name,natural]);
  let assigned=state.keys.get(lookup);
  if(assigned===undefined){
    const taken=state.cache.database().prepare('SELECT 1 FROM run_items WHERE run_id=? AND collection=? AND item_key=?');
    assigned=natural;
    while(taken.get(id,name,assigned))assigned=randomUUID();
    state.keys.set(lookup,assigned);
  }
  repo.physicalKeys.set(item,assigned);return assigned;
}
function copy(run,extra){
  const value={...run,...extra},state=active.get(run);
  if(state)active.set(value,state);
  return value;
}
// Select eligible skeletons in chronological or reverse order, resolving
// external fields only when the requesting business operation reads them.
function* past(run,{reverse=false,after,where='',args=[]}={}){
  const state=active.get(run);if(!state)return;
  const db=state.cache.database(),direction=reverse?'DESC':'ASC';
  const query=db.prepare("SELECT item_key FROM run_items WHERE run_id=? AND collection='messages' AND position<? "+
    (after?' AND (position,item_key)>(?,?)':'')+where+' ORDER BY position '+direction+',item_key '+direction);
  for(const row of query.iterate(run.id,state.offsets.messages,...after?[after.position,after.item_key]:[],...args)){
    yield repo.loadItems(state.cache,run.id,'messages',' AND i.item_key=?',[row.item_key])[0];
  }
}
function page(run,before,limit,project){
  const state=active.get(run);
  if(!state)return;
  const local=project(run,undefined,limit),first=run.messages.find(m=>m.role==='user'&&!m.turnKey&&!state.fixed.has(m));
  if(!first||!state.turnCount)return local;
  const historical={...repo.metadata(run)};
  repo.cold.set(historical,{cache:state.cache,generation:state.generation});
  const query=require('./history-query.cjs').page;
  if(before!==undefined&&before!==first.id)return query(historical,before,limit);
  const oldLimit=before===undefined?limit-1:limit;
  const current={...local,historyGeneration:state.generation,totalTurns:state.turnCount+1,turnOffset:state.turnCount,historyBefore:first.id};
  if(!oldLimit)return current;
  // The new anchor may still be waiting for its first durable write.
  const committed=state.cache.database().prepare('SELECT 1 FROM turn_records WHERE task_id=? AND id=?').get(run.id,first.id);
  let prior=state.pages.get(oldLimit);
  if(!prior){
    prior=query(historical,committed?first.id:undefined,oldLimit);
    if(oldLimit===29)state.pages.set(oldLimit,prior);
  }
  if(before!==undefined)return {...prior,...repo.metadata(run),totalTurns:current.totalTurns,approvals:run.approvals,questions:run.questions};
  for(const name of ['messages','tools','plans','artifacts','fileChanges','taskApps'])current[name]=[...(prior[name]||[]),...(local[name]||[])];
  return {...current,historyBefore:prior.historyBefore,turnOffset:prior.turnOffset};
}
function receipt(run,id,{form=false,delivered=false}={}){
  if(!run||!id)return;
  const state=active.get(run)||repo.cold.get(run);
  const matches=m=>(form?m.formSubmissionId:(m.userInputId||m.formSubmissionId))===id&&(!delivered||m.inputDeliveryState==='delivered');
  if(!repo.cold.has(run)&&run.messages?.some(matches))return true;
  if(!state)return false;
  const field=form?"json_extract(data,'$.formSubmissionId')":"coalesce(json_extract(data,'$.userInputId'),json_extract(data,'$.formSubmissionId'))";
  return !!state.cache.database().prepare("SELECT 1 FROM run_items WHERE run_id=? AND collection='messages' AND "+field+"=?"+
    (state.offsets?' AND position<?':'')+(delivered?" AND json_extract(data,'$.inputDeliveryState')='delivered'":"")+" LIMIT 1")
    .get(run.id,id,...state.offsets?[state.offsets.messages]:[]);
}
function diagnostics(run){
  const state=active.get(run)||repo.cold.get(run);
  if(!state)return run;
  const db=state.cache.database(),timings=db.prepare("SELECT data FROM run_items WHERE run_id=? AND collection='messages' AND json_extract(data,'$.role')='user' AND json_extract(data,'$.turnKey') IS NULL AND json_type(data,'$.timing')='object'"+
    (state.offsets?' AND position<?':'')+' ORDER BY position DESC,item_key DESC LIMIT 100').all(run.id,...state.offsets?[state.offsets.messages]:[]).reverse().map(r=>JSON.parse(r.data));
  const requests=state.offsets?run.modelRequests:db.prepare("SELECT data FROM run_items WHERE run_id=? AND collection='modelRequests' ORDER BY position DESC,item_key DESC LIMIT 100").all(run.id).reverse().map(r=>JSON.parse(r.data));
  return {...repo.metadata(run),messages:timings.concat(state.offsets?run.messages:[]),modelRequests:requests};
}
// Stream requested records in business order. A durable prefix and live suffix
// are disjoint even when recent events have already been flushed.
function* records(run,name,{reverse=false,where=''}={}){
  if(!run)return;
  const cold=repo.cold.get(run),state=cold||active.get(run);
  function* local(){
    if(cold)return;
    const items=run[name]||[];
    for(let i=reverse?items.length-1:0;reverse?i>=0:i<items.length;reverse?i--:i++)
      if(!state?.fixed.has(items[i]))yield items[i];
  }
  if(reverse)yield* local();
  if(state){
    const direction=reverse?'DESC':'ASC';
    const keys=state.cache.database().prepare('SELECT item_key FROM run_items WHERE run_id=? AND collection=?'+
      (cold?'':' AND position<?')+where+' ORDER BY position '+direction+',item_key '+direction);
    for(const row of keys.iterate(run.id,name,...cold?[]:[state.offsets[name]]))
      yield repo.loadItems(state.cache,run.id,name,' AND i.item_key=?',[row.item_key])[0];
  }
  if(!reverse)yield* local();
}
function* outputs(run,reverse=false){
  const where=" AND json_extract(data,'$.role')='assistant' AND coalesce(json_extract(data,'$.kind'),'')<>'reasoning'";
  for(const item of records(run,'messages',{reverse,where}))if(item.role==='assistant'&&item.kind!=='reasoning')yield item;
}
function counts(run){
  const cold=repo.cold.get(run);
  if(!cold)return {approvals:run?.approvals?.length||0,questions:run?.questions?.length||0};
  const count=cold.cache.database().prepare('SELECT count(*) AS n FROM run_items WHERE run_id=? AND collection=?');
  return {approvals:count.get(run.id,'approvals').n,questions:count.get(run.id,'questions').n};
}
// Preserve the existing JSON evidence contract, including field order, without
// attaching an entire completed task to the mutable runtime for a hash check.
function evidenceHash(run){
  const state=active.get(run)||repo.cold.get(run);
  if(!state)return;
  const hash=require('node:crypto').createHash('sha256');
  hash.update('{');
  for(const [index,name] of ['messages','tools','fileChanges'].entries()){
    hash.update((index?',':'')+JSON.stringify(name)+':[');
    let comma='';
    function append(item){hash.update(comma);hash.update(JSON.stringify(item));comma=',';}
    for(const item of records(run,name))append(item);
    hash.update(']');
  }
  if(run.workEvidence!==undefined)hash.update(',"workEvidence":'+JSON.stringify(run.workEvidence));
  return hash.update('}').digest('hex');
}
function fullView(run){
  const cold=repo.cold.get(run);
  if(cold){
    const value=repo.metadata(run);
    for(const name of collections)value[name]=repo.loadItems(cold.cache,run.id,name);
    return value;
  }
  const state=active.get(run);
  if(!state)return run;
  const value={...run};
  for(const name of collections)if(state.offsets[name]){
    const prior=repo.loadItems(state.cache,run.id,name,' AND i.position<?',[state.offsets[name]]);
    value[name]=prior.concat(run[name].filter(item=>!state.fixed.has(item)));
  }
  return value;
}
function preview(run,name,item,project){
  const state=active.get(run),result=project(item);
  if(!state||!item.id)return result;
  const physical=key(state,run.id,name,item,item.id);
  return physical===item.id?result:{...result,historyItemKey:physical};
}
function lookup(run,name,id){
  const state=active.get(run)||repo.cold.get(run);
  const local=!repo.cold.has(run)&&run[name]?.find(m=>(repo.physicalKeys.get(m)??m.id)===id);
  return local||state&&repo.loadItems(state.cache,run.id,name,' AND i.item_key=?',[id])[0];
}
module.exports={active,begin,position,key,copy,past,page,preview,lookup,receipt,diagnostics,records,outputs,counts,fullView,evidenceHash};
