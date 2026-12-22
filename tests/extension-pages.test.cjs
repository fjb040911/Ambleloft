const {test}=require('node:test');const assert=require('node:assert/strict');const {EventEmitter}=require('node:events');const fs=require('node:fs/promises');const os=require('node:os');const path=require('node:path');
const {resource,CSP}=require('../electron/extensions/assets.cjs');const {WindowRegistry}=require('../electron/window-registry.cjs');const {Interactions}=require('../electron/extensions/interactions.cjs');const {PageHost}=require('../electron/extensions/page-host.cjs');
function windowFixture(id=1){const w=new EventEmitter();w.id=id;w.webContents={id,mainFrame:{url:'file:///app/index.html'},send(){},focus(){}};w.isDestroyed=()=>false;w.isFocused=()=>true;return w;}
test('host window registry rejects child frames, unknown windows and changed origins; broadcast isolates profiles',()=>{
 const registry=new WindowRegistry('file:///app/index.html'),a=windowFixture(),b=windowFixture(2);let deliveries=0;a.webContents.send=()=>deliveries++;b.webContents.send=()=>assert.fail('cross-profile broadcast');registry.add(a,'one');registry.add(b,'two');
 assert.equal(registry.authorize({sender:a.webContents,senderFrame:a.webContents.mainFrame}).window,a);
 assert.throws(()=>registry.authorize({sender:a.webContents,senderFrame:{url:'file:///app/index.html'}}),/FORBIDDEN/);assert.throws(()=>registry.authorize({sender:{id:4},senderFrame:{}}),/FORBIDDEN/);
 a.webContents.mainFrame.url='https://untrusted.invalid';assert.throws(()=>registry.authorize({sender:a.webContents,senderFrame:a.webContents.mainFrame}),/FORBIDDEN/);registry.broadcast('one','test');assert.equal(deliveries,1);a.emit('closed');assert.equal(registry.records.size,1);
});
test('asset protocol serves only declared web root and blocks encoded traversal, symlinks, unsafe types and foreign origins',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'amble-page-assets-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const web=path.join(root,'web');await fs.mkdir(web);await fs.writeFile(path.join(web,'index.html'),'<h1>safe</h1>');await fs.writeFile(path.join(root,'secret.txt'),'secret');await fs.symlink(path.join(root,'secret.txt'),path.join(web,'link.txt'));await fs.writeFile(path.join(web,'code.cjs'),'private');
 const origin='amble-extension://fixture',request=async url=>resource(await fs.realpath(web),origin,{url,method:'GET'});const good=await request(origin+'/index.html');assert.equal(good.status,200);assert.equal(await good.text(),'<h1>safe</h1>');assert.equal(good.headers.get('content-security-policy'),CSP);
 for(const suffix of ['/..%2fsecret.txt','/link.txt','/code.cjs','/..%5csecret.txt'])assert.equal((await request(origin+suffix)).status,403);
 assert.equal((await request('amble-extension://other/index.html')).status,403);assert.equal((await request(origin+'/secret.txt')).status,404);
});
test('host consent is owned by one window and cancellation releases native view suppression',async()=>{
 const registry=new WindowRegistry('file:///app/index.html'),w=windowFixture(),other=windowFixture(2);const owner=registry.add(w,'one');registry.add(other,'one');let hidden=0,payload;w.webContents.send=(channel,data)=>{if(channel==='extension:interaction')payload=data;};const interactions=new Interactions(registry,()=>{hidden++;return()=>hidden--;});
 const controller=new AbortController(),pending=interactions.request(owner,{kind:'selectProject'},controller.signal),rejection=assert.rejects(pending,/CANCELLED/);assert.equal(hidden,1);
 assert.throws(()=>interactions.respond({sender:other.webContents,senderFrame:other.webContents.mainFrame},{id:payload.id}),/FORBIDDEN/);controller.abort();await rejection;assert.equal(hidden,0);assert.equal(interactions.pending.size,0);
});
test('page RPC denies foreign frame, wrong version, duplicate IDs, arbitrary project and unsupported invocation',async()=>{
 const registry=new WindowRegistry('file:///app/index.html'),owner=registry.add(windowFixture(),'one'),item={id:'demo.page',kind:'package',active:'digest',generation:1,enabled:true,trusted:true,manifest:{contributes:{home:{}},permissions:[{capability:'projects.read',scope:'project'}]}};
 const manager=new PageHost({electron:{nativeTheme:{shouldUseDarkColors:false}},registry,service:{items:[item]},workspace:{read:async()=>({projects:[{id:'hidden',name:'hidden',path:'/private'}]})},locale:'en'});
 const wc={id:99,mainFrame:{url:'amble-extension://page/index.html'}},p={id:'page',owner,extensionId:item.id,revision:'digest',generation:1,origin:'amble-extension://page',view:{webContents:wc},pending:new Map(),lastRequest:0,selected:new Set()};manager.pages.set(99,p);manager.owners.set(owner.id,p);const event={sender:wc,senderFrame:wc.mainFrame};const call=(id,method,params={},protocolVersion='1')=>manager.rpc(event,{id,method,params,protocolVersion});
 assert.equal((await call('1','initialize')).value.extensionId,item.id);assert.equal((await call('1','initialize')).error.code,'INVALID_ARGUMENT');assert.equal((await call('2','initialize',{},'2')).error.code,'INVALID_ARGUMENT');
 assert.equal((await call('3','invoke')).error.code,'UNSUPPORTED');assert.equal((await call('4','requestGrant',{projectId:'hidden',capabilities:['projects.read']})).error.code,'FORBIDDEN');
 assert.equal((await manager.rpc({...event,senderFrame:{url:wc.mainFrame.url}},{id:'5',method:'initialize'})).error.code,'FORBIDDEN');item.generation=2;assert.equal((await call('6','initialize')).error.code,'FORBIDDEN');
});

test('new page initializes with owner locale, saved preference, or system fallback and keeps live updates',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'amble-page-locale-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));await fs.mkdir(path.join(root,'web'));
 const registry=new WindowRegistry('file:///app/index.html'),win=windowFixture(),owner=registry.add(win,'one');
 win.contentView={addChildView(){},removeChildView(){}};win.getContentSize=()=>[1000,800];win.webContents.getZoomFactor=()=>1;
 let id=20;
 class View {
  constructor(){this.webContents=new EventEmitter();Object.assign(this.webContents,{id:id++,mainFrame:{url:''},setWindowOpenHandler(){},setZoomFactor(){},send(){},isDestroyed:()=>false,close(){},async loadURL(url){this.mainFrame.url=url;}});}
  setVisible(){} setBounds(){}
 }
 const item={id:'demo.page',kind:'package',active:'digest',generation:1,enabled:true,trusted:true,revisions:[{digest:'digest',relativePath:'.'}],manifest:{contributes:{home:{webRoot:'web',entry:'index.html'}}}};
 let language='en',onRead=()=>{};
 const host=new PageHost({registry,service:{items:[item],packages:{root,prepare:async()=>({digest:'digest'})}},workspace:{read:async()=>{onRead();return {projects:[],language};}},locale:'zh-CN',
  electron:{nativeTheme:{shouldUseDarkColors:false},WebContentsView:View,session:{fromPartition:()=>({setPermissionRequestHandler(){},setPermissionCheckHandler(){},on(){},webRequest:{onBeforeRequest(){}},protocol:{async handle(){},unhandle(){}},clearStorageData:async()=>{}})}}});
 const event={sender:win.webContents,senderFrame:win.webContents.mainFrame};
 const open=async()=>{await host.open(event,{extensionId:item.id,slotId:'slot'});const p=host.owners.get(owner.id);const wc=p.view.webContents;return (await host.rpc({sender:wc,senderFrame:wc.mainFrame},{id:'1',protocolVersion:'1',method:'initialize',params:{}})).value.locale;};
 assert.equal(await open(),'en','saved preference before any context event');
 host.contexts.set(owner.id,{locale:'fr',projectId:null});assert.equal(await open(),'fr','reopened view retains owner context');
 host.contexts.clear();language='system';assert.equal(await open(),'zh-CN','system preference resolves to system locale');
 host.contexts.clear();language='en';onRead=()=>{host.owners.get(owner.id).locale='de';};
 assert.equal(await open(),'de','newer context wins over pending workspace read');
 host.closeOwner(owner.id);
 const page={projectId:'owned',activityId:'run-1'};
 const openPage=()=>host.open(event,{extensionId:item.id,slotId:'view',workspaceTarget:page});
 host.contexts.set(owner.id,{locale:'en',projectId:'owned'});
 item.manifest.contributes.workspace={};
 host.workspace.read=async()=>({projects:[{id:'owned',type:'extension',provider:{extensionId:'other'}}]});
 await assert.rejects(openPage(),/FORBIDDEN/);
 host.workspace.read=async()=>({projects:[{id:'owned',type:'extension',provider:{extensionId:item.id}}]});
 await openPage();
 const projectPage=host.owners.get(owner.id);
 assert.deepEqual(host.context(projectPage).workspaceTarget,page);
 await host.updateContext(event,{projectId:null,locale:'en'});
 assert.equal(projectPage.closed,true);
 await assert.rejects(openPage(),/FORBIDDEN/);
 item.manifest.contributes.workspace.views=[{id:'home',type:'overview'},{id:'books',type:'page',title:'Books'},{id:'reader',type:'projectPage'}];
 const route=(workspaceViewId,workspaceTarget)=>host.open(event,{extensionId:item.id,slotId:'route',workspaceViewId,workspaceTarget});
 for(const id of ['missing','home','reader'])await assert.rejects(route(id),/FORBIDDEN/);
 await route('books');
 const books=host.owners.get(owner.id);
 assert.equal(host.context(books).workspaceViewId,'books');
 assert.equal(host.context(books).workspaceTarget,undefined);
 await host.updateContext(event,{projectId:'owned',locale:'en'});
 assert.equal(books.closed,true);
 await assert.rejects(openPage(),/FORBIDDEN/);
 await assert.rejects(route('books',page),/FORBIDDEN/);
 await route('reader',page);
 const reader=host.context(host.owners.get(owner.id));
 assert.equal(reader.workspaceViewId,'reader');
 assert.deepEqual(reader.workspaceTarget,page);
 host.closeOwner(owner.id);
});
test('business entry availability follows host conditions without conflating permission grants',()=>{
 const {ExtensionService}=require('../core/extensions/service.cjs');const service=new ExtensionService({},{});
 service.items=[{id:'test.home',kind:'package',enabled:true,trusted:true,grants:[],manifest:{displayName:'Business',contextKeys:[{key:'device.ready',type:'boolean',default:false}],contributes:{home:{title:'Device',when:'project.exists && device.ready'}}}}];
 assert.equal(service.snapshot('p').installed[0].home.available,false);
 service.hosts={entries:new Map([['test.home',{context:{'device.ready':true}}]]),snapshot:()=>undefined};
 assert.equal(service.snapshot().installed[0].home.available,false);
 assert.equal(service.snapshot('p').installed[0].home.available,true);
 assert.deepEqual(service.items[0].grants,[],'entry availability never creates a grant');
 service.items[0].manifest.contributes.home.when='unknown.key';assert.equal(service.snapshot('p').installed[0].home.available,false);
});

test('native text export requires host interaction, rejects traversal, and ignores stale confirmation',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'amble-text-export-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const registry=new WindowRegistry('file:///app/index.html'),owner=registry.add(windowFixture(),'one');
 const item={id:'test.log',kind:'package',enabled:true,trusted:true,active:'digest',generation:1,manifest:{contributes:{home:{}}}};
 let answer=1,clipboard='',saveCanceled=false,afterDialog=()=>{},restoreCount=0;
 const filePath=path.join(directory,'log.md');
 const manager=new PageHost({registry,service:{items:[item],displayName:()=> 'AI Work Log'},locale:'en',electron:{nativeTheme:{shouldUseDarkColors:false},clipboard:{writeText:text=>{clipboard=text;}},dialog:{showMessageBox:async()=>{afterDialog();return {response:answer};},showSaveDialog:async()=>{afterDialog();return {canceled:saveCanceled,filePath};}}}});
 manager.suspend=()=>()=>{restoreCount++;};
 const wc={id:19,mainFrame:{url:'amble-extension://page/index.html'}},p={id:'page',owner,extensionId:item.id,revision:'digest',generation:1,origin:'amble-extension://page',view:{webContents:wc},pending:new Map(),lastRequest:0};
 manager.pages.set(wc.id,p);manager.owners.set(owner.id,p);let id=0;
 const call=(method,params)=>manager.rpc({sender:wc,senderFrame:wc.mainFrame},{id:String(++id),protocolVersion:'1',method,params});
 answer=0;assert.deepEqual((await call('writeClipboard',{text:'private'})).value,{copied:false});assert.equal(clipboard,'');
 answer=1;assert.deepEqual((await call('writeClipboard',{text:'approved'})).value,{copied:true});assert.equal(clipboard,'approved');
 assert.equal((await call('saveTextFile',{suggestedName:'../escape.md',text:'no'})).error.code,'INVALID_ARGUMENT');
 assert.equal((await call('saveTextFile',{suggestedName:'run.sh',text:'no'})).error.code,'INVALID_ARGUMENT');
 saveCanceled=true;assert.deepEqual((await call('saveTextFile',{suggestedName:'log.md',text:'no'})).value,{saved:false});await assert.rejects(fs.stat(filePath));
 saveCanceled=false;assert.deepEqual((await call('saveTextFile',{suggestedName:'log.md',text:'# saved'})).value,{saved:true});assert.equal(await fs.readFile(filePath,'utf8'),'# saved');
 afterDialog=()=>{p.generation++;item.generation++;};assert.equal((await call('writeClipboard',{text:'late'})).error.code,'CANCELLED');assert.equal(clipboard,'approved');
 assert.equal((await call('writeClipboard',{text:'x'.repeat(1024*1024+1)})).error.code,'INVALID_ARGUMENT');assert.equal(restoreCount,5);assert.equal(p.exporting,false);
});
test('extension view follows owner color scheme across partial project context updates',async()=>{
 const owner={id:'a',window:windowFixture()};
 const host=new PageHost({registry:{authorize:()=>owner},service:{items:[]},locale:'en',
   workspace:{read:async()=>({projects:[]})},electron:{nativeTheme:{shouldUseDarkColors:true}}});
 await host.updateContext({},{theme:'light',locale:'en'});
 await host.updateContext({},{projectId:null,locale:'en'});
 assert.equal(host.context({owner}).theme,'light');
 assert.equal(host.context({owner:{id:'b'}}).theme,'dark');
 await host.updateContext({},{theme:'dark'});
 assert.equal(host.context({owner}).theme,'dark');
});

test('transient credential prompts are generation isolated, single-use and never persisted',async()=>{
 const {ExtensionService}=require('../core/extensions/service.cjs');
 const calls=[];
 const service=new ExtensionService({call:async(method,args)=>{
   calls.push({method,args});
   if(method==='extensionData')return {value:null,revision:null};
 }});
 const ctx={id:'sample.auth',generation:1};
 await service.stageSecret(ctx,'once','temporary-input');
 const read=c=>service.storage(c,'once',{kind:'secret'});
 assert.equal((await read({...ctx,generation:2})).value,null);
 assert.equal((await read({...ctx,id:'another.provider'})).value,null);
 assert.equal((await read(ctx)).value,'temporary-input');
 assert.equal((await read(ctx)).value,null);
 assert.equal(service.transient.size,0);
 assert.ok(!JSON.stringify(calls).includes('temporary-input'));
});
