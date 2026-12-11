const {randomUUID,createHash}=require('node:crypto');
const {reasoningFields,clearedReasoning}=require('./run-patches.cjs');
const day=86400000;
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fieldsFor=collection=>collection==='messages'?reasoningFields:['detail'];
const safeBody=value=>value==null||typeof value==='string'||Array.isArray(value)&&value.every(safeBody);
const fieldsSize=value=>typeof value==='string'?Buffer.byteLength(value):Array.isArray(value)?value.reduce((sum,v)=>sum+fieldsSize(v),0):0;
const cleanupSchema={
  trace_cleanup_receipts:'CREATE TABLE trace_cleanup_receipts(token TEXT PRIMARY KEY, committed_at TEXT NOT NULL, result TEXT NOT NULL)',
  trace_finished_turns:"CREATE INDEX trace_finished_turns ON run_items(julianday(json_extract(data,'$.timing.finishedAt')),run_id,turn_key) WHERE collection='messages' AND json_extract(data,'$.role')='user' AND json_extract(data,'$.timing.outcome')='completed'",
};
function cleared(item,collection){
  if(collection==='messages')return clearedReasoning(item);
  const next={};
  for(const key of Object.keys(item))if(key!=='detail')Object.defineProperty(next,key,Object.getOwnPropertyDescriptor(item,key));
  return {...next,detail:'',historyCleared:true};
}

function scan(db,exclude=[],now=Date.now(),scope){
  const retentionDays=JSON.parse(db.prepare("SELECT data FROM settings WHERE key='storage.traceRetentionDays'").get()?.data||'60');
  if(!Number.isInteger(retentionDays)||retentionDays<1||retentionDays>36500)throw Error('存储保留期限无效');
  const cutoff=new Date(now-retentionDays*day).toISOString();
  const protectedIds=new Set(exclude);
  const workforce=JSON.parse(db.prepare("SELECT data FROM settings WHERE key='workforce.spaces.v1'").get()?.data||'{}');
  function protect(value){
    if(typeof value==='string')protectedIds.add(value);
    else if(value&&typeof value==='object')Object.values(value).forEach(protect);
  }
  protect(workforce);
  const turns=db.prepare(`SELECT i.run_id,i.turn_key,i.data AS user,r.data AS meta FROM run_items i JOIN runs r ON r.id=i.run_id
    WHERE i.collection='messages' AND json_extract(i.data,'$.role')='user' AND json_extract(i.data,'$.timing.outcome')='completed'
    AND julianday(json_extract(i.data,'$.timing.finishedAt'))<julianday(?) AND r.archived_at IS NOT NULL ${scope?'AND i.run_id=? AND i.turn_key=?':''} ORDER BY i.run_id,i.position`);
  const dependencies=db.prepare(`SELECT
    EXISTS(SELECT 1 FROM input_requests WHERE run_id=?) OR EXISTS(SELECT 1 FROM form_instances WHERE run_id=?) OR
    EXISTS(SELECT 1 FROM chat_inputs WHERE run_id=?) OR EXISTS(SELECT 1 FROM input_mutations WHERE run_id=?) OR EXISTS(SELECT 1 FROM investigation_jobs WHERE run_id=?) OR
    EXISTS(SELECT 1 FROM task_context_snapshots WHERE conversation_id=?) OR
    EXISTS(SELECT 1 FROM automation_turns WHERE conversation_id=? AND turn_id=?) OR
    EXISTS(SELECT 1 FROM run_items WHERE run_id=? AND collection NOT IN ('messages','tools','modelRequests')) AS blocked`);
  const items=db.prepare('SELECT collection,item_key,position,data FROM run_items WHERE run_id=? AND turn_key=? ORDER BY collection,position,item_key');
  const references=db.prepare('SELECT field,length,revision FROM run_texts WHERE run_id=? AND collection=? AND item_key=? ORDER BY field');
  const reasons={protected:0,incomplete:0,ambiguous:0};
  const candidates=[];
  for(const row of turns.iterate(cutoff,...scope?[scope.id,scope.turnId]:[])){
    const run=JSON.parse(row.meta),user=JSON.parse(row.user),id=row.run_id,turnId=row.turn_key;
    if(user.turnKey||user.id!==turnId||!/(?:Z|[+-]\d{2}:\d{2})$/i.test(user.timing.finishedAt)){reasons.ambiguous++;continue;}
    if(protectedIds.has(id)||protectedIds.has(run.conversationId)||run.status!=='completed'||!Number.isFinite(Date.parse(run.archivedAt))||
      run.collaboration||run.originHandoff||run.employee||run.saveIssue||run.workEvidence?.length||run.legalHold||run.retentionPolicy||
      !run.conversationId||dependencies.get(id,id,id,id,id,run.conversationId,run.conversationId,turnId,id).blocked){reasons.protected++;continue;}
    const bounds=db.prepare('SELECT ordinal,(SELECT min(n.ordinal) FROM turn_records n WHERE n.task_id=t.task_id AND n.ordinal>t.ordinal) AS end FROM turn_records t WHERE task_id=? AND id=?').get(id,turnId);
    if(!bounds){reasons.ambiguous++;continue;}
    let final=false,protectedTurn=false;
    const selected=[],state=createHash('sha256');
    for(const row of items.iterate(id,turnId)){
      const item=JSON.parse(row.data),name=row.collection;
      const allRefs=references.all(id,name,row.item_key);
      state.update(digest([name,row.item_key,row.position,row.data,allRefs]));
      if((name==='messages'||name==='tools')&&item.id!==row.item_key){protectedTurn=true;break;}
      if(name==='messages'&&(row.position<bounds.ordinal||bounds.end!==null&&row.position>=bounds.end)){protectedTurn=true;break;}
      if(item.formSubmissionId||item.inputRecord||item.nativeActivity||item.attachments?.length||item.reasoningEvidence){protectedTurn=true;break;}
      if(name==='messages'&&item.role==='assistant'&&!item.kind&&item.phase==='final_answer'){
        final=!!item.text?.trim()||allRefs.some(r=>r.field==='["text"]'&&r.length>0);
      }
      if(name==='tools'&&(item.type!=='commandExecution'||item.status!=='completed')){protectedTurn=true;break;}
      if(!(name==='messages'&&item.role==='assistant'&&item.kind==='reasoning'&&!item.agentRole||name==='tools'))continue;
      const keys=fieldsFor(name);
      if(!keys.every(key=>safeBody(item[key]))){protectedTurn=true;break;}
      const refs=allRefs.filter(r=>keys.includes(JSON.parse(r.field)[0]));
      const bytes=keys.reduce((sum,k)=>sum+fieldsSize(item[k]),0)+refs.reduce((sum,r)=>sum+r.length*2,0);
      if(bytes)selected.push({name,key:row.item_key,fields:refs.map(r=>r.field),bytes,revision:digest([row.data,refs])});
    }
    if(protectedTurn||!final||!selected.length){if(protectedTurn)reasons.protected++;else reasons.incomplete++;continue;}
    candidates.push({id,turnId,projectId:run.projectId||null,finishedAt:user.timing.finishedAt,items:selected,revision:digest([row.meta,row.user,state.digest('hex')])});
  }
  return {candidates,reasons,excluded:Object.values(reasons).reduce((a,b)=>a+b,0),cutoff,retentionDays};
}
function createTraceMaintenance(db,transaction){
  const previews=new Map();
  function preview({exclude=[],projectId,ownerId}={}){
    const now=Date.now();
    for(const [id,v] of previews)if(v.expires<=now)previews.delete(id);
    if(previews.size>=16)previews.delete(previews.keys().next().value);
    const {candidates,reasons,excluded,cutoff,retentionDays}=scan(db,exclude,now),token=randomUUID();
    const selected=candidates.filter(c=>projectId===undefined||c.projectId===projectId);
    previews.set(token,{ownerId,expires:now+5*60000,turns:selected.map(({id,turnId,revision})=>({id,turnId,revision}))});
    return {token,cutoff,excluded,reasons,retentionDays,projects:[...new Set(candidates.map(c=>c.projectId))],turns:selected.length,
      count:selected.reduce((n,c)=>n+c.items.length,0),bytes:selected.reduce((n,c)=>n+c.items.reduce((s,i)=>s+i.bytes,0),0)};
  }
  // Receipts contain aggregates only. The private manifest stores physical
  // turn identity and revision, never a body. Rows disappear as turns finish.
  const active=()=>db.prepare("SELECT result FROM trace_cleanup_receipts WHERE json_extract(result,'$.status') IN ('running','paused') LIMIT 1").get();
  const current=()=>{const row=active();return row?JSON.parse(row.result):null;};
  const manifestKey=(token,position)=>'storage.traceJob.'+token+'.'+position;
  const put=db.prepare('INSERT INTO settings(key,data) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data');
  const receipt=db.prepare('INSERT INTO trace_cleanup_receipts VALUES(?,?,?) ON CONFLICT(token) DO UPDATE SET committed_at=excluded.committed_at,result=excluded.result');
  const save=job=>receipt.run(job.token,new Date().toISOString(),JSON.stringify(job));
  const get=token=>{const row=db.prepare('SELECT result FROM trace_cleanup_receipts WHERE token=?').get(token);return row&&JSON.parse(row.result);};
  function batch(job,exclude){
    const updates=[];
    let budget=32,turnBudget=8;
    while(job.position<job.total&&budget>0&&turnBudget-->0){
      const key=manifestKey(job.token,job.position);
      const scope=JSON.parse(db.prepare('SELECT data FROM settings WHERE key=?').get(key).data);
      const batchTime=Date.now();
      const c=scan(db,exclude,batchTime,scope).candidates.find(c=>c.revision===scope.revision);
      if(!c)job.skipped++;
      else{
        const changed={id:c.id,messages:[],tools:[]};
        const chosen=c.items.slice(0,budget);
        for(const item of chosen){
          const args=[c.id,item.name,item.key];
          const row=db.prepare('SELECT data FROM run_items WHERE run_id=? AND collection=? AND item_key=?').get(...args);
          db.prepare('UPDATE run_items SET data=? WHERE run_id=? AND collection=? AND item_key=?').run(JSON.stringify(cleared(JSON.parse(row.data),item.name)),...args);
          for(const field of item.fields)db.prepare('DELETE FROM run_texts WHERE run_id=? AND collection=? AND item_key=? AND field=?').run(...args,field);
          changed[item.name].push(item.key);job.count++;job.bytes+=item.bytes;
        }
        updates.push(changed);budget-=chosen.length;
        if(chosen.length<c.items.length){
          // The next revision includes our own committed markers as well as
          // untouched answers and body references. No other writer can enter.
          const remaining=scan(db,exclude,batchTime,scope).candidates[0];
          if(!remaining)throw Error('清理记录已变化，请重新预览');
          scope.revision=remaining.revision;
          put.run(key,JSON.stringify(scope));break;
        }
        job.turns++;
      }
      db.prepare('DELETE FROM settings WHERE key=?').run(key);job.position++;
    }
    job.sequence++;
    if(job.position===job.total)job.status='complete';
    save(job);return {...job,updates};
  }
  function execute({token,confirmed,exclude=[],ownerId}){
    if(confirmed!==true||typeof token!=='string')throw Error('请先确认清理范围');
    const result=transaction(()=>{
      const prior=get(token);
      if(prior)return {...prior,updates:[]};
      const selection=previews.get(token);
      if(!selection||selection.ownerId!==ownerId||selection.expires<=Date.now())throw Error('清理预览已失效，请重新预览');
      if(active())throw Error('请先完成当前清理任务');
      selection.turns.forEach((turn,i)=>put.run(manifestKey(token,i),JSON.stringify(turn)));
      return batch({token,total:selection.turns.length,position:0,sequence:0,status:'running',turns:0,count:0,bytes:0,skipped:0},exclude);
    });
    previews.delete(token);return result;
  }
  function step({token,sequence,exclude=[]}){
    return transaction(()=>{
      const job=get(token);
      if(!job)throw Error('清理任务不存在');
      return job.status==='running'&&job.sequence===sequence?batch(job,exclude):{...job,updates:[]};
    });
  }
  function control({token,action}){
    if(!['pause','resume'].includes(action))throw Error('清理操作无效');
    return transaction(()=>{
      const job=get(token);
      if(!job)throw Error('清理任务不存在');
      if(['running','paused'].includes(job.status)){
        const status=action==='pause'?'paused':'running';
        if(job.status!==status){job.status=status;job.sequence++;save(job);}
      }
      return job;
    });
  }
  return {preview,execute,step,control,status:({token}={})=>token?get(token):current()??JSON.parse(db.prepare("SELECT result FROM trace_cleanup_receipts WHERE json_extract(result,'$.status')='complete' ORDER BY committed_at DESC LIMIT 1").get()?.result||'null')};
}
module.exports={cleanupSchema,cleared,scan,createTraceMaintenance};
