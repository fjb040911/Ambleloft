'use strict';
const {setTimeout:delay}=require('node:timers/promises');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {randomUUID}=require('node:crypto');
const {receipt:hostReceipt}=require('./verification-receipt.cjs');
const {imageInputCapability}=require('../../electron/model-capabilities.cjs');
const {detailPage,comparePages}=require('./reading-page.cjs');
const {allowedDiagnostics}=require('../terminal/diagnostic-policy.cjs');
const {desktopBackend}=require('./desktop-backend.cjs');
const {nativeDriver}=require('./native-driver.cjs');
const {executablePath}=require('./capabilities.cjs');
const {AppGrants}=require('./app-grants.cjs');
const run=promisify(execFile);
const {creationCandidates,creationType,creationControl,creationSurfaceHint,blankChoice,verifiedBlank}=require('./create-intent.cjs');
const navigationActions=new Set(['select','expand','showMenu','openItem']);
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
// Restrict a show-only destination to observation when its exact live title is
// the object of the user's final display clause. Other tasks retain their refs.
function displayedDestination(task,titles){
  const normalize=s=>s.normalize('NFKC').toLowerCase().trim();
  const clause=normalize(task).replace(/[。.!！]+$/u,'').split(/[,;。；，]|然后|再(?=打开|显示)|\band then\b/u).at(-1).trim();
  const wanted=clause.match(/^(?:请)?(?:打开|显示|展示)\s*(.+?)(?:给我看|让我看看|给我看看)[。.!！]?$/u)
    ||clause.match(/^(?:please )?show (?:me )?(?:the )?(.+?)[.!]?$/u);
  if(wanted)return titles.find(title=>normalize(title)===normalize(wanted[1]));
}
const {requestedTarget,matchTarget,namedNavigationPolicy}=require('./named-target.cjs');
const {desktopTools}=require('./desktop-tools.cjs');
const tools=desktopTools(process);
function createAppTask(runtime,context,app,approve,current){
  const windowsHost=process.platform==='win32';
  const backend=desktopBackend(process);
  const windowsMcp=backend==='windows-mcp';
  const mcp=windowsMcp?{creationSent:false,unknown:false,visitedMenus:new Set()}:null;
  let selected,key,revision,driver,bound,token,refs=new Map(),closed=false;
  let namedTarget,openedItem,navigationStopped=false,allowedAppsListed=false;
  let previousWindowsView, lastAutomaticVisualView;
  let previousWords=[],observedPage,observation=0;
  const userTask=context.run.messages?.find(m=>m.id===context.turnKey&&m.role==='user')?.text||'';
  const requestedCreation=creationType(userTask);
  const creationClicks=new Set();
  let dialogActive=false,typedCreationWindow,windowsChooser,blankAttempted=false;
  let windowsTypeAttempted=false,windowsTemplateWindow;
  let queryAttempted=false,queryReceipt;
  let lastAction=null,callAction=null,boundRef;
  function mark(action,status){lastAction=callAction={action,status};}
  function receipt(value){
    const view=value?.observation && typeof value.observation==='object'?value.observation:value;
    const actions=new Set(view?.allowedActions??[]);
    if((view?.windowId!=null || view?.windows?.length) && !view?.allowedActions)actions.add('observe');
    if(view?.allowedApps?.length)actions.add('computer_use_open_app');
    if(bound && !view && !closed)actions.add('observe');
    for(const item of view?.items||[]){
      if(!item.ref)continue;
      if(item.interaction==='list row' || item.interaction==='navigate' || navigationActions.has(item.interaction))actions.add('navigate');
      else actions.add('click');
    }
    if(view?.pane?.scrollDownRef)actions.add('scroll');
    if(view?.queryRef)actions.add('runQuery');
    const visualText=view?.items?.some(item=>item.kind==='visible text');
    const window=view?.windowId!=null?{id:view.windowId,title:view.title??bound?.name}:
      !view?.windows && bound?{id:bound.id,title:bound.name}:null;
    const stage=view?.displayedDestination?'destinationObserved':
      view?.windowId!=null && Array.isArray(view.items)?'observed':callAction?.status??'notDispatched';
    const evidence=hostReceipt('native',window && bound?.id===window.id?boundRef:null,stage);
    return {window,evidence,backend,capabilities:{modelImages:imageInputCapability(context.config),
      windowObserved:stage==='observed'||stage==='destinationObserved'},currentDispatch:callAction?.status??'notDispatched',
      availableActions:[...actions],lastAction,
      ...(view?.displayedDestination?{displayedDestination:view.displayedDestination}:{}),
      ...(view?.visibleDialogTitles?.length?{visibleDialogs:view.visibleDialogTitles,visibilityGuidance:"These dialogs are already visible in this window. If this satisfies a requested display outcome, leave it visible and complete any other outcomes using the appropriate tools."}:{}),
      ...(visualText?{verifiedMenus:view.items.filter(item=>item.kind==='verified menu')
        .map(({label,ref})=>({label,ref,action:'navigate'}))}:{}),
      ...(visualText?{guidance:'Visible text is OCR, not proof of a control. For a nested destination, open its visible parent menu first and observe the menu before choosing the child. Use the matching ref in verifiedMenus first. Do not click unrelated near-spellings.'}:{})};
  }
  function windowKey(w){return JSON.stringify([w.pid,w.id,w.name]);}
  function windowChoices(windows){
    return windows.map(({id,name,focused})=>({id,name,...(focused?{focused:true}:{})}));
  }
  const failedClicks=new Set(),ocrWarnings=new Set();
  const stalePixels=new Map();
  const grants=new AppGrants(runtime.directory||'.');
  const probe=executablePath(app);
  async function json(args,signal){return JSON.parse((await run(probe,args,{signal,timeout:10000,maxBuffer:1024*1024,windowsHide:true})).stdout);}
  function check(signal){
    if(closed||signal.aborted||!current()||revision&&grants.read(key)?.revision!==revision)throw Error('应用授权已失效');
  }
  async function observe(windowId,signal,pixels){
    if(dialogActive){
      if(windowId!=null && windowId!==bound.id)throw Error('选择器属于原窗口');
      const controls=await driver.observeDialog(token);check(signal);
      return dialogObservation(controls);
    }
    let view=await sampleWindow(windowId,signal,false,pixels);
    for(const wait of [180,420,800]){
      if(!view.waitingFor)break;
      await delay(wait,undefined,{signal});check(signal);
      view=await sampleWindow(view.windowId,signal,true,pixels);
    }
    return view;
  }
  function dialogObservation(controls){
    dialogActive=true;refs.clear();observation++;
    const items=controls.map(({id,role,label},index)=>{
      if(!creationControl(requestedCreation,role,label,true))return {kind:role,label};
      const ref=observation+'.'+(index+1);
      refs.set(ref,{action:'dialogClick',id,label,create:true});
      return {ref,kind:role,label,interaction:'create'};
    });
    return {windowId:bound.id,surface:'dialog',items,instruction:'Inspect the choices and select only the requested document type.'};
  }
  async function sampleWindow(windowId,signal,recheck=false,pixels){
    refs.clear();
    let snapshot=await json(['app-windows',selected.path],signal);
    check(signal);
    if(!snapshot.windows.length){
      for(const wait of [150,350,700,1200]){
        if(['screenPermission','accessibilityPermission'].includes(snapshot.reason))break;
        await delay(wait,undefined,{signal});check(signal);
        snapshot=await json([wait===350 && !bound?'restore-app-window':'app-windows',selected.path],signal);check(signal);
        if(snapshot.windows.length)break;
      }
    }
    const {windows,reason}=snapshot;
    if(!windows.length){
      const reasons={screenPermission:'缺少屏幕录制权限',accessibilityPermission:'缺少辅助功能权限',notRunning:'应用进程未就绪'};
      throw Object.assign(Error(reasons[reason]||'授权应用没有可读取的可见窗口'),{code:({screenPermission:'SCREEN_PERMISSION_REQUIRED',accessibilityPermission:'ACCESSIBILITY_REQUIRED',notRunning:'APP_NOT_RUNNING'})[reason]||'WINDOW_NOT_OBSERVABLE'});
    }
    const requested=windowId??(windowsMcp?windows.find(v=>v.focused)?.id:undefined)??bound?.id;
    const w=requested==null && windows.length===1 ? windows[0] : windows.find(candidate=>candidate.id===requested);
    if(!w || (bound && w.id===bound.id && w.pid!==bound.pid)){
      if(bound && !windows.some(candidate=>candidate.id===bound.id && candidate.pid===bound.pid)){
        driver?.dispose();driver=undefined;bound=undefined;

      }
      return {windows:windowChoices(windows),instruction:'Observe a currently listed windowId to get fresh references. No action was replayed.'};
    }
    if(recheck && bound && (w.id!==bound.id || w.pid!==bound.pid))throw Error('等待过程中窗口已改变，请重新观察');
    const initialBinding=!bound && !['click','navigate'].includes(lastAction?.action);
    const needsRaise=!bound || bound.pid!==w.pid || bound.id!==w.id;
    // Keep the MCP control period when the same authorized process opens
    // another window. Starting another server would focus a new consent
    // countdown and dismiss transient menus before their click.
    const sameDriver=(recheck||windowsMcp) && driver && (windowKey(bound)===windowKey(w) ||
      (windowsMcp && bound.pid===w.pid && driver.bindWindow?.(w.id,w.pid,selected.path)));
    if(!bound || bound.id!==w.id || bound.pid!==w.pid)boundRef=randomUUID();
    refs.clear();bound=w;token=randomUUID();
    if(!sameDriver){
      driver?.dispose();
      const factory=windowsMcp?require('./windows-mcp-driver.cjs').createWindowsMcpDriver:nativeDriver;
      driver=factory({id:'window:'+w.id+':0',name:w.name,...(windowsHost?{exe:selected.path,pid:w.pid}:{})});
      if(needsRaise && !windowsMcp)await driver.open();
      check(signal);
      // Never reclaim focus on readback, after takeover, or on an old ref.
      if(windowsMcp && initialBinding && !w.focused && !recheck){
        await driver.open(signal,()=>check(signal));
      }
    }
    const view=await driver.observe(token,'detail',signal,windowsMcp?{
      task:userTask,creation:requestedCreation,label:pixels?.visualLabel,
      template:!!revision && mcp.typeOrigin?.pid===w.pid && mcp.typeOrigin.key!==windowKey(w) &&
        !mcp.unknown && !mcp.creationSent && !mcp.editorAfterEntry && !blankAttempted,
      share:grants.read(key)?.candidateImages===true && imageInputCapability(context.config)==='supported'
    }:undefined);
    if(windowsMcp){
      check(signal);
      observation++;
      return require('./windows-mcp-chat.cjs').mcpObservation(view.mcp,{
        state:mcp,w,key:windowKey(w),windows:windowChoices(windows),refs,observation,
        userTask,requestedCreation,namedTarget,windowsChooser,windowsTemplateWindow,
        windowsTypeAttempted,blankAttempted,remembered:!!revision,inspectControls:pixels?.inspectControls,
        shown:displayedDestination(userTask,[view.mcp.title])
      });
    }
    const {typedChoices,blankTemplates}=creationCandidates(view.elements,requestedCreation,{
      title:w.name,chooser:windowsHost && windowsChooser===windowKey(w),
      template:windowsHost && windowsTemplateWindow===windowKey(w) && !view.documents?.length
    });
    let words=[],frame;
    if(!windowsHost){
      frame=await driver.capture(token);
      const png=frame.toPNG();check(signal);
      words=await new Promise((resolve,reject)=>{
        const child=execFile(probe,['window-words'],{signal,timeout:9000,maxBuffer:1024*1024},(err,out)=>{
          if(err)return reject(Error('窗口文字识别未完成'));
          try{resolve(JSON.parse(out).words);}catch(e){reject(e);}
        });child.stdin.on('error',()=>{});child.stdin.end(png);
      });
      check(signal);
    }
    previousWords=words;
    observedPage=driver.readingPane && detailPage(driver.readingPane,words,driver.rowRegions);
    const items=[];
    observation++;
    function add(label,op,kind,marker){
      const ref=observation+'.'+(items.length+1);
      const typedChoice=typedChoices.length===1 && op.action==='click' && op.id===typedChoices[0].id;
      const blankTemplate=blankTemplates.length===1 && op.id===blankTemplates[0].id;
      const create=op.verifiedBlank===true || typedChoice || blankTemplate ||
        (op.action==='click' && creationControl(requestedCreation,kind,label));
      refs.set(ref,{...op,label,kind,create,typedChoice,blankTemplate});items.push({ref,label,kind,interaction:create?'create':op.action==='openCollectionItem'?'openItem':navigationActions.has(op.action)?op.action:op.action==='listText'?'list row':op.action==='point'?'text':'confirm',...(op.x!==undefined?{position:{x:op.x,y:op.y}}:{}),...(marker?{marker}: {})});
    }
    function offerQuery(){
      if(!userTask || queryAttempted || !(revision || requestsApp(userTask,selected.names)))return;
      const ref=observation+'.query';
      refs.set(ref,{action:'terminalQuery'});
      return ref;
    }
    const titles=(windowsHost?view.visibleDialogTitles:driver.visibleDialogTitles)||[];
    const displayed=displayedDestination(userTask,[...titles,w.name]);
    if(displayed && !pixels?.inspectControls && !driver.preferences?.some(item=>item.kind==='notice')){
      return {windowId:w.id,title:w.name,visibleDialogTitles:titles,displayedDestination:displayed,
        items:[],allowedActions:['observe'],instruction:'The requested destination is already displayed. Leave it visible. Continue any remaining task outcomes separately.'};
    }
    const preferences=driver.preferences||[];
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
    if(namedTarget){
      const titleSegments=w.name.split(/\s+[-–—|·]\s+/u).map(value=>value.trim().normalize('NFC'));
      if(openedItem && !openedItem.destination && openedItem.from!==w.name && openedItem.pid===w.pid && openedItem.windowId===w.id)openedItem.destination=w.name;
      const numberedDestination=openedItem && openedItem.windowId===w.id && openedItem.pid===w.pid &&
        openedItem.destination===w.name && titleSegments.some(segment=>{
          const suffix=segment.match(/ \([1-9]\d*\)$/u);
          return suffix && segment.slice(0,suffix.index)===namedTarget;
        });
      const reached=titleSegments.includes(namedTarget)||numberedDestination;
      if(reached && driver.terminalReady){
        const queryRef=offerQuery();
        return {windowId:w.id,title:w.name,targetName:namedTarget,evidence:'window title',items:[],queryRef,...(queryRef?{allowedCommands:allowedDiagnostics}:{waitingFor:'ready destination',allowedActions:['observe']}),
          visibleText:words.map(word=>word.label),instruction:'Check the requested destination using the visible content. A matching title alone does not verify a ready terminal prompt.'};
      }
      if(reached){namedTarget=undefined;navigationStopped=false;}
      else {
        if(navigationStopped)return {windowId:w.id,title:w.name,targetName:namedTarget,items:[],evidence:'unconfirmed action',
          instruction:openedItem?'The item was opened once. The destination has not been verified. Observe again; do not repeat the action.':'The item name matched, but its action could not be verified. No click was dispatched.'};
        if(windowsHost){
          const exact=view.elements.filter(element=>element.label?.trim().normalize('NFC')===namedTarget);
          const rows=new Set(exact.map(element=>element.row));
          if(rows.size===1 && exact[0].row){
            for(const element of exact)add(namedTarget,{action:element.action,id:element.id,namedRow:true},element.role);
            return {windowId:w.id,title:w.name,targetName:namedTarget,evidence:'unique UIA row',items,
              instruction:'Select highlights the row. OpenItem opens the folder. A confirm action invokes the default action and requires approval. Observe the destination after acting.'};
          }
          const shareImages=grants.read(key)?.candidateImages===true &&
            imageInputCapability(context.config)==='supported';
          const han=/[\p{Script=Han}]/u.test(namedTarget+w.name);
          if(!exact.length && pixels?.visualLabel===namedTarget && driver.observeWindowsPixels){
            const candidate=await driver.observeWindowsPixels(token,{matches:text=>text===namedTarget},han,signal);
            check(signal);
            if(candidate?.controlLabel===namedTarget){
              add(namedTarget,{action:'windowsVisualInvoke',visualInspection:true},candidate.role);
              return {windowId:w.id,title:w.name,targetName:namedTarget,items,evidence:'verified visual control',
                instruction:'This ref invokes the verified control after confirmation. Observe the result.'};
            }
          }
          const result=await driver.observeWindowsPixels?.(token,{visualLabel:namedTarget,shareImages},
            han,signal).catch(()=>null);
          check(signal);
          const clips=result?.candidates||[];
          return {windowId:w.id,title:w.name,targetName:namedTarget,evidence:'unconfirmed',items:[],
            visibleText:result?.visibleText||[],candidatePositions:clips.map(({x,y})=>({x,y})),
            ...(clips.length?{candidateImages:clips.map(({crop})=>({type:'image',mimeType:'image/png',data:crop.toString('base64')}))}:{}),
            instruction:'No unique actionable UIA row. If the exact target is visible, inspect it using observe with visualLabel. Without a verified ref, stop. Do not replay an unchanged observation.'};
        }
        const candidates=[];
        const op=await matchTarget(namedTarget,view.elements,words,driver.rowRegions||[],word=>driver.inspectLabel(token,word),candidates);
        check(signal);
        const positionOnly=op?.action==='point' || (op?.action==='openCollectionItem' &&
          (!revision || requestedTarget(userTask,selected.names)!==namedTarget));
        if(candidates.length>12)return {windowId:w.id,targetName:namedTarget,candidateCount:candidates.length,items:[],
          instruction:'Too many same-name candidates to compare reliably. Request a more specific target.'};
        if(candidates.length && (!op || positionOnly)){
          const images=[];
          const canShare=grants.read(key)?.candidateImages===true &&
            imageInputCapability(context.config)==='supported';
          for(const candidate of candidates){
            const {word,role,ancestry,collection,row}=candidate;
            const operation=candidate.op;
            let item={label:namedTarget};
            if(operation && (operation.action!=='openCollectionItem' || (revision && requestedTarget(userTask,selected.names)===namedTarget))){
              add(namedTarget,operation,'named candidate');
              item=items.at(-1);
            }else items.push(item);
            const semanticRegion=ancestry.find(r=>['AXTabGroup','AXToolbar','AXList','AXTable','AXOutline','AXMenu','AXScrollArea'].includes(r));
            Object.assign(item,{position:{x:word.x,y:word.y},role,region:collection?'collection item':row?'list row':semanticRegion||'window',ancestry,
              availableActions:item.ref?[item.interaction]:[]});
            if(canShare && candidate.canCrop){
              const size=frame.getSize();
              const x=Math.max(0,Math.floor(word.x-word.width/2-16)),y=Math.max(0,Math.floor(word.y-word.height/2-10));
              const width=Math.min(size.width-x,Math.ceil(word.width+32)),height=Math.min(size.height-y,Math.ceil(word.height+20));
              if(width>0 && height>0 && width<=480 && height<=180){
                item.imageIndex=images.length;
                images.push({type:'image',mimeType:'image/png',data:frame.crop({x,y,width,height}).toPNG().toString('base64')});
              }
            }
          }
          return {windowId:w.id,title:w.name,targetName:namedTarget,items,evidence:'candidate comparison',
            ...(images.length?{candidateImages:images}:{}),
            instruction:'Compare position (window pixels), accessibility ancestry, region and actions against the user request. Choose the matching ref only if distinguishable. Entries without refs are observational only. If indistinguishable, explain why.'};
        }
        if(positionOnly){
          return {windowId:w.id,title:w.name,targetName:namedTarget,items:[],evidence:'unconfirmed action',
            allowedActions:['observe'],instruction:'The name matched, but its action is not verified. No mouse event was sent. Observe again for a selectable control.'};
        }
        if(op)add(namedTarget,op,'named target');
        return {windowId:w.id,title:w.name,targetName:namedTarget,items,
          evidence:op?'matched':'unconfirmed',...(op?{}:{waitingFor:'named target',allowedActions:['observe']}),instruction:op?'Only this verified target may be selected.':'Target not ready or not unique. Observe again; do not click an unverified item.'};
      }
    }
    for(const e of view.elements){
      if(!navigationActions.has(e.action) && e.action!=='click')continue;
      add(e.label,{action:e.action,id:e.id},e.role);
      if(e.checkedState!==undefined)items.at(-1).selected=Boolean(e.checkedState);
    }
    const candidateImages=[];
    let pixelObservation;
    const semanticLabels=new Set(items.map(item=>item.label));
    const viewKey=windowsHost?JSON.stringify([windowKey(w),view.elements.map(e=>[e.role,e.label,e.action])]):undefined;
    const sameWindowsView=windowsHost && previousWindowsView===viewKey;
    if(windowsHost && !sameWindowsView)lastAutomaticVisualView=undefined;
    previousWindowsView=viewKey;
    const needsVisualHelp=windowsHost && (!items.length || sameWindowsView ||
      (windowsTypeAttempted && !blankAttempted && !view.documents?.length && !blankTemplates.length));
    if(windowsHost && (pixels?.readVisibleText || pixels?.visualLabel || needsVisualHelp && lastAutomaticVisualView!==viewKey) && driver.observeWindowsPixels){
      if(!pixels)lastAutomaticVisualView=viewKey;
      const shareImages=grants.read(key)?.candidateImages===true &&
        imageInputCapability(context.config)==='supported';
      const visualLabel=pixels?.visualLabel;
      const han=/[\p{Script=Han}]/u.test((visualLabel||'')+w.name+userTask);
      // Limit unsolicited clips to short interface labels relevant to the task.
      // Other visible labels can be inspected individually by the model.
      const discoverLabel=label=>label.length>0 && label.length<=32 &&
        (userTask.includes(label) || /^(?:模板|空白|新建空白|选项|设置|blank|templates?|options|settings)$/iu.test(label) ||
         creationControl(requestedCreation,'UIA Button',label));
      const result=await driver.observeWindowsPixels(token,{visualLabel,shareImages,discoverLabel:needsVisualHelp?discoverLabel:undefined},han,signal).catch(()=>null);
      check(signal);
      pixelObservation=result?{visibleText:result.visibleText,truncated:result.truncated}:{unavailable:true};
      for(const candidate of result?.candidates||[]){
        items.push({label:candidate.label,position:{x:candidate.x,y:candidate.y},kind:'OCR',interaction:'inspect with visualLabel',imageIndex:candidateImages.length});
        candidateImages.push({type:'image',mimeType:'image/png',data:candidate.crop.toString('base64')});
      }
    }
    // Exact-label inspection can promote a visual hint to an actionable control.
    // The probe retains the UIA identity and checks it again immediately before Invoke.
    if(windowsHost && revision && pixels?.visualLabel && !semanticLabels.has(pixels.visualLabel) && driver.observeWindowsPixels){
      const label=pixels.visualLabel;
      const han=/[\p{Script=Han}]/u.test(label+w.name);
      const candidate=await driver.observeWindowsPixels(token,{matches:text=>text===label},han,signal).catch(()=>null);
      check(signal);
      if(candidate && candidate.controlLabel===label && ['ControlType.Button','ControlType.MenuItem','ControlType.Custom'].includes(candidate.role)){
        const kind=candidate.role.replace('ControlType.','UIA ');
        // Creation actions need the chooser-specific check and single-dispatch receipt.
        const creationEntry=requestedCreation && (creationControl(requestedCreation,'UIA Button',label,true) ||
          creationControl(requestedCreation,'UIA Button',label) || blankChoice(requestedCreation,w.name,label));
        if(!creationEntry){
          add(label,{action:'windowsVisualInvoke',visualInspection:true},kind);
          const verified=items.at(-1);
          if(grants.read(key)?.candidateImages===true &&
             imageInputCapability(context.config)==='supported'){
            verified.imageIndex=candidateImages.length;
            candidateImages.push({type:'image',mimeType:'image/png',data:candidate.crop.toString('base64')});
          }
        }
      }
    }
    if(windowsHost && !items.some(item=>refs.get(item.ref)?.visualInspection) && revision && windowsTemplateWindow===windowKey(w) && !blankAttempted &&
       !view.documents?.length && !blankTemplates.length && blankChoice(requestedCreation,w.name,'Blank') &&
       driver.observeWindowsPixels){
      const candidate=await driver.observeWindowsPixels(token,
        {matches:label=>blankChoice(requestedCreation,w.name,label)},/[\p{Script=Han}]/u.test(w.name),signal).catch(()=>null);
      check(signal);
      if(candidate){
        add(candidate.label,{action:'windowsVisualInvoke',verifiedBlank:true},'UIA verified visual candidate');
        const canShare=grants.read(key)?.candidateImages===true &&
          imageInputCapability(context.config)==='supported';
        if(canShare){
          items.at(-1).imageIndex=candidateImages.length;
          candidateImages.push({type:'image',mimeType:'image/png',data:candidate.crop.toString('base64')});
        }
      }
    }
    const grouped=new Set();
    for(const row of driver.rowRegions||[]){
      const lines=words.filter(w=>w.x>=row.x&&w.x<row.x+row.w&&w.y>=row.y&&w.y<row.y+row.h)
        .sort((a,b)=>a.y-b.y||a.x-b.x);
      const leading=lines.filter(w=>w.x<row.x+row.w*.8);
      if(!leading.length)continue;
      const first=leading[0],anchor=leading.find(w=>w.marker)||first;
      add(lines.map(w=>w.label).join(' · '),{action:'listText',x:anchor.x,y:anchor.y,anchors:leading.filter(w=>w!==anchor).slice(0,5).map(({x,y})=>({x,y}))},'list row',anchor.marker);
      lines.forEach(w=>grouped.add(w));
    }
    const onCreationPage=typedCreationWindow?.id===w.id && typedCreationWindow.pid===w.pid &&
      typedCreationWindow.from!==w.name && !blankAttempted;
    const menus=!windowsHost && driver.menuEvidence?await driver.menuEvidence(token,userTask):[];
    check(signal);
    for(const menu of menus){
      add(menu.label,{action:'point',x:menu.x,y:menu.y},'verified menu');
      items.at(-1).interaction='navigate';
    }
    for(const word of words){
      if(menus.some(menu=>Math.abs(menu.x-word.x)<word.width/2 && Math.abs(menu.y-word.y)<word.height/2))continue;
      if(grouped.has(word)||preferences.some(t=>Math.abs(word.x-t.x)<8&&Math.abs(word.y-t.y)<8))continue;
      const op={action:'point',x:word.x,y:word.y};
      if(onCreationPage && blankChoice(requestedCreation,w.name,word.label) &&
         words.filter(other=>other.label===word.label).length===1){
        const evidence=await driver.inspectLabel(token,word);
        check(signal);
        op.verifiedBlank=verifiedBlank(word.label,w.name,evidence);
      }
      add(word.label,op,'visible text',word.marker);
    }
    let pane;
    if(observedPage){
      const ref=observation+'.pane';
      refs.set(ref,{action:'readPage',...observedPage.anchor,label:'内容区'});
      pane={lines:observedPage.lines,scrollDownRef:ref,tailVisible:observedPage.tailVisible};
    }
    const queryRef=driver.terminalReady?offerQuery():undefined;
    return {windowId:w.id,title:w.name,items,pane,...(titles.length?{visibleDialogTitles:titles}:{}),...(windowsHost?{documents:view.documents||[],windows:windowChoices(windows)}:{}),...(queryRef?{queryRef,allowedCommands:allowedDiagnostics}:{}),
      ...(pixelObservation?{pixelObservation,visualGuidance:'Use the fresh semantic ref if its role and label match. For a relevant OCR label without a ref, observe this window with visualLabel set to its exact text. Act only on a ref from that new observation. If inspection supplies no ref or no relevant evidence, report the blocker; do not retry the same action or switch to a shell.'}:{}),...(candidateImages.length?{candidateImages}:{}),
      ...(!items.length&&!driver.terminalReady?{waitingFor:"visible controls",allowedActions:["observe"]}:{})};
  }
  return {receipt,dispose(){
    closed=true;driver?.dispose();refs.clear();
    if(context.run.desktopActivity?.turn===context.turnKey){
      delete context.run.desktopActivity;
      runtime.changed?.(context.run);
    }
  },async call(name,args,signal){
    callAction=null;
    check(signal);
    if(name===tools[0].name){
      const allowed=[...new Set(grants.list().filter(g=>g.scope==='本地聊天').map(g=>g.name))];
      const listAllowed=()=>{
        allowedAppsListed=true;
        return {allowedApps:allowed,instruction:'Choose an appropriate allowed app using the exact listed name. No application was opened by this call.'};
      };
      if(args.app===undefined)return listAllowed();
      if(typeof args.app!=='string'||!args.app.trim()||args.app.length>100)throw Error('本轮只能绑定一个目标应用');
      const discoverFirst=windowsHost && !selected && allowed.length>0;
      if(discoverFirst && !allowedAppsListed && !requestsApp(userTask,[args.app]))return listAllowed();
      let resolved;
      try{
        const matched=windowsHost?grants.list().filter(g=>g.scope==='本地聊天'&&g.appPath&&g.name.toLowerCase()===args.app.trim().toLowerCase()):[];
        resolved=await json(matched.length===1?['describe-app',matched[0].appPath]:['resolve-app',args.app],signal);
      }catch(error){
        if(error.code!==3)throw error;
        if(discoverFirst && !requestsApp(userTask,[args.app]))return listAllowed();
        const normalize=value=>value.normalize('NFKC').toLowerCase().replace(/[()\s]/g,'');
        const hint=normalize(args.app);
        const matches=grants.list().filter(g=>{
          if(g.scope!=='本地聊天'||hint.length<2)return false;
          const shared=g.name.match(/[A-Za-z]{3,}/g)||[];
          return normalize(g.name).includes(hint)||shared.some(word=>hint.includes(word.toLowerCase()));
        });
        const alternatives=matches.length===1?'。可用授权名称：'+matches[0].name:'。请使用本机应用完整名称或 bundle ID';
        throw Object.assign(Error('未找到唯一匹配的已安装应用'+alternatives),{code:'APP_NOT_FOUND'});
      }
      resolved.hash=await signatureHash(resolved.path,signal);
      check(signal);
      if(selected){
        if(resolved.id!==selected.id || resolved.path!==selected.path || resolved.hash!==selected.hash)
          throw Error('本轮已绑定其他应用；请继续观察原应用');
        const {windows}=await json(['app-windows',selected.path],signal);check(signal);
        const visible=windows.map(({id,name,focused})=>({id,name,...(focused?{focused:true}:{})}));
        if(queryAttempted)return {reused:true,windows:visible.filter(w=>w.id===bound?.id),allowedActions:queryReceipt?['observe','scroll']:[],
          instruction:'Query submission was attempted. Read only the original window; do not repeat it.'};
        const observation=await observe(undefined,signal);
        return {reused:true,windows:visible,observation,instruction:'Use the current observation and its refs. To inspect another listed window, call observe with its windowId.'};
      }
      const settingsKey=grants.settingsKey(resolved);
      if(grants.list().some(g=>g.scope&&!g.appPath)){
        const catalog=await runtime.provider?.list?.();
        grants.migrateSettings(resolved,[context.config,...(catalog?.providers||[])]);
      }
      const projectKey=grants.projectKey(resolved,context.run.projectId);
      const oldKey=grants.key(resolved,context.run.projectId,context.config);
      const old=grants.read(oldKey);
      if(old){
        if(!grants.read(projectKey))grants.save(projectKey,old.name,'当前项目',resolved.path);
        grants.revoke(oldKey);
      }
      key=grants.read(settingsKey)?.revision?settingsKey:projectKey;
      const existing=grants.read(key);
      if(existing?.revision)revision=existing.revision;
      else if(!requestsApp(userTask,resolved.names)){
        if(discoverFirst)return listAllowed();
        const remember=await approve({method:'computerUse/app/requestApproval',detail:{reason:args.app+' · '+resolved.id+'。允许打开应用、读取窗口文字、选择标签页、列表行和滚动；可见文字将发送给当前模型。选择自动使用后，本地聊天可复用授权；目标有歧义时可向支持图片的模型提供候选控件局部截图。发送、删除仍需单独确认。',appName:args.app}},signal);
        check(signal);
        if(remember==='remember'){
          key=settingsKey;
          revision=grants.save(key,args.app,'本地聊天',resolved.path,!windowsHost).revision;
        }
      }
      check(signal);
      const surfaceHint=windowsHost && typeof args.targetName==='string' &&
        userTask.includes(args.targetName) && creationSurfaceHint(requestedCreation,args.targetName);
      namedTarget=requestedTarget(userTask,resolved.names,surfaceHint?undefined:args.targetName);
      selected=resolved;
      context.run.desktopActivity={turn:context.turnKey,app:args.app};
      runtime.changed?.(context.run);
      const visible=await json(['app-windows',selected.path],signal);
      if(!visible.windows.length){
        check(signal);
        mark('openApp','unknown');
        if(windowsHost){
          const error=await require('electron').shell.openPath(selected.path);
          if(error)throw Error('应用未能打开');
        }else{
          await run('/usr/bin/open',['-a',resolved.path],{signal,timeout:8000});
        }
        mark('openApp','dispatched');
      }
      check(signal);
      const opened={opened:args.app,reused:visible.windows.length>0,access:'read visible window',remembered:!!revision};
      try{return {...opened,observation:await observe(undefined,signal)};}
      catch(error){
        check(signal);
        return {...opened,reason:error.message,...(error.code?{code:error.code}:{}),allowedActions:['observe'],
          instruction:'Observe the authorized window again to confirm readiness. Do not launch the app a second time.'};
      }
    }
    if(!selected||!key)throw Error('请先申请应用授权');
    if(queryAttempted){
      if(!queryReceipt){
        if(args.action==='observe')return {inputVerified:false,reason:'未取得提交回执',allowedActions:[],instruction:'Stop; do not type or submit again.'};
        throw Error('缺少已核实的提交回执；不能重复输入或执行');
      }
      if(!['observe','scroll'].includes(args.action) || (args.windowId!=null && args.windowId!==bound.id)){
        throw Error('缺少可执行的操作引用：命令已提交一次；只能在原窗口 observe 或 scroll');
      }
      if(args.action==='scroll' && !['up','down'].includes(args.direction))throw Error('滚动需要 up 或 down；可先 observe');
      if(args.action==='scroll')mark('scroll','unknown');
      const live=await driver.readQueryWindow(token,args.action==='observe'?'observe':args.direction);
      check(signal);
      if(live.blocked)return {submittedOnce:true,reason:live.blocked,allowedActions:['observe']};
      if(args.action==='scroll')mark('scroll','dispatched');
      if(live.output)queryReceipt.output=live.output;
      return {...queryReceipt,viewport:live.viewport,observation:++observation,
        instruction:'Viewport is fresh and may contain history. Use the bounded output for attribution; scroll to reconcile unclear fields. Do not repeat the command.'};
    }
    if(args.action==='observe'){
      const visualLabel=typeof args.visualLabel==='string'?args.visualLabel.trim().slice(0,160):'';
      return observe(args.windowId,signal,windowsHost && (args.readVisibleText===true || visualLabel)?{visualLabel,readVisibleText:args.readVisibleText===true,inspectControls:args.inspectControls===true}:args.inspectControls===true?{inspectControls:true}:undefined);
    }
    if(['click','navigate','scroll','doubleClick','runQuery'].includes(args.action))mark(args.action,'notDispatched');
    if(args.windowId!=null && args.windowId!==bound?.id)throw Error('引用不属于该窗口，请重新观察');
    const item=refs.get(args.ref);
    if(args.action==='runQuery'){
      if(item?.action!=='terminalQuery'||queryAttempted)throw Error('缺少当前目标的只读查询引用');
      const command=args.command;
      if(!allowedDiagnostics.includes(command))throw Error('需要选择受支持的只读查询命令');
      queryAttempted=true;
      refs.clear();
      mark('typeQuery','unknown');
      const typed=await driver.apply({token,action:'typeQuery',value:command});
      check(signal);
      if(typed!=='verified')throw Error('未核实空提示符或完整输入，已停止，不回车也不重输');
      mark('enter','unknown');
      if(await driver.apply({token,action:'enter'})!==true)throw Error('提交未确认，请观察；不要重试');
      mark('enter','dispatched');
      await delay(650,undefined,{signal});check(signal);
      queryReceipt={windowId:bound.id,allowedActions:['observe','scroll'],inputVerified:true,submittedOnce:true,output:driver.queryOutput??{complete:false,lines:[]},
        instruction:'Report only the returned lines. Mark � as unreadable and never guess missing characters. If extentVerified is missing and complete is false, the start or end could not be verified. If the requested fields are legible, count and report them even if decorations are uncertain. To inspect further, observe or scroll in this window. Never repeat the command.'};
      return queryReceipt;
    }
    const doubleClick=args.action==='doubleClick';
    if(doubleClick && !['point','listText','openItem','openCollectionItem'].includes(item?.action))throw Error('双击需要当前窗口的文字位置引用');
    if(!['click','navigate','scroll','doubleClick'].includes(args.action))throw Error('不支持该窗口动作，未派发；请 observe 后选择可用操作');
    if(!item){
      const reason=!args.ref?'缺少目标引用':typeof args.ref==='string' && /^\d+\./u.test(args.ref) && Number(args.ref.split('.')[0])!==observation?'目标引用已过期':'目标引用无效';
      throw Error(reason+'，未派发；需要当前观察中的目标。请 observe 后原样使用返回的 ref');
    }
    if(windowsMcp && item.verifyLabel && args.visualLabel!==item.label)throw Error('请核对本次候选图。仅当目标一致时在操作中传入不含快捷键的 visualLabel，未派发');
    if(windowsMcp && (mcp.unknown || !['click','navigate'].includes(args.action) || (args.action==='navigate'&&!item.mcpNavigation)))throw Error('该动作未获可用引用，未派发');
    const scrolling=args.action==='scroll';
    if(namedTarget&&scrolling)throw Error('请只操作已经核实的指定目标');
    if(scrolling&&(!['point','listText','readPage'].includes(item.action)||!['up','down'].includes(args.direction)))throw Error('滚动需要内容区域的可见文字和方向');
    if(item.action==='readPage' && (!scrolling || args.direction!=='down'))throw Error('阅读区引用只允许向下滚动');
    const clickKey=JSON.stringify([bound.pid,bound.id,item.label]);
    if(windowsHost && (blankAttempted || windowsTypeAttempted && !item.blankTemplate) && item.action==='click' &&
       (item.create || creationControl(requestedCreation,item.kind,item.label,true))){
      throw Error('已执行该类型的创建操作；请观察窗口核对结果，避免重复创建');
    }
    if(item.create && (blankAttempted || creationClicks.has(clickKey)))throw Error('此创建入口已执行；请观察窗口核对类型，避免重复创建');
    if(!scrolling&&failedClicks.has(clickKey))throw Error('本轮该窗口目标的点击已停止，请人工接管');
    if(!scrolling && !ocrWarnings.has(clickKey) && item.kind==='visible text' && [...refs.values()].some(candidate=>candidate.kind==='verified menu') &&
       !userTask.toLowerCase().includes(item.label.toLowerCase())){
      ocrWarnings.add(clickKey);
      return {windowId:bound.id,title:bound.name,dispatched:false,allowedActions:['observe'],
        reason:'The chosen OCR label does not match the request. Observe again and use the exact ref next to the matching verified menu.'};
    }
    refs.clear();
    if(!scrolling)failedClicks.add(clickKey);
    // Creation consent applies to validated semantic controls only. Raw coordinates
    // do not inherit permission from a nearby creation label.
    let listText=false;
    if(item.action==='listText' && !scrolling){
      for(const anchor of [{x:item.x,y:item.y},...(item.anchors||[])]){
        if(await driver.classifyListText(token,anchor.x,anchor.y)){
          item.x=anchor.x;item.y=anchor.y;listText=true;break;
        }
      }

    }
    // A custom menu may have no AXShowMenu action. Only offer a narrowly
    // identified settings destination explicitly requested in the user's turn.
    const requestedSettings=userTask.match(/(?:打开|显示|查看|进入|open|show|view)\s*(?:the\s+)?((?:(?:工程|项目|页面|应用|文档|显示|编辑器|系统|通用)?(?:设置|偏好设置))|(?:(?:project|application|document|editor|display|page|general) )?(?:settings|preferences|options))/iu);
    const destination=revision && !doubleClick && requestedSettings ?
      {requested:requestedSettings[1],observed:item.label} : undefined;
    const pointNavigation=!scrolling&&item.action==='point'&&await driver.classifyNavigation(token,item.x,item.y,destination);
    check(signal);
    const requestedOptions=windowsHost && revision && (item.action==='click' || item.visualInspection) && ['UIA Button','UIA MenuItem'].includes(item.kind) &&
      /^(选项|设置|options|settings|preferences)$/iu.test(item.label.trim().replace(/(?:…|\.{3})$/u,'')) &&
      /(?:打开|显示|查看|open|show|view).{0,24}(?:选项|设置|options|settings|preferences)/iu.test(userTask);
    const reusable=item.mcpNavigation||requestedOptions||item.create||(item.action==='preference'&&!item.needsApproval)||pointNavigation||scrolling||navigationActions.has(item.action)||listText;
    const policy=namedTarget?namedNavigationPolicy(windowsHost && item.visualInspection?'click':item.action,{doubleClick,listText,pointNavigation}):undefined;
    if(policy==='stop'){
      navigationStopped=true;
      throw Error('已核实目标名称，但无法确认该操作会打开或选择此条目。已停止，未派发点击。');
    }
    if(policy ? policy==='approve' : doubleClick||!reusable){
      await approve({method:'computerUse/click/requestApproval',detail:{reason:'在 '+selected.id+' 的窗口中'+(doubleClick?'双击':'点击')+'「'+item.label+'」。请核对目标后决定。'}},signal);
    }
    check(signal);
    const {windows}=await json(['app-windows',selected.path],signal);
    if(!windows.some(w=>w.pid===bound.pid&&w.id===bound.id&&w.name===bound.name))throw Error('目标已改变，未派发；请 observe 并使用新引用');
    check(signal);
    const op=doubleClick&&!['openItem','openCollectionItem'].includes(item.action)?{...item,action:'doublePoint'}:scrolling?{...item,action:item.action==='readPage'?'readPageDown':args.direction==='down'?'scrollDown':'scrollUp'}:pointNavigation?{...item,action:'performNavigation'}:item.action==='listText'?{...item,action:listText?'selectListText':'point'}:item;
    try{
      if(item.create)creationClicks.add(clickKey);
      if(item.typedChoice)windowsTypeAttempted=true;
      if(item.verifiedBlank || (windowsHost && item.create && !item.typedChoice &&
          !/^(?:新建|new)$/iu.test(item.label.trim())))blankAttempted=true;
      mark(args.action,'unknown');
      const operation={token,...op,followDialog:item.create && item.action==='click'};
      const applied=await driver.apply(operation,signal,()=>check(signal));
      check(signal);
      if(windowsMcp && applied===true){
        if(item.pickerEntry){mcp.pickerEntry=item.pickerEntry;mcp.choiceNotSent=false;}
        if(item.typedChoice)mcp.typeOrigin={pid:bound.pid,key:windowKey(bound)};
        if(item.create && !item.typedChoice)mcp.creationSent=true;
        if(item.menuKey)mcp.visitedMenus.add(item.menuKey);
      }
      if(applied===true || Array.isArray(applied?.dialog))mark(args.action,'dispatched');
      if(item.create && Array.isArray(applied?.dialog))return {dispatched:true,observation:dialogObservation(applied.dialog)};
      if(item.action==='dialogClick'){
        dialogActive=false;
        if(applied===true)typedCreationWindow={pid:bound.pid,id:bound.id,from:bound.name};
      }
      if(applied!==true)throw Error('点击结果未确认，请观察当前窗口；不要重试未知操作');
    }catch(error){
      if(windowsMcp){
        if(error.code==='MCP_NOT_DISPATCHED'){
          if(item.typedChoice)mcp.choiceNotSent=true;
          mark(args.action,'notDispatched');failedClicks.delete(clickKey);
          if(item.create){creationClicks.delete(clickKey);blankAttempted=false;if(item.typedChoice)windowsTypeAttempted=false;}
          check(signal);
          return {dispatched:false,reason:error.message,allowedActions:['observe']};
        }
        mcp.unknown=true;
      }
      if(!scrolling && error.code==='STALE_PIXELS_BEFORE_DISPATCH'){
        mark(args.action,'notDispatched');
        if(item.action==='windowsVisualInvoke' && item.verifiedBlank){
          creationClicks.delete(clickKey);
          blankAttempted=false;
        }
        const failures=(stalePixels.get(clickKey)||0)+1;
        stalePixels.set(clickKey,failures);
        if(failures<3){
          failedClicks.delete(clickKey);
          return {dispatched:false,reason:'目标像素已改变，请重新观察并使用新的引用'};
        }
      }
      throw error;
    }
    stalePixels.delete(clickKey);
    if(scrolling){
      const anchorLines=words=>words.filter(w=>Math.abs(w.x-item.x)<190).map(w=>w.label).join('\n');
      const before=anchorLines(previousWords),beforePage=observedPage;
      await new Promise(r=>setTimeout(r,450));check(signal);
      const view=await observe(bound.id,signal);
      return {...view,dispatched:true,readingPaneTextChanged:before!==anchorLines(previousWords),
        ...(beforePage && observedPage?{pageComparison:comparePages(beforePage,observedPage)}:{})};
    }
    if(item.action==='openCollectionItem' || (windowsHost && namedTarget && item.action==='openItem')){
      openedItem={windowId:bound.id,pid:bound.pid,from:bound.name};
      navigationStopped=true;
    }
    failedClicks.delete(clickKey);
    const details={...(item.prefKind?{operation:item.prefKind}:{}),
      ...(item.action==='openCollectionItem'?{gesture:'primaryDoubleClick'}:{}),hitChecks:driver.hitChecks};
    try{
      await delay(200,undefined,{signal});check(signal);
      let nextWindow=bound.id;
      if(windowsHost){
        const readWindows=()=>json(['app-windows',selected.path],signal);
        const focused=windowsMcp
          ? await require('./windows-mcp-chat.cjs').settledForeground(readWindows,signal,()=>check(signal))
          : (await readWindows()).windows.find(w=>w.focused);
        check(signal);
        const opensChooser=item.create && /^(?:新建|new)$/iu.test(item.label.trim());
        if(opensChooser && focused && focused.id!==bound.id && focused.pid===bound.pid){
          windowsChooser=windowKey(focused);
        }
        if(item.typedChoice && focused?.pid===bound.pid && windowKey(focused)!==windowKey(bound)){
          windowsTemplateWindow=windowKey(focused);
        }
        if(focused)nextWindow=focused.id;
      }
      const observation=await observe(nextWindow,signal);
      return {dispatched:true,...details,observation,instruction:item.create?'Inspect the resulting window and available document types. Verify the requested editor and empty content before reporting success. Do not repeat creation.':'Verify the requested change in this new observation before continuing.'};
    }catch(error){
      check(signal);failedClicks.add(clickKey);
      return {dispatched:true,...details,verification:'unknown',reason:error.message,allowedActions:['observe'],
        instruction:'Observe again. Do not repeat the dispatched action.'};
    }
  }};
}
async function signatureHash(path,signal){
  if(process.platform==='win32'){
    const hash=require('node:crypto').createHash('sha256');
    for await(const chunk of require('node:fs').createReadStream(path,{signal}))hash.update(chunk);
    return hash.digest('hex');
  }
  const {stderr}=await run('/usr/bin/codesign',['-dv','--verbose=4',path],{signal,timeout:8000});
  const hash=/^CDHash=([a-f0-9]+)$/m.exec(stderr)?.[1];
  if(!hash)throw Error('无法识别应用签名');
  return hash;
}
module.exports={createAppTask,tools,signatureHash};
