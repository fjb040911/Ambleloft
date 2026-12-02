const test = require('node:test');
const assert = require('node:assert/strict');
const {AgentRuntime} = require('../electron/agent-runtime.cjs');

function fixture() {
  const database = {pendingBytes: 0, pressure: false};
  const runtime = new AgentRuntime({directory: 'unused', database, publish() {}});
  // Exercise admission without starting engines or writing to a profile.
  runtime.changed = () => {};
  runtime.publishRun = () => {};
  const launches = [];
  function enqueue(cwd) {
    const id = String(runtime.contexts.size);
    const run = {id, cwd, queued: true};
    const context = {run, async launch() { launches.push(id); }};
    runtime.contexts.set(id, context);
    runtime.pendingStarts.push(context);
    return context;
  }
  return {runtime, database, launches, enqueue};
}

test('independent workspaces all start, same-directory writers wait and cancelled work never starts', () => {
  const {runtime, launches, enqueue} = fixture();

  const first = enqueue('A');
  const same = enqueue('A');
  const other = enqueue('B');
  const cancelled = enqueue('C');
  const next = enqueue('C');
  cancelled.cancelled = true;
  runtime.drain();
  assert.deepEqual(launches, [first.run.id, other.run.id, next.run.id]);
  assert.equal(same.run.queued, true);
  assert.equal(next.run.queued, false);

  other.done = true;
  runtime.drain();
  assert.deepEqual(launches, [first.run.id, other.run.id, next.run.id]);
  assert.ok(!runtime.pendingStarts.includes(cancelled));
  assert.ok(!cancelled.launched);
  assert.ok(!same.launched);

  first.done = true;
  runtime.drain();
  assert.deepEqual(launches, [first.run.id, other.run.id, next.run.id, same.run.id]);
  assert.equal(same.run.queued, false);
  assert.equal(runtime.pendingStarts.length, 0);
});

test('storage backpressure pauses admission and releases queued work after the low watermark', () => {
  const {runtime, database, launches, enqueue} = fixture();
  const first = enqueue('A');
  const second = enqueue('B');
  database.pendingBytes = 16 * 1024 * 1024;
  runtime.updateStoragePressure();
  runtime.drain();
  assert.equal(runtime.storagePressure, true);
  assert.deepEqual(launches, []);

  database.pendingBytes = 5 * 1024 * 1024;
  runtime.updateStoragePressure();
  assert.equal(runtime.storagePressure, true);
  assert.deepEqual(launches, []);

  database.pendingBytes = 4 * 1024 * 1024;
  runtime.updateStoragePressure();
  assert.equal(runtime.storagePressure, false);
  assert.deepEqual(launches, [first.run.id, second.run.id]);
  assert.equal(runtime.pendingStarts.length, 0);
});

test('remote project, local project and unrelated scratch chat all own active Workers',()=>{
  const {runtime,launches,enqueue}=fixture();
  const paths=['/profile/ssh-agent-workspaces/a','/src/project','/profile/scratch/chat'];
  for(const cwd of paths){enqueue(cwd);runtime.drain();}
  assert.deepEqual(launches,['0','1','2']);
  assert.equal(runtime.pendingStarts.length,0);
});

test('a same-project SSH status observation can finish while the writer still holds its directory',async()=>{
  const {runtime,enqueue}=fixture();
  const writer=enqueue('/ssh/a');runtime.drain();
  const reader=enqueue(writer.run.cwd);
  const project={id:'a',type:'ssh',connectionId:'server',path:'/data'};
  Object.assign(reader,{observationEligible:true,observationClassified:true,observationPlan:[{kind:'gpu',path:''}],turnKey:'turn',config:{},remoteProject:project});
  Object.assign(reader.run,{projectId:'a',messages:[{id:'turn',role:'user',text:'Check GPU status'}],tools:[]});
  runtime.remoteFiles={project:async()=>project};
  runtime.ssh={execute:async(id,root,command)=>{
    assert.equal(root,'/data');assert.match(command,/^\/usr\/bin\/nvidia-smi --query-gpu=/);
    return {exitCode:0,stdout:'GPU 0 idle'};
  }};
  runtime.conversation.infer=async(_config,job)=>{
    assert.equal(job.input.evidence[0].value,'GPU 0 idle');return {complete:true,answer:'GPU 0 is idle'};
  };
  const ended=Promise.withResolvers();
  runtime.finish=async(c,status)=>{ended.resolve(status);c.done=true;runtime.drain();};
  runtime.drain();assert.equal(await ended.promise,'completed');assert.equal(reader.run.messages.at(-1).text,'GPU 0 is idle');
  assert.equal(reader.run.tools.length,1);assert.ok(!writer.done);assert.ok(!reader.launched);
});

test('a write supplement during observation preserves the input and waits for the writer',async()=>{
  const {runtime,enqueue,launches}=fixture();
  const writer=enqueue('/project');runtime.drain();
  const query=enqueue('/project'),planning=Promise.withResolvers();
  Object.assign(query,{key:query.run.id,observationEligible:true,turnKey:'q',config:{}});
  Object.assign(query.run,{messages:[{id:'q',role:'user',text:'Check free space'}],tools:[]});
  runtime.runs.push(query.run);runtime.persist=async()=>{};runtime.conversation.infer=()=>planning.promise;
  runtime.drain();assert.ok(query.run.observing);
  await runtime.recordQueuedUserInput({id:'u',source:'user',state:'queued',runId:query.run.id,text:'Also write a report'});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(query.run.queueReason.kind,'workspace');assert.equal(query.run.messages.at(-1).text,'Also write a report');
  writer.done=true;runtime.drain();assert.deepEqual(launches,[writer.run.id,query.run.id]);
  planning.resolve({probes:[]});
});

test('normal chat entry admits three independent main turns and answers a fourth same-project status request',async t=>{
  const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'amble-multi-chat-'));
  const project={id:'remote',path:'/srv/data',type:'ssh',connectionId:'fixture'};
  const local={id:'local',path:path.join(directory,'local')};await fs.mkdir(local.path);
  const runtime=new AgentRuntime({directory,publish(){},workspace:{read:async()=>({projects:[project,local],tasks:[]})},
    provider:{secret:async()=>({id:'fixture',model:'test',baseUrl:'https://model.invalid/v1',executable:process.execPath})},
    conversationOptions:{infer:async(_config,job)=>{
      if(job.input.evidence){
        assert.equal(job.input.evidence[0].value,'GPU idle');return {complete:true,answer:'GPU idle now'};
      }
      return {action:'execute',reply:'Checking',...(job.outputSchema.properties.probes?{probes:[{kind:'gpu',path:''}]}:{})};
    }},
    rpcFactory:()=>({send(){},close(){},async call(method){
      if(method==='thread/start')return {thread:{id:require('node:crypto').randomUUID()}};
      if(method==='turn/start')return {turn:{id:require('node:crypto').randomUUID()}};
      return {};
    }})});
  runtime.ssh={connect:async()=>{},connected:async()=>{},directory:async()=>project.path,execute:async()=>({stdout:'GPU idle',exitCode:0})};
  runtime.remoteFiles={project:async()=>project};await runtime.init();
  t.after(async()=>{await runtime.shutdown();await fs.rm(directory,{recursive:true,force:true});});
  const start=async(projectId,prompt)=>(await runtime.start({projectId,prompt},{userAuthored:true})).id;
  const wait=async predicate=>{for(let i=0;i<500;i++){if(predicate())return;await new Promise(r=>setTimeout(r,10));}assert.fail('Expected execution state was never reached');};
  const ids=await Promise.all([start('remote','Run remote task'),start('local','Run local task'),start(null,'Independent task')]);
  await wait(()=>ids.every(id=>runtime.runs.find(r=>r.id===id)?.status==='running'));
  const query=await start('remote','Check current GPU usage');
  await wait(()=>runtime.runs.find(r=>r.id===query)?.status==='completed');
  const result=runtime.runs.find(r=>r.id===query);
  assert.equal(result.messages.at(-1).text,'GPU idle now');assert.equal(result.tools.at(-1).label,'observe_gpu');
  assert.ok(ids.every(id=>runtime.runs.find(r=>r.id===id).status==='running'));
});
