'use strict';
// Offline validation of sanitized receipts, not a live rerun.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {createHash}=require('node:crypto');
const mac=require('./mac.json'),win=require('./windows.json');
assert.equal(mac.length,10);
assert.equal(mac[0].stop,'approval');
assert.equal(mac[0].steps.at(-1).error,'CANCELLED');
assert.equal(mac.find(r=>r.stage==='recheckA').stop,'timeout');
const verified=mac.filter(r=>r.stage.startsWith('verified'));
assert.deepEqual(verified.map(r=>r.want),['B','A']);
for(const r of verified){
  assert.equal(r.status,'completed');
  assert.equal(r.stop,null);
  assert.equal(r.takeover,false);
  assert.equal(r.frontAtEnd,r.want);
  assert.equal(r.focusedTextAtEnd,true);
  assert.equal(r.exactLinesInAnswer,true);
  assert.equal(r.http200,r.requests);
  assert.equal(r.steps[0].action,'open');
  assert.equal(r.steps.at(-1).final,'foreground');
  const reads=r.steps.slice(1);
  assert.deepEqual(reads.map(t=>t.independent),r.want==='A'?['A','B','A']:['A','B']);
  for(const t of reads){
    assert.equal(t.action,'observe');
    assert.equal(t.proof,1);
    assert.equal(t.final,t.independent===r.want?'foreground':'pending');
  }
  assert.ok(r.steps.every(t=>t.dispatch==='notDispatched' && !t.error));
}
for(const w of win.locked){
  assert.equal(w.code,'INTERACTIVE_DESKTOP_UNAVAILABLE');
  assert.equal(w.images,0);
  assert.equal(w.ready,0);
  assert.equal(w.exited,true);
}
function receipt(file){
  const raw=readFileSync(join(__dirname,file),'utf8').replaceAll('\r\n','\n');
  assert.equal(createHash('sha256').update(raw).digest('hex'),win.remoteSha256[file]);
  return JSON.parse(raw);
}
function verifyLive(live){
  assert.equal(live.wts.callerSessionState.flag,'unlocked');
  assert.equal(live.wts.inputDesktop,'default');
  assert.ok(live.wts.foregroundExists && live.wts.foregroundSession===live.wts.session);
  assert.equal(live.integrity,'S-1-16-12288');
  assert.ok(live.distinctPidAndHwnd && live.sameTitleVerifiedFromBothObservations);
  const views=live.steps.filter(t=>t.radios);
  assert.deepEqual(views.map(t=>t.name),['observe A1','observe B1','observe A2','observe A3']);
  for(const view of views){
    assert.ok(view.bound && view.foreground && view.inputStampPresent);
    assert.equal(view.rawRadioCount,2);
    assert.deepEqual(view.radios.map(r=>r.selected),[true,false]);
    assert.deepEqual(view.uia.map(r=>r.startsWin32Group),[true,false]);
    assert.ok(view.radios.every(r=>r.group.basis==='win32' && r.group.id===view.radios[0].group.id &&
      r.effect==='choiceOnly' && r.ref===false));
    for(const [i,row] of view.uia.entries()){
      assert.ok(row.ownedNativeRoot && row.centerMatch && row.hitRole===50013);
      assert.equal(row.label,view.radios[i].label);
      assert.equal(row.selected,view.radios[i].selected);
    }
  }
  const switches=live.steps.filter(t=>t.independentForeground);
  assert.deepEqual(switches.map(t=>t.independentForeground),[[false,true],[true,false]]);
  const guards=live.steps.filter(t=>t.pipeWrites);
  assert.deepEqual(guards.map(t=>t.callbackCount),[0,0,1]);
  assert.ok(guards.every(t=>t.blocked && t.code==='MCP_NOT_DISPATCHED' && t.pipeWrites.length===0));
  assert.deepEqual(live.pipe.filter(p=>p.op).map(p=>p.op),
    ['observe','switchWindow','commit','observe','switchWindow','commit','observe','observe']);
  assert.equal(live.pipe.filter(p=>p.focused===true).length,2);
  assert.equal(live.guardBlockedUnexpectedWrites,0);
  assert.equal(live.cleanup.length,2);
  assert.ok(live.cleanup.every(p=>p.exited));
}
function verifyRace(run,expectedCode){
  assert.equal(run.wts.callerSessionState.flag,'unlocked');
  assert.equal(run.integrity,'S-1-16-12288');
  assert.ok(run.sameTitle && run.distinctPidAndHwnd);
  const [first,changed,second,revoked]=run.steps;
  assert.ok(first.bound && second.bound);
  for(const step of [changed,revoked]){
    assert.ok(step.readyBeforeCommit && step.selectionUnchanged);
    assert.deepEqual(step.after,{foreground:'B',selectionA:[true,false],selectionB:[true,false]});
  }
  assert.equal(changed.before.foreground,'A');
  assert.equal(changed.external.foreground,'B');
  assert.deepEqual(changed.sequence,['switchWindow','ready','commit','host-rejected']);
  assert.ok(changed.hostRejected && !changed.hostFocused);
  assert.equal(changed.errorCode,'WINDOW_NOT_FOCUSED');
  assert.equal(revoked.before.foreground,'B');
  assert.equal(revoked.commitCount,0);
  assert.deepEqual(revoked.sequence,['switchWindow','ready']);
  assert.equal(revoked.errorCode,expectedCode);
  if(expectedCode)assert.doesNotMatch(revoked.errorMessage,/超时/);
  else assert.match(revoked.errorMessage,/超时/);
  assert.deepEqual(run.pipe.filter(t=>t.op).map(t=>t.op),
    ['observe','switchWindow','commit','observe','switchWindow']);
  assert.equal(run.guardBlockedUnexpectedWrites,0);
  assert.equal(run.cleanup.length,2);
  assert.ok(run.cleanup.every(t=>t.exited));
}
verifyLive(receipt(win.interactive.receipt));
verifyRace(receipt('v5-ready-before.json'),null);
const fixed=receipt(win.interactive.fixedReceipt);
const fixedRace=receipt(win.interactive.fixedRace);
assert.equal(fixed.version,'V5-fix');
assert.equal(fixedRace.version,'V5-fix');
verifyLive(fixed);
verifyRace(fixedRace,'MCP_PERMISSION_DENIED');
console.table(verified.map(r=>({target:r.want,ms:r.ms,requests:r.requests,foreground:r.frontAtEnd,exact:r.exactLinesInAnswer})));
console.table([...fixed.steps,...fixedRace.steps].filter(t=>t.radios||t.independentForeground||t.blocked||t.readyBeforeCommit).map(t=>({step:t.name,ms:t.ms,code:t.code||t.errorCode||'OK'})));
