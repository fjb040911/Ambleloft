'use strict';
const assert=require('node:assert/strict');
const rows=require('./mac-trials.json');
const group=trials=>{
  const all=trials.flatMap(r=>r.trace);
  const sent=all.filter(t=>t.dispatch==='dispatched');
  const count=f=>trials.filter(f).length;
  const sum=k=>trials.reduce((n,r)=>n+r[k],0);
  return {
    trials:trials.length,
    passed:count(r=>r.status==='completed' && !r.stop && r.desktop && r.matched && r.mentions && !r.takeover),
    windowMatched:count(r=>r.matched),
    noTool:count(r=>!r.trace.length),
    preMatched:count(r=>r.startMatched),
    preMatchedObservedNoInput:count(r=>r.startMatched && r.desktop && !r.trace.some(t=>t.dispatch==='dispatched')),
    covered:count(r=>r.cover),
    approvals:count(r=>r.stop==='approval'),timeouts:count(r=>r.stop==='timeout'),takeovers:count(r=>r.takeover),
    displayed:count(r=>r.trace.some(t=>t.display)),
    callsAfterDisplay:trials.reduce((n,r)=>{
      const i=r.trace.findIndex(t=>t.display);
      return n+(i<0?0:r.trace.length-i-1);
    },0),
    errors:all.filter(t=>t.error).length,
    matchedExpectations:all.filter(t=>t.expected==='matched').length,
    expectations:all.filter(t=>t.expected).length,
    dispatched:sent.length,scrolls:sent.filter(t=>t.action==='scroll').length,
    requests:sum('requests'),tools:sum('tools'),meanMs:Math.round(sum('ms')/trials.length)
  };
};
const apps=[...new Set(rows.map(r=>r.app))];
assert.equal(apps.length,3);
const out={};
for(const app of apps){
  const trials=rows.filter(r=>r.app===app);
  assert.deepEqual(trials.map(r=>r.round),[1,2,3,4,5,6]);
  out[app]=group(trials);
}
out.batch1=group(rows.filter(r=>r.round<=4));
out.batch2=group(rows.filter(r=>r.round>4));
out.total=group(rows);
console.log(JSON.stringify(out,null,2));
