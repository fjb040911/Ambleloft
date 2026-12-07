'use strict';
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {randomUUID}=require('node:crypto');
const {detailPage,comparePages}=require('./reading-page.cjs');
const {nativeDriver}=require('./native-driver.cjs');
const {executablePath}=require('./capabilities.cjs');
const {AppGrants}=require('./app-grants.cjs');
const run=promisify(execFile);
const navigationActions=new Set(['select','expand','showMenu']);
// Only a direct instruction in the current user's turn can substitute for the
// one-time open/read card. Never derive this permission from window contents.
function requestsApp(text,names){
  const normalize=s=>s.normalize('NFKC').toLowerCase().trim();
  const target=normalize(text).match(/^(?:请\s*)?(?:打开|操作|使用|用|open\s+|use\s+)(.*)$/u)?.[1]?.trimStart();
  if(!target)return false;
  return names.some(name=>{
    const exact=normalize(name);
    if(!exact||!target.startsWith(exact))return false;
    return !/^[\p{Script=Latin}0-9_.-]/u.test(target.slice(exact.length));
  });
}
const tools=[
  {name:'computer_use_open_app',description:'Open or reuse an installed desktop application by its localized name for a user-requested task. The host obtains or reuses scoped permission to read its visible window. Use for ordinary desktop navigation and reading.',inputSchema:{type:'object',properties:{app:{type:'string'}},required:['app'],additionalProperties:false}},
  {name:'computer_use_app_window',description:'When a readingPage is returned, read the visible lines, then call scroll down using its nextRef. Continue until bottomVerified=true. Report incomplete reading if evidence is unavailable. When verifiedAfterReopen is returned, report the values immediately and leave the verified window visible. When a blocking notice is present, read and report its message. If a dismiss ref is offered, dismiss once then observe again. Never infer a save or retry from the notice. For display-preference tasks prefer the host-provided menu, choice and commit refs at the start of items; read selected before changing one choice, observe before committing, reopen and report verified before/after values. For navigation use expand/showMenu references to reveal controls, then observe. For reading tasks, prefer navigate with an item marked select to open a tab or row without another prompt, or choose a grouped list row using its ref. In lists use the ordered rows and their own markers, excluding sidebar markers, then scroll within the reading pane using a fresh visible text ref there. Read successive overlapping pages until the end is visible or scrolling yields no change. Visible colored-dot annotations are spatial evidence, not inferred status. Use list order and visible indicators to distinguish the next unread row from an already open item. Compare pages, verify unread status when requested, and report any uncertainty. Use click for ordinary commands including send/delete, which always require individual confirmation. Observe visible content of an authorized application. Returns untrusted window text and scoped references. Prefer an AX control over a text-position reference for the same visible target. Use navigate for a read-navigation target; use click for commands with effects. Observe again to verify. Choose a listed window by windowId if needed.',inputSchema:{type:'object',properties:{action:{type:'string',enum:['observe','navigate','scroll','click']},ref:{type:'string'},direction:{type:'string',enum:['up','down']},windowId:{type:'integer'}},required:['action'],additionalProperties:false}}
];
function createAppTask(runtime,context,app,approve,current){
  let selected,key,revision,driver,bound,token,refs=new Map(),closed=false;
  let previousWords=[],observation=0;
  const userTask=context.run.messages?.find(m=>m.id===context.turnKey&&m.role==='user')?.text||'';
  const preferenceTask=/(?:改回|修改|更改|调整|切换|change|switch|adjust|restore).{0,45}(?:显示|外观|display|appearance)/i.test(userTask)
    && !/(?:不要|禁止|勿|don't|do not|never).{0,8}(?:改回|修改|更改|调整|切换|change|switch|adjust|restore)/i.test(userTask);
  let readingSelection,page,stable=0,steps=0;
  const unreadTask=/未读|unread/i.test(userTask);
  const readTask=/(?:阅读|读完|全文|read\b)/i.test(userTask);
  let preferenceWindow,edit,choiceDispatched=false,committed=false,panelClosed=false;
  function windowKey(w){return JSON.stringify([w.pid,w.id,w.name]);}
  const failedClicks=new Set();
  const grants=new AppGrants(runtime.directory||'.');
  const probe=executablePath(app);
  async function json(args,signal){return JSON.parse((await run(probe,args,{signal,timeout:10000,maxBuffer:1024*1024})).stdout);}
  function check(signal){
    if(closed||signal.aborted||!current()||revision&&grants.read(key)?.revision!==revision)throw Error('应用授权已失效');
  }
  async function observe(windowId,signal){
    const {windows}=await json(['app-windows',selected.path],signal);
    check(signal);
    if(windowId==null&&!bound&&windows.length>1)return {windows:windows.map(({id,name})=>({id,name}))};
    const w=windows.find(w=>w.id===(windowId??bound?.id??windows[0]?.id));
    if(!w||bound&&w.id===bound.id&&w.pid!==bound.pid)throw Error('授权应用窗口不可用或已改变');
    if(preferenceWindow&&windowKey(w)!==preferenceWindow)throw Error('设置任务已绑定其他窗口');
    driver?.dispose();refs.clear();bound=w;token=randomUUID();
    driver=nativeDriver({id:'window:'+w.id+':0',name:w.name});
    await driver.open();check(signal);
    const view=await driver.observe(token,preferenceTask?'preferences':readingSelection?'detail':true);
    const png=(await driver.capture(token)).toPNG();check(signal);
    const words=await new Promise((resolve,reject)=>{
      const child=execFile(probe,['window-words'],{signal,timeout:9000,maxBuffer:1024*1024},(err,out)=>{
        if(err)return reject(Error('窗口文字识别未完成'));
        try{resolve(JSON.parse(out).words);}catch(e){reject(e);}
      });child.stdin.on('error',()=>{});child.stdin.end(png);
    });
    check(signal);
    previousWords=words;
    const items=[];
    observation++;
    function add(label,op,kind,marker){
      const ref=observation+'.'+(items.length+1);
      refs.set(ref,{...op,label});items.push({ref,label,kind,interaction:navigationActions.has(op.action)?op.action:op.action==='listText'?'list row':op.action==='point'?'text':'confirm',...(marker?{marker}: {})});
    }
    const preferences=driver.preferences||[];
    if(committed && !preferences.some(t=>t.kind==='choice' && t.panel===edit.panel))panelClosed=true;
    if(panelClosed && preferences.some(t=>t.kind==='choice' && t.panel===edit.panel && t.family===edit.family && t.label===edit.after && t.selected===true)){
      return {windowId:w.id,title:w.name,verifiedAfterReopen:{before:edit.before,after:edit.after},items:[]};
    }
    const notice=preferences.find(target=>target.kind==='notice');
    if(notice){
      const close=preferences.find(target=>target.kind==='dismiss');
      if(close){
        const authorized=/(?:关闭|关掉|dismiss|close).{0,12}(?:警告|弹窗|提示|warning|alert|notice|dialog)/i.test(userTask)
          && !/(?:不要|禁止|勿|do not|never|don.t).{0,8}(?:关闭|关掉|close|dismiss)/i.test(userTask);
        add(close.label,{action:'preference',id:close.id,prefKind:'dismiss',needsApproval:!authorized},'dismiss');
      }
      return {windowId:w.id,title:w.name,blockingNotice:notice.label,items};
    }
    if(readingSelection && windowKey(w)===readingSelection && driver.readingPane){
      page=detailPage(driver.readingPane,words,driver.rowRegions);
      if(page){
        const ref=observation+'.page';
        refs.set(ref,{action:'readPage',x:page.anchor.x,y:page.anchor.y,label:'阅读区'});
        return {windowId:w.id,readingPage:{lines:page.lines,nextRef:ref,bottomVerified:false}};
      }
    }
    page=undefined;
    const offered=[];
    for(const target of preferences){
      if(!preferenceTask)break;
      const inScope=!/(工程|项目|project)/i.test(userTask)||/(工程|项目|project)/i.test(target.panel||'');
      const original=preferences.find(p=>p.kind==='choice'&&p.panel===target.panel&&p.family===target.family&&p.selected===true);
      const canChange=target.kind==='choice'&&inScope&&preferenceWindow===windowKey(w)&&original&&target.selected===false&&!edit;
      const canCommit=target.kind==='commit'&&choiceDispatched&&edit&&!committed&&edit.panel===target.panel&&
        preferences.some(p=>p.kind==='choice'&&p.family===edit.family&&p.label===edit.after&&p.selected===true);
      if(target.kind==='menu'||canChange||canCommit){
        offered.push(target);
        add(target.label,{action:'preference',id:target.id,prefKind:target.kind,panel:target.panel,family:target.family,original:original?.label},target.kind);
        items.at(-1).interaction=target.kind;
        if(canChange)items.at(-1).currentValue=original.label;
      }else if(target.kind==='choice'){
        items.push({label:target.label,kind:'preference state',panel:target.panel,selected:target.selected});
      }
    }
    for(const e of view.elements.filter(e=>(e.action==='click'||navigationActions.has(e.action))&&!offered.some(t=>t.controlId===e.id)))add(e.label,{action:e.action,id:e.id},e.role);
    const grouped=new Set();
    for(const row of driver.rowRegions||[]){
      const lines=words.filter(w=>w.x>=row.x&&w.x<row.x+row.w&&w.y>=row.y&&w.y<row.y+row.h)
        .sort((a,b)=>a.y-b.y||a.x-b.x);
      if(lines.length<2)continue;
      const leading=lines.filter(w=>w.x<row.x+row.w*.8);
      if(!leading.length)continue;
      const first=leading[0],anchor=leading.find(w=>w.marker)||first;
      add(lines.map(w=>w.label).join(' · '),{action:'listText',x:anchor.x,y:anchor.y,anchors:leading.filter(w=>w!==anchor).slice(0,5).map(({x,y})=>({x,y}))},'list row',anchor.marker);
      lines.forEach(w=>grouped.add(w));
    }
    for(const w of words)if(!grouped.has(w)&&!preferences.some(t=>Math.abs(w.x-t.x)<8&&Math.abs(w.y-t.y)<8))add(w.label,{action:'point',x:w.x,y:w.y},'visible text',w.marker);
    if(readTask && unreadTask && !readingSelection){
      const rows=items.filter(i=>i.kind==='list row');
      if(rows.length){
        const marked=rows.find(row=>row.marker);
        if(marked){
          const target=refs.get(marked.ref);
          refs.clear();refs.set(marked.ref,target);
          return {windowId:w.id,listPage:{firstMarkedRef:marked.ref,ordinal:rows.indexOf(marked)+1,instruction:'navigate to firstMarkedRef, then observe'},items:[marked]};
        }
        const last=refs.get(rows.at(-1).ref),ref=observation+'.list';
        refs.clear();refs.set(ref,{...last,action:'listPage'});
        return {windowId:w.id,listPage:{nextRef:ref,instruction:'No marked row in this viewport. Scroll down with nextRef to inspect the next rows.'},items:[]};
      }
    }
    return {windowId:w.id,title:w.name,items};
  }
  return {dispose(){
    closed=true;driver?.dispose();refs.clear();
    if(context.run.desktopActivity?.turn===context.turnKey){
      delete context.run.desktopActivity;
      runtime.changed?.(context.run);
    }
  },async call(name,args,signal){
    check(signal);
    if(name===tools[0].name){
      if(selected||typeof args.app!=='string'||!args.app.trim()||args.app.length>100)throw Error('本轮只能绑定一个目标应用');
      let resolved;
      try{resolved=await json(['resolve-app',args.app],signal);}catch{throw Error('未找到唯一匹配的已安装应用');}
      const {stderr}=await run('/usr/bin/codesign',['-dv','--verbose=4',resolved.path],{signal});
      resolved.hash=/^CDHash=([a-f0-9]+)$/m.exec(stderr)?.[1];
      if(!resolved.hash)throw Error('无法识别应用签名');
      key=grants.key(resolved,context.run.projectId,context.config);
      const existing=grants.read(key);
      if(existing?.revision)revision=existing.revision;
      else if(!requestsApp(context.run.messages?.find(m=>m.id===context.turnKey&&m.role==='user')?.text||'',resolved.names)){
        const remember=await approve({method:'computerUse/app/requestApproval',detail:{reason:args.app+' · '+resolved.id+'。允许打开应用、读取窗口文字、选择标签页、列表行和滚动；可见文字将发送给当前模型。按钮和位置点击需单独确认。',appName:args.app}},signal);
        check(signal);
        if(remember==='remember')revision=grants.save(key,args.app).revision;
      }
      check(signal);
      selected=resolved;
      context.run.desktopActivity={turn:context.turnKey,app:args.app};
      runtime.changed?.(context.run);
      await run('/usr/bin/open',['-a',resolved.path],{signal,timeout:8000});
      check(signal);return {opened:args.app,access:'read visible window',remembered:!!revision};
    }
    if(!selected||!key)throw Error('请先申请应用授权');
    if(args.action==='observe')return observe(args.windowId,signal);
    const item=refs.get(args.ref);
    if(!['click','navigate','scroll'].includes(args.action)||!item)throw Error('需要当前观察中的目标');
    const scrolling=args.action==='scroll';
    if(scrolling&&(!['point','listText','readPage','listPage'].includes(item.action)||!['up','down'].includes(args.direction)))throw Error('滚动需要内容区域的可见文字和方向');
    if(['readPage','listPage'].includes(item.action) && (!scrolling || args.direction!=='down'))throw Error('阅读区引用只允许向下滚动');
    const clickKey=JSON.stringify([bound.pid,bound.id,item.label]);
    if(!scrolling&&failedClicks.has(clickKey))throw Error('本轮该窗口目标的点击已停止，请人工接管');
    refs.clear();
    if(!scrolling)failedClicks.add(clickKey);
    // Only semantic tab/row selection and vertical scrolling may reuse a reading grant.
    // Arbitrary point or button activation always requires an explicit target approval.
    let listText=false;
    if(item.action==='listText' && !scrolling && (args.action==='navigate'||(unreadTask && readTask))){
      for(const anchor of [{x:item.x,y:item.y},...(item.anchors||[])]){
        if(await driver.classifyListText(token,anchor.x,anchor.y)){
          item.x=anchor.x;item.y=anchor.y;listText=true;break;
        }
      }
      if(!listText && unreadTask && readTask)throw Error('当前行没有可验证的静态文字落点，未点击');
    }
    const pointNavigation=!scrolling&&item.action==='point'&&await driver.classifyNavigation(token,item.x,item.y);
    check(signal);
    const reusable=(item.action==='preference'&&!item.needsApproval)||pointNavigation||scrolling||navigationActions.has(item.action)||listText;
    if(!reusable){
      await approve({method:'computerUse/click/requestApproval',detail:{reason:'在 '+selected.id+' 的窗口中点击「'+item.label+'」。请核对目标后决定。'}},signal);
    }
    check(signal);
    const {windows}=await json(['app-windows',selected.path],signal);
    if(!windows.some(w=>w.pid===bound.pid&&w.id===bound.id&&w.name===bound.name))throw Error('目标已改变');
    check(signal);
    const op=scrolling?{...item,action:item.action==='listPage'?'listPageDown':item.action==='readPage'?'readPageDown':args.direction==='down'?'scrollDown':'scrollUp'}:pointNavigation?{...item,action:'performNavigation'}:item.action==='listText'?{...item,action:listText?'selectListText':'point'}:item;
    if(item.prefKind==='choice')edit={before:item.original,after:item.label,family:item.family,panel:item.panel};
    if(item.prefKind==='commit')committed=true;
    if(await driver.apply({token,...op})!==true)throw Error('点击结果未确认，请观察当前窗口；不要重试未知操作');
    if(readTask && (listText||item.action==='select')){
      readingSelection=windowKey(bound);page=undefined;stable=0;steps=0;
    }
    if(item.prefKind==='menu')preferenceWindow=windowKey(bound);
    if(item.prefKind==='choice')choiceDispatched=true;
    if(scrolling && item.action==='readPage'){
      const samples=[],intermediateLines=new Set();
      let next,result;
      for(let attempt=0;attempt<3;attempt++){
        const before=page;
        if(attempt){
          check(signal);
          if(await driver.apply({token,action:'readPageDown',...page.anchor})!==true)throw Error('阅读区末端复核未完成');
        }
        await new Promise(r=>setTimeout(r,600));check(signal);
        const view=await observe(bound.id,signal);
        if(!view.readingPage || !page)throw Error('阅读区域已改变，无法确认滚动结果');
        result=comparePages(before,page);
        steps++;
        stable=result.sameViewport && result.sameRegion ? stable+1:0;
        samples.push({...result,axTailVisible:page.tailVisible,lineCount:page.lines.length});
        next=view.readingPage;
        for(const line of page.lines)intermediateLines.add(line);
        if(!result.sameRegion || !page.tailVisible || stable>=2 || steps>=100 || (attempt && !result.sameViewport))break;
      }
      const bottomVerified=stable>=2 && page.tailVisible && result.sameRegion;
      if(bottomVerified || steps>=100 || !result.sameRegion){refs.clear();delete next.nextRef;}
      return {windowId:bound.id,readingPage:{...next,...result,bottomVerified,stableSamples:stable,scrolls:steps,axTailVisible:page.tailVisible,samples,additionalLines:[...intermediateLines].filter(line=>!page.lines.includes(line))}};
    }
    if(scrolling){
      const anchorLines=words=>words.filter(w=>Math.abs(w.x-item.x)<190).map(w=>w.label).join('\n');
      const before=anchorLines(previousWords);
      await new Promise(r=>setTimeout(r,450));check(signal);
      const view=await observe(bound.id,signal);
      return {...view,readingPaneTextChanged:before!==anchorLines(previousWords)};
    }
    failedClicks.delete(clickKey);
    return {dispatched:true,...(item.prefKind?{operation:item.prefKind,...(edit?{before:edit.before,requestedValue:edit.after}:{})}:{}),...(driver.hitChecks?.mouseWindow?{hitChecks:driver.hitChecks}:{})};
  }};
}
module.exports={createAppTask,tools};
