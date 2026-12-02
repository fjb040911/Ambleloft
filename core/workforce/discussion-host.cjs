const {resolveRemovedChoice,discussionLineage}=require('./removed-provider-choice.cjs');
const {randomUUID}=require('node:crypto');
const {readFileSync}=require('node:fs');
const {stat}=require('node:fs/promises');
const {join,isAbsolute,basename}=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');
const Ajv=require('ajv');
const {generate}=require('../automation/provider.cjs');
const {inferenceDeadline,abortable}=require('../automation/inference-deadline.cjs');
const {normalizeDynamic}=require('../inputs/runtime-definition.cjs');
const {id,text}=require('./contract.cjs');
const {createContribution}=require('./discussion-contract.cjs');
const rules=readFileSync(join(__dirname,'skills/discussion-host/SKILL.md'),'utf8')+'\n'+require('../models/task-priorities.cjs').taskPriorities;
const ruleVersion='discussion-host-v11';
const discussionPlans=require('./discussion-plans.cjs');
const live=new Set(['preparing','started','running','waiting','stopping']);
const str={type:'string',maxLength:8000};
const array=(items,maxItems)=>({type:'array',items,maxItems});
const object=properties=>({type:'object',additionalProperties:false,required:Object.keys(properties),properties});
const itemSchema=object({id:{type:'string',minLength:1,maxLength:100},kind:{enum:['decision','proposal','question','verification']},text:str,sourceIds:array({type:'string'},20)});
const schema=object({action:{enum:['reply','ask','delegate','ready','plan','new-plan','restart-guide','status']},message:str,brief:object({goal:str,items:array(itemSchema,40)}),questions:array(object({label:str,help:str,type:{enum:['textarea','select']},options:array(object({label:str,value:{type:'string',maxLength:100}}),7),defaultValue:{type:'string',maxLength:2000}}),1),delegates:{type:'array',items:object({employeeId:{type:'string'},instruction:str,reason:str})}});
const restartSchema={...schema,properties:{...schema.properties,action:{enum:['restart-guide']},questions:{...schema.properties.questions,maxItems:0},delegates:{...schema.properties.delegates,maxItems:0}}};
const explanationSchema={...schema,properties:{...schema.properties,action:{enum:['reply']},questions:{...schema.properties.questions,maxItems:0},delegates:{...schema.properties.delegates,maxItems:0}}};
const validate=new Ajv({strict:false}).compile(schema),validateExplanation=new Ajv({strict:false}).compile(explanationSchema),validateRestart=new Ajv({strict:false}).compile(restartSchema);
// Put reference constraints inside the inference contract, so invalid citations
// receive the provider's single bounded repair before any state is applied.
function supportsDecision(source){return source.kind==='user'&&source.followupAction!=='reply';}
function schemaForSources(sources,intent,availableExperts){
 const bound=structuredClone(intent==='explain-node'?explanationSchema:intent==='restart-guide'?restartSchema:schema);
 if(availableExperts&&bound.properties.delegates.maxItems!==0){
  bound.properties.delegates.maxItems=availableExperts.length;
 }
 const items=bound.properties.brief.properties.items;
 const ids=[...new Set(sources.map(source=>source.id))];
 items.items.properties.text={...str,pattern:'\\S'};
 items.items.properties.sourceIds={type:'array',minItems:1,maxItems:20,items:ids.length?{type:'string',enum:ids}:{type:'string'}};
 // Apply the same decision-provenance check during bounded inference repair.
 const userIds=sources.filter(supportsDecision).map(s=>s.id);
 items.items.if={properties:{kind:{const:'decision'}}};
 items.items.then=userIds.length?{properties:{sourceIds:{contains:{enum:userIds}}}}:false;
 if(!ids.length)items.maxItems=0;
 return bound;
}
function rootOf(requests,r){const seen=new Set();while(r?.replyTo&&!seen.has(r.id)){seen.add(r.id);const prev=requests.find(p=>p.id===r.replyTo&&p.spaceId===r.spaceId);if(!prev)break;r=prev;}return r?.id;}
function sourcesFor(snapshot,spaceId,root,fromRequestId){
 const requests=snapshot.requests.filter(r=>r.spaceId===spaceId&&rootOf(snapshot.requests,r)===root).sort((a,b)=>a.createdAt.localeCompare(b.createdAt));
 const boundary=fromRequestId?requests.findIndex(r=>r.id===fromRequestId):0;
 if(boundary<0)throw Error('引导来源不存在 / Guide source not found');
 return requests.slice(boundary).flatMap(r=>[
  {id:r.id,kind:'user',text:r.prompt,...(r.composer?.attachments?.length?{attachments:r.composer.attachments}:{} )},
  ...require('./discussion-live.cjs').followupSources(r),
  ...(r.host?.steps||[]).map(step=>({id:step.id,kind:'host',text:step.text})),
  ...r.participants.map(p=>({id:p.contribution?.id||`${r.id}:${p.employeeId}`,kind:'expert',employeeId:p.employeeId,name:p.role?.name,status:p.status,text:p.output||'',runId:p.runId})),
 ]);
}
function checked(result,sources,roster,used,budget){
 if(!validate(result)||!result.message.trim())throw Error('主持人返回格式无效 / Invalid host response');
 const refs=new Map(sources.map(s=>[s.id,s]));
 if(new Set(result.brief.items.map(i=>i.id)).size!==result.brief.items.length)throw Error('方案条目标识重复 / Duplicate brief item');
 for(const i of result.brief.items){
  if(!i.text.trim()||!i.sourceIds.length||i.sourceIds.some(id=>!refs.has(id)))throw Error('方案来源无效 / Invalid brief source');
  if(i.kind==='decision'&&!i.sourceIds.some(id=>supportsDecision(refs.get(id))))throw Error('专家建议不能标记为用户决定 / A decision needs a user source');
 }
 if(result.action==='delegate'){
  if(!result.delegates.length||result.delegates.length>budget||new Set(result.delegates.map(d=>d.employeeId)).size!==result.delegates.length)throw Error('专家委派超出预算或重复 / Invalid delegation budget');
  for(const d of result.delegates)if(!roster.some(e=>e.id===d.employeeId)||used.has(d.employeeId)||!d.instruction.trim()||!d.reason.trim())throw Error('专家未授权或重复委派 / Unauthorized or repeated expert');
 }else if(result.delegates.length)throw Error('当前阶段不能委派 / Unexpected delegation');
 if((result.action==='ask')!==!!result.questions.length)throw Error('补充问题与阶段不符 / Invalid clarification stage');
 return result;
}
const methods={
 async coordinateDiscussion(input,hostContext={}){
  if(this.closing)throw Error('应用正在关闭');
  if(input.intent!==undefined&&!['explain-node','restart-guide'].includes(input.intent))throw Error('不支持的讨论操作 / Unsupported discussion operation');
  if(input.intent==='explain-node'&&(!input.taskContext?.packageId||(!input.taskContext.draftId&&!input.taskContext.planId)||input.answerTo))throw Error('请先选择要解释的节点 / Select a node to explain');
  if(!id(input.clientRequestId)||input.permission&&!['default','full'].includes(input.permission))throw Error('请求无效');
  const receivedAt=new Date().toISOString();
  let prompt=text(input.prompt,'讨论内容',20000);
  this.hostJobs ||= new Map();
  const prepared=await this.change(async s=>{
   this.assertDiscussionAvailable(s,input.clientRequestId,input.replyTo);
   const existing=s.requests.find(r=>r.id===input.clientRequestId);
   if(existing){if(existing.spaceId!==input.spaceId||existing.prompt!==prompt||existing.intent!==input.intent)throw Error('请求标识已使用');return null;}
   const space=this.writable(s,input.spaceId),previous=input.replyTo?s.requests.find(r=>r.id===input.replyTo&&r.spaceId===space.id&&r.mode==='discussion'):null;
   if(input.replyTo&&!previous)throw Error('讨论来源不存在');
   const root=previous?rootOf(s.requests,previous):input.clientRequestId;
   if(s.discussionStates[root]?.status==='closed')throw Error('讨论已关闭');
   if(s.requests.some(r=>rootOf(s.requests,r)===root&&require('./discussion-live.cjs').requestBusy({...r,participants:r.participants.map(p=>({...p,status:this.runtime.runs.find(run=>run.id===p.runId)?.status||p.status}))})))throw Error('上一轮尚未结束');
   if(s.requests.some(r=>rootOf(s.requests,r)===root&&r.documentRefs.some(ref=>s.documents.find(d=>d.id===ref.id)?.deletedAt)))throw Error('本讨论包含已撤回资料，请新建讨论并重新选择来源 / A source was withdrawn; start a new discussion');
   const refs=input.documentRefs||[];
   if(!Array.isArray(refs)||refs.length>8||new Set(refs.map(r=>r.id)).size!==refs.length)throw Error('资料选择无效');
   const documents=refs.map(ref=>{const d=s.documents.find(d=>d.id===ref.id&&d.spaceId===space.id&&!d.deletedAt),v=d?.versions.find(v=>v.revision===(ref.revision||d.revision));if(!v||ref.hash&&ref.hash!==v.hash)throw Error('资料版本已变化');return {id:d.id,title:v.title||d.title,revision:v.revision,hash:v.hash};});
   if(input.taskContext)discussionPlans.context(this,s,space.id,root,input.taskContext);
   const prior=s.requests.filter(r=>rootOf(s.requests,r)===root&&r.host?.brief).sort((a,b)=>a.createdAt.localeCompare(b.createdAt)).at(-1);
   // Validate before saving the message or consuming a clarification answer.
   // The host sees paths, never silently crawls or uploads an attached directory.
   const attachments=input.attachments||[],selectedSkillIds=input.selectedSkillIds||[];
   if(!Array.isArray(attachments)||attachments.length>50)throw Error('最多添加 50 个文件或文件夹 / Select at most 50 attachments');
   for(const file of attachments){if(!file||typeof file.path!=='string'||!isAbsolute(file.path)||file.path.length>4096)throw Error('附件路径无效 / Invalid attachment path');await stat(file.path);}
   if(!Array.isArray(selectedSkillIds)||selectedSkillIds.length>20||selectedSkillIds.some(id=>typeof id!=='string'))throw Error('最多选择 20 个技能 / Select at most 20 skills');
   if(selectedSkillIds.length&&!this.workforce.skills?.prepare)throw Error('技能服务不可用 / Skill service unavailable');
   const skills=selectedSkillIds.length?(await this.workforce.skills.prepare(selectedSkillIds)).snapshots:[];
   const composer={permission:input.permission||'default',attachments:attachments.map(file=>({name:basename(file.path),path:file.path})),selectedSkillIds:[...new Set(selectedSkillIds)],skills};
   const hostRound=previous&&discussionLineage(s.requests,previous).find(round=>round.host);
   const priorChoice=hostRound?.executionModel||hostRound?.host;
   const choice=await resolveRemovedChoice(this.workforce.providers,{providerId:input.providerId,model:input.model},priorChoice,!!previous,hostContext.confirmHistoryDestination);
   input={...input,...choice};
   if(input.answerTo&&(!previous?.host?.question||previous.id!==input.answerTo||previous.host.question.answeredBy))throw Error('补充问题已变化，请重新查看');
   if(input.answerTo){
    const normalized=normalizeDynamic(previous.host.question),checked=require('../forms/runtime-template.cjs').validateValues(normalized.template.steps[0],input.answers||{});
    if(Object.keys(checked.errors).length)throw Error('请完整补充问题 / Complete the requested fields');
    prompt=normalized.template.steps[0].fields.map(f=>f.label+'：'+(f.options?.find(o=>o.value===checked.values[f.name])?.label||checked.values[f.name]||'')).join('\n');
    previous.host.question.answers=checked.values;
   }
   if(input.intent!=='explain-node'&&previous?.host?.question&&!previous.host.question.answeredBy)previous.host.question.answeredBy=input.clientRequestId;
   const r={id:input.clientRequestId,spaceId:space.id,prompt,mode:'discussion',projectId:null,replyTo:previous?.id||null,round:(previous?.round||0)+1,receivedAt,createdAt:new Date().toISOString(),documentRefs:documents,participants:[],discussion:{schemaVersion:1,id:root,mode:'host',provenance:'recorded'},host:{locale:input.locale,...choice,status:'preparing',ruleVersion,revision:1,steps:[],brief:prior?.host.brief||null}};
   r.composer=composer;if(input.intent)r.intent=input.intent;if(input.taskContext)r.taskContext=input.taskContext;s.requests.unshift(r);return {request:r,space};
  });
  if(!prepared)return this.snapshot({output:'preview'});
  return startHostJob.call(this,prepared,input,hostContext);
 },
 async retryDiscussionHost({requestId,expectedRevision,locale},hostContext={}){
  if(this.closing)throw Error('应用正在关闭');
  this.hostJobs ||= new Map();
  const prepared=await this.change(async s=>{
   this.assertDiscussionAvailable(s,requestId);
   const r=s.requests.find(r=>r.id===requestId);
   if(!r?.host||r.host.status!=='failed'||r.host.revision!==expectedRevision||r.liveStopped||this.hostJobs.has(requestId))throw Error('本轮状态已变化，请重新查看');
   const root=rootOf(s.requests,r),space=this.writable(s,r.spaceId);
   if(s.discussionStates[root]?.status==='closed'||s.requests.find(other=>rootOf(s.requests,other)===root)?.id!==requestId)throw Error('讨论已关闭或已进入下一轮');
   const unresolved=r.participants.some(p=>{
    const run=this.runtime.runs.find(run=>run.id===p.runId);
    return !p.runId||(!live.has(run?.status)&&((run?.status||p.status)!=='completed'));
   });
   if(!Number.isInteger(r.host.retryPass)||unresolved)throw Error('请先核对已有操作的执行结果');
   if(s.requests.some(other=>rootOf(s.requests,other)===root&&other.documentRefs.some(ref=>s.documents.find(d=>d.id===ref.id)?.deletedAt)))throw Error('本讨论包含已撤回资料');
   const previous=r.executionModel||r.host;
   const choice=await resolveRemovedChoice(this.workforce.providers,previous,previous,true,hostContext.confirmHistoryDestination);
   if(choice!==previous){Object.assign(r.host,choice);if(r.executionModel)r.executionModel={...r.executionModel,...choice};}
   const resumePass=r.host.retryPass;
   r.host.status='preparing';r.host.revision++;
   delete r.host.retryPass;delete r.host.error;delete r.host.errorCode;delete r.host.finishedAt;
   return {request:r,space,resumePass};
  });
  const r=prepared.request;
  return startHostJob.call(this,prepared,{clientRequestId:r.id,spaceId:r.spaceId,model:r.host.model,providerId:r.host.providerId,locale:r.host.locale||locale},hostContext);
 },
 async stopDiscussionHost({requestId}){
  await this.stopDiscussionFollowups(requestId);
  const job=this.hostJobs?.get(requestId);if(job){job.stopped=true;job.controller.abort(Object.assign(Error('DISCUSSION_STOPPED'),{code:'DISCUSSION_STOPPED'}));}
  const r=(await this.snapshot({output:'status'})).requests.find(r=>r.id===requestId);if(!r)return {stopped:false};
  await Promise.allSettled(r.participants.filter(p=>p.runId&&live.has(p.status)).map(p=>this.runtime.stop(p.runId)));
  if(job)await job.promise;
  return {stopped:!!job||r.participants.length>0};
 }
};
async function startHostJob(prepared,input,hostContext){
  const controller=new AbortController(),job={controller,requestId:input.clientRequestId,spaceId:input.spaceId,promise:null};
  this.hostJobs.set(input.clientRequestId,job);this.spaceLocks.set(input.spaceId,(this.spaceLocks.get(input.spaceId)||0)+1);
  job.promise=coordinate.call(this,prepared,input,hostContext,controller.signal).catch(async error=>{
   const interruptedStream=error.code==='INCOMPLETE_STREAM' && !job.stopped;
   if(!interruptedStream){
    controller.abort();
    const current=(await this.snapshot({output:'status'})).requests.find(r=>r.id===input.clientRequestId);
    await Promise.allSettled((current?.participants||[]).filter(p=>p.runId&&live.has(p.status)).map(p=>this.runtime.stop(p.runId)));
   }
   await this.change(s=>{const r=s.requests.find(r=>r.id===input.clientRequestId);if(r?.host){
    if(interruptedStream && Number.isInteger(error.hostRetryPass))r.host.retryPass=error.hostRetryPass;
    r.host.status=job.stopped?'interrupted':'failed';r.host.error=require('../automation/structured-output.cjs').structuredErrorMessage(error,input.locale);r.host.errorCode=typeof error.code==='string'?error.code:error.message;r.host.finishedAt=new Date().toISOString();if(error.diagnostics)r.host.outputDiagnostics=error.diagnostics;r.host.revision++;
    for(const p of r.participants){
     // A coordination failure is not an expert failure. Keep finished results
     // and errors from the execution itself, including after a user stop.
     const run=this.runtime.runs.find(run=>run.id===p.runId);
     if(run){p.status=run.status;p.error=run.error||undefined;}
     else if(!interruptedStream&&live.has(p.status)){p.status=r.host.status;p.error ||= r.host.error;}
    }
   }});
  }).finally(()=>{this.discussionModelControllers?.delete(input.clientRequestId);this.hostJobs.delete(input.clientRequestId);const n=this.spaceLocks.get(input.spaceId)-1;if(n)this.spaceLocks.set(input.spaceId,n);else this.spaceLocks.delete(input.spaceId);this.publish();});
  return this.snapshot({output:'preview'});
}
async function coordinate({request,space,resumePass=0},input,hostContext,signal){
 const composer=request.composer;
 const selectedSkills=composer.skills.map(({id,name,description,body})=>({id,name,description,instructions:body}));
 const update=fn=>this.change(s=>{signal.throwIfAborted();const current=this.writable(s,space.id);if(current.revision!==space.revision)throw Error('空间分工已变化，请继续讨论以重新协调');if(s.discussionStates[request.discussion.id]?.status==='closed')throw Error('讨论已关闭');if(request.documentRefs.some(ref=>s.documents.find(d=>d.id===ref.id)?.deletedAt))throw Error('引用资料已撤回，请重新选择');const r=s.requests.find(r=>r.id===request.id);const before=r.host.status,applied=fn(r);
   if(before!==r.host.status){
    if(live.has(r.host.status))delete r.host.finishedAt;
    else r.host.finishedAt=new Date().toISOString();
   }
   r.host.revision++;return applied===false?false:r;});
 const documents=await Promise.all(request.documentRefs.map(async ref=>{const d=await this.document(ref);return {id:d.id,title:d.title,revision:d.revision,hash:d.hash,state:d.state,body:d.body};}));
 const projectFacts=require('./project-relations.cjs').projectFacts((await this.workspace.read()).projects,space.projectIds);
 const projects=projectFacts.map(({id,name,type,environment})=>({id,name,type,environment}));
 const employees=(await this.workforce.read()).employees;
 const roster=space.members.flatMap(m=>{const e=employees.find(e=>e.id===m.employeeId);return e?[{id:e.id,name:e.name,responsibilities:e.responsibilities,methods:e.methods,deliverables:e.deliverables,skills:(e.skills||[]).map(s=>({name:s.name,purpose:s.purpose})),assignment:m.assignment,projectIds:m.projectIds}]:[];});
 let config=await abortable(this.workforce.providers.secret(input.providerId,input.model,this.hostJobs.get(request.id)),AbortSignal.any([signal,AbortSignal.timeout(this.hostTimeoutMs||90000)]));
 if(request.host.baseUrl && request.host.baseUrl!==config.baseUrl)throw Error('模型服务地址已变更，请重新确认。');
 await update(r=>{r.host.status='running';r.host.model=config.model||input.model||null;r.host.providerId=config.id||input.providerId||null;});
 const used=new Set(request.participants.map(p=>p.employeeId));
 // Each successful delegation consumes at least one previously unused member.
 // One final synthesis pass remains after the roster is exhausted.
 for(let pass=resumePass;;pass++){
  const availableExperts=roster.filter(member=>!used.has(member.id)).map(member=>member.id);
  signal.throwIfAborted();
  await this.settleDiscussionFollowups(request.id,signal);
  // A follow-up can resume an expert while the coordinator was synthesizing.
  // Re-enter the execution barrier before attempting another summary.
  while(true){
   const latest=(await this.snapshot({output:'status'})).requests.find(r=>r.id===request.id);
   if(!latest.participants.some(p=>live.has(p.status))&&!(latest.followups||[]).some(f=>['queued','processing'].includes(f.state)||f.deliveries?.some(d=>['pending','queued','dispatching'].includes(d.state))))break;
   await delay(this.hostPollMs||500,undefined,{signal});await this.settleDiscussionFollowups(request.id,signal);
  }
  const snapshot=await this.snapshot({topicRequestId:request.id}),current=snapshot.requests.find(r=>r.id===request.id);
  if((current.followups||[]).some(f=>f.state==='failed'||f.deliveries?.some(d=>['failed','unknown','unconfirmed','interrupted'].includes(d.state)))){await update(r=>{r.host.status='needs-input';r.host.error='有更新尚未得到专家确认，请核对投递记录后继续 / Some updates were not confirmed by experts; review before continuing';});return;}
  if(resumePass>0&&current.participants.some(p=>p.status!=='completed')){
   await update(r=>{r.host.status='needs-input';r.host.error=input.locale==='zh-CN'?'请先核对未完成专家的执行记录。':'Review the unfinished expert runs before continuing.';});
   return;
  }
  const requirementRevision=current.requirementsRevision||0,modelRevision=current.modelRevision||0;
  if(current.executionModel){config=await abortable(this.workforce.providers.secret(current.executionModel.providerId,current.executionModel.model,this.hostJobs.get(request.id)),signal);await update(r=>{r.host.model=config.model;r.host.providerId=config.id;});}
  const modelController=new AbortController();this.discussionModelControllers ||= new Map();this.discussionModelControllers.set(request.id,modelController);
  const taskContext=discussionPlans.context(this,snapshot,space.id,request.discussion.id,request.taskContext);
  const sources=sourcesFor(snapshot,space.id,request.discussion.id,taskContext.draft?.sourceFromRequestId);
  await discussionPlans.observe(this,taskContext);
  // Never silently discard earlier decisions or the beginning of an expert response.
  if(JSON.stringify({sources,documents,roster,projects,projectContext:space.projectContext,knownBindings:require('./relation-guide.cjs').knownBindings(snapshot,space),selectedSkills,taskContext}).length>240000)throw Error('讨论资料超过单次上下文上限，请缩小引用范围 / Discussion exceeds the context limit');
  const deadline=inferenceDeadline(AbortSignal.any([signal,modelController.signal]),{timeoutMs:null,idleTimeoutMs:this.hostIdleTimeoutMs||300000}),callSignal=deadline.signal;
  let receivedCharacters=0;
  const activityId=randomUUID();let latestProgress={id:activityId,phase:'waiting',reasoning:'',reasoningFormat:'summary',startedAt:new Date().toISOString()},lastPublished=0,accepting=true;
  const onProgress=async progress=>{
   if(!accepting||callSignal.aborted)return;
   // Only new model text counts as activity; SSE metadata/heartbeats do not.
   const changed=typeof progress.receivedCharacters==='number'?progress.receivedCharacters>0&&progress.receivedCharacters!==receivedCharacters:!!progress.reasoning&&progress.reasoning!==latestProgress.reasoning;
   if(changed){deadline.touch();latestProgress.lastProgressAt=new Date().toISOString();}
   receivedCharacters=progress.receivedCharacters??0;
   const {receivedCharacters:_characters,...displayProgress}=progress;
   // Keep the first attempt visible until its replacement has actual content.
   if(!displayProgress.reasoning && latestProgress.interruption)delete displayProgress.reasoning;
   latestProgress={...latestProgress,...displayProgress};
   const now=Date.now();if(now-lastPublished<120&&progress.phase!=='retrying')return;lastPublished=now;
   await update(r=>{if(accepting&&!callSignal.aborted&&r.host.activity?.id===activityId)r.host.activity={...latestProgress};});
  };
  let output;
  try{
   await update(r=>{r.host.activity=latestProgress;});
   output=await abortable((this.generateDiscussionHost||generate)(config,{prompt:rules+'\n'+require('./task-guide.cjs').rules+(request.intent==='restart-guide'?'\nThe user clicked Restart guide. Return restart-guide. Preserve history, ask one short question about the new goal in message. Empty questions and delegates. Do not reuse unconfirmed old scope.':'')+(request.intent==='explain-node'?'\nREAD-ONLY NODE EXPLANATION: Explain the selected node from taskContext: responsibility, prerequisites, handoffs and acceptance method. Return action reply, empty questions and delegates. Missing facts may be described as unknown; never require forms, relationship confirmation, planning, editing or execution to provide this explanation. Do not claim to have modified anything.':''),input:{locale:input.locale==='zh-CN'?'zh-CN':'en',purpose:space.purpose,projectContext:space.projectContext||{roles:[],relations:[]},knownBindings:require('./relation-guide.cjs').knownBindings(snapshot,space),roster,projects,sources,documents,selectedSkills,brief:current.host.brief,taskContext,latestUserRequest:request.prompt,taskUpdates:require('./discussion-live.cjs').requirements(current),usedExperts:[...used],remainingDelegations:availableExperts.length},outputSchema:schemaForSources(sources,request.intent,availableExperts),budgetProfile:'discussion-host',retryInterruptedStream:true,retryOutputLimit:true,repairInvalidOutput:true,timeoutMs:deadline.timeoutMs},callSignal,onProgress),callSignal);}
  catch(e){if(modelController.signal.aborted&&!signal.aborted){pass--;continue;}if(e.code==='INCOMPLETE_STREAM')e.hostRetryPass=pass;throw e;}
  finally{
   accepting=false;deadline.dispose();latestProgress.finishedAt=new Date().toISOString();
   // Flush throttled progress even on failure/cancellation, without applying a decision.
   await this.change(s=>{const r=s.requests.find(r=>r.id===request.id);if(r?.host?.activity?.id===activityId)r.host.activity={...latestProgress};});
  }
  if(request.intent==='explain-node'&&!validateExplanation(output))throw Error('节点解释未完成，计划未修改。请重试。 / Explanation incomplete; the plan was not changed. Please retry.');
  if(request.intent==='restart-guide'&&!validateRestart(output))throw Error('重新引导未完成，请重试 / Could not restart the guide; please retry');
  const result=checked(output,sources,roster,used,availableExperts.length);
  // Reject an extra top-level task before creating a draft or calling task inference.
  if(['new-plan','restart-guide'].includes(result.action)&&taskContext.topicTaskUnfinished){
   result.action='reply';result.questions=[];result.delegates=[];
   result.message=input.locale==='zh-CN'?'本话题已有未结束任务。可以继续补充或修改当前任务；独立的新目标请另开话题，或在当前任务结束后再创建。':'This topic already has an unfinished task. Refine the current task, or start a separate topic for an independent goal. A next task can be created after this one ends.';
  }
  let question=null;
  if(result.questions.length){
   const fields=result.questions.map((q,i)=>({name:'answer'+i,type:q.type,label:q.label,help:q.help,required:true,...(q.type==='select'?{options:q.options}:{})}));
   // The full explanation belongs in the chat step. The form reason is a short
   // purpose label (max 500 chars), not the host message (up to 8000 chars).
   question={requestKey:randomUUID(),reason:input.locale==='zh-CN'?'确认影响下一步的选择':'Confirm the choice that affects the next step',source:{kind:'dynamic',definition:{title:input.locale==='zh-CN'?'需要你确认':'Your input is needed',fields}},prefill:Object.fromEntries(result.questions.map((q,i)=>['answer'+i,q.defaultValue]).filter(([,v])=>v))};normalizeDynamic(question);
  }
  await this.settleDiscussionFollowups(request.id,signal);
  const accepted=await update(r=>{if((r.modelRevision||0)!==modelRevision||(r.requirementsRevision||0)!==requirementRevision||(r.followups||[]).some(f=>['queued','processing','failed'].includes(f.state)))return false;r.host.activity={...latestProgress,phase:result.action==='delegate'?'experts':'complete'};r.host.brief=result.brief;r.host.steps.push({id:randomUUID(),text:result.message,action:result.action,brief:result.brief,at:new Date().toISOString()});r.host.question=question;r.host.status=['delegate','plan','new-plan'].includes(result.action)?'running':result.action==='ask'?'needs-input':result.action==='ready'?'ready':'completed';});
  if(!accepted){pass--;continue;}
  if(result.action==='restart-guide'){
   signal.throwIfAborted();
   const draft=await this.createTaskDraft({spaceId:space.id,discussionId:request.discussion.id,commandId:request.id,newPlan:true,sourceFromRequestId:request.id});
   await update(r=>{r.host.task={draftId:draft.id,draftRevision:draft.revision,summary:result.message,changes:null,status:'needs-input',restarted:true};r.host.brief={goal:'',items:[]};r.host.status='completed';});return;
  }
  if(['plan','new-plan'].includes(result.action)){
   if(request.host.baseUrl && request.host.baseUrl!==config.baseUrl)throw Error('模型服务地址已变更，请重新确认。');
 await update(r=>{r.host.status='running';r.host.activity={...latestProgress,phase:'planning'};});
   const planningRequest={...request,prompt:request.prompt+'\n\nUser updates:\n'+JSON.stringify(require('./discussion-live.cjs').requirements(current))};
   let task;
   try{task=await discussionPlans.prepare(this,{spaceId:space.id,discussionId:request.discussion.id,request:planningRequest,input:{...input,...current.executionModel},current:taskContext,signal:AbortSignal.any([signal,modelController.signal]),newPlan:result.action==='new-plan'});}
   catch(e){if(modelController.signal.aborted&&!signal.aborted){request.taskContext={...(taskContext.draft?{draftId:taskContext.draft.id}:{}),...(taskContext.selectedPackageId?{packageId:taskContext.selectedPackageId}:{})};pass--;continue;}throw e;}
   if(modelController.signal.aborted){request.taskContext={draftId:task.draftId,draftRevision:task.draftRevision};pass--;continue;}
   await update(r=>{r.host.task=task;r.host.steps.at(-1).text=task.summary;r.host.status=task.status==='ready'?'ready':'needs-input';r.host.activity.phase='complete';});
   const after=await this.settleDiscussionFollowups(request.id,signal);
   if((after.requirementsRevision||0)!==requirementRevision){request.taskContext={draftId:task.draftId,draftRevision:task.draftRevision};await update(r=>{r.host.status='running';});pass--;continue;}return;
  }
  if(result.action==='status')await update(r=>{r.host.progress=taskContext.progress;});
  if(result.action!=='delegate')return;
  const starts=[];
  for(const d of result.delegates){
   signal.throwIfAborted();used.add(d.employeeId);
   const member=space.members.find(m=>m.employeeId===d.employeeId),employee=employees.find(e=>e.id===d.employeeId);
   const priorDiscussion={requestId:request.id,prompt:request.prompt,responses:sources.filter(s=>s.kind==='expert'),sources,brief:result.brief,earlierRounds:[],historyTruncated:false};
   const contribution=createContribution({member,employee,request:{...request,prompt:d.instruction},space,docs:documents,historySpaceIds:[],priorDiscussion});
   const participant={employeeId:d.employeeId,status:'preparing',contribution,instruction:d.instruction,reason:d.reason};
   await update(r=>r.participants.push(participant));
   // The host only needs project identities; delegated experts need the same
   // location facts as direct discussion participants to avoid guessing paths.
   const collaboration={requestId:request.id,spaceId:space.id,spaceName:space.name,purpose:space.purpose,projectContext:{source:'space-context',...space.projectContext,projects:projectFacts},mode:'discussion',assignment:member.assignment,documents,historySpaceIds:[],priorDiscussion,discussionId:request.discussion.id,contributionId:contribution.id,hostDelegated:true,brief:result.brief,sources};
   const permissionRequest=(await this.read()).requests.find(r=>r.id===request.id);
   const start=this.runtime.start({prompt:d.instruction,employeeId:d.employeeId,projectId:null,providerId:permissionRequest.executionModel?.providerId||input.providerId,model:permissionRequest.executionModel?.model||input.model,permission:permissionRequest.executionPermission||permissionRequest.composer.permission,attachments:composer.attachments,selectedSkillIds:composer.selectedSkillIds}, {...hostContext,modelOverride:!!permissionRequest.executionModel,userAuthored:false,collaboration});
   start.then(run=>{if(signal.aborted&&run?.id)void this.runtime.stop(run.id).catch(()=>{});},()=>{});
   starts.push(abortable(start,signal).then(run=>update(r=>{const p=r.participants.find(p=>p.employeeId===d.employeeId);p.runId=run.id;p.status=run.status||'started';p.execution={model:run.model||null};})).catch(async e=>{if(signal.aborted)throw e;await update(r=>{const p=r.participants.find(p=>p.employeeId===d.employeeId);p.status='failed';p.error=e.message;});}));
  }
  await Promise.all(starts);
  // Experts own their execution lifecycle, including time spent waiting for
  // approval or input. Only the discussion's cancellation signal stops this wait.
  while(true){
   signal.throwIfAborted();
   await this.settleDiscussionFollowups(request.id,signal);
   const refreshed=(await this.snapshot({output:'status'})).requests.find(r=>r.id===request.id);
   if(!refreshed.participants.some(p=>live.has(p.status))&&!(refreshed.followups||[]).some(f=>['queued','processing'].includes(f.state)||f.deliveries?.some(d=>['pending','queued','dispatching'].includes(d.state))))break;
   try{await delay(this.hostPollMs||500,undefined,{signal});}
   catch(error){signal.throwIfAborted();throw error;}
  }
  const after=(await this.snapshot({output:'status'})).requests.find(r=>r.id===request.id);
  if((after.followups||[]).some(f=>f.state==='failed'||f.deliveries?.some(d=>['failed','unknown','unconfirmed','interrupted'].includes(d.state)))){await update(r=>{r.host.status='needs-input';r.host.error='有更新尚未得到专家确认，请核对投递记录后继续 / Some updates were not confirmed by experts; review before continuing';});return;}
  if(after.participants.some(p=>p.status!=='completed')){await update(r=>{r.host.status='failed';r.host.error='专家分析未完成，请查看结果后继续 / Expert analysis incomplete; review before continuing';});return;}
 }
}
module.exports={discussionHostMethods:methods,ruleVersion,rules,schema,schemaForSources,sourcesFor,checked,rootOf};
