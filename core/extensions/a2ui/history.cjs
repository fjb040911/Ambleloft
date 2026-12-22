'use strict';
// Compatibility must be declared by the current package, never by a stored action.
function reader(item,record){
 const matches=item.manifest.operations.filter(op=>{
  const input=op.inputSchema?.properties,output=op.outputSchema?.properties;
  return op.projectScoped&&op.effect==='read'&&op.exposeTo?.length===1&&op.exposeTo[0]==='page'&&
    input?.historyFor?.enum?.includes(record.operationId)&&output?.a2ui&&output.historyMode&&output.a2uiPatch;
 });
 return matches.length===1?matches[0]:undefined;
}
function prefill(op,record){
 const schema=op.inputSchema.properties.prefill;
 if(!schema||schema.type!=='object'||schema.additionalProperties!==false||record.reviewCycle||record.input?.reviewedChange!==undefined)return {};
 const entries=Object.entries(record.input||{}).filter(([k,v])=>Object.hasOwn(schema.properties||{},k)&&
  !/proof|token|password|secret|credential|signature|authorization|projectId|taskRef|reviewedChange/i.test(k)&&
  ['string','boolean','number'].includes(typeof v));
 // Never silently turn an incomplete, edited or reviewed request into a new operation.
 if(entries.length!==Object.keys(record.input||{}).filter(k=>k!=='projectId').length)return {};
 return {prefill:Object.fromEntries(entries)};
}
// Project only visible data bindings. No buttons, editors, links, unbound
// fields or credentials are needed to display a historical result.
function snapshot(surface){
 const model={};
 for(const {updateDataModel:u} of surface.messages)if(u)model[u.path.slice(1)]=u.value;
 const get=b=>b['@path'].slice(1).split('/').reduce((o,k)=>o&&typeof o==='object'&&Object.hasOwn(o,k)?o[k]:undefined,model);
 const items=[],view={};
 for(const item of surface.items){
  const field={Text:'text',Table:'rows',Metrics:'items',LineChart:'series'}[item.component];
  if(!field||item.visible&&get(item.visible)!==true)continue;
  const value=typeof item[field]==='string'?item[field]:get(item[field]);
  if(value==null||value==='')continue;
  const key='v'+items.length;
  view[key]=value;
  const copy={...item,[field]:{'@path':'/view/'+key}};
  delete copy.visible;
  items.push(copy);
 }
 const [header,components]=surface.messages;
 const root={id:'root',component:'Column',children:items.map(i=>i.id)};
 return [header,{version:components.version,updateComponents:{surfaceId:surface.id,components:[root,...items]}},
   {version:'1.0',updateDataModel:{surfaceId:surface.id,path:'/view',value:view}}];
}
module.exports={reader,prefill,snapshot};
