import {useEffect,useState,useRef} from 'react';
import {Button} from './components/ui/button';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription,DialogFooter} from './components/ui/dialog';
import {Tabs,TabsList,TabsTrigger,TabsContent} from './components/ui/tabs';
import {Field,FieldLabel,FieldGroup} from './components/ui/field';
import {Checkbox} from './components/ui/checkbox';
import {Input} from './components/ui/input';
import {Textarea} from './components/ui/textarea';
import {Alert,AlertDescription} from './components/ui/alert';
import {storeErrorText} from './store-error-text';
import {useSkills,skillsChanged} from './skills';
import {t,useLanguage} from './i18n';
import type {MethodRef,Skill,StoreCatalog,StoreListing,ProjectDependency,WorkspaceInput} from './types';
import type {WorkspaceMenu} from './WorkspaceComposer';

export function projectCapabilities({entry,data,projectId,choice,locked}:Omit<WorkspaceMenu,'refresh'>){
 if(!entry.active||!entry.enabled||!entry.trusted||!data||data.revision!==entry.active||data.projectId!==projectId)return [];
 const role=choice?.source?data.experts.find(e=>e.id===choice.id&&e.revision===choice.expertRevision):data.bundled.find(e=>e.id===choice?.id);
 return (entry.workspace?.capabilityProtocol?.provides||[]).filter(({id,operation})=>
  data.available?.includes(id)&&(!choice||role?.bindings.some(b=>b.operation===operation))&&(!locked||locked.operations.some(o=>o.id===operation))).map(c=>c.id);
}
export function methodRef({id,revision}:Skill){return {id,revision};}
export function selection(menu:WorkspaceMenu,skills:string[],intent?:string,installed:MethodRef[]=[]){
 return skills.length||intent||installed.length?{revision:menu.entry.active!,projectId:menu.projectId,skills,intent,...(installed.length?{installed}:{})}:undefined;
}
export function methodTitle(s:Skill,lang:string){return s.workspaceTitle?.[lang==='en'?'en':'zh']||s.displayName||s.name;}
export function usable(s:Skill,available:string[]){
 return s.enabled&&!s.builtIn&&s.capabilityProtocol?.requires.every(id=>available.includes(id));
}
export function official(menu:WorkspaceMenu,s:Skill){
 return menu.entry.workspace?.composer?.skillSources?.some(m=>m.skill===s.name&&m.sourceId===s.fixedRelease?.sourceId&&m.listingId===s.fixedRelease.listingId);
}
type Cap=ProjectDependency['requires'][number];
type Props={menu:WorkspaceMenu;input?:WorkspaceInput;apply:(value?:WorkspaceInput)=>void;close:()=>void};
export function ProjectSkills({menu,input,apply,close}:Props){
 const api=window.desktop?.skills,market=window.desktop?.store;
 const lang=useLanguage()==='en'?'en':'zh';
 const {skills,error:loadError}=useSkills();
 const [tab,setTab]=useState('mine'),[catalog,setCatalog]=useState<StoreCatalog>(),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const current=input?.revision===menu.entry.active&&input?.projectId===menu.projectId?input:undefined;
 const [refs,setRefs]=useState<MethodRef[]>(current?.installed||[]);
 const [name,setName]=useState(''),[description,setDescription]=useState(''),[body,setBody]=useState(''),[requires,setRequires]=useState<Cap[]>([]);
 const [editing,setEditing]=useState<Skill>();
 const workforce=window.desktop?.workforce;
 const [expert,setExpert]=useState(false),[expertName,setExpertName]=useState(''),[job,setJob]=useState('');
 const [notice,setNotice]=useState('');
 const [installing,setInstalling]=useState<StoreListing>();
 const available=projectCapabilities(menu);
 const latest=useRef(available);
 latest.current=available;
 const known=!!menu.data?.available;
 const title=(id:string)=>menu.entry.capabilityTitles?.[id]||id;
 const selected=refs.map(r=>skills.find(s=>s.id===r.id&&s.revision===r.revision));
 const bundled=(current?.skills||[]).filter(n=>!selected.some(s=>s&&s.name===n&&official(menu,s)));
 const duplicate=new Set(selected.map(s=>s?.name)).size!==selected.length;
 const invalid=duplicate||selected.some(s=>!s||!usable(s,available))||refs.length+bundled.length>20;
 const mine=skills.filter(s=>!s.builtIn).sort((a,b)=>Number(!!usable(b,available))-Number(!!usable(a,available)));
 const store=catalog?.items.filter(i=>i.kind==='skill'&&i.capabilityProtocol&&i.release.status==='published')||[];
 const missing=(d:ProjectDependency)=>d.requires.filter(k=>!available.includes(k));
 const toggle=(s:Skill,add:boolean)=>{
  setRefs(prev=>[...prev.filter(r=>r.id!==s.id),...(add?[methodRef(s)]:[])]);
 };
 const perform=async(fn:()=>Promise<void>)=>{
  setBusy(true);setError('');
  try{await fn();}catch(e){setError((e as Error).message);}finally{setBusy(false);}
 };
 useEffect(()=>{
  if(tab!=='store'||catalog)return;
  let live=true;
  if(!market){setError(t('技能市场不可用'));return;}
  market.catalog({refreshIfExpired:true}).then(v=>{if(live)setCatalog(v);},e=>{if(live)setError(e.message);});
  return ()=>{live=false;};
 },[tab,catalog]);
 function reset(){setEditing(undefined);setName('');setDescription('');setBody('');setRequires([]);}
 const install=(item:StoreListing,select:boolean)=>perform(async()=>{
  setNotice('');
  if(!market||!api)return;
  const sourceId=catalog!.source!.id;
  setInstalling(item);
  const result=await market.install({sourceId,listingId:item.id}).catch(e=>{
   setError(storeErrorText(e));return null;
  }).finally(()=>setInstalling(undefined));
  if(!result)return;
  if(result.cancelled)return;
  const skill=(await api.list()).find(s=>s.id===result.entityId);
  skillsChanged();
  if(!skill||skill.fixedRelease?.sourceId!==sourceId||skill.fixedRelease?.listingId!==item.id||skill.fixedRelease.packageDigest!==item.release.packageDigest)
   throw Error(t('技能版本或工程能力已变化，请重新选择。'));
  if(select&&usable(skill,latest.current)){
   toggle(skill,true);setTab('mine');
  }else{
   setNotice(item.title[lang]+' · '+t('已安装到我的技能，本轮未选用。'));
  }
 });
 const edit=(s:Skill)=>perform(async()=>{
  if(!api)return;
  const d=await api.detail(s.id);
  setEditing(d);setName(d.name);setDescription(d.description);setBody(d.body);setRequires(d.capabilityProtocol?.requires||[]);setTab('create');
 });
 const save=()=>perform(async()=>{
  if(!api)return;
  const optional=editing?.capabilityProtocol?.optional?.filter(k=>!requires.includes(k));
  const fields={name,description,body,capabilityProtocol:{version:1 as const,requires,...(optional?.length?{optional}:{})}};
  const s=editing?await api.update({...fields,id:editing.id,version:editing.version}):await api.createProjectSkill(fields);
  skillsChanged();toggle(s,true);reset();setTab('mine');
 });
 const saveExpert=()=>perform(async()=>{
  if(!workforce||invalid||!refs.length)return;
  const people=await workforce.snapshot();
  if(people.employees.some(e=>e.name===expertName.trim()))throw Error(t('已有同名专家，请换一个名称。'));
  const methods=selected.filter((s):s is Skill=>!!s);
  const result=await workforce.submit({commandId:crypto.randomUUID(),value:{
   name:expertName.trim(),domain:job.trim().slice(0,300),responsibilities:job.trim(),deliverables:'',methods:'',
   skills:methods.map(s=>({
    name:s.name,label:methodTitle(s,lang),purpose:(s.workspaceSummary?.[lang]||s.description).slice(0,1000),
    capabilityProtocol:s.capabilityProtocol,selectionOrigin:{kind:'user-selected'},
    source:s.fixedRelease&&s.fixedRelease.sourceId!=='import'?{kind:'store',...s.fixedRelease}:
     {kind:'installed',skillId:s.id,revision:s.revision,version:s.version}
   }))
  }});
  const state=(await workforce.snapshot()).employees.find(e=>e.id===result.id);
  setNotice(expertName.trim()+' · '+t(state?.status==='ready'?'已保存，可从专家角色选择':'已提交，可到我的专家查看准备进度'));
  setExpert(false);setExpertName('');setJob('');
 });
 const metadata=(dep?:ProjectDependency)=>{
  if(!dep)return t('未声明工程能力');
  if(!known)return t('尚未确认工程能力，可先安装');
  const absent=missing(dep);
  if(absent.length){
   const project=absent.filter(k=>!menu.data?.declared?.includes(k));
   const denied=absent.filter(k=>menu.data?.declared?.includes(k)&&!menu.data?.available?.includes(k));
   const role=absent.filter(k=>menu.data?.available?.includes(k));
   const other=project.length?menu.data?.alternatives?.filter(p=>dep.requires.every(k=>p.ids.includes(k))).slice(0,2).map(p=>p.name):[];
   return [project.length&&t('工程不支持')+' · '+project.map(title).join('、'),
    denied.length&&t('未获授权')+' · '+denied.map(title).join('、'),
    role.length&&t('当前专家不支持')+' · '+role.map(title).join('、'),
    other?.length&&t('可切换到')+' '+other.join('、')].filter(Boolean).join(' / ');
  }
  const optional=dep.optional?.filter(k=>!available.includes(k))||[];
  return [dep.requires.map(title).join('、'),
   optional.length?t('可选能力不可用')+' · '+optional.map(title).join('、'):''].filter(Boolean).join(' · ');
 };
 return <Dialog open onOpenChange={open=>{if(!open&&!busy)close();}}>
  <DialogContent className="flex max-h-[85dvh] flex-col sm:max-w-xl" showCloseButton={!busy} onKeyDown={e=>e.stopPropagation()}>
   <DialogHeader>
    <DialogTitle>{t(expert?'存为专家':'工程技能')}</DialogTitle>
    <DialogDescription>{t(expert?'保存勾选的技能及版本，之后可在有相应能力的工程中选择这位专家。':'技能安装后保留在我的技能。只有符合当前工程和专家权限的技能才能选用。')}</DialogDescription>
   </DialogHeader>
   {!expert&&<div className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-xs">
    <span className="min-w-0 flex-1 wrap-anywhere">{menu.data?.projectName||menu.entry.manifest.name} · {known?
      available.length?available.length<=3?available.map(title).join(' / '):t('可用能力')+' '+available.length:t('当前没有可用能力'):
      t('暂时无法确认工程能力，请检查连接后刷新。')}</span>
    <Button size="sm" variant="ghost" disabled={busy} onClick={menu.refresh}>{t('刷新')}</Button>
   </div>}
   {expert?<FieldGroup className="min-h-0 gap-4 overflow-y-auto p-1">
    <p className="text-muted-foreground wrap-anywhere">{t('关联技能')} · {selected.map(s=>s&&methodTitle(s,lang)).join(' / ')}</p>
    <Field><FieldLabel htmlFor="role-name">{t('专家名称')}</FieldLabel><Input id="role-name" value={expertName} maxLength={80} onChange={e=>setExpertName(e.target.value)}/></Field>
    <Field><FieldLabel htmlFor="role-duty">{t('专家职责')}</FieldLabel><Textarea id="role-duty" value={job} maxLength={6000} onChange={e=>setJob(e.target.value)}/></Field>
   </FieldGroup>:<Tabs value={tab} onValueChange={v=>{setTab(v);setError('');}} className="min-h-0 gap-3">
    <TabsList>
     <TabsTrigger disabled={busy} value="mine">{t('我的技能')}</TabsTrigger>
     <TabsTrigger disabled={busy} value="store">{t('技能市场')}</TabsTrigger>
     <TabsTrigger disabled={busy} value="create">{t(editing?'编辑技能':'新建技能')}</TabsTrigger>
    </TabsList>
    <TabsContent value="mine" className="min-h-0 divide-y divide-border overflow-y-auto">
     {!mine.length&&<p className="py-6 text-center text-muted-foreground">{t('还没有个人技能。可以从技能市场安装，或新建技能。')}</p>}
     {mine.map(s=><div key={s.id} className="flex items-start gap-3 p-2">
      <Checkbox className="mt-1" aria-label={methodTitle(s,lang)} disabled={busy||!selected.includes(s)&&!usable(s,available)}
       checked={selected.includes(s)} onCheckedChange={v=>toggle(s,v)}/>
      <div className="min-w-0 flex-1 wrap-anywhere">
       <p className="font-medium">{methodTitle(s,lang)} <span className="text-xs font-normal text-muted-foreground">{s.fixedRelease&&s.fixedRelease.sourceId!=='import'?'Store':t('自定义')} · v{s.fixedRelease?.version||s.version}</span></p>
       <p className="line-clamp-2 text-xs text-muted-foreground">{s.workspaceSummary?.[lang]||s.displayDescription||s.description}</p>
       <p className="mt-1 text-xs">{!s.enabled&&t('已停用')+' · '}{metadata(s.capabilityProtocol)}</p>
      </div>
      {!s.enabled&&<Button size="sm" disabled={busy} variant="outline" onClick={()=>void perform(async()=>{await api!.update({id:s.id,enabled:true});skillsChanged();})}>{t('启用')}</Button>}
      {!s.fixedRelease&&s.enabled&&<Button variant="ghost" size="sm" disabled={busy} onClick={()=>void edit(s)}>{t(s.capabilityProtocol?'编辑':'配置依赖')}</Button>}
     </div>)}
    </TabsContent>
    <TabsContent value="store" className="min-h-0 divide-y divide-border overflow-y-auto">
     {!catalog&&!error&&<p role="status">{t('正在读取技能…')}</p>}
     {catalog?.error&&<p>{t('暂时无法刷新，保留已缓存的技能。')}</p>}
     {catalog&&!store.length&&<p>{t('市场暂无声明工程能力的技能。')}</p>}
     {store.sort((a,b)=>missing(a.capabilityProtocol!).length-missing(b.capabilityProtocol!).length).map(i=>{
      const installed=mine.find(s=>s.fixedRelease?.sourceId===catalog?.source?.id&&s.fixedRelease?.listingId===i.id&&s.fixedRelease.packageDigest===i.release.packageDigest);
      const canSelect=known&&!missing(i.capabilityProtocol!).length;
      const conflict=!installed&&mine.some(s=>s.name===i.entityName);
      return <div key={i.id} className="flex items-center gap-3 p-2">
       <div className="min-w-0 flex-1 wrap-anywhere">
        <p className="font-medium">{i.title[lang]} <span className="text-xs text-muted-foreground">v{i.release.version}</span></p>
        <p className="text-xs text-muted-foreground">{i.summary[lang]}</p>
        <p className="mt-1 text-xs">{metadata(i.capabilityProtocol)}</p>
       </div>
       <Button size="sm" variant="outline" disabled={busy||!!installed||conflict||!catalog?.source}
        onClick={()=>void install(i,canSelect)}>{t(installing?.id===i.id?'安装中…':installed?installed.enabled?'已安装':'已停用':conflict?'同名冲突':canSelect?'安装并选用':'仅安装')}</Button>
      </div>;
     })}
    </TabsContent>
    <TabsContent value="create" className="min-h-0 overflow-y-auto p-1">
     <FieldGroup className="gap-4">
      <Field><FieldLabel htmlFor="method-name">{t('技能名称')}</FieldLabel><Input id="method-name" maxLength={80} value={name} onChange={e=>setName(e.target.value)}/></Field>
      <Field><FieldLabel htmlFor="method-summary">{t('适用场景')}</FieldLabel><Input id="method-summary" maxLength={2000} value={description} onChange={e=>setDescription(e.target.value)}/></Field>
      <Field><FieldLabel htmlFor="method-body">{t('操作方法')}</FieldLabel><Textarea id="method-body" maxLength={60000} value={body} onChange={e=>setBody(e.target.value)} placeholder={t('写明核对步骤、证据要求和输出格式')}/></Field>
      <Field><FieldLabel>{t('必需的工程能力')}</FieldLabel>
       {!available.length&&<span>{t('当前没有可用项')}</span>}
       {editing&&<p className="text-xs text-muted-foreground">{t('保存新版本会影响引用旧版本的专家，需重新选择技能。')}</p>}
       <div className="grid gap-2 sm:grid-cols-2">
        {[...new Set([...available,...requires])].map(k=><label key={k} className="flex items-center gap-2 text-xs wrap-anywhere">
         <Checkbox checked={requires.includes(k)} data-dependency={k} onCheckedChange={v=>setRequires(v?[...requires,k]:requires.filter(id=>id!==k))}/>
         {title(k)}{!available.includes(k)&&t('不可用')}
        </label>)}
       </div>
      </Field>
     </FieldGroup>
    </TabsContent>
   </Tabs>}
   {installing&&<div className="flex items-center gap-2 text-xs text-muted-foreground">
    <span role="status" className="min-w-0 flex-1 truncate">{t('正在获取并校验技能')} · {installing.title[lang]}</span>
    <Button variant="outline" size="sm" onClick={()=>void market?.cancel({listingId:installing.id}).catch(e=>setError(storeErrorText(e)))}>{t('取消安装')}</Button>
   </div>}
   {notice&&!expert&&<p role="status" className="text-xs text-muted-foreground">{notice}</p>}
   {(error||loadError)&&<Alert variant="destructive"><AlertDescription>{error||loadError}</AlertDescription></Alert>}
   {invalid&&<Button variant="outline" disabled={busy} onClick={()=>setRefs([])}>{t('选择无效或超过 20 项，清空个人选择')}</Button>}
   <DialogFooter>
    {expert?<><Button variant="ghost" disabled={busy} onClick={()=>{setExpert(false);setError('');}}>{t('返回')}</Button>
     <Button disabled={!expertName.trim()||!job.trim()||busy||invalid||!refs.length} onClick={()=>void saveExpert()}>{t('保存到我的专家')}</Button></>:<>
    {tab==='mine'&&workforce&&refs.length>0&&<Button className="sm:mr-auto" variant="outline" disabled={busy||invalid} onClick={()=>{setExpert(true);setError('');}}>{t('存为专家')}</Button>}
    <Button variant="ghost" disabled={busy} onClick={close}>{t('取消')}</Button>
    {tab==='create'?<Button disabled={busy||![name,description,body].every(s=>s.trim())||!requires.length||requires.some(k=>!available.includes(k))||requires.length>32} onClick={()=>void save()}>{t('保存并选用')}</Button>:
     <Button disabled={busy||invalid||(!refs.length&&!current?.installed?.length)} onClick={()=>apply(selection(menu,bundled,current?.intent,refs))}>{t('应用到本轮')} · {refs.length}</Button>}
    </>}
   </DialogFooter>
  </DialogContent>
 </Dialog>;
}
