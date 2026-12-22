'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const protocol=require('../core/extensions/capability-protocol.cjs');
const {workspaceRequest,identity}=require('../core/extensions/workspace.cjs');
const {OperationRouter}=require('../core/extensions/operations.cjs');
const {definition,semantic}=require('../core/workforce/contract.cjs');
const read='library.record.read@1',loan='library.loan.read@1',reserve='library.hold.read@1';
const needs=(...requires)=>({version:1,requires});
const reader={id:'reader',revision:2,status:'ready',name:'Reader',responsibilities:'Review',capabilityProtocol:{...needs(read),optional:[loan,reserve]},
 skills:[{name:'review',source:{kind:'installed',skillId:'skill'},capabilityProtocol:needs(loan)}]};
test('dependencies are bounded, normalized and kept separate from package identity',()=>{
 for(const p of [{},null,needs(),needs(read,read),needs('anything'),needs('books.call@0'),needs('books.call@1000'),
  {...needs(read),optional:[read]}, {...needs(read),permission:'all'}, {...needs(read),version:2},needs(...Array.from({length:33},(_,i)=>'b.key'+i+'@1'))])
   assert.throws(()=>protocol.requirements(p),/INVALID_CAPABILITY/);
 const previous=structuredClone(reader);delete previous.skills[0].capabilityProtocol;
 assert.equal(definition(reader).skills[0].key,definition(previous).skills[0].key);
 assert.notEqual(semantic(reader),semantic(previous));
 assert.equal(semantic({...reader,capabilityProtocol:needs(read,loan)}),semantic({...reader,capabilityProtocol:needs(loan,read)}));
});
test('exact major, required wins, optional degrades, unknown and incomplete never bind',()=>{
 const map=new Map([[read,'r'],[loan,'l'],[reserve,'h'],['library.record.read@2','r2']]);
 const run=(available,r=reader)=>protocol.match(r,map,available);
 assert.deepEqual(run([read]).missing,[loan]);
 assert.deepEqual(run([read]).optionalMissing,[reserve]);
 assert.deepEqual(run([read]).bindings,[]);
 assert.deepEqual(run(['library.record.read@2',loan]).missing,[read]);
 assert.equal(run([read,loan]).status,'degraded');
 assert.equal(run([...map.keys()]).status,'compatible');
 assert.equal(run(undefined).status,'unknown');
 assert.equal(run([], {id:'legacy',skills:[]}).status,'undeclared');
 assert.equal(run([...map.keys()],{...reader,status:'saved'}).status,'not-ready');
 assert.throws(()=>run([read,read]));assert.throws(()=>run(['other.record.read@1']));
});
function site(extensionId){
 const scope='tenant/account',revision='a'.repeat(64),externalProjectId='book';
 const provider={scope,externalProjectId,extensionId},project={type:'extension',id:identity(provider),provider};
 const directory=extensionId+'.directory',agentOperations=[extensionId+'.lookup',extensionId+'.history'];
 const spec={directory,agentOperations,capabilityProtocol:{version:1,provides:[read,loan].map((id,i)=>({id,operation:agentOperations[i]}))}};
 const operations=agentOperations.map(id=>({id,effect:'read',projectScoped:true,exposeTo:['agent'],inputSchema:{type:'object',properties:{}},requiredPermissions:[id]}));
 const item={id:extensionId,generation:1,enabled:true,trusted:true,kind:'package',active:revision,manifest:{contributes:{workspace:spec},operations}};
 const state={projects:[project],employees:[reader],available:[read,loan],status:'ready',blocked:null};
 const service={items:[item],localized:(_,v)=>v,check:async(_,id)=>{if(id===state.blocked)throw Error('denied')}};
 const workspace={read:async()=>state};
 const router=new OperationRouter({workspace,service});
 router.invoke=async(id,input,ctx)=>{
  assert.equal(id,directory);assert.deepEqual(input,{});ctx.validate();
  return {ok:true,value:{result:JSON.stringify({state:state.status,status:'site',scope,projects:[{id:externalProjectId,name:'Book',availableCapabilities:state.available}],activity:[]})}};
 };
 const workforce={snapshot:async()=>state};
 const query=(input={})=>workspaceRequest({workspace,service,router,workforce},{action:'compatibility',scope,extensionId,id:externalProjectId,revision,...input});
 return {query,state,item,workforce,agentOperations,project,router,service,workspace};
}
test('host uses only current provider and granted operations, never a renderer-supplied role',async()=>{
 for(const id of ['books.catalog','other.inventory']){
  const {query,state,item,workforce,agentOperations}=site(id);
  const get=async()=> (await query({employees:[],availableCapabilities:[]})).compatibility.experts[0];
  assert.deepEqual((await get()).bindings.map(b=>b.operation),[agentOperations[1],agentOperations[0]]);
  state.blocked=agentOperations[1];assert.deepEqual((await get()).missing,[loan]);
  state.blocked=null;state.available=[loan];assert.deepEqual((await get()).missing,[read]);
  state.available=[loan,read];state.status='warning';assert.equal((await get()).status,'unknown');
  await assert.rejects(query({scope:'other'}));await assert.rejects(query({id:'unknown'}));await assert.rejects(query({revision:'old'}));
  workforce.snapshot=async()=>{item.generation++;return state};
  await assert.rejects(query());
 }
 const {query,state}=site('books.catalog');state.projects=[];await assert.rejects(query());
});

test('personal project roles are restored by identity, not by title, renderer input or object key order',async()=>{
 const {resolveExpert,validChoice,requestedChoice}=require('../core/extensions/workspace-expert.cjs');
 const {state,item,workforce,agentOperations,project,router,service,workspace}=site('books.catalog');
 const role=structuredClone(reader);
 role.requirements=[{skillId:'skill',readiness:'ready'}];
 state.employees=[role];
 const choice={id:role.id,extensionId:item.id,revision:item.active,projectId:project.id,source:'workforce',expertRevision:2};
 assert.ok(validChoice(choice,project.id));
 assert.ok(!validChoice({...choice,bindings:[]},project.id));
 assert.ok(!validChoice({...choice,expertRevision:0},project.id));
 assert.ok(!validChoice({...choice,source:'other'},project.id));
 let body='Check books '+read+' '+read+'0';
 workforce.skills={prepare:async ids=>{
  assert.deepEqual(ids,['skill']);
  return {instructions:'private global catalog',snapshots:[{id:'skill',name:'inspect',hash:'pinned',path:'/secret',body}]};
 }};
 const env={workforce,router,workspace,model:{providerId:'test',model:'small'}};
 const result=await resolveExpert(service,project,choice,env);
 assert.ok(result.instructions.includes('Check books '+agentOperations[0]+' '+read+'0'));
 assert.equal(result.resolveOperation(read),agentOperations[0]);
 assert.equal(result.resolveOperation(reserve),reserve);
 assert.equal(result.resolveOperation(read+'0'),read+'0');
 assert.doesNotMatch(result.instructions,/private global catalog|secret/);
 assert.doesNotMatch(JSON.stringify(result.snapshot),/Check books/);
 const saved=JSON.parse(JSON.stringify(result.snapshot));
 const previous={workspaceExpert:saved};
 const resumed=requestedChoice({},previous);
 assert.throws(()=>requestedChoice({workspaceExpert:{...choice,expertRevision:3}},previous));
 const restore=()=>resolveExpert(service,project,resumed,{...env,previous:saved});
 assert.deepEqual((await restore()).snapshot,saved);
 const list=workspaceExpert=>router.list({caller:'agent',workspaceExpert,extensionId:item.id,projectId:project.id});
 assert.deepEqual((await list(result.snapshot)).map(o=>o.id),agentOperations);
 assert.deepEqual(await list(saved),[]);
 env.model.model='other';
 await assert.rejects(restore());
 env.model.model='small';
 state.blocked=agentOperations[0];
 await assert.rejects(result.revalidate());
 await assert.rejects(restore());
 state.blocked=null;body='modified';
 await assert.rejects(restore());
 body='Check books '+read+' '+read+'0';role.status='saved';
 await assert.rejects(result.revalidate());
 role.status='ready';role.revision++;
 await assert.rejects(restore());
 role.revision--;item.enabled=false;
 await assert.rejects(restore());
 item.enabled=true;state.status='warning';
 await assert.rejects(restore());
 state.status='ready';state.employees=[];
 await assert.rejects(restore());
});
