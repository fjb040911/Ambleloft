'use strict';
const {spawn}=require('node:child_process');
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
  const python=pythonPath(process.env.AMBLELOFT_WINDOWS_MCP_PYTHON);
  const env={ANONYMIZED_TELEMETRY:'false',WINDOWS_MCP_MAX_IMAGE_SIZE:'none',
    WINDOWS_MCP_DISABLE_FLASH:'1',PYTHONIOENCODING:'utf-8'};
  for(const k of ['SystemRoot','WINDIR','SystemDrive','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA','ProgramData','ProgramFiles'])
    if(process.env[k])env[k]=process.env[k];
  const source=fs.readFileSync(path.join(__dirname,'native/windows_mcp_host.py'),'utf8');
  const child=spawn(python,['-I','-u','-c',source],{env,cwd:path.dirname(python),windowsHide:true,stdio:['pipe','pipe','ignore']});
  let pending,closed=false,buffer='';
  function stop(){
    closed=true;
    child.kill();
    pending?.end(Error('Windows-MCP 已停止，请检查运行环境或超时'));
  }
  child.once('error',stop);
  child.once('exit',stop);
  child.stdin.on('error',stop);
  child.stdout.setEncoding('utf8').on('data',data=>{
    buffer+=data;
    if(buffer.length>12*1024*1024)return stop();
    while(buffer.includes('\n')){
      const index=buffer.indexOf('\n');
      const line=buffer.slice(0,index);buffer=buffer.slice(index+1);
      if(!pending)return stop();
      try{
        const response=JSON.parse(line);
        if(response.ready===true){
          pending.commit();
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
const destination=/^(选项|设置|偏好设置|options|settings|preferences)$/iu;
const roles=new Map([['复选框','CheckBox'],['CheckBox','CheckBox'],['按钮','Button'],['Button','Button'],['菜单项目','MenuItem'],['菜单项','MenuItem'],
  ['菜单栏项目','MenuItem'],['Menu Item','MenuItem'],['MenuItem','MenuItem'],['选项卡项目','TabItem'],['Tab Item','TabItem']]);

// A loose OCR match may nominate a small region, never an action. With a
// visible shortcut suffix, re-read the entire row at higher resolution.
async function rereadMenu(words,task,png,ocr,signal,size){
  const wanted=task.match(/偏好设置|选项|设置|options|settings|preferences/iu)?.[0];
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
  const candidates=[],images=[];
  const popup=frame.identity[6]!=null && frame.identity[6]!==surface;
  if(page?.blank){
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
         x<l || x>=r || y<t || y>=b || r-l<72 || b-t<20)continue;
      const patch=image.crop({x:l-left,y:t-top,width:Math.min(40,r-l),height:b-t}).toPNG();
      if(patch.length>90000)continue;
      candidates.push({label:'Window tab '+(images.length+1),role:'UIA tab group',source:'tab',
        imageIndex:images.length,x,y,navigation:true,relevant:true,
        digest:createHash('sha256').update(JSON.stringify([l,t,r,b]))
          .update(image.crop({x:l-left,y:t-top,width:r-l,height:b-t}).toPNG()).digest('hex')});
      images.push({type:'image',mimeType:'image/png',data:patch.toString('base64')});
    }
  }
  function add(raw,kind,x,y,w,h,semantic,uncertain){
    const name=clean(raw);
    if(!name || name.length>80 || !Number.isSafeInteger(x)||!Number.isSafeInteger(y) ||
        x<left||y<top||x>=right||y>=bottom)return;
    const role=roles.get(kind);
    // Some toolbars expose menu toggles as checkboxes. Never infer a
    // control role from document text alone.
    const nav=semantic && menu.test(name) && (role!=='CheckBox'||y-top<=120);
    if(role==='CheckBox'&&!nav)return;
    const requested=destination.test(name) && task.toLowerCase().includes(name.toLowerCase());
    const create=semantic && creationControl(creation,'UIA '+role,name);
    const relevant=nav||requested||create||name===label||task.includes(name);
    if(!semantic && !requested)return;
    if(candidates.some(c=>c.label===name && Math.abs(c.x-x)<50 && Math.abs(c.y-y)<12))return;
    const item={label:name,role:'UIA '+(role||'Custom'),x,y,source:semantic?'semantic':'ocr',
      navigation:nav,requested,create,relevant};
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
  for(const [kind,name,x,y] of frame.nodes){
    if(roles.has(kind))add(name,kind,x,y,Math.min(195,name.length*16),24,true);
  }
  for(const word of words)add(word.visualCandidate||word.label,'',left+Math.floor(word.x+word.width/2),
    top+Math.floor(word.y+word.height/2),word.width,word.height,false,word.visualCandidate?word.label:undefined);
  const items=candidates.sort((a,b)=>Number(b.relevant)-Number(a.relevant)).slice(0,100);
  const labels=contextLabels(words,creation,clean).filter(word=>!items.some(item=>
    item.label===word.text && Math.abs(item.x-left-word.x-word.width/2)<35 &&
    Math.abs(item.y-top-word.y-word.height/2)<15));
  const context=previewContext(labels,image,image.getSize(),images,share);
  return {surface,title,items,images,context,gallery:page?.heading,editor:editor||undefined,popup};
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
    if(semanticOnly)return {...project(frame,[],policy,image),identity:JSON.stringify(frame.identity)};
    const ocr=options.ocr||require('./windows-ocr.cjs').recognize;
    const words=await ocr(png,/\p{Script=Han}/u.test(policy.task),signal).catch(()=>[]);
    signal.throwIfAborted();
    if(frame.identity[6]!=null && frame.identity[6]!==frame.identity[0]){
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
    return {...project(frame,words,policy,image,editor,page),identity:JSON.stringify(frame.identity)};
  }
  return {
    windowsMcp:true,
    bindWindow(id,pid,exe){
      if(closed || !Number.isSafeInteger(id) || id<=0 || pid!==scope.pid || exe!==scope.exe)return false;
      observed=null;
      scope={hwnd:id,pid,exe};
      return true;
    },
    async open(signal,check){
      observed=null;
      signal.throwIfAborted();
      check();
      const result=await transport.request({op:'activate',target:scope},signal,()=>{
        signal.throwIfAborted();
        if(closed)throw Error('会话已关闭');
        check();
      });
      check();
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
    async apply({token,id,action},signal,check){
      const prior=observed;observed=null;
      let committed=false;
      let stage='引用或授权';
      try{
        if(!prior||prior.token!==token||closed)throw Error();
        const item=prior.view.items[id];
        if(!item || action!==(item.newDocument?'newDocument':'click'))throw Error();
        check();
        stage='重新观察窗口';
        const fresh=await snapshot(signal,{...prior.policy,share:item.source==='tab'},item.source==='semantic');
        stage='窗口身份';
        if(prior.binding!==scope || prior.view.identity!==fresh.identity)throw Error();
        stage='控件位置、名称或像素';
        if(!fresh.items.some(c=>c.x===item.x&&c.y===item.y&&
          c.label===item.label&&c.role===item.role&&c.source===item.source&&c.verifyLabel===item.verifyLabel&&c.ocr===item.ocr&&c.digest===item.digest))throw Error();
        const payload=item.source==='expand'?{op:'expand',target:scope}:item.newDocument?{op:'newDocument',target:scope}:{op:'click',target:scope,point:[item.x,item.y]};
        stage='前台与命中检查';
        const result=await transport.request(payload,signal,()=>{
          if(committed||closed||prior.binding!==scope||Date.now()-prior.time>60000)throw Error();
          signal.throwIfAborted();check();committed=true;
        });
        if(!committed||!result.sent)throw Error();
        return true;
      }catch{
        if(!committed)throw Object.assign(Error(stage+'未通过复核，未派发。请重新观察'),{code:'MCP_NOT_DISPATCHED'});
        throw Error('点击结果未知，请只观察，勿重试');
      }
    }
  };
}
module.exports={createWindowsMcpDriver,pythonPath};
