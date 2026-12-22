'use strict';
// Compatibility metadata only. No tool calls, grants, or implicit global providers.
const keyPattern=/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+@[1-9][0-9]{0,2}$/;
const key=v=>typeof v==='string'&&v.length<=96&&keyPattern.test(v);
const ensure=ok=>{if(!ok)throw Error('INVALID_CAPABILITY_PROTOCOL')};
const object=(v,allowed)=>ensure(v&&typeof v==='object'&&!Array.isArray(v)&&
 Object.keys(v).every(k=>allowed.includes(k)));
function keys(list,limit){
 ensure(Array.isArray(list)&&list.length<=limit&&new Set(list).size===list.length&&Array.from(list).every(key));
 return [...list].sort();
}
function requirements(protocol){
 object(protocol,['version','requires','optional']);
 ensure(protocol.version===1);
 const required=keys(protocol.requires,32);
 const optional=protocol.optional===undefined?[]:keys(protocol.optional,32);
 ensure(required.length>0&&optional.every(id=>!required.includes(id)));
 return {version:1,requires:required,...(optional.length?{optional}:{})};
}
function metadata(record){
 return record.capabilityProtocol===undefined?{}:{capabilityProtocol:requirements(record.capabilityProtocol)};
}
function providers(protocol){
 if(protocol===undefined)return new Map();
 object(protocol,['version','provides']);
 const entries=protocol.provides;
 ensure(protocol.version===1&&Array.isArray(entries)&&entries.length>0&&entries.length<=64);
 const index=new Map();
 for(const entry of entries){
  object(entry,['id','operation']);
  ensure(key(entry.id)&&!index.has(entry.id)&&typeof entry.operation==='string'&&entry.operation.length>0&&entry.operation.length<=160);
  index.set(entry.id,entry.operation);
 }
 return index;
}
function checkManifest(manifest){
 const w=manifest.contributes.workspace,provided=providers(w.capabilityProtocol);
 for(const operation of provided.values()){
  const op=manifest.operations?.find(o=>o.id===operation);
  ensure(w.agentOperations.includes(operation)&&op?.projectScoped===true&&op.effect==='read'&&op.exposeTo.includes('agent'));
 }
 for(const e of w.experts||[]){
  if(e.capabilityProtocol===undefined)continue;
  const {requires,optional=[]}=requirements(e.capabilityProtocol);
  for(const id of [...requires,...optional])ensure(provided.has(id)&&e.operations.includes(provided.get(id)));
 }
 if(w.composer){
  const ids=new Set();
  ensure(w.composer.title.trim());
  const methods=new Set(w.composer.groups.flatMap(g=>g.items.map(i=>i.skill)));
  const listings=new Set();
  for(const source of w.composer.skillSources||[]){
   const listing=source.sourceId+'/'+source.listingId;
   ensure(methods.delete(source.skill)&&!listings.has(listing));
   listings.add(listing);
  }
  if(w.composer.openView)ensure(w.views?.some(v=>v.type==='projectPage'&&v.id===w.composer.openView));
  for(const group of w.composer.groups){
   ensure(group.title.trim());
   for(const item of group.items){
    ensure(item.title.trim()&&!ids.has(item.id)&&provided.has(item.capability));
    ids.add(item.id);
    if(item.skill)ensure(w.experts?.some(e=>e.skills.includes(item.skill)&&e.operations.includes(provided.get(item.capability))));
   }
  }
 }
 const hints=w.expertRecommendations;
 if(hints){
  const templates=new Map();
  for(const rule of hints.rules){
   const expert=w.experts?.find(e=>e.id===rule.expert);
   ensure(expert?.capabilityProtocol&&expert.skills.includes(rule.skill));
   ensure(rule.label.trim()&&[...rule.phrases,...(rule.context||[]),...(hints.exclude||[])].every(p=>p.trim().length>=2));
   if(templates.has(rule.expert))ensure(templates.get(rule.expert)===rule.templateId);
   templates.set(rule.expert,rule.templateId);
  }
 }
 return provided;
}
function subset(available,provided){
 if(available===undefined)return undefined;
 const ids=keys(available,64);
 ensure(ids.every(id=>provided.has(id)));
 return ids;
}
function match(role,provided,available){
 const required=new Set(),optional=new Set();
 // A saved expert's skills are the user's selected set, not all recommendations.
 for(const record of [role,...role.skills]){
  if(record.capabilityProtocol===undefined)continue;
  const needs=requirements(record.capabilityProtocol);
  for(const id of needs.requires)required.add(id);
  for(const id of needs.optional||[])optional.add(id);
 }
 const granted=new Set(subset(available,provided));
 const needed=[...required].sort(),extra=[...optional].filter(id=>!required.has(id)).sort();
 const missing=needed.filter(id=>!granted.has(id));
 const optionalMissing=extra.filter(id=>!granted.has(id));
 const status=!required.size?'undeclared':available===undefined?'unknown':missing.length?'missing':
   role.status!=='ready'?'not-ready':optionalMissing.length?'degraded':'compatible';
 const bindings=['compatible','degraded'].includes(status)?
  [...needed,...extra].filter(id=>granted.has(id)).map(id=>({id,operation:provided.get(id)})):[];
 return {id:role.id,revision:role.revision,status,missing:available===undefined?[]:missing,
   optionalMissing:available===undefined?[]:optionalMissing,bindings};
}
module.exports={requirements,metadata,providers,checkManifest,subset,match};
