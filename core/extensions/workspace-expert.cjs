'use strict';
const fields=['id','projectId','extensionId','revision'];

const personalFields=[...fields,'source','expertRevision'];
const keys=choice=>choice?.source==='workforce'?personalFields:fields;
const grants=new WeakMap();
function permits(snapshot,projectId,operation){
 return snapshot.projectId===projectId && grants.get(snapshot)?.has(operation);
}

function validChoice(choice,projectId) {
 return !!choice && typeof choice==='object' && !Array.isArray(choice) &&
   Object.keys(choice).length===keys(choice).length &&
   fields.every(k=>typeof choice[k]==='string' && choice[k].length>0 && choice[k].length<=160) &&
   choice.projectId===projectId && /^ext-project-[a-f0-9]{64}$/.test(projectId) &&
   /^[a-f0-9]{64}$/.test(choice.revision) && (choice.source==='workforce'?
    /^[a-zA-Z0-9_-]+$/.test(choice.id)&&Number.isSafeInteger(choice.expertRevision)&&choice.expertRevision>0:
    choice.source===undefined&&/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(choice.id));
}

function requestedChoice(input,previous,draft) {
 if(previous){
  if(input.workspaceExpert!==undefined && (!validChoice(input.workspaceExpert,previous.workspaceExpert?.projectId)||!keys(previous.workspaceExpert).every(k=>previous.workspaceExpert && input.workspaceExpert?.[k]===previous.workspaceExpert[k])))
   throw Error('此任务的专家已固定，请新建任务切换专家。');
  const saved=previous.workspaceExpert;
  return saved && Object.fromEntries(keys(saved).map(k=>[k,saved[k]]));
 }
 // Explicit null clears an expert on an editable draft.
 return input.workspaceExpert===undefined ? draft?.workspaceExpert : input.workspaceExpert;
}

const unavailable='专家、技能或项目权限已变化，请检查「我的专家」或新建任务重新选择。';
async function personalRole(workforce,choice){
 const role=(await workforce?.snapshot())?.employees.find(e=>e.id===choice.id);
 if(!role||role.status!=='ready'||role.revision!==choice.expertRevision)throw Error(unavailable);
 return role;
}

// The directory receives only a normal list request. No role id, skill or prompt crosses this boundary.
async function bindingFor(service,project,choice,env,role){
 const {router,workspace,owner}=env;
 const {compatibility}=await require('./workspace.cjs').workspaceRequest({
   service,router,workspace,owner,workforce:role?{snapshot:async()=>({employees:[role]})}:null
 },{action:'compatibility',extensionId:choice.extensionId,revision:choice.revision,
    scope:project.provider.scope,id:project.provider.externalProjectId});
 const result=(role?compatibility.experts:compatibility.bundled).find(e=>e.id===choice.id);
 if(compatibility.projectId!==project.id||!result?.bindings.length)throw Error(unavailable);
 return result.bindings;
}

async function personalSnapshot(service,project,choice,env){
 const role=await personalRole(env.workforce,choice);
 const bindings=await bindingFor(service,project,choice,env,role);
 const ids=role.requirements.map(r=>r.skillId);
 const {snapshots}=await env.workforce.skills.prepare(ids,{inputToolsEnabled:false});
 if(snapshots.length!==ids.length||snapshots.some((s,i)=>s.id!==ids[i])||
    snapshots.reduce((n,s)=>n+s.body.length,0)>100000)throw Error(unavailable);
 const skills=snapshots.map(({id,name,version,hash,body,description},i)=>({
   id,name,version,hash,body,description,usage:role.skills[i].usage||{mode:'when-relevant',when:role.skills[i].purpose}
 }));
 const confirmed=await personalRole(env.workforce,choice);
 if(!require('node:util').isDeepStrictEqual(confirmed.requirements,role.requirements))throw Error(unavailable);
 // IPC and resumed drafts need not preserve the order of choice fields.
 const identity=Object.fromEntries(personalFields.map(key=>[key,choice[key]]));
 const snapshot={...identity,title:role.name,templateRef:role.templateRef||null,protocolVersion:1,
   modelChoice:env.model,bindings,skills:skills.map(({id,name,version,hash},i)=>({
    id,name,version:version||null,hash,source:role.skills[i].source
   }))};
 const guidance=require('../workforce/service.cjs').roleInstructions({...role,skills})+
   '\nRead-only project. Use only these project operations. No writes, shell or filesystem.\n';
 const instructions=guidance+JSON.stringify(bindings);
 snapshot.fingerprint=require('node:crypto').createHash('sha256').update(JSON.stringify([snapshot,instructions])).digest('hex');
 const displaySkills=skills.map((skill,i)=>{
   const declaration=role.skills[i];
   const needs=declaration.capabilityProtocol;
   const relevant=new Set([...(needs?.requires||[]),...(needs?.optional||[])]);
   return {name:skill.name,label:declaration.label||skill.name,version:declaration.source?.version||skill.version,
     operations:bindings.filter(b=>relevant.has(b.id)).map(b=>b.operation)};
 });
 return {snapshot,guidance,displaySkills,description:role.domain};
}

async function resolveExpert(service,project,choice,env) {
 const stale='工程专家或扩展版本已变化，请新建任务重新选择专家。';
 if(!validChoice(choice,project.id)||choice.extensionId!==project.provider.extensionId)throw Error(stale);
 const provider=()=>service.items.find(i=>i.id===choice.extensionId);
 const item=provider(),generation=item?.generation;
 const assertCurrent=()=>{
  const current=provider();
  if(!current?.enabled||!current.trusted||current.pending||current.kind!=='package'||
     current.active!==choice.revision||current.generation!==generation)throw Error(stale);
 };
 assertCurrent();
 if(choice.source==='workforce'){
  const {snapshot,guidance,displaySkills,description}=await personalSnapshot(service,project,choice,env);
  const verify=current=>{
    assertCurrent();
    if(current.fingerprint!==snapshot.fingerprint)throw Error(unavailable);
  };
  verify(env.previous||snapshot);
  const operations=new Map(snapshot.bindings.map(b=>[b.id,b.operation]));
  grants.set(snapshot,new Set(operations.values()));
  // Keep the original fingerprint for 15.2 conversations. Resolve logical names
  // only in the per-turn instructions, never in a saved role or signed document.
  const resolveOperation=id=>operations.get(id)??id;
  const resolved=guidance
   .replace(/(?<![\w.-])[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+@[1-9][0-9]{0,2}(?![\w-])/g,resolveOperation)
   +JSON.stringify([...new Set(operations.values())]);
  return {snapshot,activity:require('./expert-activity.cjs').describe(item,displaySkills,operations.values(),description),instructions:resolved,resolveOperation,assertCurrent,revalidate:async()=>{
    verify((await personalSnapshot(service,project,choice,env)).snapshot);
  }};
 }
 const profile=item.manifest.contributes.workspace.experts?.find(e=>e.id===choice.id);
 const record=item.revisions?.find(r=>r.digest===choice.revision);
 if(!profile||!record)throw Error(stale);
 let verified;
 try{
  verified=await service.packages.workspaceExpert(record.relativePath,choice);
 }catch{throw Error('无法验证工程专家的技能文件，请检查扩展版本或重新安装扩展。');}
 assertCurrent();
 if(!require('node:util').isDeepStrictEqual(verified.profile,profile))throw Error(stale);
 const title=service.localized(item,profile.title);
 const instructions=[
  'The user selected a read-only workspace expert. Follow its guidance only within the authorized operations for this project. Do not submit jobs, modify data or use other tools.',
  'Role: '+JSON.stringify(title),
  ...verified.instructions
 ].join('\n\n');
 const snapshot={...choice,title};
 const activity=require('./expert-activity.cjs').describe(item,profile.skills.map(name=>({name,label:name})),profile.operations,service.localized(item,profile.description));
 if(profile.capabilityProtocol&&env){
  const revalidate=async()=>{
   const bindings=await bindingFor(service,project,choice,env);
   assertCurrent();
   grants.set(snapshot,new Set(bindings.map(b=>b.operation)));
  };
  await revalidate();
  return {snapshot,activity,instructions,assertCurrent,revalidate};
 }
 return {snapshot,activity,instructions,assertCurrent};
}
module.exports={permits,personalRole,requestedChoice,resolveExpert,validChoice};
