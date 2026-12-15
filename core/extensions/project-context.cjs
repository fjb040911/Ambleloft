'use strict';
const {taskRef}=require('./a2ui/protocol.cjs');
const deny=()=>{throw Error('FORBIDDEN')};
function decode(encoded,action){
 const data=JSON.parse(encoded);
 const string=(s,length=500)=>typeof s==='string'&&s.length<=length;
 const list=(xs,max,check)=>Array.isArray(xs)&&xs.length<=max&&xs.every(check);
 if(!data||typeof data!=='object'||Array.isArray(data))deny();
 if(action==='link'||action==='unlink')return data.changed===true?{changed:true}:deny();
 if(data.hidden===true&&action==='status')return {hidden:true};
 if(action==='directory'&&data.resources!==undefined){
   if(!list(data.resources,200,r=>string(r?.name)&&string(r.id)&&string(r.choice))||
      !list(data.links,500,l=>string(l?.projectId)&&(l.resourceId===null||string(l.resourceId))))deny();
   return {resources:data.resources,links:data.links};
 }
 if(!['ready','idle','warning','error'].includes(data.state)||!string(data.status,100))deny();
 for(const field of ['summary','secondary','current','currentName','help','bindingVersion','notice','activityNote']){
   if(data[field]!==undefined&&!string(data[field]))deny();
 }
 if(data.details!==undefined&&!list(data.details,16,pair=>Array.isArray(pair)&&pair.length===2&&pair.every(s=>string(s))))deny();
 if(data.activity!==undefined&&!list(data.activity,100,row=>string(row?.name)&&string(row.status)&&Number.isFinite(row.time)))deny();
 if(action==='directory')return {state:data.state,status:data.status,help:data.help};
 for(const field of ['linked','history'])if(data[field]!==undefined&&typeof data[field]!=='boolean')deny();
 return data;
}

async function projectContext({service,router,runtime,workspace,taskApps,pageHost,owner},input){
 const {extensionId,revision,action,projectId,runId}=input||{};
 const item=service.items.find(i=>i.id===extensionId);
 const spec=item?.manifest?.contributes?.projectContext;
 if(!spec||typeof revision!=='string'||!['directory','status','link','unlink','open'].includes(action))deny();
 const generation=item.generation;
 const valid=()=>service.items.some(i=>i.id===extensionId&&i.kind==='package'&&i.enabled&&i.trusted&&!i.pending&&i.active===revision&&i.generation===generation);
 const contextId=action==='directory'?pageHost.contexts.get(owner.id)?.projectId:projectId;
 if(!pageHost.allowed(item,contextId,item.manifest.contributes.home.when))deny();
 const run=runId&&runtime.runs.find(r=>r.id===runId);
 const validate=()=>{
   if(!valid()||runId&&(action!=='status'||!run||!runtime.runs.some(r=>r.id===runId&&!r.archivedAt&&r.projectId===projectId&&r.conversationId===run.conversationId)))deny();
 };
 validate();
 if(action!=='directory'&&(typeof projectId!=='string'||!(await workspace.read()).projects.some(p=>p.id===projectId)))deny();
 if(action==='open'){
   validate();
   pageHost.prepareHome(owner,{extensionId,projectId,revision,valid});
   return {};
 }
 const args=action==='directory'?{}:{projectId};
 if(action==='status'&&input.inspect===true)args.inspect=true;
 if(action==='link'||action==='unlink')args.bindingVersion=input.bindingVersion;
 if(action==='link')args.targetProject=input.targetProject;
 const task=run?{ref:taskRef(run,item.id)}:undefined;
 if(task){
   const prior=taskApps.priorSurfaceOperations(run,item);
   if(prior.length)task.priorSurfaceOperations=prior;
 }
 const result=await router.invoke(spec[action],args,{caller:'page',extensionId,owner,task,validate,
   canUseProject:id=>id===projectId,fieldLabels:[{name:'targetProject',label:spec.resource,unit:'',choice:true}]});
 validate();
 if(!result.ok)throw Error(result.error.code);
 return decode(result.value.result,action);
}
module.exports={projectContext};
