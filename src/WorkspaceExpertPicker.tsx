import {useEffect,useState} from 'react';
import {Check, ChevronDown, UserRoundCheck,BookOpen,Users,RefreshCw} from 'lucide-react';
import {WorkspaceChip} from './WorkspaceChip';
import {DropdownMenuSub as Sub,DropdownMenuSubContent as Panel,DropdownMenuSubTrigger as Trigger,DropdownMenuItem as Item,DropdownMenuGroup as Group,DropdownMenuLabel as Label,DropdownMenuSeparator as Divider} from './components/ui/dropdown-menu';
import {Button} from './components/ui/button';
import {Popover,PopoverTrigger,PopoverContent,PopoverTitle,PopoverDescription} from './components/ui/popover';
import type {ExtensionSnapshot,WorkspaceExpertChoice,ProviderDirectory,Project,WorkspaceMatch} from './types';
import {t,useLanguage} from './i18n';

type Provider=ExtensionSnapshot['installed'][number];
export function workspaceExpertNotice(choice:WorkspaceExpertChoice,entries:Provider[],draft=false){
 const current=entries.find(item=>item.manifest.id===choice.extensionId);
 if(!current?.enabled||!current.trusted)return t('工程专家不可用，请先启用并信任所属扩展。');
 if(current.active!==choice.revision||!choice.source&&!current.workspace?.experts?.some(expert=>expert.id===choice.id))
  return draft?t('扩展已更新，请重新选择工程专家或默认助手。'):t('原工程专家版本已变化。历史记录仍可查看，请新建任务重新选择专家。');
}
type Compatibility=NonNullable<ProviderDirectory['compatibility']>;
function unavailable(match?:WorkspaceMatch){
 if(!match||match.status==='unknown')return t('暂时无法确认工程能力，请检查连接后刷新。');
 if(match.status==='not-ready')return t('请在「我的专家」中准备技能。');
 if(match.denied.length)return t('未获授权，请检查扩展权限。');
 if(match.status==='missing')return t('工程缺少能力')+' · '+match.missing.join(', ');
 if(match.status==='undeclared')return t('尚未声明工程能力');
}
export function useWorkspaceExperts(entry:Provider|undefined,project:Project|undefined,value?:WorkspaceExpertChoice|null){
 const {scope,externalProjectId:id,extensionId}=project?.provider||{};
 const revision=entry?.active, projectId=project?.id;
 const dynamic=!!entry?.workspace?.capabilityProtocol;
 const [epoch,update]=useState(0);
 const [state,setState]=useState<{key:string;data?:Compatibility}>();
 const key=JSON.stringify([projectId,extensionId,scope,id,revision,entry?.generation]);
 useEffect(()=>{
  if(!dynamic||!extensionId||!revision||!scope||!id||!entry?.trusted||!entry.enabled)return;
  let live=true;
  const refresh=()=>update(i=>i+1);
  const unsubscribe=window.desktop?.workforce?.onChanged(refresh);
  const read=window.desktop?.extensionPage?.workspace;
  if(read)void read({extensionId,revision,scope,id,action:'compatibility'}).then(view=>{
    const data=view.compatibility;
    const current=view.projects.find(p=>p.hostId===projectId);
    const alternatives=view.projects.filter(p=>p.hostId!==projectId&&p.availableCapabilities?.length)
      .map(p=>({name:p.name,ids:p.availableCapabilities!}));
    if(live)setState({key,data:data?.projectId===projectId&&data?.revision===revision?
     {...data,projectName:current?.name,declared:current?.availableCapabilities,alternatives}:undefined});
  }).catch(()=>{if(live)setState({key});});
  else setState({key});
  const off=window.desktop?.skills?.onChanged?.(refresh);
  return ()=>{live=false;unsubscribe?.();off?.();};
 },[epoch,dynamic,extensionId,revision,id,scope,projectId,key,entry?.trusted,entry?.enabled]);
 const data=state?.key===key?state.data:undefined;
 const busy=dynamic&&state?.key!==key;
 const reasonFor=(id:string,revision:number)=>{
  if(busy)return t('正在匹配专家…');
  const match=data?.experts.find(e=>e.id===id&&e.revision===revision);
  return data&&!match?t('专家已更改，请重新选择。'):unavailable(match);
 };
 const selected=value?.source==='workforce'?data?.experts.find(e=>e.id===value.id&&e.revision===value.expertRevision):undefined;
 const bundled=entry?.workspace?.experts?.find(e=>e.id===value?.id);
 const notice=value&&(value.source||bundled?.capabilityProtocol)?
   busy?t('正在匹配专家…'):value.source&&data&&!selected?t('专家已更改，请重新选择。'):unavailable(value.source?selected:data?.bundled.find(e=>e.id===value.id)):undefined;
 return {data,busy,selected,notice,reasonFor,refresh:()=>update(i=>i+1)};
}

export function WorkspaceExpertPicker({mode,entry,projectId,value,disabled,onChange,matches,onManage}:{
 mode?:'chip'|'submenu';entry?:Provider;projectId:string;value?:WorkspaceExpertChoice|null;disabled:boolean;
 matches:ReturnType<typeof useWorkspaceExperts>;onManage:(view:'employees'|'store')=>void;
 onChange:(choice:WorkspaceExpertChoice|null,removed?:boolean)=>void;
}){
 const [open,setOpen]=useState(false);
 const {data,busy,selected,refresh}=matches;
 const profiles=entry?.workspace?.experts||[];
 const dynamic=!!entry?.workspace?.capabilityProtocol;
 const title=value?.source?selected?.title:profiles.find(e=>e.id===value?.id)?.title;
 const label=!value?t('默认助手'):value.revision===entry?.active&&title||t(busy?'正在匹配专家…':'重新选择专家');
 const personal=data?.experts.filter(e=>e.status!=='undeclared')||[];
 const options=[
  ...personal.map(e=>({...e,match:e,expertRevision:e.revision})),
  ...profiles.filter(e=>!entry?.workspace?.composer||!value?.source&&value?.id===e.id).flatMap(e=>{
    const match=data?.bundled.find(b=>b.id===e.id);
    return e.capabilityProtocol&&!match?[]:[{...e,match,expertRevision:undefined}];
  })
 ];
 const blocked=options.filter(e=>e.match&&unavailable(e.match));
 function row(id:string,name:string,description:string,expertRevision?:number,skills?:string[]){
   const checked=id?value?.id===id&&(value.source?value.expertRevision:undefined)===expertRevision:!value;
   const key=(expertRevision?'personal:':'package:')+id;
   const choose=()=>{
     const base={id,extensionId:entry?.manifest.id||'',revision:entry?.active||'',projectId};
     onChange(!id?null:expertRevision?{...base,source:'workforce',expertRevision}:base);
     setOpen(false);
   };
   const content=<>
     <span className="flex min-w-0 flex-1 flex-col gap-1 break-words">
      <span>{name}{expertRevision&&<span className="ml-2 text-xs text-muted-foreground">v{expertRevision}</span>}</span>
      <span className="text-xs font-normal leading-relaxed text-muted-foreground">{description}</span>
      {!!skills?.length&&<span className="text-xs font-normal leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{t('关联技能')} · {skills.join(' / ')}</span>}
     </span>{checked&&<Check/>}
    </>;
   return mode==='submenu'?<Item key={key} className="items-start px-2 py-2" onClick={choose}>{content}</Item>:
     <Button key={key} type="button" variant="ghost" aria-pressed={checked} disabled={disabled}
      className="h-auto w-full justify-start gap-2 whitespace-normal px-2 py-2 text-left aria-pressed:bg-muted" onClick={choose}>{content}</Button>;
 }
 const optionRow=(e:typeof options[number])=>row(e.id,e.title,e.description+(e.match?.optionalMissing.length?' · '+t('部分可选能力不可用'):''),e.expertRevision,'skills' in e?e.skills:e.skillLabels);
 if(mode==='submenu')return <Sub onOpenChange={shown=>{if(shown&&dynamic)refresh();}}>
   <Trigger disabled={disabled}><UserRoundCheck/>{t('专家角色')}</Trigger>
   <Panel className="w-80 max-w-[min(90vw,var(--available-width))] max-h-[min(480px,var(--available-height))]">
    <Group>
     <Label>{t('专家仅限只读，发送后角色固定。')}</Label>
     {row('',t('自动'),t('使用当前工程已授权的全部能力。'))}
     {options.filter(e=>!blocked.includes(e)).map(optionRow)}
     {!options.length&&<Item disabled>{busy?t('正在匹配专家…'):!data?.available?unavailable():t('还没有可用的个人专家，可以从角色库添加。')}</Item>}
     {blocked.map(e=><Item disabled key={String(e.expertRevision)+e.id}>{e.title} · {unavailable(e.match)}</Item>)}
    </Group>
    <Divider/>
    <Group>
     {dynamic&&<Item disabled={busy} closeOnClick={false} onClick={refresh}><RefreshCw/>{t('刷新专家')}</Item>}
     <Item onClick={()=>onManage('store')}><BookOpen/>{t('从角色库添加')}</Item>
     <Item onClick={()=>onManage('employees')}><Users/>{t('管理我的专家')}</Item>
    </Group>
   </Panel>
 </Sub>;
 if(mode==='chip'&&!value)return null;
 return <Popover open={open} onOpenChange={next=>{setOpen(next);if(next&&dynamic)refresh();}}>
  {mode==='chip'?<WorkspaceChip icon={UserRoundCheck} title={label} label={t('选择专家')+' · '+label} disabled={disabled}
    remove={()=>onChange(null,true)} trigger={button=><PopoverTrigger render={button}/>}/>:
  <PopoverTrigger render={<Button type="button" variant="ghost" size="sm" disabled={disabled}
   aria-label={t(dynamic?'选择专家':'工程专家')+' · '+label} title={label} className="min-w-0 max-w-44 px-2"/>}>
    <UserRoundCheck/><span className="truncate">{label}</span><ChevronDown/>
  </PopoverTrigger>}
  <PopoverContent align="start" side="top" sideOffset={8} className="flex w-88 max-w-[calc(100vw-24px)] max-h-[min(480px,var(--available-height))] flex-col gap-1 p-2">
   <div className="flex items-center justify-between px-2 py-1">
    <div><PopoverTitle>{t('选择专家')}</PopoverTitle>
    <PopoverDescription className="mt-1 text-xs">{t('专家仅限只读，发送后角色固定。')}</PopoverDescription></div>
    {dynamic&&<Button size="icon-sm" variant="ghost" aria-label={t('刷新专家')} disabled={busy} onClick={refresh}><RefreshCw/></Button>}
   </div>
   <div className="min-h-0 overflow-y-auto">
    {row('',t(mode?'自动':'默认助手'),t('使用当前工程已授权的全部能力。'))}
    {mode&&!busy&&data&&!personal.length&&<p role="status" className="p-2 text-sm text-muted-foreground">{t('还没有可用的个人专家，可以从角色库添加。')}</p>}
    {mode&&!busy&&data&&!data.available&&<p role="status">{unavailable()}</p>}
    {dynamic&&!data&&<p role="status" className="p-2 text-xs text-muted-foreground">{busy?t('正在匹配专家…'):unavailable()}</p>}
    {[true,false].map(mine=>{
      const usable=options.filter(e=>!!e.expertRevision===mine&&!blocked.includes(e));
      return usable.length>0&&<div key={String(mine)}>
       <div className="px-2 pt-3 pb-1 text-xs font-medium text-muted-foreground">{mine?t('我的专家'):entry?.manifest.name+' · '+entry?.manifest.version}</div>
       {usable.map(optionRow)}
      </div>;
    })}
    {!!blocked.length&&<details className="p-2 text-xs text-muted-foreground">
     <summary className="cursor-pointer">{t('当前不可用')} · {blocked.length}</summary>
     {blocked.map(e=><p className="mt-2 break-words" key={String(e.expertRevision)+e.id}>{e.title} · {unavailable(e.match)}</p>)}
    </details>}
   </div>
   {dynamic&&<div className="flex shrink-0 justify-between border-t border-border pt-1">
    <Button variant="ghost" size="sm" onClick={()=>onManage('store')}><BookOpen/>{t('从角色库添加')}</Button>
    <Button variant="ghost" size="sm" onClick={()=>onManage('employees')}><Users/>{t('管理我的专家')}</Button>
   </div>}
  </PopoverContent>
 </Popover>;
}

export function WorkspaceExpertLabel({title,activity,newTask}:{newTask?:()=>void;title:string;activity?:import('./types').AgentRun['expertActivity']}){
 const en=useLanguage()==='en';
 const L=(zh:string,english:string)=>en?english:zh;
 if(activity){
  const calls=activity.operations.filter(o=>o.returned+o.failed>0);
  const count=calls.reduce((n,o)=>n+o.returned+o.failed,0);
  return <Popover>
   <PopoverTrigger render={<Button type="button" variant="secondary" size="sm" title={title} className="h-7 min-w-0 max-w-full text-xs" aria-label={L('查看技能与调用','View skills and calls')+' · '+title}/>}>
    <UserRoundCheck/><span className="min-w-0 truncate">{title}</span>
    <span className="shrink-0 text-muted-foreground">{t('只读')}</span><ChevronDown/>
   </PopoverTrigger>
   <PopoverContent align="start" side="top" className="w-96 max-w-[calc(100vw-24px)] max-h-[min(520px,var(--available-height))] overflow-y-auto [overflow-wrap:anywhere]">
    <PopoverTitle>{title} · {t('只读')}</PopoverTitle>
    {activity.description&&<p className="text-sm">{activity.description}</p>}
    <PopoverDescription>{activity.extensionId} · {activity.version}</PopoverDescription>
    <div className="text-sm font-medium">{L('任务开始时的可用操作','Available actions at task start')}</div>
    <p className="text-xs text-muted-foreground">{activity.operations.map(o=>o.title).join(' / ')||t('当前没有可用项')}</p>
    <div className="mt-2 text-sm font-medium">{L('已加载技能','Loaded skills')} · {activity.skills.length}</div>
    <ul className="m-0 list-none space-y-2 p-0">{activity.skills.map(skill=><li key={skill.name} className="text-sm">
     {skill.label} <span className="text-xs text-muted-foreground">{skill.version}</span>
     {skill.operations?.length?<div className="text-xs text-muted-foreground">{skill.operations.map(id=>activity.operations.find(o=>o.id===id)?.title||id).join(' / ')}</div>:null}
    </li>)}</ul>
    <div className="mt-1 border-t border-border pt-3 text-sm font-medium">{L('本任务工具调用','Tool calls in this task')} · {count}</div>
    {!count&&<div className="text-xs text-muted-foreground">{L('尚无扩展操作记录','No recorded extension operations')}</div>}
    {calls.map(o=><div key={o.id} className="flex items-start justify-between gap-2 text-sm">
     <span>{o.title}<span className="block text-xs text-muted-foreground">{o.id}</span></span>
     <span className="shrink-0 text-xs">{o.returned>0&&L('已返回 ','Returned ')+o.returned} {o.failed>0&&<span className="text-destructive">{L('失败 ','Failed ')+o.failed}</span>}</span>
    </div>)}
    <p className="text-xs text-muted-foreground">{L('技能提供工作方法，模型按需参考。这里只统计扩展工具的返回和失败次数，作业状态以结果卡为准。','Skills guide the model when relevant. Counts show extension calls, not job outcomes. Check the result card for job status.')}</p>
    {newTask&&<Button variant="outline" size="sm" type="button" onClick={newTask}>{t('新建任务以切换专家')}</Button>}
   </PopoverContent>
  </Popover>;
 }
 return <span className="inline-flex h-7 min-w-0 max-w-full rounded-lg bg-secondary items-center gap-1.5 px-2 text-xs text-muted-foreground"
  title={title+' · '+t('只读专家，切换角色请新建任务')}>
   <UserRoundCheck className="size-4 shrink-0"/><span className="truncate">{title}</span>
   <span className="shrink-0">{t('只读')}</span>
 </span>;
}
