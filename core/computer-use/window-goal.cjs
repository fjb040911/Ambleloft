'use strict';

// The user supplies the final title. A tool hint, the focused window and
// content visible inside the window cannot supply or change this goal.
function windowGoal(task){
  const suffix=task.trim().match(/(?:^|[，,。；;！!？?]\s*)(?:请\s*)?(?:最后|最终)\s*(?:停留在|停在|切回|回到)\s*(?:「([^」\n]+)」|“([^”\n]+)”|"([^"\n]+)"|([^，,。；;！!？?「」“”"\n]+?))\s*窗口[。！!]?$/u);
  if(!suffix)return;
  const title=suffix.slice(1).find(Boolean).trim();
  if(!title || title.length>160 || /[\p{Cc}\p{Cf}]/u.test(title))return;
  const onlyObserve=/(?:^|[，,。；;]\s*)只读(?:[，,。；;]|$)/u.test(task) &&
    !/滚动|翻页|展开|搜索|查找/u.test(task);
  const sameTitle=w=>w.name?.normalize('NFC')===title.normalize('NFC');
  let pinned;
  function resolve(windows){
    if(pinned && windows.some(w=>w.id===pinned.id && (w.pid!==pinned.pid || !sameTitle(w))))
      return {status:'changed'};
    const candidates=windows.filter(sameTitle);
    if(candidates.length!==1)return {status:candidates.length?'ambiguous':'missing'};
    const {id,pid}=candidates[0];
    pinned??={id,pid};
    if(id!==pinned.id || pid!==pinned.pid)return {status:'changed'};
    return {status:'pending',windowId:id};
  }
  return {onlyObserve,resolve,record(view,windows,bound){
    const goal=resolve(windows);
    const foreground=windows.filter(w=>w.foreground??w.focused);
    const current=foreground.length===1 && foreground[0];
    const obstructed=view.waitingFor || view.blockingNotice || view.visibleDialogTitles?.length ||
      view.surface && view.surface!=='window' || current?.hasSheet;
    if(obstructed)goal.status='blocked';
    else if(goal.status==='pending' && current && current.id===goal.windowId &&
      current.pid===bound?.pid && current.id===bound.id && view.windowId===bound.id &&
      sameTitle(bound) && view.title===bound.name)goal.status='foreground';
    goal.guidance=goal.status==='foreground'?
      'The requested final window is in front. No click needed. If all other goals are verified, answer now.':
      goal.status==='pending'?'After other goals, observe this windowId to leave it in front. Do not click to focus.':
        'Final window not verified. Do not guess, dismiss a dialog or force focus.';
    view.finalWindow=goal;
    if(!onlyObserve)return;
    view.allowedActions=['observe'];
    delete view.keyboard;delete view.queryRef;delete view.allowedCommands;delete view.directMatches;
    if(view.pane)delete view.pane.scrollDownRef;
    for(const item of view.items||[]){
      delete item.ref;delete item.actions;delete item.interaction;
    }
    view.instruction='Read only. Observe listed window IDs for the requested content. '+goal.guidance;
  }};
}
module.exports={windowGoal};
