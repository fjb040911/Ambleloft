// MCP Apps 2026-01-26, backed by extension Operations, not a second permission system.
const {randomUUID}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const fs=require('node:fs/promises');
const path=require('node:path');
const native=require('./a2ui/protocol.cjs');
const history=require('./a2ui/history.cjs');
const VERSION='2026-01-26';
const MIME='text/html;profile=mcp-app';
const CSP="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; sandbox allow-scripts allow-forms";
const fault=code=>Object.assign(Error(code),{code});
function toolResult(result){return result.ok?{content:[{type:'text',text:JSON.stringify(result.query?{query:result.query,receipt:result.receipt,value:result.value}:result.value)}],structuredContent:result.value}:{content:[{type:'text',text:result.error.message}],isError:true,_meta:{ambleError:result.error}};}
function toolDescriptor(op){return {name:op.id,title:op.title,description:op.description,inputSchema:op.inputSchema,...(op._meta?{_meta:{...op._meta,ui:{...op._meta.ui,visibility:op.exposeTo?op.exposeTo.map(c=>c==='agent'?'model':'app'):['model','app']}}}:{})};}
class McpApps {
 presentations=new WeakMap();
 constructor({service,router,runtime,openHome,locale=()=> 'en',theme=()=> 'light'}){Object.assign(this,{service,router,runtime,openHome,locale,theme});this.sessions=new Map();}
 async tools(context,operations){return (operations??await this.router.list(context)).filter(op=>op._meta?.ui).map(toolDescriptor);}
 previousDraft(run,group,revision){
  // Immutable snapshots may be on an older history page. Return only the
  // extension's own previous prefill, never the view or unconfirmed UI edits.
  const records=this.runtime.taskAppHistory?.(run)??[...(run.taskApps||[])].reverse();
  for(const record of records){
   if(record.surfaceGroup!==group)continue;
   if(record.revision!==revision||record.superseded||record.projectId!==run.projectId||
      record.conversationId!==run.conversationId)return;
   try{
    return native.definition(record.definition).messages.findLast(m=>m.updateDataModel?.path==='/draft')?.updateDataModel.value;
   }catch{return;}
  }
 }
 async invokeTask(id,input,context,run,turnKey){
  let item;try{item=this.router.item(id);}catch{return this.router.invoke(id,input,context);}
  const operation=item.manifest.operations.find(op=>op.id===id);
  const shape=operation?.outputSchema?.properties;
  // Coalesce identical requests only for replaceable, read-only native cards.
  // A later turn or edited input must still reach the extension.
  if(!turnKey||context.caller!=='agent'||!operation?.projectScoped||operation.effect!=='read'||
     !shape?.a2ui||!shape.replacePrevious||context.projectId!==run.projectId)
   return this.dispatchTask(id,input,context,run,turnKey,item);
  let state=this.presentations.get(run);
  if(state?.turnKey!==turnKey){
   state={turnKey,latest:new Map()};
   this.presentations.set(run,state);
  }
  const prior=state.latest.get(id);
  const ref=native.taskRef(run,item.id);
  if(prior&&ref&&prior.ref===ref&&prior.revision===item.active&&prior.generation===item.generation&&isDeepStrictEqual(prior.input,input)){
   const response=await prior.promise;
   if(response.ok&&prior.card&&state.latest.get(id)===prior&&!prior.card.superseded){
    await this.router.check({item,operation,input,context,projectId:run.projectId});
    return response;
   }
  }
  const entry={ref,revision:item.active,generation:item.generation,input:structuredClone(input)};
  state.latest.set(id,entry);
  entry.promise=this.dispatchTask(id,input,context,run,turnKey,item,entry);
  try{return await entry.promise}
  finally{if(!entry.card&&state.latest.get(id)===entry)state.latest.delete(id)}
 }
 // A newer package may need to recognize a conversation that predates
 // its own storage. Never replay an old action or share old view data.
 priorSurfaceOperations(run,item){
  const names=new Set();
  for(const r of this.runtime.taskAppHistory?.(run)??run.taskApps??[]){
   if(r.extensionId===item.id&&r.projectId===run.projectId&&r.conversationId===run.conversationId&&
      r.revision!==item.active&&r.resourceUri?.startsWith('a2ui:')&&item.manifest.operations.some(o=>o.id===r.operationId))
    names.add(r.operationId);
  }
  return [...names];
 }
 async dispatchTask(id,input,context,run,turnKey,item,entry){
  const revision=item.active,generation=item.generation;
  const task={ref:native.taskRef(run,item.id)};
  if(run.projectEvent?.extensionId===item.id)task.originId=run.projectEvent.id;
  if(task.ref&&context.projectId===run.projectId){
   const prior=this.priorSurfaceOperations(run,item);
   if(prior.length)task.priorSurfaceOperations=prior;
  }
  if(entry&&task.ref)task.previousDraft=this.previousDraft(run,task.ref+'/'+id,revision);
  const result=await this.router.invoke(id,input,{...context,task});
  const op=item.manifest.operations.find(o=>o.id===id);
  if(result.ok&&op?.projectScoped&&op.effect==='read'&&op.outputSchema?.properties?.a2ui&&result.value?.a2ui){
   if(!task.ref||item.active!==revision||item.generation!==generation||context.signal?.aborted)throw fault('FORBIDDEN');
   const surface=native.definition(result.value.a2ui);
   const record={id:randomUUID(),turnKey,conversationId:run.conversationId,projectId:run.projectId,extensionId:item.id,revision,
     operationId:id,resourceUri:'a2ui:'+surface.id,title:this.service.localized(item,op.title),extensionName:this.service.displayName(item),
     input:structuredClone(input),definition:result.value.a2ui};
   if(context.reviewedPreview===true&&context.reviewCycle)record.reviewCycle=structuredClone(context.reviewCycle);
   const prior=run.taskApps||[];
   const replace=op.outputSchema.properties.replacePrevious&&result.value.replacePrevious===true;
   if(replace)record.surfaceGroup=task.ref+'/'+id;
   const history=replace?prior.map(a=>a.operationId===id&&a.extensionId===item.id&&a.conversationId===run.conversationId&&a.projectId===run.projectId&&a.resourceUri.startsWith('a2ui:')&&!a.superseded?{...a,superseded:true}:a):prior;
   run.taskApps=[...history,record];this.runtime.changed(run);
   await this.runtime.persist(undefined,run);
   if(replace&&entry)entry.card=record;
   // The model sees only the public acknowledgement. Bound values stay in the task.
   return {...result,value:{presented:true,summary:result.value.summary||record.title,
     ...(op.outputSchema.properties.actionAvailable?.type==='boolean'&&typeof result.value.actionAvailable==='boolean'?{actionAvailable:result.value.actionAvailable}:{})}};
  }
  const uri=item.manifest.operations.find(op=>op.id===id)?._meta?.ui?.resourceUri;
  if(result.ok&&uri&&item.active===revision&&item.generation===generation&&!context.signal?.aborted){
   const resource=item.manifest.contributes.mcpApps.find(r=>r.uri===uri);
   const record={id:randomUUID(),turnKey,conversationId:run.conversationId,projectId:run.projectId,extensionId:item.id,revision,operationId:id,resourceUri:uri,title:this.service.localized(item,resource.title),extensionName:this.service.displayName(item),input:structuredClone(input),result:toolResult(result)};
   run.taskApps=[...(run.taskApps||[]),record];this.runtime.changed(run);
   // Persist the snapshot; reopening must never replay the producing operation.
   try{await this.runtime.persist(undefined,run);}catch{run.error='交互内容未能保存，请检查磁盘空间。';this.runtime.changed(run);}
  }
  return result;
 }
 async readResource(item,uri){
  const resource=item.manifest.contributes?.mcpApps?.find(r=>r.uri===uri);if(!resource)throw fault('NOT_FOUND');
  const revision=item.revisions.find(r=>r.digest===item.active);if(!revision)throw fault('FORBIDDEN');
  const directory=path.join(this.service.packages.root,revision.relativePath);
  const checked=await this.service.packages.prepare(directory,'directory');if(checked.digest!==item.active)throw fault('FORBIDDEN');
  // Package validation rejects symlinks and noncanonical paths; digest is rechecked above.
  const file=path.join(directory,resource.entry);if((await fs.stat(file)).size>1024*1024)throw fault('INVALID_ARGUMENT');
  const text=await fs.readFile(file,'utf8');
  return {contents:[{uri,mimeType:MIME,text}]};
 }
 async resourceForAgent(uri,context){
  for(const op of await this.router.list(context))if(op._meta?.ui?.resourceUri===uri){const item=this.router.item(op.id),generation=item.generation;const value=await this.readResource(item,uri);context.validate?.();if(item.generation!==generation)throw fault('FORBIDDEN');return value;}
  throw fault('FORBIDDEN');
 }
 findRecord(run,appId){
  if(!run)return;
  const seen=new Set();
  const records=this.runtime.taskAppHistory?.(run)??[...(run.taskApps||[])].reverse();
  for(const record of records){
   if(record.id===appId)return record.superseded||seen.has(record.surfaceGroup)?undefined:record;
   if(record.surfaceGroup)seen.add(record.surfaceGroup);
  }
 }
 validate(s){
  if(this.sessions.get(s.id)!==s||s.owner.window.isDestroyed())throw fault('CANCELLED');
  const run=this.runtime.runs.find(r=>r.id===s.runId);
  if(!run||run.archivedAt||run.conversationId!==s.record.conversationId||run.projectId!==s.record.projectId||!this.findRecord(run,s.record.id))throw fault('FORBIDDEN');
  const item=this.router.item(s.record.operationId);
  if(item.id!==s.record.extensionId||item.active!==s.revision||item.generation!==s.generation)throw fault('FORBIDDEN');
  return item;
 }
 async check(s){const item=this.validate(s),operation=item.manifest.operations.find(op=>op.id===s.record.operationId);
  await this.router.check({item,operation,input:s.record.input,projectId:operation.projectScoped?s.record.projectId:undefined,context:{caller:'agent',projectId:s.record.projectId,validate:()=>this.validate(s)}});
 }
 async open(owner,{runId,appId}){
  if([...this.sessions.values()].filter(s=>s.owner.id===owner.id).length>=12)throw fault('BUSY');
  const run=this.runtime.runs.find(r=>r.id===runId),record=this.findRecord(run,appId);if(!record)throw fault('NOT_FOUND');
  const isNative=record.resourceUri.startsWith('a2ui:');
  const installed=this.service.items.find(i=>i.id===record.extensionId);
  if(isNative){
   if(!installed)throw fault('SURFACE_UNINSTALLED');
   if(!installed.enabled||!installed.trusted||installed.pending)throw fault('SURFACE_DISABLED');
   if(!installed.manifest.operations.some(o=>o.id===record.operationId))throw fault('SURFACE_RETIRED');
  }
  const item=this.router.item(record.operationId);
  const previous=isNative&&item.active!==record.revision;
  const operation=item.manifest.operations.find(o=>o.id===record.operationId);
  if(previous&&(!operation?.projectScoped||operation.effect!=='read'||!operation.outputSchema?.properties?.a2ui))throw fault('SURFACE_RETIRED');
  const s={id:randomUUID(),owner,runId,record,revision:previous?item.active:record.revision,generation:item.generation,phase:'new',pending:new Map(),seen:new Set()};this.sessions.set(s.id,s);
  try{await this.check(s);
   if(record.resourceUri.startsWith('a2ui:')){
    s.surface=native.definition(record.definition);
    s.task={ref:native.taskRef(run,item.id),surfaceId:s.surface.id};
    if(run.projectEvent?.extensionId===item.id)s.task.originId=run.projectEvent.id;
    const prior=this.priorSurfaceOperations(run,item);
    if(prior.length)s.task.priorSurfaceOperations=prior;
    if(!s.task.ref||record.resourceUri!=='a2ui:'+s.surface.id)throw fault('FORBIDDEN');
    const reader=history.reader(item,record);
    if(previous){
     // Do not process RPCs until the active package supplies a new definition.
     s.readonly=true;
     s.task.recoveryId=randomUUID();
     if(!reader)return {sessionId:s.id,url:'',mode:'original',surface:history.snapshot(s.surface)};
     const {projectId,extensionId}=record;
     const result=await this.router.invoke(reader.id,{projectId,historyFor:record.operationId,...history.prefill(reader,record)},
       {caller:'page',extensionId,owner,task:s.task,canUseProject:id=>id===projectId,validate:()=>this.validate(s)});
     await this.check(s);
     if(!result.ok)throw fault(['FORBIDDEN','GRANT_REQUIRED'].includes(result.error.code)?'FORBIDDEN':'SURFACE_UNAVAILABLE');
     const {historyMode,a2ui}=result.value;
     const fresh=native.definition(a2ui);
     if(fresh.id!==s.surface.id||!['snapshot','interactive'].includes(historyMode)||
        extensionId+'.'+native.intent(fresh,{method:'a2ui/read'}).name!==reader.id)throw fault('SURFACE_RETIRED');
     s.surface=fresh;
     if(historyMode==='snapshot')return {sessionId:s.id,url:'',mode:'snapshot',surface:history.snapshot(fresh)};
     s.readonly=false;
    }
    return {sessionId:s.id,url:'',...(previous?{mode:'restored'}:{}),surface:s.surface.messages};
   }
   const resource=await this.readResource(item,record.resourceUri);await this.check(s);s.html=resource.contents[0].text;return {sessionId:s.id,url:'amble-app://'+s.id+'/index.html'};}catch(e){this.close(owner,s.id);throw e;}
 }
 // Unmounting a view must not abort a confirmed operation before the host
 // has durably registered its task watch. Owner exit/revocation still cancels it.
 release(owner,id){
  const s=this.sessions.get(id);
  if(!s||s.owner.id!==owner.id)return;
  if(s.approvedWatch){s.detached=true;return}
  this.close(owner,id);
 }
 close(owner,id){const s=this.sessions.get(id);if(s?.owner.id!==owner.id)return;for(const controller of s.pending.values())controller.abort();this.sessions.delete(id);}
 closeOwner(owner){for(const s of [...this.sessions.values()])if(s.owner.id===owner.id)this.close(owner,s.id);}
 invalidate(extensionId){for(const s of [...this.sessions.values()])if(s.record.extensionId===extensionId){this.close(s.owner,s.id);if(!s.owner.window.isDestroyed())s.owner.window.webContents.send('task-app:closed',{sessionId:s.id});}}
 contextChanged(){for(const s of this.sessions.values())if(s.phase==='ready'&&!s.owner.window.isDestroyed())s.owner.window.webContents.send('task-app:context',{sessionId:s.id,context:{theme:this.theme(),locale:this.locale()}});}
 async document(url){try{const u=new URL(url),s=this.sessions.get(u.host);if(!s||s.surface||u.pathname!=='/index.html'||u.search||u.hash)throw fault('FORBIDDEN');await this.check(s);if(s.documentServed)throw fault('FORBIDDEN');s.documentServed=true;return new Response(s.html,{headers:{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':CSP,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Permissions-Policy':'camera=(), microphone=(), geolocation=(), clipboard-write=()'}});}catch{return new Response(null,{status:403});}}
 async rpc(owner,sessionId,message){
  const s=this.sessions.get(sessionId),id=message?.id;let executionRequested=false;
  const error=(code,text)=>({jsonrpc:'2.0',id:id??null,error:{code,message:text,...(message?.method==='tools/call'?{data:{effectStatus:executionRequested?'unknown':'notStarted'}}:{})}});
  if(!s||s.readonly||s.detached||s.owner.id!==owner.id)return error(-32000,'FORBIDDEN');
  if(!message||message.jsonrpc!=='2.0'||typeof message.method!=='string'||JSON.stringify(message).length>256*1024)return error(-32600,'Invalid request');
  const notification=id===undefined;
  if(!notification&&!(typeof id==='string'&&id.length<=100||Number.isSafeInteger(id)))return error(-32600,'Invalid request id');
  let controller;
  try{
   await this.check(s);
   if(s.surface){
    if(notification||typeof id!=='string'||s.seen.has(id)||s.pending.size||s.seen.size>=4096)throw fault('BUSY');
    s.seen.add(id);
    if(message.method==='a2ui/home'){
     if(!this.openHome||!s.surface.items.some(i=>i.component==='Home'))throw fault('FORBIDDEN');
     const {extensionId,projectId,conversationId}=s.record,revision=s.revision;
     this.openHome(owner,{extensionId,projectId,revision,task:s.task,valid:()=>{
       const run=this.runtime.runs.find(r=>r.id===s.runId);
       return run&&!run.archivedAt&&run.conversationId===conversationId&&run.projectId===projectId;
     }});
     return {jsonrpc:'2.0',id,result:{extensionId}};
    }
    const intent=native.intent(s.surface,message),{extensionId,projectId}=s.record;
    const op=this.validate(s).manifest.operations.find(o=>o.id===extensionId+'.'+intent.name);
    if(intent.artifact){
     if(!op?.projectScoped||op.effect!=='read'||op.exposeTo.length!==1||op.exposeTo[0]!=='page'||!op.outputSchema?.properties?.artifactChunk)throw fault('FORBIDDEN');
     controller=new AbortController();s.pending.set(id,controller);
     const get=async offset=>{
       const res=await this.router.invoke(op.id,{...intent.context,offset,projectId},{caller:'page',extensionId,owner,task:s.task,
         signal:controller.signal,canUseProject:v=>v===projectId,validate:()=>this.validate(s)});
       await this.check(s);
       if(!res.ok)throw fault('FORBIDDEN');
       return res.value;
     };
     if(intent.context.variant==='inspect'){
       if(!op.outputSchema.properties.inspection)throw fault('FORBIDDEN');
       const {inspection}=await get(0);
       if(typeof inspection!=='string'||inspection.length>44000)throw fault('FORBIDDEN');
       return {jsonrpc:'2.0',id,result:{inspection}};
     }
     const png=await require('./a2ui/artifact.cjs').read(get);
     return {jsonrpc:'2.0',id,result:{png}};
    }
    if(!op?.projectScoped||!op.outputSchema?.properties?.a2uiPatch||!op.exposeTo.includes('page')||(intent.read&&op.effect!=='read'))throw fault('FORBIDDEN');
    controller=new AbortController();s.pending.set(id,controller);
    const fieldLabels=s.surface.items.flatMap(i=>i.component==='Fields'?i.fields:
      i.component==='Choice'?[{name:i.name,label:i.label,unit:'',choice:true}]:[]).slice(0,12);
    const seed=intent.read&&op===history.reader(this.validate(s),s.record)?history.prefill(op,s.record):{};
    const result=await this.router.invoke(op.id,{...intent.context,...seed,projectId},{caller:'page',extensionId,owner,task:s.task,fieldLabels,
      onApprovedWatch:()=>{s.approvedWatch=true},
      signal:controller.signal,canUseProject:value=>value===projectId,validate:()=>this.validate(s)});
    await this.check(s);
    if(!result.ok)return error(-32000,result.error.code);
    return {jsonrpc:'2.0',id,result:native.updates(result.value.a2uiPatch,s.surface.id)};
   }
   if(notification){
    if(message.method==='notifications/cancelled'){s.pending.get(message.params?.requestId)?.abort();return null;}
    if(message.method==='ui/notifications/initialized'&&s.phase==='initializing'){s.phase='ready';return {notifications:[{jsonrpc:'2.0',method:'ui/notifications/tool-input',params:{arguments:s.record.input}},{jsonrpc:'2.0',method:'ui/notifications/tool-result',params:s.record.result}]};}
    return null;
   }
   // Keep IDs for the session lifetime: duplicate submissions never dispatch twice.
   if(s.seen.has(id))return error(-32600,'Duplicate request id');
   if(s.seen.size>=2048||s.pending.size>=8)return error(-32000,'BUSY');
   s.seen.add(id);controller=new AbortController();s.pending.set(id,controller);
   const params=message.params||{};let result;
   if(message.method==='ui/initialize'){
    if(s.phase!=='new'||params.protocolVersion!==VERSION||!params.appInfo||typeof params.appInfo.name!=='string'||typeof params.appInfo.version!=='string'||!params.appCapabilities||typeof params.appCapabilities!=='object'||Array.isArray(params.appCapabilities))throw fault('UNSUPPORTED');
    s.phase='initializing';result={protocolVersion:VERSION,hostInfo:{name:'Amblelost',version:'0.2.1'},hostCapabilities:{serverTools:{},sandbox:{permissions:{},csp:{connectDomains:[],resourceDomains:[],frameDomains:[],baseUriDomains:[]}}},hostContext:{theme:this.theme(),locale:this.locale(),platform:'desktop',displayMode:'inline',availableDisplayModes:['inline'],containerDimensions:{maxHeight:640},toolInfo:{tool:toolDescriptor(this.validate(s).manifest.operations.find(op=>op.id===s.record.operationId))}}};
   }else if(message.method==='ping')result={};
   else{
    if(s.phase!=='ready')throw fault('FORBIDDEN');
    if(message.method==='tools/call'){
     const input=params.arguments===undefined?{}:params.arguments;
     if(typeof params.name!=='string'||!input||typeof input!=='object'||Array.isArray(input))throw fault('INVALID_ARGUMENT');
     // A UI cannot switch project, extension, or impersonate the agent.
     if(input.projectId!==undefined&&input.projectId!==s.record.projectId)throw fault('FORBIDDEN');
     executionRequested=true;
     result=toolResult(await this.router.invoke(params.name,input,{caller:'page',extensionId:s.record.extensionId,owner,signal:controller.signal,canUseProject:id=>id===s.record.projectId,validate:()=>this.validate(s)}));
    }else return error(-32601,'Method not supported');
   }
   await this.check(s);return {jsonrpc:'2.0',id,result};
  }catch(e){return notification?null:error(-32000,['FORBIDDEN','CANCELLED','BUSY','INVALID_ARGUMENT','UNSUPPORTED','GRANT_REQUIRED','NOT_FOUND'].includes(e.code||e.message)?e.code||e.message:'INTERNAL');}
  finally{if(controller){s.pending.delete(id);s.approvedWatch=false;if(s.detached)this.close(owner,sessionId)}}
 }
}
module.exports={McpApps,toolResult,toolDescriptor,CSP,VERSION,MIME};
