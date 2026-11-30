const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { AgentRuntime } = require('../electron/agent-runtime.cjs');

test('late lifecycle events cannot stop the active turn or close its MCP connection', async()=>{
 const {createAgentChannel}=require('../core/extensions/agent-channel.cjs');
 const channel=await createAgentChannel({});
 const runtime=new AgentRuntime({directory:'/unused',publish(){}});
 runtime.changed=()=>{};runtime.persist=async()=>{};
 const context={key:'test',config:{},extensionChannel:channel,run:{id:'run',threadId:'thread',turnId:'current',status:'running',messages:[],tools:[],approvals:[]}};
 runtime.contexts.set(context.key,context);
 try{
  for(const method of ['turn/started','turn/completed'])runtime.notification(context,{method,params:{threadId:'thread',turn:{id:'previous',status:'interrupted'}}});
  assert.equal(context.done,undefined);assert.equal(context.run.turnId,'current');assert.equal(context.run.status,'running');
  const response=await fetch(channel.config.url,{method:'POST',headers:channel.config.http_headers,body:JSON.stringify({jsonrpc:'2.0',id:1,method:'ping'})});
  assert.deepEqual((await response.json()).result,{});
  runtime.notification(context,{method:'turn/completed',params:{threadId:'thread',turn:{id:'current',status:'completed'}}});
  assert.equal(context.done,true);
  await runtime.pendingRecords.get(context.run.id)?.saving;
  assert.equal(context.run.status,'completed');
 }finally{channel.close();}
});

test('approvals require the live request and are consumed exactly once', () => {
  const sent = [];
  const runtime = new AgentRuntime({ directory: '/unused', publish() {} });
  runtime.changed = () => {};
  const context = { run: { id: 'run', approvals: [] }, config: { apiKey: 'secret' }, rpc: { send: value => sent.push(value) } };
  runtime.contexts.set('test',context);
  runtime.request(context, { id: 42, method: 'item/commandExecution/requestApproval', params: { command: 'echo secret' } });
  assert.equal(context.run.status, 'waiting');
  assert.ok(!context.run.approvals[0].detail.includes('secret'));
  assert.throws(() => runtime.approve({ runId: 'other', approvalId: '42', decision: 'accept' }));
  assert.equal(sent.length, 0);
  runtime.approve({ runId: 'run', approvalId: '42', decision: 'decline' });
  assert.deepEqual(sent, [{ id: 42, result: { decision: 'decline' } }]);
  assert.equal(context.run.status, 'running');
  assert.throws(() => runtime.approve({ runId: 'run', approvalId: '42', decision: 'accept' }));
});

test('corrupt history is preserved on shutdown; unfinished history is interrupted', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'atelier-history-'));
  const file = path.join(directory, 'conversations.json');
  try {
    await fs.writeFile(file, '{broken');
    const broken = new AgentRuntime({ directory, publish() {} });
    await assert.rejects(broken.init()); await broken.shutdown();
    assert.equal(await fs.readFile(file, 'utf8'), '{broken');
    await fs.writeFile(file, JSON.stringify([{ id: 'prior', status: 'waiting', approvals: [{ id: 'old' }] }]));
    const restored = new AgentRuntime({ directory, publish() {} });
    await restored.init();
    assert.equal(restored.list()[0].status, 'interrupted');
    assert.deepEqual(restored.list()[0].approvals, []);
    await restored.shutdown();
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test('reasoning fragments are ordered, completed and preserved alongside answers', () => {
  const runtime = new AgentRuntime({ directory: '/unused', publish() {} }); runtime.changed = () => {};
  const context = { run: { messages: [], tools: [] }, config: { apiKey: 'secret' } };
  const event = (method, params) => runtime.notification(context, { method, params });
  event('item/reasoning/summaryTextDelta', { itemId: 'r', summaryIndex: 1, delta: 'Second' });
  event('item/reasoning/summaryTextDelta', { itemId: 'r', summaryIndex: 0, delta: 'First secret' });
  event('item/completed', { item: { id: 'r', type: 'reasoning', summary: ['First secret', 'Second'], content: [] } });
  event('item/agentMessage/delta', { itemId: 'a', delta: '# Answer' });
  assert.equal(context.run.messages.length, 2);
  assert.equal(context.run.messages[0].text, 'First [REDACTED]\n\nSecond');
  assert.equal(context.run.messages[0].status, 'completed');
  assert.equal(context.run.messages[1].text, '# Answer');
});

test('each turn freezes its own elapsed time and repeated finish cannot change it', async () => {
  const runtime = new AgentRuntime({directory:'/unused',publish(){}}); runtime.changed=()=>{};runtime.persist=async()=>{};
  const first={startedAt:new Date().toISOString()};const second={startedAt:new Date().toISOString()};
  const run={messages:[{role:'user',timing:first},{role:'assistant',text:'done'},{role:'user',timing:second}],approvals:[]};
  const a={run,timing:first,startedTick:performance.now()-65000};
  await runtime.finish(a,'completed');
  assert.ok(first.durationMs>=65000 && first.durationMs<66000);assert.equal(first.outcome,'completed');
  const frozen=first.durationMs;
  await runtime.finish(a,'interrupted');assert.equal(first.durationMs,frozen);assert.equal(first.outcome,'completed');
  const b={run,timing:second,startedTick:performance.now()-5000};
  await runtime.finish(b,'interrupted');assert.ok(second.durationMs>=5000 && second.durationMs<6000);assert.equal(first.durationMs,frozen);
});

test('restart never includes offline time in an unfinished turn duration',async()=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'atelier-timing-'));
 try {
  await fs.writeFile(path.join(directory,'conversations.json'),JSON.stringify([{id:'interrupted',status:'running',messages:[{role:'user',timing:{startedAt:'2000-01-01T00:00:00Z'}}]}]));
  const runtime=new AgentRuntime({directory,publish(){}});await runtime.init();
  const timing=runtime.list()[0].messages[0].timing;
  assert.equal(timing.outcome,'interrupted');assert.equal(timing.durationMs,undefined);await runtime.shutdown();
 }finally{await fs.rm(directory,{recursive:true,force:true});}
});

test('progress phases and tool deltas keep their turn and chronological order',()=>{
 const runtime=new AgentRuntime({directory:'/unused',publish(){}});runtime.changed=()=>{};
 const context={turnKey:'user-2',run:{messages:[],tools:[]},config:{apiKey:'secret'}};
 const event=(method,params)=>runtime.notification(context,{method,params});
 event('item/started',{item:{id:'p',type:'agentMessage',phase:'commentary',text:''}});
 event('item/agentMessage/delta',{itemId:'p',delta:'Preparing'});
 event('item/completed',{item:{id:'p',type:'agentMessage',text:'Preparing'}});
 event('item/started',{item:{id:'t',type:'commandExecution',command:'uv install',status:'inProgress'}});
 event('item/commandExecution/outputDelta',{itemId:'t',delta:'Downloading secret'});
 event('item/completed',{item:{id:'t',type:'commandExecution',command:'uv install',status:'completed'}});
 event('item/started',{item:{id:'f',type:'agentMessage',phase:'final_answer',text:''}});
 event('item/agentMessage/delta',{itemId:'f',delta:'Done'});
 assert.equal(context.run.messages[0].phase,'commentary');
 assert.equal(context.run.messages[1].phase,'final_answer');
 assert.equal(context.run.messages[1].text,'Done');
 assert.equal(context.run.tools[0].turnKey,'user-2');
 assert.equal(context.run.tools[0].detail,'Downloading [REDACTED]');
 assert.ok(context.run.messages[0].order<context.run.tools[0].order);
 assert.ok(context.run.tools[0].order<context.run.messages[1].order);
});

test('task metadata edits persist, validate projects and protect active work',async()=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'atelier-edit-'));
 try {
  const runtime=new AgentRuntime({directory,workspace:{read:async()=>({projects:[{id:'p'}]})},publish(){}});await runtime.init();
  runtime.runs=[{id:'r',title:'Original',projectId:null,messages:[],status:'completed'}];
  await runtime.edit({id:'r',title:'Renamed',projectId:'p'});
  assert.equal(JSON.parse(await fs.readFile(path.join(directory,'conversations.json')))[0].projectId,'p');
  await assert.rejects(runtime.edit({id:'r',projectId:'missing'}));assert.equal(runtime.runs[0].title,'Renamed');
  runtime.contexts.set('test',{});await assert.rejects(runtime.edit({id:'r',remove:true}));assert.equal(runtime.runs.length,1);runtime.contexts.clear();
  await runtime.edit({id:'r',projectId:null});await runtime.edit({id:'r',archived:true});await runtime.edit({id:'r',remove:true});assert.deepEqual(runtime.list(),[]);
  const restored=new AgentRuntime({directory,publish(){}});await restored.init();assert.deepEqual(restored.list(),[]);
 }finally{await fs.rm(directory,{recursive:true,force:true});}
});

test('archived conversations reject execution and restore to Chats when project is gone',async()=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'atelier-archive-'));
 try{
  const runtime=new AgentRuntime({directory,workspace:{read:async()=>({projects:[]})},provider:{secret:async()=>{throw new Error('must not request credentials');}},publish(){}});await runtime.init();
  runtime.runs=[{id:'r',projectId:'deleted',title:'Example',status:'completed',messages:[]}];
  await assert.rejects(runtime.edit({id:'r',remove:true}),/归档/);await runtime.edit({id:'r',archived:true});
  await assert.rejects(runtime.start({runId:'r',prompt:'continue'}),/还原/);
  await runtime.edit({id:'r',archived:false});assert.equal(runtime.runs[0].projectId,null);assert.equal(runtime.runs[0].archivedAt,null);
 }finally{await fs.rm(directory,{recursive:true,force:true});}
});

test('resumed conversations keep their service and model when defaults change',async()=>{
 const {createProviderStore}=require('../electron/provider.cjs');const directory=await fs.mkdtemp(path.join(os.tmpdir(),'atelier-binding-'));
 try{
  const provider=createProviderStore(directory,{});
  const first=await provider.save({create:true,name:'First',baseUrl:'https://first.example/v1',model:'a',models:['a','b'],executable:process.execPath});
  const second=await provider.save({create:true,name:'Second',baseUrl:'https://second.example/v1',model:'c',executable:process.execPath});
  const runtime=new AgentRuntime({directory,provider,workspace:{read:async()=>({projects:[]})},publish(){},rpcFactory:()=>({close(){}})});await runtime.init();runtime.execute=async()=>{};
  const run=await runtime.start({prompt:'first',providerId:first.id,model:'b'});await runtime.finish(runtime.active,'completed');
  await provider.setDefault(second.id);
  const resumed=await runtime.start({prompt:'continue',runId:run.id});
  assert.ok(run.modelSessionId);assert.equal(resumed.modelSessionId,run.modelSessionId);assert.equal(resumed.providerId,first.id);assert.equal(resumed.model,'b');assert.equal(resumed.baseUrl,first.baseUrl);await runtime.finish(runtime.active,'completed');
  await assert.rejects(runtime.start({prompt:'switch',runId:run.id,providerId:second.id,model:'c'}),/确认/);
  await assert.rejects(runtime.start({prompt:'switch',runId:run.id,providerId:second.id,model:'c',confirmProviderChange:true,confirmedProviderBaseUrl:first.baseUrl}),/确认/);
  const switched=await runtime.start({prompt:'switch',runId:run.id,providerId:second.id,model:'c',confirmProviderChange:true,confirmedProviderBaseUrl:second.baseUrl,permission:'full'});assert.equal(switched.model,'c');assert.equal(switched.permission,'full');await runtime.finish(runtime.active,'completed');
  const followup=await runtime.start({prompt:'continue again',runId:run.id});assert.equal(followup.providerId,second.id);await runtime.finish(runtime.active,'completed');
  const fresh=await runtime.start({prompt:'new'});assert.notEqual(fresh.modelSessionId,run.modelSessionId);assert.equal(fresh.providerId,second.id);await runtime.finish(runtime.active,'completed');
  await runtime.shutdown();
 }finally{await fs.rm(directory,{recursive:true,force:true});}
});

test('plan snapshots and web activity remain associated with the correct turn',()=>{
 const runtime=new AgentRuntime({directory:'/unused',publish(){}});runtime.changed=()=>{};
 const context={turnKey:'u',run:{messages:[],tools:[]},config:{apiKey:'secret'}};
 runtime.notification(context,{method:'turn/plan/updated',params:{plan:[{step:'Research secret',status:'inProgress'},{step:'Write report',status:'pending'}]}});
 runtime.notification(context,{method:'turn/plan/updated',params:{plan:[{step:'Research',status:'completed'},{step:'Write report',status:'inProgress'}]}});
 assert.equal(context.run.plans.length,1);assert.equal(context.run.plans[0].turnKey,'u');assert.equal(context.run.plans[0].steps[0].status,'completed');
 runtime.notification(context,{method:'item/started',params:{item:{type:'webSearch',id:'web',query:'Agent knowledge base'}}});
 runtime.notification(context,{method:'item/completed',params:{item:{type:'webSearch',id:'web',query:'Agent knowledge base',action:{type:'search',query:'Agent knowledge base'}}}});
 assert.equal(context.run.tools.length,1);assert.equal(context.run.tools[0].turnKey,'u');assert.equal(context.run.tools[0].status,'completed');assert.match(context.run.tools[0].detail,/knowledge base/);
});

test('user questions are separate from approvals, validate answers and reject duplicate submissions',()=>{
 const sent=[];const runtime=new AgentRuntime({directory:'/unused',publish(){}});runtime.changed=()=>{};
 const context={turnKey:'u',run:{id:'r',messages:[],tools:[],approvals:[{id:'a'}]},config:{apiKey:'secret'},rpc:{send:m=>sent.push(m)}};runtime.contexts.set('test',context);
 runtime.request(context,{id:8,method:'item/tool/requestUserInput',params:{isBlocking:true,questions:[{id:'audience',header:'受众',question:'面向谁？',options:[{label:'设计师',description:'设计工作'}]},{id:'private',header:'私密',question:'私密输入',isSecret:true}]}});
 assert.equal(context.run.status,'waiting');assert.equal(context.run.questions.length,1);
 const recordId=context.run.messages[0].id;assert.equal(context.run.messages[0].inputRecord.state,'pending');assert.equal(context.run.messages[0].turnKey,'u');
 assert.throws(()=>runtime.answer({runId:'r',requestId:'8',answers:{audience:'设计师'}}),/每个问题/);
 runtime.answer({runId:'r',requestId:'8',answers:{audience:'设计师',private:'private-value'}});
 assert.equal(context.run.messages.length,1);assert.equal(context.run.messages[0].id,recordId);assert.equal(context.run.messages[0].inputRecord.state,'answered');assert.equal(context.run.messages[0].inputRecord.questions[0].answer,'设计师');
 assert.equal(sent[0].result.answers.audience.answers[0],'设计师');assert.equal(sent[0].result.answers.private.answers[0],'private-value');
 assert.equal(context.run.status,'waiting');assert.equal(context.run.questions.length,0);assert.ok(!JSON.stringify(context.run).includes('private-value'));
 assert.throws(()=>runtime.answer({runId:'r',requestId:'8',answers:{}}),/失效/);
});
test('retry notifications and MCP progress follow actual events and ignore stale turns',()=>{
 const runtime=new AgentRuntime({directory:'/unused',publish(){}});runtime.changed=()=>{};
 const context={run:{turnId:'turn',messages:[],tools:[{id:'tool'}]},config:{apiKey:'secret'}};
 runtime.notification(context,{method:'error',params:{turnId:'turn',error:{message:'connection'},willRetry:true}});
 assert.equal(context.run.retrying,true);
 runtime.notification(context,{method:'item/mcpToolCall/progress',params:{turnId:'old',itemId:'tool',message:'wrong'}});assert.equal(context.run.tools[0].progress,undefined);
 runtime.notification(context,{method:'item/mcpToolCall/progress',params:{turnId:'turn',itemId:'tool',message:'已处理 8 个文件'}});
 assert.equal(context.run.tools[0].progress,'已处理 8 个文件');
 runtime.notification(context,{method:'item/agentMessage/delta',params:{turnId:'turn',itemId:'m',delta:'恢复'}});assert.equal(context.run.retrying,false);assert.equal(context.run.error,'');
});

test('HTTP failure shows actionable sanitized upstream reason and request ID',async()=>{
 const runtime=new AgentRuntime({directory:'/unused',publish(){}});runtime.changed=()=>{};runtime.persist=async()=>{};
 const context={run:{},lastModelDiagnostic:{failed:true,httpStatus:400,reason:'模型服务返回 HTTP 400：图片请求不受支持或格式无效',requestId:'request-123'}};
 await runtime.finish(context,'failed','unexpected status 400');
 assert.match(context.run.error,/图片请求/);assert.match(context.run.error,/request-123/);
});

test('archiving another task preserves pending approvals and live updates, including on save failure',async()=>{
 const sent=[];
 const runtime=new AgentRuntime({directory:'/unused',publish(){}});
 runtime.changed=()=>{};
 const waiting={id:'waiting',status:'waiting',messages:[],approvals:[{id:'42',rpcId:42}]};
 const other={id:'other',status:'completed',title:'Other',messages:[]};
 const context={run:waiting,rpc:{send:value=>sent.push(value)}};
 runtime.runs=[waiting,other];runtime.contexts.set('waiting',context);
 runtime.persist=async()=>{};
 await runtime.edit({id:'other',archived:true});
 assert.ok(other.archivedAt);assert.equal(runtime.runs[0],waiting);assert.equal(waiting.approvals.length,1);
 await assert.rejects(runtime.edit({id:'waiting',archived:true}),/此任务/);
 runtime.persist=async()=>{waiting.messages.push({id:'update',text:'Live update'});throw new Error('save failed');};
 await assert.rejects(runtime.edit({id:'other',remove:true}),/save failed/);
 assert.equal(runtime.runs[0],waiting);assert.equal(runtime.runs[1],other);assert.ok(other.archivedAt);
 assert.equal(waiting.messages.length,1);
 runtime.approve({runId:'waiting',approvalId:'42',decision:'accept'});
 assert.equal(waiting.status,'running');assert.equal(waiting.approvals.length,0);assert.equal(sent.length,1);
});

test('command actions are preserved and redacted; compaction has a real lifecycle',()=>{
 const runtime=new AgentRuntime({directory:'/unused',publish(){}});runtime.changed=()=>{};
 const context={turnKey:'u',run:{messages:[],tools:[]},config:{apiKey:'secret'}};
 const event=(method,item)=>runtime.notification(context,{method,params:{item}});
 event('item/started',{id:'cmd',type:'commandExecution',command:'cat secret.md',commandActions:[{type:'read',name:'secret.md',path:'/secret.md'}]});
 assert.equal(context.run.tools[0].commandActions[0].type,'read');
 assert.ok(!JSON.stringify(context.run.tools[0]).includes('secret'));
 event('item/completed',{id:'cmd',type:'commandExecution',command:'cat secret.md',status:'completed'});
 assert.equal(context.run.tools[0].commandActions[0].type,'read');
 event('item/started',{id:'compact',type:'contextCompaction'});
 assert.equal(context.run.tools[1].status,'inProgress');
 event('item/completed',{id:'compact',type:'contextCompaction'});
 assert.equal(context.run.tools.length,2);assert.equal(context.run.tools[1].status,'completed');
});


test('only successful explicit deliverable calls register an outcome for this turn',()=>{
 const runtime=new AgentRuntime({directory:'/unused',publish(){}});runtime.changed=()=>{};
 const context={turnKey:'u',run:{messages:[],tools:[]},config:{apiKey:'secret'}};
 const item={id:'delivery',type:'mcpToolCall',server:'atelier_progress',tool:'register_deliverable',status:'completed',arguments:{path:'report.md',title:'Report'}};
 const emit=value=>runtime.notification(context,{method:'item/completed',params:{item:value}});
 emit({...item,result:{isError:true}});
 emit({...item,arguments:{path:'report.md'}});
 assert.equal(context.run.tools.length,0);
 emit(item);emit(item);
 assert.equal(context.run.tools.length,1);
 assert.equal(context.run.tools[0].type,'deliverable');
 assert.equal(context.run.tools[0].turnKey,'u');
 assert.deepEqual(JSON.parse(context.run.tools[0].detail),item.arguments);
});
test('native resolved removes only matching typed RPC identity without recording an answer',()=>{
 const runtime=new AgentRuntime({directory:'/unused',publish(){}});runtime.changed=()=>{};
 const run={id:'r',threadId:'thread',status:'waiting',messages:[],approvals:[],questions:[{id:'7',rpcId:7,blocking:true},{id:'eight',rpcId:'eight',blocking:false}]};
 const context={run,config:{}};runtime.notification(context,{method:'serverRequest/resolved',params:{threadId:'other',requestId:7}});assert.equal(run.questions.length,2);
 runtime.notification(context,{method:'serverRequest/resolved',params:{threadId:'thread',requestId:'7'}});assert.equal(run.questions.length,2);
 runtime.notification(context,{method:'serverRequest/resolved',params:{threadId:'thread',requestId:7}});assert.equal(run.questions.length,1);assert.equal(run.status,'running');assert.equal(run.messages.length,0);
});
test('cancellation notifications cannot start an idle task unless explicitly released',async()=>{
 const runtime=new AgentRuntime({directory:'/unused',publish(){}});runtime.runs=[{id:'r',status:'completed'}];runtime.start=async()=>{throw Error('must not start');};
 await assert.rejects(runtime.deliverFormInput({runId:'r',activeOnly:true},{onDispatch(){}}),{code:'BUSY',holdInput:true});
});
test('restart drops stale native RPCs even from idle histories',async()=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'native-restart-'));try{
  await fs.writeFile(path.join(directory,'conversations.json'),JSON.stringify([{id:'r',status:'completed',questions:[{id:'old',rpcId:123}],messages:[]} ]));
  const runtime=new AgentRuntime({directory,publish(){}});await runtime.init();assert.deepEqual(runtime.runs[0].questions,[]);assert.equal(runtime.runs[0].status,'completed');await runtime.shutdown();
 }finally{await fs.rm(directory,{recursive:true,force:true});}
});

test('ordinary task channels omit creation tools; explicit and resumed creation tasks keep them',async()=>{
 const {createProviderStore}=require('../electron/provider.cjs');
 for(const mode of ['ordinary','selected','resumed']){
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'amble-creation-channel-'));let runtime;
  try{
   const provider=createProviderStore(directory,{});await provider.save({create:true,name:'Fixture',baseUrl:'https://fixture.invalid/v1',model:'test',executable:process.execPath});
   runtime=new AgentRuntime({directory,provider,workspace:{read:async()=>({projects:[]})},publish(){},rpcFactory:()=>({close(){}})});await runtime.init();
   let state=mode==='resumed'?{revision:2}:null,ensures=0;
   runtime.creation={read:async()=>state,ensure:async()=>{ensures++;state={revision:1};},bind:()=>({tools:[{name:'creation_read',inputSchema:{type:'object'}}],call:async()=>state})};
   runtime.skills={prepare:async()=>({instructions:'',explicit:'',snapshots:mode==='selected'?[{id:'builtin-skill-master'}]:[]})};
   runtime.extensionRouter={list:async()=>[],invoke:async()=>{}};
   let ready;const launched=new Promise(resolve=>ready=resolve);runtime.execute=async()=>{ready();};
   await runtime.start({prompt:'Read code and research updates'});await launched;
   const channel=runtime.active.extensionChannel;
   const response=await fetch(channel.config.url,{method:'POST',headers:{...channel.config.http_headers,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})});
   const names=(await response.json()).result.tools.map(tool=>tool.name);
   assert.equal(names.includes('creation_read'),mode!=='ordinary');assert.equal(ensures,mode==='selected'?1:0);
   await runtime.finish(runtime.active,'completed');
  }finally{await runtime?.shutdown();await fs.rm(directory,{recursive:true,force:true});}
 }
});

test('duplicate pending approval events are shown once and stopping invalidates decisions',()=>{
 const sent=[],runtime=new AgentRuntime({directory:'/unused',publish(){}});runtime.changed=()=>{};
 const context={run:{id:'run',approvals:[]},config:{apiKey:''},rpc:{send:value=>sent.push(value)}};
 runtime.contexts.set('test',context);
 const request={id:42,method:'item/commandExecution/requestApproval',params:{command:'pwd'}};
 runtime.request(context,request);runtime.request(context,request);
 assert.equal(context.run.approvals.length,1);
 runtime.request(context,{...request,id:43});
 assert.equal(context.run.approvals.length,2,'identical commands with different RPC identities remain separate');
 context.cancelled=true;
 assert.throws(()=>runtime.approve({runId:'run',approvalId:'42',decision:'accept'}),/审批已失效/);
 assert.equal(sent.length,0);
});

test('new unassociated tasks use isolated scratch storage even after an SSH Docker task',async()=>{
 const {createProviderStore}=require('../electron/provider.cjs');
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'amble-target-isolation-'));let runtime;
 try{
  const provider=createProviderStore(directory,{});await provider.save({create:true,name:'Fixture',baseUrl:'https://fixture.invalid/v1',model:'test',executable:process.execPath});
  const project={id:'remote',type:'ssh',connectionId:'ssh',path:'/workspace',environment:{kind:'docker',containerId:'a'.repeat(64)}};
  runtime=new AgentRuntime({directory,provider,workspace:{read:async()=>({projects:[project],tasks:[]})},ssh:{connect:async()=>{throw Error('Must not connect to the old server');}},publish(){},rpcFactory:()=>({close(){}})});
  await runtime.init();runtime.execute=async()=>{};
  runtime.runs.push({id:'old',projectId:project.id,cwd:'/old-coordination',remote:project,status:'completed',messages:[],tools:[],approvals:[]});
  const run=await runtime.start({prompt:'independent task',projectId:null});
  assert.equal(run.projectId,null);assert.equal(run.remote,undefined);assert.notEqual(run.id,'old');
  assert.equal(path.dirname(run.cwd),path.join(directory,'scratch'));
  assert.equal((await fs.stat(run.cwd)).isDirectory(),true);
  await runtime.finish(runtime.active,'completed');
 }finally{await runtime?.shutdown();await fs.rm(directory,{recursive:true,force:true});}
});

test('terminal save wait does not retain engine pipes or delay the published terminal state',async()=>{
 const states=[];const runtime=new AgentRuntime({directory:'/unused',publish:run=>states.push(run.status)});let release,closed=0;runtime.persist=()=>new Promise(resolve=>release=resolve);
 const context={key:'pending-save',config:{},run:{id:'r',status:'running',messages:[],tools:[],approvals:[]},rpc:{close(){closed++;}},bridge:{close(){closed++;}}};runtime.contexts.set(context.key,context);
 const ending=runtime.finish(context,'interrupted');await new Promise(r=>setImmediate(r));assert.equal(closed,2);assert.equal(states.at(-1),'interrupted');assert.equal(context.done,true);assert.equal(runtime.contexts.has(context.key),true);release();await ending;assert.equal(runtime.contexts.has(context.key),false);
});

test('removing a referenced service preserves history and follows subsequent defaults until an explicit selection',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'provider-removal-'));
 const provider=require('../electron/provider.cjs').createProviderStore(directory,{});
 const add=name=>provider.save({create:true,name,baseUrl:'https://'+name+'.invalid/v1',model:name,executable:process.execPath});
 const first=await add('first'),second=await add('second'),third=await add('third');
 const runtime=new AgentRuntime({directory,provider,workspace:{read:async()=>({projects:[]})},publish(){},rpcFactory:()=>({close(){}})});
 await runtime.init();runtime.execute=async()=>{};
 t.after(async()=>{await runtime.shutdown();await fs.rm(directory,{recursive:true,force:true});});
 const run=await runtime.start({prompt:'original',providerId:first.id});
 const inUse=id=>[...runtime.contexts.values()].some(c=>!c.done&&c.usingProviderId===id);
 await assert.rejects(provider.remove(first.id,{inUse}),/正在使用/);
 const other=await add('unrelated');await provider.remove(other.id,{inUse});
 await runtime.finish(runtime.active,'completed');
 const history=structuredClone(runtime.runs[0]);
 await provider.remove(first.id,{inUse,runs:runtime.runs});
 const next={runId:run.id,prompt:'continue'};
 await assert.rejects(runtime.start(next),/确认/);
 assert.deepEqual(runtime.runs[0],history);
 async function continueWith(target,options={}){
   const count=runtime.runs[0].messages.filter(m=>m.role==='user').length;
   const result=await runtime.start({...next,confirmProviderChange:true,confirmedProviderBaseUrl:target.baseUrl,...options});
   assert.equal(result.providerId,target.id);assert.equal(result.model,target.model);
   assert.equal(result.messages.filter(m=>m.role==='user').length,count+1);
   await runtime.finish(runtime.active,'completed');return result;
 }
 assert.equal((await continueWith(second)).followDefaultProvider,true);
 await provider.setDefault(third.id);await assert.rejects(runtime.start(next),/确认/);
 assert.equal((await continueWith(third)).followDefaultProvider,true);
 assert.ok(!(await continueWith(second,{providerId:second.id,model:second.model,followDefaultProvider:false})).followDefaultProvider);
 const pinned=await runtime.start(next);assert.equal(pinned.providerId,second.id);await runtime.finish(runtime.active,'completed');
});
