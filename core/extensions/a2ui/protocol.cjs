'use strict';
// A2UI v1.0 envelopes + a finite, host-rendered catalog. No code, URLs or remote functions.
const {createHash}=require('node:crypto');
const catalogId='urn:ambleloft:shadcn:1';
const name={type:'string',pattern:'^[a-zA-Z][a-zA-Z0-9_]{0,63}$'};
const label={type:'string',maxLength:180};
const binding={type:'object',properties:{'@path':{type:'string',pattern:'^/(draft|view)(/[a-zA-Z][a-zA-Z0-9_]{0,63}){1,2}$'}},required:['@path'],additionalProperties:false};
const dynamic={oneOf:[label,binding]};
const list=(items,maxItems=32)=>({type:'array',items,minItems:1,maxItems});
const object=(properties,required=Object.keys(properties))=>({type:'object',properties,required,additionalProperties:false});
const field=object({name,label,unit:label,min:{type:'integer'},max:{type:'integer'},options:list({type:'integer'},64)},['name','label','unit','min','max']);
const event=object({name,context:{type:'object',maxProperties:24,propertyNames:name,additionalProperties:binding}});
const button={label:dynamic,action:object({event}),variant:{enum:['default','outline','secondary','ghost']}};
const types={
 Column:{children:list(name,40)},Fields:{fields:list(field,12)},Text:{text:dynamic},
 Metrics:{items:binding},Table:{columns:list(label,8),rows:binding},
 ArtifactGallery:{label:dynamic,items:binding,operation:name},
 RasterPreview:{label:dynamic,png:binding},
 LineChart:{title:label,series:binding,xLabel:label,yLabel:label},
 Button:button,Refresh:{operation:name,watch:binding},Home:{label},
 WorkspaceLink:{label,destination:{enum:['project','catalog','import']},scope:{type:'string',minLength:1,maxLength:160},target:{type:'string',maxLength:160}},
 Choice:{name,label,placeholder:label,options:binding},
 SetValue:{label:dynamic,field:name,value:binding}
};
const anyComponent={oneOf:Object.entries(types).map(([kind,props])=>object(
 {id:name,component:{const:kind},...props,visible:binding},['id','component',...Object.keys(props)]))};
let schema;
function schemas(){
 if(schema)return schema;
 const Ajv=require('ajv/dist/2020');
 const ajv=new Ajv({strict:false,ownProperties:true,validateFormats:false});
 ajv.addSchema({$id:'https://a2ui.org/specification/v1_0/catalog.json',$defs:{anyComponent,anyFunction:false}});
 ajv.addSchema(require('./schema/common_types.json'));
 return schema={incoming:ajv.compile(require('./schema/agent_to_renderer.json')),outgoing:ajv.compile(require('./schema/renderer_to_agent.json'))};
}
function check(ok){if(!ok)throw Object.assign(Error('INVALID_ARGUMENT'),{code:'INVALID_ARGUMENT'});}
function safe(v,depth=0){
 check(depth<12);
 if(v&&typeof v==='object'){
   for(const [key,val] of Object.entries(v)){
     check(!['__proto__','prototype','constructor','@call'].includes(key));
     safe(val,depth+1);
   }
 }
}
function parse(raw){
 check(typeof raw==='string'&&Buffer.byteLength(raw)<=65536);
 const messages=JSON.parse(raw);
 check(Array.isArray(messages)&&messages.length>0&&messages.length<=8);
 safe(messages);
 for(const m of messages)check(schemas().incoming(m));
 return messages;
}
function updates(raw,id){
 const messages=parse(raw);
 for(const m of messages){
   const u=m.updateDataModel;
   check(u&&u.surfaceId===id&&['/view','/draft'].includes(u.path)&&u.value&&typeof u.value==='object'&&!Array.isArray(u.value));
 }
 return messages;
}
function definition(raw){
 const messages=parse(raw);
 const c=messages[0]?.createSurface,u=messages[1]?.updateComponents;
 check(c?.catalogId===catalogId&&!c.sendDataModel&&!c.components&&!c.dataModel&&/^[a-zA-Z0-9_-]{1,100}$/.test(c.surfaceId));
 check(u&&u.surfaceId===c.surfaceId&&u.components.length<=41);
 const [root,...items]=u.components;
 check(root.id==='root'&&root.component==='Column'&&root.children.length===items.length);
 check(new Set(u.components.map(i=>i.id)).size===u.components.length);
 check(items.every((i,n)=>i.id===root.children[n]&&i.component!=='Column'));
 check(items.filter(i=>i.component==='Refresh').length===1);
 const initial=updates(JSON.stringify(messages.slice(2)),c.surfaceId);
 check(initial.some(m=>m.updateDataModel.path==='/draft'));
 return {id:c.surfaceId,items,messages};
}
function intent(surface,msg){
 if(msg.method==='a2ui/artifact'){
   const {componentId,key,variant}=msg.params||{};
   const item=surface.items.find(i=>i.id===componentId);
   check(item?.component==='ArtifactGallery'&&typeof key==='string'&&/^[a-zA-Z0-9_-]{1,96}$/.test(key)&&['thumbnail','original','inspect'].includes(variant));
   return {name:item.operation,context:{key,variant},read:true,artifact:true};
 }
 if(msg.method==='a2ui/read')return {name:surface.items.find(i=>i.component==='Refresh').operation,context:{},read:true};
 check(msg.method==='a2ui/action'&&schemas().outgoing(msg.params));
 const action=msg.params.action;
 check(action&&action.surfaceId===surface.id&&Number.isFinite(Date.parse(action.timestamp)));
 const component=surface.items.find(i=>i.id===action.sourceComponentId);
 check(component?.component==='Button'&&component.action.event.name===action.name);
 const expected=Object.keys(component.action.event.context).sort();
 check(JSON.stringify(expected)===JSON.stringify(Object.keys(action.context).sort()));
 check(expected.every(k=>!['projectId','taskRef','constructor','prototype'].includes(k)));
 safe(action.context);
 return {name:action.name,context:action.context,read:false};
}
function taskRef(run,extensionId){
 if(!run.projectId||!run.conversationId)return undefined;
 return createHash('sha256').update(JSON.stringify([extensionId,run.projectId,run.conversationId])).digest('hex');
}
module.exports={definition,updates,intent,taskRef,catalogId};
