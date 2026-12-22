'use strict';
const protocol=require('./capability-protocol.cjs');
const {failure}=require('./errors.cjs');
const {createHash}=require('node:crypto');
const deny=()=>{throw Error('扩展工作空间不可用，请检查账号和工程权限。')};
const text=(s,n=120)=>typeof s==='string'&&s.trim()&&s.length<=n&&!/[\x00-\x1f]/.test(s);
const list=(xs,n,ok)=>Array.isArray(xs)&&xs.length<=n&&xs.every(ok);
function identity({extensionId,scope,externalProjectId}){
 return 'ext-project-'+createHash('sha256').update(JSON.stringify([extensionId,scope,externalProjectId])).digest('hex');
}
function directory(extensionId,data,provided){
 if(!text(data?.scope,160)||!text(data.status)||!['ready','warning','error'].includes(data.state)||
    ![data.account,data.template].every(v=>v===undefined||text(v))||
    !list(data.projects,500,p=>text(p?.id,160)&&text(p.name)&&(p.group===undefined||text(p.group,40))&&(p.pageTitle===undefined||text(p.pageTitle,40))&&(p.description===undefined||p.description===''||text(p.description,400)))||
    !list(data.metrics||[],8,m=>text(m?.label,32)&&Number.isSafeInteger(m.value)&&m.value>=0))deny();
 const ids=new Set(data.projects.map(p=>p.id));
 if(ids.size!==data.projects.length||!list(data.activity,200,a=>text(a?.id,160)&&ids.has(a.projectId)&&text(a.name)&&
    text(a.status)&&Number.isSafeInteger(a.time)&&['running','queued','done','error','idle'].includes(a.state)&&(a.detail===undefined||a.detail===''||text(a.detail,500))))deny();
 const presets=data.presets??[],sections=data.sections??[];
 if(data.catalogTitle!==undefined&&!text(data.catalogTitle,50)||!list(presets,32,p=>text(p?.id,80)&&text(p.name,100)&&text(p.description,360)&&(!p.openOnly||p.target)&&(p.target===undefined||ids.has(p.target)))||
    presets.length&&!text(data.presetLabel,50))deny();
 const keys=new Set(presets.map(p=>p.id));
 const known=k=>k===undefined||keys.has(k);
 if(keys.size!==presets.length||!data.projects.every(p=>known(p.preset))||
    !list(sections,12,s=>text(s?.title,60)&&known(s.preset)&&list(s.items,64,i=>
       text(i?.name,120)&&text(i.detail,400)&&(i.preview===undefined||
       typeof i.preview==='string'&&i.preview.length<=8192&&!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(i.preview)))))deny();
 const projects=data.projects.map(({id,name,description,preset,group,pageTitle,hideResources,availableCapabilities,accessLabel})=>({id,name,description,preset,
   ...(text(accessLabel,48)&&!/[\u202a-\u202e\u2066-\u2069]/.test(accessLabel)?{accessLabel}:{}),
   ...(provided?.size&&availableCapabilities!==undefined?{availableCapabilities:protocol.subset(availableCapabilities,provided)}:{}),...(group?{group}:{}),...(hideResources===true?{hideResources:true}:{}),...(pageTitle?{pageTitle}:{}),
   hostId:identity({extensionId,scope:data.scope,externalProjectId:id})}));
 // The open destination belongs exclusively to the host, never to directory data.
 const {scope,status,state,account,template}=data;
 const activity=data.activity.map(({id,projectId,name,status,time,state,detail})=>({id,projectId,name,status,time,state,detail}));
 const metrics=(data.metrics||[]).map(({label,value})=>({label,value}));
 return {scope,status,state,account,template,activity,metrics,projects,resources:data.resources===true,canCreate:data.canCreate===true,
   ...(data.projectHome===true?{projectHome:true}:{}),
   ...(data.catalogTitle?{catalogTitle:data.catalogTitle}:{}),
   ...(presets.length?{presetLabel:data.presetLabel,presets:presets.map(({id,name,description,target,openOnly})=>({id,name,description,...(target?{target}:{}),...(openOnly===true?{openOnly:true}:{})}))}:{}),
   sections:sections.map(({title,preset,items})=>({title,preset,items:items.map(({name,detail,preview})=>({name,detail,preview}))}))};
}
function projectHome(data,experts=[]){
 const {facts,tasks,note}=data||{};
 if(!list(facts,12,f=>text(f?.label,40)&&text(f.value,800))||
    !list(tasks,8,t=>text(t?.title,60)&&text(t.description,260)&&text(t.prompt,800)&&
      (t.expert===undefined||experts.some(e=>e.id===t.expert)))||
    (note!==undefined&&note!==''&&!text(note,240)))deny();
 return {facts:facts.map(({label,value})=>({label,value})),tasks:tasks.map(({title,description,prompt,expert})=>
   ({title,description,prompt,...(expert?{expert}:{})})),note};
}
function listing(data){
 const {path,folders,files,summary,note,revision,existing,preview}=data;
 if(path!==''&&!text(path,240)||!list(folders,100,d=>text(d?.name)&&text(d.path,240))||
    !list(files,100,f=>text(f?.name,240)&&text(f.detail,300)&&typeof f.readable==='boolean')||
    [summary,note,revision,existing].some(v=>v!==undefined&&!text(v,2048))||
    preview!==undefined&&(typeof preview!=='string'||preview.length>8192))deny();
 return {path,folders:folders.map(({name,path})=>({name,path})),
    files:files.map(({name,detail,readable})=>({name,detail,readable})),summary,note,revision,existing,preview};
}
function upload(files){
 let bytes=0;
 if(!list(files,32,f=>text(f?.name,180)&&!f.name.includes('\\')&&f.name.split('/').every(s=>s&&!s.startsWith('.'))&&
   typeof f.data==='string'&&f.data.length<=174764&&Buffer.from(f.data,'base64').toString('base64')===f.data&&
   (bytes+=Buffer.byteLength(f.data,'base64'))<=131072)||!files.length)deny();
 return files.map(({name,data})=>({name,data}));
}
async function workspaceRequest({service,router,workspace,owner,workforce},input){
 const {extensionId,revision,action}=input||{};
 const item=service.items.find(i=>i.id===extensionId);
 const generation=item?.generation,spec=item?.manifest?.contributes?.workspace;
 const validate=()=>{
   if(!spec||!revision||!service.items.some(i=>i.id===extensionId&&i.kind==='package'&&i.enabled&&i.trusted&&
      !i.pending&&i.active===revision&&i.generation===generation))deny();
 };
 const invoke=async(id,args,resourceTarget)=>{
   validate();
   const result=await router.invoke(id,args,{caller:'page',extensionId,owner,validate,resourceTarget,
    fieldLabels:[{name:'name',label:spec.nameLabel||'名称',choice:true,unit:''},
     {name:'path',label:'来源',choice:true,unit:''},...(args.files?[{name:'fileSummary',label:'上传',choice:true,unit:''}]:[]),...(resourceTarget?[{name:'resourceTarget',label:'目标项目',choice:true,unit:''}]:[])]});
   validate();
   if(!result.ok){
     const code=result.error.code;
     if(action==='directory'&&['TIMEOUT','HOST_UNAVAILABLE','BUSY'].includes(code))throw failure(code,'WORKSPACE_DIRECTORY_RETRYABLE');
     throw Error(code==='CANCELLED'?'操作已取消':'无法访问工作空间，请检查连接和授权。');
   }
   return JSON.parse(result.value.result);
 };
 validate();
 const provided=protocol.checkManifest(item.manifest);
 const read=async()=>directory(extensionId,await invoke(spec.directory,{}),provided);
 const view=await read();
 if(action==='directory')return view;
 // Host-only discovery. Nothing about a user's experts is passed to the provider.
 if(action==='compatibility'){
   const selected=view.projects.find(p=>p.id===input.id);
   if(!selected||input.scope!==view.scope)deny();
   const projectId=selected.hostId;
   const current=async()=>{
     const p=(await workspace.read()).projects.find(p=>p.id===projectId);
     if(p?.type!=='extension'||p.provider?.extensionId!==extensionId||
       p.provider.scope!==view.scope||p.provider.externalProjectId!==selected.id)deny();
     validate();
   };
   await current();
   const {employees}=workforce?await workforce.snapshot():{employees:[]};
   const allowed=new Set((await router.list({caller:'agent',extensionId,projectId,owner,validate})).map(op=>op.id));
   await current();
   const available=view.state==='ready'?selected.availableCapabilities?.filter(k=>allowed.has(provided.get(k))):undefined;
   const evaluate=e=>{
     const result=protocol.match(e,provided,available);
     const denied=result.missing.filter(k=>selected.availableCapabilities?.includes(k));
     return {...result,denied};
   };
   const experts=employees.map(e=>({...evaluate(e),title:e.name,description:e.domain,skillLabels:(e.skills||[]).map(s=>s.label||s.name),
     ...(spec.composer&&e.requirements?{skillIds:e.requirements.map(r=>r.skillId||null)}:{}),
     ...(spec.expertRecommendations?{templateId:e.templateRef?.id,skillNames:(e.skills||[]).map(s=>s.name)}:{}),
     ...(e.modelChoice?{modelChoice:e.modelChoice}:{})}));
   const bundled=(spec.experts||[]).filter(e=>e.capabilityProtocol).map(e=>evaluate({...e,status:'ready'}));
   return {...view,compatibility:{projectId,revision,experts,bundled,available}};
 }
 if(action==='home'){
   if(!view.projectHome||view.scope!==input.scope||!view.projects.some(p=>p.id===input.id))deny();
   const result=await invoke(spec.directory,{scope:view.scope,project:input.id});
   if(result.scope!==view.scope||result.project!==input.id)deny();
   return {...view,home:projectHome(result.home,spec.experts)};
 }
 if(view.scope!==input.scope||!['open','create','browse','connect'].includes(action))deny();
 let externalProjectId=input.id,latest=view;
 if(action==='browse'||action==='connect'){
   const r=input.resource||{},provider=spec.resources;
   if(!provider||!view.resources||input.id!==undefined&&!view.projects.some(p=>p.id===input.id))deny();
   const args={scope:view.scope,...(input.id?{project:input.id}:{})};
   if(r.path!==undefined&&r.path!==''){if(!text(r.path,240))deny();args.path=r.path}
   if(action==='browse'){
     if(r.file!==undefined){if(!text(r.file,240))deny();args.file=r.file}
   }else{
     if(!text(r.name,80))deny();
     args.name=r.name.trim();
     if(r.files!==undefined){
       if(args.path)deny();
       args.files=upload(r.files);
     }else{
       if(input.id||!args.path||!text(r.revision,120))deny();
       args.revision=r.revision;
     }
   }
   const result=await invoke(provider[action],args,view.projects.find(p=>p.id===input.id)?.name);
   if(result.error&&text(result.error))throw Error(result.error);
   if(action==='browse')return {...view,listing:listing(result)};
   if(input.id&&result.id!==input.id)deny();
   externalProjectId=result.id;latest=await read();
 }
 if(action==='create'){
   if(!spec.create||!view.canCreate||!text(input.name,80)||!text(input.requestId,64))deny();
   const preset=view.presets?.find(p=>p.id===input.preset);
   if(preset?.openOnly||(view.presets||input.preset!==undefined)&&!preset)deny();
   const result=await invoke(spec.create,{name:input.name.trim(),scope:view.scope,requestId:input.requestId,
     ...(preset?{preset:preset.id}:{})});
   if(result.error&&text(result.error))throw Error(result.error);
   externalProjectId=result.id;latest=await read();
 }
 const selected=latest.projects.find(p=>p.id===externalProjectId);
 if(!selected||latest.scope!==view.scope||action==='create'&&input.preset!==undefined&&selected.preset!==input.preset)deny();
 const id=selected.hostId;
 // Only the host can register a provider identity. Never accept a renderer path.
 return service.serial(async()=>{
   const previous=(await workspace.read()).projects.find(p=>p.id===id);
   validate();
   if(previous&&(previous.type!=='extension'||identity(previous.provider)!==id))deny();
   if(previous?.name!==selected.name){
     const value={id,name:selected.name,path:'',type:'extension',provider:{extensionId,scope:view.scope,externalProjectId},
       createdAt:previous?.createdAt||new Date().toISOString()};
     const state=await workspace.patch({changes:[{kind:'project',action:'put',id,expectedRevision:previous?.revision??null,value}]});
     router.publishWorkspace(state);
   }
   return {...latest,opened:id};
 });
}
module.exports={identity,directory,projectHome,workspaceRequest};
