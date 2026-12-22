const {randomUUID}=require('node:crypto');
const {abortable}=require('../core/automation/inference-deadline.cjs');
const {findCodex}=require('./codex-rpc.cjs');
const {prepareEngineHome}=require('./engine.cjs');
const {startChatBridge,usesChat}=require('./chat-bridge.cjs');
const {fingerprint,redact}=require('./provider.cjs');
const {imageInputInstructions}=require('./model-capabilities.cjs');
const choice=config=>({providerId:config.id,model:config.model});
function validate(input){if(!input||typeof input.providerId!=='string'||!input.providerId||typeof input.model!=='string'||!input.model.trim())throw Error('请选择有效的模型服务和模型');}
function confirmCrossing(run,config,input,force=false){
 const crossing=force||run.baseUrl!==config.baseUrl||run.providerId&&run.providerId!==config.id;
 const confirmed=input.confirmProviderChange===true&&(input.confirmedProviderBaseUrl===undefined||input.confirmedProviderBaseUrl===config.baseUrl);
 if(crossing&&!confirmed)throw Error('切换服务需要确认将会话历史发送到新的端点');
}
async function switchModel(input){
 validate(input);
 const run=this.runs.find(r=>r.id===input.runId);if(!run)throw Error('任务不存在');
 if(run.workspaceExpert?.source==='workforce')throw Error('专家任务的模型已固定，请新建任务切换模型。');
 const queued=[...this.contexts.values()].find(c=>c.run===run&&!c.done&&!c.cancelled);
 if(!queued)throw Error('本轮已结束，请为下一轮选择模型');
 if(queued.switchingProviderId)throw Error('执行设置正在切换，请等待结果');
 queued.switchingProviderId=input.providerId;
 try {
 const config=await abortable(this.provider.secret(input.providerId,input.model),AbortSignal.timeout(30000));
 if(queued.done||queued.cancelled||this.closing)throw Error('本轮已结束，请为下一轮选择模型');
 confirmCrossing(run,config,input);
 const previous={providerId:run.providerId,model:run.model};
 if(!queued.launched && (queued.run.queued || queued.observer || queued.routingInitialMessage)){
  if(queued.permissionTransition)throw Error('执行设置正在切换，请等待结果');
  if(run.collaboration)await this.spaces?.authorizeRun(run);
  if(!queued.launched&&!queued.done&&!queued.cancelled&&(queued.run.queued||queued.observer||queued.routingInitialMessage)){
   require('./worker-admission.cjs').abandonObservation(queued);
   if(queued.providerProject)config.analysisOnly=true;
   if(queued.remoteProject)config.remoteOnly=true;
   const record={id:randomUUID(),turnKey:queued.turnKey,requested:choice(config),previous,state:'configured',effective:null,startedAt:new Date().toISOString()};
   queued.pendingModelConfig=config;queued.pendingModelChange=record;this.conversation.stop(queued);delete queued.conversationAbort;queued.config=config;queued.usingProviderId=config.id;delete run.followDefaultProvider;run.modelChange=record;
   this.changed(run);await this.persist(undefined,run);
   return structuredClone(record);
  }
 }
 if(queued.conversationOnly || (queued.conversationPreparation && !queued.launched && !queued.run.queued))throw Error('本轮聊天回复正在完成，请为下一轮选择模型');
 return await require('./permission-switch.cjs').switchPermission.call(this,{runId:run.id,permission:run.permission||'default'}, {
  requested:choice(config),previous,
  reconnect:async(context,check,timeoutMs)=>{
   const deadline=Date.now()+timeoutMs;
   if(context.providerProject)config.analysisOnly=true;
   if(context.remoteProject)config.remoteOnly=true;
   const executable=await findCodex(config.executable);check();
   const home=context.rpcLocation?.home||await prepareEngineHome(this.directory),cwd=context.rpcLocation?.cwd||run.cwd;
   const nextSession=randomUUID();
   const bridge=await startChatBridge(config,nextSession,!usesChat(config),diagnostic=>{if(context.config===config)this.modelDiagnostic(context,diagnostic);},require('../core/project-insights/usage.cjs').observer(this.database,{projectId:run.projectId,runId:run.id,turnId:context.turnKey,providerId:config.id,model:config.model,purpose:'development',origin:run.collaboration?'workforce-expert':'chat'}));
   try{check();}catch(e){bridge?.close();throw e;}
   // Archived engine threads contain the full history. Replace only the transport,
   // model credentials and adapter; the host context and input services survive.
   const oldConfig=context.config;
   this.conversation.stop(context);delete context.conversationAbort;
   await context.rpc.close();
   try{check();}catch(e){bridge?.close();throw e;}
   context.bridge?.close();context.bridge=bridge;
   context.usingProviderId=config.id;context.config=config;context.lastModelDiagnostic=null;
   if(context.engineParameters){const oldImages=imageInputInstructions(oldConfig);context.engineParameters={...context.engineParameters,model:config.model,developerInstructions:(oldImages?context.engineParameters.developerInstructions.replace(oldImages,''):context.engineParameters.developerInstructions)+imageInputInstructions(config)};}
   let rpc;
   rpc=this.rpcFactory({executable,home,cwd,config:bridge?.config||config,extensionMcp:context.extensionChannel?.config,
    notification:m=>{if(context.rpc===rpc)this.notification(context,m);},request:m=>{if(context.rpc===rpc)this.request(context,m);},
    exit:e=>{if(context.rpc===rpc&&!context.done&&!context.permissionTransition)void this.finish(context,'failed',redact(e.message,config.apiKey));}});
   context.rpc=rpc;rpc.setBackpressure?.(this.storagePressure);context.rpcLocation={home,cwd};run.modelSessionId=nextSession;
   await rpc.call('initialize',{clientInfo:{name:'atelier',version:require('../package.json').version}},Math.max(1,deadline-Date.now()));check();rpc.send({method:'initialized',params:{}});
  },
  parameters:()=>({model:config.model,modelProvider:'atelier'}),
  matches:applied=>applied.model===config.model&&applied.modelProvider==='atelier',
  commit:()=>{delete run.followDefaultProvider;run.providerId=config.id;run.model=config.model;run.baseUrl=config.baseUrl;run.providerFingerprint=fingerprint(config);}
 });
 } finally {delete queued.switchingProviderId;}
}
module.exports={switchModel,validate,confirmCrossing,choice};
