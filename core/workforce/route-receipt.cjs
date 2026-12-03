const {select}=require('./branch-routing.cjs');
const label={type:'string',minLength:1,maxLength:80};
const tool={
 name:'space_submit_route',
 description:'Record the branch choice for this attempt. Submit once before delivering the final answer. Does not approve, start or repeat work. Identical submissions return the original receipt.',
 inputSchema:{type:'object',additionalProperties:false,required:['route'],properties:{route:{anyOf:[label,{type:'array',items:label,minItems:1,maxItems:30}]}}},
};

async function submit(service,run,args,validate){
 if(!args||Object.keys(args).length!==1||!Object.hasOwn(args,'route'))throw Error('路由工具只接受 route');
 return service.change(async state=>{
  await service.authorizeRun(run,state);
  validate();
  const ctx=run.collaboration,binding=ctx.projectContext;
  const plan=state.plans.find(p=>p.spaceId===ctx.spaceId&&p.id===binding?.planId);
  const node=plan?.packages.find(p=>p.id===binding.packageId),attempt=node?.attempts.at(-1);
  if(!node||ctx.hostDelegated||node.definition.ownerId!==run.employee?.id||
     node.definition.projectId!==(run.projectId||null)||
     plan.status!=='running'||plan.revision!==binding.planRevision||!node.definition.branches||node.stale||
     !['starting','running','waiting'].includes(node.status)||!['preparing','running','waiting'].includes(run.status)||
     !attempt||attempt.id!==ctx.routeAttemptId||attempt.requestId!==ctx.requestId||attempt.runId&&attempt.runId!==run.id)
   throw Error('当前执行无法提交路由回执');
  const {labels}=select(node.definition.branches,args.route);
  const existing=attempt.routeReceipt;
  if(existing){
   if(existing.runId!==run.id||existing.labels.length!==labels.length||!labels.every(v=>existing.labels.includes(v)))throw Error('本次尝试已提交不同的路由');
   return existing;
  }
  attempt.runId=run.id;
  attempt.routeReceipt={attemptId:attempt.id,runId:run.id,labels,at:new Date().toISOString()};
  return attempt.routeReceipt;
 });
}
// Resolve an already completed delivery without invoking the executor a second time.
function supplyMissing(plans,input){
 return plans.spaces.change(state=>{
  const plan=state.plans.find(p=>p.id===input.planId);
  if(!plan)throw Error('计划不存在');
  plans.spaces.writable(state,plan.spaceId);
  const node=plan.packages.find(p=>p.id===input.packageId),attempt=node?.attempts.at(-1);
  const run=plans.runtime.runs.find(r=>r.id===attempt?.runId);
  if(plans.restartJobs.has(plan.id)||plan.revision!==input.revision||!attempt?.requiresRouteReceipt||
     attempt.id!==input.attemptId||attempt.resultHash!==input.resultHash||run?.status!=='completed'||
     require('./acceptance.cjs').resultHash(run)!==input.resultHash||node.stale||
     node.definition.documentRefs.some(ref=>node.definition.mode==='work'&&state.documents.find(d=>d.id===ref.id)?.adoptedRevision!==ref.revision))
   throw Error('交付或依据已变化，请刷新后核对');
  const fallback=node.definition.branches.find(edge=>edge.label===null);
  const explicitFallback=Array.isArray(input.route)&&input.route.length===0&&fallback;
  const route=explicitFallback?{labels:[],targets:[fallback.targetId]}:select(node.definition.branches,input.route);
  if(attempt.routeReceipt?.source==='user'){
   if(attempt.routeReceipt.labels.length===route.labels.length&&route.labels.every(v=>attempt.routeReceipt.labels.includes(v)))return plan;
   throw Error('已有不同路由回执');
  }
  if(node.status!=='failed'||!attempt.routeError||attempt.routeReceipt)throw Error('此执行未等待补交路由');
  attempt.routeReceipt={source:'user',attemptId:attempt.id,runId:run.id,labels:route.labels,at:new Date().toISOString()};
  attempt.route=route;attempt.status='completed';delete attempt.routeError;
  node.status='review';node.reason='路由已补交，等待验收';
  plan.updatedAt=attempt.routeReceipt.at;
  plan.events.push({seq:plan.events.length+1,type:'route_supplied',detail:node.reason,packageId:node.id,at:plan.updatedAt});
  plans.dirty=true;
  return plan;
 });
}
module.exports={tool,submit,supplyMissing};
