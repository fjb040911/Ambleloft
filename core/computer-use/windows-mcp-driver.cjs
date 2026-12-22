'use strict';
const path=require('node:path');
const fs=require('node:fs');
const {createHash}=require('node:crypto');
const {contextLabels,previewContext,editorEvidence}=require('./windows-mcp-context.cjs');
const {creationControl,blankChoice}=require('./create-intent.cjs');

function pythonPath(value){
  const python=(value||'').replaceAll('/', '\\');
  if(!python || !/^[a-z]:\\/i.test(python) || path.win32.basename(python).toLowerCase()!=='python.exe')
    throw Error('请配置本地 Windows-MCP 0.9.1 虚拟环境');
  return python;
}
function pipe(){
  const {spawn}=require('node:child_process');
  const python=pythonPath(process.env.AMBLELOFT_WINDOWS_MCP_PYTHON);
  const env={ANONYMIZED_TELEMETRY:'false',WINDOWS_MCP_MAX_IMAGE_SIZE:'none',
    WINDOWS_MCP_DISABLE_FLASH:'1'};
  for(const k of ['SystemRoot','WINDIR','SystemDrive','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA','ProgramData','ProgramFiles'])
    if(process.env[k])env[k]=process.env[k];
  const source=fs.readFileSync(path.join(__dirname,'native/windows_mcp_host.py'));
  // Keep the bundled helper out of the Windows command line (also works
  // inside app.asar). Consume exactly its bytes before starting JSON I/O.
  const bootstrap=`import sys;exec(compile(sys.stdin.buffer.read(${source.length}),"windows_mcp_host.py","exec"))`;
  // Isolated Python ignores PYTHONIOENCODING. Match the UTF-8 JSON pipe even on legacy code pages.
  const child=spawn(python,['-I','-X','utf8','-u','-c',bootstrap],{env,cwd:path.dirname(python),windowsHide:true,stdio:['pipe','pipe','ignore']});
  let pending,closed=false,buffer='';
  function stop(){
    closed=true;
    child.kill();
    pending?.end(Error('Windows-MCP 已停止，请检查运行环境或超时'));
  }
  child.once('error',stop);
  child.once('exit',stop);
  child.stdin.on('error',stop);
  child.stdin.write(source);
  child.stdout.setEncoding('utf8').on('data',data=>{
    buffer+=data;
    if(buffer.length>12*1024*1024)return stop();
    while(buffer.includes('\n')){
      const index=buffer.indexOf('\n');
      const line=buffer.slice(0,index);buffer=buffer.slice(index+1);
      if(!pending)return stop();
      try{
        const response=JSON.parse(line);
        if(response.interactiveDesktopUnavailable){
          pending.end(Object.assign(Error('Windows 交互桌面不可用，请检查是否锁屏或会话已断开。'),{code:'INTERACTIVE_DESKTOP_UNAVAILABLE'}));
          return stop();
        }
        if(response.ready===true){
          const commit=pending.commit;
          if(!commit)return stop();
          pending.commit=null;
          // The helper is blocked on stdin. Preserve the host's preflight
          // failure before closing the pipe, and never commit after abort.
          try{commit();}
          catch(error){
            pending?.end(error);
            return stop();
          }
          if(closed || !pending)return;
          child.stdin.write('commit\n');
        }else pending.end(null,response);
      }catch{stop();return;}
    }
  });
  return {stop,request(payload,signal,commit){
    return new Promise((resolve,reject)=>{
      signal.throwIfAborted();
      if(closed || pending)throw Error('Windows-MCP 不可用或正在执行');
      const timer=setTimeout(stop,35000);
      signal.addEventListener('abort',stop,{once:true});
      pending={commit,end(err,value){
        clearTimeout(timer);
        signal.removeEventListener('abort',stop);pending=null;
        if(err)reject(err);else resolve(value);
      }};
      child.stdin.write(JSON.stringify(payload)+'\n');
    });
  }};
}

const shortcut=/\s*(?:\(\s*&?[A-Za-z]\s*\)|〔\s*[A-Za-z]\s*〕)\s*$/u;
function clean(value){
  return value.normalize('NFKC').replace(/[\u200b-\u200d\ufeff]/gu,'').trim()
    .replace(shortcut,'').replace(/(?<=\p{Script=Han}) +(?=\p{Script=Han})/gu,'');
}
const menu=/^(文件|编辑|视图|工具|格式|窗口|帮助|file|edit|view|tools|format|window|help)$/iu;
const destinationHint=/偏好设置|选项|设置|options|settings|preferences/iu;
const destination=new RegExp('^(?:'+destinationHint.source+')$','iu');
const roles=new Map([['复选框','CheckBox'],['CheckBox','CheckBox'],['按钮','Button'],['Button','Button'],['菜单项目','MenuItem'],['菜单项','MenuItem'],
  ['菜单栏项目','MenuItem'],['Menu Item','MenuItem'],['MenuItem','MenuItem'],['选项卡项目','TabItem'],['Tab Item','TabItem'],['TabItem','TabItem'],
  ['ListItem','ListItem'],['List Item','ListItem'],['列表项目','ListItem'],['列表项','ListItem'],
  ['TreeItem','TreeItem'],['Tree Item','TreeItem'],['树项目','TreeItem'],['树项','TreeItem']]);

// A loose OCR match may nominate a small region, never an action. With a
// visible shortcut suffix, re-read the entire row at higher resolution.
async function rereadMenu(words,task,png,ocr,signal,size){
  const wanted=task.match(destinationHint)?.[0];
  if(!wanted)return;
  const near=words.filter(w=>{
    const label=clean(w.label);
    return label.length===wanted.length && [...label].filter((ch,i)=>ch!==wanted[i]).length===1 &&
      shortcut.test(w.label.normalize('NFKC')) && w.height>5 && w.height<50;
  });
  if(near.length!==1)return;
  const word=near[0];
  const x=Math.max(0,Math.floor(word.x)-6), y=Math.max(0,Math.floor(word.y)-6);
  const height=Math.min(size.height-y,Math.ceil(word.height)+12);
  const width=Math.min(size.width-x,Math.ceil(word.width)+12);
  if(width<3||width>720||height<3)return;
  const result=await ocr(png,true,signal,{x,y,width,height}).catch(()=>[]);
  if(result.length!==1)return;
  const local=clean(result[0].label);
  if(local===wanted)word.label=wanted;
  else if(local.startsWith(wanted) && /^.{1,2}\s*[|)〕\]]$/u.test(local.slice(wanted.length).trim())){
    // The shortcut was illegible. Require an independent visual reading.
    word.visualCandidate=wanted;
  }
}

// A type selection can navigate to a gallery instead of creating an object.
// A partial first reading only nominates a crop. Require a second local
// reading and the model's independent transcription before any click.
async function gallery(frame,words,policy,image,ocr,png,signal){
  const [hwnd,,,,title,[l,t,r,b],focus]=frame.identity;
  if(!policy.template || hwnd!==focus || !/空白|\bblank\b/iu.test(policy.task))return;
  const heading=clean(title.split(/\s+[-–—|]\s+/u)[0]);
  if(!blankChoice(policy.creation,heading,'Blank') ||
     !words.some(w=>clean(w.label)===heading || /^(从模.创建|Create from template)$/iu.test(clean(w.label))))return;
  const entries=words.filter(w=>w.width>=12 && w.width<=220 && w.height>=7 && w.height<=48 &&
    /^(空.{1,7}|新建空白|blank(?: .+)?)$/iu.test(clean(w.label)));
  if(!entries.length)return {heading,expand:frame.expandable};
  if(entries.length!==1)return {heading};
  const word=entries[0];
  const x=Math.round(word.x+word.width/2),y=Math.round(word.y+word.height/2);
  const width=Math.max(180,Math.ceil(word.width)+24);
  const region={x:x-Math.floor(width/2),y:y-40,width,height:80};
  if(region.x<0 || region.y<0 || region.x+width>r-l || region.y+80>b-t)return {heading};
  const local=await ocr(png,true,signal,region).catch(()=>[]);
  signal.throwIfAborted();
  if(local.length!==1 || Math.abs(region.x+local[0].x-word.x)>8 ||
      Math.abs(region.y+local[0].y-word.y)>8)return {heading};
  const detail=clean(local[0].label),raw=clean(word.label);
  const exact=v=>blankChoice(policy.creation,heading,v);
  const expected=heading.replace(/^新建\s*/u,'空白');
  const partial=detail==='空白' && raw.startsWith('空') && raw.length>=3 &&
    raw.length<=expected.length && raw.slice(2)===expected.slice(2,raw.length);
  if(!((exact(detail) && raw===detail) || (partial && exact(expected))))return {heading};
  const patch=image.crop(region).toPNG();
  if(patch.length>90000)return {heading};
  return {heading,patch,blank:{x:l+x,y:t+y,label:partial?expected:detail,
    role:'blank template',source:'gallery',verifyLabel:true,ocr:raw,create:true,
    relevant:true,digest:createHash('sha256').update(patch).digest('hex')}};
}

function project(frame,words,{task,creation,label,share},image,editor,page){
  const [surface,,, ,title,[left,top,right,bottom]]=frame.identity;
  const candidates=[],images=[],blocked=new Set();
  const popup=frame.identity[6]!=null && frame.identity[6]!==surface;
  const radios=frame.radios||[];
  const onRadio=(x,y)=>radios.some(({bounds:[l,t,r,b]})=>x>=l && x<r && y>=t && y<b);
  // Do not turn a setting into a clickable menu via a duplicate OCR or
  // generic button hit. Expose only the UIA selection evidence.
  for(const radio of radios){
    const [l,t,r,b]=radio.bounds;
    candidates.push({source:'semantic',role:'UIA RadioButton',observationOnly:true,
      label:radio.label,selected:radio.selected,group:radio.group,groupLabel:radio.groupLabel,
      groupBasis:radio.basis,x:Math.floor((l+r)/2),y:Math.floor((t+b)/2),
      relevant:task.includes(radio.label)});
  }
  if(page?.blank && !onRadio(page.blank.x,page.blank.y)){
    const item=page.blank;
    if(share){
      item.imageIndex=0;
      images.push({type:'image',mimeType:'image/png',data:page.patch.toString('base64')});
    }
    candidates.push(item);
  }else if(page?.expand){
    candidates.push({label:'Maximize to inspect hidden choices',role:'window',source:'expand',
      navigation:true,relevant:true,digest:page.heading});
  }
  if(editor){
    candidates.push({label:'New blank text document (Ctrl+N)',role:'editor command',source:'editor',
      newDocument:true,create:true,relevant:true,digest:JSON.stringify([editor,frame.keyboard])});
  }else if(!popup && creation && share){
    for(const [x,y,l,t,r,b] of frame.tabs||[]){
      if(images.length>=3)break;
      if(![x,y,l,t,r,b].every(Number.isSafeInteger) || l<left || t<top || r>right || b>bottom ||
         x<l || x>=r || y<t || y>=b || r-l<72 || b-t<20 || onRadio(x,y))continue;
      const patch=image.crop({x:l-left,y:t-top,width:Math.min(40,r-l),height:b-t}).toPNG();
      if(patch.length>90000)continue;
      candidates.push({label:'Window tab '+(images.length+1),role:'UIA tab group',source:'tab',
        imageIndex:images.length,x,y,navigation:true,relevant:true,
        digest:createHash('sha256').update(JSON.stringify([l,t,r,b]))
          .update(image.crop({x:l-left,y:t-top,width:r-l,height:b-t}).toPNG()).digest('hex')});
      images.push({type:'image',mimeType:'image/png',data:patch.toString('base64')});
    }
  }
  function add(raw,kind,x,y,w,h,semantic,uncertain,control){
    const name=clean(raw);
    if(!name || name.length>80 || !Number.isSafeInteger(x)||!Number.isSafeInteger(y) ||
        x<left||y<top||x>=right||y>=bottom)return;
    if(onRadio(x,y))return;
    if(control && (!control.name || clean(control.name)!==name))control=null;
    const search=control?.kind==='search' && /^(搜索|查找|检索|search|find)$/iu.test(name);
    if(control?.kind==='search' && !search && require('./desktop-actions.cjs').sensitive(name))return;
    const dropdown=control?.kind==='dropdown';
    const role=control?.kind==='choice'?'ListItem':control?.kind==='search'?'Edit':dropdown?'ComboBox':roles.get(kind);
    if(semantic&&!role)return;
    // Some toolbars expose menu toggles as checkboxes. Never infer a
    // control role from document text alone.
    const nav=semantic && !control?.kind?.match(/^(choice|search|dropdown)$/) && menu.test(name) && (role!=='CheckBox'||y-top<=120);
    if(role==='CheckBox'&&!nav&&control?.kind!=='toggle'){
      if(task.includes(name) && blocked.size<8)blocked.add(name);
      return;
    }
    const requested=destination.test(name) && task.toLowerCase().includes(name.toLowerCase());
    const create=semantic && !control && creationControl(creation,'UIA '+role,name);
    const relevant=nav||requested||create||name===label||task.includes(name);
    if(!semantic && !requested)return;
    if(candidates.some(c=>c.label===name && Math.abs(c.x-x)<50 && Math.abs(c.y-y)<12))return;
    const item={label:name,role:'UIA '+(role||'Custom'),x,y,source:semantic?'semantic':'ocr',
      navigation:nav||dropdown,requested,create,relevant,
      ...(control?{control,search,dropdown,checked:control.checked}:{})};
    if(!semantic)item.role='visible text';
    const width=Math.min(230,Math.max(64,Math.ceil(w)+14)),height=Math.min(54,Math.max(28,Math.ceil(h)+8));
    const rect={x:Math.max(0,x-left-Math.floor(width/2)),y:Math.max(0,y-top-Math.floor(height/2))};
    rect.width=Math.min(right-left-rect.x,width);rect.height=Math.min(bottom-top-rect.y,height);
    const patch=image.crop(rect).toPNG();
    item.digest=createHash('sha256').update(patch).digest('hex');
    if(uncertain){
      item.verifyLabel=true;
      item.ocr=uncertain;
    }
    if(share && relevant && images.length<5 && patch.length<=90000){
      item.imageIndex=images.length;
      images.push({type:'image',mimeType:'image/png',data:patch.toString('base64')});
    }
    candidates.push(item);
  }
  for(const [kind,name,x,y,control,selected] of frame.nodes){
    if(!roles.has(kind)&&!control)continue;
    const length=candidates.length;
    add(name,kind,x,y,Math.min(195,name.length*16),24,true,null,control);
    if(candidates.length>length){
      if(typeof selected==='boolean')candidates.at(-1).selected=selected;
      if(kind==='TabItem')candidates.at(-1).observationOnly=true;
    }
  }
  for(const word of words)add(word.visualCandidate||word.label,'',left+Math.floor(word.x+word.width/2),
    top+Math.floor(word.y+word.height/2),word.width,word.height,false,word.visualCandidate?word.label:undefined);
  const items=candidates.sort((a,b)=>Number(b.relevant)-Number(a.relevant)).slice(0,100);
  const labels=contextLabels(words,creation,clean).filter(word=>!items.some(item=>
    item.label===word.text && Math.abs(item.x-left-word.x-word.width/2)<35 &&
    Math.abs(item.y-top-word.y-word.height/2)<15));
  const context=previewContext(labels,image,image.getSize(),images,share);
  for(const label of blocked)context.push({label,role:'UIA CheckBox',reason:'toggleStateUnverified'});
  return {surface,title,items,images,context,gallery:page?.heading,editor:editor||undefined,popup};
}

function checkFocusAccess(check){
  try{check();}
  catch{
    throw Object.assign(Error('窗口操作授权已失效或会话已中断，已停止。'),{code:'MCP_PERMISSION_DENIED'});
  }
}

function createWindowsMcpDriver(target,options={}){
  const hwnd=Number(/^window:(\d+):0$/.exec(target.id)?.[1]);
  if(!Number.isSafeInteger(hwnd)||hwnd<=0||!target.exe||!Number.isSafeInteger(target.pid)||target.pid<=0)
    throw Error('缺少已授权窗口身份');
  let scope={hwnd,pid:target.pid,exe:target.exe};
  const transport=options.transport||pipe();
  let observed,closed=false;
  async function snapshot(signal,policy,semanticOnly=false){
    const frame=await transport.request({op:'observe',target:scope},signal);
    if(frame.failed||!frame.png)throw Error('授权窗口不在前台、被遮挡或无法安全观察，请重新观察');
    const png=Buffer.from(frame.png,'base64');
    const image=(options.decode||require('electron').nativeImage.createFromBuffer)(png);
    const [l,t,r,b]=frame.identity[5];
    const size=image.getSize();
    if(size.width!==r-l||size.height!==b-t)throw Error('截图缩放不一致');
    // Recheck a UIA control from fresh nodes and pixels without waiting for
    // unrelated full-frame OCR while a transient chooser has focus.
    if(semanticOnly)return {...project(frame,[],policy,image),inputStamp:frame.inputStamp,identity:JSON.stringify(frame.identity)};
    // Only creation evidence and requested destination labels consume OCR.
    // Reuse no frames: the masked pixels, UIA tree and requested preview
    // still come from this observation, including on post-action readback.
    const usesWords=policy.creation || policy.template || destinationHint.test(policy.task);
    const ocr=usesWords && (options.ocr||require('./windows-ocr.cjs').recognize);
    const words=usesWords?await ocr(png,/\p{Script=Han}/u.test(policy.task),signal).catch(()=>[]):[];
    signal.throwIfAborted();
    if(usesWords && frame.identity[6]!=null && frame.identity[6]!==frame.identity[0]){
      await rereadMenu(words,policy.task,png,ocr,signal,size);
      signal.throwIfAborted();
    }
    let editor;
    const menuNode=frame.nodes.find(([kind,name,x,y])=>roles.has(kind) && x>=l && x<r &&
      y>=t && y-t<=120 && /^(文件|File)$/iu.test(clean(name)));
    if(menuNode && frame.keyboard && (frame.identity[6]==null || frame.identity[6]===frame.identity[0]) &&
       policy.creation==='text' && /空白|\bblank\b/iu.test(policy.task)){
      editor=editorEvidence(words,clean,size);
      // Re-read only chrome in the same masked frame. The extra words never
      // enter the set of clickable controls or leave the host as images.
      if(!editor && size.height>=240 && size.width>=240 &&
         words.some(w=>w.y>=size.height*.8 && /字数|words?$/iu.test(clean(w.label)))){
        const regions=[
          {x:0,y:Math.max(0,menuNode[3]-t-20),width:Math.min(size.width,720),height:40},
          {x:0,y:size.height-32,width:240,height:32}
        ];
        const rows=await Promise.all(regions.map(async region=>{
          const local=await ocr(png,/\p{Script=Han}/u.test(policy.task),signal,region).catch(()=>[]);
          return local.map(w=>({...w,y:w.y+region.y}));
        }));
        signal.throwIfAborted();
        editor=editorEvidence(rows.flat(),clean,size);
      }
    }
    const page=!editor && await gallery(frame,words,policy,image,ocr,png,signal);
    const makePreview=()=>require('./desktop-progress.cjs').preview(image,policy.region);
    return {...project(frame,words,policy,image,editor,page),document:frame.document,
      bounds:{x:l,y:t,width:r-l,height:b-t,physical:true},keyboard:frame.keyboard,inputStamp:frame.inputStamp,...(policy.windowImage?{preview:policy.deferPreview?makePreview:makePreview()}:{}),identity:JSON.stringify(frame.identity)};
  }
  return {
    windowsMcp:true,
    async switchWindow(w,signal,check){
      const prior=observed;
      observed=null;
      const target={hwnd:w.id,pid:w.pid,exe:scope.exe};
      const validate=()=>{
        signal.throwIfAborted();
        checkFocusAccess(check);
        if(closed || !prior || prior.binding!==scope || prior.view.popup ||
           !Number.isFinite(prior.view.inputStamp) || Date.now()-prior.time>60000 ||
           !Number.isSafeInteger(w.id) || w.id<=0 || w.id===scope.hwnd ||
           !Number.isSafeInteger(w.pid) || w.pid<=0 || !w.name)
          throw Object.assign(Error('窗口切换依据已失效'),{code:'WINDOW_NOT_FOCUSED'});
      };
      validate();
      const result=await transport.request({op:'switchWindow',target,title:w.name,
        inputStamp:prior.view.inputStamp},signal,validate);
      validate();
      if(!result.focused)throw Object.assign(Error('未确认前台切换，已停止。'),{code:'WINDOW_NOT_FOCUSED'});
      scope=target;
    },
    bindWindow(id,pid,exe){
      if(closed || !Number.isSafeInteger(id) || id<=0 || pid!==scope.pid || exe!==scope.exe)return false;
      observed=null;
      scope={hwnd:id,pid,exe};
      return true;
    },
    async open(signal,check){
      observed=null;
      signal.throwIfAborted();
      checkFocusAccess(check);
      const result=await transport.request({op:'activate',target:scope},signal,()=>{
        signal.throwIfAborted();
        if(closed)throw Error('会话已关闭');
        checkFocusAccess(check);
      });
      checkFocusAccess(check);
      if(!result.focused)throw Object.assign(Error('授权窗口尚未取得前台焦点，未点击。请重新观察，勿重复启动应用'),{code:'WINDOW_NOT_FOCUSED'});
    },
    dispose(){closed=true;observed=null;transport.stop();},
    async observe(token,reading,signal,policy){
      observed=null;
      const binding=scope;
      const view=await snapshot(signal,policy);
      if(binding!==scope)throw Error('窗口绑定已变化，请重新观察');
      if(closed)throw Error('会话已关闭');
      observed={view,token,policy,binding,time:Date.now()};
      return {elements:[],mcp:view};
    },
    async apply({token,id,action,value,hostControl,gesture,direction,toId,key,returnFromApproval},signal,check){
      const prior=observed;observed=null;
      let committed=false;
      let stage='引用或授权';
      try{
        if(!prior||prior.token!==token||closed)throw Error();
        const item=prior.view.items[id];
        const writing=action==='writeDocument';
        const keyboard=action==='pressKey'||writing;
        const to=gesture==='drag'?prior.view.items[toId]:undefined;
        if(keyboard){
          if(writing){
            if(!hostControl||gesture||id!=='document'||prior.view.document?.id!==id||!prior.view.keyboard)throw Error();
            require('./document-draft.cjs').prose(value);
          }else if(!prior.view.keyboard||!require('./desktop-actions.cjs').keys.includes(key)||gesture)throw Error();
        }else if(!item || item.observationOnly || action!==(item.control?.kind==='search'?'fill':item.newDocument?'newDocument':'click'))throw Error();
        if(gesture && (!['scroll','hover','drag','rightClick','doubleClick'].includes(gesture)||
            item.source!=='semantic'||action!=='click'||item.create||
            gesture==='scroll'&&!['up','down'].includes(direction)||
            gesture==='drag'&&(!to||to===item||to.source!=='semantic'||to.create||to.observationOnly)))throw Error();
        check();
        if(returnFromApproval && !prior.view.popup){
          stage='从审批窗口返回';
          const active=await transport.request({op:'returnFromApproval',target:scope},signal,()=>{
            if(closed||scope!==prior.binding||Date.now()-prior.time>60000)throw Error();
            signal.throwIfAborted();check();
          });
          if(!active.focused)throw Error();
        }
        stage='重新观察窗口';
        const fresh=await snapshot(signal,{...prior.policy,share:item?.source==='tab',windowImage:false},(keyboard&&!writing)||item?.source==='semantic');
        stage='窗口身份';
        if(prior.binding!==scope || prior.view.identity!==fresh.identity)throw Error();
        stage='控件位置、名称或像素';
        const matches=old=>fresh.items.some(c=>c.x===old.x&&c.y===old.y&&
          JSON.stringify(c.control)===JSON.stringify(old.control)&&c.label===old.label&&c.role===old.role&&
          c.source===old.source&&c.selected===old.selected&&c.observationOnly===old.observationOnly&&
          c.verifyLabel===old.verifyLabel&&c.ocr===old.ocr&&c.digest===old.digest);
        let payload;
        if(keyboard){
          if(JSON.stringify(prior.view.keyboard)!==JSON.stringify(fresh.keyboard))throw Error();
          if(writing&&fresh.document?.id!==id)throw Error();
          payload=writing?{op:'writeDocument',value,target:scope}:{op:'pressKey',key,target:scope};
        }else{
          if(!matches(item)||to&&!matches(to))throw Error();
          payload={op:item.source==='expand'?'expand':item.newDocument?'newDocument':action,target:scope};
          if(['click','fill'].includes(payload.op)){
            payload.point=[item.x,item.y];
            if(item.control)payload.control=item.control;
            if(action==='fill')payload.value=value;
            if(gesture)payload.gesture=gesture;
            if(to)payload.to=[to.x,to.y];
            if(gesture==='scroll')payload.direction=direction;
          }
        }
        if(hostControl===true){
          if(!Number.isFinite(prior.view.inputStamp)||prior.view.inputStamp!==fresh.inputStamp)
            throw Object.assign(Error('检测到人工操作，旧引用已失效'),{code:'MCP_TAKEOVER'});
          payload.authorizedStamp=prior.view.inputStamp;
        }
        stage='前台与命中检查';
        const result=await transport.request(payload,signal,()=>{
          if(committed||closed||prior.binding!==scope||Date.now()-prior.time>60000)throw Error();
          signal.throwIfAborted();check();committed=true;
        });
        if(result.interrupted && !result.sent)
          throw Object.assign(Error('控制已中断，未派发'),{code:'MCP_TAKEOVER'});
        if(!committed||!result.sent||writing&&result.verified!==true)throw Error();
        return true;
      }catch(error){
        if(error?.code==='MCP_TAKEOVER')throw error;
        if(!committed)throw Object.assign(Error(stage+'未通过复核，未派发。请重新观察'),{code:'MCP_NOT_DISPATCHED'});
        throw Error('点击结果未知，请只观察，勿重试');
      }
    }
  };
}
module.exports={createWindowsMcpDriver,pythonPath};
