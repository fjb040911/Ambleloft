'use strict';
const {createHash}=require('node:crypto');
const {taskRef}=require('./a2ui/protocol.cjs');
const key='extensions.pendingTaskEvents.v1';
const validId=s=>typeof s==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(s);
const terminal=new Set(['completed','failed','interrupted']);

// Only an approved, project-scoped write can arm a watch. The client cannot
// choose a run, poll target or callback via IPC. Persist references, never output.
class TaskEvents{
 constructor({runtime,router,database,now=Date.now}){
  Object.assign(this,{runtime,router,database,now});
  this.pending=new Map();this.writes=Promise.resolve();this.active=new Set();
 }
 async init(){
  const saved=await this.database.call('readSetting',{key});
  for(const row of saved||[])this.pending.set(row.key,row);
  this.timer=setInterval(()=>this.tick(),1000);this.timer.unref?.();
  this.tick();
 }
 save(){
  const value=[...this.pending.values()].map(({next,attempts,...entry})=>entry);
  const writing=this.writes.then(()=>this.database.call('writeSetting',{key,value}));
  this.writes=writing.catch(()=>{});return writing;
 }
 async destination(){
  const {id,model,baseUrl}=await this.runtime.provider.public();
  if(!id||!model||!baseUrl)throw Error('INVALID_ARGUMENT');
  return {providerId:id,model,baseUrl};
 }
 async startProject(row,event,clientMutationId,validate){
  if(!validId(event.id)||event.state!=='completed'||typeof event.title!=='string'||!event.title.trim()||
     event.title.length>140||typeof event.instruction!=='string'||event.instruction.length>1200||
     !event.data||typeof event.data!=='object'||Buffer.byteLength(JSON.stringify(event))>12000)throw Error('INVALID_ARGUMENT');
  const {projectId,extensionId,providerId,model,baseUrl}=row;
  const source=this.router.service.displayName(this.router.item(row.target));
  validate();
  return this.runtime.start({projectId,providerId,model,prompt:event.title,clientMutationId},
    {expectedBaseUrl:baseUrl,validateTaskEvent:validate,taskEvent:{source,instruction:event.instruction,data:event.data,
     origin:{extensionId,id:event.id,...row.projectOrigin}}});
 }
 async immediate(binding,raw,requestId){
  const {item,projectId,operation,analysis,provider}=binding;
  const row={extensionId:item.id,projectId,target:operation.id,projectOrigin:provider,...analysis};
  return this.startProject(row,JSON.parse(raw),'extension-page-'+requestId,()=>{
   const current=this.router.item(operation.id);
   if(binding.abort.signal.aborted||current.generation!==item.generation||current.active!==item.active)throw Error('FORBIDDEN');
  });
 }
 async watch(binding,raw){
  const {item,operation,context,projectId}=binding;
  if(!raw||!operation.projectScoped||operation.effect!=='write'||!operation.outputSchema?.properties?.taskWatch||(!context.task?.ref&&!binding.analysis))return;
  const {id,operation:local}=JSON.parse(raw);
  if(!validId(id)||!validId(local))throw Error('INVALID_ARGUMENT');
  const target=item.id+'.'+local;
  this.readTarget(item,target);
  if(binding.analysis){
   const token=createHash('sha256').update(JSON.stringify(['project',projectId,target,id])).digest('hex');
   if(this.pending.has(token))return;
   this.pending.set(token,{key:token,id,target,projectId,extensionId:item.id,revision:item.active,
     generation:item.generation,created:this.now(),projectOrigin:binding.provider,...binding.analysis});
   return this.save();
  }
  const run=this.runtime.runs.find(r=>r.projectId===projectId&&taskRef(r,item.id)===context.task.ref);
  if(!run||run.archivedAt||run.remote||run.collaboration||run.employee||run.originHandoff)return;
  const token=createHash('sha256').update(JSON.stringify([context.task.ref,target,id])).digest('hex');
  if(this.pending.has(token))return;
  let card;
  if(context.task.surfaceId)for(const app of this.runtime.taskAppHistory?.(run)??run.taskApps??[]){
   if(app.extensionId===item.id&&app.resourceUri==='a2ui:'+context.task.surfaceId){card=app;break;}
  }
  const row={key:token,id,target,extensionId:item.id,revision:item.active,generation:item.generation,
    runId:run.id,projectId,ref:context.task.ref,appId:card?.id,created:this.now(),providerId:run.providerId,model:run.model,fingerprint:run.providerFingerprint};
  this.pending.set(token,row);
  await this.save();
  if(binding.provider&&this.messages){
   await this.messages.host('taskResumed',{id:item.id,generation:item.generation,runId:run.id}).catch(()=>{});
   this.messages.publish();
  }
 }
 readTarget(item,target){
  const op=item.manifest.operations.find(o=>o.id===target);
  if(!op?.exposeTo.includes('page')||op.effect!=='read'||!op.projectScoped||!op.outputSchema?.properties?.taskResult)throw Error('FORBIDDEN');
 }
 tick(){
  if(this.runtime.closing||this.database.closed)return;
  for(const row of this.pending.values()){
   if(this.active.size>=4)break;
   const key=row.runId||row.key;
   if(this.active.has(key)||row.next>this.now())continue;
   this.active.add(key);
   void this.poll(row).catch(()=>{
    row.attempts=(row.attempts||0)+1;
    row.next=this.now()+Math.min(30000,1000*2**Math.min(row.attempts,5));
   }).finally(()=>this.active.delete(key));
  }
 }
 async remove(row){this.pending.delete(row.key);await this.save();}
 check(row){
  const run=this.runtime.runs.find(r=>r.id===row.runId),item=this.router.item(row.target);
  if(row.projectOrigin&&!row.runId){
   if(this.runtime.closing||item.id!==row.extensionId||item.active!==row.revision||item.generation!==row.generation)throw Error('FORBIDDEN');
   this.readTarget(item,row.target);
   return;
  }
  if(this.runtime.closing||!run||run.archivedAt||run.remote||run.collaboration||run.employee||run.originHandoff||
     run.projectId!==row.projectId||taskRef(run,row.extensionId)!==row.ref||run.providerId!==row.providerId||
     run.model!==row.model||run.providerFingerprint!==row.fingerprint||
     item.id!==row.extensionId||item.active!==row.revision||item.generation!==row.generation)throw Error('FORBIDDEN');
  this.readTarget(item,row.target);
  return run;
 }
 async notify(row,notice){
  if(!this.messages||!notice||typeof notice.title!=='string'||!notice.title.trim()||notice.title.length>140||
     typeof notice.body!=='string'||notice.body.length>600)return;
  const run=this.check(row);
  const result=await this.messages.host('taskResult',{id:row.extensionId,generation:row.generation,
    notice:{eventKey:'task:'+row.key,title:notice.title,body:notice.body,
      severity:notice.severity||'info',category:notice.pending?'actionRequired':'notice'},
    target:run&&{runId:run.id,projectId:run.projectId,extensionId:row.extensionId,eventId:row.id,appId:row.appId}});
  this.messages.publish();
  await this.messages.remind(result);
 }
 async poll(row){
  if(this.runtime.closing)return;
  if(this.now()-row.created>7*86400000)return this.remove(row);
  let run;
  try{run=this.check(row);}catch{return this.remove(row);}
  const clientMutationId='extension-event-'+row.key;
  const admitted=await this.database.call('composerReceipt',{id:clientMutationId});
  if(row.projectOrigin&&admitted&&!run){
   run=this.runtime.runs.find(r=>r.id===admitted.run_id);
   if(!run||run.projectEvent?.id!==row.id||run.projectEvent.extensionId!==row.extensionId)return this.remove(row);
   Object.assign(row,{runId:run.id,ref:taskRef(run,row.extensionId),fingerprint:run.providerFingerprint,notify:true});
   try{this.check(row)}catch{return this.remove(row)}
  }
  if(this.runtime.editing||run&&(!terminal.has(run.status)||[...this.runtime.contexts.values()].some(c=>c.run===run||c.requestRunId===run.id)))return;
  if(admitted&&!row.notify)return this.remove(row);
  const queue=run&&await this.runtime.chatInputs?.snapshot(run.id);
  if(queue?.policy.paused||queue?.deliveries.some(d=>['queued','dispatching'].includes(d.state)))return;
  const result=await this.router.invoke(row.target,{projectId:row.projectId,eventId:row.id},{
    caller:'page',extensionId:row.extensionId,task:row.projectOrigin?undefined:{ref:row.ref,...(run.projectEvent?.extensionId===row.extensionId?{originId:run.projectEvent.id}:{})},canUseProject:id=>id===row.projectId,validate:()=>this.check(row)
  });
  if(!result.ok){
   if(['NOT_FOUND','FORBIDDEN','GRANT_REQUIRED','INVALID_ARGUMENT'].includes(result.error.code))return this.remove(row);
   throw Error('UNAVAILABLE');
  }
  const event=JSON.parse(result.value.taskResult);
  if(event.id!==row.id)return this.remove(row);
  if(event.state==='pending'){
   row.attempts=0;row.next=this.now()+(this.now()-row.created>60000?5000:1250);return;
  }
  if(event.state==='notify'||admitted){
   const failed=admitted&&run.status!=='completed';
   await this.notify(row,failed?{title:'自动分析未完成',body:'打开原任务查看结果。',severity:'warning'}:event.notification);
   return this.remove(row);
  }
  if(event.state!=='completed'||typeof event.title!=='string'||!event.title.trim()||event.title.length>140||
     typeof event.instruction!=='string'||event.instruction.length>1200||!event.data||typeof event.data!=='object'||
     Buffer.byteLength(result.value.taskResult)>12000)return this.remove(row);
  this.check(row);
  if(row.projectOrigin){
   await this.startProject(row,event,clientMutationId,()=>this.check(row));
   row.next=this.now()+1200;
   return;
  }
  const source=this.router.service.displayName(this.router.item(row.target));
  // Composer receipts are persisted atomically with the new turn. On recovery
  // a previously admitted event must never cause a second model call.
  if(event.notification&&this.messages){row.notify=true;await this.save();}
  await this.runtime.start({runId:run.id,prompt:event.title,clientMutationId,model:row.model,providerId:row.providerId},
   {expectedBaseUrl:run.baseUrl,taskEvent:{source,eventId:row.id,appId:row.appId,instruction:event.instruction,data:event.data},validateTaskEvent:()=>this.check(row)});
  if(!row.notify)await this.remove(row);
  else row.next=this.now()+1200;
 }
}
module.exports={TaskEvents};
