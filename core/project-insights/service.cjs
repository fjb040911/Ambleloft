const fail=code=>{throw Object.assign(Error(code),{code});};
const JOB_CAP=32*1024;
class ProjectInsightsService{
 constructor({database,automation,providers}){Object.assign(this,{database,automation,providers});}
 async forExtension(context,method,input){
  if(method==='projects.list')return this.database.call('insightsProjects',{context});
  if(method==='activity.list'||method==='usage.list')return this.database.call('insightsList',{context,kind:method.split('.')[0],input});
  if(!['conversations.readPage','modelJobs.policy','modelJobs.submit','modelJobs.get','modelJobs.cancel'].includes(method))fail('UNSUPPORTED');
  if(!input||typeof input.projectId!=='string'||!input.projectId||input.projectId.length>200)fail('INVALID_ARGUMENT');
  const {projectId}=input;
  if(method==='conversations.readPage')return this.database.call('automationRead',{context,input,projectionPage:input.page??0});
  const policy=await this.database.call('insightsModelPolicy',{context,projectId});
  if(method==='modelJobs.policy'){
   const list=await this.providers.list();
   return {...policy,providerName:list.providers.find(p=>p.id===policy.providerId)?.name||policy.providerId,contractVersion:1,maxInputBytes:JOB_CAP};
  }
  if(method==='modelJobs.submit'){
   const {requestKey,prompt,outputSchema,input:data,sourceRefs}=input;
   if(typeof requestKey!=='string'||!requestKey||requestKey.length>160||typeof prompt!=='string'||!prompt.trim()||prompt.length>4000||!Array.isArray(data)||!data.length||!Array.isArray(sourceRefs)||!sourceRefs.length||sourceRefs.length>100)fail('INVALID_ARGUMENT');
   if(Buffer.byteLength(JSON.stringify(data))>JOB_CAP)fail('QUOTA_EXCEEDED');
   const refs=sourceRefs.map(ref=>{
    const {conversationId,turnId,version}=ref||{};
    if(typeof conversationId!=='string'||!conversationId||conversationId.length>200||typeof turnId!=='string'||!turnId||turnId.length>200||!Number.isSafeInteger(version)||version<1)fail('INVALID_ARGUMENT');
    return {conversationId,turnId,version};
   });
   if(new Set(refs.map(ref=>JSON.stringify(ref))).size!==refs.length)fail('INVALID_ARGUMENT');
   try{await this.automation.extensions.packages.validateValue(outputSchema,null);}catch{fail('INVALID_ARGUMENT');}
   if(policy.paused||!policy.providerId||!policy.model)fail('INTERACTION_REQUIRED');
   let config;try{config=await this.providers.secret(policy.providerId,policy.model);}catch{fail('MODEL_UNAVAILABLE');}
   const job=await this.database.call('automationSubmit',{context,input:{projectId,eventKey:'project-model:'+requestKey,modelJobVersion:1,providerRevision:config.revision||0,expectedProviderId:policy.providerId,expectedModel:policy.model,sourceRefs:refs,prompt,outputSchema,input:data}});
   this.automation.tick();
   return this.result(context,job);
  }
  if(typeof input.id!=='string'||!input.id||input.id.length>200)fail('INVALID_ARGUMENT');
  const job=await this.database.call(method==='modelJobs.get'?'automationGetJob':'automationCancelJob',{context,id:input.id,modelProjectId:projectId});
  if(method==='modelJobs.cancel')this.automation.controllers.get(job.id)?.abort.abort();
  return this.result(context,job);
 }
 async result(context,job){
  const {id,projectId,status,error,result}=job;
  return {id,projectId,status,...(error?{error}:{}),...(result!==undefined?{result}:{}),usageRecords:await this.database.call('insightsModelUsage',{context,id,projectId})};
 }
}
module.exports={ProjectInsightsService};
