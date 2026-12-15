import {useEffect,useState} from 'react';
import {Plus,RefreshCw,Link2,Cloud,FolderOpen,Ellipsis,ArrowUpRight,History,Search,CloudOff,
 ListChecks,Settings2,ChevronDown,Unlink2,Check,AlertTriangle,Server,FolderPlus} from 'lucide-react';
import ManagementDialog from './ManagementDialog';
import {Button} from './components/ui/button';
import {Badge} from './components/ui/badge';
import {Input} from './components/ui/input';
import {Skeleton} from './components/ui/skeleton';
import {DropdownMenu,DropdownMenuContent,DropdownMenuItem,DropdownMenuTrigger} from './components/ui/dropdown-menu';
import type {NavTask} from './WorkspaceNavigation';
import './project-resources.css';
import {Field,FieldLabel} from './components/ui/field';
import {NativeSelect,NativeSelectOption} from './components/ui/native-select';
import {t} from './i18n';
import type {Project,ProjectResource,ContextRequest,ContextResult,ExtensionSnapshot} from './types';

export type Entry=ExtensionSnapshot['installed'][number];
export type ResourceNavigation={
 tasks:NavTask[];openTask(task:NavTask):void;
 openProject(id:string):void;newTask(id:string):void;createProject(name:string,created:(id:string)=>void):void;
};
export async function request(item:Entry,action:ContextRequest['action'],args:Partial<Omit<ContextRequest,'extensionId'|'revision'|'action'>>={}){
 const api=window.desktop?.extensionPage?.projectContext;
 if(!api||!item.active)throw Error('UNAVAILABLE');
 return api({...args,extensionId:item.manifest.id,revision:item.active,action});
}
const failed=():ContextResult=>({state:'error',status:t('暂时无法读取扩展。'),help:t('请检查扩展设置后重试。')});

type Picker={projectId?:string;resource?:ProjectResource};
function Retry({reload}:{reload:()=>void}){
 return <Button variant="outline" size="sm" onClick={reload}><RefreshCw/>{t('重试')}</Button>;
}
export function BindingDialog({item,projects,projectId,resource,close,changed}:Picker&{
 item:Entry;projects:Project[];close():void;changed?(name:string):void;
}){
 const spec=item.projectContext!;
 const [local,setLocal]=useState(projectId||''),[target,setTarget]=useState(resource?.id||'');
 const [catalog,setCatalog]=useState<ContextResult>(),[status,setStatus]=useState<ContextResult>();
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[version,reload]=useState(0);
 useEffect(()=>{
   let live=true;
   request(item,'directory').then(r=>{if(live)setCatalog(r)}).catch(()=>{if(live)setCatalog(failed())});
   return ()=>{live=false};
 },[item.active,version]);
 useEffect(()=>{
   let live=true;
   if(local)request(item,'status',{projectId:local,inspect:true}).then(r=>{if(live)setStatus(r)}).catch(()=>{if(live)setStatus(failed())});
   return ()=>{live=false};
 },[item.active,local,version]);
 const project=projects.find(p=>p.id===local);
 const choice=catalog?.resources?.find(r=>r.id===target);
 const missing=!!resource&&!!catalog&&!choice;
 const same=!!choice&&choice.id===status?.current;
 const blocked=catalog&&!catalog.resources||status&&!status.bindingVersion||missing;
 const retry=()=>{setStatus(undefined);setCatalog(undefined);reload(v=>v+1)};
 const save=async(action:'link'|'unlink')=>{
   if(!project||!status?.bindingVersion||busy||blocked)return;
   setBusy(true);setError('');
   try{
     await request(item,action,{projectId:local,bindingVersion:status.bindingVersion,...(action==='link'?{targetProject:choice?.choice}:{})});
     window.dispatchEvent(new CustomEvent('project-context:changed',{detail:{projectId:local,extensionId:item.manifest.id}}));
     changed?.(action==='unlink'?project.name+' '+t('已解绑'):project.name+' '+t('已关联')+' '+choice?.name);
     close();
   }catch(e){
     if(!String(e).includes('CANCELLED')){
       setError(t('关联或权限可能已变更，请核对后重试。'));
       retry();
     }
   }finally{setBusy(false)}
 };
 const fixed=(name:string,meta?:string)=><div className="resource-fixed"><strong>{name}</strong>{meta&&<span>{meta}</span>}</div>;
 return <ManagementDialog title={spec.title+' · '+t(resource?'关联项目':'管理关联')} busy={busy} close={close} className="resource-dialog">
  <div className="flex flex-col gap-5 text-sm">
   <Field><FieldLabel htmlFor={projectId?undefined:'local-target'}>Ambleloft {t('项目')}</FieldLabel>
    {projectId?fixed(project?.name||t('项目已移除'),project?.path):
     <NativeSelect className="w-full" id="local-target" value={local} disabled={busy} onChange={e=>{setStatus(undefined);setError('');setLocal(e.target.value)}}>
      <NativeSelectOption value="" disabled>{t('选择项目')}</NativeSelectOption>
      {projects.map(p=><NativeSelectOption key={p.id} value={p.id}>{p.name} · {p.path}</NativeSelectOption>)}
     </NativeSelect>}
    {local&&<p className="resource-meta" aria-live="polite">{t('当前关联')}　{status?.currentName||status?.status||t('正在加载…')}</p>}
   </Field>
   <Field><FieldLabel htmlFor={resource?undefined:'resource-target'}>{spec.resource}</FieldLabel>
    {resource?fixed(resource.name,resource.id):
     <NativeSelect className="w-full" id="resource-target" value={target} disabled={busy||!catalog?.resources?.length} onChange={e=>{setError('');setTarget(e.target.value)}}>
      <NativeSelectOption value="" disabled>{catalog?.resources?.length===0?t('暂无可用资源'):t('请选择')+spec.resource}</NativeSelectOption>
      {catalog?.resources?.map(r=><NativeSelectOption key={r.id} value={r.id} disabled={r.id===status?.current}>{r.choice}{r.id===status?.current?' ('+t('当前关联')+')':''}</NativeSelectOption>)}
     </NativeSelect>}
   </Field>
   {blocked?<div className="resource-message" role="alert">{catalog?.help||status?.help||t('资源已不可用，请刷新后重试。')}<Retry reload={retry}/></div>:
    <div className="resource-message" role="status">
     {same?<><Check/>{t('已关联此资源，无需重复操作。')}</>:
       <>{status?.linked&&choice?<AlertTriangle/>:<Link2/>}{status?.linked?status.notice:t('关联后，新任务将自动使用所选')+spec.resource+'。'}</>}
    </div>}
   {error&&<p role="alert" className="text-destructive">{error}</p>}
   <div className="flex flex-wrap items-center justify-end gap-2">
    {status?.linked&&!resource&&<Button variant="ghost" className="mr-auto text-destructive" disabled={busy||!!blocked||!project} onClick={()=>void save('unlink')}><Unlink2/>{t('解绑')}</Button>}
    <Button variant="outline" disabled={busy} onClick={close}>{t('取消')}</Button>
    <Button disabled={busy||!!blocked||!project||!status?.bindingVersion||!choice||same} onClick={()=>void save('link')}>{t(busy?'等待确认…':status?.linked?'重新关联':'关联项目')}</Button>
   </div>
  </div>
 </ManagementDialog>;
}

export function ActivityDialog({item,projectId,runId,close}:{item:Entry;projectId:string;runId?:string;close():void}){
 const [data,setData]=useState<ContextResult>(),[seq,refresh]=useState(0),[busy,setBusy]=useState(true);
 useEffect(()=>{
   let live=true;
   const load=async()=>{
     setBusy(true);
     try{const result=await request(item,'status',{projectId,runId,inspect:true});if(live)setData(result)}
     catch{if(live)setData(failed())}
     finally{if(live)setBusy(false)}
   };
   void load();
   return ()=>{live=false};
 },[item.active,projectId,runId,seq]);
 return <ManagementDialog title={item.projectContext!.activity} busy={false} close={close} className="resource-dialog">
   <div className="flex items-center justify-between gap-2"><strong className="break-all">{data?.summary||data?.status}</strong>
    <Button variant="ghost" size="sm" disabled={busy} onClick={()=>refresh(v=>v+1)}><RefreshCw/>{t(busy?'刷新中…':'刷新')}</Button>
   </div>
   <div className="resource-log" aria-busy={busy}>
    {!data?<Skeleton className="h-24"/>:data.activity?.length?data.activity.map((a,i)=><div className="resource-record" key={i}>
      <div>{a.name}<time className="resource-meta">{new Date(a.time).toLocaleString()}</time></div>
      <Badge variant="secondary">{a.status}</Badge>
    </div>):<div className="resource-empty"><ListChecks/><p>{data.activityNote||data.help||t('暂无记录')}</p></div>}
   </div>
 </ManagementDialog>;
}

type Filter='all'|'linked'|'unlinked';
export default function ProjectResources({item,projects,tasks,openTask,openProject,newTask,createProject,advanced,settings}:ResourceNavigation&{
 item:Entry;projects:Project[];advanced(id:string):void;settings():void;
}){
 const spec=item.projectContext!;
 const [data,setData]=useState<ContextResult>(),[version,refresh]=useState(0);
 const [picker,setPicker]=useState<Picker>(),[activity,setActivity]=useState('');
 const [error,setError]=useState(''),[notice,setNotice]=useState('');
 const [query,setQuery]=useState(''),[filter,setFilter]=useState<Filter>('all');
 const [loading,setLoading]=useState(true),[opening,setOpening]=useState('');
 useEffect(()=>{
   let live=true,seq=0;
   const load=async()=>{
     const id=++seq;
     setLoading(true);
     try{const result=await request(item,'directory');if(live&&seq===id)setData(result)}
     catch{if(live&&seq===id)setData(failed())}
     finally{if(live&&seq===id)setLoading(false)}
   };
   void load();window.addEventListener('project-context:changed',load);
   return ()=>{live=false;window.removeEventListener('project-context:changed',load)};
 },[item.active,version,projects.length]);
 useEffect(()=>{
   if(!notice)return;
   const timer=setTimeout(()=>setNotice(''),4000);
   return ()=>clearTimeout(timer);
 },[notice]);
 const open=async(id:string)=>{
   if(opening)return;
   setOpening(id);setError('');
   try{await request(item,'open',{projectId:id});advanced(id)}
   catch{setError(t('无法打开页面，请刷新后重试。'))}
   finally{setOpening('')}
 };
 const linked=new Map<string|null,Project[]>();
 const byId=new Map(projects.map(p=>[p.id,p]));
 for(const link of data?.links||[]){
   const project=byId.get(link.projectId);
   if(project)linked.set(link.resourceId,[...(linked.get(link.resourceId)||[]),project]);
 }
 const recent=new Map<string,NavTask>();
 for(const task of tasks)if(task.projectId&&!recent.has(task.projectId))recent.set(task.projectId,task);
 const all=data?.resources||[];
 const count=all.filter(r=>linked.has(r.id)).length;
 const groups:[Filter,string,number][]=[['all',t('全部'),all.length],['linked',t('已关联'),count],['unlinked',t('未关联'),all.length-count]];
 const search=query.trim().toLocaleLowerCase();
 const matches=(values:string[])=>!search||values.some(s=>s.toLocaleLowerCase().includes(search));
 const visible=all.filter(r=>(filter==='all'||linked.has(r.id)===(filter==='linked'))&&matches([r.name,r.id,...(linked.get(r.id)||[]).map(p=>p.name)]));
 const lost=linked.get(null)?.filter(p=>matches([p.name]))||[];
 const clear=()=>{setQuery('');setFilter('all')};
 const create=(resource:ProjectResource)=>createProject(resource.name,projectId=>setPicker({projectId,resource}));
 const row=(project:Project)=>{
   const {id,name,path}=project;
   const task=recent.get(id);
   const Icon=project.type==='ssh'?Server:FolderOpen;
   return <div className="resource-project" key={id}>
    <div className="resource-project-main">
     <button type="button" className="resource-jump" aria-label={t('进入项目')+' '+name} title={path} onClick={()=>openProject(id)}>
      <Icon/><strong>{name}</strong><ArrowUpRight/>
     </button>
     {task?<button type="button" className="resource-resume" title={t('打开项目最近的任务，保留原有关联')+' · '+task.title} onClick={()=>openTask(task)}>
      <History/><span>{t(task.draft?'继续草稿':'最近任务')}</span><span>{task.title}</span>
     </button>:<span className="resource-path" title={path}>{path}</span>}
    </div>
    <div className="resource-actions">
     <Button variant="outline" size="sm" disabled={!!opening} onClick={()=>void open(id)}>{opening===id?t('打开中…'):spec.page}</Button>
     <Button size="sm" onClick={()=>newTask(id)}><Plus/>{t('新建任务')}</Button>
     <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={name+' '+t('更多操作')}/>}>
       <Ellipsis/>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
       <DropdownMenuItem onClick={()=>openProject(id)}><FolderOpen/>{t('进入项目')}</DropdownMenuItem>
       <DropdownMenuItem onClick={()=>setPicker({projectId:id})}><Settings2/>{t('管理关联')}</DropdownMenuItem>
      </DropdownMenuContent>
     </DropdownMenu>
    </div>
   </div>;
 };
 const add=(resource:ProjectResource,bound:boolean)=>{
   if(!projects.length)return <Button size="sm" onClick={()=>create(resource)}><FolderPlus/>{t('创建项目并关联')}</Button>;
   return <DropdownMenu>
    <DropdownMenuTrigger render={<Button size="sm" variant="outline"/>}><Link2/>{t(bound?'关联更多项目':'关联项目')}<ChevronDown/></DropdownMenuTrigger>
    <DropdownMenuContent align="end">
     <DropdownMenuItem onClick={()=>setPicker({resource})}><Link2/>{t('关联已有项目')}</DropdownMenuItem>
     <DropdownMenuItem onClick={()=>create(resource)}><FolderPlus/>{t('创建项目并关联')}</DropdownMenuItem>
    </DropdownMenuContent>
   </DropdownMenu>;
 };
 return <div data-project-resources>
  <div className="resource-shell">
   <header className="resource-title">
    <h1>{spec.resource}</h1>
    {notice&&<span className="resource-feedback" role="status"><Check/>{notice}</span>}
    <Button size="sm" variant="ghost" disabled={loading} onClick={()=>{setError('');refresh(v=>v+1)}}><RefreshCw/>{t(loading?'刷新中…':'刷新')}</Button>
   </header>
   {error&&<p role="alert">{error}</p>}
   <div aria-busy={loading}>
    {!data?<div className="grid gap-4" role="status"><span className="sr-only">{t('正在加载…')}</span>
      <Skeleton className="h-8 w-56"/><Skeleton className="h-36"/><Skeleton className="h-20"/></div>:
     !all.length?<div className="resource-empty" role={data.help?'alert':'status'}>
       <CloudOff/><strong>{data.status||t('暂无可用资源')}</strong><p>{data.help||t('请检查当前账号的访问权限。')}</p>
       <Button variant="outline" onClick={settings}><Settings2/>{t('设置与权限')}</Button>
     </div>:<>
      <div className="resource-tools">
       <div role="group" aria-label={t('关联状态')}>{groups.map(([id,label,total])=>
        <Button key={id} size="sm" variant="ghost" className="gap-2 px-3 text-[13px] transition-none motion-reduce:transition-none" aria-pressed={filter===id} onClick={()=>setFilter(id)}>{label}<span>{total}</span></Button>)}</div>
       <div className="resource-search"><Search/>
        <Input className="pl-9" type="search" aria-label={t('搜索资源或项目')} placeholder={t('搜索名称、ID 或项目')} value={query} onChange={e=>setQuery(e.target.value)}/>
       </div>
      </div>
      {visible.map(r=>{
       const locals=linked.get(r.id)||[];
       return <section className="resource-group" key={r.id} data-resource={r.id} aria-label={r.name}>
        <div className="resource-heading">
         <div className="resource-name"><Cloud aria-hidden="true"/><div><h2 title={r.name}>{r.name}</h2><code title={r.id}>{r.id}</code></div></div>
         <div className="resource-actions">
          {!!locals.length&&<Button size="sm" variant="ghost" onClick={()=>setActivity(locals[0].id)}><ListChecks/>{spec.activity}</Button>}
          {add(r,!!locals.length)}
         </div>
        </div>
        {locals.length?locals.map(row):<p className="resource-help">{t('关联 Ambleloft 项目后，新任务将自动使用此')}{spec.resource}。</p>}
       </section>;
      })}
      {!visible.length&&<div className="resource-empty" role="status">
       <Search/><strong>{t('没有匹配的结果')}</strong><Button variant="outline" onClick={clear}>{t('清除筛选')}</Button>
      </div>}
     </>}
    {!!lost.length&&<section className="resource-unavailable"><h2><AlertTriangle/>{t('原关联已不可用')}</h2>
     {lost.map(p=><div key={p.id}><strong>{p.name}</strong>
      <Button variant="outline" size="sm" onClick={()=>setPicker({projectId:p.id})}>{t('管理关联')}</Button></div>)}
    </section>}
   </div>
   <span className="sr-only" aria-live="polite">{data?.resources&&t('匹配数量')+' '+visible.length}</span>
  </div>
  {picker&&<BindingDialog item={item} projects={projects} {...picker} close={()=>setPicker(undefined)} changed={value=>{setNotice(value);clear()}}/>}
  {activity&&<ActivityDialog item={item} projectId={activity} close={()=>setActivity('')}/>}
 </div>;
}
