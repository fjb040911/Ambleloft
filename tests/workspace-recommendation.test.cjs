const test=require('node:test'),assert=require('node:assert/strict');
const {recommendExpert}=require('../src/workspace-recommendation.ts');
const rule={expert:'librarian',skill:'lookup',label:'Research',templateId:'books.catalog',phrases:['find books','书目查询']};
function fixture(){
 const entry={enabled:true,trusted:true,active:'a',manifest:{id:'library'},workspace:{
   experts:[{id:'librarian',skills:['lookup'],title:'Librarian'}],
   expertRecommendations:{version:1,exclude:['delete'],rules:[structuredClone(rule)]}
 }};
 const ready={id:'librarian',status:'compatible',bindings:[{id:'book.read@1'}],missing:[],denied:[]};
 const data={revision:'a',projectId:'p',available:['book.read@1'],bundled:[ready],experts:[]};
 const saved={...ready,id:'mine',revision:7,templateId:'books.catalog',title:'Custom',skillNames:['lookup'],skillLabels:['Index']};
 return {entry,data,saved,ready,run:(q='find books')=>recommendExpert(q,'p',entry,data)};
}
test('literal matching, normalization, context, exclusion, ties and old manifests',()=>{
 const {entry,run}=fixture();
 assert.equal(run('FIND   BOOKS!').choice.id,'librarian');
 assert.equal(run('帮我做书目查询').skills[0],'Research');
 for(const q of ['find bookshelf','refind books','delete or find books','find books'+'x'.repeat(4096)])assert.equal(run(q),undefined);
 const rules=entry.workspace.expertRecommendations.rules;
 rules[0].context=['at home'];assert.equal(run(),undefined);
 rules.push({...rule,expert:'analyst'});assert.equal(run('find books at home'),undefined);
 rules[0].priority=2;assert.ok(run('find books at home'));
 delete entry.workspace.expertRecommendations;assert.equal(run(),undefined);
});
test('a pinned personal expert must be unique, ready and still contain the matching skill',()=>{
 const {run,saved,data}=fixture();data.experts.push(saved);
 assert.deepEqual(run().skills,['Index']);
 assert.deepEqual(run().choice,{id:'mine',source:'workforce',expertRevision:7,extensionId:'library',revision:'a',projectId:'p'});
 saved.status='not-ready';assert.equal(run(),undefined);
 saved.status='degraded';saved.skillNames=[];assert.equal(run(),undefined);
 saved.skillNames=['lookup'];data.experts.push({...saved,id:'mine2'});assert.equal(run(),undefined);
});
test('scope and state changes prevent recommendations',()=>{
 for(const change of [f=>f.entry.enabled=false,f=>f.entry.trusted=false,f=>f.data.projectId='q',f=>f.data.revision='b',
 f=>f.data.available=[],f=>f.ready.status='unknown',f=>f.ready.denied=['read'],f=>f.ready.missing=['read'],f=>f.ready.bindings=[]]){
  const f=fixture();change(f);assert.equal(f.run(),undefined);
 }
});
const {suggestProject}=require('../src/workspace-recommendation.ts');
function scenario(){
 const f=fixture(),cap='book.read@1';
 const {entry,data}=f;
 entry.workspace.capabilityProtocol={provides:[{id:cap,operation:'find'}]};
 entry.workspace.composer={groups:[{items:[{skill:'lookup',capability:cap}]}],skillSources:[{skill:'lookup',sourceId:'market',listingId:'books.lookup'}]};
 const dependency={version:1,requires:[cap]};
 const local={id:'local',name:'书目复核',description:'校对书目出处并核对作者信息',revision:'v2',enabled:true,capabilityProtocol:dependency};
 const store={...local,id:'s',name:'lookup',fixedRelease:{sourceId:'market',listingId:'books.lookup'}};
 const role={...f.saved,title:'目录管理员',templateId:undefined,skillIds:['s','local'],skillLabels:['目录','书目复核'],description:'复核资料来源'};
 return {...f,role,store,local,suggest:(q,continuation)=>suggestProject(q,'p',entry,data,[store,local],continuation)};
}
test('F recommends exact revisions, custom methods and saved combinations without reading bodies',()=>{
 const {suggest,role,local,data,entry}=scenario();
 Object.defineProperty(local,'body',{get(){throw Error('draft accessed body')}});
 const q='书目查询，校对书目出处';
 assert.deepEqual(suggest(q).input.installed,[{id:'local',revision:'v2'},{id:'s',revision:'v2'}]);
 data.experts=[role];
 assert.equal(suggest(q).choice.id,'mine');
 assert.equal(suggest('请目录管理员复核资料来源').choice.id,'mine');
 assert.equal(suggest('书目复核',{operations:['find']}).input.installed[0].id,'local');
 assert.equal(suggest('书目复核',{operations:[]}),undefined);
 assert.equal(suggest('书目复核',{loaded:['书目复核']}),undefined);
 delete entry.workspace.expertRecommendations;
 assert.equal(suggest('请校对书目出处').choice.id,'mine');
});
test('F ignores ambiguous people, negation, collisions, unavailable and mismatched projects',()=>{
 const {suggest,role,local,store,data}=scenario();
 data.experts=[role,{...role,id:'two'}];
 assert.equal(suggest('目录管理员'),undefined);
 assert.equal(suggest('不要用书目复核'),undefined);
 assert.equal(suggest('delete 书目复核'),undefined);
 assert.equal(suggest('hi'),undefined);
 data.experts=[];
 store.fixedRelease.sourceId='other';
 assert.equal(suggest('书目查询').input,undefined);
 local.enabled=false;assert.equal(suggest('书目复核'),undefined);
 local.enabled=true;local.capabilityProtocol={requires:['other.read@1']};assert.equal(suggest('书目复核'),undefined);
 local.capabilityProtocol=store.capabilityProtocol;data.projectId='foreign';assert.equal(suggest('书目复核'),undefined);
});
