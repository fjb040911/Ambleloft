'use strict';
const {randomUUID} = require('node:crypto');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const fs = require('node:fs/promises');
const path = require('node:path');
const {agentDesktopDriver,binaryPath} = require('./agent-desktop-driver.cjs');
const {executablePath} = require('./capabilities.cjs');
const execute = promisify(execFile);
const text = {type:'string'};
const schema = (properties,required) => ({type:'object',properties,required,additionalProperties:false});
const tools = [
  {name:'computer_use_request_task',description:'Ask the user for turn-scoped Computer Use access in a native approval card. Supports disk usage in one saved Termius connection via agent-desktop. No access before approval.',
   inputSchema:schema({app:{enum:['Termius'],type:'string'},target:text,command:{type:'string',enum:['df -h']}},['app','target','command'])},
  {name:'computer_use_task_action',description:'Use granted agent-desktop access. launch opens Termius. observe lists eligible controls for the target. doubleClick and typeText require the observed ref. typeText takes the approved command as value and verifies readback. enter consumes its verified receipt. readResult reads the completed disk table.',
   inputSchema:schema({action:{type:'string',enum:['launch','observe','doubleClick','typeText','enter','readResult']},ref:text,value:text},['action'])}
];

function requestApproval(runtime,context,app,target,signal,card) {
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
    context.run.approvals.push({id,rpcId:id,method:card?.method||'computerUse/task/requestApproval',detail:JSON.stringify(card?.detail||{
      command:'df -h',reason:'本轮 Computer Use · agent-desktop · Termius · '+target+'。允许打开或复用此连接、读取该窗口、键入并核对命令，最多提交一次。结果截图保存在本机，磁盘用量返回当前模型。'
    })});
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
  let asked=false,target,identity,driver,title,token,eligible=[],busy=false,closed=false;
  let typed=false,verified=false,spent=false,submitted=false,opened=false,connectionAttempted=false;
  const model=context.config,project=context.run.projectId;
  function current(){return !closed&&!context.cancelled&&!context.done&&!context.owner.isDestroyed?.()&&context.run.projectId===project&&context.config===model;}
  let appTask;
  function dispose(){closed=true;appTask?.dispose();driver?.dispose();driver=undefined;}
  async function cli(args,signal){
    const {stdout}=await execute(binaryPath(app),args,{signal,timeout:6000,maxBuffer:3*1024*1024});
    const result=JSON.parse(stdout);
    if(!result.ok)throw Error('agent-desktop 未确认窗口状态');
    return result.data;
  }
  async function windowDriver(signal){
    const rows=(await cli(['list-windows','--app','Termius'],signal)).filter(w=>w.app_name==='Termius'&&w.visible&&w.accessible&&
      (w.title==='Termius'||w.title==='Termius - '+target)&&(!identity||w.id===identity.id&&w.pid===identity.pid&&w.process_instance===identity.process_instance));
    if(rows.length!==1||!/^w-\d+$/.test(rows[0].id)||!rows[0].pid||!rows[0].process_instance)throw Error('无唯一可访问的授权窗口，请检查 Termius 与系统权限');
    const row=rows[0];
    if(!current())throw Error('授权已失效');
    identity??=row;
    if(!driver||title!==row.title){
      driver?.dispose();token=undefined;verified=false;eligible=[];
      title=row.title;driver=agentDesktopDriver({id:'window:'+row.id.slice(2)+':0',name:title},app);
      await driver.open();
    }
    return driver;
  }
  async function act(args,signal){
    const {action,ref,value}=args;
    if(action==='launch'){
      if(opened||typed||identity)throw Error('窗口启动或绑定已经发生');
      opened=true;await cli(['launch','Termius'],signal);return {opened:true};
    }
    const d=await windowDriver(signal);
    const live=()=>current()&&!signal.aborted;
    if(!live())throw Error('任务已停止');
    if(action==='observe'){
      if(verified)return {title,readback:'df -h',verified:true};
      token=randomUUID();
      const view=await d.observe(token);
      eligible=view.elements.filter(e=>title==='Termius' ? e.action==='doubleClick'&&(e.label===target||e.label.startsWith(target+' ssh,')) : e.action==='typeText'&&e.label==='Terminal input');
      return {title,elements:eligible};
    }
    if(action==='enter'){
      if(!verified||spent)throw Error('缺少完整回读或提交权已消费');
      spent=true;verified=false;
      submitted=await d.apply({token,action},live)===true;
      if(!submitted)throw Error('提交未确认，请人工检查窗口');
      return {returnDispatched:true};
    }
    if(action==='readResult'){
      if(!submitted||title!=='Termius - '+target)throw Error('没有本轮已提交的查询');
      const readToken=randomUUID();await d.observe(readToken);
      const png=(await d.capture(readToken)).toPNG();
      const output=await new Promise((resolve,reject)=>{
        const child=execFile(executablePath(app),['read-disk-table'],{signal,timeout:8000,maxBuffer:32768},(err,out)=>err?resolve(null):resolve(out));
        child.stdin.on('error',()=>{});child.stdin.end(png);
      });
      if(!live())throw Error('任务已停止');
      const dir=path.join(runtime.directory,'computer-use-results',context.key);
      await fs.mkdir(dir,{recursive:true,mode:0o700});
      await fs.writeFile(path.join(dir,'window.png'),png,{mode:0o600});
      return {diskTable:output?JSON.parse(output):null,window:title,screenshotSaved:true,note:'Report every recognized mount with its size, used, available and use percentage. Distinguish mounts sharing storage. If incomplete, report the limitation; never resubmit.'};
    }
    if(!token||eligible.length!==1||eligible[0].id!==ref||eligible[0].action!==action)throw Error('需要当前窗口中唯一匹配的控件');
    eligible=[];
    if(action==='doubleClick'&&!typed&&!connectionAttempted){connectionAttempted=true;return {applied:await d.apply({token,id:ref,action},live)};}
    if(action!=='typeText'||typed||value!=='df -h')throw Error('超出本轮授权或键入权已消费');
    typed=true;
    verified=await d.apply({token,id:ref,action,value},live)==='verified';
    return {verified,readback:verified?value:null};
  }
  const generic=require('./app-task.cjs');
  return {tools:[...tools,...generic.tools],dispose,async call(name,args,signal){
    if(!current()||busy||signal.aborted)throw Error('任务已停止或正在执行');
    busy=true;signal.addEventListener('abort',dispose,{once:true});
    try{
      if(generic.tools.some(t=>t.name===name)){
        if(name===generic.tools[0].name){
          if(asked)throw Error('本轮已申请过桌面授权');
          asked=true;
          appTask=generic.createAppTask(runtime,context,app,(card,s)=>requestApproval(runtime,context,app,null,s,card),current);
        }
        if(!appTask)throw Error('请先申请应用授权');
        try{return await appTask.call(name,args,signal);}catch(error){if(name===generic.tools[0].name)appTask.dispose();throw error;}
      }
      if(name===tools[0].name){
        if(asked||args.app!=='Termius'||typeof args.target!=='string'||!/^\w[\w.-]{0,62}$/.test(args.target)||args.command!=='df -h')throw Error('不支持此授权范围或已申请过');
        asked=true;await requestApproval(runtime,context,app,args.target,signal);
        if(!current())throw Error('任务已停止');
        target=args.target;return {approved:true,app:'Termius',target,command:'df -h',maxSubmissions:1};
      }
      if(name!==tools[1].name||!target)throw Error('请先申请本轮 Computer Use 授权');
      return await act(args,signal);
    }finally{busy=false;signal.removeEventListener('abort',dispose);}
  }};
}
module.exports={createChatTask,requestApproval};
