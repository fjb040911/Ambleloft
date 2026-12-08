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
    const abort=()=>finish(false);
    function finish(accepted){
      if(!context.desktopApprovals.delete(id))return;
      signal.removeEventListener('abort',abort);
      win.removeListener('closed',abort);
      context.run.approvals=context.run.approvals.filter(a=>a.id!==id);
      if(!context.done&&!context.cancelled){
        context.run.status=context.run.approvals.length||context.run.questions?.some(q=>q.blocking)?'waiting':'running';
        runtime.changed(context.run);
      }
      accepted?resolve(accepted):reject(Error('本次桌面任务未获授权或已取消'));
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
    }catch{finish(false);}
  });
}

function createChatTask(runtime,context,app) {
  const {createAppTask,tools}=require('./app-task.cjs');
  const model=context.config,project=context.run.projectId;
  let busy=false,closed=false,task;
  function current(){return !closed&&!context.cancelled&&!context.done&&!context.owner.isDestroyed?.()&&context.run.projectId===project&&context.config===model;}
  function dispose(){closed=true;task?.dispose();}
  return {tools,dispose,async call(name,args,signal){
    if(!current()||busy||signal.aborted)throw Error('任务已停止或正在执行');
    busy=true;signal.addEventListener('abort',dispose,{once:true});
    try{
      const opening=!task && name===tools[0].name;
      if(opening){
        task=createAppTask(runtime,context,app,(card,s)=>requestApproval(runtime,context,app,s,card),current);
      }
      if(!task)throw Error('请先申请应用授权');
      try{
        const result=await task.call(name,args,signal);
        return {desktop:task.receipt(result),...result};
      }
      catch(error){error.desktop=task.receipt(null);
        if(opening && error.code==='APP_NOT_FOUND'){task.dispose();task=undefined;}
        else if(opening)dispose();
        throw error;}
    }finally{busy=false;signal.removeEventListener('abort',dispose);}
  }};
}
module.exports={createChatTask,requestApproval};
