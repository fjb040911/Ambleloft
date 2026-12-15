'use strict';
const {setTimeout:wait}=require('node:timers/promises');

// Compare observable state, excluding short-lived refs, images and model prose.
function fingerprint(view){
  return JSON.stringify([view.windowId,view.title,view.surface,view.displayedDestination,
    view.visibleDialogTitles,view.editor,view.creationSurface,view.visibleText,view.pane?.lines,view.pane?.tailVisible,view.viewport,
    view.items?.map(i=>[i.kind,i.label,i.selected,i.checked,i.value,i.position]),view.visibleHints?.map(i=>i.label)]);
}
function pending(view){
  return !!view.waitingFor || (Array.isArray(view.items) && !view.displayedDestination && !view.queryRef && !view.blockingNotice && !view.visibleDialogTitles?.length && !view.visibleText?.length &&
    !view.editor && !view.items?.length && !view.visibleHints?.length);
}
async function readStable(sample,prior,signal,phase,sleep=wait,goal,action){
  let view=await sample(false);
  for(const ms of [180,420,800]){
    if(!pending(view) && (!prior || (goal && action!=='scroll'?evidence(view,goal)==='matched':fingerprint(view)!==prior)))break;
    if(!view.windowId || view.displayedDestination)break;
    // Hover may legitimately leave the AX tree unchanged. Wait for a tooltip once.
    if(action==='hover' && !goal && !pending(view) && ms>180)break;
    phase('waiting');
    await sleep(ms,undefined,{signal});
    signal.throwIfAborted();
    view=await sample(true,view.windowId);
  }
  if(prior){
    view.readback=pending(view)?'notReady':fingerprint(view)===prior?'unchanged':'changed';
    view.verificationGuidance=view.displayedDestination?view.instruction:'Compare the observed result with the goal. A change alone does not prove success. If unchanged or not ready, observe again. Never repeat a dispatched side effect.';
  }
  return view;
}
function preview(image,region){
  if(region){
    const r=require('./desktop-actions.cjs').regionOf(region);
    const size=image.getSize();
    const x=Math.floor(size.width*r.x/1000),y=Math.floor(size.height*r.y/1000);
    image=image.crop({x,y,width:Math.ceil(size.width*(r.x+r.width)/1000)-x,height:Math.ceil(size.height*(r.y+r.height)/1000)-y});
  }
  const {width,height}=image.getSize();
  if(!width||!height)throw Error('没有可用窗口图像');
  const scale=Math.min(region?2:1,1280/width,960/height);
  const bytes=(scale!==1?image.resize({width:Math.max(1,Math.round(width*scale))}):image).toJPEG(78);
  if(!bytes.length||bytes.length>1200000)throw Error('窗口截图超出限制');
  return {type:'image',mimeType:'image/jpeg',data:bytes.toString('base64')};
}


// Only expose a toolbar segment as navigation for an explicit page request.
// The native session rechecks the group and selected state before AXPress.
function requestedPage(task,item,elements){
  if(!item.toolbarSegment || !['AXRadioButton','AXButton'].includes(item.role) || item.action!=='click' || item.checkedState!==0)return false;
  const label=item.label.trim();
  if(!label || /发送|删除|保存|提交|发布|购买|支付|清除|移除|重置|send|delete|save|submit|publish|buy|pay|remove|reset/iu.test(label))return false;
  if(elements.filter(e=>e.label===item.label).length!==1)return false;
  const match=task?.match(/(?:^|[，,。]\s*)(?:请)?(?:给我看|打开|查看|显示|切换到)\s*([^，,。]+?)(?:页面|选项卡|视图|列表)[。.!！]?$/u);
  return match?.[1]===label;
}


// Recognise a display request only from the user's final clause and live
// selection evidence. Never infer the destination from a model expectation.
function selectionDestination(task,view){
  if(!view.title || view.displayedDestination || view.visibleDialogTitles?.length ||
     view.blockingNotice || view.queryRef || view.waitingFor || view.editor ||
     view.surface && view.surface!=='window')return;
  const norm=s=>s.normalize('NFKC').trim().toLowerCase();
  const clauses=norm(task).replace(/[。.!！]+$/u,'').split(/[,;。；，]|然后|再(?=打开|显示)|\band then\b/u);
  const clause=clauses.pop().trim();
  if(clauses.length && (clauses.length>1 || !/^(?:请)?(?:打开|使用|启动|用|open |use |launch )/u.test(clauses[0]) ||
     /滚动|阅读|读完|统计|修改|再|并|\b(?:and|read|scroll|count|edit)\b/u.test(clauses[0])))return;
  const match=clause.match(/^(?:请)?(?:给我看|让我看看|展示|显示)\s*(.+?)(列表|页面|选项卡|视图)$/u) ||
    clause.match(/^(?:please )?show (?:me )?(?:the )?(.+?) (list|page|tab|view)$/u);
  if(!match || /请勿|不要|并|然后|之后|滚动|阅读|读完|统计|\b(?:and|read|scroll|count)\b/u.test(match[1]))return;
  const title=norm(view.title).split(/\s+[–—-]\s+/u)[0];
  const rows=(view.items||[]).filter(i=>['AXRow','AXRadioButton','AXListItem','UIA ListItem','UIA TreeItem','UIA TabItem'].includes(i.kind)
    && i.label);
  const matches=rows.filter(i=>norm(i.label)===title);
  if(matches.length!==1 || matches[0].selected!==true)return;
  const selected=matches[0];
  const object=match[1].trim();
  if(object!==title){
    // A category title may omit the collection noun. Require another
    // semantic row naming that collection, e.g. "All <items>".
    if(!['列表','list'].includes(match[2])||!object.startsWith(title))return;
    const noun=object.slice(title.length).trim();
    if(!noun || !rows.some(i=>i.kind===selected.kind && ['所有'+noun,'全部'+noun,'all '+noun].includes(norm(i.label))))return;
  }
  return selected.label;
}

// Keep this per task, independent of volatile model refs. A stalled viewport
// is evidence to stop scrolling in this direction, never proof of an end.
function scrollGuard(){
  const counts=new Map();
  let frame;
  function update(current){
    if(frame!==current)counts.clear();
    frame=current;
  }
  function status(area,direction){
    const unchanged=counts.get(area+':'+direction)||0;
    return {area,direction,unchanged,blocked:unchanged>=2};
  }
  return {
    update,
    prevent(area,direction){
      const progress=status(area,direction);
      if(progress.blocked)return {code:'SCROLL_NO_PROGRESS',dispatched:false,scrollProgress:progress,
        reason:'同一区域连续两次同向滚动没有可见变化，已阻止重复滚动。',
        instruction:'Observe the window. Do not repeat this scroll. Report any unreadable extent. An unchanged view does not establish the end.',
        allowedActions:['observe']};
    },
    record(view,area,direction,unchanged){
      const key=area+':'+direction;
      if(unchanged)counts.set(key,(counts.get(key)||0)+1);
      else counts.clear();
      view.scrollProgress=status(area,direction);
      if(view.scrollProgress.blocked){
        view.instruction=view.verificationGuidance='No movement observed twice. Stop scrolling this area in this direction. Use independent evidence for the end or report what remains unverified.';
      }
      return view;
    }
  };
}

// Bound identical unsuccessful attempts, not the number of actions in a task.
function progressGuard(){
  let last,stalls=0,repeated=0;
  return result=>{
    if(result?.code==='SCROLL_NO_PROGRESS'){
      // A rejected request has no new observation and cannot reset the stall budget.
      if(++stalls>=3)return {...result,stop:true,allowedActions:[],instruction:'Stop. Report the unverified extent without further input.'};
      return result;
    }
    const view=typeof result?.observation==='object'?result.observation:result;
    if(!view?.windowId)return result;
    const current=fingerprint(view);
    // A stale action can keep yielding fresh refs to the same unusable controls.
    if(last!==current || result.dispatched===true)stalls=0;
    else stalls++;
    repeated=last===current && (view.readback==='unchanged'||view.scrollProgress?.unchanged) && result.dispatched===true?repeated+1:
      last===current?repeated:0;
    last=current;
    if(repeated>=3)return {dispatched:true,stop:true,allowedActions:[],reason:'Three dispatched actions produced no observable progress. Stop and report the unverified state.'};
    if(stalls>=3)return {dispatched:false,stop:true,allowedActions:[],reason:'Repeated observation did not yield a verified action. Stop and report the missing control or state. Do not retry or change tools.'};
    if(stalls===2)return {...result,instruction:'No progress. Reassess the returned controls. If image access is available and not yet used, observe with windowImage. Never replay a previous action.'};
    return result;
  };
}
module.exports={selectionDestination,fingerprint,pending,readStable,preview,requestedPage,progressGuard,scrollGuard};

// Expectations are evidence requests, never authorization or a reason to retry input.
function expectation(value){
  if(value===undefined)return;
  if(!value || !['visible','selected','checked','unchecked','dialog'].includes(value.state) ||
     typeof value.label!=='string'||!value.label.trim()||value.label.length>120)throw Error('需要明确的预期控件名称和状态');
  return {label:value.label.trim(),state:value.state};
}
function evidence(view,goal){
  if(!goal)return;
  if(goal.state==='selected' && view.selectedPane===goal.label)return 'matched';
  const rows=(view.items||[]).filter(i=>i.label===goal.label);
  // OCR may repeat a title or row, but only a state-bearing control can prove selection.
  const matches=goal.state==='visible'?rows:rows.filter(i=>typeof i[goal.state==='selected'?'selected':'checked']==='boolean');
  const dialog=view.visibleDialogTitles?.includes(goal.label)||
    (view.surface==='dialog'||view.surface==='popup')&&view.title===goal.label;
  if(goal.state==='dialog')return dialog?'matched':'missing';
  // Existence is not a unique action target. Repeated labels still prove visibility.
  if(goal.state==='visible' && (rows.length || view.title===goal.label || dialog || view.selectedPane===goal.label))return 'matched';
  if(!matches.length)return rows.length?'unverified':'missing';
  if(matches.length>1)return 'ambiguous';
  const row=matches[0];
  const state=goal.state==='selected'?row.selected:row.checked;
  return typeof state!=='boolean'?'unverified':state===(goal.state!=='unchecked')?'matched':'mismatch';
}
function failure(error,receipt){
  const unknown=receipt.currentDispatch==='unknown';
  const code=unknown?'DISPATCH_UNKNOWN':error.code || 'DESKTOP_BLOCKED';
  const stop=unknown||/PERMISSION|ACCESSIBILITY|TAKEOVER|REVOKED|DENIED/.test(code);
  return {code,dispatched:unknown?'unknown':receipt.currentDispatch==='dispatched',
    recovery:unknown?'Observe only. Do not repeat the interrupted action.':
      stop?'Stop input. Report the permission or control interruption.':
      'Recheck the current window and offered actions. Do not repeat a dispatched operation.'};
}
function journal(){
  const recent=[];
  let goal;
  return (result,action,requested)=>{
    const view=typeof result.observation==='object'?result.observation:result;
    if(requested)goal=requested;
    if(action && result.dispatched!==undefined){
      recent.push({action,dispatch:result.dispatched,readback:view.readback??result.verification});
      if(recent.length>5)recent.shift();
    }
    const status=goal && view.windowId?evidence(view,goal):undefined;
    const progress={recent:[...recent]};
    if(view.scrollProgress)progress.scroll=view.scrollProgress;
    if(status){
      progress.expected={...goal,status};
      if(status==='matched')goal=undefined;
      else progress.next='Expected state is not established. Check current window or inspect a region. Never repeat a side effect.';
    }
    if(view.displayedDestination){
      progress.displaySatisfied=true;
      progress.next='Leave this view visible. Finish the display request without further input. Check unrelated goals separately.';
    }
    return progress;
  };
}
Object.assign(module.exports,{expectation,evidence,failure,journal});
