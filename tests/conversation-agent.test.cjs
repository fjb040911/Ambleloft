const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {AgentRuntime}=require('../electron/agent-runtime.cjs');
const {ChatInputs}=require('../core/forms/chat-inputs.cjs');
const {Database}=require('../electron/database.cjs');
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
function fixture(infer){
 const calls=[];
 const runtime=new AgentRuntime({directory:'/unused',publish(){},conversationOptions:{infer}});
 runtime.changed=()=>{};runtime.persist=async()=>{};
 const run={id:'run',status:'running',threadId:'thread',turnId:'turn',messages:[{id:'root',role:'user',text:'Optimize scheduler'}],tools:[],approvals:[],questions:[]};
 const context={key:'context',run,turnKey:'root',dualAgent:true,config:{model:'test',apiKey:'secret'},rpc:{call:async(method,args)=>{calls.push({method,args});return {};},close(){}}};
 runtime.runs=[run];runtime.contexts.set(context.key,context);
 return {runtime,run,context,calls};
}
const input=(id,text)=>({id,runId:'run',source:'user',text});
const dispatch={onDispatch:async()=>{}};

test('discussion updates use the execution lane and acknowledgement without reclassifying or consuming forms',async()=>{
 const f=fixture(()=>assert.fail('The discussion host already classified this message'));
 f.context.dualAgent=false;f.run.collaboration={mode:'discussion',requestId:'discussion'};
 f.run.questions=[{id:'pending-question'}];
 const update={...input('discussion-update','只调整架构，保留原有补充信息功能'),source:'discussion',discussionRequestId:'discussion'};
 await f.runtime.deliverFormInput(update,dispatch);
 assert.equal(f.calls[0].method,'turn/steer');assert.ok(f.calls[0].args.input[0].text.endsWith(update.text));
 assert.equal(f.run.conversation.updates[0].state,'delivered');assert.deepEqual(f.run.questions,[{id:'pending-question'}]);
 f.runtime.notification(f.context,{method:'item/completed',params:{threadId:'thread',turnId:'turn',item:{type:'mcpToolCall',server:'atelier_progress',tool:'acknowledge_update',status:'completed',arguments:{version:1,summary:'已应用架构调整，保留补充信息流程。'}}}});
 assert.equal(f.run.conversation.updates[0].state,'applied');
 await f.runtime.deliverFormInput({...input('form-answer','原有表单回答'),source:'form'},dispatch);
 assert.equal(f.calls[1].args.input[0].text,'原有表单回答');assert.equal(f.run.conversation.updates.length,1);
});

test('progress questions reply in a separate lane without steering or completing execution',async()=>{
 const f=fixture(async(config,job)=>{assert.equal(job.input.task.objective,'Optimize scheduler');return {action:'reply',reply:'正在分析调度瓶颈。'};});
 f.runtime.storagePressure=true;f.runtime.updateStoragePressure=()=>{};
 await f.runtime.deliverFormInput(input('status','进度如何'),dispatch);
 assert.equal(f.calls.length,0);assert.equal(f.run.status,'running');assert.ok(!f.context.done);
 assert.equal(f.run.messages[1].role,'user');assert.equal(f.run.messages[2].agentRole,'conversation');
 assert.equal(f.run.messages[1].inputDeliveryState,'delivered');assert.equal(await f.runtime.hasFormInput(input('status','')),true);
});

test('updates keep exact user text, get versions, and require an explicit executor acknowledgement',async()=>{
 const f=fixture(async()=>({action:'execute',reply:'会将顺序约束交给执行侧。'}));
 await f.runtime.deliverFormInput(input('update','必须保持任务顺序'),dispatch);
 assert.equal(f.calls[0].method,'turn/steer');assert.equal(f.calls[0].args.clientUserMessageId,'update');
 assert.match(f.calls[0].args.input[0].text,/version 1/);assert.ok(f.calls[0].args.input[0].text.endsWith('必须保持任务顺序'));
 assert.equal(f.run.conversation.updates[0].state,'delivered');
 const acknowledge=(version,extra={})=>f.runtime.notification(f.context,{method:'item/completed',params:{threadId:'thread',turnId:'turn',item:{type:'mcpToolCall',server:'atelier_progress',tool:'acknowledge_update',status:'completed',arguments:{version,summary:'已调整方案并通知相关子任务。'},...extra}}});
 acknowledge(99);acknowledge(1,{result:{isError:true}});assert.equal(f.run.conversation.updates[0].state,'delivered');
 acknowledge(1);assert.equal(f.run.conversation.updates[0].state,'applied');
 const count=f.run.messages.length;acknowledge(1);assert.equal(f.run.messages.length,count);
});

test('queued updates are acknowledged once; status questions remain answerable before executor startup',async()=>{
 let decisions=0;const f=fixture(async(config,job)=>{decisions++;return {action:job.input.userMessage==='status'?'reply':'execute',reply:'Received'};});
 f.context.rpc=null;f.run.status='preparing';f.run.turnId=null;
 await assert.rejects(f.runtime.deliverFormInput(input('update','constraint'),dispatch),{code:'BUSY'});
 await assert.rejects(f.runtime.deliverFormInput(input('update','constraint'),dispatch),{code:'BUSY'});
 await f.runtime.deliverFormInput(input('status','status'),dispatch);
 assert.equal(decisions,2);assert.equal(f.run.conversation.version,1);
 assert.equal(f.run.messages.filter(m=>m.role==='assistant').length,2);
});

test('a late conversation result cannot steer a completed turn or append a stale answer',async()=>{
 const pending=deferred(),f=fixture(()=>pending.promise);
 const delivery=f.runtime.deliverFormInput(input('late','change'),dispatch);
 f.context.done=true;pending.resolve({action:'execute',reply:'late answer'});
 await assert.rejects(delivery,{code:'BUSY'});assert.equal(f.calls.length,0);
 assert.equal(f.run.messages.filter(m=>m.role==='assistant').length,0);
});

test('stop aborts conversation inference and archives all live descendants before finishing',async()=>{
 const pending=deferred(),f=fixture(()=>pending.promise);
 f.context.nativeThreads=new Map([['child',{nativeThreadId:'child',status:'running'}],['grandchild',{nativeThreadId:'grandchild',status:'waiting'}]]);
 const reply=f.runtime.deliverFormInput(input('q','status'),dispatch);
 const rejected=assert.rejects(reply,{code:'CANCELLED'});
 await f.runtime.stop('run');await rejected;
 assert.deepEqual(f.calls.filter(c=>c.method==='thread/archive').map(c=>c.args.threadId),['child','grandchild']);
 assert.ok(f.calls.some(c=>c.method==='turn/interrupt'));assert.equal(f.run.status,'interrupted');
 pending.resolve({action:'reply',reply:'late'});await Promise.resolve();assert.equal(f.run.messages.filter(m=>m.role==='assistant').length,0);
});

test('routing failure preserves the initial task but cannot steer an active worker',async()=>{
 const f=fixture(async()=>{throw Error('provider unavailable');});
 assert.equal(await f.runtime.conversation.prepare(f.context),true);
 for(const text of ['How is progress?', 'Keep order']){
  await assert.rejects(f.runtime.deliverFormInput(input(text,text),dispatch),{code:'ROUTING_FAILED'});
  const saved=f.run.messages.find(m=>m.userInputId===text);
  assert.equal(saved.inputDeliveryState,'failed');assert.equal(saved.text,text);
 }
 assert.equal(f.calls.length,0);assert.equal(f.run.conversation.version,0);
 assert.equal(f.run.status,'running');
});

test('outbox visits progress and cancel requests behind an update waiting for executor capacity',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'dual-agent-outbox-')),database=new Database(root);
 const f=fixture(async(config,job)=>({action:job.input.userMessage==='stop'?'cancel':job.input.userMessage==='status'?'reply':'execute',reply:'Acknowledged'}));
 f.context.rpc=null;f.run.status='preparing';f.run.turnId=null;
 const queue=new ChatInputs({database,runtime:f.runtime,validate:async()=>{},publish(){}});f.runtime.chatInputs=queue;
 t.after(async()=>{await queue.shutdown();await database.close();await fs.rm(root,{recursive:true,force:true});});
 for(const item of [input('update','constraint'),input('status','status'),input('stop','stop')])await database.call('chatInput',{action:'enqueue',item});
 queue.tick();await queue.poll;await Promise.all(queue.inflight.values());
 assert.equal((await queue.get('update')).state,'queued');assert.equal((await queue.get('status')).state,'delivered');assert.equal((await queue.get('stop')).state,'delivered');
 assert.equal((await queue.snapshot('run')).policy.paused,true);assert.equal(f.run.status,'interrupted');
});

test('new user task publishes its plan before execution and preserves native subagent routing',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'dual-agent-start-')),decision=deferred();
 const database=new Database(directory);let runtime;
 t.after(async()=>{await runtime?.shutdown();await database.close();await fs.rm(directory,{recursive:true,force:true});});
 const provider={secret:async()=>({id:'fixture',model:'test',baseUrl:'https://fixture.invalid/v1',executable:process.execPath})};
 const calls=[];runtime=new AgentRuntime({directory,database,provider,workspace:{read:async()=>({projects:[]})},publish(){},conversationOptions:{infer:()=>decision.promise},rpcFactory:()=>({close(){},send(){},call:async(method,args)=>{calls.push({method,args});if(method==='thread/start')return {thread:{id:'parent'}};if(method==='turn/start')return {turn:{id:'turn'}};if(method==='thread/read')return {thread:{agentNickname:'Reviewer'}};return {};}})});
 await runtime.init();runtime.storagePressure=true;runtime.updateStoragePressure=()=>{};
 await runtime.start({prompt:'Optimize scheduler'},{userAuthored:true});const context=runtime.active;
 assert.equal(runtime.pendingStarts.length,0);assert.equal(calls.length,0);
 decision.resolve({action:'execute',reply:'先检查调度与并发控制，再修改并验证。'});await context.conversationPreparation;
 assert.equal(runtime.pendingStarts.length,1);assert.equal(context.run.messages[1].agentRole,'conversation');assert.equal(calls.length,0);
 context.rpc=runtime.rpcFactory();await runtime.execute(context);
 const saved=await database.call('readRun',{id:context.run.id});
 assert.deepEqual(saved.workerContextCursor,{threadId:'parent',messageId:context.turnKey});
 assert.ok(saved.messages[0].timing.workerStartedMs>=saved.messages[0].timing.firstResponseMs);
 assert.equal(calls.find(c=>c.method==='turn/start').args.input[0].text,'Optimize scheduler');
 assert.match(calls.find(c=>c.method==='thread/start').args.developerInstructions,/native subagent delegation/);
 runtime.notification(context,{method:'item/completed',params:{threadId:'parent',turnId:'turn',item:{type:'collabAgentToolCall',tool:'spawnAgent',status:'completed',receiverThreadIds:['child'],agentsStates:{child:{status:'running'}}}}});
 assert.equal(context.run.tools[0].nativeThreadId,'child');
});

test('ordinary conversation completes without opening an execution process or claiming file changes',async()=>{
 const f=fixture(async()=>({action:'reply',reply:'你好。'}));f.context.rpc=null;
 const published=[];
 f.runtime.changed=()=>{const reply=f.run.messages.find(message=>message.role==='assistant');if(reply)published.push(reply.phase);};
 const proceed=await f.runtime.conversation.prepare(f.context);
 assert.equal(published[0],'final_answer');
 assert.equal(proceed,false);assert.equal(f.run.status,'completed');assert.equal(f.run.messages.at(-1).phase,'final_answer');assert.equal(f.run.fileChanges,undefined);
});

test('out-of-order updates cannot overtake an earlier undelivered version',async()=>{
 const f=fixture(async()=>({action:'execute',reply:'Received'}));
 const rpc=f.context.rpc;f.context.rpc=null;
 await assert.rejects(f.runtime.deliverFormInput(input('first','first'),dispatch),{code:'BUSY'});
 f.context.rpc=rpc;
 await assert.rejects(f.runtime.deliverFormInput(input('second','second'),dispatch),{code:'BUSY'});
 await f.runtime.deliverFormInput(input('first','first'),dispatch);
 await f.runtime.deliverFormInput(input('second','second'),dispatch);
 assert.deepEqual(f.calls.map(c=>c.args.clientUserMessageId),['first','second']);
});

test('router keeps the live objective and activity within budget and sends current user text once',async()=>{
 const {snapshot}=require('../electron/conversation-context.cjs');
 const old=Array.from({length:40},(_,i)=>({id:'old'+i,role:'assistant',text:String(i).repeat(2000)}));
 const root={id:'root',role:'user',text:'Start here'+'x'.repeat(5000)+'finish here'};
 const current={id:'queued',userInputId:'input',role:'user',text:'received independently',inputDeliveryState:'queued'};
 const run={messages:[...old,root,current],tools:[],status:'running'};
 const route=snapshot(run,'root',{inputId:'input'});
 assert.equal(route.objective,root.text);
 assert.ok(route.history.reduce((n,m)=>n+m.text.length,0)<=6400);
 assert.ok(!JSON.stringify(route).includes(current.text));
 assert.equal(snapshot(run,'root',{initial:true}).objective,undefined);
 assert.ok(root.text.length>5000);
});

test('live routing retains applied corrections across a long run of progress questions',async()=>{
 const requirement='Start '+ 'A'.repeat(500)+' keep port 18765 '+ 'B'.repeat(500)+' end';
 let lastTask;
 const f=fixture(async(_config,job)=>{
  lastTask=job.input.task;
  return job.input.userMessage===requirement?{action:'execute',reply:'Received'}:{action:'reply',reply:'Working'};
 });
 await f.runtime.deliverFormInput(input('scope',requirement),dispatch);
 f.run.conversation.updates[0].state='applied';
 for(let i=0;i<110;i++)await f.runtime.deliverFormInput(input('q'+i,'Status?'),dispatch);
 assert.deepEqual(lastTask.requirements,[{version:1,state:'applied',text:requirement}]);
 assert.equal(lastTask.omittedRequirements,0);assert.equal(f.calls.length,1);
});

test('large amendment windows flag omitted versions and preserve the exact wording of included ones',()=>{
 const {snapshot}=require('../electron/conversation-context.cjs');
 const updates=[1,2,3].map(version=>({inputId:'u'+version,turnKey:'t',version,action:'execute',state:'delivered'}));
 const messages=updates.map(u=>({role:'user',userInputId:u.inputId,text:u.inputId.repeat(10000)}));
 const task=snapshot({messages,conversation:{updates}},'t');
 assert.equal(task.omittedRequirements,1);
 assert.deepEqual(task.requirements.map(r=>r.text),messages.slice(1).map(m=>m.text));
 assert.equal(task.history.length,0);
 const roomy=snapshot({messages,conversation:{updates}},'t',{config:{effectiveLimits:{contextWindow:128000}}});
 assert.equal(roomy.omittedRequirements,0);
 assert.deepEqual(roomy.requirements.map(r=>r.text),messages.map(m=>m.text));
 const small=snapshot({messages,conversation:{updates}},'t',{config:{effectiveLimits:{contextWindow:4096}}});
 assert.equal(small.omittedRequirements,3);
});

test('worker handoff preserves host-only decisions and resumes confirmed threads incrementally',()=>{
 const {workerHandoff}=require('../electron/conversation-context.cjs');
 const run={messages:[
  {id:'u',role:'user',text:'Use the staging environment'},
  {id:'conversation:u',role:'assistant',turnKey:'u',agentRole:'conversation',phase:'final_answer',text:'Staging confirmed'},
  {id:'first',role:'user',text:'Inspect the project'},
  {id:'conversation:first',role:'assistant',turnKey:'first',agentRole:'conversation',phase:'commentary',text:'I will inspect'}
 ]};
 const initial=workerHandoff(run,'first');
 assert.deepEqual(initial.history.map(m=>m.text),['Use the staging environment','Staging confirmed']);
 run.threadId='engine';run.workerContextCursor={threadId:'engine',messageId:initial.messageId};
 run.messages.push({id:'out',role:'assistant',text:'completed work'},
  {id:'s',userInputId:'steer',role:'user',text:'already delivered',inputDeliveryState:'delivered'},
  {id:'f',role:'user',userInputId:'q',text:'Which branch?',inputDeliveryState:'delivered'},
  {id:'q-reply',role:'assistant',agentRole:'conversation',text:'Main branch'},
  {id:'other',role:'user',text:'pending',inputDeliveryState:'queued'},
  {id:'next',role:'user',text:'Continue'});
 run.conversation={updates:[{inputId:'steer',action:'execute',state:'applied'}]};
 assert.deepEqual(workerHandoff(run,'next').history.map(m=>m.text),['Which branch?','Main branch']);
 delete run.workerContextCursor;
 assert.ok(workerHandoff(run,'next').history.some(m=>m.text==='completed work'));
});

test('diagnostics separate chat-only replies from worker and tool milestones', async()=>{
 const {diagnosticReport}=require('../electron/run-diagnostics.cjs');
 const f=fixture(async()=>({action:'reply',reply:'Hello'}));
 f.context.rpc=null;f.context.startedTick=performance.now()-20;
 f.context.timing=f.run.messages[0].timing={entry:'new'};
 await f.runtime.conversation.prepare(f.context);
 const [timing]=diagnosticReport(f.run).turnTimings;
 assert.ok(timing.firstResponseMs>=20 && timing.durationMs>=timing.firstResponseMs);
 assert.equal(timing.workerStartedMs,undefined);assert.equal(timing.firstToolMs,undefined);
 assert.equal(timing.outcome,'completed');
});

test('delegated discussion experts receive one copy of identical evidence and retain distinct prior records',()=>{
 const {spaceInstructions}=require('../core/workforce/spaces.cjs');
 const evidence={id:'doc',kind:'expert',text:'EXACT_EVIDENCE_BODY'};
 const ctx={mode:'discussion',hostDelegated:true,sources:[evidence],brief:{goal:'FINAL_BRIEF'},
  priorDiscussion:{sources:[{...evidence}],responses:[{...evidence}],brief:{goal:'FINAL_BRIEF'},prompt:'ORIGINAL_PROMPT'}};
 const prompt=spaceInstructions(ctx);
 assert.equal(prompt.split(evidence.text).length,2);
 assert.equal(prompt.split('FINAL_BRIEF').length,2);
 assert.ok(prompt.includes('ORIGINAL_PROMPT'));
 assert.equal(ctx.priorDiscussion.responses.length,1);
 ctx.priorDiscussion.responses=[{id:'older',text:'EARLIER_EVIDENCE'}];
 assert.ok(spaceInstructions(ctx).includes('EARLIER_EVIDENCE'));
});

test('discussion round measures host response, earliest actual expert start, and round finish independently',()=>{
 const {discussionTiming}=require('../electron/run-diagnostics.cjs');
 const time=ms=>new Date(1_800_000_000_000+ms).toISOString();
 const round={id:'round',createdAt:time(0),host:{steps:[{at:time(100)}],finishedAt:time(500)}};
 const expert=(offset,requestId='round')=>({collaboration:{requestId},messages:[{role:'user',timing:{startedAt:time(offset),workerStartedMs:30}}]});
 assert.deepEqual(discussionTiming(round,[expert(210),expert(120),expert(10,'other')]),{firstResponseMs:100,workerStartedMs:150,durationMs:500});
 delete round.host.finishedAt;
 assert.equal(discussionTiming(round,[]).workerStartedMs,undefined);
 assert.equal(discussionTiming(round,[]).durationMs,undefined);
});

test('a direct question about an open project reaches discovery even after a stale conversational reply',async()=>{
 const f=fixture(async()=>({action:'reply',reply:'Only the old read operations are available.'}));
 f.runtime.extensionRouter={};
 f.context.run.messages[0].text='Ambleloft-QA 这个项目打开，你可以做哪些操作';
 f.context.run.messages.unshift({id:'previous',role:'assistant',text:'The 0.1.0 connector can only read schematics.'});
 assert.equal(await f.runtime.conversation.prepare(f.context),true);
 assert.equal(f.run.messages.some(m=>m.id==='conversation:root'),false);
 const followup=await f.runtime.conversation.route(f.context,input('operations','What operations can you perform?'));
 assert.equal(followup.action,'execute');
 assert.equal(followup.reply,'');
 const historical=await f.runtime.conversation.route(f.context,input('history','上次做了哪些操作？'));
 assert.equal(historical.action,'reply');
});

test('attached screenshots are acknowledged by the router and delivered to the active vision Worker',async t=>{
 const f=fixture(()=>assert.fail('text-only router cannot inspect the screenshot'));
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'supplement-vision-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const file=path.join(root,'截图.png');await fs.writeFile(file,Buffer.from('89504e470d0a1a0a','hex'));
 const attachments=[{name:path.basename(file),path:file}];
 f.context.config.modelImageInputs={test:'supported'};
 f.context.remoteProject={type:'ssh',path:'/project',connectionId:'server'};
 f.run.messages[0].text='输出看截图';
 f.run.messages[0].attachments=attachments;f.context.attachments=[file];
 assert.equal(await f.runtime.conversation.prepare(f.context),true);
 const initialReply=f.run.messages.find(m=>m.id==='conversation:'+f.context.turnKey);
 assert.equal(initialReply?.agentRole,'conversation');
 assert.match(initialReply.text,/已收到附件/);
 await f.runtime.deliverFormInput({...input('picture','核对这里的渲染器'),attachments},dispatch);
 assert.equal(f.calls.length,1);
 const {method,args}=f.calls[0];assert.equal(method,'turn/steer');assert.equal(args.expectedTurnId,'turn');
 assert.deepEqual(args.input.slice(1),[{type:'localImage',path:file}]);
 assert.ok(!args.input[0].text.includes(root));assert.match(args.input[0].text,/核对这里/);
 const bubble=f.run.messages.find(m=>m.userInputId==='picture');
 assert.deepEqual(bubble.attachments.map(({name,path})=>({name,path})),attachments);assert.ok(args.input[0].text.includes(bubble.attachments[0].attachmentId));assert.equal(bubble.inputDeliveryState,'delivered');
});

test('blank projects supply permitted connector hints to the conversation agent without changing user text',async()=>{
 const inputs=[];
 const f=fixture(async(_config,{input})=>{inputs.push(input);return {action:'execute',reply:'Checking'}});
 f.run.projectId='p';
 f.runtime.extensionRouter={list:async({caller,projectId})=>{
   assert.equal(caller,'agent');assert.equal(projectId,'p');
   return [{id:'test.app.form',effect:'read',discovery:{summary:'Compare quotes'},inputSchema:{default:'private'}}];
 }};
 await f.runtime.conversation.decide(f.context,'Compare two quotes',true);
 assert.equal(inputs[0].userMessage,'Compare two quotes');
 assert.equal(inputs[0].projectContext,'');
 assert.match(inputs[0].connectorCandidates,/Compare quotes/);
 assert.doesNotMatch(inputs[0].connectorCandidates,/private/);
 f.context.remoteProject={};
 await f.runtime.conversation.decide(f.context,'Compare two quotes',true);
 assert.equal(inputs[1].connectorCandidates,undefined);
});
