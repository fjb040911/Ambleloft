import {useEffect,useMemo,useState} from 'react';
import {Sparkles,UserRoundCheck,X} from 'lucide-react';
import {Button} from './components/ui/button';
import {useLanguage} from './i18n';
import {useSkills} from './skills';
import {suggestProject} from './workspace-recommendation';
import type {ExtensionSnapshot,ProviderDirectory,WorkspaceExpertChoice,WorkspaceInput,AgentRun} from './types';

export function WorkspaceRecommendation({entry,data,projectId,prompt,choose,run}:{
 entry:ExtensionSnapshot['installed'][number];data?:ProviderDirectory['compatibility'];
 projectId:string;prompt:string;choose:(choice:WorkspaceExpertChoice|null,input?:WorkspaceInput)=>void;run?:AgentRun;
}){
 const en=useLanguage()==='en';
 const {skills}=useSkills();
 const activity=run?.expertActivity;
 const hint=useMemo(()=>suggestProject(prompt,projectId,entry,data,skills,run?{
  operations:activity?.operations.map(o=>o.id),loaded:activity?.skills.map(s=>s.name)
 }:undefined),[prompt,projectId,entry,data,skills,run,activity]);
 const key=hint?JSON.stringify([hint.choice,hint.input,hint.skills]):'';
 const [settled,setSettled]=useState('');
 useEffect(()=>{
  if(!key){setSettled('');return;}
  const timer=setTimeout(()=>setSettled(key),220);
  return ()=>clearTimeout(timer);
 },[key]);
 if(!hint||settled!==key)return null;
 const role=!!hint.choice;
 const title=role?hint.title:hint.skills.join(' / ');
 const reason=[(en?'Local preview “':'本地预览「')+hint.reason+(en?'”':'」'),role?(en?'Read only':'只读'):(en?'This turn':'本轮'),
  hint.model,role?hint.skills.join(' / '):''].filter(Boolean).join(' · ');
 return <div data-expert-recommendation="" className="flex min-w-0 items-center gap-2 rounded-lg bg-muted px-2 py-1.5 text-sm">
  {role?<UserRoundCheck className="size-4 shrink-0 text-muted-foreground"/>:<Sparkles className="size-4 shrink-0 text-muted-foreground"/>}
  <div role="status" className="min-w-0 flex-1">
   <div className="truncate font-medium" title={title}>{role?(en?'Suggested expert':'推荐专家'):(en?'Suggested skills':'推荐技能')} · {title}</div>
   <div className="truncate text-xs text-muted-foreground" title={reason}>{reason}</div>
  </div>
  {(role||hint.input)&&<Button type="button" size="sm" variant="outline" aria-label={(en?'Use suggestion: ':'采用推荐：')+title}
   title={reason} onClick={()=>choose(hint.choice||null,hint.input)}>{en?'Use':'采用'}</Button>}
  <Button type="button" size="icon-sm" variant="ghost" aria-label={en?'Dismiss for this task':'本任务不再推荐'} onClick={()=>choose(null)}><X/></Button>
 </div>;
}
