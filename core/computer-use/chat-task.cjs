'use strict';
const {randomUUID} = require('node:crypto');
function requestApproval(runtime,context,app,signal,card) {
  return new Promise((resolve,reject)=>{
    const win=context.owner?.window;
    if(signal.aborted||context.done||context.cancelled||!win||win.isDestroyed()||win.webContents.isDestroyed()){
      reject(Error('审批窗口已关闭或任务已取消'));return;
    }
    const id='desktop-'+randomUUID();
    context.desktopApprovals??=new Map();
    const abort=()=>finish(false,true);
    function finish(accepted,cancelled=false){
      if(!context.desktopApprovals.delete(id))return;
      signal.removeEventListener('abort',abort);
      win.removeListener('closed',abort);
      context.run.approvals=context.run.approvals.filter(a=>a.id!==id);
      if(!context.done&&!context.cancelled){
        context.run.status=context.run.approvals.length||context.run.questions?.some(q=>q.blocking)?'waiting':'running';
        runtime.changed(context.run);
      }
      accepted?resolve(accepted):reject(Object.assign(Error('本次桌面任务未获授权或已取消'),{code:cancelled?'CANCELLED':'APPROVAL_DENIED'}));
    }
    context.desktopApprovals.set(id,finish);
    signal.addEventListener('abort',abort,{once:true});
    win.once('closed',abort);
    context.run.approvals.push({id,rpcId:id,method:card.method,detail:JSON.stringify(card.detail)});
    context.run.status='waiting';runtime.changed(context.run);
    try{
      win.webContents.send('extension:open-conversation',{kind:'run',recordId:context.run.id});
      if(win.isMinimized())win.restore();
      if(process.platform==='darwin')app.focus({steal:true});
      win.show();win.focus();
    }catch{abort();}
  });
}

function createChatTask(runtime,context,app) {
  const {createAppTask,tools}=require('./app-task.cjs');
  const model=context.config,project=context.run.projectId;
  let busy=false,closed=false,task,bar,paused=false,wake,needsRead=false;
  const {progressGuard,expectation,journal,failure}=require('./desktop-progress.cjs');
  const progress=progressGuard(),track=journal();
  let generation=new AbortController();
  function phase(value,bounds,detail){
    const activity=context.run.desktopActivity;
    if(closed||!activity||activity.turn!==context.turnKey)return;
    if(!bar && process.versions.electron && app.isReady?.())
      bar=require('./desktop-bar.cjs').createBar(control);
    activity.phase=paused?'paused':value;
    bar?.update(activity.app,activity.phase,bounds,paused?undefined:detail);
    runtime.changed?.(context.run);
  }
  function control(action){
    if(closed)return;
    if(action==='stop'){
      dispose();
      void runtime.stop?.(context.run.id);
    }else if(action==='pause'&&!paused){
      context.displayTurn?.disable();
      paused=true;needsRead=true;
      generation.abort();task?.invalidate();phase('paused');
    }else if(action==='resume'&&paused){
      generation=new AbortController();paused=false;
      phase('recovering');wake?.();
    }
  }
  async function waitForResume(signal){
    if(!paused)return;
    await new Promise((resolve,reject)=>{
      function finish(){
        signal.removeEventListener('abort',finish);wake=undefined;
        if(signal.aborted||closed)reject(Error('任务已停止'));else resolve();
      }
      wake=finish;signal.addEventListener('abort',finish,{once:true});
      if(signal.aborted||closed)finish();
    });
  }
  function current(){return !closed&&!context.cancelled&&!context.done&&!context.owner.isDestroyed?.()&&context.run.projectId===project&&context.config===model;}
  function dispose(){
    if(closed)return;
    closed=true;generation.abort();wake?.();bar?.close();task?.dispose();
  }
  return {tools,control,dispose,async call(name,args,signal){
    if(!current()||busy||signal.aborted)throw Error('任务已停止或正在执行');
    context.displayTurn?.begin();
    busy=true;signal.addEventListener('abort',dispose,{once:true});
    try{
      await waitForResume(signal);
      if(!current())throw Error('任务已停止');
      const active=AbortSignal.any([signal,generation.signal]);
      if(!tools.length)throw Error('不支持的 Windows 桌面驱动，请选择 windows-mcp 或 uia');
      const opening=!task && name===tools[0].name;
      if(opening){
        task=createAppTask(runtime,context,app,(card,s)=>{
          phase('approval');
          return requestApproval(runtime,context,app,s,card);
        },current,phase,()=>!paused && current() && bar?.isVisible?.()===true);
      }
      if(!task)throw Object.assign(Error('当前任务还未绑定窗口。请先用 computer_use_open_app 打开或复用应用；宿主会复用已有授权。'),{
        code:'WINDOW_NOT_BOUND',desktop:{window:null,availableActions:['computer_use_open_app'],currentDispatch:'notDispatched',
          evidence:require('./verification-receipt.cjs').receipt('native',null,'unbound')}
      });
      try{
        const expected=expectation(args.expect);
        const started=performance.now();
        let result;
        const refresh=async()=>{
          phase('recovering');
          active.throwIfAborted();
          const observation=await task.call(tools[1].name,{action:'observe'},active);
          return {dispatched:false,observation,instruction:'No action replayed. Use only a matching ref from observation.items. Never use labels, evidence IDs or image indices as refs. If none matches, report the blocker instead of repeating the action.'};
        };
        if(needsRead && name===tools[1].name && args.action!=='observe')result=await refresh();
        else{
          try{result=await task.call(name,args,active);}
          catch(error){
            if(error.code!=='STALE_DESKTOP_REF'||active.aborted)throw error;
            result={...await refresh(),code:error.code,reason:error.message};
          }
        }
        if(result.dispatched===false && result.refreshWindow && !active.aborted){
          const retry=await refresh();
          result={...retry,code:result.code,reason:result.reason};
        }
        active.throwIfAborted();
        needsRead=false;
        result=progress(result);
        const desktop=task.receipt(result);
        desktop.progress=track(result,args.action,expected);
        phase('thinking',undefined,desktop.progress.displaySatisfied?'displayed':
          desktop.progress.scroll?.blocked?'scrollStopped':undefined);
        desktop.elapsedMs=Math.round(performance.now()-started);
        if(result.dispatched===false && result.reason)desktop.failure={code:result.code||'NOT_DISPATCHED',dispatched:false,recovery:result.instruction||result.reason};
        if(!result.stop)context.displayTurn?.record(name,desktop);
        if(result.stop){desktop.availableActions=[];dispose();}
        return {...result,desktop};
      }
      catch(error){
        if(active.aborted && !closed && !signal.aborted){
          await waitForResume(signal);
          return {desktop:task.receipt(null),allowedActions:['observe'],instruction:'User paused control. Observe again. Do not repeat an interrupted action.'};
        }
        phase('recovering');error.desktop=task.receipt(null);
        error.desktop.failure=failure(error,error.desktop);
        if(opening && error.code==='APP_NOT_FOUND'){task.dispose();task=undefined;}
        else if(opening)dispose();
        throw error;}
    }finally{busy=false;signal.removeEventListener('abort',dispose);}
  }};
}
module.exports={createChatTask,requestApproval};
