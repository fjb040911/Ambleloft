const {observe,valid}=require('./observation-worker.cjs');
const {abortable}=require('../core/automation/inference-deadline.cjs');

function blocking(runtime,context) {
  const others=[...runtime.contexts.values()].filter(c=>c!==context&&(!c.done||c.releasingWorkspace));
  const target=context.reservedTarget;
  const same=others.filter(c=>(c.launched||c.collaborationMode==='work')&&(c.run?.cwd===context.run.cwd || (target && c.reservedTarget &&
    require('../core/workforce/resources.cjs').overlap(target,c.reservedTarget))));
  if(same.length)return {kind:'workspace',tasks:same.flatMap(c=>c.run?[c.run.title||c.run.id]:[])};
}

function setWait(runtime,context,reason){
  const run=context.run;
  if(JSON.stringify(run.queueReason)===JSON.stringify(reason))return;
  run.queueReason=reason;
  if(context.timing&&reason)context.timing.lastQueueReason=reason.kind;
  runtime.changed(run);
}

function abandonObservation(context){
  if(!context)return;
  context.observationEligible=false;
  context.observer?.abort();
}

async function runObserver(runtime,context) {
  const run=context.run,controller=new AbortController();
  context.observer=controller;
  context.observationEligible=false;
  run.queued=false;run.observing=true;delete run.queueReason;runtime.changed(run);
  const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(30000)]);
  let answer;
  try{answer=await abortable(observe(runtime,context,signal),signal);}catch{/* A partial observation cannot complete the assignment. */}
  delete context.observer;delete run.observing;
  if(context.cancelled||context.done||runtime.closing)return;
  if(answer&&!signal.aborted&&!runtime.storagePressure){
    require('./turn-timing.cjs').markTurn(context,'firstResponseMs');
    run.lastEventAt=new Date().toISOString();
    run.messages.find(m=>m.id===context.turnKey).inputDeliveryState='delivered';
    run.messages.push({id:'observation:'+context.turnKey,role:'assistant',phase:'final_answer',text:answer,status:'completed',turnKey:context.turnKey,order:run.nextEventOrder=(run.nextEventOrder||0)+1});
    // The observer made no project changes to attribute to this turn.
    context.observationOnly=true;
    await runtime.finish(context,'completed');
  }else{
    run.queued=true;runtime.changed(run);runtime.drain();
  }
}

function drain(runtime){
  if(runtime.closing)return;
  for(const context of [...runtime.pendingStarts]){
    if(context.done||context.cancelled){
      runtime.pendingStarts=runtime.pendingStarts.filter(c=>c!==context);
      continue;
    }
    if(context.observer||!runtime.pendingStarts.includes(context))continue;
    const reason=runtime.storagePressure?{kind:'storage',tasks:[]}:blocking(runtime,context);
    if(reason){
      const canObserve=!runtime.storagePressure&&context.observationEligible&&
        (!context.observationClassified||valid(context.observationPlan));
      if(canObserve)void runObserver(runtime,context).catch(error=>runtime.finish(context,'failed',error.message));
      else setWait(runtime,context,reason);
      continue;
    }
    runtime.pendingStarts.splice(runtime.pendingStarts.indexOf(context),1);
    context.launched=true;context.run.queued=false;delete context.run.queueReason;
    runtime.changed(context.run);
    void context.launch().catch(error=>runtime.finish(context,'failed',require('./provider.cjs').redact(error.message,context.config.apiKey)));
  }
}
module.exports={blocking,drain,abandonObservation};
