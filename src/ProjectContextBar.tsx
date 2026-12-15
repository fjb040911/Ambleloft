import {useEffect,useId,useState,type ReactNode,type ComponentProps} from 'react';
import {ChevronDown,RefreshCw} from 'lucide-react';
import SshProjectStatus from './SshProjectStatus';
import {ActivityDialog,BindingDialog,request,type Entry} from './ProjectResources';
import {Button} from './components/ui/button';
import {Badge} from './components/ui/badge';
import {t} from './i18n';
import type {ContextResult,AgentRun} from './types';

type Props=Omit<ComponentProps<typeof SshProjectStatus>,'render'>&{
 entries:Entry[];run?:AgentRun;open(id:string):void;newTask(id:string):void;
};

function useSources(entries:Entry[],projectId:string,run?:AgentRun){
 const [records,setRecords]=useState<Record<string,{runId?:string;data:ContextResult}>>({});
 const providers=entries.filter(e=>e.projectContext&&e.home?.available!==false&&e.active);
 const signature=JSON.stringify(providers.map(e=>[e.manifest.id,e.active,e.generation]));
 const runId=run?.id;
 const key=(e:Entry)=>JSON.stringify([projectId,e.manifest.id,e.active,e.generation]);
 const surfaces=JSON.stringify(run?.taskApps?.map(a=>[a.id,a.extensionId]));
 useEffect(()=>{
   if(!providers.length||!window.desktop?.extensionPage?.projectContext)return;
   let live=true;
   const hidden=new Set<string>();
   setRecords(prev=>Object.fromEntries(providers.filter(e=>prev[key(e)]).map(e=>[key(e),prev[key(e)]])));
   const requests=new Map<string,number>();
   const load=(event?:Event,periodic=false)=>{
     const source=(event as CustomEvent)?.detail;
     for(const item of providers){
       const id=item.manifest.id;
       if(periodic&&hidden.has(id))continue;
       if(source?.extensionId&&source.extensionId!==id)continue;
       if(source?.projectId&&source.projectId!==projectId)continue;
       if(event?.type==='task-surface:changed'&&!source?.sessionId)continue;
       const seq=(requests.get(id)||0)+1;requests.set(id,seq);
       const inspect=run?.taskApps?.some(a=>a.extensionId===id);
       void request(item,'status',{projectId,runId,inspect}).then(value=>{
         if(!live||seq!==requests.get(id))return;
         if(value.hidden)hidden.add(id);else hidden.delete(id);
         setRecords(prev=>({...prev,[key(item)]:{runId,data:value}}));
       }).catch(()=>{
         if(!live||seq!==requests.get(id))return;
         setRecords(prev=>{
           const record=prev[key(item)];
           if(!inspect&&(!record||record.data.hidden))return prev;
           return {...prev,[key(item)]:{runId,data:{state:'error',status:t('无法读取状态')}}};
         });
       });
     }
   };
   load();
   const timer=window.setInterval(()=>{if(document.visibilityState==='visible')load(undefined,true)},15000);
   const events=['focus','task-surface:changed','project-context:changed'];
   events.forEach(e=>window.addEventListener(e,load));
   return ()=>{live=false;clearInterval(timer);events.forEach(e=>window.removeEventListener(e,load))};
 },[signature,projectId,runId,surfaces]);
 return providers.flatMap(item=>{
   const record=records[key(item)];
   if(!record||record.data.hidden)return [];
   // Preserve the strip across the draft → run transition without displaying a previous task's resource.
   const data:ContextResult=record.runId===runId?record.data:{state:'idle',status:t('正在加载…')};
   return [{item,data}];
 });
}

export default function ProjectContextBar({entries,run,open,newTask,...ssh}:Props){
 const {project,collapsible}=ssh;
 const sources=useSources(entries,project.id,run);
 const detailsId=useId();
 const pref='amble.project-details.'+project.id;
 const [show,setShow]=useState(()=>{try{return (localStorage.getItem(pref)??localStorage.getItem('amble.ssh-details.'+project.id))==='expanded'}catch{return false}});
 const expanded=!collapsible||show;
 const toggle=()=>{setShow(!show);try{localStorage.setItem(pref,show?'collapsed':'expanded')}catch{/* session only */}};
 const [panel,setPanel]=useState<{id:string;mode:'link'|'activity'}>();
 const selected=sources.find(s=>s.item.manifest.id===panel?.id)?.item;
 const close=()=>setPanel(undefined);
 const strip=(remote?:{summary:ReactNode;body:ReactNode;state:string})=>{
   if(!remote&&!sources.length)return null;
   const label=sources.length?t(expanded?'收起项目详情':'展开项目详情'):t(expanded?'收起 SSH 连接详情':'展开 SSH 连接详情');
   return <section className="ssh-status" data-collapsible={collapsible} data-expanded={expanded} data-state={remote?.state} aria-label={t(sources.length?'项目上下文':'SSH 连接')}>
    {collapsible&&<button type="button" className="ssh-status-summary" aria-expanded={expanded} aria-controls={detailsId} aria-label={label} onClick={toggle}>
      {remote?.summary}
      {sources.map(({item,data})=><span key={item.manifest.id} className="context-summary" data-level={data.state}>
       <span className="context-dot"/><strong>{item.projectContext!.title}</strong>
       {data.summary&&<span className="ssh-summary-address" title={data.summary}>{data.summary}</span>}
       <span className="context-label">{data.status}</span>
       {data.secondary&&<span className="ssh-summary-path">{data.secondary}</span>}
      </span>)}
      <span className="ssh-summary-toggle">{t(expanded?'收起':'详情')}<ChevronDown size={14}/></span>
    </button>}
    <div id={detailsId} hidden={!expanded} className="context-details">
     {remote?.body}
     {sources.map(({item,data})=>{
       const spec=item.projectContext!,id=item.manifest.id;
       return <div key={id} className="ssh-status-body" data-level={data.state}>
        <div className="ssh-status-main">
         <div className="ssh-status-identity"><span className="context-dot"/><strong title={data.summary}>{spec.title} · {data.summary||spec.resource}</strong>
          <Badge variant="secondary">{data.status}</Badge></div>
         <div className="ssh-status-address">{data.details?.map(([name,value],i)=><span title={value} key={i}>{name} · {value}</span>)}</div>
         {data.help&&<p className="ssh-status-help">{data.help}</p>}
        </div>
        <div className="ssh-status-actions">
         {data.history&&<Button size="sm" onClick={()=>newTask(project.id)}>{t('新建任务')}</Button>}
         <Button size="sm" variant="outline" onClick={()=>open(id)}>{t('打开工作台')}</Button>
         {(data.activity||data.activityNote)&&<Button size="sm" variant="outline" onClick={()=>setPanel({id,mode:'activity'})}>{spec.activity}</Button>}
         {data.bindingVersion?<Button size="sm" variant="ghost" onClick={()=>setPanel({id,mode:'link'})}>{t('管理关联')}</Button>:
          <Button size="sm" variant="ghost" onClick={()=>window.dispatchEvent(new Event('project-context:changed'))}><RefreshCw/>{t('重试')}</Button>}
        </div>
       </div>;
     })}
    </div>
    {selected&&panel?.mode==='link'&&<BindingDialog item={selected} projects={[project]} projectId={project.id} close={close}
     changed={()=>window.dispatchEvent(new CustomEvent('task-surface:changed',{detail:{runId:run?.id,extensionId:selected.manifest.id}}))}/>}
    {selected&&panel?.mode==='activity'&&<ActivityDialog item={selected} projectId={project.id} runId={run?.id} close={close}/>}
   </section>;
 };
 return project.type==='ssh'?<SshProjectStatus {...ssh} render={strip}/>:strip();
}
