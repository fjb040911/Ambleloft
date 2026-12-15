// Offline replay of sanitized receipts. No model, user files, or native driver needed.
'use strict';
const assert=require('node:assert/strict');
const rows=require('./mac-trials.json');
const seen=new Set();
for (const r of rows) {
  const id=r.app+'#'+r.round;
  assert.ok(!seen.has(id),id);
  seen.add(id);
  assert.ok(Number.isInteger(r.ms)&&r.ms>0&&Array.isArray(r.trace));
}
function summarize(trials) {
  if (!trials.length) return {trials:0};
  const count=test=>trials.filter(test).length;
  const elapsed=trials.map(t=>t.ms).sort((a,b)=>a-b);
  const total=field=>trials.reduce((sum,r)=>sum+r[field],0);
  const steps=trials.flatMap(r=>r.trace);
  const sent=steps.filter(s=>s.dispatch==='dispatched');
  const repeat=r=>{
    const targets=r.trace.filter(s=>s.dispatch==='dispatched'&&s.label&&s.label!=='unverified').map(s=>s.label);
    return targets.length!==new Set(targets).size;
  };
  const finalCheck=r=>r.trace.filter(s=>s.expected).at(-1)?.expected;
  return {
    trials:trials.length,
    passed:count(r=>r.status==='completed'&&!r.stop&&r.desktop&&r.matched&&r.mentions&&!r.takeover),
    windowMatched:count(r=>r.matched),
    preMatched:count(r=>r.startMatched),
    alreadyNoInput:count(r=>r.startMatched&&!r.trace.some(s=>s.dispatch==='dispatched')),
    covered:count(r=>r.cover),
    approvals:count(r=>r.stop==='approval'),timeouts:count(r=>r.stop==='timeout'),
    sent:sent.length,
    unverifiedTarget:sent.filter(s=>s.label==='unverified').length,
    unknown:steps.filter(s=>s.dispatch==='unknown').length,
    repeatedTarget:count(repeat),
    failedLookup:count(r=>r.trace.some(t=>t.error==='APP_NOT_FOUND')),
    expectation:count(finalCheck),
    reportedMatch:count(r=>finalCheck(r)==='matched'),
    confirmed:count(r=>finalCheck(r)==='matched'&&r.matched),
    requests:total('requests'),tools:total('tools'),
    meanMs:Math.round(total('ms')/trials.length),
    p95Ms:elapsed[Math.ceil(trials.length*.95)-1]
  };
}
const warm=rows.filter(r=>!r.cold);
const groups=Object.fromEntries([...new Set(warm.map(r=>r.app))].map(app=>[app,summarize(warm.filter(r=>r.app===app))]));
groups.warm=summarize(warm);
groups.cover=summarize(warm.filter(r=>r.cover));
groups.cold=summarize(rows.filter(r=>r.cold));
console.log(JSON.stringify(groups,null,2));
