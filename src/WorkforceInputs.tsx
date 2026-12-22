import {engineErrorText} from './model-service-feedback';
import {useState,useEffect,useCallback,useId} from 'react';
import {CircleAlert,FolderOpen,LoaderCircle} from 'lucide-react';
import ContentSourceInfo from './ContentSourceInfo';
import {Button} from './components/ui/button';
import {Input} from './components/ui/input';
import {Textarea} from './components/ui/textarea';
import {Alert,AlertDescription,AlertTitle} from './components/ui/alert';
import {Tabs,TabsList,TabsTrigger,TabsContent} from './components/ui/tabs';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription,DialogFooter} from './components/ui/dialog';
import {Field,FieldLabel,FieldGroup} from './components/ui/field';
import {Checkbox} from './components/ui/checkbox';
import {useLanguage} from './i18n';
import type {StoreCatalog,Skill} from './types';
import type {RoleTemplate,SkillDeclaration} from './workforce-types';
export const sourceKey=(s:SkillDeclaration)=>s.source.kind==='store'?JSON.stringify([s.source.kind,s.source.sourceId,s.source.listingId,s.source.version]):JSON.stringify(s.source);
export const useCopy=()=>{const language=useLanguage();return (zh:string,en:string)=>language==='en'?en:zh;};
// Presentation metadata is resolved from the catalog; persisted declarations keep their fixed identity.
export function useSkillMetadata(roleId?:string,enabled=true){
 const [entries,setEntries]=useState<SkillDeclaration[]>([]);const language=useLanguage();
 useEffect(()=>{
  if(!enabled)return;
  let active=true;
  void Promise.allSettled([window.desktop?.store?.catalog({})||Promise.reject(),window.desktop?.workforce?.roles()||Promise.reject()]).then(([catalog,roles])=>{
   if(!active)return;
   const bySource=new Map<string,SkillDeclaration>();
   if(catalog.status==='fulfilled'&&catalog.value.source){
    for(const item of catalog.value.items.filter(item=>item.kind==='skill'&&item.release.status==='published')){
     const entry:SkillDeclaration={capabilityProtocol:item.capabilityProtocol,name:item.entityName,label:item.title[language==='en'?'en':'zh'],purpose:item.summary[language==='en'?'en':'zh'],
      installationChannel:catalog.value.source.title,repository:item.repository,contentSource:item.contentSource,publisher:item.publisher,license:item.license,validation:item.validation,runtime:item.runtime[language==='en'?'en':'zh'],
      source:{kind:'store',sourceId:catalog.value.source.id,listingId:item.id,version:item.release.version,packageDigest:item.release.packageDigest,artifactSha256:item.release.artifactSha256}};
     bySource.set(sourceKey(entry),entry);
    }
   }
   if(roles.status==='fulfilled'){
    for(const skill of roles.value.items.find(role=>role.id===roleId)?.skills||[]){
     const key=sourceKey(skill), listing=bySource.get(key);
     bySource.set(key,{...listing,...skill,repository:listing?.repository||skill.repository,contentSource:listing?.contentSource||skill.contentSource,
      reason:language==='en'?skill.reasonEn||skill.reason:skill.reason,usage:language==='en'?skill.usageEn||skill.usage:skill.usage});
    }
   }
   setEntries([...bySource.values()]);
  });
  return ()=>{active=false;};
 },[roleId,language,enabled]);
 return (skill:SkillDeclaration)=>{
  const found=entries.find(entry=>sourceKey(entry)===sourceKey(skill));
  if(!found)return skill;
  return {...found,...skill,contentSource:found.contentSource||skill.contentSource,repository:found.repository||skill.repository,
   reason:skill.reason||found.reason,license:skill.license||found.license,validation:skill.validation||found.validation,runtime:skill.runtime||found.runtime};
 };
}
export function SkillSummary({skill}:{skill:SkillDeclaration}){
 const L=useCopy();
 const imported=skill.provenance?.kind==='github'&&skill.provenance.repository?{url:skill.provenance.repository,commit:skill.provenance.commit,directory:skill.provenance.directory}:undefined;
 const fallback=skill.provenance?.kind==='local'?L('本地导入','Local import'):skill.source.kind==='installed'?L('本地技能','Local skill'):L('未记录内容来源','Content source not recorded');
 return <div className="wf-skill-summary"><p>{skill.purpose||L('暂无功能说明','No description available')}</p>
  {skill.capabilityProtocol&&<p className="text-xs text-muted-foreground wrap-anywhere">{L('依赖能力','Required capabilities')} · {skill.capabilityProtocol.requires.join(' / ')}</p>}
  <ContentSourceInfo packageDigest={skill.source.kind==='store'?skill.source.packageDigest:undefined} contentSource={skill.contentSource} repository={skill.repository||imported} publisher={skill.publisher} fallback={fallback}/>
  {skill.reason&&<p className="wf-skill-reason">{L('推荐理由：','Why this role: ')}{skill.reason}</p>}</div>;
}
export function Failure({message,title,retry}:{message:string;title?:string;retry?():void}){
 const L=useCopy();
 if(!message)return null;
 const clean=engineErrorText(message.replace(/Error invoking remote method ['"][^'"]+['"]:\s*(?:Error:\s*)?/g,'').replace(/^Error:\s*/,''));
 return <Alert className="wf-failure min-w-0 gap-y-1 px-3 py-2.5">
  <CircleAlert aria-hidden="true" className="text-destructive"/>
  {title&&<AlertTitle>{title}</AlertTitle>}
  <AlertDescription className="col-start-2 grid min-w-0 gap-2">
   <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{clean}</span>
   {retry&&<Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={retry}>{L('刷新状态','Refresh status')}</Button>}
   {clean!==message&&<details><summary className="w-fit cursor-pointer text-xs">{L('技术详情','Technical details')}</summary><pre className="m-0 mt-1 max-h-32 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-2 text-xs [overflow-wrap:anywhere]">{message}</pre></details>}
  </AlertDescription>
 </Alert>;
}
export function FormField({label,value,onChange,multiline=false,required=false,placeholder='',maxLength=6000,disabled=false}:{label:string;value:string;onChange(value:string):void;multiline?:boolean;required?:boolean;placeholder?:string;maxLength?:number;disabled?:boolean}){
 const id=useId();return <Field><FieldLabel htmlFor={id}>{label}{required?' *':''}</FieldLabel>{multiline?<Textarea disabled={disabled} id={id} value={value} onChange={e=>onChange(e.target.value)} placeholder={placeholder} maxLength={maxLength} required={required} rows={3}/>:<Input disabled={disabled} id={id} value={value} onChange={e=>onChange(e.target.value)} placeholder={placeholder} maxLength={maxLength} required={required}/>}</Field>;
}
export function SkillPicker({selected,installed,roleId,close,apply}:{roleId?:string;selected:SkillDeclaration[];installed:Skill[];close():void;apply(value:SkillDeclaration[]):void}){
 const L=useCopy(),language=useLanguage();const [roles,setRoles]=useState<RoleTemplate[]>([]),[tab,setTab]=useState('recommended'),[importing,setImporting]=useState(false);const [draft,setDraft]=useState(selected),[query,setQuery]=useState(''),[catalog,setCatalog]=useState<StoreCatalog|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[repository,setRepository]=useState(''),[directory,setDirectory]=useState(''),[ref,setRef]=useState(''),[preview,setPreview]=useState<SkillDeclaration|null>(null),[detail,setDetail]=useState<SkillDeclaration|null>(null);
 const load=useCallback(async()=>{try{const [c,r]=await Promise.all([window.desktop!.store!.catalog({refresh:true}),window.desktop!.workforce!.roles()]);setCatalog(c);setRoles(r.items);}catch(e){setError((e as Error).message);}},[]);
 useEffect(()=>{void load();},[load]);
 const toggle=(candidate:SkillDeclaration)=>{const item=recommendations.find(s=>sourceKey(s)===sourceKey(candidate))||candidate;setDraft(current=>current.some(s=>sourceKey(s)===sourceKey(item))?current.filter(s=>sourceKey(s)!==sourceKey(item)):[...current.filter(s=>s.name!==item.name),{...item,selectionOrigin:{...item.selectionOrigin,kind:'user-selected'}}]);};
 const row=(item:SkillDeclaration,_detailText:string)=>{const expanded=!!detail&&sourceKey(detail)===sourceKey(item),regionId='skill-detail-'+encodeURIComponent(sourceKey(item));return <div className="wf-skill-option flex-col" key={sourceKey(item)}><div className="flex w-full items-start justify-between gap-3"><div className="wf-skill-choice"><Checkbox aria-label={L('选择技能：','Select skill: ')+item.label} checked={draft.some(s=>sourceKey(s)===sourceKey(item))} onCheckedChange={()=>toggle(item)}/><div><strong>{item.label}</strong><SkillSummary skill={item}/></div></div><Button variant="ghost" size="sm" aria-label={L('技能详情：','Skill details: ')+item.label} aria-expanded={expanded} aria-controls={regionId} onClick={()=>setDetail(expanded?null:item)}>{expanded?L('收起详情','Hide details'):L('详情','Details')}</Button></div>{expanded&&<div className="w-full min-w-0" role="region" aria-label={item.label+L('的技能详情',' skill details')} id={regionId}><SkillInformation skill={item}/></div>}</div>;};
 const inspect=async(local:boolean)=>{setError('');setBusy(true);try{setPreview(await(local?window.desktop!.workforce!.importLocal():window.desktop!.workforce!.importRepository({repository,directory,...(ref.trim()?{ref:ref.trim()}:{} )})));}catch(e){setError((e as Error).message);}finally{setBusy(false);}};
 const installedEntries=installed.filter(s=>!(catalog?.items||[]).some(item=>s.fixedRelease&&item.id===s.fixedRelease.listingId&&item.release.version===s.fixedRelease.version&&item.release.packageDigest===s.fixedRelease.packageDigest)).filter(s=>(s.name+' '+s.description).toLowerCase().includes(query.toLowerCase()));
 const storeEntries=(catalog?.items||[]).filter(s=>s.kind==='skill'&&s.release.status==='published'&&[s.entityName,s.title.zh,s.title.en,s.summary.zh,s.summary.en,s.repository?.url||''].join(' ').toLowerCase().includes(query.toLowerCase()));
 const template=roles.find(r=>r.id===roleId);
 const recommendations=(template?.skills||selected).map(s=>{
  const listing=catalog?.items.find(item=>s.source.kind==='store'&&catalog.source?.id===s.source.sourceId&&item.id===s.source.listingId&&item.release.version===s.source.version);
  return {...s,installationChannel:listing?catalog?.source?.title:s.installationChannel,repository:listing?.repository||s.repository,contentSource:listing?.contentSource||s.contentSource,publisher:listing?.publisher||s.publisher,label:language==='en'&&'labelEn' in s?String(s.labelEn||s.label):s.label,purpose:language==='en'&&'purposeEn' in s?String(s.purposeEn||s.purpose||''):s.purpose,reason:language==='en'?s.reasonEn||s.reason:s.reason,usage:language==='en'?s.usageEn||s.usage:s.usage,runtime:language==='en'?s.runtimeEn||s.runtime:s.runtime};}).filter(s=>(s.name+' '+s.label+' '+s.purpose).toLowerCase().includes(query.toLowerCase()));
 return <><Dialog open onOpenChange={open=>{if(!open)close();}}><DialogContent className="wf-dialog sm:max-w-[720px] p-6 flex"><DialogHeader><DialogTitle>{L('这个角色需要什么技能？','Which skills does this role need?')}</DialogTitle><DialogDescription>{L('勾选表示专家会使用。提交专家配置时，宿主自动安装缺少的技能。','Select the skills this expert will use. Missing skills are installed when you submit the expert configuration.')}</DialogDescription></DialogHeader>

 <Failure message={error}/><div className="wf-actions"><Button variant="outline" onClick={()=>setImporting(v=>!v)}><FolderOpen data-icon="inline-start"/>{importing?L('返回技能选择','Back to skills'):L('导入来源','Import a source')}</Button></div>
 {!importing&&<Tabs value={tab} onValueChange={setTab}><TabsList><TabsTrigger value="recommended">{L('角色推荐','Role recommendations')}</TabsTrigger><TabsTrigger value="all">{L('全部技能','All skills')}</TabsTrigger></TabsList><Input aria-label={L('搜索技能','Search skills')} type="search" placeholder={L('搜索名称或用途','Search by name or purpose')} value={query} onChange={e=>setQuery(e.target.value)}/>
 <TabsContent value="recommended" className="wf-picker-scroll">{recommendations.map(s=>row(s,s.defaultSelected===false?L('可选补充','Optional'):L('角色推荐','Recommended for this role')))}{!recommendations.length&&<p className="wf-muted">{L('暂时没有匹配的推荐，可浏览全部技能或导入来源。','No matching recommendations. Browse all skills or import a source.')}</p>}</TabsContent>
 <TabsContent value="all" className="wf-picker-scroll">{catalog?.error&&<Alert><AlertDescription>{L('暂时无法刷新，保留已缓存的技能。','Could not refresh. Cached skills are preserved.')}<Button variant="outline" size="sm" onClick={()=>void load()}>{L('重试','Retry')}</Button></AlertDescription></Alert>}{!catalog?<p role="status">{L('正在读取技能…','Loading skills…')}</p>:storeEntries.map(s=>row({capabilityProtocol:s.capabilityProtocol,name:s.entityName,label:L(s.title.zh,s.title.en),purpose:L(s.summary.zh,s.summary.en),installationChannel:catalog?.source?.title,repository:s.repository,contentSource:s.contentSource,publisher:s.publisher,license:s.license,validation:s.validation,runtime:L(s.runtime.zh,s.runtime.en),source:{kind:'store',sourceId:catalog.source!.id,listingId:s.id,version:s.release.version,packageDigest:s.release.packageDigest,artifactSha256:s.release.artifactSha256},usage:{mode:'when-relevant',when:L(s.summary.zh,s.summary.en),whenNot:L('仅在适用于当前任务时使用。','Use only when relevant to the task.')},selectionOrigin:{kind:'user-selected'}},s.publisher+' · '+s.release.version))}{installedEntries.map(s=>row({capabilityProtocol:s.capabilityProtocol,name:s.name,label:s.displayName||s.name,purpose:s.displayDescription||s.description,provenance:s.provenance,source:{kind:'installed',skillId:s.id,revision:s.revision,version:s.version}},L('自定义技能','Custom skill')))}{catalog&&!storeEntries.length&&!installedEntries.length&&<p className="wf-muted">{L('没有匹配技能，请换一个关键词。','No matches. Try another search term.')}</p>}</TabsContent></Tabs>}
 {importing&&<div className="wf-picker-scroll"><div className="wf-import-heading"><div><strong>{L('本地技能目录','Local skill directory')}</strong><p className="wf-muted">{L('选择包含 SKILL.md 的目录，预览后加入声明。','Choose a directory containing SKILL.md, then review it.')}</p></div><Button variant="outline" disabled={busy} onClick={()=>void inspect(true)}><FolderOpen data-icon="inline-start"/>{L('选择目录','Choose directory')}</Button></div>
 <form onSubmit={e=>{e.preventDefault();void inspect(false);}}><FieldGroup><FormField label={L('GitHub 仓库','GitHub repository')} value={repository} onChange={setRepository} placeholder="https://github.com/owner/repository" required/><FormField label={L('技能子目录','Skill subdirectory')} value={directory} onChange={setDirectory} placeholder="skills/example" required/><FormField label={L('分支、标签或提交（可选）','Branch, tag or commit (optional)')} value={ref} onChange={setRef}/><Button type="submit" variant="outline" disabled={busy||!repository||!directory}>{busy?<LoaderCircle className="animate-spin" data-icon="inline-start"/>:null}{L('解析并预览','Resolve and preview')}</Button></FieldGroup></form>
 {preview&&<div className="wf-import-preview"><strong>{preview.label}</strong><p>{preview.purpose}</p>{preview.provenance&&<p className="wf-muted">{preview.provenance.kind==='github'?preview.provenance.repository+' · '+preview.provenance.directory+' @ '+preview.provenance.commit?.slice(0,12):preview.provenance.path}</p>}<p className="wf-muted">{L('已固定来源，添加到选择后随专家配置一起准备。','Source frozen. Add it to prepare with the expert configuration.')}</p><Button variant="outline" onClick={()=>{toggle(preview);setPreview(null);}}>{L('加入选择','Add to selection')}</Button></div>}</div>}
 <DialogFooter><span className="wf-muted">{L('已选','Selected')} {draft.length} / 20 · {L('包含所有来源','Across all sources')}</span><Button variant="outline" onClick={close}>{L('取消','Cancel')}</Button><Button disabled={draft.length>20} onClick={()=>apply(draft)}>{L('完成选择','Apply selection')}</Button></DialogFooter></DialogContent></Dialog></>;
}

/** Read-only metadata. Expanding details never selects or installs a skill. */
export function SkillInformation({skill}:{skill:SkillDeclaration}){
 const L=useCopy();const rows=[
 [L('推荐理由','Why this role'),skill.reason],
 [L('何时使用','When to use'),skill.usage?.when],
 [L('使用边界','When to skip'),skill.usage?.whenNot],
 [L('安装渠道','Installation channel'),skill.source.kind==='store'?skill.installationChannel||skill.source.sourceId:undefined],
 [L('固定版本','Fixed release'),skill.source.kind==='store'?skill.source.version:undefined],
 [L('上游来源','Upstream source'),skill.repository?`${skill.repository.url}
${skill.repository.directory}
${skill.repository.commit}`:skill.provenance?.kind==='github'?`${skill.provenance.repository}
${skill.provenance.directory}
${skill.provenance.commit}`:skill.provenance?.path],
 [L('许可证（上游声明）','License (upstream declaration)'),skill.license],
 [L('运行要求','Runtime requirements'),skill.runtime],
 [L('制品校验时间','Package verified'),skill.validation?.packageVerifiedAt],
 [L('源码核验时间','Source checked'),skill.validation?.sourceCheckedAt],

 [L('内容摘要','Content digest'),skill.source.kind==='store'?skill.source.packageDigest:undefined]
 ];return <dl className="wf-role-definition">{rows.filter(([,value])=>value).map(([label,value])=><div key={label}><dt>{label}</dt><dd className="wf-source-value">{value}</dd></div>)}</dl>;
}
