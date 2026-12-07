'use strict';
const {execFile} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {executablePath} = require('./capabilities.cjs');

function validTerminalText(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 256 &&
    value.trim() === value && !value.includes('  ') && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value);
}

function splitPrompt(row) {
  const match = /^([\w.-]+@[\w.-]+:[^#$]*[#$]) ?(.*)$/u.exec(row?.line || '');
  return match && {prefix:match[1], command:match[2], y:row.y, caret:row.caret};
}

function binaryPath(app) {
  const directory = 'agent-desktop-darwin-arm64';
  return app.isPackaged ? path.join(process.resourcesPath, 'tools', directory, 'agent-desktop')
    : path.resolve(__dirname, '../../build', directory, 'agent-desktop');
}

function controls(tree, snapshot, terminal = false) {
  const elements = [];
  function visit(node) {
    if (!node || elements.length >= 250 || /password|secure/i.test(node.role) ||
        node.states?.some(s => ['protected','password'].includes(s))) return;
    const actions = node.available_actions || [];
    const label = String(node.name || node.native_id?.value || node.role).slice(0, 160);
    if (!node.states?.some(s => ['disabled','offscreen','hidden'].includes(s)) &&
        typeof node.ref_id === 'string' && node.ref_id.startsWith('@' + snapshot + ':e') &&
        /^@\w+:e\d+$/.test(node.ref_id)) {
      if (terminal && node.role === 'textfield' && node.name === 'Terminal input' &&
          node.states?.includes('focused') && actions.includes('TypeText')) {
        elements.push({id:node.ref_id, action:'typeText', role:node.role, label});
      } else if (node.role === 'scrollbar' && actions.includes('SetValue')) {
        elements.push({id:node.ref_id, action:'fill', role:node.role, label:'滚动条位置（0 至 1）'});
      } else if (['button','checkbox','radiobutton','menubutton'].includes(node.role) && actions.includes('Click')) {
        elements.push({id:node.ref_id, action:'click', role:node.role, label});
        if (node.role === 'button' && node.name)
          elements.push({id:node.ref_id, action:'doubleClick', role:node.role, label});
      }
    }
    for (const child of node.children || []) visit(child);
  }
  visit(tree);
  return elements;
}

function agentDesktopDriver(target, app) {
  const binary = binaryPath(app);
  if (process.platform !== 'darwin' || process.arch !== 'arm64' || !fs.existsSync(binary)) throw Error('未安装 agent-desktop');
  const windowId = 'w-' + target.id.split(':')[1];
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'amble-desktop-session-'));
  const env = {HOME:os.homedir(), PATH:'/usr/bin:/bin', AGENT_DESKTOP_HOME:directory};
  let identity, observation, closed = false, epoch = 0;
  const jobs = new Set();
  function run(args) {
    return new Promise((resolve,reject) => {
      if (closed) return reject(Error('会话已结束'));
      const child = execFile(binary,args,{env,timeout:4500,maxBuffer:3*1024*1024},(error,out) => {
        jobs.delete(child);
        try {
          const result = JSON.parse(out);
          if (error || !result.ok) throw Error('驱动未确认操作结果');
          resolve(result.data);
        } catch (e) { reject(e); }
      });
      jobs.add(child);
    });
  }
  async function binding() {
    const rows = await run(['list-windows', ...(identity ? ['--app',identity.app_name] : [])]);
    const row = rows.find(w => w.id === windowId && w.visible && w.accessible && w.title === target.name);
    if (!row?.process_instance || !row.pid || (identity && (identity.pid !== row.pid || identity.process_instance !== row.process_instance))) throw Error('窗口身份已改变');
    return row;
  }
  async function snapshot() {
    const data=await run(['snapshot','--app',identity.app_name,'--window-id',windowId,'--max-depth','40']);
    if(data.window?.id!==windowId || data.window.title!==target.name)throw Error('窗口身份已改变');
    return data;
  }
  const terminal=target.name.startsWith('Termius - ');
  function snapshotElements(data){
    return controls(data.tree,data.snapshot_id,terminal && identity.app_name==='Termius');
  }
  async function prompt(){
    const result=await run(['screenshot','--window-id',windowId,'--app',identity.app_name]);
    if(result.format!=='png'||!result.scale_factor)return null;
    const width=Math.round(identity.bounds.width*result.scale_factor);
    return new Promise(resolve=>{
      const child=execFile(executablePath(app),['read-prompt-png',String(width)],
        {env,timeout:2500,maxBuffer:4096},(err,out)=>{
          jobs.delete(child);
          try {resolve(err?null:splitPrompt(JSON.parse(out)));}catch{resolve(null);}
        });
      jobs.add(child);
      child.stdin.on('error',()=>{});
      child.stdin.end(Buffer.from(result.data,'base64'));
    });
  }
  async function terminalAction(before,action,value,dispatch){
    const receipt=before.verified;
    if(action==='enter'?!receipt:!validTerminalText(value))return false;
    await binding();
    if(observation!==before||closed||!dispatch())return false;
    before.verified=null;
    await run(['focus-window','--headed','--window-id',windowId,'--app',identity.app_name]);
    const read=await prompt();
    if(!read || (action==='enter'
      ? read.prefix!==receipt.prefix || read.command!==receipt.command ||
        Math.abs(read.y-receipt.y)>0.005 || read.caret!==receipt.caret
      : read.command!==''))return false;
    const fields=snapshotElements(await snapshot()).filter(e=>e.action==='typeText');
    const live=await binding();
    if(fields.length!==1 || !live.is_focused || observation!==before || closed)return false;
    if(action==='enter'){
      observation=undefined;
      await run(['press','--window-id',windowId,'--app',identity.app_name,'return']);
      return true;
    }
    await run(['type','--headed',fields[0].id,'--',value]);
    for(let attempt=0;attempt<3 && observation===before && !closed;attempt++){
      const next=await prompt();
      if(next && observation===before && next.prefix===read.prefix && next.command===value &&
         Math.abs(next.y-read.y)<0.005 && next.caret>read.caret){
        before.verified=next;
        return 'verified';
      }
    }
    return 'unverified';
  }
  function invalidate() {
    epoch++;
    observation = undefined;
    for (const child of jobs) child.kill();
  }
  return {
    canDoubleClick:true, canFill:true, canCapture:true, visualInput:false, guardedDispatch:true,
    allowed:() => !closed, invalidate,
    async open() { identity = await binding(); },
    dispose() { closed = true; invalidate(); fs.rmSync(directory,{force:true,recursive:true}); },
    async observe(token) {
      const version = epoch;
      await binding();
      const data = await snapshot();
      if (version !== epoch || data.window?.id !== windowId || data.window.title !== target.name) throw Error('观察已失效');
      const elements = snapshotElements(data);
      observation = {token,elements};
      const text=[];
      function read(node){
        if (!node || text.length>=120 || /password|secure/i.test(node.role)) return;
        if(node.role==='statictext' && node.name)text.push(String(node.name).slice(0,256));
        for(const child of node.children||[])read(child);
      }
      read(data.tree);
      return {title:target.name,elements,text};
    },
    async capture(token){
      const before=observation;
      if (!before || before.token!==token || before.captured)throw Error('截图授权已失效');
      before.captured=true;
      await binding();
      const result=await run(['screenshot','--window-id',windowId,'--app',identity.app_name]);
      if(observation!==before || result.format!=='png')throw Error('截图已失效');
      const image=require('electron').nativeImage.createFromBuffer(Buffer.from(result.data,'base64'));
      if(image.isEmpty())throw Error('窗口截图为空');
      return image;
    },
    async apply({token,id,action,value},dispatch) {
      const before = observation;
      if(!before || before.token!==token)return false;
      if(action==='enter')return terminalAction(before,action,value,dispatch);
      const item = before.elements.find(e => e.id === id && e.action === action);
      if (!item || before.token !== token) return false;
      if (action === 'typeText')return terminalAction(before,action,value,dispatch);
      if (action === 'fill' && (typeof value !== 'string' || !/^(0(\.\d+)?|1(\.0+)?)$/.test(value))) return false;
      await binding();
      if (observation !== before || closed || !dispatch()) return false;
      observation = undefined;
      if (action === 'doubleClick') {
        const version = epoch;
        await run(['focus-window','--headed','--window-id',windowId,'--app',identity.app_name]);
        const live = await binding();
        if (closed || epoch !== version || !live.is_focused) return false;
        await run(['double-click','--headed',id]);
      }
      else if (action === 'click') await run(['click',id]);
      else if (action === 'fill') await run(['set-value',id,value]);
      else return false;
      return true;
    }
  };
}
module.exports = {agentDesktopDriver,binaryPath,controls,validTerminalText,splitPrompt};
