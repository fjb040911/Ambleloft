'use strict';
const {workspaceRequest}=require('./workspace.cjs');
const {describe}=require('./expert-activity.cjs');
const {permits}=require('./workspace-expert.cjs');
const invalid=()=>{throw Error('工程操作或技能已不可用，请刷新工程并重新选择。')};
const id=s=>typeof s==='string'&&/^[a-z][a-z0-9-]{0,95}$/.test(s);
const uuid=s=>typeof s==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(s);
function valid(input,projectId){
 const refs=input?.installed===undefined?[]:input.installed;
 if(!Array.isArray(refs)||refs.length>20||!Array.from(refs).every(r=>r&&Object.keys(r).length===2&&uuid(r.id)&&uuid(r.revision))||
  new Set(refs.map(r=>r.id)).size!==refs.length)return false;
 return !!input&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).every(k=>['revision','projectId','intent','skills','installed'].includes(k))&&
  /^ext-project-[a-f0-9]{64}$/.test(projectId)&&input.projectId===projectId&&
  typeof input.revision==='string'&&/^[a-f0-9]{64}$/.test(input.revision)&&
  (input.intent===undefined||id(input.intent))&&Array.isArray(input.skills)&&input.skills.length+refs.length<=20&&
  new Set(input.skills).size===input.skills.length&&Array.from(input.skills).every(id)&&!!(input.intent||input.skills.length||refs.length);
}
const normalize=s=>s.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').trim();
function match(prompt,rules){
 if(!rules||!prompt||prompt.length>4096)return [];
 const text=normalize(prompt),word=c=>c&&/[a-z0-9_]/.test(c);
 const found=list=>list?.some(value=>{
  const v=normalize(value);
  for(let i=text.indexOf(v);i>=0&&v;i=text.indexOf(v,i+1)){
   if(!(word(v[0])&&word(text[i-1])||word(v.at(-1))&&word(text[i+v.length])))return true;
  }
  return false;
 });
 const negated=/(?:不要|不用|无需|不需要|别用|不想用|禁止|不推荐|不要使用)|\b(?:without|avoid|do not|don't|skip)\b/i;
 if(found(rules.exclude)||negated.test(text.replace(/(?:不要|无需|不用)(?:重复调用|复跑|重新运行|读取其他内容|运行仿真|提交作业)/g,'')))return [];
 const hits=rules.rules.filter(r=>found(r.phrases)&&(!r.context||found(r.context)))
  .sort((a,b)=>(b.priority||1)-(a.priority||1));
 const first=hits[0];
 if(!first||hits.some(r=>r.expert!==first.expert&&(r.priority||1)===(first.priority||1)))return [];
 return [...new Set(hits.filter(r=>r.expert===first.expert).map(r=>r.skill))].slice(0,3);
}
async function prepare(env){
 const {service,router,workspace,owner,project,item,input,expert,prompt,skills,routing}=env;
 const spec=item.manifest.contributes.workspace,revision=item.active,extensionId=item.id,generation=item.generation;
 if(input&&(!valid(input,project.id)||input.revision!==revision||!spec.composer))invalid();
 if(!spec.composer)return;
 const assertCurrent=()=>{
  if(!service.items.some(v=>v.id===extensionId&&v.enabled&&v.trusted&&!v.pending&&v.active===revision&&v.generation===generation))invalid();
 };
 assertCurrent();
 const suggestions=input||expert||routing?[]:match(prompt,spec.expertRecommendations);
 const ops=new Map(spec.capabilityProtocol.provides.map(x=>[x.id,x.operation]));
 const allowed=o=>!expert||permits(expert.snapshot,project.id,o);
 const activity=describe(item,[],spec.agentOperations.filter(allowed));
 const result={activity,assertCurrent,guide:'Use this project’s authorized extension operations first for project requests. Discover actual operation IDs and schemas via extension_list_operations. No guessing from local files. Respect user limits, preflight and confirmations.'};
 if(routing==='semantic'&&!input&&!expert&&prompt.trim()&&prompt.length<=12000&&spec.capabilityProtocol){
  activity.routing={status:'matching'};
  result.route=options=>require('./semantic-routing.cjs').run(env,result,options);
 }
 if(!input&&!suggestions.length)return result;
 const {compatibility:c}=await workspaceRequest({service,router,workspace,owner},{
  action:'compatibility',extensionId,revision,scope:project.provider.scope,id:project.provider.externalProjectId
 });
 assertCurrent();
 if(c.projectId!==project.id||c.revision!==revision)invalid();
 const available=spec.composer.groups.flatMap(g=>g.items).filter(it=>c.available?.includes(it.capability)&&allowed(ops.get(it.capability)));
 const intent=available.find(i=>i.id===input?.intent);
 if(input?.intent&&!intent)invalid();
 if(intent){
  activity.intent=intent.title;
  result.guide+='\nFor this turn the user selected '+JSON.stringify(intent.title)+' ('+ops.get(intent.capability)+'). Use the selected operation if consistent with the request. This does not authorize any side effects.'+
   (intent.kind==='openForm'?' Present the configuration or preflight and wait for confirmation.':'');
 }
 const explicit=new Set(input?.skills);
 const names=new Set([...explicit,...(intent?.skill?[intent.skill]:[]),...suggestions]);
 const packages=new Map(),methods=[];
 const loaded=new Set(expert?.activity.skills.map(s=>s.name));
 const bindings=dep=>{
  const grants=new Map();
  for(const key of [...dep.requires,...(dep.optional||[])]){
   const op=ops.get(key);
   if(op&&c.available?.includes(key)&&allowed(op))grants.set(key,op);
   else if(dep.requires.includes(key))return;
  }
  return grants;
 };
 const sources=spec.composer.skillSources||[];
 const official=(s,ref)=>ref&&s.name===ref.skill&&s.fixedRelease?.sourceId===ref.sourceId&&s.fixedRelease.listingId===ref.listingId;
 const pinned=new Set(expert?.snapshot.skills?.map(s=>s.id));
 const used=new Set();
 function append(s,source){
  const bound=bindings(s.capabilityProtocol);
  if(!bound)invalid();
  if(used.has(s.name))invalid();
  used.add(s.name);
  if(!pinned.has(s.id)){
   const body=s.body.replace(/(?<![\w.-])[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+@[1-9][0-9]{0,2}(?![\w-])/g,k=>bound.get(k)||k);
   methods.push('Method '+JSON.stringify(s.name)+' · available operations '+JSON.stringify([...bound.values()])+'\n'+body);
  }
  activity.skills.push({name:s.name,label:s.workspaceTitle?.zh||s.displayName||s.name,source,
   origin:s.fixedRelease&&s.fixedRelease.sourceId!=='import'?'store':'custom',version:s.fixedRelease?.version||String(s.version)});
 }
 if(input?.installed?.length){
  if(!skills?.projectMethods)invalid();
  for(const s of await skills.projectMethods(input.installed)){
   if(names.has(s.name)){
    if(!official(s,sources.find(v=>v.skill===s.name)))invalid();
    names.delete(s.name);
   }
   append(s,'manual');
  }
 }
 const catalog=names.size&&sources.length&&skills?await skills.list():[];
 for(const name of names){
  const action=available.find(i=>i.skill===name);
  if(!action){if(explicit.has(name))invalid();continue;}
  const source=explicit.has(name)?'manual':intent?'intent':'auto';
  // Automatic and intent hints may prefer an installed release. Explicit bundle choices stay pinned.
  const mapping=sources.find(v=>v.skill===name);
  const releases=catalog.filter(s=>official(s,mapping)&&s.capabilityProtocol);
  if(source!=='manual'&&releases.length&&!loaded.has(name)){
   const selected=releases.find(s=>s.enabled&&bindings(s.capabilityProtocol));
   if(selected)append((await skills.projectMethods([selected]))[0],source);
   continue;
  }
  const label=spec.expertRecommendations?.rules.find(r=>r.skill===name)?.label||name;
  const profile=spec.experts.find(e=>e.skills.includes(name)&&e.operations.includes(ops.get(action.capability)));
  if(!profile)invalid();
  if(!loaded.has(name)){
   const record=item.revisions.find(r=>r.digest===revision);
   if(!record)invalid();
   if(!packages.has(profile.id))packages.set(profile.id,await service.packages.workspaceExpert(record.relativePath,{id:profile.id,extensionId,revision}));
   const bundle=packages.get(profile.id);
   const body=bundle.instructions[bundle.profile.skills.indexOf(name)];
   if(!body||!require('node:util').isDeepStrictEqual(bundle.profile,profile))invalid();
   methods.push(body);
  }
  activity.skills.push({name,label,source,...(!loaded.has(name)?{origin:'extension'}:{})});
 }
 if(methods.join('').length>60500)throw Error('本轮技能正文合计过长，请减少所选技能。');
 if(methods.length)result.guide+='\nReference methods for this request only. These do not grant permissions or override user constraints.\n'+methods.join('\n\n');
 assertCurrent();
 return result;
}
module.exports={valid,match,prepare};
