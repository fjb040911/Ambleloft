'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {windowGoal}=require('../core/computer-use/window-goal.cjs');
const a={name:'One',pid:1,id:1,focused:false};
const b={name:'Two.txt',pid:1,id:2,focused:true};
const goal='查看两份文档。只读，不要修改。最后停留在「Two.txt」窗口。';
const view=w=>({windowId:w.id,title:w.name,items:[{ref:'1',actions:['click'],interaction:'confirm'}],
  keyboard:{ref:'key'},queryRef:'query',directMatches:[{ref:'1'}]});

test('foreground proof is live, separate from reading content and invalidated on the next switch',()=>{
  const target=windowGoal(goal);
  for(const [current,status] of [[b,'foreground'],[a,'pending'],[b,'foreground']]){
    const frame=view(current);
    target.record(frame,[{...a,focused:current===a},{...b,focused:current===b}],current);
    assert.deepEqual(frame.allowedActions,['observe']);
    assert.equal(frame.finalWindow.status,status);
    assert.equal(frame.finalWindow.windowId,2);
    assert.equal(frame.displayedDestination,undefined);
    assert.deepEqual(frame.items,[{}]);
    for(const k of ['keyboard','queryRef','directMatches'])assert.equal(frame[k],undefined);
  }
});
test('an app-local focused window, modal, duplicate or recycled ID cannot prove final foreground',()=>{
  const target=windowGoal('查看内容，最后切回 Two.txt 窗口。');
  assert.equal(target.resolve([b]).windowId,b.id);
  for(const [windows,patch,expected] of [
    [[{...b,foreground:false}],{},'pending'],[[b,{...a,focused:true}],{},'pending'],
    [[b],{surface:'popup'},'blocked'],[[b],{visibleDialogTitles:['Alert']},'blocked'],
    [[{...b,hasSheet:true}],{},'blocked'],[[b,{...b,id:3}],{},'ambiguous'],
    [[{...b,id:7}],{},'changed'],[[{...b,pid:9}],{},'changed'],
    [[{...b,name:'Replaced'}],{},'changed'],[[a],{},'missing']
  ]){
    const frame={...view(b),...patch};
    target.record(frame,windows,b);
    assert.equal(frame.finalWindow.status,expected);
    assert.equal(frame.items[0].ref,'1');
  }
  for(const request of ['不要最后切回 Two.txt 窗口','最后切回 A 窗口，再查看 B','打开 A 窗口']){
    assert.equal(windowGoal(request),undefined);
  }
});
