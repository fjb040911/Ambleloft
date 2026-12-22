import {useEffect,useState} from 'react';
import type {ExtensionSnapshot,Skill} from './types';
import type {RoleDefinition,SkillDeclaration} from './workforce-types';
import {Badge} from './components/ui/badge';
import {useLanguage} from './i18n';

export type ProjectProvider=ExtensionSnapshot['installed'][number];
const useText=()=>{const en=useLanguage()==='en';return (zh:string,english:string)=>en?english:zh};

export function Dependencies({role,project,available}:{role:RoleDefinition;project?:ProjectProvider;available?:string[]}){
 const L=useText();
 const [installed,setInstalled]=useState<ProjectProvider[]>([]);
 useEffect(()=>{
  if(project)return;
  let active=true;
  window.desktop?.extensions?.list().then(s=>{if(active)setInstalled(s.installed)}).catch(()=>{});
  return ()=>{active=false};
 },[project]);
 const required=new Set<string>(),extra=new Set<string>();
 for(const item of [role,...role.skills]){
  const deps=item.capabilityProtocol;
  if(!deps)continue;
  const target='defaultSelected' in item&&item.defaultSelected===false?extra:required;
  deps.requires.forEach(id=>target.add(id));
  deps.optional?.forEach(id=>extra.add(id));
 }
 const ids=[...new Set([...required,...extra])];
 if(!ids.length)return null;
 const providers=(project?[project]:installed).filter(p=>p.workspace?.capabilityProtocol?.provides.some(b=>ids.includes(b.id)));
 return <section className="my-4 space-y-2 text-sm" data-expert-dependencies="">
  <h3 className="font-medium">{L('依赖能力与扩展','Capabilities and extensions')}</h3>
  {!providers.length&&<p className="text-muted-foreground">{L('未找到匹配的扩展','No matching extension found')}</p>}
  {providers.map(p=><div key={p.manifest.id} className="flex flex-wrap items-center gap-2">
    <strong>{p.manifest.name}</strong><span className="text-xs text-muted-foreground">{p.manifest.version}</span>
    <Badge variant="secondary">{!p.enabled||!p.trusted?L('未启用或未信任','Disabled or untrusted'):!project?L('进入工程后校验','Check access in project'):
     [...required].every(id=>available?.includes(id))?L('当前工程可用','Available in project'):L('缺少必需能力','Missing requirements')}</Badge>
  </div>)}
  <div className="divide-y divide-border rounded-md border border-border px-3">{ids.map(id=>{
   const matches=providers.filter(p=>p.workspace?.capabilityProtocol?.provides.some(b=>b.id===id));
   const title=matches.find(p=>p.capabilityTitles?.[id])?.capabilityTitles?.[id];
   return <div key={id} className="flex items-center justify-between gap-3 py-2">
    <div className="min-w-0 [overflow-wrap:anywhere]">{title}<span className="block text-xs text-muted-foreground">{id}{providers.length>1&&' · '+matches.map(p=>p.manifest.name).join(' / ')}</span></div>
    <span className="shrink-0 text-xs text-muted-foreground">{!required.has(id)&&L('可选 · ','Optional · ')}{project?(available?.includes(id)?L('可用','Available'):L('不可用','Unavailable')):matches.length?L('已声明','Declared'):L('未匹配','No match')}</span>
   </div>
  })}</div>
 </section>
}

export function LinkedExperts({sourceId,listingId,version,packageDigest,artifactSha256,installedId,declared}:Partial<NonNullable<Skill['fixedRelease']>>&{installedId?:string;declared?:boolean}){
 const L=useText(),language=useLanguage();
 const [links,setLinks]=useState<{templates:string[];mine:string[]}|null>();
 useEffect(()=>{
  const api=window.desktop?.workforce;
  if(!api||(!sourceId&&!installedId))return;
  let active=true;
  setLinks(undefined);
  const matches=(skill:SkillDeclaration)=>{
   const s=skill.source;
   if(s.kind==='installed')return !!installedId&&s.skillId===installedId;
   return s.kind==='store'&&s.sourceId===sourceId&&s.listingId===listingId&&s.version===version&&
    (!s.packageDigest||s.packageDigest===packageDigest)&&(!s.artifactSha256||!artifactSha256||s.artifactSha256===artifactSha256);
  };
  Promise.all([api.roles(),api.snapshot()]).then(([roles,saved])=>{
   if(active)setLinks({
    templates:roles.items.filter(r=>r.skills.some(matches)).map(r=>(language==='en'?r.en:r.zh).name),
    mine:saved.employees.filter(r=>r.skills.some(matches)).map(r=>r.name)
   });
  }).catch(()=>{if(active)setLinks(null)});
  return ()=>{active=false};
 },[sourceId,listingId,installedId,version,packageDigest,artifactSha256,language]);
 if(links===undefined||links&&!links.mine.length&&!links.templates.length&&!declared)return null;
 return <section className="my-3 space-y-2 text-sm" data-linked-experts="">
  <h3 className="font-medium">{L('关联专家','Linked experts')}{version&&' · '+version}</h3>
  {!links?L('暂时无法读取关联','Links unavailable'):([['templates',L('角色库','Role library')],['mine',L('我的专家','My experts')]] as const).map(([key,title])=>
   <div key={key} className="flex flex-wrap items-center gap-1.5"><span className="text-muted-foreground">{title}</span>
    {links[key].length?links[key].map((name,i)=><Badge className="max-w-full whitespace-normal break-words" variant="secondary" key={i}>{name}</Badge>):L('暂无','None')}</div>)}
 </section>
}
