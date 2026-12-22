const test=require('node:test');
const assert=require('node:assert/strict');
const {identity,directory,workspaceRequest}=require('../core/extensions/workspace.cjs');
const {validateRecord}=require('../core/workspace-state.cjs');
const {OperationRouter}=require('../core/extensions/operations.cjs');
const {McpApps}=require('../core/extensions/mcp-apps.cjs');
const extensionId='sample.books',scope='north/reader',revision='r1';
const data={scope,status:'Ready',state:'ready',projects:[{id:'a',name:'Alpha'}],activity:[],canCreate:true};
function fixture(directoryData=data,created='absent'){
 const spec={directory:'sample.books.list',create:'sample.books.create',agentOperations:['sample.books.read']};
 const item={id:extensionId,enabled:true,trusted:true,kind:'package',generation:1,active:revision,manifest:{contributes:{workspace:spec}}};
 const service={items:[item],serial:fn=>fn()};
 let projects=[];
 const workspace={read:async()=>({projects}),patch:async({changes:[{value}]})=>{
   validateRecord('project',value);projects=[{...value,revision:1}];return {projects};
 }};
 const router={publishWorkspace(){},invoke:async(id,args,ctx)=>{
   ctx.validate();assert.equal(ctx.caller,'page');assert.equal(ctx.extensionId,item.id);
   return {ok:true,value:{result:JSON.stringify(id===spec.directory?directoryData:{id:created})}};
 }};
 const request=input=>workspaceRequest({workspace,service,router},{extensionId,revision,scope,...input});
 return {item,request,workspace,service,router};
}
test('provider records are lazy, scoped, pathless and stable across opening twice',async()=>{
 const {request,workspace}=fixture();
 const catalog=await request({action:'directory'});
 assert.deepEqual((await workspace.read()).projects,[]);
 const first=await request({action:'open',id:'a',path:'/tmp'});
 assert.equal(first.opened,catalog.projects[0].hostId);
 assert.equal((await request({action:'open',id:'a'})).opened,first.opened);
 const {projects:[project]}=await workspace.read();
 assert.equal(project.path,'');assert.equal(project.type,'extension');
 assert.notEqual(identity({...project.provider,scope:'another'}),project.id);
 assert.notEqual(identity({...project.provider,extensionId:'other.books'}),project.id);
 assert.throws(()=>validateRecord('project',{...project,path:'/tmp'}));
 assert.throws(()=>validateRecord('project',{...project,provider:{...project.provider,scope:'other'}}));
});
test('stale scopes, invented projects, unlisted creations and disabled providers are rejected',async()=>{
 const {request,item}=fixture();
 for(const input of [{action:'open',id:'x'},{action:'open',scope:'other',id:'a'},{action:'create',name:'X',requestId:'key'}])
  await assert.rejects(request(input));
 assert.equal(directory(extensionId,{...data,opened:'foreign'}).opened,undefined);
 assert.throws(()=>directory(extensionId,{...data,projects:data.projects.concat(data.projects)}));
 assert.throws(()=>directory(extensionId,{...data,activity:[{projectId:'unlisted'}]}));
 item.enabled=false;await assert.rejects(request({action:'directory'}));
});
test('provider tools enforce extension ownership and the project-scoped allowlist',async()=>{
 const {request,service,item,workspace}=fixture();
 const projectId=(await request({action:'open',id:'a'})).opened;
 const operation={id:'sample.books.read',projectScoped:true,exposeTo:['agent']};
 item.manifest.operations=[operation];
 const router=new OperationRouter({service,workspace});
 const binding={item,operation,input:{},projectId,context:{caller:'agent',projectId}};
 await router.check(binding);
 assert.deepEqual(binding.provider,{scope,externalProjectId:'a'});
 await assert.rejects(router.check({...binding,operation:{...operation,projectScoped:false}}));
 item.manifest.contributes.workspace.agentOperations=[];await assert.rejects(router.check(binding));
 item.id='other.books';await assert.rejects(router.check(binding));
});
test('unmount retains only approved watches, teardown still cancels them',()=>{
 const owner={id:'a'},control=new AbortController();
 const apps=new McpApps({});const s={id:'x',owner,approvedWatch:true,pending:new Map([['a',control]])};
 apps.sessions.set(s.id,s);apps.release(owner,s.id);
 assert.ok(s.detached);assert.ok(!control.signal.aborted);
 apps.closeOwner(owner);assert.ok(control.signal.aborted);assert.equal(apps.sessions.size,0);
});
test('creation revalidates the offered preset and scope before registering a project',async()=>{
 const input={action:'create',requestId:'request',name:'Alpha',preset:'book'};
 const catalog={...data,projects:[{id:'a',name:'Alpha',preset:'book'}],presetLabel:'Format',
   presets:[{id:'book',name:'Book',description:'Book source'},{id:'art',name:'Art',description:'Print'}],
   sections:[{title:'Files',preset:'book',items:[{name:'contents.txt',detail:'read only',preview:'one\ntwo'}]}]};
 const {request}=fixture(catalog,'a');
 await assert.rejects(request({...input,preset:'unknown'}));
 await assert.rejects(request({...input,preset:'art'}));
 await assert.rejects(request({...input,preset:undefined}));
 assert.equal((await request(input)).opened,identity({extensionId,scope,externalProjectId:'a'}));
 assert.throws(()=>directory(extensionId,{...catalog,presets:[...catalog.presets,catalog.presets[0]]}));
 catalog.sections[0].items[0].preview='x'.repeat(8193);
 assert.throws(()=>directory(extensionId,catalog));
});

test('resource connections filter unsafe uploads and isolate projects and accounts',async()=>{
 const {item,request}=fixture({...data,resources:true},'a');
 item.manifest.contributes.workspace.resources={browse:'sample.books.browse',connect:'sample.books.connect'};
 const resource={name:'Edition',files:[{name:'text/a.txt',data:'YQ=='}]};
 const action='connect';
 await assert.rejects(request({action,id:'bad',resource}));
 await assert.rejects(request({action,scope:'other',resource}));
 for(const name of ['../x','/x','a/../../x','a//x','.hidden']){
   await assert.rejects(request({action,resource:{name:'A',files:[{name,data:'YQ=='}]}}));
 }
 await assert.rejects(request({action,resource:{name:'A',files:[{name:'big',data:Buffer.alloc(131073).toString('base64')}]}}));
 assert.equal((await request({action,id:'a',resource})).opened,(await request({action:'open',id:'a'})).opened);
});

test('catalog and detail actions verify scope, membership and declared experts',async()=>{
 const detail={facts:[{label:'Author',value:'Ada'}],tasks:[{title:'Start',description:'Read',prompt:'Review',expert:'reader',send:true}]};
 const entry={...data,catalogTitle:'Library',projectHome:true,presetLabel:'Books',presets:[{id:'b',name:'Book',description:'Demo',target:'a',openOnly:true}]};
 const {request,item}=fixture({...entry,project:'a',home:detail});
 await assert.rejects(request({action:'home',id:'a'}));
 item.manifest.contributes.workspace.experts=[{id:'reader'}];
 const home=(await request({action:'home',id:'a'})).home;
 assert.equal(home.tasks[0].expert,'reader');
 assert.ok(!('send' in home.tasks[0]));
 await assert.rejects(request({action:'home',id:'other'}));
 await assert.rejects(request({action:'home',scope:'other',id:'a'}));
 await assert.rejects(request({action:'create',preset:'b',name:'Other',requestId:'abc'}));
 assert.throws(()=>directory(extensionId,{...entry,projects:[]}));
 assert.throws(()=>require('../core/extensions/workspace.cjs').projectHome({facts:[],tasks:[{title:'Review',description:'D',prompt:'a'.repeat(801)}]}));
});
test('optional directory groups are display metadata and cannot change provider identity',async()=>{
 const get=async group=>(await fixture({...data,projects:[{...data.projects[0],group}]}).request({action:'directory'})).projects[0];
 const plain=await get(undefined),grouped=await get('Reference');
 assert.equal(grouped.group,'Reference');
 assert.equal(grouped.hostId,plain.hostId);
 for(const invalid of [' ','one\ntwo','a'.repeat(41),{label:'Group'}])await assert.rejects(get(invalid));
});

test('project identities are optional display text, never grants',()=>{
 const project=accessLabel=>directory(extensionId,{...data,projects:[{...data.projects[0],accessLabel}]}).projects[0];
 const original=project(undefined);
 assert.deepEqual(project('Reviewer'),{...original,accessLabel:'Reviewer'});
 for(const invalid of ['','admin\nowner','role\u202E','x'.repeat(49),{admin:true}]){
  assert.deepEqual(project(invalid),original);
 }
});

test('directory refresh tags only known retryable errors, and never bypasses an invalid provider',async()=>{
 const {item,request,router}=fixture();
 for(const code of ['TIMEOUT','HOST_UNAVAILABLE','BUSY','FORBIDDEN','GRANT_REQUIRED','INTERNAL','CANCELLED']){
  router.invoke=async()=>({ok:false,error:{code}});
  const retryable=['TIMEOUT','HOST_UNAVAILABLE','BUSY'].includes(code);
  await assert.rejects(request({action:'directory'}),err=>(err.message==='WORKSPACE_DIRECTORY_RETRYABLE')===retryable);
  await assert.rejects(request({action:'open',id:'a'}),err=>err.message!=='WORKSPACE_DIRECTORY_RETRYABLE');
 }
 router.invoke=async()=>{item.enabled=false;return {ok:false,error:{code:'TIMEOUT'}}};
 await assert.rejects(request({action:'directory'}),err=>err.message!=='WORKSPACE_DIRECTORY_RETRYABLE');
});
