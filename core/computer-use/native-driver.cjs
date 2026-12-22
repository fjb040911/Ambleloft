'use strict';
const {spawn}=require('node:child_process');
const readline=require('node:readline');
const {executablePath,windowCapture}=require('./capabilities.cjs');
const {bounded}=require('./browser-driver.cjs');

async function listWindows({desktopCapturer,BrowserWindow,systemPreferences}=require('electron'),platform=process.platform){
  if(!['darwin','win32'].includes(platform))throw Error('平台暂不支持原生窗口');
  if(platform==='darwin'&&(!systemPreferences.isTrustedAccessibilityClient(false)||systemPreferences.getMediaAccessStatus('screen')!=='granted'))throw Error('请在系统设置中授权辅助功能及屏幕录制');
  const own=new Set(BrowserWindow.getAllWindows().map(w=>w.getMediaSourceId().split(':')[1]));
  const sources=await desktopCapturer.getSources({types:['window'],thumbnailSize:{width:0,height:0},fetchWindowIcons:false});
  return sources.filter(s=>s.name && /^window:\d+:\d+$/.test(s.id) && !own.has(s.id.split(':')[1])).map(s=>({id:s.id,name:s.name}));
}

function nativeDriver(target){
  const binary=executablePath(require('electron').app);
  const mac=process.platform==='darwin';
  let geometry,terminalReady=false,queryOutput,readingPane,current,identity,lastHitChecks,rowRegions=[],visibleDialogTitles=[],preferences=[],closed=false,canFill=mac;
  let visual,documentCanvas;
  function discardVisual(){
    if(visual){visual.child.kill();visual=undefined;}
  }
  function discard(){if(current){current.process.kill();current=null;}}
  async function start(){
    discard();
    if(closed)throw Error('会话已关闭');
    const processHandle=spawn(binary,['session',target.id.split(':')[1],String(process.pid),...(mac?['--host-capture']:target.exe?[target.exe,String(target.pid)]:[])],{stdio:['pipe','pipe','ignore'],windowsHide:true});
    processHandle.stdin.on('error',()=>{});
    const lines=readline.createInterface({input:processHandle.stdout})[Symbol.asyncIterator]();
    processHandle.on('error',()=>processHandle.stdout.destroy());
    async function read(){
      const {value,done}=await bounded(lines.next());
      if(done)throw Error('窗口、权限或驱动已改变');
      const data=JSON.parse(value);
      if(data.hostCapture===true&&mac){
        if(current!==session||!session.captured)throw Error('窗口观察已失效');
        const capture=windowCapture(require('electron').app);
        try{
          const frame=await capture(Number(target.id.split(':')[1]),data.owner,target.name,data.detail===true);
          if(current!==session||closed)throw Error('截图授权已失效');
          processHandle.stdin.write(JSON.stringify({...frame,png:frame.png.toString('base64')})+'\n');
          return await read();
        }catch(error){
          if(current===session)discard();
          throw error;
        }
      }
      if(data.error==='capture'&&data.domain==='com.apple.ScreenCaptureKit.SCStreamErrorDomain'&&data.code===-3801)throw Error('macOS 已拒绝截取此窗口，无法核实操作');
      if(data.error)throw Error('原生驱动未完成操作');return data;
    }
    const session={process:processHandle,read};
    current=session;
    processHandle.stdin.write(JSON.stringify(target.name)+'\n');
    try{
      const ready=await read();
      if(!ready.identity || (identity&&identity!==ready.identity) || current!==session)throw Error('窗口已改变');
      identity=ready.identity;canFill=mac||ready.canFill===true;return session;
    }catch(error){if(current===session)discard();throw error;}
  }
  return {get documentCanvas(){return documentCanvas;},get geometry(){return geometry;},get visibleDialogTitles(){return visibleDialogTitles;},get terminalReady(){return terminalReady;},get queryOutput(){return queryOutput;},get readingPane(){return readingPane;},get preferences(){return preferences;},get rowRegions(){return rowRegions;},get hitChecks(){return lastHitChecks;},get canFill(){return canFill;},canCapture:mac && Number.parseInt(process.getSystemVersion(),10)>=14,
    open:async()=>{
      const session=await start();
      try{
        if(mac || target.exe){
          session.process.stdin.end('raise\n');
          if(!(await session.read()).raised)throw Error('所选窗口未切到前台');
        }
      }finally{if(current===session)discard();}
    },allowed:()=>!closed,dispose:()=>{closed=true;discard();discardVisual();},invalidate:()=>{discard();discardVisual();},
    async observe(token,reading=false,signal,options){
      discardVisual();
      const session=await start();session.token=token;session.process.stdin.write(mac&&options?.draft?'observe-draft\n':mac&&reading==='detail'?'observe-detail\n':mac&&reading?'observe-read\n':'observe\n');
      try{return await session.read();}catch(error){if(current===session)discard();throw error;}
    },
    async observeWindowsPixels(token, {matches,visualLabel,shareImages,discoverLabel,windowImage}, han, signal){
      if(mac || !target.exe || !current || current.token!==token || closed)return null;
      const original=current;
      const child=spawn(binary,['session',target.id.split(':')[1],String(process.pid),target.exe,String(target.pid)],
        {stdio:['pipe','pipe','ignore'],windowsHide:true,signal});
      child.stdin.on('error',()=>{});
      child.on('error',()=>child.stdout.destroy());
      const lines=readline.createInterface({input:child.stdout})[Symbol.asyncIterator]();
      async function receive(){
        const {value,done}=await bounded(lines.next());
        if(done || value.length>12*1024*1024)throw Error('Windows visual observation unavailable');
        return JSON.parse(value);
      }
      const session={child,receive,token};
      discardVisual();
      visual=session;
      let retained=false;
      try{
        child.stdin.write(JSON.stringify(target.name)+'\n');
        if((await receive()).identity!==identity)return null;
        child.stdin.write('observe\n');
        if(!Array.isArray((await receive()).elements))return null;
        child.stdin.write('visual-capture\n');
        const frame=await receive();
        if(typeof frame.png!=='string')return null;
        if(windowImage && current===original && visual===session && !signal.aborted)
          return require('electron').nativeImage.createFromBuffer(Buffer.from(frame.png,'base64'));
        const {recognize}=require('./windows-ocr.cjs');
        const normalize=s=>s.normalize('NFKC').trim().replace(/\s+/gu,han?'':' ');
        const words=await recognize(Buffer.from(frame.png,'base64'),han,signal);
        if(current!==original || visual!==session || signal.aborted)return null;
        if(!matches){
          // Read-only observation. Never mint an action ref from OCR text alone.
          const visibleText=words.slice(0,120).map(({label})=>label);
          const result={visibleText,truncated:visibleText.length<words.length};
          if((visualLabel || discoverLabel) && shareImages){
            const image=require('electron').nativeImage.createFromBuffer(Buffer.from(frame.png,'base64'));
            const size=image.getSize();
            const hits=words.filter(word=>visualLabel ? normalize(word.label)===normalize(visualLabel) : discoverLabel(normalize(word.label))).slice(0,visualLabel?5:4);
            result.candidates=[];
            if(hits.length<=4)for(const hit of hits){
              const x=Math.max(0,Math.floor(hit.x)-3), y=Math.max(0,Math.floor(hit.y)-3);
              const width=Math.min(size.width-x,Math.ceil(hit.x+hit.width)+3-x);
              const height=Math.min(size.height-y,Math.ceil(hit.y+hit.height)+3-y);
              if(width<3 || height<3 || width>320 || height>140)continue;
              const crop=image.crop({x,y,width,height}).toPNG();
              if(crop.length<=120000)result.candidates.push({label:hit.label,x,y,crop});
            }
          }
          return result;
        }
        const candidates=words.filter(word=>matches(normalize(word.label)));
        if(candidates.length!==1 || current!==original || visual!==session || signal.aborted)return null;
        const word=candidates[0];
        const x=Math.max(0,Math.floor(word.x)-5), y=Math.max(0,Math.floor(word.y)-5);
        const width=Math.ceil(word.x+word.width)+5-x, height=Math.ceil(word.y+word.height)+5-y;
        if(width<3 || height<3 || width>320 || height>140)return null;
        child.stdin.write(JSON.stringify({action:'visual-inspect',x:String(x),y:String(y),width:String(width),height:String(height)})+'\n');
        const candidate=await receive();
        if(candidate.verified!==true || typeof candidate.png!=='string' || candidate.png.length>192000)return null;
        const crop=Buffer.from(candidate.png,'base64');
        const evidence=await recognize(crop,han,signal);
        if(evidence.length!==1 || normalize(evidence[0].label)!==normalize(word.label) ||
           current!==original || visual!==session || signal.aborted)return null;
        retained=true;
        return {label:normalize(word.label),controlLabel:candidate.label,role:candidate.role,crop};
      } finally {
        if(!retained && visual===session)discardVisual();
      }
    },
    async capture(token){
      const observed=current;
      if(!mac || !observed || observed.token!==token || observed.captured)throw Error('截图授权已失效');
      observed.captured=true;
      observed.process.stdin.write('capture\n');
      const {png,rows,pane,bounds,anchors,documentCanvas:canvas,navigationKeys,visibleDialogTitles:titles,terminalReady:ready,preferences:targets}=await observed.read();
      documentCanvas=canvas===true;
      geometry={bounds,anchors,navigationKeys};
      visibleDialogTitles=titles||[];terminalReady=ready===true;readingPane=pane;preferences=targets||[];
      rowRegions=rows||[];
      if(current!==observed || typeof png!=='string')throw Error('截图目标已改变');
      const image=require('electron').nativeImage.createFromBuffer(Buffer.from(png,'base64'));
      if(image.isEmpty())throw Error('未取得窗口截图');
      return image;
    },
    async checkText(token,words){
      const session=current;
      if(!mac || !session?.captured || session.token!==token || !words.length)return [];
      session.process.stdin.write(JSON.stringify({action:'checkText',words:words.map(({label,x,y})=>({label,x,y}))})+'\n');
      const result=await session.read();
      if(current!==session || !Array.isArray(result.labels))throw Error('文字观察已失效');
      return result.labels;
    },
    async menuEvidence(token,task){
      const session=current;
      if(!mac||!session?.captured||session.token!==token)return [];
      session.process.stdin.write(JSON.stringify({action:'menuEvidence',task:task.slice(0,4000)})+'\n');
      const result=await session.read();
      if(current!==session||!Array.isArray(result.menus))throw Error('菜单观察已失效');
      return result.menus;
    },
    async inspectLabel(token,{x,y,width,height,label}){
      const session=current;
      if(!mac||!session?.captured||session.token!==token)throw Error('名称核对所需的观察已失效');
      session.process.stdin.write(JSON.stringify({action:'inspectLabel',language:/[\p{Script=Han}]/u.test(label||'')?'zh':'',x:String(x),y:String(y),width:String(width),height:String(height)})+'\n');
      const result=await session.read();
      if(current!==session||!Array.isArray(result.labels))throw Error('无法核对名称');
      return result;
    },
    async classifyNavigation(token,x,y,destination){
      const session=current;
      if(!mac||!session?.captured||session.token!==token)return false;
      session.process.stdin.write(JSON.stringify({action:'classifyNavigation',x:String(x),y:String(y),destination:destination?.requested,observedLabel:destination?.observed})+'\n');
      const result=await session.read();
      return current===session&&['expand','showMenu','menuDestination'].includes(result.navigation);
    },
    async classifyListText(token,x,y){
      const session=current;
      if(!mac||!session?.captured||session.token!==token)return false;
      session.process.stdin.write(JSON.stringify({action:'classifyListText',x:String(x),y:String(y)})+'\n');
      const result=await session.read();
      return current===session&&result.listText===true;
    },
    async readQueryWindow(token,direction){
      const session=current;
      if(!session?.readOnly || session.token!==token)throw Error('查询的原窗口读取会话已结束');
      if(!['observe','up','down'].includes(direction))throw Error('查询提交后只能观察或滚动');
      session.process.stdin.write(direction+'\n');
      const result=await session.read();
      if(current!==session)throw Error('原窗口读取会话已改变');
      return result;
    },
    async observeDialog(token){
      const session=current;
      if(!session?.dialog || session.token!==token)throw Error('弹窗观察已失效');
      session.process.stdin.write('observe-dialog\n');
      const result=await session.read();
      if(current!==session || !Array.isArray(result.dialog))throw Error('弹窗已改变');
      return result.dialog;
    },
    async apply({token,id,action,value,x,y,x2,y2,key,watchInput,returnFromApproval,followDialog,namedRow}){
      lastHitChecks=undefined;
      if(action==='windowsVisualInvoke'){
        const session=visual;
        if(mac || !session || session.token!==token)return false;
        try{
          session.child.stdin.end('visual-apply\n');
          const receipt=await session.receive();
          if(receipt.reason==='staleVisual')throw Object.assign(Error('候选控件已变化，未执行'),{code:'STALE_PIXELS_BEFORE_DISPATCH'});
          return receipt.applied===true;
        }finally{if(visual===session)discardVisual();}
      }
      const observed=current;
      if(!observed || observed.token!==token)return false;
      let retained=false;
      try{
        if(action==='dialogClick'){
          if(!observed.dialog)return false;
          observed.process.stdin.write(JSON.stringify({action,id})+'\n');
          return (await observed.read()).applied===true;
        }
        if(action==='enter'){
          if(!observed.verified)return false;
          observed.verified=false;
          observed.process.stdin.write('confirmed-return\n');
          const receipt=await observed.read();
          queryOutput=receipt.output;
          retained=receipt.applied===true && receipt.readOnly===true;
          observed.readOnly=retained;
          return receipt.applied===true;
        }
        const visual=mac&&observed.captured&&['openCollectionItem','performNavigation','selectListText','point','doublePoint','hoverPoint','rightPoint','dragPoint','pressKey','scrollDown','scrollUp','readPageDown','listPageDown','typeText','typeQuery','verifyExisting'].includes(action);
        if(!visual&&((action!=='click' && !(mac&&['select','expand','showMenu','openItem','preference'].includes(action)) && !(!mac && ['select','expand','openItem'].includes(action)) && !(canFill && ['fill','writeDocument'].includes(action) && typeof value==='string' && value.length<=2000))||!/^\d+$/.test(id)))return false;
        const line=canFill?JSON.stringify({id,action,value,key,...(returnFromApproval?{returnFromApproval:"true"}:{}),...(watchInput?{watchInput:"true"}:{}),...(x2===undefined?{}:{x2:String(x2),y2:String(y2)}),...(namedRow?{namedRow:"true"}:{}),...(followDialog?{followDialog:"true"}:{}),...(x===undefined?{}:{x:String(x),y:String(y)})}):id;
        observed.process.stdin.write(line+'\n');
        const result=await observed.read();
        if(action==='writeDocument' && result.applied && Array.isArray(result.readings))return {readings:result.readings};
        if(action==='writeDocument' && result.applied && result.verified!==true)throw Error('文档回读未核实，不可重复输入');
        if((action==='typeText'||action==='typeQuery'||action==='verifyExisting')&&result.applied===true){
          retained=result.verified===true && current===observed;
          observed.verified=retained;
          return retained?'verified':'unverified';
        }
        if(followDialog && result.applied===true && Array.isArray(result.dialog)){
          observed.dialog=true;retained=true;return {dialog:result.dialog};
        }
        lastHitChecks=result.hitChecks;
        if(result.reason==='takeover')throw Object.assign(Error('检测到人工操作'),{code:'DESKTOP_TAKEOVER'});
        if(result.reason){
          const reasons={window:'已授权窗口已改变',focus:'焦点未从审批卡返回原窗口，或用户已切换应用',pixels:'目标位置或像素已改变',mouseHit:'鼠标落点由其他窗口接收或不可用',axHit:'辅助功能命中无法归属已授权窗口',unavailable:'系统不支持定向点击'};
          const failure=Error((reasons[result.reason]||'目标未通过复核')+(lastHitChecks?.mouseWindow?' · mouseWindow='+lastHitChecks.mouseWindow+' · accessibilityWindow='+lastHitChecks.accessibilityWindow:''));
          failure.code=result.reason==='pixels'?'STALE_PIXELS_BEFORE_DISPATCH':'DESKTOP_PREFLIGHT_BLOCKED';
          throw failure;
        }
        return result.applied===true;
      }finally{if(!retained&&current===observed)discard();}
    }};
}
module.exports={listWindows,nativeDriver};
