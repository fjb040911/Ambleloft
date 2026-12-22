const {metrics,startMetrics}=require('./performance-metrics.cjs');
const {createRunPublication}=require('./run-publication.cjs');
const {sameTarget}=require('../core/ssh/environment.cjs');
const {summary,pageRun}=require('./history-pages.cjs');
const { app, BrowserWindow, ipcMain, Menu, dialog, session, safeStorage, shell, clipboard, protocol, nativeTheme, Notification, powerMonitor } = require('electron');
const {accessArtifact,downloadArtifact,artifactAvailability} = require('./artifacts.cjs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Database } = require('./database.cjs');
const { probeProvider } = require('./provider.cjs');
const { inspectEngine } = require('./engine.cjs');
const { configureSecureStorage, createSecureStorage } = require('./secure-storage.cjs');

protocol.registerSchemesAsPrivileged([{scheme:'amble-app',privileges:{standard:true,secure:true}}, {scheme:'amble-extension',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true}}, {scheme:'atelier-preview',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true}}]);
configureSecureStorage(app);
const updateTest = require('../package.json').ambleloftUpdateTest === true;
app.setName(updateTest ? 'Ambleloft Update Test' : 'Ambleloft');
// Keep the legacy profile path so renaming the product preserves sessions and encrypted credentials.
// Keep Electron's explicit test/profile switch usable.
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', path.join(app.getPath('appData'), require('../package.json').ambleloftSite?.version===2 ? 'Ambleloft Trial '+require('../package.json').ambleloftSite.site : require('../package.json').ambleloftSite ? 'Ambleloft Managed Local' : updateTest ? 'Ambleloft Update Test' : require('../package.json').ambleloftLocalCandidate === true ? 'Ambleloft Local Candidate' : 'Atelier'));
const primaryInstance = app.requestSingleInstanceLock();
if (!primaryInstance) app.quit();
let pageHost;let taskApps;let profileId;let terminals;let ssh;
let store;
let database;
let runtime;
let runPublication;
let extensionServiceForShutdown;
let messageServiceForShutdown;
let upgradeWindow;
let authenticationForShutdown;
let quitting = false;
let updateService;
let updateGate=false;
let configBusy = false;
let catalogService;
let workforceService;
let spaceService;
let pendingStoreURL = process.argv.find(value => value.startsWith('ambleloft://')) || null;
let pendingStoreOpen = null;
let pendingStoreOpenError = null;
function receiveStoreURL(value) {
  if (updateTest) return;
  if (!catalogService) { pendingStoreURL = value; return; }
  const target = require('../core/catalog-store/catalog.cjs').inspectStoreLink(value, catalogService.sources);
  if (!target) return;
  if (target.code) { pendingStoreOpenError = target; pendingStoreOpen = null; }
  else { pendingStoreOpen = target; pendingStoreOpenError = null; }
  const window = windows.focused();
  if (window) { if (window.isMinimized()) window.restore(); window.show(); window.focus(); window.webContents.send(target.code ? 'catalog-store:open-error' : 'catalog-store:open', target); }
}
app.on('open-url', (event, value) => { event.preventDefault(); receiveStoreURL(value); });
const devURL = !app.isPackaged && process.env.ATELIER_DEV === '1' ? 'http://127.0.0.1:5173' : null;
const entry = path.join(__dirname, '../dist/index.html');
const trustedURL = devURL || pathToFileURL(entry).href;

const {WindowRegistry}=require('./window-registry.cjs');
const windows=new WindowRegistry(trustedURL);
function authorize(event){const owner=windows.authorize(event);if(updateGate)throw Error('正在准备更新，请稍后重试');return owner;}
async function hostDialog(method,owner,options){const resume=pageHost?.suspend(owner);try{return await dialog[method](owner,options);}finally{resume?.();}}

function createWindow() {
  const window = new BrowserWindow({
    width: 1240, height: 840, minWidth: 800, minHeight: 560,
    title: updateTest ? `Ambleloft Update Test ${app.getVersion()}` : 'Ambleloft', backgroundColor: '#fafafa',
    icon: path.join(__dirname, '../dist/brand/icon-512.png'),
    ...(process.platform === 'win32' ? {titleBarStyle: 'hidden', titleBarOverlay: {color: '#ebebeb', symbolColor: '#292929', height: 38}, autoHideMenuBar: true} : process.platform === 'darwin' ? {titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 20, y: 23 }} : {}),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  if (process.platform === 'win32') window.setMenuBarVisibility(false);
  const record=windows.add(window,profileId);
  window.webContents.on('before-input-event',(_event,input)=>{
    // Preserve shell control keys (interrupt, suspend, readline) on Windows/Linux.
    window.webContents.setIgnoreMenuShortcuts(!!record.terminalFocused&&input.control&&!input.meta&&['a','c','x','z','y'].includes(input.key.toLowerCase()));
  });
  window.webContents.on('did-start-navigation',(_event,_url,inPlace,isMainFrame)=>{if(isMainFrame&&!inPlace){terminals?.detachOwner(record);record.subscriptionSerial=(record.subscriptionSerial||0)+1;runPublication?.subscribe(record,[]);pageHost?.resetOwner(record);taskApps?.closeOwner(record);}});
  window.webContents.on('render-process-gone',()=>terminals?.detachOwner(record));
  window.once('closed',()=>{terminals?.closeOwner(record);pageHost?.resetOwner(record);taskApps?.closeOwner(record);});
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-frame-navigate', event => {
    if (!event.isMainFrame) {
      // App documents cannot navigate into another privileged document or remote site.
      if (event.frame?.url?.startsWith('amble-app:') || (!event.url.startsWith('atelier-preview://') && !event.url.startsWith('amble-app://'))) event.preventDefault();
    }
  });
  window.webContents.on('will-navigate', (event, url) => {
    if (url !== trustedURL && url !== `${trustedURL}/`) event.preventDefault();
  });
  if (devURL) window.loadURL(devURL); else window.loadFile(entry);
  return window;
}

app.on('second-instance', (_event, argv) => { const link = argv.find(value => value.startsWith('ambleloft://')); if (link) receiveStoreURL(link); const window=windows.focused();if (window) { if (window.isMinimized()) window.restore(); window.show(); window.focus(); } });
app.whenReady().then(async () => {
  const stopMetrics=startMetrics();app.once('will-quit',stopMetrics);
  app.on('web-contents-created',(_event,contents)=>{
    contents.on('render-process-gone',(_event,details)=>metrics.exited(details.reason,details.exitCode));
    for(const state of ['unresponsive','responsive'])contents.on(state,()=>metrics.responsiveness(state,contents.id));
  });
  if (process.platform === 'darwin' && !app.isPackaged) app.dock?.setIcon(path.join(__dirname, '../public/brand/icon-512.png'));
  if (!primaryInstance) return;
  const dataRoot=app.getPath('userData');
  const storage=require('./storage-management.cjs');
  let storageWork=Promise.resolve();
  function serializeStorage(work){
    const result=storageWork.then(work);
    storageWork=result.catch(()=>{});
    return result;
  }
  ipcMain.handle('storage:snapshot',event=>{authorize(event);return serializeStorage(()=>storage.snapshot(dataRoot));});
  ipcMain.handle('storage:clean',async(event,{kind,backups}={})=>{
    const {window}=authorize(event);
    return serializeStorage(async()=>{
      if(updateGate)throw Error('正在准备更新，请稍后重试');
      if(kind==='cache')return storage.clearCache(dataRoot,window.webContents.session);
      if(kind==='backups'&&Array.isArray(backups)&&backups.every(b=>typeof b?.id==='string'&&typeof b.fingerprint==='string'))return storage.prune(dataRoot,backups);
      throw Error('无效的清理请求');
    });
  });
  ipcMain.handle('storage:open',event=>{authorize(event);return shell.openPath(dataRoot);});
  let updateTransaction=null;
  const updateTransactionPath=path.join(app.getPath('userData'),'updates','transaction.json');
  try{updateTransaction=JSON.parse(await require('node:fs/promises').readFile(updateTransactionPath,'utf8'));}catch{}
  if(app.isPackaged&&updateTransaction?.status==='installing'&&updateTransaction.target===app.getVersion()){
    try{await inspectEngine();}catch(error){dialog.showErrorBox('更新后引擎检查失败','请重新安装当前版本；用户数据和更新备份已保留。'+error.message);app.quit();return;}
  }
  try {
    const upgrade=await require('./storage-upgrade-dialog.cjs').openStorageUpgrade(dataRoot,{BrowserWindow});
    upgradeWindow=upgrade?.window;
    database=new Database(dataRoot,{onMigration:upgrade?.progress});
    await database.call('ready');
  } catch (error) {
    dialog.showErrorBox('无法打开数据库',error.message);
    await database?.close().catch(()=>{});upgradeWindow?.destroy();app.quit();return;
  }
  runPublication=createRunPublication({
    epoch:require('node:crypto').randomUUID(),findRun:id=>runtime.runs.find(run=>run.id===id),
    windows:()=>windows.forProfile(profileId),project:run=>pageRun(run)
  });
  const fileApplications=require('./file-applications.cjs').createFileApplications({getIcon:async file=>(await app.getFileIcon(file,{size:'small'})).toDataURL()});
  const services=require('../core/services.cjs').createCoreServices({
    directory:app.getPath('userData'),database,encryption:createSecureStorage(app,safeStorage),
    fileApplications,
    publish:run=>runPublication.publish(run),publishChanges:(run,items)=>runPublication.publish(run,items)
  });
  store=services.workspace;runtime=services.tasks;ssh=services.ssh;
  const runSnapshot=runPublication.snapshot;
  const pendingPages=new WeakMap();
  async function readPage(id,before,limit){
    const run=runtime.runs.find(r=>r.id===id),repo=require('./task-history.cjs'),state=repo.cold.get(run);
    if(!state)return pageRun(run,before,limit);
    const generation=state.generation??=require('node:crypto').randomUUID();
    const result=await database.call('readHistoryPage',{id,before,limit,generation});
    if(repo.cold.get(run)!==state||generation!==state.generation||!runtime.runs.includes(run))throw Error('历史记录已更新，请重新打开会话');
    return result||pageRun(run,before,limit);
  }
  async function prepareSnapshot(id,valid=()=>true){
    const run=runtime.runs.find(r=>r.id===id);
    if(!run||!require('./task-history.cjs').cold.has(run))return runSnapshot(id);
    const cached=runPublication.cached(id);
    if(cached)return cached;
    let work=pendingPages.get(run);
    if(!work){work=readPage(id);pendingPages.set(run,work);}
    try{
      const view=await work;
      if(valid())return runPublication.cached(id)||runPublication.prime(run,view);
    }finally{if(pendingPages.get(run)===work)pendingPages.delete(run);}
  }
  windows.configureRunDelivery(runSnapshot);
  ipcMain.on('agent:subscribe',(event,ids)=>{
    let owner;
    try{owner=windows.authorize(event);}catch{return;}
    if(owner.profileId!==profileId||!Array.isArray(ids)||ids.length>256||!ids.every(id=>typeof id==='string'&&id.length<=200))return;
    const serial=owner.subscriptionSerial=(owner.subscriptionSerial||0)+1;
    runPublication.subscribe(owner,[...owner.runDetails].filter(id=>ids.includes(id)));
    const current=()=>serial===owner.subscriptionSerial&&!owner.window.isDestroyed();
    void (async()=>{
      for(const id of ids){
        if(!current())return;
        if(owner.runDetails.has(id))continue;
        try{
          await prepareSnapshot(id,current);
          if(current())runPublication.subscribe(owner,[...owner.runDetails,id]);
        }catch(error){
          if(current()&&runtime.runs.some(run=>run.id===id))
            runPublication.subscribe(owner,[...owner.runDetails,id]);
        }
      }
    })().catch(error=>console.warn('无法订阅历史页面',error.code||error.name));
  });
  for(const action of ['ack','ready'])ipcMain.on('agent:'+action,(event,value)=>{try{const owner=windows.authorize(event);if(action==='ack')owner.delivery?.ack(value);else owner.delivery?.reset();}catch{/* Untrusted/stale frames cannot grant delivery credit. */}});
  ssh.publish=()=>windows.broadcast(profileId,'ssh:event');
  ssh.confirmHost=async info=>{const owner=windows.focused();if(!owner)return false;const result=await hostDialog('showMessageBox',owner,{type:'question',title:'信任 SSH 服务器',message:`首次连接 ${info.username}@${info.host}:${info.port}`,detail:'请核对服务器指纹：\n'+info.fingerprint,buttons:['取消','信任并连接'],defaultId:0,cancelId:0});return result.response===1;};
  ipcMain.handle('ssh:list',event=>{authorize(event);return ssh.list();});
  ipcMain.handle('ssh:save',(event,input)=>{authorize(event);return ssh.save(input);});
  ipcMain.handle('ssh:connect',async(event,input)=>{authorize(event);await ssh.connect(input.id);return ssh.list();});
  ipcMain.handle('ssh:disconnect',(event,input)=>{authorize(event);ssh.disconnect(input.id);return ssh.list();});
  ipcMain.handle('ssh:browse',(event,input)=>{authorize(event);return ssh.browse(input.id,input.path,input.environment);});
  ipcMain.handle('ssh:validate',async(event,input)=>{authorize(event);if(input.environment?.kind==='docker')await ssh.docker.enter(input.id,input.environment);return {path:await ssh.directory(input.id,input.path,input.environment)};});
  for(const [action,method] of [['dockerList','list'],['dockerEnter','enter'],['dockerStart','start']])ipcMain.handle('ssh:'+action,(event,input)=>{authorize(event);return ssh.docker[method](input.id,method==='list'?input.endpoint:input.environment);});
  ipcMain.handle('ssh:key',async event=>{const owner=authorize(event);const result=await hostDialog('showOpenDialog',owner.window,{title:'选择 SSH 私钥',properties:['openFile']});return result.canceled?null:result.filePaths[0];});
  const skills=services.skills;
  if (!updateTest) {
    if (app.isPackaged) app.setAsDefaultProtocolClient('ambleloft');
    else if (process.defaultApp && process.argv[1]) app.setAsDefaultProtocolClient('ambleloft', process.execPath, [path.resolve(process.argv[1])]);
  }
  try{await skills.initializeBuiltins();}catch{console.warn('Built-in skill guidance is unavailable; ordinary chat remains available.');}
  let extensionError='';
  try{await services.extensions.initialize();}catch(error){extensionError=error.message;}
  profileId=await database.call('readSetting',{key:'extensions.profile'});
  services.messages.locale=app.getLocale();
  services.extensions.options.locale=(await store.read()).language==='system'?app.getLocale():(await store.read()).language||app.getLocale();
  services.messages.publish=()=>windows.broadcast(profileId,'messages:event');
  services.messages.notify=message=>{
    if(!Notification.isSupported())return;
    const notification=new Notification(message.taskTarget
      ?{title:'Ambleloft',body:message.severity==='error'?'任务执行失败，点击查看详情。':message.businessState==='pending'?'有任务需要确认。':'任务有新结果，点击查看。'}
      :{title:message.title,body:message.body});
    notification.on('click',()=>{const target=windows.focused();if(!target)return;if(target.isMinimized())target.restore();target.show();target.focus();target.webContents.send('menu:command',message.taskTarget?'task-notice:'+message.id:'messages');});
    notification.on('failed',()=>{});
    notification.show();
  };
  services.messages.start();messageServiceForShutdown=services.messages;
  const authentication=new (require('../core/auth/extension-auth.cjs').ExtensionAuthentication)({database,extensions:services.extensions,encryption:services.extensions.options.encryption,openBrowser:url=>shell.openExternal(url),publish:()=>{windows.broadcast(profileId,'auth:event');services.extensions.hosts?.authenticationChanged();},chooseConnection:async(owner,{extensionName,resource,connections,defaultId})=>{
    if(!connections.length){await hostDialog('showMessageBox',owner.window,{type:'info',message:'请先添加企业连接',detail:'打开设置 > 账号，填写企业管理员提供的身份服务地址和应用标识。'});return null;}
    const sorted=[...connections].sort((a,b)=>Number(b.id===defaultId)-Number(a.id===defaultId));
    const answer=await hostDialog('showMessageBox',owner.window,{type:'question',message:extensionName+' 希望连接你的业务账号',detail:'服务：'+resource.title+'\n地址：'+resource.baseUrl+'\n申请权限：'+(resource.scopes.join('、')||'基本身份信息')+'\n请选择企业连接。登录凭据由 Amblelost 保管。',buttons:['取消',...sorted.map(c=>c.name+' · '+c.issuer)],defaultId:0,cancelId:0});return sorted[answer.response-1]?.id||null;
  }});services.extensions.authentication=authentication;authenticationForShutdown=authentication;
  ipcMain.handle('auth:sessions',(event)=>{authorize(event);return authentication.list();});
  ipcMain.handle('auth:disconnect',(event,input)=>{authorize(event);return authentication.remove(input.id);});
  ipcMain.handle('auth:connections',async(event,input)=>{authorize(event);const result=await database.call('authConnections',input);if(input?.action&&input.action!=='list'){await authentication.connectionsChanged();windows.broadcast(profileId,'auth:event');}return result;});
  for(const method of ['list','sources','markRead','dismiss','bulk','setPreferences'])ipcMain.handle('messages:'+method,(event,input)=>{authorize(event);return services.messages[method](input);});
  const extensionService=()=>{if(extensionError)throw new Error('扩展数据无法读取：'+extensionError);return services.extensions;};
  const {HostManager}=require('../core/extensions/hosts.cjs');
  const {createProcessAdapter}=require('./extensions/process-adapter.cjs');
  services.skills.locale=services.extensions.options.locale;
  const extensionHosts=new HostManager({service:services.extensions,adapter:createProcessAdapter(require('electron').utilityProcess,services.extensions.options.locale),publish:()=>windows.broadcast(profileId,'extensions:event')});
  powerMonitor.on('suspend',()=>extensionHosts.suspend());
  powerMonitor.on('resume',()=>extensionHosts.resume());
  services.extensions.attachHosts(extensionHosts);await services.automation.initialize();extensionServiceForShutdown=services.extensions;
  const {PageHost}=require('./extensions/page-host.cjs');
  pageHost=new PageHost({electron:require('electron'),registry:windows,service:services.extensions,workspace:store,locale:app.getLocale(),external:async(owner,url)=>{try{const target=new URL(url);if(!['https:','http:'].includes(target.protocol)||target.username||target.password)return;const answer=await hostDialog('showMessageBox',owner,{type:'question',message:'在系统浏览器打开链接？',detail:target.href,buttons:['取消','打开'],defaultId:0,cancelId:0});if(answer.response===1)await shell.openExternal(target.href);}catch{}}});
  ipcMain.handle('enterprise:snapshot',event=>{authorize(event);return services.extensions.enterprise?.snapshot()??null;});
  const siteDirectory=app.commandLine.getSwitchValue('enterprise-site')
  if(!app.isPackaged&&app.commandLine.hasSwitch('user-data-dir')&&(siteDirectory||app.commandLine.hasSwitch('enterprise-demo'))){
    const remote=siteDirectory?require('../core/auth/enterprise/site.cjs').openSite({directory:siteDirectory,database,
      encryption:services.extensions.options.encryption,openBrowser:url=>shell.openExternal(url)}):null
    const enterprise=await require('./enterprise-demo.cjs').install({service:services.extensions,database,windows,profileId,pageHost,ipcMain,authorize,remote,examples:!app.commandLine.hasSwitch('enterprise-no-examples')});
    app.once('will-quit',()=>enterprise.close());
  } else {
    const account=require('./host-account.cjs').installHostAccount({
      service:services.extensions, windows, profileId, pageHost, ipcMain, authorize, openBrowser:url=>shell.openExternal(url),
    });
    app.once('will-quit',()=>account.close());
  }
  const {OperationRouter}=require('../core/extensions/operations.cjs');
  const easyeda=new (require('./extensions/easyeda-bridge.cjs').EasyedaBridge)(dataRoot,(url,options)=>require('electron').net.fetch(url,options));
  app.once('will-quit',()=>easyeda.stop());
  async function managedEasyeda(generation){
    const rows=await catalogService.mappings();
    const item=extensionService().items.find(row=>row.id==='amble.easyeda');
    return !!(item?.enabled&&item.trusted&&!item.pending&&item.generation===generation&&rows.some(row=>!row.pending&&
      row.sourceId==='curated'&&row.listingId===item.id&&row.entityId===item.id&&row.installedRevision===item.active));
  }
  ipcMain.handle('extensions:easyeda',async(event,input)=>{
    authorize(event);
    if(!await managedEasyeda(input?.generation))throw Error('CONNECTOR_UNAVAILABLE');
    if(input.action==='status')return easyeda.status();
    if(input.action==='verify')return easyeda.verify(input);
    if(input.action!=='connect')throw Error('INVALID_ARGUMENT');
    await easyeda.ensure();
    if(!await managedEasyeda(input.generation))throw Error('CONNECTOR_UNAVAILABLE');
    return easyeda.status();
  });
  const operationRouter=new OperationRouter({service:services.extensions,workspace:store,
   prepareOperation:({operation,item})=>operation.id==='amble.easyeda.windows'
     ? managedEasyeda(item.generation).then(managed=>managed&&easyeda.ensure()) : undefined,
   confirm:(binding,payload)=>{const owner=binding.context.owner;if(!owner||owner.window.isDestroyed())throw Object.assign(Error('INTERACTION_REQUIRED'),{code:'INTERACTION_REQUIRED'});return pageHost.interactions.request(owner,payload,binding.abort.signal);},
   publishWorkspace:state=>windows.broadcast(profileId,'workspace:event',state),
   openConversation:async(context,ref)=>{const owner=context.owner;if(!owner||owner.window.isDestroyed())throw Object.assign(Error('INTERACTION_REQUIRED'),{code:'INTERACTION_REQUIRED'});owner.window.webContents.send('extension:open-conversation',ref);owner.window.focus();}
  });
  runtime.taskAppHistory=run=>require('./active-history.cjs').records(run,'taskApps',{reverse:true});
  const taskEvents=new (require('../core/extensions/task-events.cjs').TaskEvents)({runtime,router:operationRouter,database});
  taskEvents.messages=services.messages;
  operationRouter.taskEvents=taskEvents;
  services.messages.router=operationRouter;
  ipcMain.handle('messages:execute',(event,input)=>services.messages.execute(input,authorize(event)));
  pageHost.router=operationRouter;runtime.extensionRouter=operationRouter;
  const forms=new (require('../core/forms/service.cjs').FormService)({database,skills:services.skills,extensions:services.extensions,runtime,router:operationRouter,publish:()=>windows.broadcast(profileId,'forms:event'),confirm:async(owner,title,text)=>(await hostDialog('showMessageBox',owner.window,{type:'question',message:'发送填写的表单？',detail:title+'\n\n'+text,buttons:['取消','发送到当前聊天'],defaultId:0,cancelId:0})).response===1});runtime.forms=forms;
  const chatInputs=new (require('../core/forms/chat-inputs.cjs').ChatInputs)({database,runtime,validate:item=>item.source==='inputRequest'?inputRequests.validateInput(item):forms.validateInput(item),publish:runId=>{windows.broadcast(profileId,'forms:event');windows.broadcast(profileId,'input:event',{runId});}});forms.chatInputs=chatInputs;runtime.chatInputs=chatInputs;
  const inputRequests=new (require('../core/inputs/service.cjs').InputRequests)({database,runtime,chatInputs,publish:runId=>windows.broadcast(profileId,'input:event',{runId}),validateSource:async request=>{if(!request.sourceKey)return request.originKey==='model';const entry=(await forms.catalog()).entries.find(e=>e.key===request.sourceKey);return !!entry&&entry.revision===request.sourceRevision&&entry.digest===request.sourceDigest;}});runtime.inputRequests=inputRequests;runtime.inputToolsEnabled=true;
  ipcMain.handle('input:list',async(event,input)=>{authorize(event);const snapshot=await chatInputs.snapshot(input?.runId);return {...snapshot,requests:await inputRequests.list(input.runId)};});
  ipcMain.handle('input:append',(event,input)=>{const owner=authorize(event);checkRuntime();if(configBusy)throw new Error('正在更新或测试模型配置');return chatInputs.append(input,owner);});
  ipcMain.handle('input:action',async(event,input)=>{const owner=authorize(event);checkRuntime();if(configBusy)throw new Error('正在更新或测试模型配置');if(input?.action==='resume'){const {action,...value}=input;return chatInputs.resume(value);}try{if(input?.action==='reconcile')return await inputRequests.reconcile(input);return await inputRequests.action(input,owner);}catch(error){return {inputValidationError:{code:error.code||'STORAGE_UNAVAILABLE',message:error.message,...(error.fields?{fields:error.fields}:{})}};}});
  ipcMain.handle('forms:list',async(event,input)=>{authorize(event);return Promise.all((await forms.list(input.runId)).map(flow=>forms.project(flow)));});
  ipcMain.handle('forms:action',async(event,input)=>{const owner=authorize(event);if(input.action==='location'){const target=await forms.ui.location(input);await services.files.open(target,{shell,dialog:{showSaveDialog:(window,options)=>hostDialog('showSaveDialog',window,options),showOpenDialog:(window,options)=>hostDialog('showOpenDialog',window,options)},window:owner.window});return forms.project((await forms.ui.list(input.runId)).find(f=>f.id===input.id));}try{return await forms.projectResponse(await forms.action(input,owner));}catch(error){if(error.fields)return {uiValidationError:{message:error.message,fields:error.fields}};throw error;}});

  const {McpApps}=require('../core/extensions/mcp-apps.cjs');
  taskApps=new McpApps({service:services.extensions,router:operationRouter,runtime,openHome:(owner,binding)=>pageHost.prepareHome(owner,binding),locale:()=>services.extensions.options.locale,theme:()=>nativeTheme.shouldUseDarkColors?'dark':'light'});runtime.mcpApps=taskApps;
  protocol.handle('amble-app',request=>taskApps.document(request.url));
  ipcMain.handle('task-app:open',(event,input)=>taskApps.open(authorize(event),input));
  ipcMain.handle('task-app:close',(event,input)=>taskApps.release(authorize(event),input.sessionId));
  ipcMain.handle('task-app:rpc',(event,input)=>taskApps.rpc(authorize(event),input.sessionId,input.message));
  services.extensions.options.invalidatePages=id=>{operationRouter.invalidate(id);pageHost.invalidate(id);taskApps.invalidate(id);};
  services.extensions.options.pageChanged=async(id,action)=>{
    const enterprise=services.extensions.enterprise;
    if(enterprise?.pins[id]){enterprise.invalidate(id);enterprise.publish(id);}
    if(id==='amble.easyeda'&&(['commit','remove'].includes(action)||action==='enable'&&!services.extensions.items.find(item=>item.id===id)?.enabled))easyeda.stop();
    if(catalogService?.updates && ['commit','remove'].includes(action))await catalogService.updates.notify(id,null).catch(()=>{});operationRouter.invalidate(id);pageHost.changed(id,action);taskApps.invalidate(id);if(['commit','remove'].includes(action)||action==='enable'&&!services.extensions.items.find(item=>item.id===id)?.enabled)await inputRequests.invalidateOrigin('extension:'+id);};
  services.extensions.options.publish=()=>windows.broadcast(profileId,'extensions:event');
  terminals = new (require('./terminal.cjs').TerminalService)({onExit:(owner,session)=>{if(!owner.window.isDestroyed())owner.window.webContents.send('terminal:exit',session);},spawnRemote:(context,size)=>ssh.pty(context.connectionId,context.cwd,size,context.environment),resolveContext:async input=>{
    const project = input.projectId ? (await store.read()).projects.find(p=>p.id===input.projectId) : null;
    if(project?.type==='extension')throw Error('扩展项目不提供终端');
    if(input.projectId&&!project)throw Error('项目不存在');
    const run = input.runId ? runtime.runs.find(r=>r.id===input.runId) : null;
    if(input.runId&&(!run||(run.projectId||'')!==(input.projectId||'')))throw Error('任务与项目不匹配');
    if(project?.type==='ssh'){if(run?.remote&&!sameTarget(run.remote,project))throw Error('远端项目位置已改变，请新建任务');await ssh.connect(project.connectionId);const root=await ssh.directory(project.connectionId,project.path,project.environment);const location=project.environment?.kind==='docker'?await ssh.docker.file(project.connectionId,project.environment,{op:'resolve',root,path:input.directory||''}):await ssh.withSftp(project.connectionId,s=>ssh.resolve(s,root,input.directory||''));return {projectId:project.id,runId:run?.id,cwd:await ssh.directory(project.connectionId,location.full,project.environment),connectionId:project.connectionId,environment:project.environment};}
    const fs=require('node:fs/promises');
    const root=await fs.realpath(run?.cwd||project?.path||os.homedir());
    const cwd=await fs.realpath(input.directory ? path.resolve(root,input.directory) : root);
    const relative=path.relative(root,cwd);
    if(relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw Error('目录不属于当前工作区');
    if(!(await fs.stat(cwd)).isDirectory())throw Error('目录不存在');
    return {projectId:project?.id||'',runId:run?.id,cwd};
  }});
  ipcMain.handle('terminal:focus',(event,input)=>{const owner=authorize(event);owner.terminalFocused=input?.active===true;if(!owner.terminalFocused)owner.window.webContents.setIgnoreMenuShortcuts(false);});
  ipcMain.handle('terminal:profiles',async(event,input)=>{authorize(event);const project=(await store.read()).projects.find(p=>p.id===input?.projectId);return project?.type==='extension'?[]:project?.type==='ssh'?[{id:'remote-login',name:'远端登录 Shell'}]:terminals.profiles.map(({id,name})=>({id,name}));});
  for(const action of ['list','create','attach','detach','read','write','resize','clear','close'])ipcMain.handle('terminal:'+action,(event,input)=>terminals[action](authorize(event),input));
  ipcMain.handle('window:menu',event=>{const owner=authorize(event);if(process.platform==='win32')Menu.getApplicationMenu()?.popup({window:owner.window,x:12,y:38});});
  ipcMain.handle('window:chrome',(event,input)=>{const owner=authorize(event);if(process.platform!=='win32')return;if(!/^#[0-9a-f]{6}$/i.test(input?.color)||!/^#[0-9a-f]{6}$/i.test(input?.symbolColor))throw new Error('Invalid chrome colors');owner.window.setTitleBarOverlay({color:input.color,symbolColor:input.symbolColor,height:38});});
  ipcMain.handle('window:new',event=>{authorize(event);createWindow();return true;});
  ipcMain.handle('extensions:development',(event,input)=>pageHost.configureDevelopment(event,input,async(owner,origin)=>(await hostDialog('showMessageBox',owner,{type:'warning',message:'允许本地开发页面访问此扩展的页面桥？',detail:origin+'\n只在本次应用会话中启用，请确保该端口由你控制。',buttons:['取消','允许'],defaultId:0,cancelId:0})).response===1));
  ipcMain.handle('extension-page:workspace',(event,input)=>require('../core/extensions/workspace.cjs').workspaceRequest({
    service:services.extensions,router:operationRouter,workspace:store,workforce:workforceService,owner:authorize(event)
  },input));
  ipcMain.handle('extension-page:projectContext',(event,input)=>require('../core/extensions/project-context.cjs').projectContext({
    service:services.extensions,router:operationRouter,runtime,workspace:store,taskApps,pageHost,owner:authorize(event)
  },input));
  ipcMain.handle('extension-page:open',(event,input)=>pageHost.open(event,input));
  ipcMain.handle('extension-page:layout',(event,input)=>pageHost.setLayout(event,input));
  ipcMain.handle('extension-page:close',(event,input)=>{const owner=authorize(event);pageHost.closeOwner(owner.id,input?.slotId);});
  ipcMain.on('extension-page:overlay',(event,input)=>{try{const owner=authorize(event);if(typeof input?.key!=='string'||input.key.length>100)throw Error('INVALID_ARGUMENT');pageHost.overlay(owner.window,input.key,input.enabled===true);event.returnValue=true;}catch{event.returnValue=false;}});
  ipcMain.handle('extension-page:context',(event,input)=>pageHost.updateContext(event,input));
  ipcMain.handle('extension-page:rpc',(event,input)=>pageHost.rpc(event,input));
  ipcMain.on('extension-page:cancel',(event,input)=>{try{pageHost.cancel(event,input);}catch{}});
  ipcMain.handle('extension:interaction-response',(event,input)=>pageHost.interactions.respond(event,input));
  nativeTheme.on('updated',()=>{taskApps.contextChanged();for(const p of pageHost.owners.values())p.view?.webContents.send('extension-page:context',pageHost.context(p));});
  ipcMain.handle('extensions:activate',async(event,id)=>{authorize(event);return extensionService().startHost(id);});
  ipcMain.handle('extensions:automation',(event,input)=>{authorize(event);return services.automation.manage(input);});
  ipcMain.handle('extensions:connector',(event,input)=>require('./extensions/connector-settings.cjs').connectorAction(extensionService(),operationRouter,pageHost.interactions,authorize(event),input));
  ipcMain.handle('extensions:configuration',(event,input)=>{authorize(event);return extensionService().configuration(input);});
  ipcMain.handle('extensions:details',(event,id)=>{authorize(event);return require('../core/extensions/details.cjs').extensionDetails(extensionService(),id);});
  ipcMain.handle('extensions:list',event=>{const owner=authorize(event);return extensionService().snapshot(pageHost.contexts.get(owner.id)?.projectId);});
  const {packageConfirmation, approveStoreUpgrade, skillConfirmation} = require('./install-confirmation.cjs');
  const confirmPackage=async (window,revision)=>{
    const {language} = await store.read();
    const answer = await hostDialog('showMessageBox', window, packageConfirmation(revision, language, app.getLocale(), services.extensions.items.find(item=>item.id===revision.id)));
    return answer.response === 1;
  };
  const {CatalogStore, loadSources} = require('../core/catalog-store/service.cjs');
  let catalogSources = [], catalogSourceError;
  try { catalogSources = await loadSources(); } catch { catalogSourceError = 'STORE_INVALID_SOURCE_FILE'; }
  catalogService = new CatalogStore({directory: app.getPath('userData'), database, skills, extensions: services.extensions, sources: catalogSources, publish: () => windows.broadcast(profileId, 'catalog-store:event')});
  const address = await require('../core/catalog-store/address.cjs').storeAddress(catalogService);
  ipcMain.handle('catalog-store:getAddress', event => { authorize(event); return address.read(); });
  ipcMain.handle('catalog-store:setAddress', (event, value) => { authorize(event); return address.save(value); });
  await catalogService.initialize();
  const {ExtensionUpdates}=require('../core/catalog-store/extension-updates.cjs');
  const updates=new ExtensionUpdates(catalogService,require('../core/catalog-store/service.cjs').download,()=>services.messages.publish());
  catalogService.updates=updates;
  updates.locale=app.getLocale();
  updates.start();
  powerMonitor.on('resume',()=>void updates.check({automatic:true}).catch(()=>{}));
  ipcMain.handle('catalog-store:checkUpdates',(event,input)=>{authorize(event);return updates.check({entityId:input?.entityId});});
  ipcMain.handle('catalog-store:updateDetail',async(event,input)=>{authorize(event);const {item,outcome,currentVersion}=await updates.detail(input.entityId);return {item,outcome,currentVersion};});
  ipcMain.handle('catalog-store:updateStatus',async event=>{authorize(event);return updates.status();});
  ipcMain.handle('catalog-store:setAutoUpdates',async(event,enabled)=>{authorize(event);if(typeof enabled!=='boolean')throw Error('INVALID_ARGUMENT');await updates.setting('auto',enabled);return enabled;});
  const {WorkforceService}=require('../core/workforce/service.cjs');
  workforceService=new WorkforceService({directory:app.getPath('userData'),database,skills,catalog:catalogService,providers:services.providers,publish:()=>{windows.broadcast(profileId,'workforce:event');windows.broadcast(profileId,'skills:event');}});
  await workforceService.initialize();runtime.workforce=workforceService;
  const {SpaceService}=require('../core/workforce/spaces.cjs');
  spaceService=new SpaceService({directory:app.getPath('userData'),database,workspace:store,workforce:workforceService,runtime,publish:()=>windows.broadcast(profileId,'workforce:event')});
  runtime.spaces=spaceService;
  // Shared background mutations remain host-only; expert chat receives a narrow IPC surface.
  const {ContinuityService}=require('../core/continuity/service.cjs');
  runtime.continuity=new ContinuityService({database});
  await runtime.continuity.initialize();
  const {ExpertChatService}=require('../core/continuity/expert-chat.cjs');
  runtime.expertChat=new ExpertChatService({database,runtime,continuity:runtime.continuity,workforce:workforceService,providers:services.providers,publish:id=>windows.broadcast(profileId,'expert-chat:event',{conversationId:id})});
  await runtime.expertChat.initialize();
  const {InvestigationService}=require('../core/continuity/investigation.cjs');
  runtime.investigation=new InvestigationService({database,providers:services.providers,runtime,publish:async id=>{const job=await runtime.investigation.read({id});const run=await database.call('readRun',{id:job.runId});if(run){const index=runtime.runs.findIndex(r=>r.id===run.id);if(index<0)runtime.runs.unshift(run);else runtime.runs[index]=run;runtime.publish(run);}windows.broadcast(profileId,'expert-chat:event',{conversationId:job.originId});}});
  await runtime.investigation.initialize();
  ipcMain.handle('investigation:open',async(event,input)=>{const owner=authorize(event),job=await runtime.investigation.read({id:input.id});let runId=job.runId;if(input.origin){const state=await runtime.expertChat.call('read',{conversationId:job.originId});runId=state.anchor.recordId;}owner.window.webContents.send('extension:open-conversation',{kind:'run',recordId:runId});});
  for(const action of ['start','read','list','cancel','revokeWrite','resume','revokeResume'])ipcMain.handle('investigation:'+action,(event,input)=>{authorize(event);checkRuntime();if(['start','resume'].includes(action)&&configBusy)throw Error('正在更新模型配置');return runtime.investigation[action](input);});
  const {GrowthService}=require('../core/continuity/growth.cjs');
  runtime.growth=new GrowthService({continuity:runtime.continuity,providers:services.providers,runtime,publish:()=>windows.broadcast(profileId,'workforce:event')});
  await runtime.growth.initialize();
  for(const action of ['status','jobs','policy','dismiss'])ipcMain.handle('growth:'+action,(event,input)=>{authorize(event);checkRuntime();return runtime.growth[action](input);});
  const confirmHistoryDestination=owner=>async target=>(await hostDialog('showMessageBox',owner.window,{
    type:'question',message:'切换模型服务？',detail:'继续后，会话历史将发送给 '+target.name+'（'+target.baseUrl+'）。',
    buttons:['取消','切换并继续'],defaultId:0,cancelId:0,
  })).response===1;
  for(const action of ['directory','read','submit','retry','cancel','exclude','revokeTaskContext','source','export'])ipcMain.handle('expert-chat:'+action,(event,input)=>{const owner=authorize(event);if(action==='submit'||action==='retry'){checkRuntime();if(configBusy)throw Error('正在更新模型配置');}return runtime.expertChat[action](input,confirmHistoryDestination(owner)).then(async result=>{if(action==='submit'&&!input?.conversationId)windows.broadcast(profileId,'workspace:event',await store.read());return result;});});
  ipcMain.handle('spaces:exportDocument',async(event,input)=>{const owner=authorize(event),doc=await spaceService.document(input);const result=await hostDialog('showSaveDialog',owner.window,{title:'导出文档',defaultPath:doc.title.replace(/[\\/:*?"<>|]/g,'-')+'.md',filters:[{name:'Markdown',extensions:['md']}]});if(result.canceled||!result.filePath)return null;await require('node:fs/promises').writeFile(result.filePath,doc.body+'\n\n<!-- Space document '+doc.id+' v'+doc.revision+' sha256:'+doc.hash+'; exported copy, not synchronized. -->\n');return {path:result.filePath};});
  ipcMain.handle('spaces:snapshot',(event,input)=>{authorize(event);return spaceService.snapshot({...input,output:input?.output||'preview'});});
  for(const action of ['stopDiscussionHost','outputs','save','lifecycle','discussionLifecycle','submitDocumentReview','saveDocument','adoptDocument','withdrawDocument','restoreDocument','document','savePlan','savePlanTemplate','planTemplateDraft','suggestPlan','createTaskDraft','discardTaskDraft','saveTaskDraft','checkTaskDraft','answerTaskRelations','saveProjectContext','guideTask','cancelTaskGuide','createGuidedPlan','reviewPlan','knowledge'])ipcMain.handle('spaces:'+action,(event,input)=>{authorize(event);return spaceService[action](input);});
  ipcMain.handle('spaces:controlPlan',(event,input)=>{const owner=authorize(event);checkRuntime();return spaceService.controlPlan(input,{owner});});
  ipcMain.handle('spaces:changeDiscussionModel',(event,input)=>{authorize(event);checkRuntime();if(configBusy)throw Error('正在更新模型配置');return spaceService.changeDiscussionModel(input);});
  ipcMain.handle('spaces:changeDiscussionPermission',(event,input)=>{authorize(event);checkRuntime();return spaceService.changeDiscussionPermission(input);});
  ipcMain.handle('spaces:followupDiscussion',(event,input)=>{const owner=authorize(event);checkRuntime();if(configBusy)throw Error('正在更新或测试模型配置');return require('./composer-discussion.cjs').invoke(spaceService,'followupDiscussion',input,{owner});});
  ipcMain.handle('spaces:retryDiscussionHost',(event,input)=>{const owner=authorize(event);checkRuntime();if(configBusy)throw Error('正在更新或测试模型配置');return spaceService.retryDiscussionHost(input,{owner,confirmHistoryDestination:confirmHistoryDestination(owner)});});
  ipcMain.handle('spaces:coordinateDiscussion',(event,input)=>{const owner=authorize(event);checkRuntime();if(configBusy)throw Error('正在更新或测试模型配置');return require('./composer-discussion.cjs').invoke(spaceService,'coordinateDiscussion',input,{owner,confirmHistoryDestination:confirmHistoryDestination(owner)});});
  ipcMain.handle('spaces:start',(event,input)=>{const owner=authorize(event);checkRuntime();if(configBusy)throw Error('正在更新或测试模型配置');return require('./composer-discussion.cjs').invoke(spaceService,'start',input,{owner,confirmHistoryDestination:confirmHistoryDestination(owner)});});
  for(const action of ['snapshot','save','submit','controlPreparation','remove','activate','roles','createDraft','saveDraft','discardDraft','suggestRole','guideRole','cancelRoleSuggestion','suggestExpertSkills','cancelExpertSkillSuggestion','resolveExpertSkillSuggestion'])ipcMain.handle('workforce:'+action,(event,input)=>{authorize(event);return workforceService[action](input);});
  ipcMain.handle('workforce:importLocal',async event=>{const owner=authorize(event);const selection=await hostDialog('showOpenDialog',owner.window,{title:'选择包含 SKILL.md 的技能目录',properties:['openDirectory']});if(selection.canceled||!selection.filePaths[0])return null;return workforceService.previewImport(selection.filePaths[0]);});
  ipcMain.handle('workforce:importRepository',async(event,input)=>{authorize(event);return workforceService.previewRepository(input);});
  if (pendingStoreURL) { receiveStoreURL(pendingStoreURL); pendingStoreURL = null; }
  ipcMain.handle('catalog-store:catalog', async (event, input) => { authorize(event); const result = await catalogService.catalog(input); return catalogSourceError ? {...result, error: catalogSourceError} : result; });
  ipcMain.handle('catalog-store:pendingOpenError', event => { authorize(event); const target = pendingStoreOpenError; pendingStoreOpenError = null; return target; });
  ipcMain.handle('catalog-store:pendingOpen', event => { authorize(event); const target = pendingStoreOpen; pendingStoreOpen = null; return target; });
  ipcMain.handle('catalog-store:cancel', (event, input) => { authorize(event); return catalogService.cancel(input || {}); });
  ipcMain.handle('catalog-store:install', async (event, input) => {
    const owner = authorize(event);
    const result = await catalogService.install(input, {
      extension: async (revision,_listing,previous) => {
        if(!previous)return confirmPackage(owner.window,revision);
        const {language}=await store.read();
        return approveStoreUpgrade(revision,previous,language,app.getLocale(),options=>hostDialog('showMessageBox',owner.window,options));
      },
      skill: async item => {
        const {language} = await store.read();
        return (await hostDialog('showMessageBox', owner.window, skillConfirmation(item, language, app.getLocale()))).response === 1;
      }
    });
    windows.broadcast(profileId, 'skills:event'); windows.broadcast(profileId, 'extensions:event'); return result;
  });
  services.creation.publish=runId=>windows.broadcast(profileId,'creation:event',{runId});
  ipcMain.handle('creation:read',async(event,input)=>{authorize(event);return services.creation.read(input.runId);});
  ipcMain.handle('creation:trial',async(event,input)=>{authorize(event);return services.creation.confirmTrial(input.runId,input.expectedRevision);});
  ipcMain.handle('creation:install',async(event,input)=>{
    const owner=authorize(event);let replacedSkillId;
    const result=await services.creation.install(input.runId,input.expectedRevision,{
      confirmPackage:revision=>confirmPackage(owner.window,revision),
      confirmSkill:async(state,duplicate)=>{
        const response=await hostDialog('showMessageBox',owner.window,{type:'question',message:duplicate?'已存在同名技能':'安装并启用技能？',detail:state.title+'\n'+state.summary+'\n安装的是已检查的文件快照。'+(duplicate?'\n替换会更新现有技能；另存会保留两个版本。':''),buttons:duplicate?['取消','替换并启用','另存并启用']:['取消','安装并启用'],defaultId:0,cancelId:0});
        if(response.response===0)return null;
        if(duplicate&&response.response===1)replacedSkillId=duplicate.id;
        return duplicate?(response.response===1?{replaceId:duplicate.id}:{asNew:true}):{};
      }
    });
    if(replacedSkillId&&result.stage==='installed')await inputRequests.invalidateOrigin('skill:'+replacedSkillId);
    windows.broadcast(profileId,'skills:event');windows.broadcast(profileId,'extensions:event');return result;
  });
  ipcMain.handle('extensions:install',async (event,input)=>{
    const window=authorize(event).window;const development=input?.development===true;
    const selection=await hostDialog('showOpenDialog',window,{title:development?'选择扩展开发目录':'安装或更新扩展',properties:[development?'openDirectory':'openFile'],...(!development?{filters:[{name:'Extension',extensions:['amble-extension','zip','json']}]}:{})});
    if(selection.canceled||!selection.filePaths[0])return extensionService().snapshot();const source=selection.filePaths[0];
    if(development||!source.toLowerCase().endsWith('.json'))return extensionService().installPackage(source,development?'directory':'archive',revision=>confirmPackage(window,revision));
    const fs=require('node:fs/promises');const file=await fs.open(source,'r');let manifest;
    try{const stat=await file.stat();if(!stat.isFile()||stat.size>256*1024)throw new Error('扩展清单不能超过 256 KB');manifest=JSON.parse(await file.readFile('utf8'));}finally{await file.close();}
    require('../core/extensions/registry.cjs').validate(manifest);
    const confirmation=await hostDialog('showMessageBox',window,{type:'question',title:'安装扩展',message:`安装 ${manifest.name}？`,detail:'此旧版声明式扩展只能添加文本页面和导航命令，不执行代码。',buttons:['取消','安装'],defaultId:0,cancelId:0});
    return confirmation.response===1?extensionService().install(manifest):extensionService().snapshot();
  });
  ipcMain.handle('extensions:enable',(event,input)=>{authorize(event);return extensionService().setEnabled(input?.id,input?.enabled);});
  ipcMain.handle('extensions:remove',async(event,id)=>{const window=authorize(event).window;
    const answer=await hostDialog('showMessageBox',window,{type:'question',title:'卸载扩展',message:'是否保留扩展私有数据？',detail:'项目和任务不会删除。重新安装需要重新信任和授权。',buttons:['取消','卸载并保留数据','卸载并删除数据'],defaultId:0,cancelId:0});
    return answer.response===0?extensionService().snapshot():extensionService().remove(id,answer.response===2);
  });
  ipcMain.handle('extensions:rollback',(event,input)=>{const window=authorize(event).window;return extensionService().rollback(input?.id,input?.digest,revision=>confirmPackage(window,revision));});
  ipcMain.handle('extensions:resetConfirmations',async(event,input)=>{authorize(event);const item=extensionService().items.find(i=>i.id===input?.id);if(!item||item.kind!=='package')throw Error('NOT_FOUND');return extensionService().setGrants(item.id,item.grants||[],item.generation);});
  ipcMain.handle('extensions:grants',async(event,input)=>{const window=authorize(event).window;
    const item=extensionService().items.find(i=>i.id===input?.id);if(!item||item.kind!=='package')throw Error('扩展不存在');
    if(input.revoke)return extensionService().setGrants(item.id,[]);
    const generation=item.generation;const permissions=require('../core/extensions/grant-selection.cjs').selectGrantPermissions(item.manifest.permissions||[],input.capabilities);let projectId;
    if(permissions.some(p=>p.scope==='project')){
      const projects=(await store.read()).projects;if(!projects.length)throw Error('请先创建项目');
      if(typeof input.projectId!=='string'||!projects.some(p=>p.id===input.projectId))throw Error('请选择有效项目');projectId=input.projectId;
    }
    const missing=permissions.filter(p=>!item.grants.some(g=>g.capability===p.capability && g.resource===(p.scope==='self'?'self':'project:'+projectId)));
    if(!missing.length)return extensionService().snapshot();
    const answer=await hostDialog('showMessageBox',window,{type:'question',title:'扩展资源授权',message:`允许 ${item.id} 使用以下宿主资源权限？`,detail:(projectId?'项目：'+(await store.read()).projects.find(p=>p.id===projectId)?.name+'\n':'')+missing.map(p=>p.capability+' · '+(p.scope==='self'?'扩展私有资源':'所选项目')).join('\n')||'未声明资源权限',buttons:['取消','授权'],defaultId:0,cancelId:0});
    if(answer.response!==1)return extensionService().snapshot();if(extensionService().items.find(i=>i.id===item.id)?.generation!==generation)throw Error('扩展已更新，请重新授权');
    return extensionService().setGrants(item.id,[...(item.grants||[]),...missing.map(p=>({capability:p.capability,resource:p.scope==='self'?'self':'project:'+projectId}))],generation);
  });
  ipcMain.handle('extensions:command',(event,id)=>{const owner=authorize(event);return extensionService().execute(id,pageHost.contexts.get(owner.id)?.projectId);});

  ipcMain.handle('skills:createProjectSkill',async(event,input)=>{
    authorize(event);
    const result=await skills.createProjectSkill(input);
    windows.broadcast(profileId,'skills:event');windows.broadcast(profileId,'workforce:event');
    return result;
  });
  for (const action of ['list','listSystem','detail','readFile','update','remove']) ipcMain.handle('skills:'+action,async(event,input)=>{authorize(event);const result=await skills[action](input);if(['update','remove'].includes(action)){
    await inputRequests.invalidateOrigin('skill:'+(typeof input==='string'?input:input.id));
    windows.broadcast(profileId,'skills:event');windows.broadcast(profileId,'workforce:event');
  }return result;});
  runtime.installSkill=async(input,owner,signal)=>{
    const spec=require('./skill-repository.cjs').validate(input);
    if(!owner?.window||owner.window.isDestroyed())throw Error('请在当前窗口重新发起安装');
    const result=await hostDialog('showMessageBox',owner.window,{type:'question',message:'安装技能？',detail:spec.repository+'\n'+spec.directory+'\n版本：'+(spec.ref||'默认分支')+'\n'+(spec.replaceId?'将更新同名技能。':'安装后，AI 可以按需读取它的说明和资源。'),buttons:['取消','安装'],defaultId:0,cancelId:0});
    if(result.response!==1)throw Error('用户取消安装');
    const installed=await skills.installRepository(spec,{signal});if(spec.replaceId)await inputRequests.invalidateOrigin('skill:'+spec.replaceId);windows.broadcast(profileId,'skills:event');return installed;
  };
  const skillImports=new Map();
  ipcMain.handle('skills:import',async(event,options={})=>{
    const window=authorize(event).window;let source;
    if(options.token){source=skillImports.get(options.token);if(!source)throw new Error('导入已过期，请重新选择文件夹');}
    else {const result=await hostDialog('showOpenDialog',window,{title:'导入 Skill 文件夹',properties:['openDirectory']});if(result.canceled)return null;source=result.filePaths[0];}
    const result=await skills.importFolder(source,options);
    if(result.duplicate){const token=require('node:crypto').randomUUID();if(skillImports.size>=20)skillImports.delete(skillImports.keys().next().value);skillImports.set(token,source);return {...result,token};}
    if(options.replaceId)await inputRequests.invalidateOrigin('skill:'+options.replaceId);if(options.token)skillImports.delete(options.token);return result;
  });
  const provider=services.providers;
  const files=services.files;
  protocol.handle('atelier-preview', request=>files.resource(request));
  for (const action of ['context','list','search','read','office','apps']) ipcMain.handle('files:'+action,(event,input)=>{authorize(event);return files[action](input);});
  ipcMain.handle('files:open',(event,input)=>{const window=authorize(event).window;return files.open(input,{shell,dialog:{showSaveDialog:(owner,options)=>hostDialog('showSaveDialog',owner,options),showOpenDialog:(owner,options)=>hostDialog('showOpenDialog',owner,options)},window});});
  let runtimeError = '';
  try { await runtime.init(); await spaceService.initialize(); await inputRequests.refreshSources(); await chatInputs.initialize(); await taskEvents.init(); } catch (error) { runtimeError = error.message; }
  const checkRuntime = () => { if (runtimeError) throw new Error(runtimeError); };
  ipcMain.handle('clipboard:write-text', (event, value) => {
    authorize(event);
    if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > 2 * 1024 * 1024) throw new Error('复制内容无效或超过 2 MB');
    clipboard.writeText(value);
  });
  ipcMain.handle('link:open', async (event, value) => {
    authorize(event);
    if (typeof value !== 'string' || value.length > 8000) throw new Error('链接无效');
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('仅支持网页链接');
    await shell.openExternal(url.href);
  });
  ipcMain.handle('provider:list', event => { authorize(event); return provider.list(); });
  ipcMain.handle('provider:default', async (event, id) => { authorize(event); if(configBusy)throw new Error('请等待配置保存');configBusy=true;try{await provider.setDefault(id);windows.broadcast(profileId,'provider:changed');return await provider.list();}finally{configBusy=false;} });
  ipcMain.handle('provider:removal-impact', async(event,id)=>{
    authorize(event);checkRuntime();
    return require('./provider-removal.cjs').removalImpact(await provider.list(),id,runtime.runs);
  });
  ipcMain.handle('provider:remove', async (event,id,expectedReplacementId) => {
    authorize(event);checkRuntime();if(configBusy)throw Error('请等待配置保存');configBusy=true;
    try {
      const inUse=id=>runtime.growth?.active?.usingProviderId===id || [spaceService.plans?.automationJobs,runtime.contexts,spaceService.hostJobs,spaceService.discussionFollowupJobs,
        runtime.expertChat?.active,runtime.investigation?.active,runtime.investigation?.resuming,
        services.automation?.controllers].some(jobs=>jobs && [...jobs.values()].some(job=>!job.done &&
          [job.usingProviderId,job.config?.id,job.switchingProviderId,job.pendingModelConfig?.id].includes(id)));
      await provider.remove(id,{runs:runtime.runs,inUse,expectedReplacementId});
      windows.broadcast(profileId,'provider:changed');
      return await provider.list();
    } finally {configBusy=false;}
  });
  ipcMain.handle('provider:get', async (event, id) => {
    authorize(event); const config = await provider.public(id);
    let engine = null, engineError = '';
    try { engine = await inspectEngine(app.isPackaged ? '' : config.executable); } catch (error) { engineError = error.message; }
    return { ...config, detectedExecutable: engine?.executable || '', engineVersion: engine?.version, engineError, bundledEngine: app.isPackaged };
  });
  ipcMain.handle('provider:save', async (event, input) => {
    authorize(event);
    if (configBusy) throw new Error('请等待配置保存完成');
    configBusy = true;
    try { const saved=await provider.save(input);windows.broadcast(profileId,'provider:changed');return saved; } finally { configBusy = false; }
  });
  ipcMain.handle('provider:test', async (event, id) => {
    authorize(event); if (runtime.active || configBusy) throw new Error('请等待当前操作结束');
    configBusy = true;
    try { return await probeProvider(await provider.secret(id)); } finally { configBusy = false; }
  });
  ipcMain.handle('agent:edit', (event, input) => { authorize(event); checkRuntime(); return runtime.edit(input,{summaries:true}); });
  ipcMain.handle('agent:export-diagnostics', async (event, input) => {
    const owner=authorize(event);checkRuntime();
    const run=runtime.runs.find(r=>r.id===input?.id);if(!run)throw new Error('任务不存在');
    const report={...require('./run-diagnostics.cjs').diagnosticReport(require('./active-history.cjs').diagnostics(run),app.getVersion()),performance:{...metrics.snapshot(),runtimeTextCache:database.textCache?.stats(),activeTextSpool:database.textSpool?.stats(),runPublisher:runPublication.stats(),runDelivery:owner.delivery?.stats()}};
    if(run.collaboration?.mode==='discussion' && runtime.spaces){
      const state=await runtime.spaces.read();
      const round=state.requests.find(r=>r.id===run.collaboration.requestId);
      if(round?.host)report.discussionTiming=require('./run-diagnostics.cjs').discussionTiming(round,runtime.runs);
    }
    const result=await hostDialog('showSaveDialog',owner.window,{title:input?.language==='en'?'Export diagnostic data':'导出诊断数据',defaultPath:'ambleloft-diagnostics-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json',filters:[{name:'JSON',extensions:['json']}]});
    if(result.canceled||!result.filePath)return null;
    await require('node:fs/promises').writeFile(result.filePath,JSON.stringify(report,null,2)+'\n',{mode:0o600});
    return {saved:true};
  });
  ipcMain.handle('project:open', async (event, id) => { authorize(event); const project = (await store.read()).projects.find(item => item.id === id); if (!project) throw new Error('项目不存在');if(project.type==='extension')throw Error('扩展项目没有本地目录');if(project.type==='ssh')throw Error('请通过项目文件面板浏览远端目录'); const error = await shell.openPath(project.path); if (error) throw new Error(error); });
  ipcMain.handle('agent:tool-text',(event,input)=>{
    authorize(event);checkRuntime();
    const run=runtime.runs.find(r=>r.id===input?.id);
    if(run&&!['preparing','running','waiting','stopping'].includes(run.status)&&!runtime.dirtyRuns.has(run.id))return database.call('readToolText',input);
    const tool=run&&require('./active-history.cjs').lookup(run,'tools',input.toolId);
    return require('./tool-previews.cjs').toolText({tools:tool?[tool]:[]},{...input,toolId:tool?.id});
  });
  ipcMain.handle('agent:snapshot',async(event,input)=>{authorize(event);checkRuntime();const snapshot=await prepareSnapshot(input?.id);if(!snapshot)throw Error('会话不存在');return snapshot;});
  ipcMain.handle('agent:message-text',(event,input)=>{authorize(event);checkRuntime();const run=runtime.runs.find(r=>r.id===input?.id),message=run&&require('./active-history.cjs').lookup(run,'messages',input.messageId);if(!message)throw Error('消息不存在');return require('./runtime-text-cache.cjs').range(message,'text',input.offset,input.limit);});
  ipcMain.handle('agent:copy-messages',(event,input)=>{authorize(event);checkRuntime();const run=runtime.runs.find(r=>r.id===input?.id);if(!run||!Array.isArray(input.messageIds)||!input.messageIds.length||input.messageIds.length>1000)throw Error('消息不存在');const texts=input.messageIds.map(id=>{const message=require('./active-history.cjs').lookup(run,'messages',id);if(!message)throw Error('消息不存在');return message.text;});clipboard.writeText(texts.join('\n\n'));});
  ipcMain.handle('agent:request-state',(event,input)=>{authorize(event);checkRuntime();return require('./history-pages.cjs').requestState(runtime.runs.find(r=>r.id===input?.id));});
  ipcMain.handle('agent:history-traces',async(event,input)=>{
   authorize(event);checkRuntime();
   const run=runtime.runs.find(r=>r.id===input?.id),getState=()=>require('./task-history.cjs').cold.get(run)||require('./active-history.cjs').active.get(run),state=getState();
   if(!state?.generation||state.generation!==input.generation)throw Error('历史记录已更新，请重新打开会话');
   const result=await database.call('readHistoryTraces',input);
   if(getState()!==state||state.generation!==input.generation)throw Error('历史记录已更新，请重新打开会话');
   return result;
  });
  ipcMain.handle('agent:history', async(event,input)=>{
   authorize(event);checkRuntime();
   if(input?.before===undefined&&input?.limit===undefined){
    const snapshot=await prepareSnapshot(input?.id);
    if(!snapshot)throw Error('会话不存在');
    return snapshot.run;
   }
   return readPage(input.id,input.before,input.limit);
  });
  const searchSnapshots=new Map();
  const recentSearchUse=await database.call('readSetting',{key:'workspace.searchRecent'})||{};
  ipcMain.handle('workspace:search-touch',async(event,input)=>{
    authorize(event);
    if(!input||!['task','project','extension'].includes(input.kind)||typeof input.id!=='string'||input.id.length>200)throw Error('无效搜索记录');
    recentSearchUse[input.kind+':'+input.id]=new Date().toISOString();
    const entries=Object.entries(recentSearchUse).sort((a,b)=>b[1].localeCompare(a[1]));
    for(const [key] of entries.slice(2000))delete recentSearchUse[key];
    await database.call('writeSetting',{key:'workspace.searchRecent',value:recentSearchUse});
  });
  ipcMain.handle('workspace:search',async(event,input={})=>{
    authorize(event);checkRuntime();
    const {query='',kind='all',cursor}=input;
    if(typeof query!=='string'||query.length>500||!['all','task','project','extension','skill'].includes(kind))throw Error('搜索条件无效');
    const expertChats=await runtime.expertChat.searchable(),expertFingerprint=require('../core/continuity/sources.cjs').hash(expertChats);
    let snapshot=searchSnapshots.get(event.sender.id),offset=0;
    if(cursor){
      if(typeof cursor!=='string')throw Error('搜索分页已失效');
      const [token,index]=cursor.split(':');offset=Number(index);
      if(!snapshot||snapshot.expertFingerprint!==expertFingerprint||snapshot.token!==token||snapshot.query!==query||snapshot.kind!==kind||!Number.isInteger(offset)||offset<0)throw Error('搜索分页已失效，请重新搜索');
    }else{
      const {searchWorkspace}=require('./workspace-search.cjs');
      const cold=require('./task-history.cjs').cold;
      const active=require('./active-history.cjs').active,storedRun=run=>cold.has(run)||active.has(run);
      const indexed=runtime.runs.filter(run=>storedRun(run)&&!run.archivedAt),ids=indexed.map(run=>run.id);
      const overlays=Object.fromEntries(indexed.filter(run=>active.has(run)&&['all','task'].includes(kind)).map(run=>[run.id,{
        before:active.get(run).offsets.messages,meta:{title:run.title,status:run.status,updatedAt:run.updatedAt},
        messages:run.messages.filter(m=>!m.kind&&['user','assistant'].includes(m.role)).map(m=>({id:m.id,role:m.role,turnKey:m.turnKey,phase:m.phase,timing:m.timing,text:m.text}))
      }]));
      const stored=ids.length&&['all','task'].includes(kind)?await database.call('searchTaskHistory',{ids,query,recent:recentSearchUse,expertChats,overlays}):[];
      const items=searchWorkspace({expertChats,runs:runtime.runs.filter(run=>!ids.includes(run.id)&&!cold.has(run)),workspace:await store.read(),extensions:extensionService().snapshot(),skills:await skills.list(),recent:recentSearchUse},query,kind);
      const stillHistorical=new Set(runtime.runs.filter(run=>!run.archivedAt).map(run=>run.id));
      items.push(...stored.filter(item=>stillHistorical.has(item.id)));
      items.sort(require('./workspace-search.cjs').compareResults);
      snapshot={token:require('node:crypto').randomUUID(),query,kind,expertFingerprint,items};
      if(!searchSnapshots.has(event.sender.id))event.sender.once('destroyed',()=>searchSnapshots.delete(event.sender.id));
      searchSnapshots.set(event.sender.id,snapshot);
    }
    return {items:snapshot.items.slice(offset,offset+20),total:snapshot.items.length,next:offset+20<snapshot.items.length?snapshot.token+':'+(offset+20):null};
  });
  const historicalReasoning=require('./historical-reasoning.cjs');
  ipcMain.handle('storage:export-migration',async event=>{
    const owner=authorize(event);
    const selected=await dialog.showSaveDialog(owner.window,{title:'导出本地迁移报告',defaultPath:'Ambleloft-storage-migration.json',filters:[{name:'JSON',extensions:['json']}]});
    if(selected.canceled||!selected.filePath)return;
    const report=await database.call('migrationReport');
    await require('node:fs/promises').writeFile(selected.filePath,JSON.stringify(report,null,2)+'\n',{mode:0o600});
  });
  const reminderKey='storage.traceReminders';
  ipcMain.handle('storage:trace-retention',async(event,days)=>{
    authorize(event);checkRuntime();const key='storage.traceRetentionDays';
    if(days===undefined)return (await database.call('readSetting',{key}))??60;
    if(!Number.isSafeInteger(days)||days<1||days>36500)throw Error('保留期限应为 1 至 36500 天');
    await database.call('writeSetting',{key,value:days});return days;
  });
  ipcMain.handle('storage:trace-reminders',async(event,enabled)=>{
    authorize(event);checkRuntime();
    if(enabled===undefined)return (await database.call('readSetting',{key:reminderKey}))!==false;
    if(typeof enabled!=='boolean')throw Error('提醒设置无效');
    await database.call('writeSetting',{key:reminderKey,value:enabled});return enabled;
  });
  let checkingReminders=false;
  async function remindTraces(){
    if(checkingReminders||runtimeError||runtime.closing||database.closed)return;
    checkingReminders=true;
    try{
      if(await database.call('readSetting',{key:reminderKey})===false)return;
      const last=await database.call('readSetting',{key:'storage.traceLastCheck'})||0;
      const now=Date.now();if(now-last<7*86400000)return;
      const review=await database.call('previewTraceCleanup',{exclude:historicalReasoning.exclude(runtime)});
      if(review.count)await services.messages.postSystem({eventKey:'trace-maintenance-'+Math.floor(now/(7*86400000)),category:'notice',title:'可清理历史执行过程',
        body:`有 ${review.turns} 轮、${review.count} 条历史记录符合 ${review.retentionDays} 天保留规则。可在设置的存储页面预览并确认清理，或关闭提醒。`});
      await database.call('writeSetting',{key:'storage.traceLastCheck',value:now});
    }catch(error){console.warn('存储提醒检查失败',error.code||error.name);}
    finally{checkingReminders=false;}
  }
  const firstReminder=setTimeout(remindTraces,60000),reminderInterval=setInterval(remindTraces,86400000);
  firstReminder.unref();reminderInterval.unref();app.once('before-quit',()=>{clearTimeout(firstReminder);clearInterval(reminderInterval);});
  ipcMain.handle('storage:trace-preview',(event,input)=>{
    authorize(event);checkRuntime();
    return database.call('previewTraceCleanup',{ownerId:event.sender.id,projectId:input?.projectId,exclude:historicalReasoning.exclude(runtime)});
  });
  function runCleanupBatch(method,input){
    return serializeStorage(async()=>{
      if(runtime.editing||runtime.closing||runtime.historyMaintenance)throw Error('请等待当前操作结束');
      const work=Promise.all([runtime.writes,spaceService.queue]).then(async()=>{
        const result=await database.call(method,{...input,exclude:historicalReasoning.exclude(runtime)});
        for(const update of result.updates){
          const run=runtime.runs.find(r=>r.id===update.id);
          if(!run)continue;
          const state=require('./task-history.cjs').cold.get(run);
          if(state)state.generation=require('node:crypto').randomUUID();
          else for(const name of ['messages','tools']){
            const ids=new Set(update[name]);
            run[name]=run[name].map(item=>ids.has(require('./task-history.cjs').physicalKeys.get(item)??item.id)?require('./trace-maintenance.cjs').cleared(item,name):item);
          }
          runtime.publishRun(run);
        }
        const {updates,...receipt}=result;return receipt;
      });
      runtime.historyMaintenance=runtime.writes=spaceService.queue=work.catch(()=>{});
      try{return await work;}finally{delete runtime.historyMaintenance;}
    });
  }
  let cleanupTimer;
  function scheduleCleanup(job){
    if(job?.status!=='running'||cleanupTimer||runtime.closing)return;
    cleanupTimer=setTimeout(async()=>{
      cleanupTimer=undefined;
      if(runtime.closing)return;
      try{
        const next=await runCleanupBatch('stepTraceCleanup',{token:job.token,sequence:job.sequence});
        scheduleCleanup(next);
      }catch(error){
        console.warn('历史清理已暂停',error.code||error.name);
        await database.call('controlTraceCleanup',{token:job.token,action:'pause'}).catch(()=>{});
      }
    },50);
    cleanupTimer.unref();
  }
  app.once('before-quit',()=>clearTimeout(cleanupTimer));
  if(!runtimeError)database.call('traceCleanupStatus').then(scheduleCleanup).catch(error=>console.warn('清理状态读取失败',error.message));
  ipcMain.handle('storage:trace-clean',async(event,input)=>{
    authorize(event);checkRuntime();
    const job=await runCleanupBatch('executeTraceCleanup',{token:input.token,ownerId:event.sender.id,confirmed:input.confirmed});
    scheduleCleanup(job);return job;
  });
  ipcMain.handle('storage:trace-status',(event,token)=>{
    authorize(event);return database.call('traceCleanupStatus',{token});
  });
  ipcMain.handle('storage:trace-control',async(event,input)=>{
    authorize(event);checkRuntime();
    const job=await database.call('controlTraceCleanup',input);
    scheduleCleanup(job);return job;
  });
  ipcMain.handle('storage:reasoning-preview',event=>{
    authorize(event);checkRuntime();return database.call('previewHistoricalReasoning',{exclude:historicalReasoning.exclude(runtime)});
  });
  ipcMain.handle('storage:reasoning-clean',(event,tokens)=>{
    authorize(event);checkRuntime();return serializeStorage(()=>historicalReasoning.clean(runtime,spaceService,database,tokens));
  });
  ipcMain.handle('computer-use:windows',event=>{
    authorize(event);return require('../core/computer-use/native-driver.cjs').listWindows();
  });
  ipcMain.handle('computer-use:probe',event=>{
    const owner=authorize(event);return require('../core/computer-use/capabilities.cjs').probe(owner.window,app);
  });
  const appGrants=()=>new (require('../core/computer-use/app-grants.cjs').AppGrants)(runtime.directory);
  async function resolveGrantApp(name,selectedPath=false){
    const probe=require('../core/computer-use/capabilities.cjs').executablePath(app);
    const exec=require('node:util').promisify(require('node:child_process').execFile);
    return JSON.parse((await exec(probe,[selectedPath?'describe-app':'resolve-app',name],{timeout:10000,windowsHide:true})).stdout);
  }
  async function listAppGrants(){
    const grants=appGrants();
    const legacy=grants.list().filter(item=>item.scope&&!item.appPath);
    if(legacy.length){
      const catalog=await provider.list();
      for(const item of legacy){
        try{
          const resolved=await resolveGrantApp(item.name);
          resolved.hash=await require('../core/computer-use/app-task.cjs').signatureHash(resolved.path);
          grants.migrateSettings(resolved,catalog.providers);
        }catch{/* Keep an unresolved legacy grant available for revocation. */}
      }
    }
    return Promise.all(grants.list().map(async({key,name,scope,appPath,candidateImages,windowImages})=>{
      let icon;
      try{
        const file=appPath||(await resolveGrantApp(name)).path;
        icon=(await fileApplications.describe(file)).icon;
      }catch{/* The application may have moved or been removed. */}
      return {key,name,scope,icon,candidateImages,windowImages};
    }));
  }
  ipcMain.handle('computer-use:allow-app',async(event,candidateImages,windowImages)=>{
    const owner=authorize(event);checkRuntime();
    const win=process.platform==='win32';
    if(!require('../core/computer-use/capabilities.cjs').supportsChatDesktop())throw Error('当前平台暂不支持普通聊天操作应用');
    const choice=await hostDialog('showOpenDialog',owner.window,{title:'添加始终允许操作的应用',message:(windowImages===true?'允许按需向当前视觉模型发送整个目标窗口截图，可能包含敏感内容。':'')+'本地聊天可以操作此应用并向当前模型发送窗口文字。区分候选控件时，支持图片的模型也会收到局部截图。',defaultPath:win?process.env.ProgramFiles:'/Applications',properties:['openFile'],filters:[{name:'应用程序',extensions:[win?'exe':'app']}]});
    if(choice.canceled||!choice.filePaths.length)return listAppGrants();
    const selected=await require('node:fs/promises').realpath(choice.filePaths[0]);
    const name=path.basename(selected,win?'.exe':'.app');
    const resolved=await resolveGrantApp(win?selected:name,win);
    if(resolved.path!==selected)throw Error('所选应用与安装位置不匹配');
    resolved.hash=await require('../core/computer-use/app-task.cjs').signatureHash(selected);
    const grants=appGrants();
    grants.save(grants.settingsKey(resolved),name,'本地聊天',selected,!win || candidateImages===true,windowImages===true);
    return listAppGrants();
  });
  ipcMain.handle('computer-use:revoke-app',async(event,key)=>{authorize(event);checkRuntime();appGrants().revoke(key);return listAppGrants();});
  ipcMain.handle('computer-use:capabilities',async event=>{
    authorize(event);return {...require('../core/computer-use/capabilities.cjs').capabilities(require('electron')),appGrants:await listAppGrants()};
  });
  ipcMain.handle('computer-use:office',async(event,input)=>{
    const owner=authorize(event);checkRuntime();
    const run=runtime.runs.find(r=>r.id===input?.runId);
    const service=runtime.computerUse;
    const project=run?.projectId?(await store.read()).projects.find(p=>p.id===run.projectId):null;
    if(!run||run.archivedAt||run.remote||run.collaboration||run.employee||run.projectId&&(!project||project.type==='ssh')){
      if(run)await service.closeRun(run.id);
      return {available:false,session:null};
    }
    const existing=service.get(run.id,owner.id);
    if(existing&&existing.project!==run.projectId)await service.closeRun(run.id);
    if(input.action==='status')return service.snapshot(run.id,owner.id,run.projectId);
    if(input.action==='open'){
      if([...runtime.contexts.values()].some(c=>c.run?.id===run.id&&!c.done))throw Error('请先结束当前轮次');
      if(!owner.computerUseCleanupRegistered){owner.computerUseCleanupRegistered=true;owner.window.webContents.once('destroyed',()=>void service.closeOwner(owner.id));}
      return service.open(run.id,owner.id,run.projectId,input.target,input.images===true,owner.window);
    }
    return service.action(run.id,owner.id,input.sessionId,input.action,['allowRead','allowReadImage'].includes(input.action)?input.recipient:input.value);
  });
  ipcMain.handle('agent:list', event => { authorize(event); checkRuntime(); return runtime.runs.map(summary); });
  ipcMain.handle('agent:composer-status',(event,input)=>{authorize(event);checkRuntime();return input?.kind==='discussion'?require('./composer-discussion.cjs').status(spaceService,input):require('./composer-start.cjs').status(runtime,input);});
  ipcMain.handle('agent:start', (event, input) => { authorize(event); checkRuntime(); if (configBusy) throw new Error('正在更新或测试模型配置'); return runtime.start(input,{owner:authorize(event),userAuthored:true}).then(async run=>{if(input?.draftId){const state=await store.read();windows.broadcast(profileId,'workspace:event',state);}return pageRun(run);}); });
  ipcMain.handle('artifact:download', async(event,input)=>{
    const owner=authorize(event).window;checkRuntime();
    return downloadArtifact(runtime.runs.find(run=>run.id===input?.runId),input?.path,async name=>{
      const result=await hostDialog('showSaveDialog',owner,{defaultPath:name});
      return result.canceled ? null : result.filePath;
    });
  });
  ipcMain.handle('artifact:availability',(event,input)=>{
    authorize(event);checkRuntime();
    return artifactAvailability(runtime.runs.find(run=>run.id===input?.runId),input?.ids);
  });
  ipcMain.handle('artifact:access', async(event,input)=>{
    authorize(event);checkRuntime();
    const file=await accessArtifact(runtime.runs.find(run=>run.id===input?.runId),input?.id,input?.preview===true);
    if(input.preview)return file;
    shell.showItemInFolder(file.path);return null;
  });
  ipcMain.handle('agent:model',(event,input)=>{authorize(event);checkRuntime();if(configBusy)throw Error('正在更新模型配置');return runtime.switchModel(input);});
  ipcMain.handle('agent:permission', (event,input)=>{authorize(event);checkRuntime();return runtime.switchPermission(input);});
  ipcMain.handle('agent:retry-save',(event,id)=>{authorize(event);checkRuntime();return runtime.retrySave(id);});
  ipcMain.handle('agent:stop', (event, id) => { authorize(event); checkRuntime(); return runtime.stop(id); });
  ipcMain.handle('agent:answer', (event,input)=>{authorize(event);checkRuntime();return runtime.answer(input);});
  ipcMain.handle('agent:approve', (event, input) => { authorize(event); checkRuntime(); return runtime.approve(input); });
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  ipcMain.handle('app:info', event => { authorize(event); return require('./app-info.cjs').appInfo(app); });
  ipcMain.handle('device:get', (event) => {
    authorize(event);
    return { name: os.hostname().replace(/\.local$/, ''), chip: os.cpus()[0]?.model || os.arch(),
      memoryGB: Math.round(os.totalmem() / 1024 ** 3), freeMemoryGB: Math.round(os.freemem() / 1024 ** 3),
      platform: process.platform, arch: process.arch, mode: 'desktop' };
  });
  ipcMain.handle('workspace:read', async (event) => { authorize(event); const state=await store.read(); nativeTheme.themeSource=state.theme; return state; });
  const publishWorkspace=state=>{nativeTheme.themeSource=state.theme;services.extensions.options.locale=state.language&&state.language!=='system'?state.language:app.getLocale();services.skills.locale=services.extensions.options.locale;extensionHosts.setLocale(services.extensions.options.locale);windows.broadcast(profileId,'forms:event');windows.broadcast(profileId,'skills:event');windows.broadcast(profileId,'extensions:event');windows.broadcast(profileId,'messages:event');windows.broadcast(profileId,'workspace:event',state);taskApps.contextChanged();return state;};
  ipcMain.handle('project:create-worktree',async(event,id)=>{
    authorize(event);checkRuntime();
    const result=await require('./project-worktree.cjs').createProjectWorktree(runtime,id);
    publishWorkspace(result.workspace);return result.id;
  });
  ipcMain.handle('workspace:save',()=>{throw new Error('UNSUPPORTED: 请刷新应用，工作台已改用资源级保存');});
  ipcMain.handle('workspace:patch',async(event,input)=>{
    authorize(event);
    const projects=(await store.read()).projects;
    for(const change of input?.changes||[]){const before=projects.find(p=>p.id===change.id);if(change.kind==='project'&&(before?.type==='extension'||change.value?.type==='extension'))throw Error('扩展项目由提供方管理');if(change.kind==='project'&&change.action==='put'&&before&&!sameTarget(before,change.value)&&[...terminals.sessions.values()].some(s=>s.projectId===change.id&&!s.exited))throw Error('请先关闭此项目的终端，再修改工作环境');}
    return publishWorkspace(await runtime.patchWorkspace(input));
  });
  ipcMain.handle('attachments:import',async(event,items)=>{authorize(event);return require('./pasted-attachments.cjs').importPastedAttachments(items,path.join(app.getPath('userData'),'attachments','pasted'));});
  ipcMain.handle('attachments:image',async(event,input)=>{authorize(event);return require('./attachment-images.cjs').readAttachmentImage(input,require('electron').nativeImage);});
  ipcMain.handle('attachments:spreadsheet',(event,input)=>{authorize(event);return files.spreadsheetAttachment({path:input?.path});});
  ipcMain.handle('attachments:pdf',async(event,input)=>{authorize(event);return require('./attachment-pdf.cjs').readAttachmentPdf(input);});
  ipcMain.handle('attachments:select', async (event,kind) => {
    const window=authorize(event).window;
    const result = await hostDialog('showOpenDialog',window, { title: '添加文件和文件夹', properties: [...(kind==='folder'?['openDirectory']:kind==='file'?['openFile']:['openFile','openDirectory']), 'multiSelections'] });
    return result.canceled ? [] : result.filePaths.map(file => ({path:file,name:path.basename(file)}));
  });
  ipcMain.handle('folder:select', async (event) => {
    const window=authorize(event).window;
    const result = await hostDialog('showOpenDialog',window, { title: '选择项目文件夹', properties: ['openDirectory'] });
    return result.canceled ? null : { path: result.filePaths[0], name: path.basename(result.filePaths[0]) };
  });
  const command = (name) => windows.focused()?.webContents.send('menu:command', name);
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Ambleloft', submenu: [{ role: 'about' }, { type: 'separator' }, { label: '设置…', accelerator: 'CmdOrCtrl+,', click: () => command('settings') }, { type: 'separator' }, { role: 'hide' }, { role: 'unhide' }, { role: 'quit' }] },
    { label: '文件', submenu: [{ label:'新建窗口',accelerator:'CmdOrCtrl+Shift+N',click:()=>createWindow()},{ label: '新建任务', accelerator: 'CmdOrCtrl+N', click: () => command('new-task') }, { label: '添加项目…', accelerator: 'CmdOrCtrl+O', click: () => command('add-project') }, { role: 'close' }] },
    { label: '编辑', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: '视图', submenu: [{ label: '打开终端', accelerator: 'Ctrl+`', click: () => command('terminal') }, { type: 'separator' }, { label: '搜索', accelerator: 'CmdOrCtrl+F', click: () => command('search') }, { label: '显示 / 隐藏侧栏', accelerator: 'CmdOrCtrl+\\', click: () => command('sidebar') }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'togglefullscreen' }, { type: 'separator' }, { label: '开发者工具', accelerator: 'Alt+CommandOrControl+I', click: () => { const contents=windows.focused()?.webContents; if(!contents||contents.isDestroyed())return; if(contents.isDevToolsOpened())contents.closeDevTools();else contents.openDevTools({mode:'detach'}); } }] },
    { role: 'windowMenu' },
  ]));
  const updateModule=app.isPackaged?require(path.join(process.resourcesPath,'tools/updater.cjs')):{...require('./updates.cjs'),updater:require('electron-updater').autoUpdater};
  if (updateTest) require('./update-diagnostics.cjs').attachUpdateDiagnostics(updateModule.updater,path.join(app.getPath('userData'),'updates'),app.getVersion());
  updateService=new updateModule.UpdateService({updater:updateModule.updater,version:app.getVersion(),directory:path.join(app.getPath('userData'),'updates'),supported:app.isPackaged&&process.platform==='win32',publish:state=>windows.broadcast(profileId,'update:event',state),install:async(scheduled=false)=>{
    const blockers=()=>{
      const reasons=[];
      if(runtime.contexts.size||runtime.editing||runtime.runs.some(run=>!runtime.pendingRecords.has(run.id)&&['running','preparing','waiting','stopping'].includes(run.status)))reasons.push('Agent 任务仍在运行');
      if(runtime.growth?.active)reasons.push('合作内容正在提炼');
      if(runtime.investigation?.active?.size||runtime.investigation?.resuming?.size)reasons.push('受限调查正在进行');
      if(runtime.expertChat?.active?.size)reasons.push('专家正在回复');
      if(spaceService?.pending?.size||spaceService?.hostJobs?.size||spaceService?.discussionFollowupJobs?.size||spaceService?.suggestionJobs?.size||workforceService?.active?.size||workforceService?.suggestionJobs?.size)reasons.push('协作任务仍在运行');
      if(spaceService?.plans?.active?.size)reasons.push('Plan scheduling is active');
      if(services.automation.controllers.size)reasons.push('后台自动化仍在运行');
      if([...extensionHosts.entries.values()].some(e=>e.rpcCount))reasons.push('扩展请求尚未完成');
      if(terminals?.sessions?.size)reasons.push('请先关闭终端会话');
      if([...extensionHosts.entries.values()].some(e=>e.running.size||e.queue.length||e.starting))reasons.push('扩展操作尚未完成');
      return reasons;
    };
    let reasons=blockers();if(reasons.length)throw Error(reasons.join('；'));
    const result=scheduled?{response:1}:await hostDialog('showMessageBox',windows.focused(),{type:'question',title:'重启并更新',message:'重启并安装 '+updateService.state.version+'？',detail:'请先保存所有编辑。应用将关闭并安装更新。',buttons:['取消','重启并更新'],defaultId:0,cancelId:0});
    if(result.response!==1)return;
    await serializeStorage(()=>storage.preflight(dataRoot,updateService.downloadSize));
    let shuttingDown=false;
    const chatInputs=runtime.chatInputs,chatInputsWereClosed=chatInputs?.closed;
    updateGate=true;runtime.closing=true;spaceService.closing=true;workforceService.closing=true;extensionHosts.suspended=true;extensionHosts.updateGate=true;services.automation.closed=true;spaceService.plans.closed=true;
    if(chatInputs)chatInputs.closed=true;
    try{
      reasons=blockers();
      for(const record of windows.records.values()){
        const dirty=await record.window.webContents.executeJavaScript(`Boolean([...document.querySelectorAll('textarea,input:not([type]),input[type="text"],[contenteditable="true"]')].some(e=>!e.disabled&&e.getClientRects().length&&(e.value||e.textContent||'').trim()))`);
        if(dirty)reasons.push('窗口中仍有输入内容，请先保存或清空后重试');
      }
      if(reasons.length)throw Error(reasons.join('；'));
      await Promise.all([services.automation.eventWork,services.automation.jobWork]);
      await require('./update-preparation.cjs').prepareUpdate({
        flush:()=>runtime.flushPendingWrites(),
        async shutdown(){
          shuttingDown=true;
          await runtime.investigation?.shutdown();await runtime.growth?.shutdown();await runtime.expertChat?.shutdown();await spaceService.shutdown();await workforceService.shutdown();await catalogService?.shutdown();await pageHost?.shutdown();await extensionServiceForShutdown?.shutdown();await runtime.shutdown();await database.close();
        },
        async backup(){
          const backupId='backup-'+Date.now(),from=app.getVersion(),target=updateService.state.version;
          await storage.createBackup(dataRoot,backupId,{from,target});
          await require('./provider.cjs').writeJSON(updateTransactionPath,{backupId,from,target,status:'installing',at:new Date().toISOString()});
        },
      });
      updateService.set({status:'installing',error:''});
      messageServiceForShutdown?.close();authenticationForShutdown?.close();terminals?.shutdown();ssh?.shutdown();
      quitting=true;updateModule.updater.quitAndInstall(false,true);
    }catch(error){
      // Never continue installing after a save/shutdown failure.
      if(shuttingDown){dialog.showErrorBox('更新准备失败','部分服务已关闭，未安装更新。请退出并重新打开应用。'+error.message);updateGate=false;throw Object.assign(Error('更新准备失败，请退出并重新打开应用。'),{recoveryRequired:true});}
      updateGate=false;runtime.closing=false;spaceService.closing=false;workforceService.closing=false;extensionHosts.suspended=false;extensionHosts.updateGate=false;services.automation.closed=false;spaceService.plans.closed=false;
      if(chatInputs)chatInputs.closed=chatInputsWereClosed;
      throw error;
    }
  }});
  await updateService.initialize();
  if(updateTransaction?.status==='installing'&&updateTransaction.target===app.getVersion()&&!runtimeError){
    await require('./provider.cjs').writeJSON(updateTransactionPath,{...updateTransaction,status:'healthy',completedAt:new Date().toISOString()});
    updateService.set({error:''});
  }
  if(app.isPackaged && !runtimeError && !extensionError)void serializeStorage(()=>storage.prune(dataRoot,undefined,true)).catch(error=>console.warn('Backup retention:',error.code||error.message));
  for(const action of ['snapshot','check','download','update','cancel','preferences','restart','schedule','cancelSchedule'])ipcMain.handle('update:'+action,(event,input)=>{authorize(event);return updateService[action](input);});
  createWindow();
  if(upgradeWindow){upgradeWindow.destroy();upgradeWindow=undefined;}
  if(!extensionError)for(const item of services.extensions.items)extensionHosts.reconcile(item.id);
  app.on('activate', () => { if (!windows.records.size) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', event => {
  if(!quitting && runtime && [...runtime.pendingRecords.values()].some(entry=>entry.issue)){
    const choice=dialog.showMessageBoxSync({type:'warning',title:'仍有未保存的任务记录',
      message:'退出后可能丢失本轮尚未保存的内容。可以返回应用，释放空间后重试保存。',
      buttons:['返回应用','仍要退出'],defaultId:0,cancelId:0});
    if(choice!==1){event.preventDefault();return;}
  }
  terminals?.shutdown();ssh?.shutdown();
  if (!runtime || quitting) return;
  event.preventDefault(); quitting = true;runtime.closing=true;if(runtime.chatInputs){runtime.chatInputs.closed=true;clearInterval(runtime.chatInputs.timer);}
  messageServiceForShutdown?.close();
  authenticationForShutdown?.close();
  Promise.resolve().then(()=>runtime.investigation?.shutdown()).then(()=>runtime.growth?.shutdown()).then(()=>runtime.expertChat?.shutdown()).then(()=>spaceService?.shutdown()).then(()=>workforceService?.shutdown()).then(()=>catalogService?.shutdown()).then(()=>pageHost?.shutdown()).then(()=>extensionServiceForShutdown?.shutdown()).then(()=>runtime.shutdown()).catch(error => dialog.showErrorBox('保存失败', error.message))
    .finally(async () => { await database?.close().catch(error => dialog.showErrorBox('关闭数据库失败', error.message)); app.quit(); });
});
