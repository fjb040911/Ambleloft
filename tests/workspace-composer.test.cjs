'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {valid,match,prepare}=require('../core/extensions/workspace-composer.cjs');
const {identity}=require('../core/extensions/workspace.cjs');
const {checkManifest}=require('../core/extensions/capability-protocol.cjs');
const revision='a'.repeat(64),extensionId='library.books',scope='site',externalProjectId='A';
const project={type:'extension',provider:{extensionId,scope,externalProjectId}};
project.id=identity(project.provider);
const capability='library.query@1',operation=extensionId+'.find';
const input={projectId:project.id,revision,intent:'find',skills:['lookup']};
const rules={version:1,exclude:['discard'],rules:[{expert:'librarian',phrases:['book search'],label:'Research',skill:'lookup'}]};
function fixture(){
 const profile={id:'librarian',operations:[operation],skills:['lookup'],capabilityProtocol:{version:1,requires:[capability]}};
 const spec={directory:extensionId+'.list',agentOperations:[operation],experts:[profile],expertRecommendations:rules,
  capabilityProtocol:{version:1,provides:[{id:capability,operation}]},
  views:[{id:'shelf',type:'projectPage'}],
  composer:{version:1,title:'Books',openView:'shelf',groups:[{title:'Catalog',items:[{id:'find',kind:'intent',title:'Search',capability,skill:'lookup'}]}]}};
 const item={id:extensionId,kind:'package',enabled:true,trusted:true,generation:1,active:revision,revisions:[{digest:revision}],manifest:{
  version:'1.0.0',contributes:{workspace:spec},operations:[{id:operation,title:'Search',projectScoped:true,effect:'read',exposeTo:['agent']}]
 }};
 const service={items:[item],packages:{workspaceExpert:async()=>({profile,instructions:['Verified method']})}};
 const availableCapabilities=[capability];
 const router={list:async()=>[{id:operation}],invoke:async(id,args)=>{
  assert.equal(id,spec.directory);assert.deepEqual(args,{});
  return {ok:true,value:{result:JSON.stringify({scope,state:'ready',status:'Ready',projects:[{id:externalProjectId,name:'A',availableCapabilities}],activity:[]})}};
 }};
 return {service,router,item,project,workspace:{read:async()=>({projects:[project]})},availableCapabilities,spec,prompt:'book search'};
}
test('message selections have no executable fields and cannot cross projects',()=>{
 assert.ok(valid(input,project.id));
 for(const patch of [{projectId:'local'},{instructions:'test'},{skills:['lookup','lookup']},{intent:'../path'},{revision:'bad'}])
  assert.ok(!valid({...input,...patch},project.id));
 assert.deepEqual(match('discard book search',rules),[]);
 assert.deepEqual(match('BOOK SEARCH',rules),['lookup']);
 assert.deepEqual(match('book search',{rules:[...rules.rules,{...rules.rules[0],expert:'second'}]}),[]);
});
test('non-industry fixture only loads verified methods, never grants an operation or sends a draft',async()=>{
 const f=fixture();
 const a=await prepare(f);
 assert.equal(a.activity.skills[0].source,'auto');assert.match(a.guide,/Verified method/);
 const b=await prepare({...f,input});
 assert.equal(b.activity.intent,'Search');assert.equal(b.activity.skills[0].source,'manual');
 assert.equal(b.activity.operations[0].returned,0);assert.equal(b.guide.match(/Verified method/g).length,1);
 await assert.rejects(prepare({...f,input,expert:{snapshot:{projectId:project.id},activity:{skills:[]}}}));
 for(const patch of [{intent:'missing'},{revision:'b'.repeat(64)},{skills:['missing']}]){
  await assert.rejects(prepare({...f,input:{...input,...patch}}));
 }
 f.availableCapabilities.length=0;
 await assert.rejects(prepare({...f,input}));
 assert.equal((await prepare(f)).activity.skills.length,0);
 f.item.generation++;assert.throws(b.assertCurrent);
 delete f.spec.composer;
 assert.equal(await prepare(f),undefined);
});
test('view and capability declarations must resolve locally',()=>{
 const {spec,item}=fixture();checkManifest(item.manifest);
 spec.composer.openView='foreign';assert.throws(()=>checkManifest(item.manifest));
 delete spec.composer.openView;spec.composer.groups[0].items[0].capability='books.write@1';
 assert.throws(()=>checkManifest(item.manifest));
});
test('explicit local, Store and bundled methods respect identity, scope and expert grants',async()=>{
 const f=fixture(),ref={id:crypto.randomUUID(),revision:crypto.randomUUID()};
 const record={...ref,name:'lookup',enabled:true,version:2,body:'Use '+capability,capabilityProtocol:{version:1,requires:[capability]}};
 f.skills={list:async()=>[record],projectMethods:async()=>[record]};
 f.spec.composer.skillSources=[{skill:'lookup',sourceId:'market',listingId:'lookup'}];
 assert.match((await prepare(f)).guide,/Verified method/);
 const choice={...input,skills:[],intent:undefined,installed:[ref]};
 for(const installed of [[ref,ref],[{...ref,body:'forged'}],[{id:'x',revision:'y'}],null])assert.ok(!valid({...choice,installed},project.id));
 const manual=await prepare({...f,input:choice});
 assert.match(manual.guide,/Use library.books.find/);
 assert.equal(manual.activity.skills[0].origin,'custom');
 await assert.rejects(prepare({...f,input:choice,expert:{snapshot:{projectId:project.id},activity:{skills:[]}}}));
 record.fixedRelease={sourceId:'market',listingId:'lookup',version:'1.0.0'};
 assert.equal((await prepare(f)).activity.skills[0].origin,'store');
 assert.equal((await prepare({...f,input:{...choice,intent:'find'}})).activity.skills.length,1);
 record.capabilityProtocol.requires.push('library.other@1');
 await assert.rejects(prepare({...f,input:choice}));
 assert.equal((await prepare(f)).activity.skills.length,0);
});

const semantic=async (f,infer,signal=new AbortController().signal)=>{
 const composer=await prepare({...f,routing:'semantic'});
 const states=[];
 await composer.route({config:{model:'demo'},signal,infer,publish:()=>states.push(composer.activity.routing.status)});
 return {composer,states};
};
const decision={confidence:'high',methods:['m0'],experts:[],reason:'查找书目'};
test('semantic routing accepts only eligible keys, abstains on ambiguity and never sees local paths or method bodies',async()=>{
 const f=fixture();
 f.prompt='谁写的这部作品？';
 const {composer}=await semantic(f,async(_,job)=>{
  assert.equal(job.input.request,f.prompt);
  assert.ok(!JSON.stringify(job.input).includes('Verified method'));
  assert.deepEqual(job.input.methods.map(m=>m.key),['m0']);
  return decision;
 });
 assert.equal(composer.activity.routing.status,'matched');
 assert.equal(composer.activity.skills[0].source,'auto');
 assert.match(composer.guide,/Verified method/);
 assert.equal((await semantic(f,async()=>({...decision,methods:['m999']}))).composer.activity.routing.status,'fallback');
 f.prompt='book search';
 for(const confidence of ['none','uncertain']){
  const {composer}=await semantic(f,async()=>({...decision,confidence}));
  assert.equal(composer.activity.routing.status,'none');
  assert.deepEqual(composer.activity.skills,[]);
 }
 for(const options of [{input},{expert:{snapshot:{},activity:{skills:[]}}}]){
  assert.equal((await prepare({...f,routing:'semantic',...options})).route,undefined);
 }
 assert.deepEqual((await prepare({...f,routing:'off'})).activity.skills,[]);
});
test('provider failure falls back locally, cancellation and stale extensions stop the plan',async()=>{
 const f=fixture();
 const fallback=await semantic(f,async()=>{throw Error('provider failed')});
 assert.equal(fallback.composer.activity.routing.status,'fallback');
 assert.equal(fallback.composer.activity.skills[0].name,'lookup');
 const controller=new AbortController();
 await assert.rejects(semantic(f,async()=>{controller.abort();return decision},controller.signal),{name:'AbortError'});
 await assert.rejects(semantic(f,async()=>{f.item.generation++;return decision}),/工程操作/);
 f.availableCapabilities.length=0;
 let sent=false;
 const blocked=await semantic(f,async()=>{sent=true;return decision});
 assert.equal(sent,false);
 assert.equal(blocked.composer.activity.routing.status,'unavailable');
});
test('two tool-free roles consult concurrently, with isolated failures and one shared verified skill',async()=>{
 const f=fixture();
 f.service.localized=(_,v)=>v;
 const first=f.spec.experts[0];
 Object.assign(first,{title:'研究员',description:'核对原著'});
 f.spec.experts.push({...first,id:'editor',title:'编辑'});
 f.service.packages.workspaceExpert=async(_,choice)=>({profile:f.spec.experts.find(e=>e.id===choice.id),instructions:['Verified method']});
 let pending=0,peak=0;
 const {composer,states}=await semantic(f,async(config,job)=>{
  if(job.input.experts)return {...decision,experts:[{key:'e0',focus:'核对出处'},{key:'e1',focus:'评审'}]};
  assert.equal(config.model,'demo');
  assert.match(job.input.reference,/Verified method/);
  pending++;peak=Math.max(peak,pending);
  await new Promise(r=>setTimeout(r,15));pending--;
  if(job.input.focus==='评审')throw Error('not available');
  return {advice:'查证版次'};
 });
 assert.equal(peak,2);
 assert.deepEqual(states,['reviewing','partial']);
 assert.deepEqual(composer.activity.routing.reviews.map(r=>r.status),['done','failed']);
 assert.match(composer.guide,/查证版次/);
 assert.equal(composer.activity.skills.length,1);
 assert.ok(!JSON.stringify(composer.activity).includes('Verified method'));
});
test('user methods must be enabled and bound to current capabilities, saved role supersedes bundled template',async()=>{
 const f=fixture(),{candidates,interpret}=require('../core/extensions/semantic-routing.cjs');
 f.spec.expertRecommendations.rules[0].templateId='template';
 const role={status:'compatible',bindings:[{id:capability,operation}],missing:[],denied:[],id:'librarian'};
 const custom={id:crypto.randomUUID(),revision:crypto.randomUUID(),name:'check',description:'check sources',enabled:true,capabilityProtocol:{requires:[capability]}};
 const pool=candidates(f.spec,{available:[capability],bundled:[role],experts:[{...role,id:'saved',templateId:'template',revision:2,title:'custom'}]},
  [custom,{...custom,name:'blocked',enabled:false},{...custom,name:'other',capabilityProtocol:{requires:['other.cap@1']}}]);
 assert.equal(pool.experts.length,1);
 assert.equal(pool.experts[0].choice.source,'workforce');
 assert.deepEqual(pool.methods.map(m=>m.name),['lookup','check']);
 assert.equal(pool.methods[1].ref.revision,custom.revision);
 assert.throws(()=>interpret({...decision,methods:['m0','m0']},pool));
 assert.throws(()=>interpret({...decision,experts:[{key:'e0',focus:'A'},{key:'e0',focus:'B'}]},pool));
});

function teamFixture(){
 const f=fixture(),op=f.item.manifest.operations[0];
 Object.assign(op,{inputSchema:{type:'object',additionalProperties:false,properties:{projectId:{type:'string'},edition:{type:'string'},page:{type:'integer'}}},
   outputSchema:{type:'object',additionalProperties:false,properties:{result:{type:'string'}}}});
 const first=f.spec.experts[0];
 Object.assign(first,{title:'研究员',description:'核对原著'});
 f.spec.experts.push({...first,id:'editor',title:'编辑'});
 f.service.localized=(_,s)=>s;
 f.service.packages.workspaceExpert=async(_,choice)=>({profile:f.spec.experts.find(e=>e.id===choice.id),instructions:['Verified method']});
 const directory=f.router.invoke;
 const {OperationRouter}=require('../core/extensions/operations.cjs');
 const router=new OperationRouter(f);
 const calls=[];
 f.service.packages.validateValue=async(schema,input)=>typeof input.page==='number'&&input.projectId===project.id;
 f.service.hosts={invoke:async(extension,id,input,ctx)=>{
  await ctx.guard();
  calls.push({id,input});
  await new Promise(resolve=>setTimeout(resolve,12));
  await ctx.guard();
  return {result:'source-text-'+input.page};
 }};
 f.router=router;
 const invoke=router.invoke.bind(router);
 router.invoke=async(id,args,ctx)=>id===f.spec.directory?directory(id,args):invoke(id,args,ctx);
 const model=async(_,job)=>{
  const x=job.input;
  if(x.experts)return {...decision,experts:[{key:'e0',focus:'核对出处'},{key:'e1',focus:'评审'}]};
  if(x.tools){
   assert.deepEqual(x.tools.map(t=>t.id),[operation]);
   assert.ok(!x.tools[0].inputSchema.properties.projectId);
   return {queries:[{operation,argumentsJson:x.focus==='评审'?'{"page":2,"edition":"a"}':'{"edition":"a","page":2}'}]};
  }
  if(x.peers){
   assert.equal(x.peers.length,1);
   assert.notEqual(x.own.title,x.peers[0].title);
   assert.ok(!JSON.stringify(x.peers).includes('source-text'));
   return {feedback:'核对了'+x.peers[0].title};
  }
  assert.equal(x.observations[0].data,'source-text-2');
  return {advice:'本版第2页'};
 };
 return {f,op,calls,model};
}
const ctx={caller:'agent',projectId:project.id,extensionId,validate:()=>{}};
test('scoped role reads coalesce in flight, review public findings, and recheck the primary before reuse',async()=>{
 const {f,model,calls}=teamFixture();
 const {composer}=await semantic(f,model);
 const route=composer.activity.routing;
 assert.equal(route.status,'matched');
 assert.deepEqual(route.reviews.map(r=>r.feedback),['核对了编辑','核对了研究员']);
 assert.equal(route.reviews.filter(r=>r.reads[0].reused).length,1);
 assert.equal(composer.activity.operations[0].returned,1);
 assert.equal(calls.length,1);
 assert.match(composer.guide,/核对了编辑/);
 assert.equal(composer.guide.match(/source-text-2/g).length,1);
 assert.ok(!JSON.stringify(composer.activity).includes('source-text'));
 const read=(data,context=ctx)=>composer.sharedRead(operation,data,context,()=>null);
 assert.equal((await read({edition:'a',page:2})).value.result,'source-text-2');
 assert.equal(await read({edition:'a',page:3}),null);
 await assert.rejects(read({edition:'a',page:2,projectId:'fake'}));
 await assert.rejects(read({edition:'a',page:2},{...ctx,extensionId:'other'}));
 f.availableCapabilities.length=0;
 await assert.rejects(read({edition:'a',page:2}));
 f.availableCapabilities.push(capability);
 await composer.sharedRead('library.books.edit',{},ctx,()=>{});
 assert.equal(await read({edition:'a',page:2}),null);
 await semantic(f,model);
 assert.equal(calls.length,2);
});
test('unknown tools, forged project scope, invalid input and writes cannot dispatch even beside a permitted peer',async()=>{
 for(const query of [{operation:'library.books.edit',argumentsJson:'{}'},{operation,argumentsJson:'{"page":2,"projectId":"other"}'},
   {operation,argumentsJson:'{"__proto__":true}'},{operation,argumentsJson:'{"page":"2"}'}]){
  const {f,model,calls}=teamFixture();
  const {composer}=await semantic(f,(c,j)=>j.input.tools&&j.input.focus==='评审'?{queries:[query]}:model(c,j));
  assert.equal(calls.length,1);
  assert.equal(composer.activity.routing.status,'partial');
  assert.equal(composer.activity.routing.reviews[1].status,'failed');
 }
 const {plain}=require('../core/extensions/expert-reads.cjs');
 const {op}=teamFixture();
 assert.ok(!plain({...op,effect:'write'}));
 assert.ok(!plain({...op,projectScoped:false}));
 for(const k of ['a2ui','taskResult','taskWatch'])assert.ok(!plain({...op,outputSchema:{...op.outputSchema,properties:{...op.outputSchema.properties,[k]:{}}}}));
});
test('revocation after independent analysis discards derived notes, stop never continues to peer review',async()=>{
 for(const stop of [true,false]){
  const {f,model}=teamFixture(),controller=new AbortController();
  let reviewed=false;
  const result=semantic(f,async(c,j)=>{
   if(j.input.peers)reviewed=true;
   if(j.input.observations){
    if(stop)controller.abort();
    else f.availableCapabilities.length=0;
   }
   return model(c,j);
  },controller.signal);
  if(stop)await assert.rejects(result,{name:'AbortError'});
  else{
   const {composer}=await result;
   assert.doesNotMatch(composer.guide,/source-text|本版第/);
   assert.notEqual(composer.activity.routing.status,'matched');
  }
  assert.equal(reviewed,false);
 }
});
test('peer receives conclusions only and cannot borrow a cached result outside its own binding',async()=>{
 for(const forge of [false,true]){
  const {f,op,calls,model}=teamFixture();
  const other='library.books.translate',extra='library.translation@1';
  f.item.manifest.operations.push({...op,id:other});
  f.spec.agentOperations.push(other);
  f.spec.capabilityProtocol.provides.push({id:extra,operation:other});
  f.availableCapabilities.push(extra);
  Object.assign(f.spec.experts[1],{operations:[other],capabilityProtocol:{version:1,requires:[extra]}});
  const seen=[];
  const {composer}=await semantic(f,async(c,j)=>{
   const x=j.input;
   if(x.tools&&x.focus==='评审'){
    assert.deepEqual(x.tools.map(t=>t.id),[other]);
    await new Promise(r=>setTimeout(r,25));
    return {queries:[{operation:forge?operation:other,argumentsJson:forge?'{"page":2,"edition":"a"}':'{"page":3}'}]};
   }
   if(x.observations){
    const own=(x.own?.title||x.specialist)==='编辑'?'3':'2';
    seen.push(own);
    assert.equal(x.observations[0].data,'source-text-'+own);
    if(x.peers)return model(c,j);
    return {advice:'核对页码 '+own};
   }
   return model(c,j);
  });
  assert.equal(calls.length,forge?1:2);
  assert.deepEqual(seen.sort(),forge?['2']:['2','2','3','3']);
  assert.equal(composer.activity.routing.status,forge?'partial':'matched');
 }
});
test('review provider failure keeps independent evidence but never invents consensus',async()=>{
 const {f,model}=teamFixture();
 const {composer}=await semantic(f,(c,j)=>{
  if(j.input.own?.title==='编辑')throw Error('timeout');
  return model(c,j);
 });
 assert.equal(composer.activity.routing.status,'partial');
 assert.equal(composer.activity.routing.reviews[1].feedback,undefined);
 assert.match(composer.guide,/本版第2页/);
 assert.match(composer.guide,/source-text-2/);
});

async function tryReview({mode='preview',vote='support',denied=false,wrong=false,timeout=false,source='v1',grant=true,continuation,eventId,duration=10,quantity=2,approval=true,joint=false,omit=false}={}){
 const {f,op,model,calls}=teamFixture();
 const target='library.books.preview',cap='library.books.preview@1';
 op.outputSchema.properties.reviewPlan={type:'string'};
 f.item.manifest.operations.push({...op,id:target,inputSchema:{properties:{reviewedChange:{type:'string'}}},
   outputSchema:{properties:{a2ui:{type:'string'}}},effect:denied?'write':'read'});
 f.spec.agentOperations.push(target);
 f.spec.capabilityProtocol.provides.push({id:cap,operation:target});
 f.availableCapabilities.push(cap);
 for(const role of f.spec.experts){
  if(!grant&&role.id==='editor')continue;
  role.operations=[operation,target];
  role.capabilityProtocol={version:1,requires:[capability,cap]};
 }
 if(mode==='goal'||joint){
  f.prompt='target at most 4 s';
  f.service.packages.validateValue=async(_,input)=>input.projectId===project.id;
 }
 const invoke=f.service.hosts.invoke;
 f.service.hosts.invoke=async(...args)=>({...await invoke(...args),reviewPlan:JSON.stringify({version:1,
  operation:target,baseline:source,fields:[{key:'pages',value:quantity,unit:'sheets'}],
  ...(joint?{maxChanges:3,fields:['pages','copies','workers'].map(key=>({key,value:2,unit:'units'}))}:{}),
  ...(mode==='goal'||joint?{automatic:true,parent:'v1',measurements:[{key:'duration',title:'Time',unit:'s',value:duration}]}:{})})});
 const composer=await prepare({...f,routing:'semantic'});
 const previews=[],cycles=[];
 await composer.route({continuation,eventId,config:{model:'demo'},publish:()=>{},signal:new AbortController().signal,
   hasPreview:id=>id===target,present:async(id,input,cycle)=>{cycles.push(cycle);previews.push([id,JSON.parse(input.reviewedChange)]);return {ok:true,value:{presented:true}}},
   infer:async(c,j)=>{
    const x=j.input;
    if(x.experts)return {...await model(c,j),proposal:mode};
    if(joint&&x.metrics)return {complete:approval,joint:true,limit:2,allowedKeys:[],requiredKeys:['pages','copies','workers'],criteria:[{key:'duration',value:4,unit:'s',quote:'at most 4 s',op:'<='}]};
    if(joint&&x.findings)return {feasible:true,changes:['f0','f1','f2'].slice(0,omit?2:3).map(field=>({field,value:5})),hypothesis:'test together'};
    if(x.metrics)return {complete:approval,limit:2,allowedKeys:['pages'],criteria:[{key:'duration',value:4,unit:'s',quote:'at most 4 s',op:'<='}]};
    if((mode==='goal'||joint)&&x.observations&&!x.peers)return {advice:'review progress'};
    if(x.findings)return {feasible:true,field:wrong?'unknown':'f0',value:5,hypothesis:'reduce cost'};
    if(x.peers&&x.proposal){
     if(timeout)throw Error('MODEL_TIMEOUT');
     if(joint)assert.equal(x.proposal.change.changes.length,3);
     else assert.equal(x.proposal.change.to,5);
     return {feedback:'checked',vote:x.own.title==='编辑'?vote:'support'};
    }
    return model(c,j);
   }});
 return {previews,composer,calls,cycles};
}
test('only unanimous independent reviews prepare a scoped read-only card with the exact experiment',async()=>{
 const {previews,composer,calls}=await tryReview();
 assert.equal(calls.length,1);
 assert.deepEqual(previews,[['library.books.preview',{baseline:'v1',key:'pages',from:2,to:5,unit:'sheets'}]]);
 assert.equal(composer.activity.routing.proposal.status,'presented');
 assert.equal(composer.activity.operations.find(o=>o.id==='library.books.preview').returned,1);
 assert.ok(composer.blockedPreviews.has('library.books.preview'));
 assert.doesNotMatch(JSON.stringify(composer.activity),/source-text/);
});
test('advice, disagreement, missing data, invalid values, denied operations and failed reviews do not create cards',async()=>{
 for(const [options,status] of [[{mode:'suggest'},'suggested'],[{vote:'object'},'disputed'],[{vote:'insufficient'},'disputed'],
  [{wrong:true},'missing'],[{timeout:true},'disputed'],[{source:''},'missing'],[{grant:false},'unavailable'],[{denied:true},undefined]]){
  const {previews,composer}=await tryReview(options);
  assert.equal(previews.length,0);
  assert.equal(composer.activity.routing.proposal?.status,status,JSON.stringify(options));
 }
});
test('distinct baselines and unvalidated output are never combined',()=>{
 const {decode,shared}=require('../core/extensions/review-proposal.cjs');
 const f={key:'margin',value:1,unit:'mm'},raw={version:1,baseline:'one',operation:'books.preview',fields:[f]};
 for(const patch of [{version:2},{fields:[f,f]},{fields:[{...f,value:'abc'}]},{operation:''}])
  assert.equal(decode(JSON.stringify({...raw,...patch})),undefined);
 assert.equal(shared([raw,{...raw,baseline:'two'}].map(plan=>({observations:[{plan,id:'read'}]}))),undefined);
});

test('goal routing issues one reviewed preview, reauthorizes the same team and stops on measured success',async()=>{
 const {cycles,previews,composer}=await tryReview({mode:'goal'});
 assert.equal(composer.activity.routing.goal.status,'waiting');
 assert.equal(previews.length,1);
 assert.match(previews[0][1].goalText,/1\/2.*Time <= 4 s/);
 const continuation=cycles[0];
 assert.equal(continuation.team.length,2);
 const options={mode:'goal',source:'v2',continuation,eventId:'v2',quantity:5,duration:4};
 for(const [patch,status] of [[{},'met'],[{quantity:8},'stale'],[{eventId:'other'},'stale']]){
  const r=await tryReview({...options,...patch});
  assert.equal(r.previews.length,0);
  assert.equal(r.composer.activity.routing.goal.status,status);
 }
 for(const patch of [{approval:false},{vote:'object'},{vote:'insufficient'},{timeout:true},{grant:false},{duration:null}]){
  const r=await tryReview({mode:'goal',...patch});
  assert.equal(r.previews.length,0,JSON.stringify(patch));
 }
});

test('joint request routed as ordinary preview still checks goals and never presents a partial set',async()=>{
 for(const mode of ['preview','goal']){
  const success=await tryReview({mode,joint:true});
  assert.equal(success.composer.activity.routing.goal.status,'waiting');
  assert.deepEqual(success.previews[0][1].changes.map(c=>c.key),['pages','copies','workers']);
  for(const patch of [{approval:false},{omit:true},{vote:'object'},{vote:'insufficient'}]){
   const r=await tryReview({mode,joint:true,...patch});
   assert.equal(r.previews.length,0);
  }
 }
});
test('peer receipts require a declared matching complete observation and two reviews',async()=>{
 for(const mode of ['ok','absent','long','no-vote','duplicate','different','different-key']){
   const {f,model,op}=teamFixture();
   const key='same-book-edition-2026',received=[];
   if(mode!=='absent')op.outputSchema.properties.peerReviewKey={type:'string'};
   const invoke=f.service.hosts.invoke;
   f.service.hosts.invoke=async(...args)=>{
     const receipt=args[3].task?.peerReview;
     if(receipt)received.push(receipt);
     const data=await invoke(...args);
     if(mode==='long')data.result='x'.repeat(13000);
     return {...data,peerReviewKey:mode==='different-key'&&args[2].edition==='b'?key+'b':key};
   };
   const composer=await prepare({...f,routing:'semantic'});
   await composer.route({config:{model:'demo'},task:{id:'test'},signal:new AbortController().signal,publish:()=>{},
    infer:async(c,j)=>{
     assert.ok(!JSON.stringify(j.input).includes(key));
     if(j.input.peers)return {feedback:'Reviewed independently',...(mode!=='no-vote'?{vote:'support'}:{})};
     if(j.input.observations)return {advice:'Confirmed edition'};
     const reply=await model(c,j);
     if(reply.queries&&['duplicate','different','different-key'].includes(mode))
       reply.queries.push({operation:op.id,argumentsJson:JSON.stringify({page:mode==='different'?3:2,edition:'b'})});
     return reply;
    }});
   assert.equal(received.length,mode==='ok'||mode==='duplicate'?1:0,mode);
   if(received.length){
     assert.equal(received[0].key,key);
     assert.equal(new Set(received[0].peers.map(p=>p.role)).size,2);
     assert.ok(received[0].peers.every(p=>p.vote==='support'&&p.feedback));
     assert.ok(!JSON.stringify(received).includes('source-text'));
   }
 }
});
