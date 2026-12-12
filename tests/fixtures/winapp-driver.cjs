'use strict';
const path = require('node:path');
const fs = require('node:fs/promises');
const {createHash} = require('node:crypto');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');

const runFile = promisify(execFile);
const binaryHash = '2f39de49b8ae37017d1c7b168883834f7a7eb607facc8c1de62ab114454892e7';

async function installedBinary() {
  const root = process.env.ProgramW6432 || process.env.ProgramFiles;
  if (process.arch !== 'x64' || !root) throw Error('WinApp 需要 Windows x64');
  const binary = path.join(root, 'WindowsApps', 'winapp_0.8.0.0_x64__8wekyb3d8bbwe', 'winapp.exe');
  const data = await fs.readFile(binary).catch(() => { throw Error('未找到已安装的 WinApp CLI 0.8.0 x64 MSIX'); });
  if (createHash('sha256').update(data).digest('hex') !== binaryHash) throw Error('WinApp CLI 文件校验失败');
  return binary;
}

async function readJson(binary, args, signal) {
  const env = {WINAPP_CLI_TELEMETRY_OPTOUT:'1', WINAPP_CLI_UPDATE_CHECK:'0'};
  for (const key of ['SystemRoot','WINDIR','SystemDrive','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  try {
    const {stdout} = await runFile(binary, args, {
      signal, timeout:10000, maxBuffer:args[0]==='winapp-capture'?12*1024*1024:2*1024*1024, windowsHide:true,
      cwd:path.dirname(binary), env
    });
    return JSON.parse(stdout.replace(/^\uFEFF/, ''));
  } catch (error) {
    // execFile errors contain command lines, stdout and stderr. Keep these local.
    if (signal.aborted) throw Error('窗口观察已取消');
    throw Error('窗口观察失败，请核对前台目标、安装版本及系统权限');
  }
}

const selectionRoles = new Set(['ListItem','TabItem','TreeItem']);
const safeSelector = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,79}$/;

function project(snapshot, surface) {
  const window = snapshot?.windows?.[0];
  if (snapshot?.windows?.length !== 1 || window?.hwnd !== surface.surface ||
      (window.title ?? '') !== surface.title || !Array.isArray(window.elements)) {
    throw Error('WinApp 返回的窗口与授权窗口不匹配');
  }
  const items = [];
  const selectors = new Map();
  function visit(nodes, ancestors) {
    if (ancestors.length > 16) return;
    for (const el of nodes) {
      if (!el || typeof el.type !== 'string' || el.isOffscreen || el.isPassword ||
          el.type === 'Edit' || el.type === 'PasswordBox') continue;
      // A selectable row can also support renaming. Keep only its accessible
      // name and geometry, never its editable value or editor descendants.
      const selectable = selectionRoles.has(el.type);
      if (el.isEditable && !selectable) continue;
      const label = typeof el.name === 'string' ? el.name.trim() : '';
      const {x,y,width,height} = el;
      const visible = [x,y,width,height].every(Number.isFinite) && width > 0 && height > 0;
      if (label && label.length <= 160 && visible) {
        const item = {kind:'UIA '+el.type,label,ancestors,position:{x,y,width,height}};
        const invokable = el.isInvokable===true && ['ListItem','Button','MenuItem','SplitButton','TreeItem'].includes(el.type);
        if (el.isEnabled === true && (selectable || invokable) &&
            typeof el.selector==='string' && safeSelector.test(el.selector)) {
          item.actions=[...(selectable?['select']:[]),...(invokable?['click']:[])];
          item.selector = el.selector;
          selectors.set(el.selector,(selectors.get(el.selector)||0)+1);
        }
        items.push(item);
      }
      if (!el.isEditable && Array.isArray(el.children)) visit(el.children,[...ancestors,el.type]);
    }
  }
  visit(window.elements,[]);
  const refs = new Map();
  const visible = items.slice(0,160).map(({selector,...item},index)=>{
    if (selector && selectors.get(selector)===1) {
      item.id = String(index+1);
      refs.set(item.id,{selector,...item});
    } else delete item.actions;
    return item;
  });
  return {items:visible,refs,truncated:items.length>visible.length};
}

// Screen-space UIA rectangles must belong to this exact captured frame.
function localRegion(position,bounds,peers) {
  if (!bounds || ![bounds.x,bounds.y,bounds.width,bounds.height].every(Number.isSafeInteger)) return;
  const left=position.x-bounds.x, top=position.y-bounds.y;
  if (left<0 || top<0 || left+position.width>bounds.width || top+position.height>bounds.height ||
      position.height>160 || position.height<3 || position.width<3) return;
  // Keep nearby text as OCR context, but only score the target rectangle.
  const rows=peers.filter(p=>p.x===position.x && p.height===position.height &&
    Math.abs(p.y-position.y)<=position.height*1.5);
  const start=Math.min(position.y,...rows.map(p=>p.y))-bounds.y;
  const x=Math.max(0,Math.floor(left)-4);
  const y=Math.max(0,Math.floor(Math.max(top+position.height-180,start-position.height-2)));
  if (position.height<=48 && position.width>=240) {
    return {x,y,width:Math.min(240,bounds.width-x),height:Math.min(180,bounds.height-y,Math.max(100,Math.ceil(top+position.height-y+4)))};
  }
  const tightY=Math.max(0,Math.floor(top)-4);
  return {x,y:tightY,width:Math.min(720,bounds.width-x,Math.ceil(left+position.width)+4-x),
    height:Math.min(bounds.height-y,Math.ceil(top+position.height)+4-tightY)};
}

function sameSurface(a,b) {
  return a.foreground===b.foreground && a.identity===b.identity && a.surface===b.surface && a.surfaceIdentity===b.surfaceIdentity &&
    a.title===b.title && a.surfacePid===b.surfacePid;
}

function createWinAppDriver(target,probe,{resolveBinary=installedBinary,run=readJson,
    recognize=require('../../core/computer-use/windows-ocr.cjs').recognize}={}) {
  const hwnd = /^window:([1-9]\d*):\d+$/.exec(target.id)?.[1];
  if (!hwnd || !Number.isSafeInteger(Number(hwnd)) || !target.exe || !Number.isSafeInteger(target.pid) ||
      target.pid<=0 || target.pid===process.pid) throw Error('WinApp 需要可验证的应用进程和窗口');
  let active, identity, binary, observed, closed=false;
  function invalidate() {
    active?.abort();
    active=undefined;
    observed=undefined;
  }
  function begin(parent) {
    if (closed) throw Error('窗口会话已关闭');
    invalidate();
    active=new AbortController();
    const signal=parent ? AbortSignal.any([active.signal,parent]) : active.signal;
    signal.throwIfAborted();
    return signal;
  }
  async function guard(signal,expected,capture=false) {
    signal.throwIfAborted();
    const result=await run(probe,[capture?'winapp-capture':'winapp-observation-guard',hwnd,target.exe,String(target.pid)],signal);
    signal.throwIfAborted();
    if (result.name!==target.name || !result.identity || !result.surfaceIdentity ||
        !Number.isSafeInteger(result.surface) || result.surface<=0 || !Number.isSafeInteger(result.surfacePid) ||
        result.surfacePid<=0 || typeof result.title!=='string' ||
        (identity && identity!==result.identity) || (expected && !sameSurface(expected,result))) {
      throw Error('授权窗口或弹窗身份已改变');
    }
    identity=result.identity;
    return result;
  }
  async function inspect(signal,expected) {
    const surface=await guard(signal,expected);
    const snapshot=await run(binary,['ui','inspect','-w',String(surface.surface),'--depth','16','--hide-offscreen','--json'],signal);
    await guard(signal,surface);
    return {surface,...project(snapshot,surface)};
  }
  async function resolveControl(surface,item,signal,canonical,invoke=false) {
    const result=await run(binary,['ui','get-property',canonical ?? item.selector,'-w',String(surface.surface),
      '--type',item.kind.slice(4),'--property',invoke?'Name':'IsSelected','--json'],signal);
    const el=result.element;
    // Inspect may use an AutomationId while get-property returns a runtime slug.
    // Pin the latter only after verifying the exact row from the fresh tree.
    if (typeof el?.selector!=='string' || !safeSelector.test(el.selector) ||
        result.elementId!==el.selector || (canonical && canonical!==el.selector) ||
        el.name!==item.label || el.type!==item.kind.slice(4) || el.isEnabled!==true ||
        el.isOffscreen!==false || el.isPassword ||
        Object.entries(item.position).some(([key,value])=>el[key]!==value) ||
        (invoke ? result.properties?.Name!==item.label : !['True','False'].includes(result.properties?.IsSelected))) throw Error('无法核对控件状态');
    return {selector:el.selector,selected:result.properties.IsSelected==='True'};
  }
  return {
    canCapture:false,visualInput:false,canFill:false,winApp:true,
    allowed:()=>!closed,invalidate,
    dispose(){closed=true;invalidate();},
    async open(){
      const signal=begin();
      binary=await resolveBinary();
      await guard(signal);
    },
    async observe(token,_reading,parent){
      const signal=begin(parent);
      binary ??= await resolveBinary();
      const view=await inspect(signal);
      signal.throwIfAborted();
      observed={...view,token,time:Date.now()};
      return {winApp:true,headings:[view.surface.title],elements:[],items:view.items,
        truncated:view.truncated,popup:view.surface.surface!==Number(hwnd),
        crossProcess:view.surface.surfacePid!==target.pid};
    },
    async observeWindowsPixels(token,{visualLabel,shareImages,discoverLabel},han,parent){
      const view=observed;
      if (!view || view.token!==token) throw Error('窗口观察已过期');
      const signal=AbortSignal.any([active.signal,parent]);
      const frame=await guard(signal,view.surface,true);
      if (!frame.png) throw Error('无法截取授权窗口');
      const png=Buffer.from(frame.png,'base64');
      const full=await recognize(png,han,signal).catch(()=>null);
      signal.throwIfAborted();
      const words=full ? [...full] : [];
      const positions=view.items.filter(i=>i.id).map(i=>i.position);
      const localChecks=[];
      const regions=new Map();
      const truncated=words.length>120;
      const whole=words.slice(0,120).map(w=>w.label);
      const matches=label=>visualLabel ? label===visualLabel : discoverLabel?.(label);
      for (const {label,position,id} of view.items) {
        if (!id || !matches(label)) continue;
        const region=localRegion(position,frame.bounds,positions);
        if (!region) continue;
        const chinese=/\p{Script=Han}/u.test(label);
        const key=JSON.stringify([region,chinese]);
        if (!regions.has(key)) regions.set(key,await recognize(png,chinese,signal,region).catch(()=>null));
        const local=regions.get(key);
        signal.throwIfAborted();
        const hit=local?.find(w=>{
          const x=w.x+w.width/2+region.x+frame.bounds.x,y=w.y+w.height/2+region.y+frame.bounds.y;
          return w.label===label && x>=position.x && x<position.x+position.width &&
            y>=position.y && y<position.y+position.height;
        });
        localChecks.push({label,position,status:hit?'matched':local?'unconfirmed':'unavailable'});
        if (hit) words.push({...hit,x:hit.x+region.x,y:hit.y+region.y});
        if (localChecks.length===3) break;
      }
      await guard(signal,view.surface);
      if (!full && !localChecks.length) throw Error('窗口 OCR 不可用');
      const result={wholeUnavailable:!full,visibleText:whole,truncated,localChecks,candidates:[]};
      if (shareImages) {
        const image=require('electron').nativeImage.createFromBuffer(png);
        const size=image.getSize();
        for (const word of words) {
          if (visualLabel ? word.label!==visualLabel : !discoverLabel?.(word.label)) continue;
          const x=Math.floor(word.x),y=Math.floor(word.y);
          const width=Math.ceil(word.width),height=Math.ceil(word.height);
          if (x<0 || y<0 || width<3 || height<3 || width>320 || height>140 || x+width>size.width || y+height>size.height) continue;
          const crop=image.crop({x,y,width,height}).toPNG();
          if (crop.length<=120000) result.candidates.push({label:word.label,x,y,crop});
          if (result.candidates.length===4) break;
        }
      }
      return result;
    },
    async apply({token,id,action},parent,check){
      const view=observed;
      const item=view?.refs.get(id);
      if (!item || !token || token!==view.token || !item.actions.includes(action)) return false;
      const invoke=action==='click';
      if (invoke && typeof check!=='function') return false;
      const signal=begin(parent);
      let before;
      try {
        const fresh=await inspect(signal,view.surface);
        if (JSON.stringify(fresh.refs.get(id))!==JSON.stringify(item)) throw Error('控件已改变');
        before=await resolveControl(view.surface,item,signal,undefined,invoke);
        await guard(signal,view.surface);
        if (Date.now()-view.time>60000 || before.selected) throw Error(before.selected?'条目已选中':'观察已过期');
        signal.throwIfAborted();
        check?.();
        signal.throwIfAborted();
      } catch(error) {
        throw Object.assign(Error(error.message),{code:'WINAPP_NOT_DISPATCHED'});
      }
      const method=invoke?'invoke':'select';
      const result=await run(binary,['ui','invoke',before.selector,'-w',String(view.surface.surface),
        '--type',item.kind.slice(4),'--action',method,'--json'],signal);
      if (result.hwnd!==view.surface.surface || result.performedAction!==method || result.elementId!==before.selector) {
        throw Error('动作回执不完整，结果未知，请勿重复');
      }
      if (invoke) return true; // Dispatch only. Verify the new surface by observing again.
      await guard(signal,view.surface);
      const after=await resolveControl(view.surface,item,signal,before.selector);
      await guard(signal,view.surface);
      if (!after.selected) throw Error('选择结果未核实，请勿重复');
      return true;
    }
  };
}
module.exports={createWinAppDriver};
