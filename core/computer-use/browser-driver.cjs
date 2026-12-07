'use strict';
const {randomUUID} = require('node:crypto');

function targetURL(raw) {
  if(typeof raw!=='string'||raw.length>4096)throw Error('网页地址无效');
  let url;
  try { url = new URL(raw); } catch { throw Error('请输入完整网页地址'); }
  if (url.username || url.password || !(url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)))) {
    throw Error('目标须使用 HTTPS 或本机回环 HTTP 地址，且不能包含登录凭据');
  }
  return url;
}

// This function executes in an isolated Chromium world. Node references never enter the webpage.
function inspectPage(token) {
  const controls = new Map();
  // The document's isolated world survives new observations. Remember approved
  // field values across reads so a fresh submit preview cannot bless a changed value.
  const formInputs=globalThis.ambleVerifiedFormInputs ??= new WeakMap();
  function verifiedForm(el){
    if(el.type!=='submit'||!el.form)return true;
    for(const [field,expected] of formInputs.get(el.form) ?? []){
      if(!field.isConnected||field.form!==el.form||field.value!==expected)return false;
    }
    return true;
  }
  const editableTypes=['text','search','email','tel','url'];
  function linkTarget(el){
    return (el.getAttribute('target')??document.querySelector('base[target]')?.getAttribute('target')??'').toLowerCase();
  }
  function describe(el) {
    const referenced=(el.getAttribute('aria-labelledby')||'').split(/\s+/).map(id=>document.getElementById(id)?.innerText||'').join(' ').trim();
    const label = referenced || el.getAttribute('aria-label') || el.labels?.[0]?.innerText ||
      (el.localName==='button'||el.localName==='a'||el.getAttribute('role')==='button'?el.innerText:'') || (['submit','button'].includes(el.type)?el.value:'') || el.placeholder || el.name || '';
    return {tag:el.localName, role:el.getAttribute('role'), type:el.type || '', label:label.trim().slice(0,160),
      href:el.localName==='a'?el.href:'', target:el.localName==='a'?linkTarget(el):'', download:el.hasAttribute('download'), formAction:el.getAttribute('formaction')??el.form?.action??'', method:el.getAttribute('formmethod')??el.form?.method??'', name:el.name||'',
      value:el.localName==='input'||el.localName==='textarea'?el.value:'', checked:el.checked===true, options:el.localName==='select'?Array.from(el.options,o=>[o.text,o.value,o.disabled,o.selected]):undefined};
  }
  function visible(el) {
    return el.isConnected && el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) &&
      el.getClientRects().length && !el.matches(':disabled,[readonly],[aria-disabled="true"]') && !el.closest('[inert],[aria-disabled="true"],[aria-hidden="true"]');
  }
  // Keep submitted values in this document only. Reconfirmation is required if another field changes.
  function formState(el){
    if(el.type!=='submit'||!el.form)return '';
    return JSON.stringify(Array.from(el.form.elements,field=>[field.name,field.type,field.value,field.checked,field.disabled,
      field.selectedOptions?Array.from(field.selectedOptions,o=>o.value):null]));
  }
  const elements=[];
  for(const el of document.querySelectorAll('button,input,textarea,a[href],select,div[role="button"],span[role="button"]')) {
    if(!visible(el)||!verifiedForm(el)) continue;
    if(el.localName!=='a' && el.closest('a[href]'))continue;
    if(el.localName==='a'){
      let link;
      try{link=new URL(el.href);}catch{continue;}
      if(link.origin!==location.origin || link.username || link.password ||
         !['http:','https:'].includes(link.protocol) || el.hasAttribute('download') ||
          !['','_self'].includes(linkTarget(el)))continue;
    }
    if(el.localName==='select' && (el.multiple||el.options.length>100))continue;
    const editable=el.localName==='textarea' || el.localName==='input' && editableTypes.includes(el.type);
    if(!editable && el.localName==='input' && !['submit','button','checkbox','radio'].includes(el.type)) continue;
    const id=String(controls.size+1), descriptor=describe(el);
    if(!descriptor.label)continue;
    controls.set(id,{el,signature:JSON.stringify(descriptor),form:formState(el)});
    const action=el.localName==='select'?'select':editable?'fill':'click';
    const dest=el.localName==='a'?el.href:el.type==='submit'?(el.hasAttribute('formaction')?el.formAction:el.form?.action):null;
    let destination;
    if(dest){try{const url=new URL(dest);destination=url.origin+url.pathname;}catch{}}
    elements.push({id,label:descriptor.label,action,role:descriptor.role || descriptor.type || descriptor.tag,destination,
      ...(action==='select'?{options:Array.from(el.options).filter(o=>!o.matches(':disabled')&&o.text.length<=160).map(o=>o.text)}:{})});
    if(elements.length===100) break;
  }
  const address=location.href;
  globalThis.browserAction=(observation,id,action,value,deadline)=>{
    const entry=controls.get(id);
    if(Date.now()>deadline || token!==observation || location.href!==address || !entry || !visible(entry.el) || !verifiedForm(entry.el) ||
       JSON.stringify(describe(entry.el))!==entry.signature || formState(entry.el)!==entry.form || elements.find(e=>e.id===id)?.action!==action) return false;
    entry.el.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
    const box=entry.el.getBoundingClientRect();
    const hit=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2);
    if(!hit||!entry.el.contains(hit))return false;
    controls.clear();
    if(action==='select'){
      const choices=Array.from(entry.el.options).filter(o=>!o.matches(':disabled')&&o.text===value);
      if(choices.length!==1)return false;
      entry.el.selectedIndex=choices[0].index;
      entry.el.dispatchEvent(new Event('input',{bubbles:true}));entry.el.dispatchEvent(new Event('change',{bubbles:true}));
      return entry.el.selectedIndex===choices[0].index;
    }
    if(action==='fill') {
      if(entry.el.form){
        let fields=formInputs.get(entry.el.form);
        if(!fields){fields=new Map();formInputs.set(entry.el.form,fields);}
        fields.set(entry.el,value);
      }
      entry.el.value=value;
      entry.el.dispatchEvent(new Event('input',{bubbles:true}));
      entry.el.dispatchEvent(new Event('change',{bubbles:true}));
      return entry.el.value===value;
    }
    entry.el.click();
    return true;
  };
  return {elements, headings:Array.from(document.querySelectorAll('h1,h2,h3,[role=status],output')).filter(visible).slice(0,30).map(el=>el.innerText.slice(0,200))};
}

function bounded(promise,signal,timeout=10000) {
  return new Promise((resolve,reject)=>{
    const abort=()=>{cleanup();reject(Error('操作已取消'));};
    const timer=setTimeout(()=>{cleanup();reject(Error('操作超时'));},timeout);
    if(signal?.aborted) abort();else signal?.addEventListener('abort',abort,{once:true});
    Promise.resolve(promise).then(resolve,reject).finally(cleanup);
    function cleanup(){clearTimeout(timer);signal?.removeEventListener('abort',abort);}
  });
}

function createBrowser(target,parent,invalidate) {
  const {BrowserWindow,session}=require('electron');
  const partition=session.fromPartition('browser-'+randomUUID());
  const allowed=raw=>{try{return targetURL(raw).origin===target.origin;}catch{return false;}};
  partition.setPermissionRequestHandler((_wc,_permission,cb)=>cb(false));
  partition.setPermissionCheckHandler(()=>false);
  partition.setDevicePermissionHandler(()=>false);
  partition.on('will-download',event=>event.preventDefault());
  partition.webRequest.onBeforeRequest((request,cb)=>cb({cancel:request.resourceType==='subFrame'||!allowed(request.url)}));
  partition.webRequest.onHeadersReceived((request,cb)=>{
    const headers=request.responseHeaders || {};
    const key=Object.keys(headers).find(k=>k.toLowerCase()==='content-security-policy') || 'Content-Security-Policy';
    cb({responseHeaders:{...headers,[key]:[...(headers[key]||[]),"frame-src 'none'; worker-src 'none'; object-src 'none'; form-action 'self'; base-uri 'self'; connect-src 'self'"]}});
  });
  const win=new BrowserWindow({parent,width:980,height:720,show:false,autoHideMenuBar:true,
    webPreferences:{session:partition,sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,devTools:false,disableDialogs:true,webviewTag:false}});
  const wc=win.webContents;
  wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  wc.setWindowOpenHandler(()=>({action:'deny'}));
  wc.on('will-frame-navigate',event=>{if(!event.isMainFrame || !allowed(event.url))event.preventDefault();});
  wc.on('will-redirect',(event,url)=>{if(!allowed(url))event.preventDefault();});
  wc.on('did-start-navigation',(_event,_url,_inPlace,main)=>{if(main)invalidate();});
  wc.on('did-navigate-in-page',(_event,_url,main)=>{if(main)invalidate();});
  const evaluate=code=>wc.executeJavaScriptInIsolatedWorld(1001,[{code}]);
  return {win,open:()=>bounded(win.loadURL(target.href)),observe:token=>evaluate('('+inspectPage.toString()+')('+JSON.stringify(token)+')'),
    apply:({token,id,action,value})=>evaluate('globalThis.browserAction?.(...'+JSON.stringify([token,id,action,value,Date.now()+9500])+') === true'),
    address:()=>{try{const url=new URL(wc.getURL());return url.origin+url.pathname;}catch{return target.origin;}},
    capture:()=>wc.capturePage(),allowed:()=>allowed(wc.getURL())};
}
module.exports={targetURL,createBrowser,bounded,inspectPage};
