'use strict';
const assert=require('node:assert/strict');
const rows=require('./mac-trials.json');
const summaries=[];
for(const stage of ['initial','retest']){
  for(const app of ['ColorSync Utility','Font Book','Dictionary']){
    const group=rows.filter(row=>row.stage===stage && row.app===app);
    assert.deepEqual(group.map(r=>r.round),[1,2,3,4,5,6]);
    const pass=r=>r.status==='completed' && r.desktop && r.matched && r.mentions && !r.stop && !r.takeover;
    const count=predicate=>group.filter(predicate).length;
    const total=get=>group.reduce((sum,r)=>sum+get(r),0);
    const tails=[];
    for(const row of group){
      assert.equal(row.network[0].choice,app==='Dictionary'?'auto':'required');
      assert.equal(row.host,row.source==='host');
      if(row.host){
        assert.notEqual(app,'Dictionary');
        const last=row.trace.at(-1);
        assert.ok(last.display && last.returned<=row.ms);
        assert.ok(row.network.every(r=>r.at<last.returned));
        tails.push(row.ms-last.returned);
      }
    }
    summaries.push({stage,app,passed:count(pass),matched:count(r=>r.matched),
      approvals:count(r=>r.stop==='approval'),timeouts:count(r=>r.stop==='timeout'),
      reusedNoDispatch:count(r=>pass(r)&&r.startMatched&&!r.trace.some(t=>t.dispatch==='dispatched')),
      dispatches:total(r=>r.trace.filter(t=>t.dispatch==='dispatched').length),
      missingDesktop:count(r=>!r.desktop),hostConfirmations:tails.length,
      ...(tails.length?{hostTailMs:[Math.min(...tails),Math.max(...tails)]}:{}),
      providerCalls:total(r=>r.network.length),desktopCalls:total(r=>r.trace.length),
      elapsedMs:group.map(r=>r.ms)});
  }
}
assert.equal(rows.length,36);
console.log(JSON.stringify(summaries,null,2));
