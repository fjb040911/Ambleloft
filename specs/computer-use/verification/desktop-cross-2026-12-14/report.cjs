'use strict';
const assert=require('node:assert/strict');
const trials=require('./mac-trials.json');
const goals={'ColorSync Utility':['设备','滤镜'],'Font Book':['简体中文','所有字体']};
const results=[];
for(const stage of ['before','test','final','extended']){
  for(const [app,expected] of Object.entries(stage==='extended'?{'ColorSync Utility':['设备','计算器','滤镜']}:goals)){
    const rows=trials.filter(t=>t.stage===stage && t.app===app);
    assert.deepEqual(rows.map(r=>r.round),stage==='before'?[1]:stage==='extended'?[1,2]:[1,2,3]);
    const success=rows.filter(r=>{
      const actions=r.trace.filter(t=>t.dispatch==='dispatched');
      if(!r.matched || !r.mentions || r.host || r.takeover || r.stop || r.status!=='completed')return false;
      if(r.trace[0].actual!==expected.at(-1) || actions.length!==expected.length)return false;
      if(stage==='final'||stage==='extended'){
        assert.ok(r.trace[0].selection.complete===false);
        actions.forEach((step,i)=>assert.deepEqual(step.selection,{
          verified:expected.slice(0,i+1),complete:i+1===expected.length}));
      }
      return actions.every((a,i)=>a.picked===expected[i] && a.actual===expected[i] && a.readback==='changed');
    });
    results.push({stage,app,passed:success.length,total:rows.length,
      approvals:rows.filter(r=>r.stop==='approval').length,requests:rows.reduce((a,r)=>a+r.requests,0),
      dispatched:rows.flatMap(r=>r.trace).filter(t=>t.dispatch==='dispatched').length,
      elapsedMs:rows.map(r=>r.ms)});
  }
}
console.log(JSON.stringify(results,null,2));
const win=require('./windows-trials.json');
assert.equal(win.source,'CU_CROSS_V2');
assert.deepEqual(win.ordinaryChat.map(r=>r.scenario),[0,1,2]);
assert.deepEqual(win.offline.map(r=>r.scenario),['unchecked','checked','mixed']);
for(const [i,r] of win.ordinaryChat.entries()){
  assert.ok(r.submitted && r.status==='completed' && r.grantRevoked && r.ownedInstanceClosed);
  assert.deepEqual(r.check,[i===1?1:0,1]);
  assert.deepEqual(r.visibleFields,[i===1?5:0,5]);
  assert.equal(r.dispatched,i===1?0:1);
  assert.equal(r.driver.length,r.dispatched);
  assert.equal(r.tools.length,1+r.dispatched);
  assert.ok(r.modelRequests>0 && r.http.length===r.modelRequests && r.http.every(n=>n===200));
  assert.ok(r.answerMatches && !r.autoHostConfirmation);
  assert.equal(r.images+r.consent+r.approvalClicks+r.takeoverEvents,0);
  assert.deepEqual(r.values,{characterSet:'Unicode',groupBy:'全部'});
  assert.match(r.localImage.sha256,/^[a-f0-9]{64}$/i);
  const offline=win.offline[i];
  assert.ok(offline.passed && offline.grantRevoked && offline.reused);
  assert.deepEqual(offline.checked,r.check);
  assert.deepEqual(offline.values,r.values);
}
