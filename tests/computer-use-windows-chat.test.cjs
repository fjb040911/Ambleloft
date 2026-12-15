const test=require('node:test');
const assert=require('node:assert/strict');
const {supportsChatDesktop}=require('../core/computer-use/capabilities.cjs');
const {creationControl,creationType}=require('../core/computer-use/create-intent.cjs');

test('Windows x64 exposes the chat desktop capability',()=>{
  assert.equal(supportsChatDesktop('win32','x64'),true);
  assert.equal(supportsChatDesktop('win32','ia32'),false);
  assert.equal(supportsChatDesktop('linux','x64'),false);
});
test('UIA creation requires the requested document type and an actionable control',()=>{
  const type=creationType('新建一个空白文字文档，再打开选项给我看');
  assert.equal(creationControl(type,'UIA MenuItem','空白文字文档'),true);
  assert.equal(creationControl(type,'UIA Button','空白工作簿'),false);
  assert.equal(creationControl(type,'UIA Text','空白文字文档'),false);
  assert.equal(creationControl(type,'UIA MenuItem','删除'),false);
});

for(const mode of ['mcp-selected','mcp-scroll','mcp-focus','mcp-focus-denied','mcp-confirm','mcp-chooser','mcp-visual-check','mcp-loop','mcp-vision','mcp-no-grant','mcp-no-model','visible-dialog','direct','semantic','ocr','ocr-visual','ocr-no-grant','visual-recovery','named-row','named-duplicate','named-invoke','named-image','named-image-denied'])test(
  'Windows chat verifies '+mode,async t=>{
  const useMcp=mode.startsWith("mcp-");
  const named=mode.startsWith('named-');
  const recovery=mode==='visual-recovery';
  const useTemplate=!recovery && mode!=='direct', useOcr=mode.startsWith('ocr');
  const fs=require('node:fs'),path=require('node:path');
  const directory=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'win-uia-chat-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const exe=path.join(directory,'Editor.exe');
  fs.writeFileSync(exe,'isolated executable identity fixture');
  const hash=require('node:crypto').createHash('sha256').update(fs.readFileSync(exe)).digest('hex');
  const resolved={id:'EDITOR',path:exe,names:['Editor']};
  const {AppGrants}=require('../core/computer-use/app-grants.cjs');
  const grants=new AppGrants(directory);
  grants.save(grants.settingsKey({...resolved,hash}),'Editor','本地聊天',exe,!['mcp-no-grant','ocr-no-grant','named-image-denied'].includes(mode));
  let title='Home',actionCount=0,chooser=false,observedWindow;
  let activations=0,focusedInitially=!mode.startsWith('mcp-focus');
  let dialogVisible=mode==='visible-dialog';
  const execFile=()=>{throw Error('Unexpected raster OCR');};
  execFile[require('node:util').promisify.custom]=async(_cmd,args)=>{
    if(args[0]==='describe-app')return {stdout:JSON.stringify(resolved)};
    if(args[0]==='resolve-app' && args[1]==='Unrelated')throw Object.assign(Error('not found'),{code:3});
    assert.equal(args[0],'app-windows');
    const windows=[{id:123,pid:42,name:title,focused:focusedInitially && !chooser}];
    if(chooser)windows.push({id:234,pid:42,name:'Create',focused:true});
    if(actionCount===2)windows.push({id:345,pid:42,name:'Other chooser',focused:false});
    return {stdout:JSON.stringify({windows})};
  };
  const driver={
    dispose(){},open:async()=>{},observe:async()=>({visibleDialogTitles:dialogVisible?['显示选项']:[],documents:title==='Document1'&&observedWindow===123?[{role:'UIA Document',empty:true}]:[],
      elements:(mode==='visible-dialog'?['显示选项']:observedWindow!==123?['文字','表格']:title==='Home'?['新建']:title==='新建文档'?(useOcr?['删除']:['新建空白','删除']):recovery && title==='Document1'?['工具栏']:['选项']).map((label,index)=>({id:String(index+1),role:label==='新建空白'?'UIA Custom':'UIA Button',label,action:'click'}))}),
    async observeWindowsPixels(_token,{matches,shareImages,visualLabel,discoverLabel}){
      if(recovery && title==='Document1'){
        if(matches)return {label:'选项',controlLabel:'选项',role:'ControlType.MenuItem',crop:Buffer.from('verified')};
        const show=shareImages && (visualLabel==='选项' || discoverLabel?.('选项'));
        return {visibleText:['选项'],truncated:false,candidates:show?[{label:'选项',x:10,y:12,crop:Buffer.from('hint')}]:[]};
      }
      if(!matches && !visualLabel)return {visibleText:[],truncated:false};
      if(matches?.('Heading'))return null;
      if(!matches){
        assert.equal(visualLabel,'Heading');
        return {visibleText:['Heading'],truncated:false,candidates:shareImages?[{label:'Heading',x:10,y:12,crop:Buffer.from('fake-crop')}]:[]};
      }
      assert.equal(useOcr,true);
      assert.equal(matches('新建空白'),true);
      assert.equal(matches('空白工作簿'),false);
      return {label:'新建空白',crop:Buffer.from('fixture')};
    },
    apply:async({action})=>{
      if(actionCount===2&&(useOcr||recovery))assert.equal(action,'windowsVisualInvoke');
      if(++actionCount===1)chooser=true;
      else if(actionCount===2){chooser=false;title=useTemplate?'新建文档':'Document1';}
      else if(title==='新建文档')title='Document1';
      else title='Options';
      return true;
    }
  };
  let approvals=0;
  if(useMcp){
    driver.open=async(signal,check)=>{
      check();
      activations++;
      if(mode==='mcp-focus-denied')throw Object.assign(Error('focus denied'),{code:'WINDOW_NOT_FOCUSED'});
      focusedInitially=true;
    };
    driver.observe=async(token,reading,signal,policy)=>{
      assert.equal(policy.share,['mcp-vision','mcp-visual-check'].includes(mode));
      if(mode==='mcp-selected'||mode==='mcp-scroll')return {mcp:{surface:123,title,items:[
        {role:'UIA TreeItem',label:'Home',selected:true,source:'semantic',x:20,y:80},
        {role:'UIA Button',label:'Delete',source:'semantic',x:20,y:200}
      ],images:[]}};
      if(chooser)return {mcp:{surface:234,title:'Create',items:['文字','表格','演示'].map(label=>({
        label,role:'UIA Button',source:'semantic'
      })),images:[]}};
      return {mcp:{surface:123,title,items:[
        {role:'UIA Button',label:'新建',source:'semantic',create:true},
        {role:'UIA Button',label:'删除'},
        {role:'UIA Button',label:'选项',requested:true,...(mode==='mcp-visual-check'?{verifyLabel:true,imageIndex:0,ocr:'远项'}:{})},
        {role:'UIA CheckBox',label:'编辑',navigation:true}
      ],images:policy.share?[{type:'image',mimeType:'image/png',data:'dGVzdA=='}]:[]}};
    };
    driver.apply=async(op,signal,check)=>{
      assert.equal(op.hostControl,mode==='mcp-chooser'?true:undefined);
      if(mode==='mcp-scroll'){check();assert.equal(op.gesture,'scroll');actionCount++;return true;}
      check();actionCount++;if(mode==='mcp-chooser'){chooser=true;return true;}if(op.id===3)return true;title=op.id===0?'Untitled':'选项';return true;
    };
  }
  if(named){
    driver.observe=async()=>({elements:(title==='Destination'||mode.startsWith('named-image'))?[]:[
      {id:'1',row:'6',action:'select',role:'UIA SelectionItem',label:'Destination'},
      {id:'2',row:mode==='named-duplicate'?'8':'6',action:mode==='named-invoke'?'click':'openItem',role:'UIA ListItem',label:'Destination'},
    ]});
    driver.observeWindowsPixels=async(_token,{visualLabel,shareImages,matches})=>{
      if(matches){
        assert.ok(matches('Destination'));
        return {controlLabel:'Destination',role:'ControlType.Button'};
      }
      assert.equal(visualLabel,'Destination');
      return {visibleText:['Destination'],truncated:false,
        candidates:shareImages?[{x:10,y:20,crop:Buffer.from('fixture')}]:[]};
    };
    driver.apply=async op=>{
      assert.equal(op.namedRow,true);
      if(op.action==='openItem')title='Destination';
      actionCount++;
      return true;
    };
  }
  const file=require.resolve('../core/computer-use/app-task.cjs'),load=require('node:module').createRequire(file);
  const mod={exports:{}};
  require('node:vm').compileFunction(fs.readFileSync(file,'utf8'),['module','require','process'])(mod,id=>{
    if(id==='./windows-mcp-driver.cjs'&&useMcp)return {createWindowsMcpDriver:()=>driver};
    if(id==='./native-driver.cjs')return {nativeDriver:target=>{assert.equal(target.exe,exe);assert.equal(target.pid,42);observedWindow=Number(target.id.split(':')[1]);return driver;}};
    if(id==='./capabilities.cjs')return {executablePath:()=>'/probe'};
    if(id==='node:child_process')return {execFile};
    return load(id);
  },{platform:'win32',arch:'x64',env:useMcp?{AMBLELOFT_WINDOWS_MCP_PYTHON:'configured'}:{}});
  const task=mod.exports.createAppTask({directory},{turnKey:'t',run:{messages:[{id:'t',role:'user',text:mode==='mcp-selected'?'Open Editor, show the Home page':mode==='mcp-scroll'?'Open Editor, read the contents':mode==='visible-dialog'?'打开显示选项给我看':named?'使用 Editor 打开 Destination':'新建一个空白文字文档，再打开选项给我看'}]},
    config:{model:'test',modelImageInputs:{test:['mcp-visual-check','mcp-vision','mcp-no-grant','ocr-visual','ocr-no-grant','visual-recovery','named-image','named-image-denied'].includes(mode)?'supported':'unknown'}}},{},request=>{
      if(mode!=='mcp-confirm')assert.fail('Unexpected approval');
      assert.equal(request.method,'computerUse/click/requestApproval');
      approvals++;
    },()=>true,()=>{},()=>['mcp-chooser','mcp-confirm'].includes(mode));
  t.after(()=>task.dispose());
  const signal=new AbortController().signal;
  if(useMcp){
    await task.call('computer_use_open_app',{},signal);
    const {observation,code}=await task.call('computer_use_open_app',{app:'Editor'},signal);
    if(mode==='mcp-selected'){
      assert.equal(observation.selectedPane,'Home');
      assert.deepEqual(observation.items,[]);
      const inspected=await task.call('computer_use_app_window',{action:'observe',inspectControls:true},signal);
      assert.equal(inspected.items[0].selected,true);
      assert.ok(inspected.items.every(i=>!i.ref));
      assert.deepEqual(task.receipt(inspected).availableActions,['observe']);
      assert.equal(actionCount,0);
      return;
    }
    if(mode==='mcp-scroll'){
      let view=observation;
      for(let n=1;n<=3;n++){
        const result=await task.call('computer_use_app_window',{action:'scroll',ref:view.items[0].ref,direction:'down'},signal);
        if(n===3){
          assert.equal(result.code,'SCROLL_NO_PROGRESS');
          assert.equal(result.dispatched,false);
        }else{
          view=result.observation;
          assert.equal(view.scrollProgress.unchanged,n);
        }
      }
      assert.equal(actionCount,2);
      return;
    }
    if(mode==='mcp-focus-denied'){
      assert.equal(code,'WINDOW_NOT_FOCUSED');
      assert.equal(activations,1);
      assert.equal(actionCount,0);
      assert.equal(observation,undefined);
      return;
    }
    if(mode==='mcp-focus'){
      assert.equal(activations,1);
      const ref=observation.items[3].ref;
      const result=await task.call('computer_use_app_window',{action:'navigate',ref},signal);
      assert.equal(result.dispatched,true);
      assert.equal(result.observation.items[3].alreadyDispatched,true);
      await assert.rejects(task.call('computer_use_app_window',{action:'navigate',ref},signal),/过期/);
      assert.equal(actionCount,1);
      assert.equal(activations,1);
      return;
    }
    assert.equal(!!observation.candidateImages,['mcp-vision','mcp-visual-check'].includes(mode));
    const click=ref=>task.call('computer_use_app_window',{action:'click',ref},signal);
    if(mode==='mcp-confirm'){
      await click(observation.items[1].ref);
      assert.equal(approvals,1);
      assert.equal(actionCount,1);
      return;
    }
    if(mode==='mcp-loop'){
      const {observation:next}=await task.call('computer_use_app_window',{action:'navigate',ref:observation.items[3].ref},signal);
      assert.equal(next.items[3].alreadyDispatched,true);
      assert.equal(next.items[3].ref,undefined);
      assert.equal(next.directMatches[0].label,'新建');
      assert.equal(next.creationDispatch,'not sent');
      return;
    }
    assert.equal(observation.items[0].interaction,'navigate');
    const created=await click(observation.items[0].ref);
    assert.equal(created.observation.pickerDispatch,'sent');
    assert.equal(created.observation.creationDispatch,'not sent');
    if(mode==='mcp-chooser'){
      const [requested,other]=created.observation.items;
      assert.equal(requested.interaction,'create');
      assert.equal(other.interaction,'confirm');
      const result=await click(requested.ref);
      assert.equal(actionCount,2);
      assert.ok(result.observation.items.every(i=>i.interaction!=='create'));
      return;
    }
    assert.equal(created.observation.items[0].ref,undefined);
    await assert.rejects(click(observation.items[0].ref),/过期/);
    await assert.rejects(task.call('computer_use_app_window',{action:'navigate',ref:created.observation.items[1].ref},signal),/未获/);
    if(mode==='mcp-visual-check'){
      const ref=created.observation.items[2].ref;
      await assert.rejects(click(ref),/visualLabel/);
      await assert.rejects(task.call('computer_use_app_window',{action:'click',ref,visualLabel:'远项'},signal),/visualLabel/);
      assert.equal(actionCount,1);
      await task.call('computer_use_app_window',{action:'click',ref,visualLabel:'选项'},signal);
      assert.equal(actionCount,2);
      return;
    }
    const shown=await click(created.observation.items[2].ref);
    assert.equal(shown.observation.displayedDestination,'选项');
    assert.equal(actionCount,2);
    return;
  }
  if(mode==='visible-dialog'){
    await task.call('computer_use_open_app',{},signal);
    const result=await task.call('computer_use_open_app',{app:'Editor'},signal);
    assert.equal(task.receipt(result).displayedDestination,'显示选项');
    assert.equal(task.receipt(result).evidence.stage,'destinationObserved');
    assert.equal(task.receipt(result).currentDispatch,'notDispatched');
    assert.deepEqual(result.observation.allowedActions,['observe']);
    assert.deepEqual(result.observation.items,[]);
    const controls=await task.call('computer_use_app_window',{action:'observe',inspectControls:true},signal);
    assert.equal(task.receipt(controls).displayedDestination,undefined);
    assert.deepEqual(task.receipt(controls).visibleDialogs,['显示选项']);
    dialogVisible=false;
    const closed=await task.call('computer_use_app_window',{action:'observe'},signal);
    assert.ok(closed.items.some(item=>item.label==='显示选项'));
    assert.equal(task.receipt(closed).displayedDestination,undefined);
    assert.equal(task.receipt(closed).visibleDialogs,undefined);
    assert.equal(actionCount,0);
    return;
  }
  if(named){
    const {observation}=await task.call('computer_use_open_app',{app:'Editor',targetName:'Destination'},signal);
    if(mode.startsWith('named-image')){
      assert.equal(Boolean(observation.candidateImages),mode==='named-image');
      assert.deepEqual(observation.items,[]);
      const observed=await task.call('computer_use_app_window',{action:'observe',visualLabel:'Destination'},signal);
      assert.equal(observed.items[0].interaction,'confirm');
      await assert.rejects(task.call('computer_use_app_window',{action:'click',ref:observed.items[0].ref},signal),/Unexpected approval/);
      assert.equal(actionCount,0);
      return;
    }
    if(mode==='named-duplicate'){
      assert.deepEqual(observation.items,[]);
      assert.deepEqual(observation.visibleText,['Destination']);
      assert.equal(actionCount,0);
      return;
    }
    const [select,invoke]=observation.items;
    assert.equal(select.interaction,'select');
    const act=ref=>task.call('computer_use_app_window',{action:'click',ref},signal);
    if(mode==='named-invoke'){
      assert.equal(invoke.interaction,'confirm');
      await assert.rejects(act(invoke.ref),/Unexpected approval/);
      assert.equal(actionCount,0);
      return;
    }
    assert.equal(invoke.interaction,'openItem');
    const selected=await act(select.ref);
    assert.equal(selected.observation.title,'Home');
    assert.deepEqual(task.receipt(selected).lastAction,{action:'click',status:'dispatched'});
    await assert.rejects(act(invoke.ref),/引用已过期/);
    assert.equal(task.receipt(null).lastAction.status,'notDispatched');
    const opened=await act(selected.observation.items.find(item=>item.interaction==='openItem').ref);
    assert.equal(opened.observation.title,'Destination');
    assert.equal(actionCount,2);
    return;
  }
  const first=await task.call('computer_use_open_app',{app:'Unrelated'},signal);
  assert.deepEqual(first.allowedApps,['Editor']);
  assert.equal(first.opened,undefined);
  assert.deepEqual((await task.call('computer_use_open_app',{app:'Unrelated'},signal)).allowedApps,['Editor']);
  assert.deepEqual((await task.call('computer_use_open_app',{},signal)).allowedApps,['Editor']);
  const opened=await task.call('computer_use_open_app',{app:'Editor',targetName:'选项'},signal);
  assert.equal(opened.remembered,true);
  const click=ref=>task.call('computer_use_app_window',{action:'click',ref},signal);
  const choices=await click(opened.observation.items[0].ref);
  assert.equal(choices.observation.windowId,234);
  assert.deepEqual(choices.observation.windows.map(window=>window.id),[123,234]);
  assert.deepEqual(choices.observation.items.map(item=>[item.label,item.interaction]),[['文字','create'],['表格','confirm']]);
  const created=await click(choices.observation.items[0].ref);
  if(useTemplate){
    assert.deepEqual(created.observation.items.map(i=>i.interaction).sort(),['confirm','create']);
    assert.equal(!!created.observation.candidateImages,mode==='ocr-visual');
  }else assert.equal(created.observation.documents[0].empty,true);
  const observe=windowId=>task.call('computer_use_app_window',{action:'observe',windowId},signal);
  const other=await observe(345);
  assert.equal(other.items[0].interaction,'confirm');
  await assert.rejects(click(other.items[0].ref),/避免重复创建/);
  assert.equal(actionCount,2);
  let document=await observe(123);
  if(useTemplate)document=(await click(document.items.find(i=>i.interaction==='create').ref)).observation;
  assert.equal(document.documents[0].empty,true);
  let ref=document.items[0].ref;
  if(recovery){
    const fallback=await observe(123);
    assert.equal(fallback.candidateImages.length,1);
    assert.equal(fallback.items.find(i=>i.label==='选项').ref,undefined);
    const inspected=await task.call('computer_use_app_window',{action:'observe',visualLabel:'选项'},signal);
    ref=inspected.items.find(i=>i.kind==='UIA MenuItem').ref;
    assert.ok(ref);
    assert.equal(actionCount,2);
  }
  const options=await click(ref);
  assert.equal(options.observation.title,'Options');
  const read=await task.call('computer_use_app_window',{action:'observe',readVisibleText:true,visualLabel:'Heading'},signal);
  assert.deepEqual(read.pixelObservation,{visibleText:['Heading'],truncated:false});
  assert.equal(!!read.candidateImages,mode==='ocr-visual'||recovery);
  assert.equal(read.items.find(i=>i.kind==='OCR')?.ref,undefined);
  assert.equal(actionCount,useTemplate?4:3);
});

test('only the opted-in backend drops an echoed application hint, never an explicit item',()=>{
  const {requestedTarget}=require('../core/computer-use/named-target.cjs');
  const apps=['Viewer','查看器'];
  assert.equal(requestedTarget('给我看查看器的详细界面',apps,'查看器',true),undefined);
  assert.equal(requestedTarget('给我看查看器的详细界面',apps,'查看器'),'查看器');
  assert.equal(requestedTarget('使用 Viewer 打开「Entry」',apps,'Viewer',true),'Entry');
  assert.equal(requestedTarget('给我看查看器的详细界面',apps,'详细界面',true),'详细界面');
  assert.throws(()=>requestedTarget('给我看查看器的详细界面',apps,'Viewer',true));
});
