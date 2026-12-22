import {useEffect,useRef,useState} from 'react';
import {Activity,ArrowRight,Blocks,Boxes,ChartNoAxesColumn,CheckCircle2,ChevronRight,Cpu,Database,Folder,MessageSquare,Plus,RefreshCw,TriangleAlert} from 'lucide-react';
import {Button} from './components/ui/button';
import {NativeSelect,NativeSelectOption} from './components/ui/native-select';
import {Input} from './components/ui/input';
import {ProviderCatalog,ProviderProjectHome,type Starter} from './ProviderProjectHome';
import {WorkspaceAccess,type AccessExpert} from './WorkspaceAccess';
import {WorkspaceSidebar} from './WorkspaceSidebar';
import ExtensionSurface from './ExtensionSurface';
import {ServiceAccess} from './EnterpriseAccount';
import WorkspaceResources from './WorkspaceResources';
import ManagementDialog from './ManagementDialog';
import type {ExtensionSnapshot,ProviderDirectory,HostMessage,Project} from './types';
import WorkspaceNavigation,{type NavTask} from './WorkspaceNavigation';
import './provider-workspace.css';

export const icons={cpu:Cpu,blocks:Blocks,boxes:Boxes,folder:Folder,database:Database,chart:ChartNoAxesColumn};
type Entry=ExtensionSnapshot['installed'][number];
type Panel='overview'|'activity'|'project';
type Item=ProviderDirectory['projects'][number];
type Props={expert?:AccessExpert;showChatPage?:(open:boolean)=>void;origin?:{extensionId:string;id:string};locale:string;visible:boolean;entry?:Entry; tasks:NavTask[]; projectId:string; runId?:string|null; chat:boolean;
 editTask:(t:NavTask)=>void;openTask:(t:NavTask)=>void; newTask:(id:string,starter?:Starter)=>void; show:(id:string,project?:string)=>void; settings:()=>void};
type Destination='project'|'task'|'page';

function ProviderProjects({directory,extensionId,label,open,manage,projectId,selected,tasks,openTask,editTask,create}:{
 directory:ProviderDirectory;extensionId:string;label:string;open:(p:Item,to:Destination)=>void;
 manage:(id:string)=>void;projectId:string;selected:string|null;tasks:NavTask[];create:()=>void;
 openTask:Props['openTask'];editTask:Props['editTask'];
}){
 // Only local display order is stored. The provider remains authoritative for membership.
 const orderKey='atelier.provider-order.v1.'+JSON.stringify([extensionId,directory.scope]);
 const [order,saveOrder]=useState<string[]>(()=>{
   try{
     const ids=JSON.parse(localStorage.getItem(orderKey)||'[]');
     return Array.isArray(ids)&&ids.every(id=>typeof id==='string')?ids:[];
   }catch{return []}
 });
 const [search,filter]=useState('');
 const rank=new Map(order.map((id,i)=>[id,i]));
 const groups=Array.from(new Set(['',...directory.projects.map(p=>p.group||'')]));
 const sorted=[...directory.projects].sort((a,b)=>groups.indexOf(a.group||'')-groups.indexOf(b.group||'')||(rank.get(a.hostId)??-1)-(rank.get(b.hostId)??-1));
 const items=new Map(sorted.map(p=>[p.hostId,p]));
 const query=search.trim().toLowerCase();
 const projects=sorted.filter(p=>p.name.toLowerCase().includes(query)).map<Project>(p=>({
   type:'extension',id:p.hostId,name:p.name,description:p.description,path:'',createdAt:'',
   provider:{extensionId,scope:directory.scope,externalProjectId:p.id}
 }));
 const headings=new Map<string,string>();
 projects.forEach(({id},i)=>{
   const group=items.get(id)?.group;
   if(group&&(!i||items.get(projects[i-1].id)?.group!==group))headings.set(id,group);
 });
 const move=async(id:string,target:string,side:'before'|'after')=>{
   const next=sorted.map(p=>p.hostId).filter(key=>key!==id);
   const index=next.indexOf(target);
   if(!items.has(id)||index<0||items.get(id)?.group!==items.get(target)?.group)return;
   next.splice(index+Number(side==='after'),0,id);
   saveOrder(next);
   try{localStorage.setItem(orderKey,JSON.stringify(next))}catch{/* In-memory ordering still works. */}
 };
 const visit=(id:string|undefined,to:Destination)=>{
   const item=id&&items.get(id);
   if(item)open(item,to);
 };
 return <>
   {(directory.projects.length>6||search)&&<Input aria-label="筛选" placeholder="搜索…" value={search} onChange={e=>filter(e.target.value)}/>}
   {projects.length?<WorkspaceNavigation activeGroup="projects" projectListLabel={label} projectHeadings={headings} projectGroups={new Map(sorted.map(p=>[p.hostId,p.group??'']))} projects={projects} tasks={tasks}
     selected={selected} projectId={projectId} moveProject={move} open={openTask} editTask={editTask}
     openProject={id=>visit(id,'project')} newTask={id=>visit(id,'task')} addProject={create} editProject={p=>manage(p.id)}/>
    :<p className="flex-1 px-3 py-2 text-sm text-muted-foreground">{query?'没有匹配的项目':'暂无可用项目'}</p>}
 </>;
}

const when=(time:number)=>new Date(time).toLocaleString(undefined,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
const alertText=(e:unknown)=>String((e as Error)?.message||'').split('Error: ').pop()||'请检查连接后重试。';
const retryingText='目录同步失败，正在重试';
export function useProviderWorkspace(props:Props){
 const {entry,chat,projectId,tasks,show,newTask,openTask,runId}=props;
 const ext=entry?.manifest.id,spec=entry?.workspace,revision=entry?.active;
 const [page,setPage]=useState<Panel|{key:string;id:string}>('overview');
 const [snapshot,save]=useState<{key:string;data:ProviderDirectory}>();
 const [retryingKey,setRetryingKey]=useState<string>();
 const [error,fail]=useState(''),[busy,wait]=useState(false),[name,rename]=useState(''),[creating,create]=useState(false);
 const [notices,setNotices]=useState<HostMessage[]>([]);
 const [formError,setFormError]=useState('');
 const [managing,manage]=useState<string>();
 const [gallery,setGallery]=useState(false),[refreshId,reloadHome]=useState(0);
 const [preset,choose]=useState('');
 const [fromChat,markChat]=useState(false);
 const [target,openPage]=useState<{projectId:string;activityId?:string;originId?:string}>();
 const [resources,browse]=useState<{mode:'browse'|'import';project?:Item}>();
 const [detail,inspect]=useState<string>();
 const sequence=useRef(0),requestId=useRef('');
 const locked=useRef<'create'|{id:string;destination:Destination}|null>(null);
 const key=JSON.stringify([ext,revision,entry?.generation]);
 const view=snapshot?.key===key?snapshot.data:undefined;
 const directoryRetrying=!!view&&retryingKey===key;
 const managed=view?.projects.find(p=>p.hostId===managing);
 useEffect(()=>{if(!target||target.projectId!==projectId||chat)markChat(false);},[target,projectId,chat]);
 const selected=view?.projects.find(p=>p.hostId===projectId);
 const panel:Panel=chat||selected?'project':page==='activity'?'activity':'overview';
 const customPage=panel!=='project'&&typeof page==='object'&&page.key===key
   ?spec?.views?.find(v=>v.type==='page'&&v.id===page.id):undefined;
 const projectPage=spec?.views?.find(v=>v.type==='projectPage');
 const hasProjectPage=!!entry?.home&&(!spec?.views||!!projectPage);
 const supported=!!window.desktop?.extensionPage?.workspace;
 useEffect(()=>{
   const api=window.desktop?.messages;
   if(!api)return;
   let alive=true,version=0;
   const load=()=>{const v=++version;void api.list().then(r=>{if(alive&&v===version)setNotices(r.items.filter(m=>m.taskTarget&&m.validity==='active'))}).catch(()=>{})};
   load();const off=api.onChanged(load);
   return()=>{alive=false;off()};
 },[]);
 const count=(id:string)=>notices.filter(m=>m.taskTarget?.extensionId===id&&m.businessState==='pending').length;
 // A later navigation wins over an outstanding open. Never supersede a create.
 function cancelOpen(){
   if(!locked.current||locked.current==='create')return;
   sequence.current++;
   locked.current=null;
   wait(false);
 }
 async function load(action:'directory'|'open'|'create'='directory',item?:Item,destination:Destination='project',activityId?:string,starter?:Starter){
   if(!ext||!revision||!supported)return;
   const current=locked.current;
   if(current&&(current==='create'||action!=='open'||current.id===item?.id&&current.destination===destination))return;
   const n=++sequence.current;
   if(action!=='directory'){
     locked.current=action==='create'?'create':{id:item!.id,destination};
     // Only modal operations block controls. Project selection leaves the sidebar interactive.
     wait(action==='create'||gallery);
   }
   try{
     const data=await window.desktop!.extensionPage!.workspace!({extensionId:ext,revision,action,
       scope:view?.scope,id:item?.id,...(action==='create'?{name:name.trim(),requestId:requestId.current,...(preset?{preset}:{})}:{})});
     if(n!==sequence.current)return;
     save({key,data});fail('');setRetryingKey(undefined);
     // Compare with the latest target, not the target captured by the interval closure.
     if(!data.opened)openPage(current=>current&&!data.projects.some(p=>p.hostId===current.projectId&&p.pageTitle)?undefined:current);
     if(data.opened){
       openPage(destination==='page'?{projectId:data.opened,activityId}:undefined);
       create(false);setGallery(false);setPage('project');
       if(destination==='task')newTask(data.opened,starter);else show(ext,data.opened);
     }
   }catch(e){if(n===sequence.current){
     if(action==='create')setFormError(alertText(e));
     else if(action==='directory'&&alertText(e)==='WORKSPACE_DIRECTORY_RETRYABLE'){
       // Keep the last good same-generation snapshot and the mounted page.
       // The resource service still checks every operation; cached UI grants nothing.
       setRetryingKey(key);
       fail(retryingText);
     }else{setRetryingKey(undefined);fail(alertText(e));setGallery(false);save(undefined);openPage(undefined)}
   }}finally{if(n===sequence.current){locked.current=null;wait(false)}}
 }
 useEffect(()=>{
   markChat(false);locked.current=null;wait(false);browse(undefined);openPage(undefined);create(false);setGallery(false);fail('');setRetryingKey(undefined);manage(undefined);inspect(undefined);setPage('overview');
   if(!ext||entry?.pageOnlyWorkspace)return;
   let pending=false;
   const poll=()=>{if(!pending){pending=true;void load().finally(()=>pending=false)}};
   poll();const timer=setInterval(poll,12000);
   let refresh:ReturnType<typeof setTimeout>;
   const off=window.desktop?.extensions?.onChanged?.(()=>{clearTimeout(refresh);refresh=setTimeout(poll,150)});
   return()=>{off?.();clearTimeout(refresh);sequence.current++;clearInterval(timer)};
 },[key]);
 useEffect(()=>{if(managing&&!managed)manage(undefined)},[managing,managed]);
 // A task can offer a link into its own provider, never an operation or an arbitrary URL.
 useEffect(()=>{
   if(!chat||!props.visible||!selected||!view||!ext||!runId||!spec)return;
   const handle=(event:Event)=>{
     const d=(event as CustomEvent).detail;
     if(!d||d.extensionId!==ext||d.scope!==view.scope||d.runId!==runId||locked.current)return;
     if(d.destination==='project'){
       const item=view.projects.find(p=>p.id===d.target);
       if(!item)return;
       void load('open',item);
     }else if(d.destination==='catalog'&&view.catalogTitle&&view.presets?.length&&spec.create)setGallery(true);
     else if(d.destination==='import'&&view.resources&&spec.resources)browse({mode:'import'});
     else return;
     event.preventDefault();
   };
   window.addEventListener('workspace:navigate',handle);
   return ()=>window.removeEventListener('workspace:navigate',handle);
 },[chat,props.visible,selected,view,ext,runId,spec]);
 if(!entry||!ext||!spec)return {count};
 const select=(page:Panel|{key:string;id:string})=>{cancelOpen();openPage(undefined);setPage(page);inspect(undefined);show(ext)};
 if(entry.pageOnlyWorkspace){
   const current=customPage??spec.views?.find(v=>v.type==='page');
   if(!current||current.type!=='page')return {count};
   const sidebar=<WorkspaceSidebar spec={spec} active={current.id} busy={false} running={0} pending={0}
     health={null} refresh={()=>{}} create={()=>{}} browse={()=>{}} projects={()=>null}
     select={v=>{if(v.type==='page')select({key,id:v.id})}}/>;
   const main=<ServiceAccess id={ext}><div className="provider-page">
     <header><strong>{current.title}</strong></header>
     <ExtensionSurface key={key+current.id} extensionId={ext} revision={revision} locale={props.locale}
       workspaceViewId={current.id} visible={props.visible} onSettings={props.settings}/>
   </div></ServiceAccess>;
   return {sidebar,main,count};
 }
 const createPreset=(id:string,title:string)=>{choose(id);rename(title);setFormError('');requestId.current=crypto.randomUUID();create(true)};
 const startCreate=()=>{cancelOpen();createPreset(view?.presets?.find(p=>!p.openOnly)?.id||'','')};
 const inScope=(t:NavTask)=>view?.projects.some(p=>p.hostId===t.projectId);
 const list=tasks.filter(t=>inScope(t)&&(panel!=='project'||t.projectId===projectId));
 const related=notices.filter(m=>m.taskTarget?.extensionId===ext&&list.some(t=>t.id===m.taskTarget?.runId));
 const pending=related.filter(m=>m.businessState==='pending');
 const pendingTasks=new Set(notices.filter(m=>m.businessState==='pending'&&m.taskTarget?.extensionId===ext).map(m=>m.taskTarget!.runId));
 const jobs=(view?.activity||[]).filter(j=>panel!=='project'||j.projectId===selected?.id);
 const currentJobs=view?.activity.filter(j=>['running','queued'].includes(j.state)).length;
 const status=!supported?'请重启宿主以加载扩展接口':directoryRetrying?retryingText:error?'无法连接':view?.status||'正在连接';
 const health=<span className="provider-health" data-ready={!error&&view?.state==='ready'}>{view?.state==='ready'&&!error?<CheckCircle2/>:<Activity/>}{status}</span>;
 const provider=view?.resources?spec.resources:undefined;
 const active=customPage?.id??(panel==='project'?undefined:spec.views?spec.views.find(v=>v.type===panel)?.id:panel);
 const sidebar=<WorkspaceSidebar spec={spec} directory={view} active={active} health={health} busy={busy}
   running={currentJobs||0} pending={count(ext)} refresh={()=>void load()} create={startCreate}
   catalog={view?.catalogTitle&&view.presets?.length?()=>{cancelOpen();setGallery(true)}:undefined}
   browse={mode=>{cancelOpen();browse({mode})}}
   select={v=>{if(v.type==='page')select({key,id:v.id});else if(v.type!=='projectPage')select(v.type)}}
   projects={label=>view?<ProviderProjects key={JSON.stringify([ext,view.scope])} directory={view} extensionId={ext} label={label}
    tasks={tasks.filter(inScope).map(task=>({...task,pending:pendingTasks.has(task.id)}))}
    selected={chat?runId||null:null} projectId={chat?'':projectId}
    openTask={t=>{cancelOpen();openTask(t)}} editTask={t=>{cancelOpen();props.editTask(t)}}
    open={(p,to)=>void load('open',p,to)} manage={id=>{cancelOpen();manage(id)}} create={startCreate}/>:<div className="flex-1"/>}/>;
 const taskList=<section><h2>{panel==='project'?'最近任务':'继续工作'}</h2>
  {list.slice(0,6).map(t=><button className="provider-line" key={t.id} onClick={()=>openTask(t)}><MessageSquare/><span>{t.title}</span><small>{when(Date.parse(t.updatedAt||t.createdAt))}</small><ChevronRight/></button>)}
  {!list.length&&!!view?.projects.length&&<p>{panel==='project'?'新建任务后，可以在这里继续上次的对话。':'选择左侧项目，即可发起第一条任务。'}</p>}</section>;
 const noticesBlock=pending.length>0&&<section><h2>需要处理</h2>{pending.map(m=><button className="provider-line" key={m.id} onClick={()=>window.dispatchEvent(new CustomEvent('workspace-notice',{detail:m.id}))}><TriangleAlert/><span>{m.title}<small>{m.body}</small></span><ArrowRight/></button>)}</section>;
 const displayPage=target&&target.projectId===selected?.hostId&&selected.pageTitle&&hasProjectPage;
 const surfaceVisible=props.visible&&!creating&&!gallery&&!resources&&!managing;
 const main=customPage?.type==='page'?<div className="provider-page">
  <header><strong>{customPage.title}</strong></header>
  <ExtensionSurface key={key} extensionId={ext} revision={revision} locale={props.locale}
    workspaceViewId={customPage.id} visible={surfaceVisible} onSettings={props.settings}/>
 </div>:displayPage?<div className="provider-page">
  <header><Button size="sm" variant="ghost" onClick={()=>openPage(undefined)}><Folder/>{selected.name}</Button><ChevronRight/><strong>{selected.pageTitle}</strong>{directoryRetrying&&<small role="status" className="min-w-0 truncate text-muted-foreground">{retryingText}</small>}
   {fromChat?<Button variant="outline" size="sm" className="ml-auto" onClick={()=>{markChat(false);openPage(undefined);props.showChatPage?.(false)}}>返回聊天</Button>:
    <Button variant="outline" size="sm" className="ml-auto" onClick={()=>openPage(undefined)}>返回项目</Button>}</header>
  <ExtensionSurface extensionId={ext} revision={revision} locale={props.locale} projectId={selected.hostId}
    workspaceViewId={projectPage?.id} workspaceTarget={target} visible={surfaceVisible} onSettings={props.settings}/>
 </div>:<div className="provider-main">
  <header><div><h1>{panel==='project'?selected?.name:panel==='activity'?spec.activity:spec.overview}</h1>
   <div className="provider-sub">{panel==='project'?selected?.description:panel==='activity'?'最近的活动记录':view?.template||health}</div></div>
   {panel==='overview'&&view?.template&&health}
   <Button size="icon-sm" variant="outline" aria-label="刷新" disabled={busy} onClick={()=>{reloadHome(n=>n+1);void load()}}><RefreshCw/></Button>
   {panel==='project'&&selected?.pageTitle&&hasProjectPage&&<Button size="sm" variant="outline" onClick={()=>openPage({projectId:selected.hostId})}><ChartNoAxesColumn/>{selected.pageTitle}</Button>}
   {panel==='project'&&selected&&!selected.hideResources&&provider&&<Button size="sm" variant="outline" onClick={()=>browse({mode:'browse',project:selected})}><Folder/>{provider.filesTitle}</Button>}
   {panel==='project'&&selected&&<Button size="sm" disabled={busy} onClick={()=>void load('open',selected,'task')}><Plus/>新建任务</Button>}
  </header>
  {(error&&!directoryRetrying)||!supported?<div role="alert"><p>{error||status}</p><Button variant="outline" onClick={props.settings}>扩展设置</Button></div>:!view?<div role="status" className="h-32 rounded-lg bg-muted" aria-label="正在加载"/>:<>
   {panel==='overview'&&view.metrics&&<div className="provider-metrics">{[...view.metrics,{label:'待处理',value:pending.length}].map(m=><div key={m.label}><span>{m.label}</span><strong>{m.value}</strong></div>)}</div>}
   {panel!=='activity'&&noticesBlock}
   {panel==='project'&&selected&&view.projectHome&&revision&&<ProviderProjectHome
    key={JSON.stringify([key,view.scope,selected.id,refreshId])} extensionId={ext} revision={revision}
    scope={view.scope} id={selected.id} busy={busy} start={starter=>void load('open',selected,'task',undefined,starter)}/>}
   {panel==='project'&&(!view.projectHome||list.length>0)&&taskList}
   {view.sections?.filter(s=>s.preset?panel==='project'&&selected?.preset===s.preset&&(!view.projectHome||s.items.some(i=>i.preview)):panel==='overview').map((s,index)=>
    <section key={index}><h2>{s.title}</h2>
     {s.items.map((item,n)=><details key={n} className="provider-resource">
      <summary className="provider-line"><span>{item.name}</span><ChevronRight/></summary>
      <div className="provider-resource-body"><p>{item.detail}</p>
       {item.preview&&<pre dir="ltr">{item.preview}</pre>}</div>
     </details>)}
    </section>)}

   {panel==='overview'&&!list.length&&view.projects.some(p=>!p.group)&&<section><h2>{spec.projects}</h2>{view.projects.filter(p=>!p.group).slice(0,5).map(p=>
     <button className="provider-line" key={p.id} onClick={()=>void load('open',p)}><Folder/><span>{p.name}<small>{p.description}</small></span><ArrowRight/></button>)}</section>}
   {panel==='overview'&&!!list.length&&taskList}
   <section>{panel!=='activity'&&<div className="provider-caption"><h2>{spec.activity}</h2>{panel==='overview'&&jobs.length>5&&<Button size="sm" variant="ghost" onClick={()=>select('activity')}>查看全部<ArrowRight/></Button>}</div>}
    {!jobs.length&&<p>暂时没有记录。</p>}
    {jobs.slice(0,panel==='overview'?5:100).map(j=>{
      const owner=view.projects.find(p=>p.id===j.projectId);
      const notice=related.find(m=>m.taskTarget?.eventId===j.id&&m.taskTarget.projectId===view.projects.find(p=>p.id===j.projectId)?.hostId);
      return <div key={j.id}><button className="provider-line" aria-expanded={detail===j.id} onClick={()=>inspect(detail===j.id?undefined:j.id)}>
       <span>{j.name}<small>{view.projects.find(p=>p.id===j.projectId)?.name}</small></span>
       <small>{when(j.time)}</small><b data-state={j.state}>{j.status}</b><ChevronRight className={detail===j.id?'rotate-90':''}/></button>
       {detail===j.id&&<div className="provider-detail"><span>{j.detail||j.status}</span>{owner?.pageTitle&&hasProjectPage&&j.state==='done'&&<Button variant="outline" size="sm" onClick={()=>void load('open',owner,'page',j.id)}>{owner.pageTitle}</Button>}{notice&&<Button variant="outline" size="sm" onClick={()=>window.dispatchEvent(new CustomEvent('workspace-notice',{detail:notice.id}))}>打开任务</Button>}</div>}
      </div>})}
   </section>
   {!view.projects.length&&<p>当前账号暂无可用项目。{view.canCreate?'使用左侧加号开始创建。':'请联系管理员授予访问权限。'}</p>}
  </>}
 </div>;
 const visitManaged=(to:Destination)=>{if(managed){manage(undefined);void load('open',managed,to)}};
 const dialog=managed?<ManagementDialog title="管理项目" busy={busy} close={()=>manage(undefined)}>
   <div className="grid gap-1 [overflow-wrap:anywhere]">
     <strong>{managed.name}</strong>
     {managed.description&&<p className="text-sm text-muted-foreground">{managed.description}</p>}
   </div>
   <div className="grid gap-1">
     <Button variant="ghost" className="justify-start" onClick={()=>visitManaged('project')}><Folder/>打开项目</Button>
     {managed.pageTitle&&hasProjectPage&&<Button variant="ghost" className="justify-start" onClick={()=>visitManaged('page')}><ChartNoAxesColumn/>{managed.pageTitle}</Button>}
     {provider&&!managed.hideResources&&<Button variant="ghost" className="justify-start" onClick={()=>{manage(undefined);browse({mode:'browse',project:managed})}}><Folder/>{provider.filesTitle}</Button>}
     <Button variant="ghost" className="justify-start" onClick={()=>visitManaged('task')}><Plus/>新建任务</Button>
   </div>
 </ManagementDialog>:resources&&provider&&view&&revision?<WorkspaceResources key={key+view.scope} {...resources} spec={provider} extensionId={ext} revision={revision} scope={view.scope}
   close={()=>browse(undefined)} opened={data=>{sequence.current++;reloadHome(n=>n+1);save({key,data});openPage(undefined);browse(undefined);fail('');setPage('project');show(ext,data.opened)}}/>:gallery&&!creating&&view?.catalogTitle?<ManagementDialog wide title={view.catalogTitle} busy={busy} close={()=>setGallery(false)}>
    <ProviderCatalog view={view} busy={busy} open={item=>void load('open',item)} create={createPreset}/>
   </ManagementDialog>:creating&&<ManagementDialog title={spec.createTitle||'新建项目'} close={()=>create(false)} busy={busy}>
  <form className="grid gap-4" onSubmit={e=>{e.preventDefault();void load('create')}}>
   <label className="grid gap-2 text-sm">{spec.nameLabel}<Input autoFocus disabled={busy} required maxLength={80} value={name} onChange={e=>{rename(e.target.value);setFormError('');requestId.current=crypto.randomUUID()}}/></label>
   {view?.presets&&<label className="grid gap-2 text-sm">{view.presetLabel}
    <NativeSelect disabled={busy||gallery} value={preset} onChange={e=>{choose(e.target.value);requestId.current=crypto.randomUUID();setFormError('')}}>
      {view.presets.filter(p=>!p.openOnly).map(p=><NativeSelectOption value={p.id} key={p.id}>{p.name}</NativeSelectOption>)}
    </NativeSelect>
    <small className="text-sm text-muted-foreground">{view.presets.find(p=>p.id===preset)?.description}</small>
   </label>}
   {!view?.presets&&view?.template&&<p className="text-sm text-muted-foreground">{view.template}</p>}
   {formError&&<p className="text-sm text-destructive" role="alert">{formError}</p>}
   <div className="flex justify-end gap-2"><Button type="button" variant="outline" disabled={busy} onClick={()=>create(false)}>{gallery?'返回示例库':'取消'}</Button><Button type="submit" disabled={busy||!name.trim()}>{busy?'创建中…':'创建并打开'}</Button></div>
  </form>
 </ManagementDialog>;
 const originId=props.origin?.extensionId===ext?props.origin.id:undefined;
 const activityId=notices.find(n=>n.taskTarget?.extensionId===ext&&n.taskTarget.projectId===projectId&&n.taskTarget.runId===runId)?.taskTarget?.eventId||originId;
 const bar=<div className="provider-bar"><Button variant="ghost" size="sm" disabled={!selected} onClick={()=>selected&&void load('open',selected)}><Folder/><span className="truncate">{selected?.name||'当前项目'}</span></Button>{health}
   {selected&&view&&revision&&spec.capabilityProtocol&&<WorkspaceAccess key={JSON.stringify([key,projectId,runId,view.state,directoryRetrying?'':error,selected.accessLabel,selected.availableCapabilities,view.account])} entry={entry} scope={view.scope} project={selected} expert={props.expert}/>}
   <Button variant="ghost" size="sm" onClick={()=>select('activity')}>{spec.activity}</Button>
   {selected?.pageTitle&&hasProjectPage&&<Button size="sm" variant="outline" onClick={()=>{
     openPage({projectId,activityId,originId});show(ext,projectId);
   }}><ChartNoAxesColumn/>{selected.pageTitle}</Button>}
 </div>;
 const composerView=chat&&selected?.pageTitle&&hasProjectPage&&projectPage&&spec.composer?.openView===projectPage.id&&props.showChatPage
  ?{title:selected.pageTitle,open:()=>{markChat(true);openPage({projectId,activityId,originId});props.showChatPage?.(true);}}:undefined;
 return {sidebar,main,dialog,bar,count,composerView};
}
