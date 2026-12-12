// Legacy turn membership comes from the prompt's position for messages and
// from the original payload's turnKey for tools. Physical keys also disambiguate
// duplicated payload IDs and give range reads an owner for unlabelled bodies.
const {loadItems,physicalKeys}=require('./task-history.cjs');
const {previewTool}=require('./tool-previews.cjs');
const eligible=`(collection='messages' AND json_extract(data,'$.role')='assistant' AND json_extract(data,'$.kind')='reasoning'
 AND json_extract(data,'$.agentRole') IS NULL AND json_extract(data,'$.inputRecord') IS NULL AND json_extract(data,'$.formSubmissionId') IS NULL
 AND json_extract(data,'$.reasoningCleared') IS NULL) OR
 (collection='tools' AND json_extract(data,'$.type')='commandExecution' AND json_extract(data,'$.status')='completed' AND json_extract(data,'$.historyCleared') IS NULL)`;
function select(db,id,key,useTurnIndex=false,legacyKeys=true){
  const anchor=db.prepare("SELECT ordinal,json_extract(data,'$.id') AS logical FROM conversation_turns WHERE task_id=? AND id=?").get(id,key);
  if(!anchor)throw Error('历史分页位置已失效');
  const next=db.prepare('SELECT ordinal,id FROM turn_records WHERE task_id=? AND (ordinal,id)>(?,?) ORDER BY ordinal,id LIMIT 1').get(id,anchor.ordinal,key);
  const single=!next&&!db.prepare('SELECT 1 FROM turn_records WHERE task_id=? AND (ordinal,id)<(?,?) LIMIT 1').get(id,anchor.ordinal,key);
  // The original renderer's by-ID map assigns tools to the LAST prompt
  // with that logical identity. Earlier duplicates still own their messages.
  const laterDuplicate=legacyKeys&&db.prepare("SELECT 1 FROM conversation_turns WHERE task_id=? AND (ordinal,id)>(?,?) AND json_extract(data,'$.id') IS ? LIMIT 1").get(id,anchor.ordinal,key,anchor.logical);
  const args=[id,anchor.ordinal,key,...next?[next.ordinal,next.id]:[],id,anchor.logical];
  const members=`SELECT collection,item_key,position,data FROM run_items WHERE run_id=? AND collection='messages' AND (position,item_key)>=(?,?)`+
    (next?' AND (position,item_key)<(?,?)':'')+` UNION ALL SELECT collection,item_key,position,data FROM run_items
    WHERE run_id=? AND collection='tools' AND (${useTurnIndex?"turn_key":"json_extract(data,'$.turnKey')"} IS ?`+
    (single?" OR coalesce(json_extract(data,'$.turnKey'),'')=''":"")+")"+(laterDuplicate?" AND 0":"");
  const ranked=`WITH members AS (${members}), flags AS (
    SELECT collection,item_key,position,coalesce((${eligible}),0) AS hidden FROM members
  ) SELECT *,row_number() OVER seq-1 AS item_index,
    sum(hidden) OVER seq-hidden AS hidden_before,
    sum(collection='messages') OVER ()-1 AS message_count,
    sum(hidden) OVER () AS hidden_count FROM flags
    WINDOW seq AS (PARTITION BY collection ORDER BY position,item_key ROWS UNBOUNDED PRECEDING)`;
  return {members,ranked,args,laterDuplicate};
}
function project(cache,id,rows){
  const result={messages:[],tools:[]};
  for(const collection of ['messages','tools']){
    const selected=rows.filter(row=>row.collection===collection);
    for(let i=0;i<selected.length;i+=128){
      const slice=selected.slice(i,i+128),byKey=new Map(slice.map(row=>[row.item_key,row]));
      const items=loadItems(cache,id,collection,' AND i.item_key IN ('+slice.map(()=>'?').join(',')+')',slice.map(row=>row.item_key));
      for(const item of items){
        const key=physicalKeys.get(item),row=byKey.get(key);
        const view=collection==='tools'?previewTool(item):require('./history-pages.cjs').previewMessage(item);
        result[collection].push({...view,id:item.id??key,...(item.id===key?{}:{historyItemKey:key}),
          historyPosition:row.item_index,historyHiddenBefore:row.hidden_before,historyDeferred:!!row.hidden,
          ...(collection==='tools'?{historyToolOrder:row.message_count+row.item_index}:{})});
      }
    }
  }
  return result;
}
function collapsed(cache,id,key,generation,useTurnIndex,legacyKeys){
  const db=cache.database(),{members,ranked,args,laterDuplicate}=select(db,id,key,useTurnIndex,legacyKeys);
  if(!laterDuplicate&&!db.prepare('SELECT 1 FROM ('+members+') WHERE '+eligible+' LIMIT 1 OFFSET 30').get(...args))return;
  const rows=db.prepare('SELECT * FROM ('+ranked+') WHERE hidden=0 ORDER BY collection,position,item_key').all(...args);
  const result=project(cache,id,rows);
  if(rows[0].hidden_count)result.messages[0].historyTrace={id,anchorKey:key,generation,count:rows[0].hidden_count};
  return result;
}
function traces(cache,{id,anchorKey,cursor,limit=30}){
  const db=cache.database(),{ranked,args}=select(db,id,anchorKey);
  const rows=db.prepare('SELECT * FROM ('+ranked+') WHERE hidden=1'+(cursor?' AND (collection,position,item_key)>(?,?,?)':'')+
    ' ORDER BY collection,position,item_key LIMIT ?').all(...args,...cursor?cursor.slice(1):[],limit+1);
  const more=rows.length>limit;if(more)rows.pop();
  const last=rows.at(-1);
  return {...project(cache,id,rows),cursor:more?[0,last.collection,last.position,last.item_key]:null};
}
module.exports={collapsed,traces};
