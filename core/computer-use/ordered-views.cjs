'use strict';
const {scopedRequest}=require('./desktop-intent.cjs');

// Accept only an explicit series of selections in one already authorized app.
// These are user goals, not executable steps. No refs survive a new observation.
function orderedViews(task,intent){
  const body=scopedRequest(task,intent);
  if(!body)return;
  const clauses=body.replace(/[。.!！]$/u,'').split(/[,，；;]/u).map(s=>s.trim());
  if(/^(?:请)?告诉我(?:最后|当前)(?:显示的|选中的)?(?:是哪个|的)?(?:页面|分类|视图|选项卡)$/u.test(clauses.at(-1)))clauses.pop();
  if(clauses.length<2 || clauses.length>6)return;
  const labels=[];
  let mode;
  for(const clause of clauses){
    const match=clause.match(/^(先|再|然后)\s*(切换到|选择)\s*(.+)$/u);
    if(!match || (match[1]==='先')!==(labels.length===0) || mode && match[2]!==mode)return;
    mode=match[2];
    const label=mode==='选择'?match[3]:match[3].match(/^(.+?)(页面|选项卡|视图|列表)$/u)?.[1];
    if(!label || !/^[\p{L}\p{N}][\p{L}\p{N} -]{0,47}$/u.test(label.trim()) ||
       /不要|如果|取消|然后|并且|发送|删除|保存|提交|发布|支付|购买|重置|清除|移除|send|delete|save|submit|publish|pay|buy|remove|reset/iu.test(label))return;
    labels.push(label.trim());
  }
  if(new Set(labels).size!==labels.length)return;
  let target,kind,index=0,pending=false;
  return {
    sent(){pending=true;},
    observe(view,refs,windowRef){
      if(!Array.isArray(view.items)){refs.clear();return;}
      const blocked=!windowRef || !view.windowId || view.waitingFor || view.blockingNotice || view.visibleDialogTitles?.length ||
        view.surface && view.surface!=='window' || view.queryRef || view.pane || view.editor;
      const candidates=labels.map(label=>view.items.filter(row=>row.label===label && typeof row.selected==='boolean'));
      const unique=candidates.every(matches=>matches.length===1);
      const rows=candidates.map(matches=>matches[0]);
      const supported=!blocked && unique && rows.every((row,i)=>{
        if(row.kind!==rows[0].kind || (kind && kind!==row.kind))return false;
        const item=refs.get(row.ref);
        // Windows drops the reference after dispatch. The selected state is
        // still observable, but must never turn back into a click candidate.
        if(!item)return !!target && !row.ref && row.alreadyDispatched===true &&
          row.source==='semantic' && ['UIA ListItem','UIA TreeItem'].includes(row.kind) &&
          (i<index || (i===index && pending));
        if(item.create || item.toggle || item.verifyLabel)return false;
        if(item.source==='semantic')return item.mcpNavigation && ['UIA ListItem','UIA TreeItem'].includes(row.kind);
        if(item.action==='select' && row.kind==='AXRadioButton')return true;
        if(mode==='选择')return item.action==='select' && ['AXRow','AXListItem'].includes(row.kind);
        return item.toolbarSegment && item.action==='click' && ['AXRadioButton','AXButton'].includes(row.kind);
      }) && rows.filter(row=>row.selected).length<=1;
      if(supported && !target){target=windowRef;kind=rows[0].kind;}
      const live=supported && target===windowRef;
      if(live && rows[index]?.selected && (!index || pending)){index++;pending=false;}
      const verified=live && (!index || rows[index-1].selected);
      const next=verified && !pending && !rows[index]?.selected ? rows[index] : undefined;
      const complete=verified && index===labels.length;
      // Keep context visible but remove stale, unrelated and out-of-order actions.
      for(const key of refs.keys())if(key!==next?.ref)refs.delete(key);
      delete view.keyboard;
      delete view.directMatches;
      delete view.queryRef;
      if(view.pane)delete view.pane.scrollDownRef;
      for(const row of view.items){
        if(row===next){
          const op=refs.get(row.ref);
          if(op.toolbarSegment)op.page=true;
          op.ordered=true;
          row.interaction='navigate';
          row.actions=op.actions=['navigate'];
        }else{
          delete row.ref;delete row.actions;delete row.interaction;
        }
      }
      view.allowedActions=next?['observe','navigate']:['observe'];
      if(!target){
        view.instruction='No verified selection group yet. Observe the requested window again. Do not use a different control.';
        return;
      }
      view.selectionProgress={verified:labels.slice(0,index),complete};
      view.instruction=complete?'All requested selections were observed in order. Report the visible result.':
        next?'Only navigate to the next requested selection using its current ref. Verify the result.':
          'Selection not verified in the original window. Observe again without repeating an action.';
    }
  };
}
module.exports={orderedViews};
