const test=require('node:test'),assert=require('node:assert/strict');const {OperationRouter}=require('../core/extensions/operations.cjs');
function fixture(overrides={}){let dispatched=0,confirmed=0;const settings=new Map();const op={id:'test.ext.run',title:'Run',description:'test',handler:'run',exposeTo:['page','agent'],effect:'write',projectScoped:true,inputSchema:{},outputSchema:{},requiredPermissions:['projects.read'],...overrides};const item={id:'test.ext',kind:'package',enabled:true,trusted:true,active:'digest',generation:1,manifest:{operations:[op]}};const service={items:[item],database:{async call(method,p){if(method==='readSetting')return settings.get(p.key);settings.set(p.key,p.value);}},localized:(_i,s)=>s,displayName:()=> 'Test',check:async(c,cap,id)=>{if(c.generation!==item.generation||id!=='p')throw Object.assign(Error('FORBIDDEN'),{code:'FORBIDDEN'});},packages:{validateValue:async(_schema,value)=>!!value&&typeof value==='object'&&!Array.isArray(value)},hosts:{entries:new Map(),async invoke(_id,_op,input,options){await options.guard();options.onDispatch();dispatched++;return {done:true};}}};const router=new OperationRouter({service,workspace:{read:async()=>({projects:[{id:'p',name:'Project'}]})},confirm:async()=>{confirmed++;return {remember:true};}});const context={caller:'page',extensionId:item.id};return {router,service,item,op,context,counts:()=>({dispatched,confirmed})};}
test('write confirmation, read bypass and page-only exposure are enforced at router',async()=>{const f=fixture();assert.equal((await f.router.invoke(f.op.id,{projectId:'p'},f.context)).ok,true);assert.deepEqual(f.counts(),{dispatched:1,confirmed:1});f.op.effect='read';assert.equal((await f.router.invoke(f.op.id,{projectId:'p'},f.context)).ok,true);assert.equal(f.counts().confirmed,1);f.op.exposeTo=['page'];assert.equal((await f.router.invoke(f.op.id,{projectId:'p'},{caller:'agent',projectId:'p'})).error.code,'FORBIDDEN');assert.deepEqual(await f.router.list({caller:'agent',projectId:'p'}),[]);});
test('cross-project, cross-extension, malformed input never dispatch',async()=>{const f=fixture();for(const [input,context] of [[{projectId:'other'},f.context],[{projectId:'p'},{caller:'agent',projectId:'other'}],[{projectId:'p'},{...f.context,extensionId:'other'}],[null,f.context]])assert.equal((await f.router.invoke(f.op.id,input,context)).ok,false);assert.equal(f.counts().dispatched,0);});
test('confirmation cancellation and generation changes have no effect',async()=>{for(const action of ['cancel','generation']){const f=fixture();f.router.confirm=async()=>{if(action==='generation')f.item.generation++;return {cancel:action==='cancel'};};const r=await f.router.invoke(f.op.id,{projectId:'p'},f.context);assert.equal(r.ok,false);assert.equal(r.error.effectStatus,'notStarted');assert.equal(f.counts().dispatched,0);}});
test('ordinary exemptions scoped to caller, revision/generation; important risks always confirm',async()=>{const f=fixture({risk:{reversible:true,impacts:[]}});await f.router.invoke(f.op.id,{projectId:'p'},f.context);await f.router.invoke(f.op.id,{projectId:'p'},f.context);assert.equal(f.counts().confirmed,1);await f.router.invoke(f.op.id,{projectId:'p'},{caller:'agent',projectId:'p'});assert.equal(f.counts().confirmed,2);f.item.generation++;await f.router.invoke(f.op.id,{projectId:'p'},f.context);assert.equal(f.counts().confirmed,3);f.op.risk.impacts=['external'];await f.router.invoke(f.op.id,{projectId:'p'},f.context);await f.router.invoke(f.op.id,{projectId:'p'},f.context);assert.equal(f.counts().confirmed,5);});
test('revocation after dispatch suppresses output and reports unknown outcome',async()=>{const f=fixture();f.service.hosts.invoke=async(_i,_o,_p,opts)=>{await opts.guard();opts.onDispatch();f.item.generation++;return {secret:'must not escape'};};const r=await f.router.invoke(f.op.id,{projectId:'p'},f.context);assert.equal(r.ok,false);assert.equal(r.error.effectStatus,'unknown');assert.equal(r.value,undefined);});
test('invalidated approval aborts and cannot dispatch',async()=>{const f=fixture();f.router.confirm=async b=>{f.router.invalidate(f.item.id);assert.equal(b.abort.signal.aborted,true);return {};};assert.equal((await f.router.invoke(f.op.id,{projectId:'p'},f.context)).error.code,'CANCELLED');assert.equal(f.counts().dispatched,0);});
test('resource bridge enforces operation permission and bound project, filters metadata',async()=>{const f=fixture({effect:'read'});f.router.workspace={read:async()=>({projects:[{id:'p',name:'Project',path:'/private',description:'desc'}]})};const b={item:f.item,operation:f.op,input:{projectId:'p'},projectId:'p',context:f.context};assert.deepEqual(await f.router.resource(b,'getProject',{projectId:'p'}),{id:'p',name:'Project',description:'desc'});await assert.rejects(f.router.resource(b,'getProjectPath',{projectId:'p'}));await assert.rejects(f.router.resource(b,'getProject',{projectId:'other'}));});

test('WeKnora search reports the invalid optional ID through MCP before dispatch',async t=>{
 const {PackageStore}=require('../core/extensions/packages.cjs');
 const {createAgentChannel}=require('../core/extensions/agent-channel.cjs');
 const operationId='local.weknora.search',query='context-engine 架构 模块 数据流 组件';
 const f=fixture({id:operationId,effect:'read',projectScoped:false,requiredPermissions:[],inputSchema:{
  type:'object',properties:{query:{type:'string',minLength:1,maxLength:2000},knowledgeBaseId:{type:'string',minLength:1,maxLength:200}},required:['query'],additionalProperties:false
 }});
 f.service.packages=new PackageStore('.');
 const channel=await createAgentChannel({list:()=>f.router.list({caller:'agent'}),invoke:(id,input,signal)=>f.router.invoke(id,input,{caller:'agent',signal})});
 t.after(()=>channel.close());
 async function call(input){
  const response=await fetch(channel.config.url,{method:'POST',headers:channel.config.http_headers,body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'extension_invoke_operation',arguments:{operationId,input}}})});
  const {result}=await response.json();
  return {...JSON.parse(result.content[0].text),isError:result.isError};
 }
 const failure=await call({query,knowledgeBaseId:''});
 assert.equal(failure.isError,true);
 assert.equal(failure.error.code,'INVALID_ARGUMENT');
 assert.equal(failure.error.effectStatus,'notStarted');
 assert.match(failure.error.message,/input\.knowledgeBaseId .*不能为空字符串.*可选字段.*省略/);
 assert.ok(!failure.error.message.includes(query));
 const missing=await call({});
 assert.match(missing.error.message,/input\.query .*必填/);
 assert.doesNotMatch(missing.error.message,/省略/);
 assert.deepEqual(f.counts(),{dispatched:0,confirmed:0});
 assert.equal((await call({query})).ok,true);
 assert.equal((await call({query,knowledgeBaseId:'kb-1'})).ok,true);
 assert.deepEqual(f.counts(),{dispatched:2,confirmed:0});
});

test('read receipts distinguish attested coverage from the operation declaration',async()=>{
 const f=fixture({effect:'read'}),agent={caller:'agent',projectId:'p'};
 const unknown=await f.router.invoke(f.op.id,{},agent);
 assert.equal(unknown.query.completeness,'unknown');
 assert.equal(unknown.query.object,null);
 assert.equal(unknown.receipt.coverageSource,'unknown');
 const evidence={object:'record-set-1',scope:'first page',completeness:'partial',missing:['next page']};
 f.service.hosts.invoke=async()=>({rows:[1],queryEvidence:evidence});
 const result=await f.router.invoke(f.op.id,{},agent);
 assert.deepEqual(result.query,{operationId:f.op.id,...evidence});
 assert.deepEqual(result.value.rows,[1]);
 assert.equal(result.receipt.coverageSource,'adapter');
 assert.equal(result.receipt.stage,'returned');
 assert.equal(result.receipt.projectRef,'p');
 assert.equal(result.receipt.revisionRef,f.item.generation);
 assert.equal((await f.router.invoke(f.op.id,{projectId:'p'},f.context)).query,undefined);
});

test('agent obtains a host-bound project and cannot override it, pages keep the original schema',async()=>{
 const inputSchema={type:'object',properties:{projectId:{type:'string'},width:{type:'integer'}},required:['projectId','width']};
 const f=fixture({inputSchema,effect:'read'}),agent={caller:'agent',projectId:'p'};
 const [op]=await f.router.list(agent);
 assert.deepEqual(op.inputSchema.required,['width']);assert.equal(op.inputSchema.properties.projectId,undefined);
 assert.deepEqual((await f.router.list({...f.context,projectId:'p'}))[0].inputSchema,inputSchema);
 let received;
 f.router.service.hosts.invoke=async(_extension,_op,input,options)=>{await options.guard();options.onDispatch();received=input;return {done:true}};
 const draft={width:12};
 assert.equal((await f.router.invoke(f.op.id,draft,agent)).ok,true);
 assert.deepEqual(draft,{width:12});assert.deepEqual(received,{width:12,projectId:'p'});
 assert.equal((await f.router.invoke(f.op.id,{width:9,projectId:'q'},agent)).error.code,'FORBIDDEN');
 assert.equal((await f.router.invoke(f.op.id,draft,{caller:'agent'})).ok,false);
});

test('one analysis requires an explicit owner page, a matching project and fresh consent',async()=>{
 const f=fixture({risk:{reversible:true,impacts:[]},inputSchema:{properties:{startAnalysis:{type:'boolean'}}},outputSchema:{properties:{taskResult:{}}}});
 const {router,item,op,context}=f;
 item.manifest.contributes={workspace:{agentOperations:[op.id]}};
 router.workspace.read=async()=>({projects:[{id:'p',type:'extension',provider:{extensionId:item.id,scope:'account',externalProjectId:'project'}}]});
 const input={projectId:'p',startAnalysis:true};
 let count=0,opened;
 router.taskEvents={destination:async()=>({model:'my-model'}),immediate:async()=>({id:'generated-'+(++count)})};
 router.openConversation=async(c,ref)=>{opened=ref};
 f.service.hosts.invoke=async()=>({taskResult:'{}'});
 for(const caller of [context,{...context,workspaceTarget:{projectId:'other'}},{caller:'agent',projectId:'p'}]){
   assert.equal((await router.invoke(op.id,input,caller)).ok,false);
 }
 let approvals=0;
 router.confirm=async (binding,preview)=>{
  assert.equal(preview.allowRemember,false);assert.match(preview.title,/my-model/);
  return {cancel:++approvals===1,remember:true};
 };
 const page={...context,workspaceTarget:{projectId:'p'}};
 assert.equal((await router.invoke(op.id,input,page)).ok,false);
 assert.equal(count,0);
 for(let i=1;i<=2;i++){
   assert.equal((await router.invoke(op.id,input,page)).ok,true);
   assert.deepEqual(opened,{kind:'run',projectId:'p',recordId:'generated-'+i});
 }
 assert.equal(approvals,3);
});

test('workspace expert limits listing and invocation, including stale and forged bindings',async()=>{
 const f=fixture({effect:'read'});
 const other={...f.op,id:'test.ext.other'};
 f.item.manifest.operations.push(other);
 f.item.manifest.contributes={workspace:{
  agentOperations:[f.op.id,other.id],experts:[{id:'reader',operations:[f.op.id]}]
 }};
 const project={type:'extension',id:'p',provider:{extensionId:f.item.id,scope:'user',externalProjectId:'one'}};
 f.router.workspace={read:async()=>({projects:[project]})};
 const base={caller:'agent',projectId:'p',extensionId:f.item.id};
 const expert={extensionId:f.item.id,revision:f.item.active,id:'reader'};
 const context={...base,workspaceExpert:expert};
 assert.equal((await f.router.list(base)).length,2);
 assert.deepEqual((await f.router.list(context)).map(op=>op.id),[f.op.id]);
 assert.equal((await f.router.invoke(f.op.id,{},context)).ok,true);
 async function denied(id,ctx){
  const result=await f.router.invoke(id,{},ctx);
  assert.equal(result.error.code,'FORBIDDEN');
  assert.equal(f.counts().dispatched,1);
 }
 await denied(other.id,context);
 for(const change of [{id:'other'},{extensionId:'other.ext'},{revision:'old'}]){
  const ctx={...base,workspaceExpert:{...expert,...change}};
  assert.deepEqual(await f.router.list(ctx),[]);
  await denied(f.op.id,ctx);
 }
 f.op.effect='write';await denied(f.op.id,context);
 f.op.effect='read';project.type='local';await denied(f.op.id,context);
});

test('only a host-initiated reviewed preview can use reserved fields, unrelated extensions retain their schema',async()=>{
 const f=fixture({effect:'read',inputSchema:{type:'object',properties:{projectId:{type:'string'},reviewedChange:{type:'string'}}},
   outputSchema:{properties:{a2ui:{type:'string'}}}});
 const ctx={caller:'agent',projectId:'p',extensionId:f.item.id};
 const catalog=async()=> (await f.router.list(ctx))[0].inputSchema.properties;
 assert.ok((await catalog()).reviewedChange);
 f.item.manifest.contributes={workspace:{agentOperations:[f.op.id]}};
 f.item.manifest.operations.push({...f.op,id:'test.ext.get',outputSchema:{properties:{reviewPlan:{type:'string'}}}});
 assert.equal((await catalog()).reviewedChange,undefined);
 assert.ok(f.op.inputSchema.properties.reviewedChange);
 const args={reviewedChange:'{}'};
 assert.equal((await f.router.invoke(f.op.id,args,ctx)).error.code,'FORBIDDEN');
 assert.equal((await f.router.invoke(f.op.id,args,{...ctx,reviewedPreview:true})).ok,true);
 await f.router.check({item:f.item,operation:f.op,input:args,projectId:'p',context:{caller:'agent',projectId:'p'}});
 assert.equal((await f.router.invoke(f.op.id,args,ctx)).error.code,'FORBIDDEN');
 assert.equal(f.counts().dispatched,1);
});
