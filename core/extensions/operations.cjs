const {randomUUID,createHash}=require('node:crypto');
const {compileCondition}=require('./condition.cjs');const {failure}=require('./hosts.cjs');
const codeOf=e=>e.code||String(e.message).split(':')[0];
function redactInput(value){if(Array.isArray(value))return value.map(redactInput);if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,/secret|token|password|credential|authorization|api.?key/i.test(k)?'[redacted]':redactInput(v)]));return value;}
// Project selection belongs to the host. Keep the original schema for validation
// and page callers, but don't ask an agent to discover opaque workspace IDs.
function reservedPreview(item,operation){
 return operation.inputSchema?.properties?.reviewedChange&&
   require('./review-proposal.cjs').targets(item).some(o=>o.id===operation.id);
}
function agentInput(operation,context,item){
 const schema=operation.inputSchema;
 if(context.caller!=='agent'||!context.projectId||!operation.projectScoped)return schema;
 const hideReview=reservedPreview(item,operation);
 if(!schema?.properties?.projectId&&!hideReview)return schema;
 const {projectId,...properties}=schema.properties;
 if(hideReview)delete properties.reviewedChange;
 return {...schema,properties,required:(schema.required||[]).filter(k=>k!=='projectId'&&(!hideReview||k!=='reviewedChange'))};
}
class OperationRouter{
 constructor({service,confirm,workspace,publishWorkspace,openConversation,prepareOperation}){Object.assign(this,{service,confirm,workspace,publishWorkspace,openConversation,prepareOperation});this.pending=new Set();}
 item(id){const item=this.service.items.find(i=>i.kind==='package'&&i.manifest.operations?.some(op=>op.id===id));if(!item)throw failure('NOT_FOUND','Operation not found');if(!item.enabled||!item.trusted||item.pending)throw failure('FORBIDDEN','Extension unavailable');return item;}
 async check(binding){binding.enterpriseGuard?.();const {context,operation,input,item}=binding;await context.validate?.();if(context.signal?.aborted)throw failure('CANCELLED','Cancelled');const current=this.item(operation.id);if(current.generation!==item.generation||current.active!==item.active)throw failure('FORBIDDEN','Extension changed');
  if(!operation.exposeTo.includes(context.caller)||context.extensionId&&context.extensionId!==item.id)throw failure('FORBIDDEN','Operation is not exposed');
  // This binding comes from the host task, never from the operation input.
  if(context.workspaceExpert !== undefined){
   const expert=context.workspaceExpert;
   const profile=item.manifest.contributes?.workspace?.experts?.find(e=>e.id===expert?.id);
   const personal=expert?.source==='workforce';
   const scoped=personal||profile?.capabilityProtocol;
   if(context.caller!=='agent'||!operation.projectScoped||!this.workspace||(!personal&&!profile)||
      scoped&&!require('./workspace-expert.cjs').permits(expert,context.projectId,operation.id)||
      expert.extensionId!==item.id||expert.revision!==item.active||
      operation.effect!=='read'||(!personal&&!profile.operations.includes(operation.id)))
    throw failure('FORBIDDEN','Operation outside workspace expert scope');
  }
  if(operation.projectScoped&&(!binding.projectId||context.caller==='agent'&&context.projectId!==binding.projectId))throw failure('FORBIDDEN','Project mismatch');
  if(operation.projectScoped||context.caller==='agent'&&context.projectId&&this.workspace){
   const project=(await this.workspace.read()).projects.find(p=>p.id===(binding.projectId||context.projectId));
   if(!project||context.canUseProject&&!context.canUseProject(project.id))throw failure('FORBIDDEN','Project unavailable');
   if(context.workspaceExpert && project.type!=='extension')throw failure('FORBIDDEN','Workspace expert requires a provider project');
   if(project.type==='extension'){
    const spec=item.manifest.contributes?.workspace;
    if(!spec||item.id!==project.provider.extensionId||!operation.projectScoped||
       context.caller==='agent'&&!spec.agentOperations.includes(operation.id))throw failure('FORBIDDEN','Wrong provider');
    binding.provider={scope:project.provider.scope,externalProjectId:project.provider.externalProjectId};
   }
  }
  if(input?.projectId!==undefined&&input.projectId!==binding.projectId)throw failure('FORBIDDEN','Project mismatch');
  const types={'project.exists':'boolean'},values={'project.exists':!!binding.projectId};for(const k of item.manifest.contextKeys||[]){types[k.key]=k.type;values[k.key]=this.service.hosts.entries.get(item.id)?.context[k.key]??k.default;}
  if(operation.enablement&&!compileCondition(operation.enablement,types)(values))throw failure('FORBIDDEN','Operation disabled');
  for(const capability of operation.requiredPermissions||[])await this.service.check({id:item.id,generation:item.generation,projectId:binding.projectId},capability,binding.projectId);
 }
 async list(context){
  const result=[];
  for(const item of this.service.items)for(const operation of item.manifest?.operations||[]){
   if(!operation.exposeTo?.includes(context.caller))continue;
   try{
    await this.check({item,operation,context,input:{},projectId:context.projectId});
    const localize=text=>this.service.localized(item,text);
    const hint=operation.discovery;
    const discovery=hint&&{summary:localize(hint.summary),...(hint.examples?{examples:hint.examples.map(localize)}:{})};
    result.push({id:operation.id,title:localize(operation.title),description:localize(operation.description),
      ...(discovery?{discovery}:{}),inputSchema:agentInput(operation,context,item),exposeTo:operation.exposeTo,
      ...(operation._meta?{_meta:operation._meta}:{}),effect:operation.effect,risk:operation.risk});
   }catch{ /* Omit unavailable operations and their hints together. */ }
  }
  return result;
 }
 invalidate(id){for(const b of this.pending)if(b.item.id===id)b.abort.abort();}
 async invoke(operationId,input,context){const requestId=randomUUID();let binding;
  try{
   const item=structuredClone(this.item(operationId)),operation=item.manifest.operations.find(op=>op.id===operationId);
   // Reject forged dispatches here. Reopening a saved surface only checks
   // current project access and must never require or recreate a live grant.
  if(input&&Object.hasOwn(input,'reviewedChange')&&reservedPreview(item,operation)&&
     (context.reviewedPreview!==true||context.caller!=='agent'||context.workspaceExpert||context.extensionId!==item.id))
    throw failure('FORBIDDEN','Review preview reserved for host');
   if(context.caller==='agent'&&context.projectId&&operation.projectScoped&&operation.inputSchema?.properties?.projectId
      &&input&&typeof input==='object'&&!Array.isArray(input)&&!Object.hasOwn(input,'projectId')){
    input={...input,projectId:context.projectId};
   }
   let message='工具参数无效，请核对该操作声明的输入格式。';
   const valid=await this.service.packages.validateValue(operation.inputSchema,input,reason=>{message=reason;});
   input=structuredClone(input);const abort=new AbortController();const cancel=()=>abort.abort();context.signal?.addEventListener('abort',cancel,{once:true});
   binding={item,operation,input,context:{...context,signal:abort.signal},projectId:operation.projectScoped?(context.caller==='agent'?context.projectId:input?.projectId):undefined,abort,cancel,sourceSignal:context.signal,started:false};this.pending.add(binding);if(context.signal?.aborted)abort.abort();await this.check(binding);
   if(!valid){
    return {ok:false,error:{code:'INVALID_ARGUMENT',message,requestId,effectStatus:'notStarted'}};
   }
   const key='extensions.approval.'+createHash('sha256').update(JSON.stringify([item.id,item.active,item.generation,operation,context.caller,binding.projectId])).digest('hex');
   // Only a provider's own project page may request one new read-only turn.
   const output=operation.outputSchema?.properties;
   const analyze=input?.startAnalysis===true&&operation.inputSchema?.properties?.startAnalysis?.type==='boolean'&&
     operation.effect==='write'&&!!(output?.taskWatch||output?.taskResult);
   if(analyze){
    if(!binding.provider||context.caller!=='page'||context.extensionId!==item.id||context.task||
       context.workspaceTarget?.projectId!==binding.projectId||!this.taskEvents)throw failure('FORBIDDEN','Project page required');
    binding.analysis=await this.taskEvents.destination();
   }
   const eligible=!analyze&&!operation.outputSchema?.properties?.taskWatch&&operation.effect==='write'&&operation.projectScoped&&operation.risk?.reversible===true&&operation.risk.impacts.length===0&&JSON.stringify(redactInput(input))===JSON.stringify(input);
   const exempt=!context.form&&!context.message&&eligible&&await this.service.database.call('readSetting',{key});
   if(operation.enterprise?.interaction==='confirm'){
    if(!this.service.enterprise)throw failure('UNSUPPORTED');
    binding.command=await this.service.enterprise.prepareCommand(binding);
    binding.enterpriseGuard=binding.command.guard;
    await this.check(binding);
   }
   if(operation.effect==='write'&&(!exempt||binding.command)){
    const projectName=binding.projectId?(await this.workspace?.read())?.projects.find(p=>p.id===binding.projectId)?.name:undefined;
    const preview=redactInput(input);
    if(operation.id===item.manifest?.contributes?.workspace?.resources?.connect&&Array.isArray(preview.files)){
      preview.files=preview.files.map(f=>f.name);
      preview.fileSummary=preview.files.length+' 个文件 · '+preview.files.join('、').slice(0,170);
      if(context.resourceTarget)preview.resourceTarget=context.resourceTarget;
    }
    const fields=context.fieldLabels?.filter(f=>f.choice?typeof preview[f.name]==='string'&&preview[f.name].length<=200:Number.isFinite(preview[f.name]))
      .map(f=>({label:f.label,unit:f.unit,value:preview[f.name]}));
    const answer=await this.confirm(binding,{kind:'operation',extensionName:this.service.displayName(item),extensionId:item.id,capabilities:operation.requiredPermissions||[],title:this.service.localized(item,operation.title)+(analyze?' · 新建只读分析聊天（'+binding.analysis.model+'，可能产生模型费用）':''),description:binding.command?.summary||this.service.localized(item,operation.description),project:projectName||binding.projectId,caller:context.caller,impact:operation.risk?.impacts||[],input:preview,...(fields?.length?{fields}:{}),allowRemember:eligible&&!context.form&&!context.message});
    if(answer&&!answer.cancel&&operation.outputSchema?.properties?.taskWatch)context.onApprovedWatch?.();
    await this.check(binding);if(!answer||answer.cancel)throw failure('CANCELLED','Confirmation cancelled');
    if(answer.remember===true&&eligible&&!context.form&&!context.message)await this.service.database.call('writeSetting',{key,value:true});
   }
   await this.check(binding);
   if(operation.enterprise){
    if(!this.service.enterprise||!context.enterprisePage)throw failure('UNSUPPORTED');
    const auth=this.service.enterprise.capture(item);
    binding.enterpriseGuard??=auth.guard;
    binding.continuationKey=context.enterprisePage.id+':'+operationId+':'+auth.continuationVersion;
   }
   const preparation=this.prepareOperation?.(binding);
   if(preparation){await preparation;await this.check(binding);}
   const value=await this.service.hosts.invoke(item.id,operationId,input,{continuationKey:binding.continuationKey,signal:abort.signal,caller:context.caller,form:context.form,message:context.message,task:binding.projectId?context.task:undefined,workspace:binding.provider,projectId:binding.projectId,timeout:operation.timeoutMs,guard:()=>this.check(binding),onDispatch:async()=>{await context.onDispatch?.();binding.started=true;},resources:(method,params)=>this.resource(binding,method,params)});
   await this.check(binding);
   if(analyze&&value?.taskResult){
    const run=await this.taskEvents.immediate(binding,value.taskResult,requestId);
    await this.check(binding);
    await this.openConversation(context,{kind:'run',recordId:run.id,projectId:binding.projectId});
   }else if(value?.taskWatch)await this.taskEvents?.watch(binding,value.taskWatch);
   if(operation.effect==='read' && context.caller==='agent'){
    // An adapter may attest coverage in its validated output. A successful
    // transport or a returned array alone says nothing about completeness.
    const evidence=value?.queryEvidence;
    const query=evidence && typeof evidence.object==='string' && typeof evidence.scope==='string' &&
      ['complete','partial','unknown'].includes(evidence.completeness) && Array.isArray(evidence.missing) && evidence.missing.every(field=>typeof field==='string')
      ?{object:evidence.object,scope:evidence.scope,completeness:evidence.completeness,missing:evidence.missing}
      :{object:null,scope:null,completeness:'unknown',missing:['actual target identity','verified coverage'],declaredScope:this.service.localized(item,operation.description)};
    const receipt={id:requestId,method:'connector',stage:'returned',observedAt:new Date().toISOString(),
      hostEnvironment:process.platform+'-'+process.arch,operationId,revisionRef:item.generation,
      ...(binding.projectId?{projectRef:binding.projectId}:{}),coverageSource:query.object===null?'unknown':'adapter'};
    return {ok:true,query:{operationId,...query},receipt,value};
   }
   return {ok:true,value};
  }catch(error){const code=require('./errors.cjs').publicCode({code:codeOf(error)});return {ok:false,error:{code,message:code==='INTERNAL'?'Operation failed':code,requestId,effectStatus:binding?.started?'unknown':'notStarted'}};}
  finally{if(binding){binding.sourceSignal?.removeEventListener('abort',binding.cancel);this.pending.delete(binding);}}
 }
 async resource(b,method,params){await this.check(b);
  if(typeof method==='string'&&method.startsWith('enterprise.')){
    if(!this.service.enterprise||!b.operation.enterprise)throw failure('UNSUPPORTED');
    return require('../auth/enterprise/index.cjs').envelope(()=>this.service.enterprise.operation(b,method.slice(11),params));
  }
  if(method==='requestSession'){if(!this.service.authentication)throw failure('UNSUPPORTED','Authentication unavailable');return this.service.authentication.requestSession({id:b.item.id,generation:b.item.generation},params?.resourceId,{...b.context,validate:()=>this.check(b)});}const cap={getProject:'projects.read',getProjectPath:'projects.path.read',createConversation:'conversations.create',openConversation:'conversations.open'}[method];if(!cap||!(b.operation.requiredPermissions||[]).includes(cap))throw failure('FORBIDDEN','Resource not declared by operation');if(method==='createConversation'&&b.operation.effect!=='write')throw failure('FORBIDDEN','Write requires write operation');
  await this.service.check({id:b.item.id,generation:b.item.generation,projectId:b.projectId},cap,b.projectId);
  if(!b.projectId)throw failure('FORBIDDEN','Project required');
  if(method==='openConversation'){if(b.context.caller==='agent')throw failure('INTERACTION_REQUIRED','Open the conversation from an interactive page');const ref=await this.workspace.resolveConversation(params?.conversationId);if(ref.projectId!==b.projectId)throw failure('FORBIDDEN','Project mismatch');await this.check(b);await this.openConversation(b.context,ref);return null;}
  if(params?.projectId!==b.projectId)throw failure('FORBIDDEN','Project mismatch');const project=(await this.workspace.read()).projects.find(p=>p.id===b.projectId);if(!project)throw failure('NOT_FOUND','Project not found');let value;
  if(method==='getProject')value={id:project.id,name:project.name,description:project.description||''};
  else if(method==='getProjectPath')value=project.path;
  else{if(typeof params.title!=='string'||!params.title.trim()||params.title.length>120||params.initialPrompt!==undefined&&(typeof params.initialPrompt!=='string'||params.initialPrompt.length>20000))throw failure('INVALID_ARGUMENT','Invalid conversation');
   // Serialized against revocation/update; mutation and authorization cannot interleave.
   value=await this.service.serial(async()=>{await this.check(b);const id=randomUUID();const state=await this.workspace.patch({changes:[{kind:'draft',action:'put',id,expectedRevision:null,value:{id,projectId:b.projectId,title:params.title,prompt:params.initialPrompt||'',modelId:'',status:'draft',createdAt:new Date().toISOString()}}]});this.publishWorkspace(state);return {id:state.tasks.find(t=>t.id===id).conversationId,projectId:b.projectId,state:'draft'};});
  }await this.check(b);return value;
 }
}
module.exports={OperationRouter,redactInput};
