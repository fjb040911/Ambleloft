const test=require('node:test'),assert=require('node:assert/strict');
const {TaskEvents}=require('../core/extensions/task-events.cjs');
const {taskRef}=require('../core/extensions/a2ui/protocol.cjs');

function fixture(){
 const item={id:'org.test',active:'version',generation:3,manifest:{operations:[
   {id:'org.test.status',effect:'read',projectScoped:true,exposeTo:['page'],outputSchema:{properties:{taskResult:{}}}}
 ]}};
 const run={id:'run',projectId:'project',conversationId:'conversation',providerId:'one',model:'test',status:'completed',taskApps:[]};
 const binding={item,projectId:run.projectId,operation:{effect:'write',projectScoped:true,outputSchema:{properties:{taskWatch:{}}}},
   context:{task:{ref:taskRef(run,item.id),surfaceId:'first'}}};
 const event={state:'pending',id:'request-1',title:'Finished',instruction:'Compare',data:{count:3}};
 const raw=JSON.stringify({id:event.id,operation:'status'});
 const calls=[],starts=[],receipts=new Set();
 const runtime={runs:[run],contexts:new Map(),taskAppHistory:()=>[{id:'card',extensionId:item.id,resourceUri:'a2ui:first'}],
  async start(input,host){host.validateTaskEvent();starts.push({input,host});receipts.add(input.clientMutationId);}};
 const router={item:()=>item,service:{displayName:()=> 'Example'},
  async invoke(id,input,ctx){ctx.validate();calls.push([id,input]);return {ok:true,value:{taskResult:JSON.stringify(event)}};}};
 let state;
 const database={async call(name,input){
   if(name==='readSetting')return structuredClone(state);
   if(name==='writeSetting'){state=structuredClone(input.value);return;}
   if(name==='composerReceipt')return receipts.has(input.id);
   throw Error(name);
 }};
 const create=()=>new TaskEvents({runtime,router,database});
 return {item,run,binding,raw,event,starts,calls,runtime,router,create,service:create(),stored:()=>state};
}
test('durable work survives restart, waits for idle, and resumes the same task once',async()=>{
 const f=fixture();
 await Promise.all([f.service.watch(f.binding,f.raw),f.service.watch(f.binding,f.raw)]);
 assert.equal(f.stored().length,1);assert.doesNotMatch(JSON.stringify(f.stored()),/instruction|count|Finished/);
 f.run.status='running';
 const resumed=f.create();await resumed.init();clearInterval(resumed.timer);
 const [row]=resumed.pending.values();
 await resumed.poll(row);assert.equal(f.calls.length,0);
 f.run.status='completed';await resumed.poll(row);
 assert.equal(f.starts.length,0);
 f.event.state='completed';await resumed.poll(row);
 assert.equal(f.starts.length,1);assert.equal(f.stored().length,0);
 const {input,host}=f.starts[0];
 assert.equal(input.runId,'run');assert.equal(input.providerId,'one');assert.equal(input.prompt,'Finished');
 assert.equal(host.taskEvent.eventId,f.event.id);
 assert.equal(host.taskEvent.appId,'card');assert.deepEqual(host.taskEvent.data,{count:3});
 assert.deepEqual(f.calls.at(-1),['org.test.status',{projectId:'project',eventId:'request-1'}]);
 await resumed.watch(f.binding,f.raw);await resumed.poll([...resumed.pending.values()][0]);
 assert.equal(f.starts.length,1);assert.equal(f.stored().length,0);
});
test('invalid, stale, closed and unauthorized results never start a turn',async()=>{
 for(const change of [
   f=>f.run.archivedAt='now',f=>f.run.projectId='other',f=>f.run.conversationId='other',
   f=>f.run.model='other',f=>f.item.generation++,f=>f.event.state='closed',f=>f.event.id='other',
   f=>f.item.manifest.operations[0].effect='write',f=>f.event.title='',
   f=>f.router.invoke=async()=>({ok:false,error:{code:'GRANT_REQUIRED'}})
 ]){
  const f=fixture();f.event.state='completed';await f.service.watch(f.binding,f.raw);change(f);
  await f.service.poll([...f.service.pending.values()][0]);
  assert.equal(f.starts.length,0);assert.equal(f.stored().length,0);
 }
});
test('no registration from reads or foreign methods, paused input and transient disconnect defer analysis',async()=>{
 const f=fixture();
 await f.service.watch({...f.binding,operation:{...f.binding.operation,effect:'read'}},f.raw);
 assert.equal(f.service.pending.size,0);
 await assert.rejects(f.service.watch(f.binding,JSON.stringify({id:'id',operation:'foreign.operation'})));
 await f.service.watch(f.binding,f.raw);
 const row=[...f.service.pending.values()][0];f.event.state='completed';
 f.runtime.chatInputs={snapshot:async()=>({policy:{paused:true},deliveries:[]})};
 await f.service.poll(row);assert.equal(f.calls.length,0);
 delete f.runtime.chatInputs;
 const original=f.router.invoke;f.router.invoke=async()=>({ok:false,error:{code:'UNAVAILABLE'}});
 await assert.rejects(f.service.poll(row));assert.equal(f.stored().length,1);assert.equal(f.starts.length,0);
 f.router.invoke=original;await f.service.poll(row);assert.equal(f.starts.length,1);
});
test('failure notices do not wake the model and the host fixes the task identity',async()=>{
 const f=fixture(),calls=[];
 f.service.messages={host:async(_,args)=>calls.push(args),publish(){},remind(){}};
 Object.assign(f.event,{state:'notify',notification:{title:'Failed',body:'Open task',severity:'error',runId:'untrusted'}});
 await f.service.watch(f.binding,f.raw);await f.service.poll([...f.service.pending.values()][0]);
 assert.equal(calls.length,1);assert.equal(calls[0].target.runId,'run');assert.equal(calls[0].notice.severity,'error');
 assert.equal(f.starts.length,0);assert.equal(f.service.pending.size,0);
});
test('a durable receipt resumes notification delivery without repeating analysis',async()=>{
 const f=fixture(),notices=[];
 const service={host:async(_,input)=>notices.push(input),publish(){},remind(){}};
 f.service.messages=service;
 Object.assign(f.event,{state:'completed',notification:{title:'Review',body:'Check result',pending:true}});
 await f.service.watch(f.binding,f.raw);await f.service.poll([...f.service.pending.values()][0]);
 assert.equal(f.starts.length,1);assert.equal(notices.length,0);
 const next=f.create();next.messages=service;next.pending.set(f.stored()[0].key,f.stored()[0]);
 await next.poll([...next.pending.values()][0]);assert.equal(f.starts.length,1);
 assert.equal(notices[0].notice.category,'actionRequired');assert.equal(next.pending.size,0);
});

test('provider watch creates a single new read-only chat and recovers the notification after restart',async()=>{
 const f=fixture();
 const provider={scope:'tenant',externalProjectId:'external'};
 const analysis={providerId:'one',model:'test',baseUrl:'https://model.example'};
 await f.service.watch({...f.binding,analysis,provider,context:{caller:'page'}},f.raw);
 const [row]=f.service.pending.values();
 assert.equal(row.runId,undefined);
 await f.service.poll(row);assert.equal(f.starts.length,0);
 f.event.state='completed';f.event.notification={title:'Complete',body:'Review'};
 await f.service.poll(row);
 const [{input,host}]=f.starts;
 assert.equal(input.projectId,'project');assert.equal(input.runId,undefined);
 assert.equal(host.expectedBaseUrl,analysis.baseUrl);
 assert.deepEqual(host.taskEvent.origin,{...provider,extensionId:f.item.id,id:f.event.id});
 const next=f.create();
 next.pending.set(row.key,f.stored()[0]);
 f.runtime.runs.push({...f.run,id:'new',conversationId:'fresh',projectEvent:{extensionId:f.item.id,id:f.event.id}});
 const call=next.database.call;
 next.database.call=async(method,args)=>method==='composerReceipt'?{run_id:'new'}:call(method,args);
 let target;
 next.messages={host:async(method,input)=>{target=input.target},publish(){},remind(){}};
 await next.poll(next.pending.get(row.key));
 assert.equal(f.starts.length,1);assert.equal(target.runId,'new');assert.equal(next.pending.size,0);
});
