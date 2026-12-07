const {test}=require('node:test');
const assert=require('node:assert/strict');
const {compileFunction}=require('node:vm');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createRequire}=require('node:module');

// Exercise the real task policy with a synthetic window, including hostile action labels.
test('reading scope reuses semantic selection and scrolling, while command clicks still require approval',async t=>{
 const file=require.resolve('../core/computer-use/app-task.cjs'),local=createRequire(file);
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'reading-policy-'));
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const approvals=[],effects=[],signal=new AbortController().signal;
 const window={pid:123,id:456,name:'Document'};
 const driver={rowRegions:[{x:36,y:80,w:70,h:40},{x:36,y:130,w:70,h:40}],open:async()=>{},dispose(){},observe:async()=>({elements:[
   {label:'First row',id:'1',action:'select',role:'AXRow'},
   {label:'Details',id:'5',action:'expand',role:'AXDisclosureTriangle'},
   {label:'Formats',id:'6',action:'showMenu',role:'AXPopUpButton'},
   {label:'Inbox',id:'4',action:'select',role:'AXRadioButton'},
   {label:'OK',id:'22',action:'click',role:'AXButton'},
   {label:'Send',id:'2',action:'click',role:'AXButton'},
   {label:'Delete',id:'3',action:'click',role:'AXButton'}]}),
   classifyNavigation:async(_token,x)=>x===11,
   classifyListText:async(_token,x)=>x===42,
   capture:async()=>({toPNG:()=>Buffer.alloc(0)}),apply:async op=>{effects.push(op.action);return true;}};
 const fake=require('node:util').promisify.custom;
 function execFile(_cmd,args,_opts,callback){
   queueMicrotask(()=>callback(null,JSON.stringify({words:[{label:'Comf0rtable',x:289,y:415},{label:'More',x:11,y:12},{label:'Body',x:20,y:20},{label:'Third',x:42,y:90},{label:'list item',x:42,y:106},{label:'Send',x:60,y:136},{label:'a copy',x:60,y:151}]})));
   return {stdin:{on(){},end(){}}};
 }
 execFile[fake]=async(cmd,args)=>{
   if(cmd.endsWith('/codesign'))return {stderr:'CDHash=abc'};
   return {stdout:JSON.stringify(args[0]==='resolve-app'?{path:'/Applications/Reader.app',id:'reader',names:['Reader']}:{windows:[window]})};
 };
 const mod={exports:{}};
 compileFunction(fs.readFileSync(file,'utf8'),['require','module'])(name=>{
   if(name==='node:child_process')return {execFile};
   if(name==='./native-driver.cjs')return {nativeDriver:()=>driver};
   if(name==='./capabilities.cjs')return {executablePath:()=>'/probe'};
   return local(name);
 },mod);
 const ctx={turnKey:'turn',run:{messages:[{id:'turn',text:'Read Reader'}]},config:{model:'test'}};
 let rejectNext=false;
 const makeTask=()=>mod.exports.createAppTask({directory},ctx,{},async card=>{approvals.push(card.method);if(rejectNext)throw Error('declined');return 'remember';},()=>true);
 let task=makeTask();
 const call=(action,extra={})=>task.call('computer_use_app_window',{action,...extra},signal);
 await task.call('computer_use_open_app',{app:'Reader'},signal);
 task.dispose();
 ctx.run.messages[0].text='Read the latest item';
 task=makeTask();
 assert.equal((await task.call('computer_use_open_app',{app:'Reader'},signal)).remembered,true);
 assert.equal(ctx.run.desktopActivity.app,'Reader');
 for(const [action,label] of [['click','Details'],['click','Formats'],['click','More'],['click','Inbox'],['navigate','First row'],['navigate','First row'],['scroll','Body'],['navigate','Third · list item'],['navigate','Send'],['click','Delete']]){
   const view=await call('observe');
   await call(action,{ref:view.items.find(x=>x.label===label).ref,direction:'down'});
 }
 assert.deepEqual(approvals,['computerUse/app/requestApproval','computerUse/click/requestApproval','computerUse/click/requestApproval']);
 assert.deepEqual(effects,['expand','showMenu','performNavigation','select','select','select','scrollDown','selectListText','click','click']);
 rejectNext=true;
 for(const action of ['click','navigate']){
   const observed=await call('observe');
   const label=action==='click'?'Third · list item':'Send · a copy';
   await assert.rejects(call(action,{ref:observed.items.find(x=>x.label===label).ref}),/declined/);
   assert.equal(approvals.at(-1),'computerUse/click/requestApproval');
 }
 const view=await call('observe');
 await assert.rejects(call('navigate',{ref:view.items.find(x=>x.label==='Body').ref}),/declined/);
 assert.equal(effects.length,10);
 task.dispose();
 assert.equal(ctx.run.desktopActivity,undefined);
 // A direct user task authorizes this app for one turn, without a stored grant.
 ctx.config={model:'separate'};
 ctx.run.messages=[{id:'turn',role:'user',text:'打开 Reader，查看当前窗口'}];
 rejectNext=false;
 const before=approvals.length;
 task=makeTask();
 assert.equal((await task.call('computer_use_open_app',{app:'Reader'},signal)).remembered,false);
 assert.equal(approvals.length,before);
 task.dispose();
 for(const message of [{role:'user',text:'不要打开 Reader'},{role:'user',text:'Open ReaderPlus'},{role:'assistant',text:'Open Reader'}]){
   ctx.run.messages=[{...message,id:'turn'}];task=makeTask();rejectNext=true;
   await assert.rejects(task.call('computer_use_open_app',{app:'Reader'},signal),/declined/);
   task.dispose();
 }

 await t.test('an unread lookup without a marked row exposes only a list scroll',async()=>{
   ctx.run.messages=[{id:'turn',role:'user',text:'Open Reader, read the latest unread item'}];
   task=makeTask();await task.call('computer_use_open_app',{app:'Reader'},signal);
   const v=await call('observe');
   assert.deepEqual(v.items,[]);
   assert.ok(v.listPage.nextRef);
   await assert.rejects(call('navigate',{ref:v.listPage.nextRef}),/只允许向下滚动/);
   await assert.rejects(call('navigate',{ref:'1.1'}),/需要当前观察/);
   const next=await call('scroll',{ref:v.listPage.nextRef,direction:'down'});
   assert.ok(next.listPage.nextRef);
   assert.equal(effects.at(-1),'listPageDown');
   task.dispose();
 });

 await t.test('stationary pages require visible terminal text and two same-region probes',async()=>{
   ctx.run.messages=[{id:'turn',role:'user',text:'Open Reader, read the selected item'}];
   task=makeTask();await task.call('computer_use_open_app',{app:'Reader'},signal);
   const list=await call('observe');
   await call('navigate',{ref:list.items.find(i=>i.label==='First row').ref});
   driver.readingPane={x:0,y:0,w:400,h:160,axTailVisible:false};
   let v=await call('observe');
   const down=async()=>{v=await call('scroll',{ref:v.readingPage.nextRef,direction:'down'});};
   await down();await down();
   assert.equal(v.readingPage.stableSamples,2);assert.equal(v.readingPage.bottomVerified,false);
   driver.readingPane.axTailVisible=true;
   await down();assert.equal(v.readingPage.bottomVerified,true);
   assert.equal(v.readingPage.nextRef,undefined);
   task.dispose();driver.readingPane=undefined;
 });

 await t.test('modal warning masks background controls and exposes only its guarded dismissal',async()=>{
   for(const [instruction,allowed] of [['Close warning',true],['Do not close warning',false]]){
     ctx.run.messages=[{id:'turn',role:'user',text:'Open Reader, '+instruction}];
     task=makeTask();rejectNext=true;
     await task.call('computer_use_open_app',{app:'Reader'},signal);
     driver.preferences=[{kind:'notice',label:'Network unavailable. Retry?'},{kind:'dismiss',id:'1',label:'Close'}];
     const v=await call('observe');
     assert.equal(v.blockingNotice,'Network unavailable. Retry?');
     assert.deepEqual(v.items.map(i=>i.kind),['dismiss']);
     const dispatch=()=>call('click',{ref:v.items[0].ref});
     if(allowed)assert.equal((await dispatch()).operation,'dismiss');
     else await assert.rejects(dispatch(),/declined/);
     driver.preferences=[{kind:'notice',label:'Network unavailable'}];
     assert.deepEqual((await call('observe')).items,[]);
     task.dispose();
   }
   driver.preferences=[];
 });

 await t.test('preference task can change only one observed option and commit once after readback',async()=>{
   ctx.run.messages=[{id:'turn',role:'user',text:'Open Reader and change a project display preference'}];
   rejectNext=true;
   task=makeTask();await task.call('computer_use_open_app',{app:'Reader'},signal);
   const act=async(v,label)=>call('click',{ref:v.items.find(i=>i.label===label&&i.ref).ref});
   driver.preferences=[{id:'0',kind:'menu',label:'Project settings'}];
   await act(await call('observe'),'Project settings');
   driver.preferences=[
     {id:'0',kind:'choice',label:'compact',selected:true,family:'density',panel:'Project settings'},
     {id:'1',kind:'choice',label:'comfortable',x:296,y:415,selected:false,family:'density',panel:'Project settings'},
     {id:'2',kind:'commit',label:'OK',panel:'Project settings',controlId:'22'}];
   let v=await call('observe');
   assert.equal(v.items.some(item=>item.label==='Comf0rtable'),false);
   assert.equal(v.items.find(i=>i.kind==='commit'),undefined);
   const receipt=await act(v,'comfortable');assert.equal(receipt.before,'compact');
   v=await call('observe');assert.equal(v.items.find(i=>i.kind==='commit'),undefined);
   driver.preferences[0].selected=false;driver.preferences[1].selected=true;
   v=await call('observe');assert.equal(v.items.find(i=>i.kind==='choice'),undefined);
   assert.equal(v.items.filter(i=>i.label==='OK').length,1);
   await act(v,'OK');assert.equal((await call('observe')).items.find(i=>i.kind==='commit'),undefined);
   for(const label of ['Send','Delete'])await assert.rejects(act(await call('observe'),label),/declined/);
   const options=driver.preferences;
   driver.preferences=[];await call('observe');
   driver.preferences=options;
   const final=await call('observe');
   assert.deepEqual(final.verifiedAfterReopen,{before:'compact',after:'comfortable'});
   assert.deepEqual(final.items,[]);
   task.dispose();
 });

});

test('reading page compares text positions inside the same detail pane',()=>{
  const {detailPage,comparePages}=require('../core/computer-use/reading-page.cjs');
  const pane={x:200,y:0,w:400,h:600,axTailVisible:false};
  const rows=[{x:0,y:30,w:180,h:35}];
  const words=[{x:100,y:200,label:'sidebar'},{x:250,y:155,label:'A'},{x:250,y:300,label:'B'}];
  const before=detailPage(pane,words,rows);
  assert.deepEqual(before.lines,['A','B']);
  assert.equal(before.tailVisible,false);
  assert.equal(comparePages(before,detailPage(pane,words,rows)).sameViewport,true);
  assert.equal(comparePages(before,detailPage(pane,words.map(w=>({...w,y:w.y+8})),rows)).sameViewport,false);
  assert.equal(comparePages(before,detailPage({...pane,w:390},words,rows)).sameRegion,false);
});
