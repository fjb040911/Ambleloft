'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {AgentRuntime}=require('../electron/agent-runtime.cjs');
const {createProviderStore}=require('../electron/provider.cjs');
const {PackageStore}=require('../core/extensions/packages.cjs');
const {OperationRouter}=require('../core/extensions/operations.cjs');
const {identity}=require('../core/extensions/workspace.cjs');
const {validateRecord}=require('../core/workspace-state.cjs');

async function createExample(root){
 const m=structuredClone(require('../specs/extensions/examples/extension.json'));
 const directory='example.project-card.directory',read=m.operations[0].id;
 m.operations.push({id:directory,handler:'directory',effect:'read',title:'List',description:'List projects',
  exposeTo:['page'],projectScoped:false,requiredPermissions:[],
  inputSchema:{type:'object',properties:{},additionalProperties:false},
  outputSchema:{type:'object',properties:{result:{type:'string',maxLength:100}},required:['result'],additionalProperties:false}});
 m.contributes.workspace={title:'Library',overview:'Summary',activity:'Activity',projects:'Books',directory,icon:'database',
  agentOperations:[read],experts:[{id:'reader',title:'Reader',description:'Read',operations:[read],skills:['index-check']}]};
 for(const [file,data] of Object.entries({'extension.json':JSON.stringify(m),[m.main]:'','web/index.html':'',
  'workspace-skills/index-check/SKILL.md':'---\nname: index-check\ndescription: Describe\n---\nCheck the reference index.'})){
  await fs.mkdir(path.dirname(path.join(root,file)),{recursive:true});
  await fs.writeFile(path.join(root,file),data);
 }
}

test('provider experts start and resume with verified skills, isolate notifications and reject stale grants',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'workspace-expert-'));
 const packages=new PackageStore(directory),source=path.join(directory,'fixture');
 t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 await createExample(source);
 const revision=process.env.EXPERT_TEST_ARCHIVE?await packages.prepare(process.env.EXPERT_TEST_ARCHIVE):await packages.prepare(source,'directory');
 const {id,manifest,digest}=revision,profile=manifest.contributes.workspace.experts.at(-1);
 const item={id,manifest,kind:'package',enabled:true,trusted:true,generation:1,active:digest,revisions:[revision]};
 const service={items:[item],packages,localized:(_,s)=>s,check:async()=>{},hosts:{entries:new Map()}};
 const owner={extensionId:id,scope:'trial',externalProjectId:'demo'};
 const project={type:'extension',path:'',name:'Demo',provider:owner,id:identity(owner)};
 const workspace={read:async()=>({projects:[project],tasks:[]})};
 const choice={id:profile.id,extensionId:id,revision:digest,projectId:project.id};
 const draft={id:'draft',title:'Draft',prompt:'read',projectId:project.id,createdAt:'',modelId:'',status:'draft',workspaceExpert:choice};
 validateRecord('task',draft);
 assert.throws(()=>validateRecord('task',{...draft,projectId:'local'}));
 const provider=createProviderStore(directory,{});
 await provider.save({create:true,name:'Mock',baseUrl:'https://example.invalid/v1',model:'fixture',executable:process.execPath});
 const calls=[],channels=[];
 const runtime=new AgentRuntime({directory,provider,workspace,publish(){},skills:{prepare(){throw Error('Global skill leak');}},
  rpcFactory:({extensionMcp})=>{
   channels.push(extensionMcp);
   return {close(){},send(){},async call(method,params){
    calls.push({method,params});
    if(method.startsWith('thread/'))return {thread:{id:'thread'}};
    if(method==='turn/start')return {turn:{id:'turn-'+calls.length}};
    return {};
   }};
  }});
 await runtime.init();
 runtime.extensionRouter=new OperationRouter({service,workspace});
 t.after(async()=>{if(runtime.active)await runtime.finish(runtime.active,'completed');await runtime.shutdown();});
 const prompt='summarize',input={projectId:project.id,prompt,workspaceExpert:choice};
 await assert.rejects(runtime.start({...input,selectedSkillIds:['global']}),/扩展提供/);
 await assert.rejects(runtime.start({...input,projectId:null}),/所属扩展/);
 await assert.rejects(runtime.start({...input,workspaceExpert:{...choice,id:'unknown'}}),/重新选择/);
 const verified=await packages.workspaceExpert(revision.relativePath,choice);
 async function start(request,extra={userAuthored:true}){
  calls.length=0;
  const r=await runtime.start(request,extra);
  for(let i=0;i<100&&!calls.some(c=>c.method==='turn/start')&&runtime.active;i++)await new Promise(resolve=>setTimeout(resolve,10));
  const thread=calls.find(c=>c.method.startsWith('thread/'));
  assert.ok(thread,JSON.stringify([calls.map(c=>c.method),runtime.runs[0]?.error]));
  assert.equal(thread.params.sandbox,'read-only');
  assert.equal(thread.params.approvalPolicy,'never');
  return {r,thread};
 }
 const {r,thread}=await start(input);
 assert.equal(thread.method,'thread/start');
 assert.deepEqual(r.workspaceExpert,{...choice,title:profile.title});
 assert.ok(!JSON.stringify(r).includes(verified.instructions[0]));
 for(const instruction of verified.instructions)assert.ok(thread.params.developerInstructions.includes(instruction));
 const channel=channels.at(-1);
 const result=await fetch(channel.url,{method:'POST',headers:channel.http_headers,
  body:JSON.stringify({jsonrpc:'2.0',method:'tools/call',id:1,params:{name:'extension_list_operations',arguments:{}}})}).then(r=>r.json());
 const list=JSON.parse(result.result.content[0].text);
 assert.deepEqual((list.operations||list).map(o=>o.id),profile.operations);
 await runtime.finish(runtime.active,'completed');
 const persisted=JSON.parse(await fs.readFile(runtime.file,'utf8')).find(run=>run.id===r.id);
 assert.deepEqual(persisted.workspaceExpert,r.workspaceExpert);
 assert.equal(persisted.expertActivity.description,profile.description);
 assert.ok(!JSON.stringify(persisted).includes(verified.instructions[0]));
 const follow={runId:r.id,prompt:'continue'};
 await assert.rejects(runtime.start({...follow,workspaceExpert:null}),/固定/);
 const next=await start(follow);
 assert.equal(next.thread.method,'thread/resume');
 assert.ok(next.thread.params.developerInstructions.includes(verified.instructions[0]));
 await runtime.finish(runtime.active,'completed');
 const event=await start(follow,{taskEvent:{instruction:'Review',data:{},source:'event',appId:id},validateTaskEvent(){}});
 assert.ok(!event.thread.params.developerInstructions.includes(verified.instructions[0]));
 assert.equal(channels.at(-1),undefined);
 await runtime.finish(runtime.active,'completed');
 const resumed=await start(follow);
 assert.ok(channels.at(-1));
 assert.equal(resumed.thread.method,'thread/resume');
 assert.match(JSON.stringify(calls.find(c=>c.method==='turn/start').params.input),/notification-only analysis has ended/);
 await runtime.finish(runtime.active,'completed');
 item.enabled=false;await assert.rejects(runtime.start(follow),/启用/);
 item.enabled=true;item.active='f'.repeat(64);await assert.rejects(runtime.start(follow),/重新选择/);
 item.active=digest;
 await fs.appendFile(path.join(packages.root,revision.relativePath,'workspace-skills',profile.skills[0],'SKILL.md'),'modified');
 await assert.rejects(runtime.start(follow),/验证工程专家/);
 const normal=await start({projectId:project.id,prompt}, {});
 assert.equal(normal.r.workspaceExpert,undefined);
 assert.ok(!normal.thread.params.developerInstructions.includes(verified.instructions[0]));
 await runtime.finish(runtime.active,'completed');
});
