'use strict';
const {randomUUID}=require('node:crypto');
const {imageInputCapability}=require('../../electron/model-capabilities.cjs');
const {SessionAudit}=require('./session-audit.cjs');
const {openBrowser,bindBrowser,browserAction}=require('./browser-session.cjs');
const states=['待办','进行中','已完成'];
const empty={type:'object',properties:{},additionalProperties:false};
const tools=[
 {name:'computer_use_observe',description:'Read the authorized local task status window.',inputSchema:empty},
 {name:'computer_use_preview_draft',description:'Propose one status change for user review.',inputSchema:{type:'object',properties:{observationId:{type:'string'},status:{type:'string',enum:states}},required:['observationId','status'],additionalProperties:false}}
];
class OfficeSessions {
 constructor(directory){this.sessions=new Map();this.audit=new SessionAudit(directory);}
 get(run,owner){const s=this.sessions.get(run);return s?.owner===owner?s:null;}
 snapshot(run,owner,project){const s=this.get(run,owner);return {available:true,records:this.audit.read(run,s?s.project:project),session:s?{id:s.id,browser:!!s.browser,native:!!s.native,visualInput:s.driver?.visualInput!==false,nativeCapture:!!s.native&&!!s.driver?.canCapture,images:!!s.images,target:s.driver?.address?.()||s.target,state:s.state,status:s.status,pending:s.pending,history:s.events.slice(),canUndo:s.undo.length>0}:null};}
 record(s,kind,evidence){
  if(s.browser)this.audit.append(s,kind,evidence);
  s.events.push({kind,at:new Date().toISOString(),status:s.status,...(evidence?{evidence}:{})});
  if(s.events.length>100)s.events.shift();
 }
 async open(run,owner,project,target,images,parent){
  if(this.sessions.has(run)||[...this.sessions.values()].some(x=>x.owner===owner))throw Error('请选择一个目标并先结束已有会话');
  if(!['任务登记','交付复核'].includes(target))return openBrowser(this,run,owner,project,target,images);
  const {BrowserWindow,session}=require('electron');
  if(!BrowserWindow||!process.versions.chrome)throw Error('缺少离线 Electron Chromium 运行时');
  const id=randomUUID(),partition=session.fromPartition('office-'+id);
  partition.setPermissionRequestHandler((_w,_p,cb)=>cb(false));
  partition.setPermissionCheckHandler(()=>false);
  partition.webRequest.onBeforeRequest((d,cb)=>cb({cancel:!d.url.startsWith('data:text/html,')}));
  partition.on('will-download',e=>e.preventDefault());
  const win=new BrowserWindow({parent,width:620,height:380,show:false,autoHideMenuBar:true,webPreferences:{session:partition,nodeIntegration:false,sandbox:true,contextIsolation:true,devTools:false,webSecurity:true}});
  const s={run,owner,project,target,id,images,win,status:states[0],state:'opening',events:[],undo:[],pending:null,observation:null};
  this.sessions.set(run,s);
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',e=>e.preventDefault());
  win.once('closed',()=>{if(this.sessions.get(run)===s)this.sessions.delete(run);});
  try{await win.loadURL('data:text/html,'+encodeURIComponent('<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;"><title>'+target+'</title><main><h1>'+target+'</h1><p>会话草稿 · 关闭后丢弃</p><dl><dt>当前状态</dt><dd id="status">待办</dd></dl></main>'));
   win.show();s.state='ready';this.record(s,'已授权');return this.snapshot(run,owner);
  }catch(e){if(!win.isDestroyed())win.destroy();throw e;}
 }
 clear(s){s.pending=null;s.observation=null;}
 async action(run,owner,id,action,arg){
  const s=this.get(run,owner);if(!s||s.id!==id)throw Error('会话已失效');
  if(action==='end'){await this.closeRun(run);return this.snapshot(run,owner);}
  if(s.browser)return browserAction(this,s,action,arg);
  if(s.state==='writing')throw Error('正在核对页面');
  if(action==='pause'&&s.state==='ready'){this.clear(s);s.state='paused';}
  else if(action==='resume'&&s.state==='paused'){s.state='ready';}
  else if(action==='reject'&&s.state==='ready'&&s.pending&&s.pending.id===arg){this.clear(s);}
  else {
   let next;
   if(action==='apply'&&s.state==='ready'&&s.pending&&s.pending.id===arg)next=s.pending.status;
   else if(action==='edit'&&s.state==='paused'&&states.includes(arg))next=arg;
   else if(action==='undo'&&['ready','paused'].includes(s.state)&&s.undo.length)next=s.undo.at(-1);
   else throw Error('操作无效或草稿已过期');
   const before=s.state;s.state='writing';this.clear(s);
   try{const actual=await s.win.webContents.executeJavaScript('document.getElementById("status").textContent='+JSON.stringify(next));
    if(actual!==next)throw Error('状态写入未核实');
    if(action==='undo')s.undo.pop();else s.undo.push(s.status);
    s.status=next;s.state=before;
   }catch(e){s.state='error';throw e;}
  }
  this.record(s,action);return this.snapshot(run,owner);
 }
 bind(run,owner,getConfig,project){const s=this.get(run,owner);if(!s)return;
  if(s.project!==project)throw Error('会话项目已改变');
  const config=getConfig();if(config?.modelToolCalls?.[config.model]==='unsupported')throw Error('当前模型不支持工具调用，请切换模型后继续');
  if(s.browser)return bindBrowser(this,s,getConfig);
  return {tools:()=>s.state==='ready'?tools:[],call:async(name,args,signal)=>{
   const check=()=>{if(signal?.aborted||this.get(run,owner)!==s||s.state!=='ready')throw Error('会话已暂停或关闭');};check();
   if(name==='computer_use_observe'&&args&&Object.keys(args).length===0){
    const token=randomUUID();s.observation=token;
    const snapshot=await s.win.webContents.executeJavaScript('document.querySelector("main").innerText');
    const content=[{type:'text',text:JSON.stringify({observationId:token,snapshot})}];
    if(s.images&&imageInputCapability(getConfig())==='supported'){const image=await s.win.webContents.capturePage();content.push({type:'image',mimeType:'image/png',data:image.toPNG().toString('base64')});}
    check();if(s.observation!==token)throw Error('观察已失效');this.record(s,'已观察');return {content};
   }
   if(name==='computer_use_preview_draft'&&typeof args?.observationId==='string'&&args.observationId===s.observation&&Object.keys(args).length===2&&states.includes(args.status)){
    s.observation=null;s.pending={id:randomUUID(),status:args.status};this.record(s,'等待确认');return {content:[{type:'text',text:'等待用户确认'}]};
   }
   throw Error('无效的操作或观察已过期');
  }};
 }
 async stop(run){const s=this.sessions.get(run);if(s?.state==='ready')await this.action(run,s.owner,s.id,'pause');}
 async closeRun(run){const s=this.sessions.get(run);if(s){this.sessions.delete(run);try{if(s.browser){
   const writing=s.state==='writing',checkId=s.writingCheckId??s.dispatchTicket?.checkId??s.operation?.checkId;
   const evidence=checkId?require('./verification-receipt.cjs').receipt(s.native?'native':'browser',s.id,writing?'unknown':'notDispatched',checkId):undefined;
   this.record(s,writing?'结果未知':'授权已撤销',evidence);
  }}finally{await s.driver?.dispose?.();if(s.win&&!s.win.isDestroyed?.())s.win.destroy();}}}
 async closeOwner(owner){for(const s of this.sessions.values())if(s.owner===owner)await this.closeRun(s.run);}
 async shutdown(){for(const run of this.sessions.keys())await this.closeRun(run);}
}
module.exports={OfficeSessions};
