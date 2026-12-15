const {test}=require('node:test');
const assert=require('node:assert/strict');
const {discoveryBrief,LIMIT}=require('../core/extensions/discovery.cjs');
const {createAgentChannel}=require('../core/extensions/agent-channel.cjs');
const {OperationRouter}=require('../core/extensions/operations.cjs');
const {validateManifest}=require('../core/extensions/manifest.cjs');
const fixture=require('../specs/extensions/examples/extension.json');

test('optional discovery metadata accepts short plain hints, rejects arbitrary fields and oversized prompts',()=>{
 const m=structuredClone(fixture);
 const op=m.operations[0];
 op.discovery={summary:'Prepare a comparison',examples:['Compare two quotes']};
 assert.ok(validateManifest(m).ok);
 for(const data of [{},{summary:'x',token:'secret'},{summary:'x'.repeat(161)},{summary:'x',examples:['bad'.repeat(40)]}]){
   op.discovery=data;assert.equal(validateManifest(m).ok,false);
 }
});
test('candidate preview prioritizes annotated operations, stays bounded, and excludes schemas and executable IDs',()=>{
 const entries=Array.from({length:150},(_,i)=>({id:'vendor.large.open'+i,title:'x'.repeat(120),effect:'read',inputSchema:{default:'private'}}));
 entries.push({id:'vendor.other.display',effect:'read',discovery:{summary:'比较报价',examples:['比较\n报价']}});
 const preview=discoveryBrief(entries);
 assert.ok(preview.length<=LIMIT+200);
 assert.match(preview,/Partial list/);
 assert.match(preview,/比较 报价/);
 assert.doesNotMatch(preview,/private|vendor.other.display/);
 assert.equal(discoveryBrief([]),'');
});
test('MCP preview uses live scoped grants and exposure, never launches handlers or shares metadata between listings',async t=>{
 const operation={id:'test.app.form',title:'Quote',description:'contract only',exposeTo:['agent'],projectScoped:true,effect:'read',requiredPermissions:['configuration'],discovery:{summary:'Compare quotes'}};
 const hidden={...operation,id:'test.app.private',exposeTo:['page'],discovery:{summary:'hidden'}};
 let granted=true;
 const service={items:[{id:'test.app',enabled:true,trusted:true,kind:'package',manifest:{operations:[operation,hidden]}}],
   localized:(_,s)=>s,check:async()=>{if(!granted)throw Error('revoked')}};
 const router=new OperationRouter({service,workspace:{read:async()=>({projects:[{id:'p'}]})}});
 const channel=await createAgentChannel({list:signal=>router.list({caller:'agent',projectId:'p',signal}),invoke:()=>assert.fail()});
 t.after(()=>channel.close());
 async function list(){
  const res=await fetch(channel.config.url,{method:'POST',headers:channel.config.http_headers,body:JSON.stringify({id:1,jsonrpc:'2.0',method:'tools/list'})});
  return (await res.json()).result.tools[0].description;
 }
 const description=await list();
 assert.match(description,/Compare quotes/);
 assert.doesNotMatch(description,/hidden|contract only/);
 granted=false;
 assert.doesNotMatch(await list(),/Compare quotes/);
 granted=true;
 assert.deepEqual(await router.list({caller:'agent'}),[]);
});
