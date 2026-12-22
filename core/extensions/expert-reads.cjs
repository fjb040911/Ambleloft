'use strict';
const {permits}=require('./workspace-expert.cjs');

// Only plain data queries. Cards, job watchers and interactive operations stay
// on the original task channel. A capability or a model key is never a grant.
function plain(op){
 const input=op.inputSchema,output=op.outputSchema;
 return op.projectScoped && op.effect==='read' && op.exposeTo.includes('agent') &&
  !op._meta && output?.additionalProperties===false && output.properties?.result?.type==='string' &&
  Object.keys(output.properties).every(k=>['result','queryEvidence','reviewPlan','peerReviewKey'].includes(k)) &&
  input?.additionalProperties===false && input.properties && Object.values(input.properties).every(p=>
    ['string','number','integer','boolean'].includes(p.type));
}
function parameters(op,data,projectId){
 if(!data||typeof data!=='object'||Array.isArray(data))throw Error('INVALID_ARGUMENT');
 const entries=Object.keys(data).sort().map(k=>{
  if(['__proto__','prototype','constructor'].includes(k)||!Object.hasOwn(op.inputSchema.properties,k)||
    !['string','number','boolean'].includes(typeof data[k])||k==='projectId'&&data[k]!==projectId||
    typeof data[k]==='number'&&!Number.isFinite(data[k]))throw Error('INVALID_ARGUMENT');
  return [k,data[k]];
 });
 const input=Object.fromEntries(entries.filter(([k])=>k!=='projectId'));
 return {input,key:JSON.stringify([op.id,input])};
}
function resultView(id,input,result){
 if(!result?.ok||typeof result.value?.result!=='string')return {id,input,failed:true};
 const data=result.value.result;
 try{if(JSON.parse(data)?.error)return {id,input,failed:true}}catch{/* plain text */}
 return {id,input,observedAt:result.receipt?.observedAt,query:result.query,
   data:data.slice(0,12000),truncated:data.length>12000};
}
function createReads({item,router,project,owner},base,{signal,task,publish,available,refresh}){
 const projectId=project.id,extensionId=item.id;
 const permitted=new Set(item.manifest.contributes.workspace.capabilityProtocol.provides
   .filter(p=>available.includes(p.id)).map(p=>p.operation));
 const ops=new Map(item.manifest.operations.filter(o=>permitted.has(o.id)&&plain(o)).map(o=>[o.id,o]));
 const cache=new Map();
 function context(role){
  const validate=()=>{signal.throwIfAborted();base.assertCurrent();role.assertCurrent()};
  validate();
  return {caller:'agent',owner,extensionId,projectId,workspaceExpert:role.snapshot,task,signal,validate};
 }
 async function catalog(role){
  if(!ops.size||!role.revalidate)return [];
  const visible=await router.list(context(role));
  return visible.filter(o=>ops.has(o.id)&&permits(role.snapshot,projectId,o.id)).slice(0,16)
    .map(({id,title,description,inputSchema})=>({id,title,description,inputSchema}));
 }
 async function authorize(role,op,input){
  await role.revalidate();
  const ctx=context(role);
  if(!permits(role.snapshot,projectId,op.id))throw Error('FORBIDDEN');
  await router.check({item,operation:op,input,context:ctx,projectId});
  ctx.validate();
  return ctx;
 }
 async function read(role,choice,args,row){
  const op=ops.get(choice.id);
  if(!op||Object.hasOwn(args,'projectId'))throw Error('FORBIDDEN');
  const {key,input}=parameters(op,args,projectId);
  const ctx=await authorize(role,op,input);
  let pending=cache.get(key);
  row.reused=!!pending;
  if(!pending){
   const counter=base.activity.operations.find(o=>o.id===op.id);
   if(!counter)throw Error('FORBIDDEN');
   pending=Promise.resolve().then(()=>router.invoke(op.id,input,ctx)).then(result=>{
    if(!signal.aborted){
     counter[resultView(op.id,input,result).failed?'failed':'returned']++;
     publish();
    }
    return result;
   },err=>{if(!signal.aborted){counter.failed++;publish()}throw err});
   cache.set(key,pending);
  }
  const result=await pending;
  await authorize(role,op,input);
  const view=resultView(op.id,input,result);
  if(!view.failed&&op.outputSchema.properties.reviewPlan?.type==='string'){
   const plan=require('./review-proposal.cjs').decode(result.value.reviewPlan);
   if(plan)Object.defineProperty(view,'plan',{value:plan});
  }
  const reviewKey=result.value?.peerReviewKey;
  if(!view.failed&&!view.truncated&&op.outputSchema.properties.peerReviewKey?.type==='string'&&
     typeof reviewKey==='string'&&/^[a-zA-Z0-9_-]{16,100}$/.test(reviewKey)){
    Object.defineProperty(view,'peerReviewKey',{value:reviewKey});
  }
  row.status=view.failed?'failed':'returned';
  return view;
 }
 // Primary requests still pass the standard guard. Discard every cached
 // observation when the main agent moves on to an interactive operation.
 async function primary(id,data,ctx,invoke){
  const op=ops.get(id);
  if(!op){cache.clear();return invoke()}
  if(ctx.projectId!==projectId||ctx.extensionId!==extensionId||ctx.workspaceExpert)throw Error('FORBIDDEN');
  const {key,input}=parameters(op,data,projectId);
  const pending=cache.get(key);
  if(!pending)return invoke();
  const result=await pending;
  const current=await refresh();
  if(!item.manifest.contributes.workspace.capabilityProtocol.provides.some(p=>p.operation===id&&current.includes(p.id)))throw Error('FORBIDDEN');
  base.assertCurrent();
  await router.check({item,operation:op,input,context:ctx,projectId});
  await ctx.validate();
  if(ctx.signal?.aborted)throw Error('CANCELLED');
  if(cache.get(key)!==pending)return invoke();
  base.activity.routing.reused=(base.activity.routing.reused||0)+1;
  publish();
  return structuredClone(result);
 }
 return {catalog,read,primary};
}
module.exports={createReads,plain,parameters};
