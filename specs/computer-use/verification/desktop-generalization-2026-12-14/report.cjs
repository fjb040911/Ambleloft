'use strict';
const assert=require('node:assert/strict');
const trials=require('./mac-trials.json');
const goals=[['3D图形','2D图形'],['设备','滤镜'],['简体中文','所有字体'],['3D图形','2D图形']];
for(const [stage,cases] of Object.entries({before:[0,1,2],post:[0,0,1,1,2,2,3,3],multi:[4],final:[0,1,2,3,4]})){
  const rows=trials.filter(t=>t.stage===stage);
  assert.deepEqual(rows.map(r=>r.case),cases);
  let ok=0,requests=0;
  for(const row of rows){
    requests+=row.requests;
    assert.equal(row.requests,row.http.length);
    assert.ok(row.http.every(code=>code===200));
    const sent=row.trace.filter(t=>t.dispatch==='dispatched');
    if(stage==='before' && row.case===1){
      assert.equal(row.stop,'approval');
      assert.equal(sent.length,0);
      continue;
    }
    assert.equal(row.status,'completed');
    assert.ok(!row.host && !row.stop && !row.takeover);
    if(row.case===4){
      assert.equal(sent.length,0);
      assert.equal(row.trace[0].offered,2);
      const reads=row.trace.slice(1);
      assert.ok(reads.every(t=>t.action==='observe' && t.matchesWindow==='Panel-'+t.independent));
      assert.deepEqual([...new Set(reads.map(t=>t.independent))],['A','B']);
      assert.ok(row.bothCommentsInOrder);
    }else{
      const expected=goals[row.case];
      assert.ok(row.answerMentionsGoal && row.finalStateMatches);
      assert.equal(row.trace.find(t=>t.actual).actual,expected[1]);
      assert.deepEqual(sent.map(t=>t.picked),expected);
      assert.deepEqual(sent.map(t=>t.actual),expected);
      for(const [i,t] of sent.entries()){
        assert.equal(t.readback,'changed');
        if(stage!=='before')assert.deepEqual(t.selection,{verified:expected.slice(0,i+1),complete:i===1});
      }
    }
    ok++;
  }
  console.log('Mac',stage,ok+'/'+rows.length,'requests',requests);
}

const {ordinaryChat:chat,offline}=require('./windows-trials.json');
assert.equal(offline.modelRequests,0);
assert.equal(offline.v3.wizard.completed,0);
assert.equal(offline.v3.wizard.dispatched,0);
assert.equal(offline.v3.windows.stale,'STALE_DESKTOP_REF');
assert.equal(offline.v3.dialog.dispatched,0);
assert.equal(offline.v3.dialog.parentRecovered,true);
assert.equal(chat.approvals+chat.takeovers+chat.images,0);
assert.equal(chat.trials.length,2);
for(const r of chat.trials){
  assert.deepEqual(r.checked,[0,1,0]);
  assert.deepEqual(r.fields,[0,5,0]);
  assert.deepEqual(r.answer,r.independent);
  assert.equal(r.dispatches,1);
  assert.equal(r.toolsMs.filter(([a])=>a==='navigate').length,1);
}
assert.equal(chat.trials.reduce((n,r)=>n+r.requests,0),chat.http200);
console.log('Windows V3 chat 2/2 requests',chat.http200);
console.log('Windows V3 offline wizard 0/2 dispatched',offline.v3.wizard.dispatched);
