import {createHash} from 'node:crypto';
import {pageItems} from './pagination.cjs';
import {searchRoles} from './role-search.mjs';
import {match,subset} from '../extensions/capability-protocol.cjs';
// Discovery only. The runtime always obtains fresh grants from the project.
function compatibleRoles(roles,capabilities){
 if(capabilities===undefined)return roles;
 if(!Array.isArray(capabilities)||capabilities.length>64)throw Error('STORE_INVALID_PAGE');
 const provided=new Map(capabilities.map(id=>[id,id]));
 subset(capabilities,provided);
 return roles.filter(role=>{
  const skills=role.skills.filter(skill=>skill.defaultSelected!==false);
  return match({...role,skills,status:'ready'},provided,capabilities).bindings.length>0;
 });
}
export function rolePage(catalog,page){
 const {query='',category='',tag=''}=page;
 if(typeof query!=='string'||query.length>200||typeof category!=='string'||category.length>120||typeof tag!=='string'||tag.length>120)throw Error('STORE_INVALID_PAGE');
 const revision=createHash('sha256').update(JSON.stringify([catalog.snapshotId,catalog.categories,catalog.items])).digest('hex');
 const candidates=compatibleRoles(catalog.items,page.capabilities);
 const scoped=searchRoles(candidates,query,category);
 const counts=new Map();for(const role of scoped)for(const entry of role.discovery?.tags||[]){const found=counts.get(entry.id);if(found)found.count++;else counts.set(entry.id,{...entry,count:1});}
 const tags=[...counts.values()].sort((a,b)=>b.count-a.count||a.id.localeCompare(b.id));
 const matches=scoped.filter(role=>!tag||role.discovery?.tags.some(entry=>entry.id===tag));
 const result=pageItems(matches,page,[revision,query,category,tag,page.capabilities]);
 const categories=page.capabilities===undefined?catalog.categories:catalog.categories?.filter(c=>candidates.some(r=>r.discovery?.categoryIds.includes(c.id)));
 return {...catalog,categories,...result,pagination:{...result.pagination,tags}};
}
