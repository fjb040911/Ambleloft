const test=require('node:test'),assert=require('node:assert/strict');
const {McpApps,VERSION,CSP}=require('../core/extensions/mcp-apps.cjs');
const {OperationRouter}=require('../core/extensions/operations.cjs');
const {validateManifest}=require('../core/extensions/manifest.cjs');
function fixture(){
 let dispatched=0,confirmed=0,persisted=0;
 const op={id:'test.app.render',title:'Render',description:'Render',handler:'render',exposeTo:['agent','page'],effect:'read',projectScoped:true,inputSchema:{},outputSchema:{},requiredPermissions:['projects.read'],_meta:{ui:{resourceUri:'ui://test.app/card'}}};
 const write={...op,id:'test.app.save',effect:'write',_meta:undefined};
 const item={id:'test.app',kind:'package',enabled:true,trusted:true,active:'digest',generation:1,manifest:{operations:[op,write],contributes:{mcpApps:[{uri:'ui://test.app/card',title:'Card'}]}}};
 const service={items:[item],localized:(_i,s)=>s,displayName:()=> 'App',check:async()=>{},packages:{validateValue:async(_schema,value)=>!!value&&typeof value==='object'&&!Array.isArray(value)},hosts:{entries:new Map(),async invoke(_id,_op,input,options){await options.guard();options.onDispatch();dispatched++;return {value:42};}}};
 const router=new OperationRouter({service,workspace:{read:async()=>({projects:[{id:'p'},{id:'q'}]})},confirm:async()=>{confirmed++;return {};}});
 const run={id:'run',conversationId:'conversation',projectId:'p'},runtime={runs:[run],changed(){},async persist(){persisted++;}};
 const apps=new McpApps({service,router,runtime});apps.readResource=async()=>({contents:[{text:'<h1>app</h1>'}]});
 const owner={id:'window',window:{isDestroyed:()=>false,webContents:{send(){}}}};
 const capture=(turn='turn')=>apps.invokeTask(op.id,{projectId:'p'},{caller:'agent',projectId:'p'},run,turn);
 const open=()=>apps.open(owner,{runId:'run',appId:run.taskApps[0].id});
 const rpc=(sessionId,id,method,params)=>apps.rpc(owner,sessionId,{jsonrpc:'2.0',...(id===undefined?{}:{id}),method,params});
 const init=async sessionId=>{await rpc(sessionId,1,'ui/initialize',{protocolVersion:VERSION,appInfo:{name:'test',version:'1'},appCapabilities:{}});return rpc(sessionId,undefined,'ui/notifications/initialized');};
 return {apps,router,service,item,op,write,run,runtime,owner,capture,open,rpc,init,counts:()=>({dispatched,confirmed,persisted})};
}
test('MCP UI declarations are local, namespaced, localized and linked to declared resources',()=>{
 const m=structuredClone(require('../examples/extensions/project-card/extension.json'));
 m.contributes.mcpApps=[{uri:'ui://example.project-card/card',title:'Card',entry:'web/card.html',mimeType:'text/html;profile=mcp-app'}];m.operations[0]._meta={ui:{resourceUri:m.contributes.mcpApps[0].uri}};
 const defaults=require('../examples/extensions/project-card/extension.nls.json');const check=value=>validateManifest(value,{defaultMessages:defaults});assert.equal(check(m).ok,true);
 for(const mutate of [v=>v.contributes.mcpApps[0].entry='../outside.html',v=>v.contributes.mcpApps[0].uri='ui://other/card',v=>v.operations[0]._meta.ui.resourceUri='ui://missing',v=>v.contributes.mcpApps.push(v.contributes.mcpApps[0]),v=>v.contributes.mcpApps[0].csp={connectDomains:['*']}]){const copy=structuredClone(m);mutate(copy);assert.equal(check(copy).ok,false);}
});
test('capture persists UI snapshot, mounting and reopening never replay producer, handshake sends input/result',async()=>{
 const f=fixture();await f.capture();assert.equal(f.run.taskApps[0].conversationId,'conversation');assert.equal(f.counts().persisted,1);
 const a=await f.open();assert.equal((await f.rpc(a.sessionId,0,'tools/call',{name:f.write.id,arguments:{projectId:'p'}})).error.message,'FORBIDDEN');
 const init=await f.init(a.sessionId);assert.equal(init.notifications[0].params.arguments.projectId,'p');assert.equal(init.notifications[1].params.structuredContent.value,42);
 f.apps.close(f.owner,a.sessionId);await f.open();assert.equal(f.counts().dispatched,1);
});
test('app operations keep confirmation, same extension/project binding, exposure and duplicate protection',async()=>{
 const f=fixture();await f.capture();const {sessionId}=await f.open();await f.init(sessionId);
 assert.equal((await f.rpc(sessionId,2,'tools/call',{name:f.write.id,arguments:{projectId:'p'}})).result.structuredContent.value,42);assert.equal(f.counts().confirmed,1);
 assert.equal((await f.rpc(sessionId,2,'tools/call',{name:f.write.id,arguments:{projectId:'p'}})).error.code,-32600);assert.equal(f.counts().dispatched,2);
 assert.equal((await f.rpc(sessionId,3,'tools/call',{name:f.write.id,arguments:{projectId:'q'}})).error.message,'FORBIDDEN');
 f.write.exposeTo=['agent'];assert.equal((await f.rpc(sessionId,4,'tools/call',{name:f.write.id,arguments:{projectId:'p'}})).result.isError,true);
 const foreign={...f.item,id:'other.app',manifest:{operations:[{...f.write,id:'other.app.write',exposeTo:['page']}]}};f.service.items.push(foreign);
 assert.equal((await f.rpc(sessionId,5,'tools/call',{name:'other.app.write',arguments:{projectId:'p'}})).result.isError,true);
 assert.equal((await f.apps.rpc({...f.owner,id:'foreign'},sessionId,{jsonrpc:'2.0',id:6,method:'ping'})).error.message,'FORBIDDEN');
 assert.equal((await f.rpc(sessionId,7,'ui/message',{})).error.code,-32601);
 assert.equal(f.counts().dispatched,2);
});
test('archival, project movement, update, revocation and window teardown expire UI access',async()=>{
 for(const change of [f=>f.run.archivedAt='now',f=>f.run.projectId='q',f=>f.item.active='new',f=>f.item.generation++,f=>f.item.enabled=false,f=>f.apps.closeOwner(f.owner)]){
  const f=fixture();await f.capture();const {sessionId,url}=await f.open();await f.init(sessionId);change(f);
  assert.ok((await f.rpc(sessionId,2,'tools/call',{name:f.write.id,arguments:{projectId:'p'}})).error);assert.equal((await f.apps.document(url)).status,403);assert.equal(f.counts().dispatched,1);
 }
});
test('isolated document only returns HTML for live exact resource URL with restrictive CSP',async()=>{
 const f=fixture();await f.capture();const {url}=await f.open();const doc=await f.apps.document(url);assert.equal(doc.status,200);assert.equal(doc.headers.get('content-security-policy'),CSP);assert.match(CSP,/sandbox allow-scripts/);assert.match(CSP,/connect-src 'none'/);
 assert.equal((await f.apps.document(url+'?other')).status,403);assert.equal((await f.apps.document(url.replace('index.html','main.cjs'))).status,403);
});
test('task history includes cards only in their turn and summary excludes payloads',()=>{
 const {pageRun,summary}=require('../electron/history-pages.cjs');const run={messages:[{id:'a',role:'user'},{id:'b',role:'user'}],tools:[],taskApps:[{id:'x',turnKey:'a'},{id:'y',turnKey:'b'}]};assert.deepEqual(pageRun(run,undefined,1).taskApps,[run.taskApps[1]]);assert.equal(summary(run).taskApps,undefined);
});
test('closing a card aborts an in-flight write and reports unknown outcome without replay',async()=>{
 const f=fixture();await f.capture();const {sessionId}=await f.open();await f.init(sessionId);
 let resolveStarted;const started=new Promise(resolve=>resolveStarted=resolve);let calls=0;
 f.service.hosts.invoke=async(_i,_op,_input,options)=>{await options.guard();options.onDispatch();calls++;resolveStarted();await new Promise(resolve=>options.signal.addEventListener('abort',resolve,{once:true}));return {value:42};};
 const pending=f.rpc(sessionId,2,'tools/call',{name:f.write.id,arguments:{projectId:'p'}});await started;f.apps.closeOwner(f.owner);
 const result=await pending;assert.equal(result.error.data.effectStatus,'unknown');assert.equal(calls,1);assert.equal(f.apps.sessions.size,0);
});
test('standard tools/call may omit arguments for a no-input operation',async()=>{
 const f=fixture();await f.capture();f.write.projectScoped=false;f.write.requiredPermissions=[];const {sessionId}=await f.open();await f.init(sessionId);
 assert.equal((await f.rpc(sessionId,2,'tools/call',{name:f.write.id})).result.structuredContent.value,42);
 assert.equal((await f.rpc(sessionId,3,'tools/call',{name:f.write.id,arguments:null})).error.message,'INVALID_ARGUMENT');
});

function nativeFixture(){
 const f=fixture();
 const {catalogId}=require('../core/extensions/a2ui/protocol.cjs');
 const surfaceId='sample';
 const messages=[
   {version:'1.0',createSurface:{surfaceId,catalogId,sendDataModel:false}},
   {version:'1.0',updateComponents:{surfaceId,components:[
    {component:'Column',id:'root',children:['status','submit']},
    {component:'Refresh',id:'status',operation:'status',watch:{'@path':'/view/running'}},
    {component:'Button',id:'submit',variant:'default',label:'Save',action:{event:{name:'save',context:{x:{'@path':'/draft/x'}}}}}
   ]}},
   {version:'1.0',updateDataModel:{surfaceId,path:'/draft',value:{x:2}}}
 ];
 const action={version:'1.0',action:{name:'save',surfaceId,sourceComponentId:'submit',timestamp:new Date().toISOString(),context:{x:3}}};
 delete f.op._meta;
 f.op.outputSchema={properties:{a2ui:{type:'string'}}};
 f.write.outputSchema={properties:{a2uiPatch:{type:'string'}}};
 const status={...f.write,id:'test.app.status',effect:'read'};
 f.item.manifest.operations.push(status);
 let calls=0;
 f.service.hosts.invoke=async(_id,_op,input,options)=>{
   await options.guard();options.onDispatch();
   assert.equal(input.projectId,'p');
   assert.match(options.task.ref,/^[a-f0-9]{64}$/);
   if(!calls++)return {a2ui:JSON.stringify(messages),summary:'Ready'};
   assert.equal(options.task.surfaceId,surfaceId);
   return {a2uiPatch:JSON.stringify(messages.slice(2))};
 };
 return {...f,messages,action,status};
}
test('native task snapshots stay local and accept authorized events only',async()=>{
 const f=nativeFixture();
 assert.deepEqual((await f.capture()).value,{presented:true,summary:'Ready'});
 const {sessionId,surface}=await f.open();assert.deepEqual(surface,f.messages);
 assert.ok((await f.rpc(sessionId,'read','a2ui/read')).result);
 assert.equal(f.counts().confirmed,0);
 const forged=structuredClone(f.action);forged.action.context.projectId='q';
 assert.ok((await f.rpc(sessionId,'forged','a2ui/action',forged)).error);
 assert.ok((await f.apps.rpc({id:'another'},sessionId,{jsonrpc:'2.0',id:'1',method:'a2ui/read'})).error);
 assert.ok((await f.rpc(sessionId,'save','a2ui/action',f.action)).result);
 assert.ok((await f.rpc(sessionId,'save','a2ui/action',f.action)).error);
 f.status.effect='write';
 assert.ok((await f.rpc(sessionId,'read2','a2ui/read')).error);
 f.run.archivedAt='now';
 assert.ok((await f.rpc(sessionId,'save2','a2ui/action',f.action)).error);
 assert.equal(f.counts().confirmed,1);
});
test('native catalog forbids executable data, other surfaces and undeclared actions',()=>{
 const protocol=require('../core/extensions/a2ui/protocol.cjs');
 const {messages,action}=nativeFixture();
 const parse=m=>protocol.definition(JSON.stringify(m));
 for(const change of [
   m=>m[0].version='0.9',m=>m[0].createSurface.catalogId='other',
   m=>m[1].updateComponents.components[1].component='Remote',
   m=>m[1].updateComponents.components[2].url='https://invalid.example',
   m=>m[1].updateComponents.components[0].children.reverse(),
   m=>m[2].updateDataModel.value={'@call':'unsafe'},
   m=>m[2].updateDataModel.surfaceId='other'
 ]){
  const copy=structuredClone(messages);change(copy);assert.throws(()=>parse(copy));
 }
 for(const diff of [{surfaceId:'other'},{sourceComponentId:'status'},{name:'status'},{context:{}}]){
  assert.throws(()=>protocol.intent(parse(messages),{method:'a2ui/action',params:{...action,action:{...action.action,...diff}}}));
 }
});
test('only an opted-in replacement retires earlier native cards in the conversation',async()=>{
 const f=nativeFixture();
 f.op.outputSchema.properties.replacePrevious={type:'boolean'};
 const invoke=f.service.hosts.invoke;
 let first;
 f.service.hosts.invoke=async(...args)=>{
   first??=await invoke(...args);
   return {...first,replacePrevious:true};
 };
 await f.capture();const prior=await f.open();
 await f.capture('next-turn');
 assert.equal(f.run.taskApps[0].superseded,true);
 assert.ok((await f.rpc(prior.sessionId,'read','a2ui/read')).error);
 await assert.rejects(f.open());
 assert.ok((await f.apps.open(f.owner,{runId:f.run.id,appId:f.run.taskApps[1].id})).surface);
});

test('concurrent and sequential card retries dispatch once, recheck grants, and allow changes',async()=>{
 const f=nativeFixture();
 f.op.outputSchema.properties.replacePrevious={type:'boolean'};
 let count=0;
 f.service.hosts.invoke=async()=>{count++;return {a2ui:JSON.stringify(f.messages),summary:'Ready',replacePrevious:true}};
 const [a,b]=await Promise.all([f.capture(),f.capture()]);
 assert.deepEqual(a,b);
 assert.equal(a.value.presented,true);
 assert.deepEqual(await f.capture(),a);
 assert.equal(count,1);
 assert.equal(f.run.taskApps.length,1);
 f.service.check=async()=>{throw Error('revoked')};
 await assert.rejects(f.capture(),/revoked/);
 f.service.check=async()=>{};
 await f.apps.invokeTask(f.op.id,{projectId:'p',x:3},{caller:'agent',projectId:'p'},f.run,'turn');
 assert.equal(count,2);
 await f.capture('next-turn');
 assert.equal(count,3);
 f.item.generation++;
 await f.capture('next-turn');
 assert.equal(count,4);
});

test('failed reads and non-replacing cards are not memoized',async()=>{
 const f=nativeFixture();
 f.op.outputSchema.properties.replacePrevious={type:'boolean'};
 let calls=0;
 f.service.hosts.invoke=async()=>{if(!calls++)throw Error('unavailable');return {a2ui:JSON.stringify(f.messages),replacePrevious:false}};
 assert.equal((await f.capture()).ok,false);
 await f.capture();await f.capture();
 assert.equal(calls,3);
 assert.equal(f.run.taskApps.length,2);
});

test('only the same project, conversation, operation and revision may reuse a previous prefill',async()=>{
 const f=nativeFixture(),seen=[];
 f.op.outputSchema.properties.replacePrevious={type:'boolean'};
 f.service.hosts.invoke=async(_id,_op,_input,opts)=>{
   seen.push(opts.task.previousDraft);
   return {a2ui:JSON.stringify(f.messages),replacePrevious:true};
 };
 await f.capture();
 await f.capture('next');
 f.run.conversationId='another';await f.capture('other');
 f.item.active='different';await f.capture('updated');
 assert.deepEqual(seen,[undefined,{x:2},undefined,undefined]);
 const last=f.run.taskApps.at(-1);
 assert.equal(f.apps.previousDraft({...f.run,projectId:'another'},last.surfaceGroup,f.item.active),undefined);
 assert.equal(f.apps.previousDraft(f.run,last.surfaceGroup+'2',f.item.active),undefined);
});

test('after upgrade only prior native operation names scoped to this extension and task are shared',async()=>{
 const f=nativeFixture();
 await f.capture();
 const old=f.run.taskApps[0];
 f.item.active='next';
 assert.deepEqual(f.apps.priorSurfaceOperations(f.run,f.item),[f.op.id]);
 for(const different of [{conversationId:'other'},{projectId:'other'},{extensionId:'other'},{operationId:'foreign'},{resourceUri:'ui://other'}]){
   f.run.taskApps=[{...old,...different}];
   assert.deepEqual(f.apps.priorSurfaceOperations(f.run,f.item),[]);
 }
});

async function upgradedFixture(){
 const f=nativeFixture();
 await f.capture();
 const record=f.run.taskApps[0];
 f.item.active='upgraded';
 f.item.generation++;
 f.status.exposeTo=['page'];
 f.status.inputSchema={properties:{historyFor:{enum:[f.op.id]},prefill:{type:'object',properties:{option:{type:'string'}},additionalProperties:false}}};
 f.status.outputSchema={properties:{a2uiPatch:{},a2ui:{},historyMode:{}}};
 record.input={option:'saved'};
 const fresh=structuredClone(f.messages);
 fresh[1].updateComponents.components[0].children.push('label');
 fresh[1].updateComponents.components.push({component:'Text',id:'label',text:{'@path':'/view/title'}});
 fresh.push({version:'1.0',updateDataModel:{surfaceId:'sample',path:'/view',value:{title:'Current result',proof:'private'}}});
 const reads=[];
 f.service.hosts.invoke=async(_id,op,input,options)=>{
   await options.guard();
   reads.push({op,input});
   return {a2ui:JSON.stringify(fresh),historyMode:'snapshot'};
 };
 return {...f,reads,record,fresh};
}
test('current package can supply a read-only projection without old credentials or executable components',async()=>{
 const f=await upgradedFixture();
 const {sessionId,mode,surface}=await f.open();
 assert.equal(mode,'snapshot');
 assert.deepEqual(f.reads,[{op:f.status.id,input:{projectId:'p',historyFor:f.op.id,prefill:{option:'saved'}}}]);
 assert.equal(f.record.revision,'digest');
 assert.match(JSON.stringify(surface),/Current result/);
 assert.doesNotMatch(JSON.stringify(surface),/private|proof|submit|Refresh|Save/);
 for(const method of ['a2ui/action','a2ui/read','a2ui/home','tools/call'])
   assert.ok((await f.rpc(sessionId,method,method,f.action)).error);
 assert.equal(f.reads.length,1);
 assert.equal(f.counts().confirmed,0);
});
test('unrecognized extensions get a static snapshot and no old refresh or write dispatch',async()=>{
 const f=await upgradedFixture();
 f.status.effect='write';
 const {sessionId,mode,surface}=await f.open();
 assert.equal(mode,'original');
 assert.equal(surface[1].updateComponents.components.length,1);
 assert.ok((await f.rpc(sessionId,'s','a2ui/action',f.action)).error);
 assert.deepEqual(f.reads,[]);
});
test('restoration allows only actions in a fresh validated card and expires at the next revision',async()=>{
 const f=await upgradedFixture();
 f.fresh[1].updateComponents.components[2].action.event.name='other';
 f.service.hosts.invoke=async(_id,op,input)=>input.historyFor?{a2ui:JSON.stringify(f.fresh),historyMode:'interactive'}:{a2uiPatch:JSON.stringify(f.fresh.slice(2))};
 const {sessionId,mode}=await f.open();
 assert.equal(mode,'restored');
 assert.ok((await f.rpc(sessionId,'r','a2ui/read')).result);
 assert.ok((await f.rpc(sessionId,'s','a2ui/action',f.action)).error);
 f.item.active='next';
 assert.ok((await f.rpc(sessionId,'r2','a2ui/read')).error);
 assert.equal(f.counts().confirmed,0);
});
test('recovery fails closed for moved, archived, denied, removed or disabled cards',async()=>{
 for(const [change,reason] of [
  [f=>f.run.projectId='q',/FORBIDDEN/],[f=>f.run.archivedAt='now',/FORBIDDEN/],
  [f=>f.service.check=async()=>{throw Error('FORBIDDEN')},/FORBIDDEN/],
  [f=>f.item.enabled=false,/SURFACE_DISABLED/],[f=>f.service.items=[],/SURFACE_UNINSTALLED/],
  [f=>f.record.superseded=true,/NOT_FOUND/],[f=>f.item.manifest.operations=[f.status],/SURFACE_RETIRED/]
 ]){
   const f=await upgradedFixture();change(f);
   await assert.rejects(f.open(),reason);
   assert.equal(f.apps.sessions.size,0);assert.equal(f.reads.length,0);
 }
});
test('reviewed or partially supported inputs never become a reusable prefill',async()=>{
 for(const input of [{reviewedChange:'x'},{option:'a',unknown:'b'},{proof:'old'}]){
   const f=await upgradedFixture();f.record.input=input;
   await f.open();
   assert.deepEqual(f.reads[0].input,{projectId:'p',historyFor:f.op.id});
 }
});
test('a concurrent upgrade invalidates an in-flight historical read',async()=>{
 const f=await upgradedFixture(),read=f.service.hosts.invoke;
 f.service.hosts.invoke=async(...args)=>{const result=await read(...args);f.item.active='again';return result};
 await assert.rejects(f.open(),/FORBIDDEN/);
 assert.equal(f.apps.sessions.size,0);
});

test('presentation and action availability are independent extension outcomes',async()=>{
 const f=nativeFixture();
 f.op.outputSchema.properties.actionAvailable={type:'boolean'};
 f.service.hosts.invoke=async()=>({a2ui:JSON.stringify(f.messages),summary:'Blocked',actionAvailable:false});
 assert.deepEqual((await f.capture()).value,{presented:true,actionAvailable:false,summary:'Blocked'});
});
