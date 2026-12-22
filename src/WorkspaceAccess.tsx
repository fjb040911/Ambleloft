import {useEffect,useState} from 'react';
import {Check,ChevronDown,ShieldCheck} from 'lucide-react';
import {Button} from './components/ui/button';
import {Popover,PopoverContent,PopoverDescription,PopoverTitle,PopoverTrigger} from './components/ui/popover';
import {t} from './i18n';
import {projectCapabilities} from './ProjectSkills';
import type {AgentRun,ExtensionSnapshot,ProviderDirectory,WorkspaceExpertChoice} from './types';

type Entry=ExtensionSnapshot['installed'][number];
type Project=ProviderDirectory['projects'][number];

export type AccessExpert={choice:WorkspaceExpertChoice;title?:string;locked?:AgentRun['expertActivity']};

// Read through the host's operation filter. Directory declarations alone are not grants.
export function WorkspaceAccess({entry,project,scope,expert}:{
 entry:Entry;project:Project;scope:string;expert?:AccessExpert;
}){
 const [open,setOpen]=useState(false);
 const [result,setResult]=useState<{account?:string;access?:string;ids:string[];data:ProviderDirectory['compatibility']}|null>();
 const [epoch,retry]=useState(0);
 const {id,hostId}=project,extensionId=entry.manifest.id,revision=entry.active;
 useEffect(()=>{
  if(!open||!revision)return;
  let live=true;
  const load=async()=>{
   const view=await window.desktop?.extensionPage?.workspace?.({extensionId,revision,scope,id,action:'compatibility'});
   const current=view?.projects.find(p=>p.hostId===hostId&&p.id===id);
   const data=view?.compatibility;
   if(!current||view?.scope!==scope||view.state!=='ready'||data?.projectId!==hostId||data.revision!==revision||!data.available){
    if(live)setResult(null);
    return;
   }
   if(live)setResult({account:view.account,access:current.accessLabel,ids:data.available,data});
  };
  void load().catch(()=>{if(live)setResult(null)});
  return ()=>{live=false};
 },[open,epoch,extensionId,revision,scope,id,hostId]);
 const choice=expert?.choice;
 const role=choice?.source?result?.data?.experts.find(e=>e.id===choice.id&&e.revision===choice.expertRevision):
   result?.data?.bundled.find(e=>e.id===choice?.id);
 const matched=choice?.revision===revision&&choice?.projectId===hostId&&choice?.extensionId===extensionId&&
   (role?.status==='compatible'||role?.status==='degraded');
 const allowed=new Set<string>(matched?projectCapabilities({entry,data:result?.data,choice,projectId:hostId,locked:expert?.locked}):[]);
 return <Popover open={open} onOpenChange={next=>{if(next)setResult(undefined);setOpen(next)}}>
  <PopoverTrigger render={<Button type="button" variant="ghost" size="sm"/>}>
   <ShieldCheck/>{t('工程权限')}<ChevronDown/>
  </PopoverTrigger>
  <PopoverContent align="start" className="w-80 max-w-[90vw] max-h-[min(480px,var(--available-height))] overflow-y-auto p-3 [overflow-wrap:anywhere]">
   <PopoverTitle>{t('工程权限')} · {project.name}</PopoverTitle>
   {result?<><dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
    {result.account&&<><dt className="text-muted-foreground">{t('当前账号')}</dt><dd>{result.account}</dd></>}
    {result.access&&<><dt className="text-muted-foreground">{t('工程身份')}</dt><dd>{result.access}</dd></>}
    {expert&&<><dt className="text-muted-foreground">{t('专家角色')}</dt><dd>{expert.title||t('重新选择专家')} · {t('只读')}</dd></>}
   </dl>
   {expert&&!matched&&<p role="status" className="text-xs text-muted-foreground">{t('暂时无法确认专家权限')}</p>}
   <div className="border-t border-border pt-2 text-xs text-muted-foreground">{t('工程聊天能力')} · {result.ids.length}</div>
   <ul className="m-0 grid list-none gap-1.5 p-0">
    {result.ids.map(key=><li key={key} className="flex items-center gap-2"><Check className="size-4 shrink-0 text-muted-foreground"/>
     <span className="min-w-0 flex-1">{entry.capabilityTitles?.[key]||key}</span>
     {expert&&matched&&<span className="shrink-0 text-xs text-muted-foreground">{allowed.has(key)?t('专家可用'):t('超出专家范围')}</span>}</li>)}
    {!result.ids.length&&<li>{t('当前没有可用项')}</li>}
   </ul>
   <PopoverDescription className="text-xs">{t('专家只能使用其中获准的只读操作。实际执行时仍会校验权限并按需确认。')}</PopoverDescription>
   </>:<div role="status" className="text-sm text-muted-foreground">{result===null?t('暂时无法核实工程权限'):t('正在加载…')}</div>}
   {result!==undefined&&<Button size="sm" variant="outline" onClick={()=>{setResult(undefined);retry(v=>v+1)}}>{t('刷新工程能力')}</Button>}
  </PopoverContent>
 </Popover>;
}
