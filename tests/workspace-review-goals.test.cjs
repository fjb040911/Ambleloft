'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {measurements,extract,evaluate,next,resume}=require('../core/extensions/review-goals.cjs');
const team=[1,2].map(id=>({expert:{choice:{id}},focus:'focus'}));
function sample(n,value){
 return {baseline:'job'+n,operation:'example.preview',fields:[{key:'parallel',unit:'count',value:n}],
  ...measurements({automatic:true,parent:n?'job'+(n-1):undefined,measurements:[{key:'duration',unit:'ms',title:'Duration',value,scales:{s:1000}}]})};
}
const prompt='finish in under 2 s';
const target={key:'duration',unit:'s',op:'<',value:2,quote:'under 2 s'};
const setup=(overrides={})=>extract(sample(0,3000),prompt,async()=>({criteria:[target],allowedKeys:['parallel'],limit:0,complete:true,...overrides}));
const advance=(p,e,to)=>next(p,e,{key:'parallel',to},team);
test('literal grounded units, bounds and strict comparators, no false pass on unknowns',async()=>{
 const c=await setup();
 assert.equal(c.limit,4);assert.equal(c.goals[0].target,2000);
 for(const patch of [{complete:false},{allowedKeys:['absent']},{limit:7},{criteria:[]},...[
   {key:'cost'},{op:'!='},{quote:'fiction 2s'},{value:4},{unit:'hours'}].map(p=>({criteria:[{...target,...p}]}))]){
  assert.equal(await setup(patch),undefined);
 }
 for(const [v,status] of [[null,'missing'],[0,'met'],[2000,'review'],[1999.999,'met']])
  assert.equal(evaluate(sample(0,v),c).goal.status,status);
 assert.equal(evaluate({...sample(0,2600),automatic:false},c).goal.status,'manual');
 assert.deepEqual(measurements({measurements:[{key:'test',value:Infinity,unit:'x',title:'x'}]}),{});
});
test('only the approved next configuration and exact completion advance a cycle',async()=>{
 const zero=sample(0,3000),one=sample(1,3010),two=sample(2,3000);
 const ev=evaluate(zero,await setup());
 const c=advance(zero,ev,1);
 for(const [patch,id] of [[{},'other'],[{parent:'older'},'job1'],[{fields:two.fields},'job1'],[{operation:'other'},'job1']])
  assert.equal(evaluate({...one,...patch},c,id),undefined);
 const after=evaluate(one,c,'job1');
 assert.equal(advance(one,after,0),undefined);
 assert.equal(next(one,after,{key:'other',to:4},team),undefined);
 assert.equal(evaluate(one,{...c,limit:1},'job1').goal.status,'limit');
 const c2=advance(one,after,2);
 assert.equal(evaluate(two,c2,'job2').goal.status,'stalled');
 assert.equal(evaluate(sample(2,2200),c2,'job2').goal.status,'review');
 assert.equal(evaluate(sample(2,1800),c2,'job2').goal.status,'met');
});
test('resume requires same task, revision and latest host-issued card with no intervening turn',async()=>{
 const zero=sample(0,3000),cycle=advance(zero,evaluate(zero,await setup()),1);
 const run={messages:[{id:'t',role:'user'}],projectId:'p',conversationId:'c'};
 const provider={id:'ext',active:'v'},event={eventId:'job1',appId:'a'};
 const card={id:'a',turnKey:'t',projectId:'p',conversationId:'c',operationId:cycle.operation,revision:'v',extensionId:'ext',reviewCycle:cycle,resourceUri:'a2ui:test'};
 assert.equal(resume(run,provider,event,[card].values()),cycle);
 for(const patch of [{revision:'old'},{projectId:'other'},{id:'b'},{turnKey:'old'},{superseded:true},{reviewCycle:undefined},{conversationId:'other'}])
  assert.equal(resume(run,provider,event,[{...card,...patch}]),undefined);
 run.messages.push({role:'user',id:'pause'});
 assert.equal(resume(run,provider,event,[card]),undefined);
});
test('joint proposal uses one validated baseline and rejects duplicate, unchanged or disallowed fields',async()=>{
 const {propose,decode}=require('../core/extensions/review-proposal.cjs');
 const raw={version:1,...sample(0,3000),maxChanges:3,fields:['a','b','c'].map(key=>({key,unit:'units',value:1}))};
 const plan=decode(JSON.stringify(raw));
 const ask=changes=>async()=>({feasible:true,hypothesis:'capacity vs cost',changes});
 const rows=[{field:'f0',value:2},{field:'f1',value:3}];
 const trial=(r,p=plan)=>propose(p,{joint:true,allowedKeys:['a','c']},[],ask(r));
 const {change}=await trial(rows);
 assert.deepEqual(change.changes.map(c=>[c.key,c.from,c.to]),[['a',1,2],['c',1,3]]);
 for(const r of [[],rows.slice(0,1),[...rows,rows[0]],[rows[0],rows[0]],...[1,Infinity,null,'5'].map(value=>[rows[0],{field:'f1',value}]),[rows[0],{field:'f2',value:5}]]){
  assert.equal(await trial(r),undefined);
 }
 assert.equal(await trial(rows,{...plan,maxChanges:1}),undefined);
 assert.equal(decode(JSON.stringify({...raw,maxChanges:7})),undefined);
 const c={...await setup(),allowedKeys:['a','c'],joint:true};
 const ev=evaluate(plan,c);
 const continued=next(plan,ev,change,team);
 const returned={...plan,baseline:'job1',parent:'job0',fields:plan.fields.map((f,i)=>({...f,value:[2,1,3][i]}))};
 assert.ok(evaluate(returned,continued,'job1'));
 returned.fields[1].value=2;
 assert.equal(evaluate(returned,continued,'job1'),undefined);
 assert.equal(next(plan,ev,{changes:[change.changes[0],{key:'b',to:2}]},team),undefined);
});
test('five targets, mixed units and a regression do not pass on partial success',async()=>{
 const plan={...sample(0,3000),maxChanges:3,measurements:Array.from({length:5},(_,i)=>({key:'m'+i,title:'Time '+i,unit:'ms',value:i===0?1000:3000,scales:{s:1000}}))};
 const criteria=plan.measurements.map(m=>({...target,key:m.key}));
 const c=await extract(plan,prompt,async()=>({criteria,joint:true,complete:true,allowedKeys:[],limit:2}));
 assert.equal(c.goals.length,5);
 const prev=evaluate(plan,c);
 assert.equal(prev.goal.status,'review');
 const nextPlan={...plan,parent:'job0',baseline:'job1',fields:sample(1).fields,measurements:plan.measurements.map((m,i)=>({...m,value:i===0?2100:1000}))};
 const later=evaluate(nextPlan,{...prev.cycle,expected:require('../core/extensions/review-goals.cjs').signature(nextPlan.fields)},'job1');
 assert.equal(later.goal.status,'review');assert.equal(later.goal.rows[0].lost,true);
 assert.equal(later.goal.rows[0].gap,100);
});
