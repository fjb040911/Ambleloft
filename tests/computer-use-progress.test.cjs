'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {readStable,fingerprint,preview}=require('../core/computer-use/desktop-progress.cjs');
const {AppGrants}=require('../core/computer-use/app-grants.cjs');
const frame=(label,ref='1')=>({backend:'windows-mcp',windowId:7,items:label?[{label,ref}]:[]});
test('empty MCP and unchanged content reobserve only the bound window, ignoring volatile refs',async()=>{
  const sequence=[frame(),frame('Home','2'),frame('Ready')],phases=[];
  const view=await readStable(async(recheck,id)=>{
    if(recheck)assert.equal(id,7);
    return sequence.shift();
  },fingerprint(frame('Home')),new AbortController().signal,p=>phases.push(p),async()=>{});
  assert.equal(view.readback,'changed');
  assert.equal(phases.length,2);
});
test('no-change and missing results are bounded, cancellation stops sampling',async()=>{
  for(const label of ['Home','']){
    let count=0;
    const v=await readStable(async()=>{count++;return frame(label)},fingerprint(frame(label)),
      new AbortController().signal,()=>{},async()=>{});
    assert.equal(count,4);
    assert.equal(v.readback,label?'unchanged':'notReady');
  }
  const c=new AbortController();let n=0;
  await assert.rejects(readStable(async()=>{n++;return frame()},null,c.signal,()=>{},async()=>c.abort()),{name:'AbortError'});
  assert.equal(n,1);
});
test('a crop grant never grants a full frame, preview has a strict size bound',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'app-perm-'));
  t.after(()=>fs.rmSync(dir,{force:true,recursive:true}));
  const grants=new AppGrants(dir),key='a'.repeat(64);
  grants.save(key,'Example','local','/example',true);
  assert.equal(grants.read(key).windowImages,undefined);
  grants.save(key,'Example','local','/example',false,true);
  assert.equal(grants.list()[0].windowImages,true);
  grants.revoke(key);assert.equal(grants.read(key),null);
  const image={getSize:()=>({width:2400,height:2400}),resize:({width})=>{assert.equal(width,960);return image},toJPEG:()=>Buffer.alloc(1200001)};
  assert.throws(()=>preview(image),/超出/);
});
function harness(){
  const file=require.resolve('../core/computer-use/chat-task.cjs');
  const mod={exports:{}},calls=[];
  const task={receipt(){return {}},dispose(){calls.push('dispose')},invalidate(){calls.push('invalidate')},
    async call(name,args){calls.push(args.action||'open');return {windowId:7}}};
  const local=require('node:module').createRequire(file);
  require('node:vm').compileFunction(fs.readFileSync(file,'utf8'),['require','module'])(n=>n==='./app-task.cjs'?
    {tools:[{name:'open'},{name:'act'}],createAppTask:()=>task}:local(n),mod);
  const chat=mod.exports.createChatTask({stop(){calls.push('stop')}},{owner:{},run:{}},{});
  const c=new AbortController();
  return {calls,chat,c,task,call:action=>chat.call(action?'act':'open',{action},c.signal)};
}
test('pause invalidates refs, resume discards the queued click, stop blocks all actions',async()=>{
  const {chat,calls,call}=harness();
  await call();chat.control('pause');
  const old=call('click');
  await new Promise(r=>setImmediate(r));
  assert.deepEqual(calls,['open','invalidate']);
  chat.control('resume');
  assert.equal((await old).dispatched,false);
  assert.deepEqual(calls,['open','invalidate','observe']);
  chat.control('stop');await assert.rejects(call('click'));
  assert.deepEqual(calls.slice(-2),['dispose','stop']);
});
test('cancel during pause releases pending call and never dispatches',async()=>{
  const {chat,calls,call,c}=harness();
  await call();chat.control('pause');const held=call('click');c.abort();
  await assert.rejects(held);
  assert.ok(!calls.includes('click'));
});
test('a rejected preflight refreshes once, while unknown dispatch never triggers a retry',async()=>{
  const {task,call}=harness();await call();
  const calls=[];
  task.call=async(_,args)=>{
    calls.push(args.action);
    if(args.action==='observe')return frame('new');
    if(args.action==='navigate')return {dispatched:false,refreshWindow:true,reason:'stale'};
    throw Error('unknown');
  };
  const result=await call('navigate');
  assert.equal(result.dispatched,false);assert.equal(result.observation.items[0].label,'new');
  await assert.rejects(call('click'),/unknown/);
  assert.deepEqual(calls,['navigate','observe','click']);
});
test('a pause in flight aborts the old signal and a late return does not publish old refs',async()=>{
  const {task,call,chat}=harness();await call();
  let finish,signal;
  task.call=async(_,args,s)=>{signal=s;return new Promise(r=>finish=r)};
  const held=call('navigate');await new Promise(r=>setImmediate(r));
  chat.control('pause');assert.equal(signal.aborted,true);
  finish({items:[{ref:'old'}]});chat.control('resume');
  const result=await held;
  assert.equal(result.items,undefined);
  assert.deepEqual(result.allowedActions,['observe']);
  chat.dispose();
});
test('toolbar segments need a unique explicit page request and native evidence',()=>{
  const {requestedPage}=require('../core/computer-use/desktop-progress.cjs');
  const segment={label:'历史',toolbarSegment:true,role:'AXRadioButton',action:'click',checkedState:0};
  assert.ok(requestedPage('打开应用，给我看历史页面。',segment,[segment]));
  assert.ok(!requestedPage('打开历史页面',segment,[segment,segment]));
  assert.ok(!requestedPage('打开历史页面',{...segment,toolbarSegment:false},[segment]));
  assert.ok(!requestedPage('不要打开历史页面',segment,[segment]));
  for(const label of ['发送','删除','Save']){
    const risk={...segment,label};
    assert.ok(!requestedPage('打开'+label+'页面',risk,[risk]));
  }
});
test('localized launch does not bind the product prefix as an item',()=>{
  const {requestedTarget}=require('../core/computer-use/named-target.cjs');
  const names=['Example Utility'];
  assert.equal(requestedTarget('打开 Example 实用工具，给我看设备列表。',names),undefined);
  assert.equal(requestedTarget('打开 Example 实用工具，选择 record1',names),'record1');
  assert.equal(requestedTarget('打开 macOS 自带的 Example Utility 应用',names),undefined);
  assert.equal(requestedTarget('打开 Windows 自带的 Other 应用',names),'Windows');
  assert.equal(requestedTarget('打开「Example」',names),'Example');
});
test('no progress is scoped to a stable view and never replays an action',()=>{
  const track=require('../core/computer-use/desktop-progress.cjs').progressGuard();
  const miss=label=>track({dispatched:false,observation:frame(label)});
  miss('view');miss('view');
  assert.match(miss('view').instruction,/No progress/);
  assert.ok(!miss('new').stop);
  miss('new');miss('new');
  assert.deepEqual(miss('new').allowedActions,[]);
});
test('explicit app names restrict tools and search text comes from user',async()=>{
  const {desktopIntent,searchValue,displayToggle}=require('../core/computer-use/desktop-intent.cjs');
  const g={name:'Test',appPath:'example',scope:'本地聊天',key:'abc'};
  const grants={list:()=>[g],read:()=>({revision:'version'})};
  assert.equal((await desktopIntent('用 Test 查一下 abc',grants)).revision,'version');
  assert.equal(await desktopIntent('用 Test2 查一下 abc',grants),undefined);
  assert.ok(searchValue('查一下 abc','abc'));
  for(const v of ['a\nb','abc\r','other',''])assert.ok(!searchValue('查一下 abc',v));
  assert.ok(!searchValue('查看日期','日期'));
  assert.ok(!searchValue('不要搜索 abc','abc'));
  assert.ok(!displayToggle('显示删除预览页面','删除预览'));
  assert.ok(!displayToggle('不要显示详细查看界面','详细查看'));
});

test('new refs do not hide an observation loop, but an actual action resets it',()=>{
  const track=require('../core/computer-use/desktop-progress.cjs').progressGuard();
  const next=(n,dispatched)=>track({dispatched,observation:{windowId:1,items:[{ref:n+'.1',label:'item'}]}});
  next(1);next(2);next(3);
  assert.ok(!next(4,true).stop);
  next(5);next(6);
  assert.equal(next(7).stop,true);
});
test('stalled chat releases its desktop session and rejects subsequent clicks',async()=>{
  const {call,calls}=harness();
  await call();
  await call('observe');
  assert.match((await call('observe')).instruction,/No progress/);
  const result=await call('observe');
  assert.equal(result.stop,true);
  assert.deepEqual(result.desktop.availableActions,[]);
  await assert.rejects(call('click'),/已停止/);
  assert.deepEqual(calls,['open','observe','observe','observe','dispose']);
});

test('show-only completion requires a unique selected control, title and requested scope',()=>{
  const {selectionDestination,journal}=require('../core/computer-use/desktop-progress.cjs');
  for(const kind of ['AXRow','UIA TreeItem','UIA ListItem','UIA TabItem']){
    const row={kind,label:'蓝色',selected:true};
    const view={title:'蓝色 – Library',windowId:7,items:[row,{kind,label:'全部样本',selected:false}]};
    const task='打开 Library，给我看蓝色样本列表。';
    assert.equal(selectionDestination(task,view),'蓝色');
    assert.equal(selectionDestination('显示蓝色页面',view),'蓝色');
    for(const extra of [{surface:'popup'},{title:'绿色'},{visibleDialogTitles:['Confirm']},{editor:true},
      {items:[row]},{items:[...view.items,{kind,label:'蓝色'}]},{items:[{...row,selected:false},view.items[1]]},
      {items:[{...row,kind:'visible text'},view.items[1]]}])
      assert.equal(selectionDestination(task,{...view,...extra}),undefined);
    for(const other of ['给我看蓝色标签列表','统计数量，再给我看蓝色样本列表','滚动读完，然后给我看蓝色样本列表','给我看蓝色页面并滚动到底','不要显示蓝色页面'])
      assert.equal(selectionDestination(other,view),undefined);
    const progress=journal()({observation:{windowId:7,displayedDestination:'蓝色',selectedPane:'蓝色'}},'navigate',{label:'蓝色',state:'selected'});
    assert.equal(progress.displaySatisfied,true);
    assert.equal(progress.expected.status,'matched');
  }
  assert.equal(selectionDestination('Open Library, show the Blue list',{title:'Blue',items:[{label:'Blue',kind:'AXRow',selected:true}]}),'Blue');
});

test('existence only needs one visible occurrence, state claims still require one verifiable control',()=>{
  const {evidence}=require('../core/computer-use/desktop-progress.cjs');
  const view={items:[{label:'sample',selected:true},{label:'sample',selected:false}]};
  const check=state=>evidence(view,{label:'sample',state});
  assert.equal(check('visible'),'matched');
  assert.equal(check('selected'),'ambiguous');
  assert.equal(check('checked'),'unverified');
  assert.equal(check('dialog'),'missing');
});

test('local product aliases must have a unique, current grant and corroborated localization',async()=>{
  const {desktopIntent,matchesIntent}=require('../core/computer-use/desktop-intent.cjs');
  const app={scope:'本地聊天',name:'样本查看器',appPath:'/Applications/Sample Viewer.app',key:'a'};
  const grants={list:()=>[app],read:()=>({revision:'1'})};
  const intent=await desktopIntent('打开 Sample 查看器，显示项目页面',grants,async()=>app.name);
  assert.ok(matchesIntent(intent,'Sample查看器'));
  assert.ok(matchesIntent(intent,'sample viewer'));
  assert.ok(!matchesIntent(intent,'Sample'));
  assert.ok(!matchesIntent(intent,'Sample Viewer Plus'));
  assert.equal(await desktopIntent('打开 Sample 管理器',grants,async()=>app.name),undefined);
  assert.equal(await desktopIntent('打开 Sample 查看器',grants,async()=>undefined),undefined);
  grants.list=()=>[app,{...app,appPath:'/Other/Sample Viewer.app',key:'b'}];
  assert.equal(await desktopIntent('打开 Sample Viewer',grants),undefined);
  grants.list=()=>[{...app,appPath:'C:\\Programs\\Example.exe'}];
  assert.ok(matchesIntent(await desktopIntent('Open Example',grants),app.name));
  grants.read=()=>null;
  assert.equal(await desktopIntent('Open Example',grants),undefined);
});

test('scroll guard survives new refs but separates direction, region and changed content',async()=>{
  const {scrollGuard}=require('../core/computer-use/desktop-progress.cjs');
  const guard=scrollGuard();
  for(let i=1;i<=2;i++){
    guard.update(fingerprint(frame('Page',String(i))));
    const result=guard.record({},'pane','down',true);
    assert.equal(result.scrollProgress.unchanged,i);
  }
  assert.equal(guard.prevent('pane','down').dispatched,false);
  assert.equal(guard.prevent('pane','up'),undefined);
  assert.equal(guard.prevent('list','down'),undefined);
  guard.update(fingerprint(frame('Next')));
  assert.equal(guard.prevent('pane','down'),undefined);
  const start={...frame('A'),pane:{lines:['First']}};
  let samples=0;
  const result=await readStable(async()=>++samples===1?start:{...start,pane:{lines:['Next']}},
    fingerprint(start),new AbortController().signal,()=>{},async()=>{},{label:'A',state:'visible'},'scroll');
  assert.equal(result.readback,'changed');
  assert.equal(samples,2);
});

test('repeated blocked scroll requests cannot keep the task alive',()=>{
  const {progressGuard,scrollGuard}=require('../core/computer-use/desktop-progress.cjs');
  const progress=progressGuard(),scroll=scrollGuard();
  for(let i=0;i<2;i++)scroll.record({},'window','down',true);
  for(let n=1;n<=3;n++){
    const result=progress(scroll.prevent('window','down'));
    assert.equal(result.dispatched,false);
    assert.equal(!!result.stop,n===3);
  }
});
