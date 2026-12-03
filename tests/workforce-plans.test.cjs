const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {Database}=require('../electron/database.cjs'),{SpaceService}=require('../core/workforce/spaces.cjs');
async function fixture(t,{distinctAlias=false}={}){const root=await fs.mkdtemp(path.join(os.tmpdir(),'amble-plans-')),db=new Database(root);await db.call('ready');await fs.mkdir(path.join(root,'a'));await fs.mkdir(path.join(root,'b'));
 if(distinctAlias)await fs.mkdir(path.join(root,'alias'));
 const projects=[{id:'a',path:path.join(root,'a')},{id:'b',path:path.join(root,'b')},{id:'alias',path:path.join(root,distinctAlias?'alias':'a')}],runtime={runs:[],async start(input,context){const run={id:randomUUID(),status:'running',projectId:input.projectId,employee:{id:input.employeeId},cwd:projects.find(p=>p.id===input.projectId)?.path,workEvidence:[{output:await require('../core/workforce/evidence.cjs').capture(projects.find(p=>p.id===input.projectId)?.path||root)}],collaboration:context.collaboration,messages:[],tools:[]};this.runs.push(run);return run;},async switchPermission(input){const run=this.runs.find(r=>r.id===input.runId);run.permission=input.permission;return {state:'applied',effective:input.permission};},async stop(id){this.runs.find(r=>r.id===id).status='interrupted';}};
 const service=new SpaceService({directory:root,database:db,workspace:{read:async()=>({projects})},workforce:{read:async()=>({employees:[{id:'one'},{id:'two'}]})},runtime});await service.initialize();clearInterval(service.plans.timer);
 const space=await service.save({value:{name:'Multi-repo',purpose:'Verify delivery',projectIds:['a','b','alias'],members:['one','two'].map(employeeId=>({employeeId,assignment:'Design and build',projectIds:['a','b','alias']}))}});
 t.after(async()=>{await service.shutdown();await db.close();await fs.rm(root,{recursive:true,force:true});});return {service,db,runtime,space};}
const unit=(id,projectId,dependencies=[])=>({projectBinding:{responsibility:'Implement assigned module',confirmed:true,relations:['a','b','alias'].filter(target=>target!==projectId).map(targetProjectId=>({targetProjectId,kind:'artifact',description:'Read accepted predecessor deliverables and verify the handoff'}))},id,title:id,ownerId:'one',mode:'work',projectId,instruction:'Implement this unit',dependencies,documentRefs:[],deliverables:'Code and checks',acceptance:'Correct tests with evidence'});
const control=(service,plan,action,packageId)=>service.controlPlan({id:plan.id,expectedRevision:plan.revision,commandId:randomUUID(),action,packageId},{});
for(const status of ['paused','stopped','running'])test(`terminal runs clear stale waiting nodes in ${status} plans without a scheduling context`,async t=>{
 const f=await fixture(t),plan=await f.service.savePlan({spaceId:f.space.id,value:{name:'Recovery',goal:'Keep status synchronized',packages:[unit('first','a'),unit('next','b',['first'])]}});
 await control(f.service,plan,'start');
 const run=f.runtime.runs[0];run.status='waiting';await f.service.plans.reconcile(plan.id);
 await f.service.change(s=>{s.plans[0].status=status;});f.service.plans.contexts.clear();
 run.status='interrupted';run.error='Stopped';
 await f.service.plans.tick();
 const current=(await f.service.read()).plans[0];
 assert.equal(current.packages[0].status,'interrupted');assert.equal(current.packages[0].attempts[0].status,'interrupted');
 assert.equal(current.status,status);assert.equal(current.packages[1].status,'pending');assert.equal(f.runtime.runs.length,1);
});
async function accept(f,plan,packageId,delivery='Produced implementation'){const r=f.runtime.runs.find(r=>r.collaboration.requestId===plan.packages.find(p=>p.id===packageId).attempts.at(-1).requestId);r.status='completed';r.messages=[{role:'assistant',text:delivery}];r.tools=[{name:'exec',output:'tests passed',exitCode:0}];await f.service.plans.reconcile(plan.id);const current=(await f.service.read()).plans[0],p=current.packages.find(p=>p.id===packageId),a=p.attempts.at(-1);await f.service.reviewPlan({planId:plan.id,packageId,attemptId:a.id,resultHash:a.resultHash,note:'Reviewed the recorded test and diff',accepted:true});return current;}
test('LangGraph waits for accepted dependencies, then runs independent projects; a retry preserves other work',async t=>{
 const f=await fixture(t),plan=await f.service.savePlan({spaceId:f.space.id,value:{name:'Delivery',goal:'Contract then parallel modules',packages:[unit('contract','a'),unit('go','a',['contract']),unit('python','b',['contract'])]}});
 await control(f.service,plan,'start');assert.equal(f.runtime.runs.length,1);
 let current=(await f.service.read()).plans[0];assert.equal(current.packages.find(p=>p.id==='go').reason,'等待上游工作包验收');
 await accept(f,current,'contract');await f.service.plans.pulse(plan.id);assert.equal(f.runtime.runs.length,3);
 // Independent packages start concurrently; bind the failure to its request, not array order.
 const goRequest=(await f.service.read()).plans[0].packages.find(p=>p.id==='go').attempts.at(-1).requestId;
 const go=f.runtime.runs.find(r=>r.collaboration.requestId===goRequest);assert.ok(go);go.status='failed';go.error='Check failed';await f.service.plans.reconcile(plan.id);current=(await f.service.read()).plans[0];
 await control(f.service,current,'retry','go');assert.equal(f.runtime.runs.length,4);current=(await f.service.read()).plans[0];assert.equal(current.packages.find(p=>p.id==='go').attempts.length,2);assert.equal(current.packages.find(p=>p.id==='contract').status,'accepted');
 assert.ok(await f.db.call('readSetting',{key:'workforce.graph.v1'}));
});
test('alias paths serialize, cycles fail, and restart never replays unknown side effects',async t=>{
 const f=await fixture(t);await assert.rejects(f.service.savePlan({spaceId:f.space.id,value:{name:'Cycle',goal:'Test',packages:[unit('a','a',['b']),unit('b','b',['a'])]}}),/成环/);
 const plan=await f.service.savePlan({spaceId:f.space.id,value:{name:'Aliased directories',goal:'Serialize writes',packages:[unit('first','a'),unit('second','alias')]}});
 await control(f.service,plan,'start');assert.equal(f.runtime.runs.length,1);
 await f.service.plans.initialize();clearInterval(f.service.plans.timer);assert.equal((await f.service.read()).plans[0].status,'paused');assert.equal(f.runtime.runs.length,1);
 await control(f.service,plan,'pause');assert.equal(f.runtime.runs[0].status,'interrupted');assert.equal((await f.service.read()).plans[0].status,'paused');
});
test('finishing execution releases the directory for an independent task, but never unlocks dependent work before acceptance',async t=>{
 const f=await fixture(t),plan=await f.service.savePlan({spaceId:f.space.id,value:{name:'Repair workflow',goal:'Contract and environment, then implementation',packages:[unit('contract','a'),unit('environment','alias'),unit('api','b',['contract','environment']),unit('web','b',['contract'])]}});
 await control(f.service,plan,'start');assert.equal(f.runtime.runs.length,1);
 let current=(await f.service.read()).plans[0];assert.equal(current.packages[1].reason,'等待同一工作目录中的任务结束');
 f.runtime.runs[0].status='completed';await f.service.plans.pulse(plan.id);
 current=(await f.service.read()).plans[0];assert.equal(current.packages[0].status,'review');assert.equal(current.packages[0].acceptance,undefined);assert.equal(f.runtime.runs.length,2);
 assert.equal(current.packages[1].attempts.length,1);
 f.runtime.runs[1].status='waiting';await f.service.plans.pulse(plan.id);
 current=(await f.service.read()).plans[0];assert.equal(current.packages[1].status,'waiting');
 for(const pkg of current.packages.slice(2)){assert.equal(pkg.status,'pending');assert.equal(pkg.reason,'等待上游工作包验收');assert.equal(pkg.attempts.length,0);}
 const contract=current.packages[0],attempt=contract.attempts[0];
 await f.service.reviewPlan({planId:plan.id,packageId:contract.id,attemptId:attempt.id,resultHash:attempt.resultHash,note:'Reviewed contract output',accepted:true});await f.service.plans.pulse(plan.id);
 current=(await f.service.read()).plans[0];assert.equal(current.packages[2].attempts.length,0);assert.equal(current.packages[3].attempts.length,1);
 assert.equal(f.runtime.runs.length,3);
});
test('dispatch rechecks prerequisite acceptance after eligibility was computed',async t=>{
 const f=await fixture(t),plan=await f.service.savePlan({spaceId:f.space.id,value:{name:'Dispatch gate',goal:'Require current acceptance',packages:[unit('contract','a'),unit('implementation','b',['contract'])]}});
 await control(f.service,plan,'start');await accept(f,(await f.service.read()).plans[0],'contract');
 assert.deepEqual(await f.service.plans.eligible(plan.id),['implementation']);
 for(const status of ['review','rejected','failed','interrupted','pending','stale']){
  await f.service.change(s=>{s.plans[0].packages[0].status=status;});
  await f.service.plans.dispatch(plan.id,'implementation');
  assert.equal((await f.service.read()).plans[0].packages[1].attempts.length,0,status);assert.equal(f.runtime.runs.length,1,status);
 }
 await f.service.change(s=>{Object.assign(s.plans[0].packages[0],{status:'accepted',stale:true});});
 await f.service.plans.dispatch(plan.id,'implementation');assert.equal(f.runtime.runs.length,1);
 await f.service.change(s=>{s.plans[0].packages[0].stale=false;});
 await f.service.plans.dispatch(plan.id,'implementation');assert.equal(f.runtime.runs.length,2);
 const current=(await f.service.read()).plans[0];assert.equal(current.packages[1].reason,'');assert.deepEqual(current.packages[1].attempts[0].dependencies,[{id:'contract',acceptance:current.packages[0].acceptance}]);
});
test('a revised adopted contract invalidates results and downstream acceptance',async t=>{
 const f=await fixture(t),doc=await f.service.saveDocument({spaceId:f.space.id,title:'Contract',body:'Version 1',adopted:true});
 const node=unit('contract','a');node.documentRefs=[{id:doc.id,revision:1,hash:doc.hash}];const plan=await f.service.savePlan({spaceId:f.space.id,value:{name:'Versioned work',goal:'Freeze evidence',packages:[node,unit('downstream','b',['contract'])]}});
 await control(f.service,plan,'start');await accept(f,(await f.service.read()).plans[0],'contract');
 await f.service.saveDocument({id:doc.id,spaceId:f.space.id,expectedRevision:1,title:'Contract',body:'Version 2',adopted:true});
 await f.service.plans.pulse(plan.id);const current=(await f.service.read()).plans[0];assert.equal(current.packages[0].status,'stale');assert.equal(current.packages[1].stale,true);assert.equal(f.runtime.runs.length,1);assert.equal(f.runtime.runs[0].collaboration.documents[0].revision,1);
});

test('acceptance rejects a changed workspace even when the model result is unchanged',async t=>{
 const f=await fixture(t),plan=await f.service.savePlan({spaceId:f.space.id,value:{name:'Evidence',goal:'Bind acceptance to files',packages:[unit('one','a')]}});
 await control(f.service,plan,'start');const run=f.runtime.runs[0];run.status='completed';
 await f.service.plans.reconcile(plan.id);const p=(await f.service.read()).plans[0].packages[0],attempt=p.attempts[0];
 await fs.writeFile(path.join(run.cwd,'changed.txt'),'Changed after execution');
 await assert.rejects(f.service.reviewPlan({planId:plan.id,packageId:p.id,attemptId:attempt.id,resultHash:attempt.resultHash,accepted:true,note:'Review'}),/工作目录.*变化/);
 assert.equal((await f.service.read()).plans[0].packages[0].status,'review');
});

test('AI plan suggestions cannot invent project scope or mutate a saved plan',async t=>{
 const f=await fixture(t);f.service.workforce.providers={secret:async()=>({})};
 const doc=await f.service.saveDocument({spaceId:f.space.id,title:'Boundary',body:'Use an explicit contract',adopted:true});
 f.service.generatePlan=async(_config,request)=>{assert.equal(request.input.documents[0].body,'Use an explicit contract');assert.ok(request.input.projects.every(p=>!p.path));return {name:'Suggested plan',packages:[{...unit('first','a'),documentIds:[doc.id]}]};};
 const suggestion=await f.service.suggestPlan({spaceId:f.space.id,goal:'Build the contract',documentIds:[doc.id]});
 assert.equal(suggestion.value.packages[0].documentRefs[0].revision,1);assert.equal((await f.service.read()).plans.length,0);
 f.service.generatePlan=async()=>({name:'Invalid scope',packages:[{...unit('first','outside'),documentIds:[]}]});
 await assert.rejects(f.service.suggestPlan({spaceId:f.space.id,goal:'Build',documentIds:[]}),/未分配/);
});
test('node permission applies to active execution and validates the mode',async t=>{
 const f=await fixture(t),plan=await f.service.savePlan({spaceId:f.space.id,value:{name:'Permission scope',goal:'Keep executions isolated',packages:[unit('first','a'),unit('second','b')]}});
 const update=permission=>f.service.controlPlan({id:plan.id,expectedRevision:plan.revision,commandId:randomUUID(),action:'permission',confirmed:true,packageId:'first',permission},{});
 await assert.rejects(update('invalid'),/权限模式无效/);
 await update('full');let current=(await f.service.read()).plans[0];assert.equal(current.packages[0].permission,'full');assert.equal(current.packages[1].permission,undefined);
 const calls=[];const original=f.runtime.start.bind(f.runtime);f.runtime.start=async(input,context)=>{calls.push(input);return original(input,context);};
 await control(f.service,current,'start');assert.equal(calls[0].permission,'full');assert.equal(calls[1].permission,'default');
 await update('default');assert.equal(calls[0].permission,'full');assert.equal(f.runtime.runs.find(r=>r.projectId==='a').permission,'default');assert.equal((await f.service.read()).plans[0].packages[0].permissionChange.state,'applied');assert.equal(f.runtime.runs.length,2);
});
test('continuing a paused plan resumes only pause-interrupted work and preserves failed nodes',async t=>{
 const f=await fixture(t),plan=await f.service.savePlan({spaceId:f.space.id,value:{name:'Pause semantics',goal:'Resume precisely',packages:[unit('first','a'),unit('second','b')]}});
 await control(f.service,plan,'start');f.runtime.runs.find(r=>r.projectId==='b').status='failed';await f.service.plans.reconcile(plan.id);
 await control(f.service,plan,'pause');let current=(await f.service.read()).plans[0];assert.equal(current.packages[0].stopReason,'plan-pause');assert.equal(current.packages[0].status,'interrupted');
 await control(f.service,current,'resume');current=(await f.service.read()).plans[0];assert.equal(f.runtime.runs.length,3);assert.equal(current.packages[0].attempts.length,2);assert.equal(current.packages[1].status,'failed');assert.equal(current.packages[1].attempts.length,1);
});
test('plan permission inherits without stopping active work and node overrides survive',async t=>{
 const f=await fixture(t),plan=await f.service.savePlan({spaceId:f.space.id,value:{name:'Inheritance',goal:'No implicit stop',packages:[unit('first','a'),unit('second','b')]}});
 const change=(permission,packageId)=>f.service.controlPlan({id:plan.id,expectedRevision:plan.revision,commandId:randomUUID(),action:'permission',confirmed:true,permission,packageId},{});
 await change('default','second');await change('full');const calls=[],original=f.runtime.start.bind(f.runtime);f.runtime.start=async(input,context)=>{calls.push(input);return original(input,context);};
 await control(f.service,plan,'start');assert.equal(calls[0].permission,'full');assert.equal(calls[1].permission,'default');
 let stopped=0;f.runtime.stop=async()=>{stopped++;};await change('default');assert.equal(stopped,0);
 await change('inherit','second');assert.equal((await f.service.read()).plans[0].packages[1].permission,undefined);
});
test('live permission changes reach both SSH and local runtimes',async t=>{
 const f=await fixture(t),plan=await f.service.savePlan({spaceId:f.space.id,value:{name:'Live permission',goal:'Apply truthfully',packages:[unit('remote','a'),unit('local','b')]}});
 await control(f.service,plan,'start');const remote=f.runtime.runs.find(r=>r.projectId==='a'),local=f.runtime.runs.find(r=>r.projectId==='b');remote.remote={path:'/remote'};remote.permission=local.permission='default';remote.approvals=[{id:'pending'}];f.runtime.changed=()=>{};f.runtime.persist=async()=>{};
 await f.service.controlPlan({id:plan.id,expectedRevision:plan.revision,commandId:randomUUID(),action:'permission',confirmed:true,permission:'full'},{});
 assert.equal(remote.permission,'full');assert.equal(local.permission,'full');assert.deepEqual(remote.approvals,[{id:'pending'}]);assert.equal(remote.status,'running');
});
test('failed node retry uses the selected model without changing other nodes',async t=>{
 const f=await fixture(t),inputs=[],start=f.runtime.start.bind(f.runtime);f.runtime.start=async(input,context)=>{inputs.push(input);return start(input,context);};
 const plan=await f.service.savePlan({spaceId:f.space.id,value:{name:'Recovery',goal:'Recover provider outage',packages:[unit('first','a'),unit('second','b',['first'])]}});
 await control(f.service,plan,'start');f.runtime.runs[0].status='failed';await f.service.plans.reconcile(plan.id);
 const current=(await f.service.read()).plans[0];await f.service.controlPlan({id:plan.id,expectedRevision:current.revision,commandId:randomUUID(),action:'retry',packageId:'first',modelChoice:{providerId:'backup',model:'working-model'}},{});
 assert.equal(inputs.at(-1).providerId,'backup');assert.equal(inputs.at(-1).model,'working-model');
 const saved=(await f.service.read()).plans[0];assert.equal(saved.packages[1].modelChoice,undefined);assert.equal(saved.packages[0].attempts.length,2);
});

test('project relationships persist independently, reject conflicts and do not grant member access',async t=>{
 const f=await fixture(t),value={roles:[{projectId:'a',responsibility:'Web client'}],relations:[{sourceProjectId:'a',targetProjectId:'b',kind:'api',description:'Consume /v1 after the API contract is accepted'}]};
 const saved=await f.service.saveProjectContext({id:f.space.id,expectedRevision:1,value});
 assert.equal(saved.revision,2);assert.deepEqual(saved.members,f.space.members);
 assert.deepEqual((await f.service.read()).spaces[0].projectContext,value);
 await assert.rejects(f.service.saveProjectContext({id:f.space.id,expectedRevision:1,value}),/空间已更新/);
 await assert.rejects(f.service.saveProjectContext({id:f.space.id,expectedRevision:2,value:{...value,relations:[{...value.relations[0],targetProjectId:'outside'}]}}),/不同的项目/);
 assert.equal((await f.service.read()).spaces[0].revision,2);
 const renamed=await f.service.save({id:saved.id,expectedRevision:2,value:{...saved,name:'Renamed'}});assert.deepEqual(renamed.projectContext,value);
 const unlinked=await f.service.save({id:saved.id,expectedRevision:3,value:{...renamed,projectIds:['a'],members:renamed.members.map(m=>({...m,projectIds:['a']}))}});assert.deepEqual(unlinked.projectContext.relations,[]);
});
test('start and dispatch require explicit relationships, and runtime uses the frozen plan snapshot',async t=>{
 const f=await fixture(t),node=unit('consumer','a');delete node.projectBinding;
 let plan=await f.service.savePlan({spaceId:f.space.id,value:{name:'Relationship check',goal:'Use the related service',packages:[node]}});
 await assert.rejects(control(f.service,plan,'start'),/确认项目关系/);assert.equal(f.runtime.runs.length,0);
 // Direct dispatch cannot bypass a blocked start.
 await f.service.change(s=>{s.plans[0].status='running';});await f.service.plans.dispatch(plan.id,node.id);assert.equal(f.runtime.runs.length,0);
 await control(f.service,plan,'pause');
 node.projectBinding={responsibility:'Web client',confirmed:true,relations:[{targetProjectId:'b',kind:'api',description:'Use the agreed endpoint'}]};
 plan=await f.service.savePlan({id:plan.id,expectedRevision:1,spaceId:f.space.id,value:{name:plan.name,goal:plan.goal,packages:[node]}});
 await f.service.saveProjectContext({id:f.space.id,expectedRevision:1,value:{roles:[{projectId:'a',responsibility:'A newer responsibility'}],relations:[]}});
 await control(f.service,plan,'start');assert.equal(f.runtime.runs.length,1);
 const ctx=f.runtime.runs[0].collaboration.projectContext;
 assert.equal(ctx.source,'plan-snapshot');assert.equal(ctx.binding.responsibility,'Web client');assert.equal(ctx.binding.relations[0].targetProjectId,'b');assert.deepEqual(ctx.projects.map(p=>p.id),['a','b']);
 assert.deepEqual((await f.service.read()).plans[0].packages[0].definition.projectBinding,node.projectBinding);
});
test('cross-project prerequisites require a declared handoff and permissions remain enforced',async t=>{
 const f=await fixture(t),source=unit('producer','b'),consumer=unit('consumer','a',['producer']);consumer.projectBinding.relations=[];
 let plan=await f.service.savePlan({spaceId:f.space.id,value:{name:'Handoff',goal:'Verify handoff',packages:[source,consumer]}});
 await assert.rejects(control(f.service,plan,'start'),/前置任务项目/);
 consumer.projectBinding.relations=[{targetProjectId:'b',kind:'artifact',description:'Verify the delivered file hash before reading'}];
 plan=await f.service.savePlan({id:plan.id,expectedRevision:1,spaceId:f.space.id,value:{name:plan.name,goal:plan.goal,packages:[source,consumer]}});
 await f.service.change(s=>{s.spaces[0].members.find(m=>m.employeeId==='one').projectIds=['a'];});
 await assert.rejects(control(f.service,plan,'start'),/获授权/);assert.equal(f.runtime.runs.length,0);
});

test('revising a node replaces the definition, clears retry notes and keeps accepted upstream evidence',async t=>{
 const f=await fixture(t);const first=unit('build','a'),last={...unit('verify','b',['build']),instruction:'Old local tunnel checks',constraints:'Do not deploy'};
 let plan=await f.service.savePlan({spaceId:f.space.id,value:{name:'Delivery',goal:'Old tunnel goal',packages:[first,last]}});
 await control(f.service,plan,'start');plan=(await f.service.read()).plans[0];await accept(f,plan,'build');await f.service.plans.pulse(plan.id);
 const run=f.runtime.runs.at(-1);run.messages=[{role:'assistant',text:'OLD ASSISTANT DEPLOYMENT RESTRICTION'}];run.status='interrupted';await f.service.plans.reconcile(plan.id);
 await f.service.change(s=>s.plans[0].packages[1].rework='OLD RETRY NOTE');
 const value={name:plan.name,goal:'Publicly accessible web and API',packages:[{...first,verification:'',constraints:''},{...last,instruction:'Verify the publicly deployed client and real API',constraints:'Use fictional data',verification:'Browser tests against public URL'}]};
 await assert.rejects(f.service.savePlan({id:plan.id,spaceId:f.space.id,expectedRevision:plan.revision,value}),/暂停/);
 await control(f.service,plan,'pause');const before=structuredClone((await f.service.read()).plans[0]);
 const revised=await f.service.savePlan({id:plan.id,spaceId:f.space.id,expectedRevision:plan.revision,value});
 assert.equal(revised.status,'draft');assert.equal(revised.revision,2);assert.equal(revised.packages[0].status,'accepted');assert.deepEqual(revised.packages[0].acceptance,before.packages[0].acceptance);
 assert.equal(revised.packages[1].rework,undefined);assert.equal(revised.packages[1].definition.constraints,'Use fictional data');assert.deepEqual(revised.packages[1].attempts,before.packages[1].attempts);assert.equal(revised.versions[0].value.packages[1].constraints,'Do not deploy');
 assert.equal(f.runtime.runs.length,2);
 await control(f.service,revised,'start');assert.equal(f.runtime.runs.length,3);
 const request=(await f.service.read()).requests.find(r=>r.id===f.runtime.runs.at(-1).collaboration.requestId);
 assert.match(request.prompt,/Verify the publicly deployed client/);assert.doesNotMatch(request.prompt,/Old local tunnel checks|Do not deploy|OLD RETRY NOTE|OLD ASSISTANT/);assert.match(request.prompt,/任务定义已修订/);
});
test('revising upstream invalidates accepted dependents but preserves every historical attempt',async t=>{
 const f=await fixture(t);let plan=await f.service.savePlan({spaceId:f.space.id,value:{name:'Delivery',goal:'Verify change',packages:[unit('build','a'),unit('verify','b',['build'])]}});
 await control(f.service,plan,'start');await accept(f,(await f.service.read()).plans[0],'build');await f.service.plans.pulse(plan.id);await accept(f,(await f.service.read()).plans[0],'verify');await control(f.service,plan,'pause');
 const before=(await f.service.read()).plans[0];const revised=await f.service.savePlan({id:plan.id,expectedRevision:1,spaceId:f.space.id,value:{name:plan.name,goal:plan.goal,packages:before.packages.map(p=>p.id==='build'?{...p.definition,instruction:'Build a new public client'}:p.definition)}});
 assert.deepEqual(revised.packages.map(p=>p.status),['pending','pending']);assert.ok(revised.packages.every(p=>!p.acceptance));assert.deepEqual(revised.packages.map(p=>p.attempts),before.packages.map(p=>p.attempts));
});


test('confirmed analysis dispatch explains execution phase and preserves exact-output constraints',async t=>{
 const f=await fixture(t);const starts=[];const original=f.runtime.start.bind(f.runtime);f.runtime.start=async(input,context)=>{starts.push(input);return original(input,context);};
 const plan=await f.service.savePlan({spaceId:f.space.id,value:{name:'Sum',goal:'先准备任务，暂不启动。求2+3',packages:[{...unit('sum','a'),mode:'discussion',projectId:null,instruction:'求2+3，只输出5',deliverables:'单独一行5',acceptance:'仅为5',constraints:'不调用工具、不访问网络、不写文件',verification:'人工核对2+3=5'}]}});
 assert.equal(starts.length,0);await control(f.service,plan,'start');assert.equal(starts.length,1);
 assert.match(starts[0].prompt,/用户已确认并启动本计划/);assert.match(starts[0].prompt,/当前工作包：sum/);assert.match(starts[0].prompt,/若要求仅输出指定文本/);assert.match(starts[0].prompt,/不调用工具、不访问网络、不写文件/);assert.doesNotMatch(starts[0].prompt,/报告实际变更、验证命令及结果/);assert.equal(starts[0].permission,'default');
});


test('node permission waits for engine receipt, prevents overlapping changes and preserves attempts',async t=>{
 const f=await fixture(t),plan=await f.service.savePlan({spaceId:f.space.id,value:{name:'Switch',goal:'Live switch',packages:[unit('first','a'),unit('second','b')]}});
 await control(f.service,plan,'start');
 let release,entered;const ready=new Promise(r=>entered=r);const calls=[];
 f.runtime.switchPermission=async input=>{calls.push(input);entered();return new Promise(r=>release=r);};
 const input={id:plan.id,expectedRevision:plan.revision,commandId:randomUUID(),action:'permission',packageId:'first',permission:'full',confirmed:true};
 const changing=f.service.controlPlan(input,{});await ready;
 let current=(await f.service.read()).plans[0];assert.equal(current.packages[0].permissionChange.state,'switching');assert.equal(current.packages[1].permissionChange,undefined);
 await assert.rejects(f.service.controlPlan({...input,commandId:randomUUID()},{}),/正在切换/);
 release({state:'applied',effective:'full'});await changing;
 current=(await f.service.read()).plans[0];assert.equal(current.packages[0].permissionChange.state,'applied');assert.equal(calls.length,1);assert.equal(current.packages[0].attempts.length,1);assert.equal(f.runtime.runs.length,2);
 await f.service.controlPlan(input,{});assert.equal(calls.length,1);
 f.runtime.switchPermission=async()=>{throw Error('engine unavailable');};
 await f.service.controlPlan({...input,commandId:randomUUID(),permission:'default'},{});
 current=(await f.service.read()).plans[0];assert.equal(current.packages[0].permissionChange.state,'failed');assert.equal(current.packages[0].permissionChange.effective,null);assert.match(current.packages[0].permissionChange.error,/engine unavailable/);
});
test('full access including inherited full access requires confirmation before saving',async t=>{
 const f=await fixture(t),plan=await f.service.savePlan({spaceId:f.space.id,value:{name:'Confirm',goal:'Permission boundary',packages:[unit('first','a')]}});
 const input={id:plan.id,expectedRevision:plan.revision,commandId:randomUUID(),action:'permission',permission:'full'};
 await assert.rejects(f.service.controlPlan(input,{}),/确认/);
 await f.service.controlPlan({...input,confirmed:true},{});
 await assert.rejects(f.service.controlPlan({...input,commandId:randomUUID(),permission:'inherit',packageId:'first'},{}),/确认/);
});
test('automatic review reserves the shared directory until evidence has been checked',async t=>{
 const f=await fixture(t);f.service.workforce.providers={secret:async()=>({})};let release,entered;const started=new Promise(r=>entered=r);
 f.service.generateAcceptance=async()=>{entered();return new Promise(r=>release=r);};
 const plan=await f.service.savePlan({spaceId:f.space.id,value:{name:'Stable evidence',goal:'Review before overwriting',acceptancePolicy:{mode:'auto',maxRepairs:0,maxRetries:0},packages:[unit('first','a'),unit('second','alias')]}});
 await control(f.service,plan,'start');f.runtime.runs[0].status='completed';f.runtime.runs[0].messages=[{role:'assistant',text:'Actual document content'}];await f.service.plans.pulse(plan.id);await started;
 assert.equal(f.runtime.runs.length,1);assert.deepEqual(await f.service.plans.eligible(plan.id),[]);
 release({results:[{id:'criteria',outcome:'pass',reason:'Contains required content',evidence:['output:0']}]});await f.service.plans.automationJobs.get(plan.id)?.promise;
 assert.equal((await f.service.read()).plans[0].packages[0].status,'accepted');await f.service.plans.pulse(plan.id);assert.equal(f.runtime.runs.length,2);
});

test('one dispatch admits all three ready workspaces while a dependent node waits for acceptance',async t=>{
 const f=await fixture(t,{distinctAlias:true});
 const plan=await f.service.savePlan({spaceId:f.space.id,value:{name:'Parallel work',goal:'Independent repository checks',packages:[
  unit('first','a'),unit('second','b'),unit('third','alias'),unit('verify','a',['first','second','third'])
 ]}});
 await control(f.service,plan,'start');
 assert.deepEqual(f.runtime.runs.map(r=>r.projectId).sort(),['a','alias','b']);
 assert.ok(f.runtime.runs.every(r=>r.status==='running'));
 assert.equal((await f.service.read()).plans[0].packages[3].attempts.length,0);
});

test('accepted plan versions seed independent templates without carrying workspace authority',async t=>{
 const {space,service,runtime}=await fixture(t);
 const value={name:'Release',goal:'Old release',packages:[unit('build','a'),unit('verify','b',['build'])]};
 const plan=await service.savePlan({spaceId:space.id,value});
 const input={spaceId:space.id,planId:plan.id,revision:1};
 await assert.rejects(service.savePlanTemplate(input),/验收/);
 await control(service,plan,'start');
 for(const id of ['build','verify']){
  await accept({service,runtime},(await service.read()).plans[0],id);
  await service.plans.pulse(plan.id);
 }
 await Promise.all([service.savePlanTemplate(input),service.savePlanTemplate(input)]);
 assert.equal((await service.read()).plans[0].templates.length,1);
 const second=await service.savePlan({spaceId:space.id,id:plan.id,expectedRevision:1,value:{...value,name:'Edited',packages:[unit('replacement','b')]}});
 assert.equal(second.templates.length,1);
 const draft=await service.planTemplateDraft(input);
 assert.equal(draft.goal,'');assert.equal(draft.name,'Release');
 assert.notEqual(draft.packages[0].id,'build');
 assert.deepEqual(draft.packages[1].dependencies,[draft.packages[0].id]);
 for(const node of draft.packages){
  assert.equal(node.projectId,null);assert.equal(node.projectBinding,undefined);
  assert.deepEqual(node.documentRefs,[]);assert.equal(node.ownerId,'one');assert.equal(node.attempts,undefined);
 }
 await assert.rejects(service.planTemplateDraft({...input,revision:2}),/模板不存在/);
 assert.notEqual((await service.planTemplateDraft(input)).packages[0].id,draft.packages[0].id);
 draft.goal='New release';
 draft.packages.forEach((p,i)=>Object.assign(p,{projectId:i?'b':'a'}));
 const saved=await service.savePlan({spaceId:space.id,value:draft});
 assert.notEqual(saved.id,plan.id);assert.equal(saved.status,'draft');assert.equal(saved.permission,'default');
 assert.equal(saved.packages[0].attempts.length,0);assert.equal(runtime.runs.length,2);
});

test('handoff excludes output edited after acceptance',async t=>{
 const f=await fixture(t),plan=await f.service.savePlan({spaceId:f.space.id,value:{name:'Review',goal:'Bind output to approval',packages:[unit('first','a'),unit('next','b',['first'])]}});
 await control(f.service,plan,'start');await accept(f,(await f.service.read()).plans[0],'first');
 f.runtime.runs[0].messages.push({role:'assistant',text:'UNREVIEWED_CONTENT'});
 let prompt;
 const start=f.service.start.bind(f.service);
 f.service.start=async(input,context)=>{prompt=input.prompt;return start(input,context);};
 await f.service.plans.dispatch(plan.id,'next');
 assert.match(prompt,/"summaryUnavailable":true/);assert.doesNotMatch(prompt,/UNREVIEWED_CONTENT/);
});

test('conditional routes switch on upstream replay and join consumes only current selected deliveries',async t=>{
 const f=await fixture(t),source=unit('inspect','a'),join=unit('join','a',['sdk','docs']);
 source.branches=[{targetId:'sdk',label:'sdk'},{targetId:'docs',label:null}];
 join.joinRule='selected';
 const plan=await f.service.savePlan({spaceId:f.space.id,value:{name:'Route release',goal:'Review selected changes',packages:[source,unit('sdk','b',['inspect']),unit('docs','b',['inspect']),join]}});
 await control(f.service,plan,'start');
 const read=async()=>(await f.service.read()).plans[0];
 for(const [label,selected,skipped] of [['sdk','sdk','docs'],['editorial','docs','sdk']]){
  if(selected==='docs')await f.service.controlPlan({id:plan.id,expectedRevision:1,commandId:randomUUID(),action:'restart',packageId:'inspect',confirmed:true,resumePlan:true},{});
  await f.service.bindTools(f.runtime.runs.at(-1),()=>{}).call('space_submit_route',{route:label});
  await accept(f,await read(),'inspect','Report');
  await f.service.plans.pulse(plan.id);
  let nodes=(await read()).packages;
  assert.equal(nodes.find(n=>n.id===skipped).status,'skipped');
  assert.ok(nodes.find(n=>n.id===selected).attempts.at(-1));
  await f.service.plans.dispatch(plan.id,skipped);
  const acceptedBefore=nodes.find(n=>n.id==='join').attempts.length;
  await f.service.plans.dispatch(plan.id,'join');
  assert.equal((await read()).packages.at(-1).attempts.length,acceptedBefore);
  await accept(f,await read(),selected);await f.service.plans.pulse(plan.id);
  const downstream=(await read()).packages.at(-1);
  assert.deepEqual(downstream.attempts.at(-1).dependencies.map(d=>d.id),[selected]);
  await accept(f,await read(),'join');await f.service.plans.pulse(plan.id);
  assert.equal((await read()).status,'completed');
 }
 const current=await read();assert.equal(current.packages[0].attempts.length,2);
 assert.equal(current.packages.find(p=>p.id==='sdk').attempts.length,1);
 const input={spaceId:f.space.id,planId:plan.id,revision:1};
 await f.service.savePlanTemplate(input);const copy=await f.service.planTemplateDraft(input);
 assert.equal(copy.packages[0].branches[0].targetId,copy.packages[1].id);assert.equal(copy.packages.at(-1).joinRule,'selected');
});

test('conditional route validation, malformed output and deterministic joins',()=>{
 const {validate,decide,gate}=require('../core/workforce/branch-routing.cjs');
 const branches=[{targetId:'a',label:'sdk'},{targetId:'b',label:'docs'}];
 const parse=route=>decide(branches,[{role:'assistant',text:JSON.stringify({route})}]);
 assert.deepEqual(parse(['sdk','docs']).targets,['a','b']);
 assert.throws(()=>parse('other'),/未命中/);
 assert.throws(()=>decide([...branches,{targetId:'c',label:null}],[{role:'assistant',text:'garbled'}]),/JSON/);
 assert.throws(()=>validate([{id:'source',branches:[...branches,{targetId:'b',label:null}]},{id:'a',dependencies:['source']},{id:'b',dependencies:['source']}]),/不同/);
 const deps=[{id:'a',status:'accepted',definition:{}},{id:'b',status:'skipped',definition:{}}];
 const node={id:'join',definition:{dependencies:['a','b']}};
 assert.equal(gate(deps,node).state,'skipped');node.definition.joinRule='selected';
 assert.deepEqual(gate(deps,node),{state:'ready',inputs:['a']});
 for(const status of ['failed','rejected','pending','review']){deps[1].status=status;assert.equal(gate(deps,node).state,'waiting');}
 deps.forEach(p=>p.status='skipped');assert.equal(gate(deps,node).state,'skipped');
});

test('a malformed producer delivery fails before review, even with a fallback, and can be retried',async t=>{
 const f=await fixture(t),source=unit('source','a');
 source.branches=[{targetId:'matched',label:'yes'},{targetId:'fallback',label:null}];
 const plan=await f.service.savePlan({spaceId:f.space.id,value:{name:'Malformed route',goal:'Verify refusal to dispatch',packages:[source,unit('matched','b',['source']),unit('fallback','b',['source'])]}});
 // Fixture persisted before independent receipts were introduced.
 await f.service.change(state=>{delete state.plans[0].routeReceiptVersion;});
 await control(f.service,plan,'start');
 const run=f.runtime.runs[0];run.status='completed';run.messages=[{role:'assistant',text:'No structured choice'}];
 await f.service.plans.pulse(plan.id);
 const first=(await f.service.read()).plans[0].packages[0];
 assert.equal(first.status,'failed');assert.match(first.attempts[0].routeError,/JSON/);
 assert.deepEqual(await f.service.plans.eligible(plan.id),[]);
 await control(f.service,plan,'retry','source');
 const second=f.runtime.runs.at(-1);second.status='completed';second.messages=[{role:'assistant',text:'{"route":"yes"}'}];
 await f.service.plans.pulse(plan.id);
 const current=(await f.service.read()).plans[0].packages[0];
 assert.equal(current.status,'review');assert.deepEqual(current.attempts[1].route.targets,['matched']);
 await f.service.plans.dispatch(plan.id,'matched');assert.equal(f.runtime.runs.length,2);
});

test('bound MCP route receipt survives duplicate submission and exact-text acceptance without granting execution',async t=>{
 const f=await fixture(t),source=unit('source','a'),tool='space_submit_route';
 source.branches=[{targetId:'sdk','label':'sdk'},{targetId:'docs',label:'docs'}];
 source.acceptancePolicy={mode:'auto',maxRepairs:0,maxRetries:0};
 source.acceptanceChecks=[{id:'exact',kind:'output-equals',requirement:'Deliver exactly READY',expected:'READY',operator:'eq'}];
 const plan=await f.service.savePlan({spaceId:f.space.id,value:{name:'Strict delivery',goal:'Keep routing out of the answer',packages:[source,unit('sdk','b',['source']),unit('docs','b',['source'])]}});
 await control(f.service,plan,'start');
 const run=f.runtime.runs[0],binding=f.service.bindTools(run,()=>{});
 const channel=await require('../core/extensions/agent-channel.cjs').createAgentChannel({collaboration:binding});t.after(()=>channel.close());
 async function rpc(method,params={}){
  const res=await fetch(channel.config.url,{method:'POST',headers:{...channel.config.http_headers,'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
  return (await res.json()).result;
 }
 assert.ok((await rpc('tools/list')).tools.some(t=>t.name===tool));
 const call=args=>rpc('tools/call',{name:tool,arguments:args});
 assert.equal((await call({attemptId:'another',route:'sdk'})).isError,true);
 const [a,b]=await Promise.all([call({route:'sdk'}),call({route:['sdk']})]);
 assert.equal(a.isError,false,JSON.stringify(a));assert.deepEqual(b,a);
 assert.equal((await call({route:'docs'})).isError,true);
 assert.equal(f.runtime.runs.length,1);assert.deepEqual(await f.service.plans.eligible(plan.id),[]);
 run.status='completed';run.messages=[{role:'assistant',text:'READY'}];
 await f.service.plans.reconcile(plan.id);await f.service.plans.automationJobs.get(plan.id)?.promise;
 await f.service.plans.pulse(plan.id);
 const current=(await f.service.read()).plans[0],node=current.packages[0];
 assert.equal(node.acceptance?.source,'automatic-review',node.reason);
 assert.equal(node.attempts[0].automaticReview.results[0].outcome,'pass');
 assert.deepEqual(node.attempts[0].route.targets,['sdk']);assert.equal(current.packages[2].status,'skipped');
 assert.equal(run.messages[0].text,'READY');assert.equal(f.runtime.runs.length,2);
 assert.equal(f.service.bindTools(f.runtime.runs[1],()=>{}).tools.some(t=>t.name===tool),false);
 await f.service.controlPlan({id:plan.id,expectedRevision:1,commandId:randomUUID(),action:'restart',packageId:'source',confirmed:true,resumePlan:true},{});
 assert.equal((await call({route:'docs'})).isError,true);
 const next=(await f.service.read()).plans[0].packages[0].attempts.at(-1);
 assert.notEqual(next.id,node.attempts[0].id);assert.equal(next.routeReceipt,undefined);
});

test('missing receipt can be supplied for the original completed delivery without replaying a tool or accepting the result',async t=>{
 const f=await fixture(t),source=unit('source','a');
 source.branches=[{targetId:'sdk',label:'sdk'},{targetId:'docs',label:null}];
 const plan=await f.service.savePlan({spaceId:f.space.id,value:{name:'Recover receipt',goal:'Preserve the original delivery',packages:[source,unit('sdk','b',['source']),unit('docs','b',['source'])]}});
 await control(f.service,plan,'start');
 const run=f.runtime.runs[0];run.status='completed';run.messages=[{role:'assistant',text:'{"route":"sdk"}'}];run.tools=[{name:'business_action',status:'completed'}];
 await f.service.plans.pulse(plan.id);
 const sourceState=(await f.service.read()).plans[0].packages[0],a=sourceState.attempts[0];
 assert.equal(sourceState.status,'failed');assert.match(a.routeError,/补交/);
 const request={action:'supply-route',planId:plan.id,packageId:'source',revision:1,attemptId:a.id,resultHash:a.resultHash,route:[]};
 await assert.rejects(f.service.reviewPlan({...request,resultHash:'stale'}),/变化/);
 const repaired=await f.service.reviewPlan(request);
 assert.equal(repaired.packages[0].status,'review');assert.deepEqual(repaired.packages[0].attempts[0].route.targets,['docs']);
 await f.service.reviewPlan(request);await assert.rejects(f.service.reviewPlan({...request,route:['sdk']}),/不同/);
 assert.deepEqual(await f.service.plans.eligible(plan.id),[]);assert.equal(f.runtime.runs.length,1);
 await f.service.reviewPlan({planId:plan.id,packageId:'source',attemptId:a.id,resultHash:a.resultHash,note:'Verified original delivery',accepted:true});await f.service.plans.pulse(plan.id);
 assert.equal((await f.service.read()).plans[0].packages[1].status,'skipped');assert.equal(f.runtime.runs.length,2);
 assert.equal(run.tools.length,1);
});
