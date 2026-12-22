import {useEffect,useState} from 'react';
import {ArrowRight, BookOpen, Folder, Plus, RefreshCw} from 'lucide-react';
import {Button} from './components/ui/button';
import {Skeleton} from './components/ui/skeleton';
import type {ProviderDirectory} from './types';
import type {WorkspaceProjectHome} from '../packages/extension-sdk/contracts';

export type Starter=WorkspaceProjectHome['tasks'][number];
export function ProviderProjectHome({extensionId,revision,scope,id,busy,start}:{
 extensionId:string;revision:string;scope:string;id:string;busy:boolean;start:(task:Starter)=>void;
}){
 const [data,set]=useState<WorkspaceProjectHome>();
 const [failed,fail]=useState(false);
 const [attempt,retry]=useState(0);
 useEffect(()=>{
   let alive=true;
   fail(false);
   void window.desktop!.extensionPage!.workspace!({extensionId,revision,scope,id,action:'home'})
    .then(r=>{if(alive){if(r.home)set(r.home);else fail(true)}})
    .catch(()=>{if(alive)fail(true)});
   return ()=>{alive=false};
 },[extensionId,revision,scope,id,attempt]);
 if(failed)return <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
   暂时无法读取项目详情，请检查连接或访问权限。
   <Button variant="outline" size="sm" onClick={()=>retry(n=>n+1)}><RefreshCw/>重新加载</Button></div>;
 if(!data)return <div role="status" aria-label="读取项目详情" className="grid gap-3 py-2">
  <Skeleton className="h-5 w-2/3"/><Skeleton className="h-5 w-1/2"/><Skeleton className="h-24 w-full"/></div>;
 return <>
  <dl className="provider-facts">
   {data.facts.map(({label,value},i)=><div key={i}><dt>{label}</dt><dd>{value}</dd></div>)}
  </dl>
  {data.note&&<p className="provider-note">{data.note}</p>}
  {!!data.tasks.length&&<section>
   <div className="flex items-baseline flex-wrap gap-x-3"><h2>推荐任务</h2><small>选中后填入对话，可编辑后发送</small></div>
   {data.tasks.map((task,i)=><Button key={i} variant="ghost" disabled={busy} className="provider-starter h-auto py-3 gap-4 justify-start text-left" onClick={()=>start(task)}>
    <span>{task.title}<small>{task.description}</small></span><ArrowRight/>
   </Button>)}
  </section>}
 </>;
}

export function ProviderCatalog({view,open,create,busy}:{
 view:ProviderDirectory;open:(project:ProviderDirectory['projects'][number])=>void;
 create:(id:string,name:string)=>void;busy:boolean;
}){
 return <div className="provider-catalog">
  <p className="text-sm text-muted-foreground mb-3">已有的项目可直接打开。创建前可以修改名称。</p>
  {view.presets?.map(p=>{
   const existing=view.projects.find(x=>x.id===p.target);
   return <Button key={p.id} variant="ghost" disabled={busy||(!existing&&!view.canCreate)}
    className="provider-starter h-auto py-3 gap-4 justify-start text-left" onClick={()=>existing?open(existing):create(p.id,p.name)}>
    {existing?<Folder/>:<BookOpen/>}
    <span>{p.name}<small>{p.description}</small>{existing&&existing.name!==p.name&&<small>已关联「{existing.name}」</small>}</span>
    <span className="inline-flex items-center gap-1 text-sm">{existing?'打开':view.canCreate?'创建':'暂不可创建'}{existing?<ArrowRight/>:view.canCreate?<Plus/>:null}</span>
   </Button>;
  })}
 </div>;
}
