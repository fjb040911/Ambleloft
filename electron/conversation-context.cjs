// Read previews for activity and routine history; preserve original user requirements.
const {reference, range} = require('./runtime-text-cache.cjs');

function excerpt(owner, key, limit) {
  const ref = reference(owner, key);
  return ref ? range(owner, key, undefined, limit).text : (owner[key] || '').slice(-limit);
}

function* backwards(messages,end){for(let i=end-1;i>=0;i--)yield messages[i];}
function recentHistory(run, exclude, budget, perMessage, end = run.messages?.length||0) {
  const sources=[backwards(run.messages,end),require('./active-history.cjs').past(run,{reverse:true,where:" AND coalesce(json_extract(data,'$.kind'),'')<>'reasoning'"})];
  const history = [];
  scan: for(const source of sources)for(const message of source){
    if(budget<=0||history.length===24)break scan;
    if (exclude(message) || message.kind === 'reasoning') continue;
    const text = excerpt(message, 'text', Math.min(perMessage, budget));
    if (!text) continue;
    history.push({role:message.role, text});
    budget -= text.length;
  }
  return history.reverse();
}

function snapshot(run, turnKey, {initial = false, inputId, config, envelope} = {}) {
  const messages = run.messages || [];
  const root = messages.findLast(m => m.id === turnKey);
  const plan = run.plans?.findLast(p => p.turnKey === turnKey);
  const activity = [];
  for (let i = (run.tools || []).length - 1; i >= 0 && activity.length < 6; i--) {
    const t = run.tools[i];
    if (t.turnKey !== turnKey) continue;
    activity.push({label:t.label?.slice(0,160), status:t.status,
      task:excerpt(t,'analysisTask',240), summary:excerpt(t,'detail',320)});
  }
  const updates = (run.conversation?.updates || []).filter(u =>
    u.turnKey === turnKey && u.action === 'execute' && u.inputId !== inputId);
  const ids = new Set(updates.map(u => u.inputId));
  const originals = new Map();
  for (let i = messages.length - 1; i >= 0 && originals.size < ids.size; i--) {
    const m = messages[i], id = m.userInputId || m.formSubmissionId;
    if (m.role === 'user' && ids.has(id)) originals.set(id, m);
  }
  const task = {status:run.status, queued:!!run.queued, ...(run.queueReason?{queueReason:run.queueReason.kind}:{}), ...(run.observing?{observing:true}:{}),
    objective:!initial && root ? root.text : undefined,
    history:recentHistory(run, m => m === root || ids.has(m.userInputId || m.formSubmissionId) || (m.inputDeliveryState && m.inputDeliveryState !== 'delivered') || (inputId && m.userInputId === inputId), 6400, 1600),
    plans:plan ? [{explanation:plan.explanation?.slice(0,320), steps:plan.steps?.slice(0,24).map(s=>({step:s.step?.slice(0,200),status:s.status}))}] : [],
    activity:activity.reverse(), approvals:run.approvals?.length || 0,
    questions:(run.questions || []).slice(-8).flatMap(q=>(q.questions || []).slice(0,4).map(item=>item.question?.slice(0,240)))};
  const scope = require('../core/models/task-priorities.cjs').requirementWindow(updates, u => ({
    version:u.version, state:u.state, text:originals.get(u.inputId)?.text || ''
  }), {config,profile:'conversation-router',envelope:{...envelope,task}});
  return {...task,...scope};
}

function workerHandoff(run, turnKey) {
  const messages = run.messages;
  const currentIndex = messages.findLastIndex(m => m.id === turnKey);
  const end = currentIndex < 0 ? messages.length : currentIndex;
  const checkpoint = run.workerContextCursor;
  const index = checkpoint && checkpoint.threadId === run.threadId
    ? messages.findLastIndex(m => m.id === checkpoint.messageId) : -1;
  const pending = m => m.inputDeliveryState && m.inputDeliveryState !== 'delivered';
  // An acknowledgement of an execution request is already visible in chat.
  // Host-only final answers and subsequent clarifications can carry decisions.
  const exclude = m => m.id === turnKey || pending(m) ||
    (m.agentRole === 'conversation' && m.id === 'conversation:'+m.turnKey && m.phase === 'commentary');
  let history;
  const state=require('./active-history.cjs').active.get(run),db=state?.cache.database();
  const savedCursor=index<0&&db&&checkpoint?.threadId===run.threadId&&typeof checkpoint?.messageId==='string'
    ?db.prepare("SELECT position,item_key FROM run_items WHERE run_id=? AND collection='messages' AND position<? AND json_extract(data,'$.id')=? ORDER BY position DESC,item_key DESC LIMIT 1").get(run.id,state.offsets.messages,checkpoint.messageId):null;
  const oldWorkerAnswer=()=>db?.prepare("SELECT 1 FROM run_items WHERE run_id=? AND collection='messages' AND position<? AND json_extract(data,'$.role')='assistant' AND coalesce(json_extract(data,'$.agentRole'),'')<>'conversation' LIMIT 1").get(run.id,state.offsets.messages);
  if (index < 0 && !savedCursor && (run.threadId || messages.some(m => m.role === 'assistant' && m.agentRole !== 'conversation') || oldWorkerAnswer())) {
    // Existing threads without a confirmed cursor retain the old recovery window.
    history = recentHistory(run, exclude, 144000, 6000, end);
  } else {
    history = [];
    const steered = new Set((run.conversation?.updates || []).filter(u =>
      u.action === 'execute' && ['delivered','applied'].includes(u.state)).map(u => u.inputId));
    const old=index<0?require('./active-history.cjs').past(run,{after:savedCursor,where:" AND coalesce(json_extract(data,'$.kind'),'')<>'reasoning' AND (json_extract(data,'$.role')='user' OR json_extract(data,'$.agentRole')='conversation' OR json_extract(data,'$.id')='observation:'||json_extract(data,'$.turnKey'))"}):[];
    for(const source of [old,messages.slice(index+1,end)])for(const m of source){
      if (exclude(m) || m.kind === 'reasoning' || (m.role !== 'user' && m.agentRole !== 'conversation' && m.id!=='observation:'+m.turnKey)) continue;
      if ((index >= 0 || savedCursor) && (steered.has(m.userInputId) || m.formSubmissionId && m.inputDeliveryState === 'delivered')) continue;
      const text = m.text;
      if (text) history.push({role:m.role,text});
    }
  }
  // Later follow-ups can still be awaiting a routing decision at dispatch.
  return {history, messageId:turnKey};
}

module.exports = {snapshot, workerHandoff};
