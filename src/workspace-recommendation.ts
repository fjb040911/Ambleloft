import type {ExtensionSnapshot,ProviderDirectory,WorkspaceExpertChoice,WorkspaceMatch} from './types';

type Provider=ExtensionSnapshot['installed'][number];
type Compatibility=NonNullable<ProviderDirectory['compatibility']>;
export type ExpertSuggestion={
  choice:WorkspaceExpertChoice; title:string; reason:string; skills:string[];
};

const normalize=(value:string)=>value.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').trim();
const word=(c:string|undefined)=>!!c&&/[a-z0-9_]/.test(c);
function findPhrase(text:string,phrases:string[]){
  for(const phrase of phrases){
    const key=normalize(phrase);
    if(!key)continue;
    for(let i=text.indexOf(key);i>=0;i=text.indexOf(key,i+1)){
      if(word(key[0])&&word(text[i-1]))continue;
      if(word(key.at(-1))&&word(text[i+key.length]))continue;
      return phrase;
    }
  }
}
const eligible=(match?:WorkspaceMatch)=>!!match?.bindings.length&&
  (match.status==='compatible'||match.status==='degraded')&&!match.denied.length&&!match.missing.length;

// No provider call, draft telemetry, implicit skill install or operation authorization.
export function recommendExpert(prompt:string,projectId:string,entry?:Provider,data?:Compatibility):ExpertSuggestion|undefined {
  const config=entry?.workspace?.expertRecommendations;
  if(!entry?.enabled||!entry.trusted||!entry.active||config?.version!==1||
     !data?.available?.length||data.projectId!==projectId||data.revision!==entry.active||
     !prompt.trim()||prompt.length>4096)return;
  const text=normalize(prompt);
  if(findPhrase(text,config.exclude||[]))return;
  const hits=config.rules.flatMap(rule=>{
    const reason=findPhrase(text,rule.phrases);
    if(!reason||rule.context&&!findPhrase(text,rule.context))return [];
    return [{rule,reason,priority:rule.priority??1}];
  }).sort((a,b)=>b.priority-a.priority);
  const top=hits[0];
  // Never substitute a weaker intent for an unavailable or ambiguous winner.
  if(!top||hits.some(h=>h.priority===top.priority&&h.rule.expert!==top.rule.expert))return;
  const {expert,templateId}=top.rule;
  const profile=entry.workspace?.experts?.find(e=>e.id===expert);
  if(!profile||!eligible(data.bundled.find(m=>m.id===expert)))return;
  const related=new Map<string,string>();
  for(const {rule} of hits){
    if(profile.skills.includes(rule.skill)&&!related.has(rule.skill))related.set(rule.skill,rule.label);
  }
  const saved=templateId?data.experts.filter(e=>e.templateId===templateId):[];
  const candidates=saved.filter(e=>eligible(e)&&[...related.keys()].every(name=>e.skillNames?.includes(name)));
  // Custom variants are a user choice. Do not bypass a disabled or edited profile.
  if(saved.length&&candidates.length!==1)return;
  const personal=candidates[0];
  const base={extensionId:entry.manifest.id,projectId,revision:entry.active};
  const choice:WorkspaceExpertChoice=personal
    ?{...base,source:'workforce',id:personal.id,expertRevision:personal.revision}
    :{...base,id:expert};
  const skills=[...related].map(([key,label])=>personal?.skillLabels?.[personal.skillNames!.indexOf(key)]||label);
  return {choice,title:personal?.title||profile.title,reason:top.reason,skills};
}

import type {Skill,WorkspaceInput} from './types';

export type ProjectSuggestion={
 title:string; reason:string; skills:string[]; choice?:WorkspaceExpertChoice;
 input?:WorkspaceInput; model?:string;
};

// Only use labels and short descriptions. The contents of a personal method
// are read in the main process after the user accepts and sends the request.
function overlap(text:string,description:string){
 const extract=(s:string)=>normalize(s).slice(0,360).match(/[\p{Script=Han}]+|[a-z][a-z0-9_-]{3,}/gu)||[];
 const words=new Set(extract(text));
 const terms=extract(description);
 const english=terms.filter(v=>/^[a-z]/.test(v)&&words.has(v)&&!['with','from','this','that','what','please','which','using','your','when','only','should'].includes(v));
 if(new Set(english).size>=2)return [...new Set(english)].slice(0,2).join(' ');
 // Require a distinctive consecutive phrase rather than a single shared noun.
 const chinese=terms.filter(v=>v.length>=4&&/\p{Script=Han}/u.test(v));
 for(let size=8;size>=4;size--)for(const term of chinese){
  for(let i=0;i<=term.length-size;i++){
   const phrase=term.slice(i,i+size);
   if(text.includes(phrase)&&!['当前工程','这个工程','当前项目','这个项目','请帮我看','帮我分析','当前任务','给出结果','分析结果','检查一下','帮我检查'].includes(phrase))return phrase;
  }
 }
}
function named(text:string,name:string){
 return name.trim().length>=2&&findPhrase(text,[name]);
}
export function suggestProject(prompt:string,projectId:string,entry:Provider,data:Compatibility|undefined,
 installed:Skill[],continuation?:{operations?:string[];loaded?:string[]}):ProjectSuggestion|undefined{
 const spec=entry.workspace,config=spec?.expertRecommendations;
 if(!entry.enabled||!entry.trusted||!entry.active||!data?.available?.length||data.projectId!==projectId||
  data.revision!==entry.active||!prompt.trim()||prompt.length>4096)return;
 const text=normalize(prompt);
 const negated=/(?:不要|不用|无需|不需要|别用|不想用|禁止|不推荐|不要使用)|\b(?:without|avoid|do not|don't|skip)\b/i;
 if(findPhrase(text,config?.exclude||[])||negated.test(text.replace(/(?:不要|无需|不用)(?:重复调用|复跑|重新运行|读取其他内容|运行仿真|提交作业)/g,'')))return;
 const base=recommendExpert(prompt,projectId,entry,data);
 if(!spec?.composer)return continuation?undefined:base;
 const supported=new Set(spec.capabilityProtocol?.provides.filter(p=>data.available!.includes(p.id)&&
  (!continuation?.operations||continuation.operations.includes(p.operation))).map(p=>p.id));
 const hits=(config?.rules||[]).filter(r=>findPhrase(text,r.phrases)&&(!r.context||findPhrase(text,r.context)))
  .sort((a,b)=>(b.priority||1)-(a.priority||1));
 const top=hits[0];
 if(top&&hits.some(h=>h.expert!==top.expert&&(h.priority||1)===(top.priority||1)))return;
 const relevant=new Set(hits.filter(h=>h.expert===top?.expert).map(h=>h.skill));
 const actions=spec.composer.groups.flatMap(g=>g.items);
 const targets=new Set(actions.filter(i=>i.skill&&relevant.has(i.skill)&&supported.has(i.capability)).map(i=>i.capability));
 if(top&&!targets.size)return;
 const catalog=installed.filter(s=>s.enabled&&!s.builtIn&&s.capabilityProtocol?.requires.length&&
  s.capabilityProtocol.requires.every(id=>supported.has(id)));
 const choices=catalog.flatMap(s=>{
  if(continuation?.loaded?.includes(s.name))return [];
  const release=s.fixedRelease;
  const mapped=release&&spec.composer?.skillSources?.some(m=>m.skill===s.name&&m.listingId===release.listingId&&m.sourceId===release.sourceId);
  const label=s.workspaceTitle?.zh||s.displayName||s.name;
  const explicit=named(text,label)||named(text,s.name)||named(text,s.workspaceTitle?.en||'');
  const matchesRoute=s.capabilityProtocol!.requires.some(id=>targets.has(id));
  const auto=mapped&&matchesRoute&&relevant.has(s.name)&&!!base;
  const phrase=!mapped&&(!targets.size||matchesRoute)&&overlap(text,s.description);
  const reason=explicit||phrase||(auto&&base?.reason);
  if(!reason)return [];
  return [{s,label,reason,score:explicit?4:phrase?3:1}];
 }).sort((a,b)=>b.score-a.score);
 const direct=choices.filter(c=>c.score>1);
 if(direct.length>3||new Set(choices.map(c=>c.s.name)).size!==choices.length)return;
 const roles=continuation?[]:data.experts.flatMap(e=>{
  if(!eligible(e)||e.bindings.some(b=>!data.available!.includes(b.id)))return [];
  const explicit=named(text,e.title);
  const covers=direct.length>0&&direct.every(c=>e.skillIds?.includes(c.s.id));
  if(direct.length&&!covers)return [];
  if(targets.size&&![...targets].some(k=>e.bindings.some(b=>b.id===k)))return [];
  const phrase=!e.templateId&&overlap(text,e.description);
  const reason=explicit||phrase||(covers&&direct[0].reason);
  if(!reason)return [];
  return [{e,reason,score:explicit?5:phrase?4:3}];
 }).sort((a,b)=>b.score-a.score);
 const best=roles[0];
 if(best&&best.score!==roles[1]?.score){
  const {e,reason}=best;
  return {title:e.title,reason,skills:e.skillLabels||[],model:e.modelChoice?.model,
   choice:{source:'workforce',expertRevision:e.revision,id:e.id,extensionId:entry.manifest.id,projectId,revision:entry.active}};
 }
 if(!direct.length&&best)return;
 if(!direct.length&&!continuation&&base?.choice.source){
  return {...base,model:data.experts.find(e=>e.id===base.choice.id)?.modelChoice?.model};
 }
 if(choices.length){
  const picked=choices.slice(0,3);
  return {title:picked.map(c=>c.label).join(' / '),reason:picked[0].reason,skills:picked.map(c=>c.label),
   input:{projectId,revision:entry.active,skills:[],installed:picked.map(({s})=>({id:s.id,revision:s.revision}))}};
 }
 if(!continuation&&base&&!base.choice.source)return {title:base.title,skills:base.skills,reason:base.reason};
}
