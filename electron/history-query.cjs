const {randomUUID}=require('node:crypto');
const {cold,loadItems,navigation,physicalKeys}=require('./task-history.cjs');
const previewMessage=message=>require('./history-pages.cjs').previewMessage(message);
const {previewTool}=require('./tool-previews.cjs');

// Structured MCP and analysis records have consumers outside the disclosure
// (citations, forms, subagent status). Preserve their existing presentation.
const deferred=`turn_key IS NOT NULL AND json_extract(data,'$.reasoningCleared') IS NULL AND json_extract(data,'$.historyCleared') IS NULL AND (json_type(data,'$.order')='integer' OR json_type(data,'$.order') IS NULL) AND (
  (collection='messages' AND json_extract(data,'$.role')='assistant' AND json_extract(data,'$.kind')='reasoning'
   AND json_extract(data,'$.agentRole') IS NULL AND json_extract(data,'$.inputRecord') IS NULL AND json_extract(data,'$.formSubmissionId') IS NULL)
  OR (collection='tools' AND json_extract(data,'$.type')='commandExecution' AND json_extract(data,'$.status')='completed'))`;
const visible="coalesce(("+deferred+"),0)=0";
const order="coalesce(json_extract(data,'$.order'),-1)";
// A legacy turn made solely of its prompt, reasoning, one answer and commands
// replays reasoning in message position followed by tools in tool position.
// Mixed sequenced/positional providers keep the existing replay algorithm.
const complexTool="collection='tools' AND coalesce((json_extract(data,'$.type')='commandExecution' AND json_extract(data,'$.status')='completed' AND turn_key IS NOT NULL),0)=0";
const unusualMessage=`collection='messages' AND (
   json_extract(data,'$.agentRole') IS NOT NULL OR json_extract(data,'$.formSubmissionId') IS NOT NULL OR json_extract(data,'$.inputRecord') IS NOT NULL
   OR (json_extract(data,'$.role')='user' AND (json_extract(data,'$.turnKey') IS NOT NULL OR coalesce(json_extract(data,'$.timing.outcome'),'completed')<>'completed'))
   OR (json_extract(data,'$.role')='assistant' AND coalesce(json_extract(data,'$.phase'),'final_answer')<>'final_answer')
   OR coalesce(json_extract(data,'$.role'),'') NOT IN ('user','assistant') OR coalesce(json_extract(data,'$.kind'),'reasoning')<>'reasoning')`;
const indexes={
  history_positional_trace:'CREATE INDEX history_positional_trace ON run_items(run_id) WHERE '+deferred+" AND json_type(data,'$.order') IS NULL",
  history_sequenced_trace:'CREATE INDEX history_sequenced_trace ON run_items(run_id) WHERE '+deferred+" AND json_type(data,'$.order')='integer'",
  history_unusual_tool:'CREATE INDEX history_unusual_tool ON run_items(run_id) WHERE '+complexTool,
  history_unusual_message:'CREATE INDEX history_unusual_message ON run_items(run_id) WHERE '+unusualMessage,
  history_legacy_id:"CREATE INDEX history_legacy_id ON run_items(run_id) WHERE collection IN ('messages','tools') AND coalesce(json_extract(data,'$.id'),'')<>item_key",
  history_visible_position:'CREATE INDEX history_visible_position ON run_items(run_id,collection,position,item_key) WHERE '+visible,
  history_visible_turn:'CREATE INDEX history_visible_turn ON run_items(run_id,collection,turn_key,position,item_key) WHERE '+visible,
  history_trace_order:'CREATE INDEX history_trace_order ON run_items(run_id,turn_key,'+order+',collection,position,item_key) WHERE '+deferred,
};
function project(item,preview){
  const value=preview(item),key=physicalKeys.get(item);
  return key!==item.id?{...value,id:item.id??key,historyItemKey:key}:value;
}
const isLimit=n=>Number.isInteger(n)&&n>=1&&n<=100;
function page(run,before,limit=30) {
  const state=cold.get(run);
  if(!state)return;
  if(!isLimit(limit))throw Error('分页大小无效');
  const {cache}=state,db=cache.database();
  const total=db.prepare('SELECT count(*) AS n FROM turn_records WHERE task_id=?').get(run.id).n;
  const anchor=db.prepare('SELECT id,ordinal FROM turn_records WHERE task_id=? AND id=?');
  const end=before===undefined?null:anchor.get(run.id,before);
  if(before!==undefined&&!end&&total)throw Error('历史分页位置已失效');
  const anchors=db.prepare('SELECT id,ordinal FROM turn_records WHERE task_id=? '+
    (end?'AND (ordinal,id)<(?,?) ':'')+'ORDER BY ordinal DESC,id DESC LIMIT ?').all(run.id,...end?[end.ordinal,end.id]:[],limit+1);
  const hasOlder=anchors.length>limit;
  if(hasOlder)anchors.pop();
  const first=anchors.at(-1);
  let bounds='',positions=[];
  if(first){bounds+=' AND (i.position,i.item_key)>=(?,?)';positions.push(first.ordinal,first.id);}
  if(end){bounds+=' AND (i.position,i.item_key)<(?,?)';positions.push(end.ordinal,end.id);}
  if(end&&!first)bounds+=' AND 0';
  const exists=(index,condition)=>!!db.prepare('SELECT 1 FROM run_items INDEXED BY '+index+' WHERE run_id=? AND '+condition+' LIMIT 1').get(run.id);
  const legacyKeys=exists('history_legacy_id',"collection IN ('messages','tools') AND coalesce(json_extract(data,'$.id'),'')<>item_key");
  const mixed=exists('history_unusual_message',unusualMessage)||exists('history_unusual_tool',complexTool)||
    exists('history_positional_trace',deferred+" AND json_type(data,'$.order') IS NULL")&&
    (run.status!=='completed'||exists('history_sequenced_trace',deferred+" AND json_type(data,'$.order')='integer'")||
     db.prepare("SELECT 1 FROM message_records WHERE task_id=? AND role='assistant' GROUP BY turn_id HAVING count(*)>1 LIMIT 1").get(run.id));
  const mismatch=first&&db.prepare(`SELECT 1 FROM trace_records t WHERE task_id=? AND collection='messages'
    AND ordinal>=? AND ordinal<=? AND turn_id IS NOT (SELECT id FROM turn_records u WHERE u.task_id=t.task_id AND u.ordinal<=t.ordinal ORDER BY u.ordinal DESC,u.id DESC LIMIT 1) LIMIT 1`).get(run.id,first.ordinal,end?.ordinal??Number.MAX_SAFE_INTEGER);
  const compatible=legacyKeys||mixed||mismatch||!first;
  let ids=anchors.map(a=>a.id);
  if(legacyKeys){
    const identity=db.prepare("SELECT json_extract(data,'$.id') AS id FROM run_items WHERE run_id=? AND collection='messages' AND item_key=?");
    ids=ids.map(key=>identity.get(run.id,key).id);
  }
  const placeholders=ids.map(()=>'?').join(',');
  const byTurn=' AND i.turn_key IN ('+placeholders+')';
  let orphanBefore=null;
  if(!total){
    // No user anchor. Keep the original message order and page by physical key.
    const last=before===undefined?null:db.prepare("SELECT position FROM run_items WHERE run_id=? AND collection='messages' AND item_key=?").get(run.id,before);
    if(before!==undefined&&!last)throw Error('历史分页位置已失效');
    if(last){bounds+=' AND (i.position,i.item_key)<(?,?)';positions.push(last.position,before);}
    const rows=db.prepare("SELECT position,item_key FROM run_items i WHERE run_id=? AND collection='messages'"+bounds+' ORDER BY position DESC,item_key DESC LIMIT ?').all(run.id,...positions,limit+1);
    if(rows.length>limit){const oldest=rows[limit-1];orphanBefore=oldest.item_key;bounds+=' AND (i.position,i.item_key)>=(?,?)';positions.push(oldest.position,oldest.item_key);}
  }
  state.generation??=randomUUID();
  const legacyPages=new Map();
  const useTurnIndex=compatible&&!db.prepare("SELECT 1 FROM run_items WHERE run_id=? AND collection='tools' AND turn_key IS NOT json_extract(data,'$.turnKey') LIMIT 1").get(run.id);
  if(compatible)for(const a of anchors){
    const projection=require('./legacy-history.cjs').collapsed(cache,run.id,a.id,state.generation,useTurnIndex,legacyKeys);
    if(projection)legacyPages.set(a.id,projection);
  }
  // Large compatibility turns have their own disclosure. Exclude those whole
  // spans before reading the small turns interleaved with them.
  let smallBounds=bounds;
  const smallArgs=[...positions];
  const chronological=[...anchors].reverse();
  for(const [index,a] of chronological.entries())if(legacyPages.has(a.id)){
    const next=chronological[index+1]||end;
    smallBounds+=' AND NOT ((i.position,i.item_key)>=(?,?)'+(next?' AND (i.position,i.item_key)<(?,?)':'')+')';
    smallArgs.push(a.ordinal,a.id,...next?[next.ordinal,next.id]:[]);
  }
  let messages=loadItems(cache,run.id,'messages',smallBounds+(compatible?'':' AND '+visible),smallArgs,compatible?'':'INDEXED BY history_visible_position').map(item=>project(item,previewMessage));
  const counts=compatible?[]:db.prepare('SELECT turn_key,count(*) AS count FROM run_items INDEXED BY history_trace_order WHERE run_id=? AND turn_key IN ('+placeholders+') AND '+deferred+' GROUP BY turn_key').all(run.id,...ids);
  for(const {turn_key,count} of counts){
    const user=messages.find(m=>m.id===turn_key&&m.role==='user'&&!m.turnKey);
    if(user)user.historyTrace={id:run.id,count,generation:state.generation};
  }
  const selectTurns=compatible?" AND (json_extract(i.data,'$.turnKey') IN ("+placeholders+")"+
    (ids.includes(null)?" OR json_type(i.data,'$.turnKey') IS NULL":"")+")":byTurn;
  const toolTurns=total===1?" AND ("+selectTurns.slice(5)+" OR coalesce(json_extract(i.data,'$.turnKey'),'')='')":selectTurns;
  const owners=new Map();
  for(let i=anchors.length-1;i>=0;i--)owners.set(ids[i],anchors[i].id);
  const largeIds=[...owners].filter(([,key])=>legacyPages.has(key)).map(([logical])=>logical);
  const smallTools=largeIds.length?(largeIds.length===owners.size?' AND 0':" AND NOT ("+largeIds.map(()=>"json_extract(i.data,'$.turnKey') IS ?").join(' OR ')+")"):'';
  const toolArgs=largeIds.length===owners.size?ids:[...ids,...largeIds];
  const tools=loadItems(cache,run.id,'tools',toolTurns+smallTools+(compatible?'':' AND '+visible),toolArgs,compatible?'':'INDEXED BY history_visible_turn').map(item=>project(item,previewTool));
  if(legacyPages.size){
    const keyOf=m=>m.historyItemKey??m.id;
    const small=new Map();
    let group;
    for(const m of messages){if(m.role==='user'&&!m.turnKey){group=[];small.set(keyOf(m),group);}group?.push(m);}
    messages=chronological.flatMap(a=>legacyPages.get(a.id)?.messages||small.get(a.id)||[]);
    for(const page of legacyPages.values())tools.push(...page.tools);
    const position=db.prepare("SELECT position FROM run_items WHERE run_id=? AND collection='tools' AND item_key=?");
    const byKey=new Map(tools.map(t=>[keyOf(t),t]));
    const ordered=[...byKey].map(([key,value])=>({key:Buffer.from(key),value,position:position.get(run.id,key).position}));
    ordered.sort((a,b)=>a.position-b.position||Buffer.compare(a.key,b.key));
    tools.length=0;for(const entry of ordered)tools.push(entry.value);
  }
  const result={...navigation(run),historyGeneration:state.generation,messages,tools,summaryOnly:false,historyBefore:hasOlder?first.id:orphanBefore,
    turnOffset:hasOlder?db.prepare('SELECT count(*) AS n FROM turn_records WHERE task_id=? AND (ordinal,id)<(?,?)').get(run.id,first.ordinal,first.id).n:0,totalTurns:total};
  for(const name of ['plans','taskApps','artifacts','fileChanges'])result[name]=loadItems(cache,run.id,name,selectTurns,ids);
  for(const name of ['questions','approvals'])result[name]=loadItems(cache,run.id,name);
  return result;
}
function workerPage(cache,{id,before,limit,generation}){
  const row=cache.database().prepare('SELECT data FROM runs WHERE id=?').get(id);
  if(!row)return null;
  const run=JSON.parse(row.data);
  const latest=cache.database().prepare('SELECT started_at FROM turn_records WHERE task_id=? ORDER BY ordinal DESC,id DESC LIMIT 1').get(id);
  cold.set(run,{cache,original:run,generation,started:latest?.started_at});
  return page(run,before,limit)||null;
}
function traces(cache,input){
  const {id,turnId,cursor,limit=30}=input;
  if(typeof id!=='string'||typeof turnId!=='string'||!isLimit(limit)||
    cursor!==undefined&&(!Array.isArray(cursor)||cursor.length!==4||!Number.isSafeInteger(cursor[0])||
      !['messages','tools'].includes(cursor[1])||!Number.isSafeInteger(cursor[2])||typeof cursor[3]!=='string'))throw Error('分页位置或大小无效');
  if(input.anchorKey!==undefined){
    if(typeof input.anchorKey!=='string')throw Error('分页位置无效');
    return require('./legacy-history.cjs').traces(cache,input);
  }
  const db=cache.database();
  const tuple='('+order+',collection,position,item_key)';
  const rows=db.prepare('SELECT collection,item_key,position,'+order+' AS ordinal FROM run_items INDEXED BY history_trace_order WHERE run_id=? AND turn_key=? AND '+deferred+
    (cursor?' AND '+tuple+'>(?,?,?,?)':'')+' ORDER BY '+order+',collection,position,item_key LIMIT ?').all(id,turnId,...cursor||[],limit+1);
  const more=rows.length>limit;
  if(more)rows.pop();
  const last=rows.at(-1);
  const result={messages:[],tools:[],cursor:more?[last.ordinal,last.collection,last.position,last.item_key]:null};
  for(const name of ['messages','tools']){
    const keys=rows.filter(row=>row.collection===name).map(row=>row.item_key);
    if(keys.length)result[name]=loadItems(cache,id,name,' AND i.item_key IN ('+keys.map(()=>'?').join(',')+')',keys).map(name==='tools'?previewTool:previewMessage);
  }
  return result;
}
module.exports={page,traces,indexes,workerPage};
