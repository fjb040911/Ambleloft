import {methodRef,methodTitle,official,projectCapabilities,selection,usable} from './ProjectSkills';
import {useSkills} from './skills';
import {useLanguage} from './i18n';
import {Blocks, Check, Sparkles} from 'lucide-react';
import type {ReactNode} from 'react';
import {WorkspaceChip} from './WorkspaceChip';
import {Popover,PopoverTrigger,PopoverContent,PopoverTitle,PopoverDescription} from './components/ui/popover';
import {DropdownMenu as Menu,DropdownMenuTrigger as MenuTrigger,DropdownMenuContent as MenuPanel} from './components/ui/dropdown-menu';
import {DropdownMenuLabel as Label,DropdownMenuGroup as Group,DropdownMenuItem as Item,DropdownMenuSub as Sub,DropdownMenuSubContent as Panel,DropdownMenuSubTrigger as Trigger,DropdownMenuSeparator as Divider} from './components/ui/dropdown-menu';
import {t} from './i18n';
import type {AgentRun, ExtensionSnapshot,ProviderDirectory,WorkspaceActivity,WorkspaceExpertChoice,WorkspaceInput} from './types';

export type WorkspaceMenu={
 entry:ExtensionSnapshot['installed'][number];
 data?:ProviderDirectory['compatibility'];
 projectId:string;
 view?:{title:string;open:()=>void};
 choice?:WorkspaceExpertChoice|null;
 locked?:AgentRun['expertActivity'];
 refresh():void;
};
function available(menu:WorkspaceMenu){
 const ids=projectCapabilities(menu);
 return (menu.entry.workspace?.composer?.groups||[]).map(group=>({...group,items:group.items.filter(i=>ids.includes(i.capability))})).filter(g=>g.items.length);
}
function skillLabel(menu:WorkspaceMenu,name:string){
 return menu.entry.workspace?.expertRecommendations?.rules.find(r=>r.skill===name)?.label||name;
}
type Props={menu:WorkspaceMenu;input?:WorkspaceInput;change:(next?:WorkspaceInput)=>void;disabled?:boolean};
export function WorkspaceItems({menu,input,change,disabled,methods,manage}:Props&{methods?:boolean;manage?():void}){
 const lang=useLanguage();
 const availableIds=projectCapabilities(menu);
 const mine=useSkills().skills.filter(s=>usable(s,availableIds));
 const groups=available(menu);
 const skills=[...new Set(groups.flatMap(g=>g.items.flatMap(i=>i.skill?[i.skill]:[])))];
 const current=input?.revision===menu.entry.active&&input?.projectId===menu.projectId?input:undefined;
 const selected=current?.skills||[],refs=current?.installed||[];
 const quick=mine.filter(s=>!official(menu,s)||!skills.includes(s.name));
 const toggle=(s:typeof mine[number])=>change(selection(menu,selected.filter(n=>n!==s.name||!official(menu,s)),current?.intent,
  refs.some(r=>r.id===s.id)?refs.filter(r=>r.id!==s.id):[...refs,methodRef(s)]));
 return <Sub>
  <Trigger disabled={disabled}>{methods?<Sparkles/>:<Blocks/>}{methods?t('技能'):menu.entry.workspace?.composer?.title}</Trigger>
  <Panel className="min-w-56 max-w-72 max-h-[min(480px,var(--available-height))]"><Group>
   {methods&&<><Item onClick={manage}>{t('管理工程技能')}</Item><Divider/>
    {quick.length>0&&<Label>{t('我的技能')}</Label>}
    {quick.map(s=><Item key={s.id} closeOnClick={false} onClick={()=>toggle(s)}>
     <span className="truncate">{methodTitle(s,lang)}</span>{refs.some(r=>r.id===s.id)&&<Check className="ml-auto"/>}
    </Item>)}
    {!!skills.length&&<Label>{t('工程推荐')}</Label>}
   </>}
   {methods?skills.map(name=>{
    const release=mine.find(s=>s.name===name&&official(menu,s));
    return release&&!selected.includes(name)?<Item key={name} closeOnClick={false} onClick={()=>toggle(release)}>
     {skillLabel(menu,name)}<span aria-hidden="true" className="ml-auto text-xs text-muted-foreground">Store</span>{refs.some(r=>r.id===release.id)&&<Check/>}
    </Item>:<Item key={name} closeOnClick={false} onClick={()=>change(selection(menu,
    selected.includes(name)?selected.filter(n=>n!==name):[...selected,name],current?.intent,refs))}>
    {skillLabel(menu,name)}{selected.includes(name)&&<Check className="ml-auto"/>}
   </Item>;}):groups.map(group=><Group key={group.items[0].id}>
    <Label>{group.title}</Label>
     {group.items.map(it=><Item key={it.id} onClick={()=>change(selection(menu,selected,current?.intent===it.id?undefined:it.id,refs))}>
      {it.title}{current?.intent===it.id&&<Check className="ml-auto"/>}
     </Item>)}
   </Group>)}
   {!(methods?skills.length+quick.length:groups.length)&&(methods||!menu.view)&&<Item disabled>{t('当前没有可用项')}</Item>}
   <Divider/>
   {!methods&&menu.view&&<Item onClick={menu.view.open}>{menu.view.title}</Item>}
   <Item onClick={menu.refresh}>{t('刷新工程能力')}</Item>
  </Group></Panel>
 </Sub>;
}
export function WorkspaceSelections({menu,input,change,disabled,expert}:Omit<Props,'menu'>&{menu?:WorkspaceMenu;expert?:ReactNode}){
 const lang=useLanguage(),{skills}=useSkills();
 if(!expert&&(!input||!menu))return null;
 const items=menu?available(menu).flatMap(g=>g.items):[];
 const current=input&&menu&&input.projectId===menu.projectId&&input.revision===menu.entry.active;
 const intent=items.find(i=>i.id===input?.intent);
 const skill=(key:string,title:string,remove:()=>void,detail?:string)=>
  <Popover key={key}>
   <WorkspaceChip title={title} icon={Sparkles} disabled={disabled} remove={remove}
    trigger={button=><PopoverTrigger render={button}/>}/>
   <PopoverContent side="top" align="start" className="max-w-[90vw] [overflow-wrap:anywhere]">
    <PopoverTitle>{title}</PopoverTitle>
    {detail&&<PopoverDescription className="max-h-40 overflow-y-auto">{detail}</PopoverDescription>}
    <span className="text-xs text-muted-foreground">{t('仅对本次请求指定使用')}</span>
   </PopoverContent>
  </Popover>;
 return <div className="flex min-w-0 flex-wrap gap-1" data-workspace-selection="">
  {expert}
  {input&&menu&&(!current?<WorkspaceChip title={t('工程已变化，请重新选择')} icon={Blocks}
    disabled={disabled} remove={()=>change(undefined)}/>:<>
   {input.skills.map(name=>skill(name,skillLabel(menu,name)+(items.some(i=>i.skill===name)?'':' · '+t('不可用')),
    ()=>change(selection(menu,input.skills.filter(n=>n!==name),input.intent,input.installed)),
    [t('扩展内置'),...items.filter(i=>i.skill===name).map(i=>i.title)].join(' · ')))}
   {input.installed?.map(r=>{
    const s=skills.find(s=>s.id===r.id);
    const text=s?(official(menu,s)?skillLabel(menu,s.name):methodTitle(s,lang)):t('技能已删除');
    return skill(r.id,text+(s&&(s.revision!==r.revision||!usable(s,projectCapabilities(menu)))?' · '+t('不可用'):''),
     ()=>change(selection(menu,input.skills,input.intent,input.installed?.filter(x=>x.id!==r.id))),
     s?.workspaceSummary?.[lang==='en'?'en':'zh']||s?.displayDescription||s?.description);
   })}
   {input.intent&&<Menu>
    <WorkspaceChip title={intent?.title||t('操作不可用')} icon={Blocks} disabled={disabled}
     remove={()=>change(selection(menu,input.skills,undefined,input.installed))}
     trigger={button=><MenuTrigger render={button}/>}/>
    <MenuPanel side="top" align="start" className="w-60 max-w-[90vw]">
     {available(menu).map(group=><Group key={group.items[0].id}>
      <Label>{group.title}</Label>
      {group.items.map(it=><Item key={it.id} onClick={()=>change(selection(menu,input.skills,it.id,input.installed))}>
       {it.title}{intent?.id===it.id&&<Check className="ml-auto"/>}
      </Item>)}
     </Group>)}
     {!items.length&&<Item disabled>{t('当前没有可用项')}</Item>}
     <Divider/><Item onClick={menu.refresh}>{t('刷新工程能力')}</Item>
    </MenuPanel>
   </Menu>}
  </>)}
 </div>;
}
export function WorkspaceEvidence({activity:a}:{activity?:WorkspaceActivity}){
 if(!a)return null;
 const calls=a.operations.filter(o=>o.failed+o.returned);
 const route=a.routing,team=route?.reviews||[],proposal=route?.proposal,change=proposal?.change;
 const goal=route?.goal;
 const outcome=goal&&t(({met:'全部目标已达成',waiting:'等待确认下一轮',limit:'已达复跑上限',stalled:'连续两轮无改善',missing:'缺少实测值，已暂停',manual:'自动分析已关闭',review:'评审中',paused:'评审或预检未通过',blocked:'方案重复或超出范围',unclear:'请明确目标和可调范围',stale:'无法核验本轮结果，已暂停'})[goal.status]);
 const show=(v:number|null)=>v==null?'—':String(Number(v.toPrecision(6)));
 const status=route&&t(({matching:'正在匹配专家和技能…',reviewing:route.phase==='proposal'?'正在整理试验方案…':route.phase==='peer'?'专家正在交叉评审…':'专家正在独立分析…',matched:'智能匹配',partial:'部分分析或评审未完成',none:'',fallback:'已回退到本地匹配',unavailable:'智能匹配暂不可用',stopped:'智能匹配已停止'})[route.status]);
 if(!status&&!calls.length&&!a.intent&&!a.skills.length)return null;
 return <details data-workspace-evidence="" className="mb-2 min-w-0 text-xs leading-relaxed [overflow-wrap:anywhere]">
  <summary className="cursor-pointer opacity-90 hover:opacity-100">{[outcome,goal?.limit?t('已复跑')+' '+goal.round+'/'+goal.limit:'',status,team.length?team.map(r=>r.title).join(' / '):'',a.intent,a.skills.length?t('已加载技能')+' '+a.skills.length:'',t('调用')+' '+calls.reduce((n,o)=>n+o.returned+o.failed,0)].filter(Boolean).join(' · ')}</summary>
  <div className="mt-2 flex flex-col gap-1.5 rounded-lg bg-popover p-3 text-popover-foreground">
   {route?.reason&&<span>{route.reason}</span>}
   {team.length>0&&<span className="text-muted-foreground">{t(team.some(r=>r.reads)?'专家按权限只读查询，主助手汇总结论。':'专家提供本轮分析建议，主助手统一查证和执行。')}</span>}
   {!!goal?.rows.length&&<div className="space-y-1 rounded-md border px-3 py-2 tabular-nums" data-review-goal="">
    {goal.rows.map(r=><div key={r.key+r.op} className="flex flex-wrap items-baseline justify-between gap-x-3">
     <span className="font-medium">{r.title} {r.op} {r.target} {r.unit}</span>
     <span>{t('初始值')} {show(r.initial)} → {show(r.value)} {r.unit} · {r.lost&&<strong className="text-destructive">{t('由达标转为未达标')} · </strong>}{r.met?t('已达标'):r.gap===null?t('未测得'):r.gap===0?t('未达标'):t('差距')+' '+show(r.gap)+' '+r.unit}</span>
    </div>)}
   </div>}
   {proposal&&<div className="my-1 rounded-md bg-muted px-3 py-2">
    <div className="font-medium">{t(({presented:'已生成确认卡',suggested:'仅建议，未预检',disputed:'评审未达成一致，未预检',missing:'缺少共同基线或可行方案，未预检',unavailable:'预检未通过，请核对基线与权限'})[proposal.status])}</div>
    {change&&<div className="mt-1 space-y-1 tabular-nums" data-trial-fields="">
     <p className="text-muted-foreground">{'changes' in change&&t('联合调整')+' · '}{t('基线')} {change.baseline.slice(0,8)}</p>
     {('changes' in change?change.changes:[change]).map(c=><div key={c.key} className="flex flex-wrap justify-between gap-x-3 font-mono"><span>{c.key}</span><span>{c.from} → {c.to} {c.unit}</span></div>)}
    </div>}
    {proposal.hypothesis&&<p className="mt-1">{t('预期与风险')} · {proposal.hypothesis}</p>}
   </div>}
   {team.map((r,i)=><details key={i} className="border-t border-border pt-1.5">
    <summary className="cursor-pointer"><span className="font-medium">{r.title}</span> · {r.focus}
     {r.vote&&<span className="ml-2 text-muted-foreground">{t(({support:'支持试验',object:'有异议',insufficient:'证据不足'})[r.vote])}</span>}
     {r.status!=='done'&&' · '+t(r.status==='failed'?'未取得建议':'分析中…')}</summary>
    {r.reads?.map((q,j)=><div key={j} className="mt-1 px-3 text-muted-foreground">{q.title} · {t(q.status==='failed'?'失败':q.status==='pending'?'查询中…':q.reused?'复用本轮结果':'已返回')}</div>)}
    {r.advice&&<p className="mt-1 px-3 text-sm leading-relaxed">{r.advice}</p>}
    {r.feedback&&<p className="mt-1 px-3"><span className="font-medium">{t('交叉评审')}</span> · {r.feedback}</p>}
   </details>)}
   {!!route?.reused&&<span>{t('主助手复用查询')} · {route.reused}</span>}
   <span className="border-t border-border pt-1.5 text-muted-foreground">{a.extensionId} · {a.version}</span>
   {a.skills.map(s=><span key={s.name}>{t(s.source==='manual'?'手动指定':s.source==='auto'?'自动匹配':'操作关联')} · {s.label}{s.origin&&' · '+(s.origin==='store'?'Store':t(s.origin==='extension'?'扩展内置':'自定义'))}{s.version&&' v'+s.version}</span>)}
   {calls.map(o=><span key={o.id}>{o.title} · {t('已返回')} {o.returned} · {t('失败')} {o.failed}</span>)}
  </div>
 </details>;
}
