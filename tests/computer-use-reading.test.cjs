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
 const driver={rowRegions:[{x:36,y:80,w:70,h:40},{x:36,y:130,w:70,h:40},{x:36,y:180,w:70,h:40}],open:async()=>{},dispose(){},observe:async()=>({elements:[
   {label:'Document',id:'55',action:'click',role:'AXButton',toolbarSegment:true,checkedState:1},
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
 let windowSamples=[];
 let rowLabel='Saved host';
 const fake=require('node:util').promisify.custom;
 function execFile(_cmd,args,_opts,callback){
   queueMicrotask(()=>callback(null,JSON.stringify({words:[{label:'Comf0rtable',x:289,y:415},{label:'More',x:11,y:12},{label:'Body',x:20,y:20},{label:rowLabel,x:42,y:190,width:40,height:12},{label:'Third',x:42,y:90},{label:'list item',x:42,y:106},{label:'Send',x:60,y:136},{label:'a copy',x:60,y:151}]})));
   return {stdin:{on(){},end(){}}};
 }
 execFile[fake]=async(cmd,args)=>{
   if(cmd.endsWith('/codesign'))return {stderr:'CDHash=abc'};
   return {stdout:JSON.stringify(args[0]==='resolve-app'?{path:'/Applications/'+args[1]+'.app',id:args[1].toLowerCase(),names:[args[1]]}:{windows:windowSamples.shift()??[window]})};
 };
 const mod={exports:{}};
 compileFunction(fs.readFileSync(file,'utf8'),['require','module','process'])(name=>{
   if(name==='node:child_process')return {execFile};
   if(name==='./native-driver.cjs')return {nativeDriver:()=>driver};
   if(name==='./capabilities.cjs')return {executablePath:()=>'/probe'};
   return local(name);
 },mod,{platform:'darwin'});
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
 ctx.run.messages=[{id:'turn',role:'user',text:'给我看Document列表。'}];
 task.dispose();task=makeTask();
 const shown=await task.call('computer_use_open_app',{app:'Reader'},signal);
 assert.equal(shown.observation.displayedDestination,'Document');
 assert.deepEqual(shown.observation.items,[]);
 const inspected=await call('observe',{inspectControls:true});
 assert.ok(inspected.items.length && inspected.items.every(item=>!item.ref));
 assert.deepEqual(task.receipt(inspected).availableActions,['observe']);
 ctx.run.messages=[{id:'turn',role:'user',text:'统计数量，再打开排版选项给我看。'}];
 task.dispose();task=makeTask();driver.visibleDialogTitles=['排版选项'];
 const reused=await task.call('computer_use_open_app',{app:'Reader'},signal);
 assert.equal(task.receipt(reused).displayedDestination,'排版选项');
 assert.deepEqual(reused.observation.items,[]);
 assert.ok((await call('observe',{inspectControls:true})).items.length);
 driver.visibleDialogTitles=[];
 assert.equal(task.receipt(await call('observe')).displayedDestination,undefined);
 for(const [action,label] of [['click','Details'],['click','Formats'],['click','More'],['click','Inbox'],['navigate','First row'],['navigate','First row'],['scroll','Body'],['navigate','Third · list item'],['click','Saved host'],['navigate','Send'],['click','Delete']]){
   const view=await call('observe');
   await call(action,{ref:view.items.find(x=>x.label===label).ref,direction:'down'});
 }
 assert.deepEqual(approvals,['computerUse/app/requestApproval','computerUse/click/requestApproval','computerUse/click/requestApproval']);
 assert.deepEqual(effects,['expand','showMenu','performNavigation','select','select','select','scrollDown','selectListText','selectListText','click','click']);
 rejectNext=true;
 for(const action of ['click','navigate']){
   const observed=await call('observe');
   const label=action==='click'?'OK':'Send · a copy';
   await assert.rejects(call(action,{ref:observed.items.find(x=>x.label===label).ref}),/declined/);
   assert.equal(approvals.at(-1),'computerUse/click/requestApproval');
 }
 const view=await call('observe');
 await assert.rejects(call('navigate',{ref:view.items.find(x=>x.label==='Body').ref}),/declined/);
 assert.equal(effects.length,11);
 task.dispose();
 assert.equal(ctx.run.desktopActivity,undefined);
 // A direct user task authorizes this app for one turn, without a stored grant.
 ctx.config={model:'separate'};ctx.run.projectId='isolated';
 task=makeTask();
 assert.equal((await task.call('computer_use_open_app',{app:'Reader'},signal)).remembered,true);
 task.dispose();
 ctx.run.messages=[{id:'turn',role:'user',text:'打开 Viewer，查看当前窗口'}];
 rejectNext=false;
 const before=approvals.length;
 task=makeTask();
 assert.equal((await task.call('computer_use_open_app',{app:'Viewer'},signal)).remembered,false);
 assert.equal(approvals.length,before);
 task.dispose();
 for(const message of [{role:'user',text:'不要打开 Viewer'},{role:'user',text:'Open ViewerPlus'},{role:'assistant',text:'Open Viewer'}]){
   ctx.run.messages=[{...message,id:'turn'}];task=makeTask();rejectNext=true;
   await assert.rejects(task.call('computer_use_open_app',{app:'Viewer'},signal),/declined/);
   task.dispose();
 }

 await t.test('a creation request can select its document type only in the dialog opened by that action',async()=>{
   const before=approvals.length,original=driver.observe,apply=driver.apply;
   const controls=[{id:'1',label:'文字',role:'AXButton'},{id:'2',label:'Delete',role:'AXButton'},{id:'3',label:'表格',role:'AXButton'}];
   ctx.run.messages=[{id:'turn',role:'user',text:'打开 Reader，新建一个空白 Word 文档'}];
   try{
     driver.observe=async()=>({elements:[{id:'1',action:'click',label:'新建',role:'AXButton'}]});
     driver.apply=async op=>{
       if(op.followDialog)return {dialog:controls};
       assert.equal(op.action,'dialogClick');assert.equal(op.id,'1');return true;
     };
     driver.observeDialog=async()=>controls;
     task=makeTask();
     const start=(await task.call('computer_use_open_app',{app:'Reader'},signal)).observation;
     const chooser=(await call('click',{ref:start.items[0].ref})).observation;
     assert.equal(chooser.surface,'dialog');
     assert.deepEqual(chooser.items.filter(i=>i.ref).map(i=>i.label),['文字']);
     const fresh=await call('observe');
     await assert.rejects(call('click',{ref:chooser.items[0].ref}),/当前观察/);
     const end=await call('click',{ref:fresh.items[0].ref});
     assert.equal(end.dispatched,true);
     await assert.rejects(call('click',{ref:end.observation.items[0].ref}),/避免重复/);
     assert.equal(approvals.length,before);
   }finally{driver.observe=original;driver.apply=apply;delete driver.observeDialog;task.dispose();}
 });

 await t.test('reopening the same signed app refreshes its refs without a second grant',async()=>{
   ctx.run.messages=[{id:'turn',role:'user',text:'Open Reader'}];
   const before=approvals.length;
   task=makeTask();
   const open=app=>task.call('computer_use_open_app',{app},signal);
   const original=await open('Reader');
   const ref=original.observation.items[0].ref;
   const repeated=await open('Reader');
   assert.equal(repeated.reused,true);
   assert.deepEqual(repeated.windows,[{id:window.id,name:window.name}]);
   assert.notEqual(repeated.observation.items[0].ref,ref);
   await assert.rejects(call('click',{ref}),/当前观察/);
   await assert.rejects(open('Other'),/其他应用/);
   assert.equal((await open('Reader')).reused,true);
   assert.equal(approvals.length,before);
   task.dispose();
 });

 await t.test('refreshes stale window and pixel refs, verifies a double click without replay',async()=>{
   ctx.run.messages=[{id:'turn',role:'user',text:'Open Reader'}];task=makeTask();
   await task.call('computer_use_open_app',{app:'Reader'},signal);
   windowSamples=[[],[window]];
   const first=await call('observe');
   const oldRef=first.items.find(item=>item.label==='Saved host').ref;
   windowSamples=[[{...window,id:987}]];
   const refresh=await call('observe',{windowId:window.id});
   assert.equal(refresh.windows[0].id,987);
   await assert.rejects(call('click',{ref:oldRef}),/当前观察/);
   const observeRef=async()=>(await call('observe')).items.find(item=>item.label==='Saved host').ref;
   const apply=driver.apply;
   driver.apply=async()=>{throw Object.assign(Error('stale'),{code:'STALE_PIXELS_BEFORE_DISPATCH'});};
   try{
     const staleRef=await observeRef();
     assert.equal((await call('click',{ref:staleRef})).dispatched,false);
     await assert.rejects(call('click',{ref:staleRef}),/当前观察/);
   }finally{driver.apply=apply;}
   const before=effects.length;
   rejectNext=false;
   const result=await call('doubleClick',{ref:await observeRef()});
   assert.deepEqual(effects.slice(before),['doublePoint']);
   assert.equal(approvals.at(-1),'computerUse/click/requestApproval');
   assert.equal(result.observation.windowId,window.id);
   task.dispose();rejectNext=true;
 });

 await t.test('the same navigation policy reads the resulting view in an unrelated app',async()=>{
   rowLabel='工程图纸';
   ctx.run.messages=[{id:'turn',role:'user',text:'打开 Drawing，查看工程图纸'}];
   task=makeTask();
   const originalApply=driver.apply;
   const approvalsBefore=approvals.length;
   try{
     await task.call('computer_use_open_app',{app:'Drawing'},signal);
     const view=await call('observe');
     driver.apply=async op=>{
       assert.equal(op.action,'selectListText');
       rowLabel='图纸详情';
       return true;
     };
     const result=await call('navigate',{ref:view.items.find(item=>item.label==='工程图纸').ref});
     assert.ok(result.observation.items.some(item=>item.label==='图纸详情'));
     assert.equal(approvals.length,approvalsBefore);
   }finally{
     rowLabel='Saved host';driver.apply=originalApply;task.dispose();
   }
 });

 await t.test('an ambiguous named target removes even otherwise reusable navigation refs',async()=>{
   ctx.run.messages=[{id:'turn',role:'user',text:'用 Reader 打开 Atlas52'}];
   rowLabel='Atls52';
   driver.inspectLabel=async()=>({labels:['Other item'],crop:'Atlas52'});
   const before=effects.length;
   rejectNext=false;task=makeTask();
   try{
     await task.call('computer_use_open_app',{app:'Reader'},signal);
     const result=await call('observe');
     assert.equal(result.evidence,'candidate comparison');
     assert.ok(result.items.length && result.items.every(item=>!item.ref));
     await assert.rejects(call('click',{ref:'1.1'}),/当前观察/);
     assert.equal(effects.length,before);
   }finally{
     delete driver.inspectLabel;rowLabel='Saved host';task.dispose();rejectNext=true;
   }
 });

 await t.test('settings permission follows the application across models across local chats and revocation stops reads',async()=>{
   const {AppGrants}=require('../core/computer-use/app-grants.cjs');
   const store=new AppGrants(directory);
   const app={id:'reader',path:'/Applications/Reader.app',hash:'abc'};
   const key=store.settingsKey(app);
   store.save(key,'Reader','本地聊天');
   ctx.run.messages=[{role:'user',id:'turn',text:'Read the latest item'}];
   const previous=approvals.length;
   for(const project of ['first','second']){
     ctx.config={id:project,model:project,baseUrl:project};ctx.run.projectId=project;task=makeTask();
     assert.equal((await task.call('computer_use_open_app',{app:'Reader'},signal)).remembered,true);
     if(project==='second'){
       store.revoke(key);
       await assert.rejects(call('observe'),/授权已失效/);
     }
     task.dispose();
   }
   assert.equal(approvals.length,previous);
   task=makeTask();
   await assert.rejects(task.call('computer_use_open_app',{app:'Reader'},signal),/declined/);
   task.dispose();delete ctx.run.projectId;
 });

 await t.test('different task descriptions expose the same controls and scroll only once per action',async()=>{
   let baseline;
   driver.readingPane={x:0,y:0,w:400,h:160,axTailVisible:true};
   for(const request of ['read the latest unread item','create a blank Word document','change a display preference']){
     ctx.run.messages=[{id:'turn',role:'user',text:'Open Reader, '+request}];
     task=makeTask();
     const {observation:view}=await task.call('computer_use_open_app',{app:'Reader'},signal);
     const surface=view.items.map(({label,kind})=>({label,kind}));
     if(baseline)assert.deepEqual(surface,baseline);
     baseline=surface;
     const count=effects.length;
     const next=await call('scroll',{ref:view.pane.scrollDownRef,direction:'down'});
     assert.deepEqual(effects.slice(count),['readPageDown']);
     assert.equal(next.pageComparison.sameViewport,true);
     assert.equal(next.pane.tailVisible,true);
     assert.ok(next.pane.scrollDownRef!==view.pane.scrollDownRef);
     task.dispose();
   }
   driver.readingPane=undefined;
 });

 await t.test('two still scrolls suppress another dispatch across refresh and reuse without claiming a verified tail',async()=>{
   ctx.run.messages=[{id:'turn',role:'user',text:'Open Reader, read the contents'}];
   task=makeTask();
   const count=effects.length;
   driver.readingPane={x:0,y:0,w:400,h:160,axTailVisible:false};
   try{
     for(let n=1;n<=3;n++){
       const {observation:view}=await task.call('computer_use_open_app',{app:'Reader'},signal);
       const next=await call('scroll',{ref:view.pane.scrollDownRef,direction:'down'});
       assert.equal(next.scrollProgress.blocked,n>=2);
       if(n<3)assert.equal(next.pane.tailVisible,false);
       else{
         assert.equal(next.code,'SCROLL_NO_PROGRESS');
         assert.equal(next.dispatched,false);
         assert.equal(task.receipt(next).currentDispatch,'notDispatched');
       }
     }
     assert.deepEqual(effects.slice(count),['readPageDown','readPageDown']);
   }finally{task.dispose();driver.readingPane=undefined;}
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

 await t.test('presentation selections expose before and after state from fresh observations',async()=>{
   ctx.run.messages=[{id:'turn',role:'user',text:'Open Reader and change the presentation'}];
   const observe=driver.observe,apply=driver.apply;
   let selected=false;
   try{
     driver.observe=async()=>({elements:[{id:'4',label:'List view',role:'AXRadioButton',action:'select',checkedState:Number(selected)}]});
     driver.apply=async()=>{selected=true;return true;};
     task=makeTask();
     const {observation:view}=await task.call('computer_use_open_app',{app:'Reader'},signal);
     assert.equal(view.items[0].selected,false);
     await assert.rejects(call('navigate',{ref:view.items[0].ref,windowId:999}),/该窗口/);
     const next=await call('navigate',{ref:view.items[0].ref});
     assert.equal(next.observation.items[0].selected,true);
     assert.notEqual(next.observation.items[0].ref,view.items[0].ref);
   }finally{task.dispose();driver.observe=observe;driver.apply=apply;}
 });

 await t.test('insufficient semantics expose only context and a single explicitly permitted preview',async()=>{
   const {AppGrants}=require('../core/computer-use/app-grants.cjs');
   const store=new AppGrants(directory),key=store.settingsKey({id:'reader',path:'/Applications/Reader.app',hash:'abc'});
   const {capture,observe}=driver,config=ctx.config;
   ctx.run.messages=[{id:'turn',role:'user',text:'使用 Reader 打开 Missing82'}];
   driver.capture=async()=>({toPNG:()=>Buffer.from('full'),getSize:()=>({width:400,height:300}),toJPEG:()=>Buffer.from('preview')});
   driver.observe=async()=>({elements:[{id:'1',label:'Library',action:'select',role:'AXRow'}]});
   try{
     for(const [capability,enabled] of [['supported',false],['unsupported',true],['supported',true]]){
       ctx.config={model:'m',modelImageInputs:{m:capability}};
       store.save(key,'Reader','本地聊天',undefined,false,enabled);
       task=makeTask();
       const {observation:view}=await task.call('computer_use_open_app',{app:'Reader'},signal);
       const context=view.observedControls?.find(i=>i.label==='Library');
       assert.equal(context?.observationOnly,true);
       assert.equal(context.ref,undefined);
       assert.equal(view.windowImageIndex!=null,enabled&&capability==='supported');
       assert.equal((await call('observe')).windowImageIndex,undefined);
       task.dispose();
     }
   }finally{driver.capture=capture;driver.observe=observe;ctx.config=config;store.save(key,'Reader','本地聊天');}
 });

 await t.test('new empty editor accepts generated lines once, exact readback returns observation only',async()=>{
   const {observe,apply}=driver,before=window.name,count=approvals.length;
   ctx.run.messages=[{id:'turn',role:'user',text:'打开 Reader，新建一个文字文档，写一段话'}];
   window.focused=true;
   window.name='Home';
   const writes=[];
   try{
     driver.observe=async()=>window.name==='Home'
       ?{elements:[{id:'1',role:'AXButton',label:'新建',action:'click'}]}
       :{elements:[],document:{id:'7'}};
     driver.apply=async op=>{
       if(op.action==='click'){window.name='Untitled 1';return true;}
       assert.equal(op.action,'writeDocument');
       writes.push(op.value);
       return {readings:[['甲','乙']]};
     };
     task=makeTask();
     const {observation:view}=await task.call('computer_use_open_app',{app:'Reader'},signal);
     const {observation:created}=await call('click',{ref:view.items.find(i=>i.label==='新建').ref});
     const args={ref:created.document.ref,body:'甲\n乙'};
     assert.equal((await call('writeDocument',args)).inputVerified,true);
     await assert.rejects(call('writeDocument',args));
     assert.deepEqual(writes,[args.body]);
     assert.equal(approvals.length,count);
   }finally{task.dispose();driver.observe=observe;driver.apply=apply;window.name=before;delete window.focused;}
 });

 await t.test('candidate crops require a visual model and an image-enabled grant',async()=>{
   const {AppGrants}=require('../core/computer-use/app-grants.cjs');
   const store=new AppGrants(directory),key=store.settingsKey({id:'reader',path:'/Applications/Reader.app',hash:'abc'});
   const capture=driver.capture,inspect=driver.inspectLabel,prior=rowLabel;
   const config=ctx.config;
   ctx.run.messages=[{id:'turn',role:'user',text:'使用 Reader 打开 Atlas52'}];
   rowLabel='Atlas52';
   driver.inspectLabel=async()=>({labels:[],crop:'Atlas52',role:'AXStaticText',localMatch:true,hits:{mouseWindow:'target',accessibilityWindow:'target'}});
   driver.capture=async()=>({toPNG:()=>Buffer.from('full'),getSize:()=>({width:400,height:300}),
     crop:bounds=>{assert.deepEqual(bounds,{x:6,y:174,width:72,height:32});return {toPNG:()=>Buffer.from('crop')};}});
   try{
     for(const [capability,enabled] of [['supported',false],['unsupported',true],['supported',true]]){
       ctx.config={model:'m',modelImageInputs:{m:capability}};
       store.save(key,'Reader','本地聊天',undefined,enabled);
       task=makeTask();
       const {observation}=await task.call('computer_use_open_app',{app:'Reader'},signal);
       assert.equal(observation.candidateImages?.[0].data,enabled&&capability==='supported'?Buffer.from('crop').toString('base64'):undefined);
       assert.equal(observation.items[0].ref,undefined);
       task.dispose();
     }
   }finally{driver.capture=capture;driver.inspectLabel=inspect;ctx.config=config;rowLabel=prior;store.save(key,'Reader','本地聊天');}
 });

 await t.test('a name-only match stops without mouse events, and a verified collection item opens once',async()=>{
   ctx.run.projectId=undefined;
   ctx.config={model:'test'};
   ctx.run.messages=[{id:'turn',role:'user',text:'使用 Reader 打开 Atlas52'}];
   task=makeTask();
   const opened=await task.call('computer_use_open_app',{app:'Reader'},signal);
   assert.equal(opened.remembered,true);
   const priorRows=driver.rowRegions;
   driver.rowRegions=[];
   rowLabel='Atls52';
   driver.inspectLabel=async()=>({crop:'Atlas52',labels:[],visualOnly:true,uniqueDetailLabel:true,
     hits:{mouseWindow:'target',accessibilityWindow:'target'}});
   const sent=[];
   driver.apply=async op=>{sent.push(op.action);return true;};
   const count=approvals.length;
   const view=await call('observe');
   assert.equal(view.evidence,'candidate comparison');
   assert.ok(view.items.length && view.items.every(item=>!item.ref));
   assert.deepEqual(sent,[]);
   task.dispose();
   task=makeTask();
   await task.call('computer_use_open_app',{app:'Reader'},signal);
   const inspect=driver.inspectLabel;
   driver.inspectLabel=async()=>({...await inspect(),collectionItem:true});
   const verified=await call('observe');
   const result=await call('navigate',{ref:verified.items[0].ref});
   assert.equal(result.observation.evidence,'unconfirmed action');
   assert.deepEqual(sent,['openCollectionItem']);
   assert.equal(approvals.length,count);
   assert.deepEqual((await call('observe')).items,[]);
   driver.rowRegions=priorRows;
   task.dispose();
 });

 await t.test('model-selected diagnostics consume the target reference and submit only exact readback',async()=>{
   ctx.run.projectId=undefined;
   ctx.config={model:'test'};
   window.name='Reader - Atlas52';
   ctx.run.messages=[{id:'turn',role:'user',text:'使用 Reader 打开 Atlas52，查看正在运行的服务'}];
   for(const verified of [false,true]){
     task=makeTask();
     const opened=await task.call('computer_use_open_app',{app:'Reader'},signal);
     assert.equal(opened.remembered,true);
     const sent=[];
     driver.terminalReady=true;
     driver.readQueryWindow=async(_token,action)=>({viewport:[action]});
     driver.apply=async op=>{
       sent.push(op);
       return op.action==='typeQuery'?(verified?'verified':'unverified'):true;
     };
     const ref=(await call('observe')).queryRef;
     assert.ok(ref);
     const command=verified?'uname -s':'uptime';
     await assert.rejects(call('runQuery',{ref,command:'uptime; echo injected'}),/只读/);
     if(verified)assert.equal((await call('runQuery',{ref,command})).submittedOnce,true);
     else await assert.rejects(call('runQuery',{ref,command}),/不回车/);
     await assert.rejects(call('runQuery',{ref}),/缺少/);
     const after=await call('observe');
     assert.equal(after.queryRef,undefined);
     assert.equal(after.visibleText,undefined);
     assert.equal(after.inputVerified,verified);
     if(verified){
       assert.deepEqual(after.viewport,['observe']);
       assert.deepEqual((await call('scroll',{direction:'up'})).viewport,['up']);
       for(let i=0;i<2;i++)await call('scroll',{direction:'up'});
       const blocked=await call('scroll',{direction:'up'});
       assert.equal(blocked.code,'SCROLL_NO_PROGRESS');
       assert.equal(blocked.submittedOnce,true);
       assert.equal(blocked.dispatched,false);
       assert.deepEqual((await call('scroll',{direction:'down'})).viewport,['down']);
       await assert.rejects(call('observe',{windowId:999}),/原窗口/);
     }
     assert.deepEqual(sent.map(op=>op.action),verified?['typeQuery','enter']:['typeQuery']);
     assert.equal(sent[0].value,command);
     task.dispose();
   }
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

test('unique visible AX rows can be selected when OCR omits their label',async()=>{
 const {matchTarget}=require('../core/computer-use/named-target.cjs');
 const row={role:'AXRow',action:'select',label:'A collection',id:'8',visibleRow:true};
 const resolve=elements=>matchTarget(row.label,elements,[],[],()=>assert.fail('no OCR candidate'),[]);
 assert.deepEqual(await resolve([row]),{action:'select',id:'8'});
 assert.equal(await resolve([row,{...row,id:'9'}]),undefined);
 assert.equal(await resolve([{...row,visibleRow:false}]),undefined);
 assert.equal(await resolve([{...row,action:'click'}]),undefined);
});

test('creation permission requires affirmative intent, a semantic control and a matching local type',()=>{
 const {creationType,creationControl}=require('../core/computer-use/create-intent.cjs');
 assert.equal(creationType('Open Editor, create a blank spreadsheet'),'sheet');
 for(const text of ['Open Reader','不要新建空白文档','新建空白文档，取消','create a new transfer','怎么新建一个文档？'])assert.equal(creationType(text),undefined);
 for(const label of ['删除','发送','新建并发送','Blank online document','New transfer','新建表格'])assert.equal(creationControl('text','AXButton',label),false);
 assert.equal(creationControl('text','visible text','New'),false);
 assert.equal(creationControl('sheet','AXButton','New…'),true);
 assert.equal(creationControl('text','AXButton','文字'),false);
 assert.equal(creationControl('text','AXButton','文字',true),true);
});

test('painted blank option requires a matching create surface and corroborated window-local text',()=>{
 const {blankChoice,verifiedBlank}=require('../core/computer-use/create-intent.cjs');
 assert.ok(blankChoice('text','新建文档','新建空白'));
 assert.ok(blankChoice('sheet','New Workbook','Blank Workbook'));
 for(const [title,label] of [['Invoices','Blank'],['New Presentation','Blank'],['New Document','Blank Workbook'],['新建文档','新建空白并发送']]){
   assert.equal(blankChoice('text',title,label),false);
 }
 const matches={visualOnly:true,localMatch:true,uniqueDetailLabel:true,crop:'新建空白',hits:{mouseWindow:'target',accessibilityWindow:'target'},labels:[]};
 assert.ok(verifiedBlank('新建空白','新建文档',matches));
 for(const conflict of [{uniqueDetailLabel:false},{crop:'新建付费模板'},{hits:{mouseWindow:'other'}},{labels:['删除']}]){
   assert.equal(verifiedBlank('新建空白','新建文档',{...matches,...conflict}),false);
 }
});
