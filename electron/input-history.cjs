// Used by the live turn and by the database worker when reconciling an older receipt.
function updateMessage(message,item,state){
 if(state==='delivered'||message.inputDeliveryState!=='delivered')message.inputDeliveryState=state;
 if(item.source==='user')message.agentRole='conversation';
 if(item.attachments?.length&&(state==='delivered'||!message.attachments))message.attachments=item.attachments;
}
function newMessage(item,turnKey,order,state){
 return {id:require('node:crypto').randomUUID(),role:'user',text:item.text,turnKey,order,
  ...(item.source==='user'?{userInputId:item.id,inputSource:'user',agentRole:'conversation'}:{formSubmissionId:item.id}),
  ...(item.attachments?.length?{attachments:item.attachments}:{}),inputDeliveryState:state};
}
// Called inside the writer transaction. Preserve lazy fields on an existing
// receipt, and preserve all unrelated rows when the new receipt is inserted.
function store(db,file,{runId,item,turnKey,state,order,before},save){
 const row=db.prepare('SELECT data FROM runs WHERE id=?').get(runId);
 if(!row)return;
 const run=JSON.parse(row.data);
 if(run.originHandoff)throw Error('HOST_MANAGED_RUN');
 const cache=new(require('./runtime-text-cache.cjs').RuntimeTextCache)(file);
 try{
  const repo=require('./task-history.cjs');
  const [existing]=repo.loadItems(cache,runId,'messages'," AND coalesce(json_extract(data,'$.userInputId'),json_extract(data,'$.formSubmissionId'))=?",[item.id]);
  const patches=require('./run-patches.cjs').createRunPatches();
  run.messages=existing?[existing]:[];
  patches.seed([run]);
  let position,owner;
  if(existing){
   ({position,turnKey:owner}=repo.locations.get(existing));
   updateMessage(existing,item,state);
  }else{
   const anchor=turnKey?db.prepare("SELECT ordinal,id FROM turn_records WHERE task_id=? AND id=?").get(runId,turnKey):
    db.prepare("SELECT ordinal,id FROM turn_records WHERE task_id=? ORDER BY ordinal DESC,id DESC LIMIT 1").get(runId);
   if(!anchor&&!turnKey)return;
   owner=turnKey||anchor.id;
   const next=anchor?db.prepare("SELECT ordinal FROM turn_records WHERE task_id=? AND (ordinal,id)>(?,?) ORDER BY ordinal,id LIMIT 1").get(runId,anchor.ordinal,anchor.id):db.prepare("SELECT ordinal FROM turn_records WHERE task_id=? ORDER BY ordinal,id LIMIT 1").get(runId);
   const end=next?.ordinal??before;
   if(end!=null){
    // Make an integer slot before the next turn. Later active-turn offsets and
    // item keys stay stable, and SQLite triggers update all affected ordinals.
    db.prepare("UPDATE run_items SET position=position-1 WHERE run_id=? AND collection='messages' AND position<?").run(runId,end);
    position=end-1;
   }else position=db.prepare("SELECT coalesce(max(position),-1)+1 AS p FROM run_items WHERE run_id=? AND collection='messages'").get(runId).p;
   run.messages.push(newMessage(item,owner,order,state));
   run.nextEventOrder=Math.max(run.nextEventOrder||0,order);
  }
  const update=run.conversation?.updates?.find(u=>u.inputId===item.id&&u.turnKey===turnKey&&u.action==='execute');
  if(state==='delivered'&&update&&update.state!=='applied')update.state='delivered';
  run.updatedAt=new Date().toISOString();
  const batch=patches.prepare([run]);
  for(const patch of batch.input.patches)for(const upsert of patch.upserts){upsert.position=position;upsert.turnKey=owner;}
  save(batch.input);
  return {updatedAt:run.updatedAt,nextEventOrder:run.nextEventOrder};
 }finally{cache.close();}
}
module.exports={updateMessage,newMessage,store};
