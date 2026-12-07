'use strict';
const {spawn}=require('node:child_process');
const readline=require('node:readline');
const {executablePath}=require('./capabilities.cjs');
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
  let readingPane,current,identity,lastHitChecks,rowRegions=[],preferences=[],closed=false,canFill=mac;
  function discard(){if(current){current.process.kill();current=null;}}
  async function start(){
    discard();
    if(closed)throw Error('会话已关闭');
    const processHandle=spawn(binary,['session',target.id.split(':')[1],String(process.pid)],{stdio:['pipe','pipe','ignore'],windowsHide:true});
    processHandle.stdin.on('error',()=>{});
    const lines=readline.createInterface({input:processHandle.stdout})[Symbol.asyncIterator]();
    processHandle.on('error',()=>processHandle.stdout.destroy());
    async function read(){
      const {value,done}=await bounded(lines.next());
      if(done)throw Error('窗口、权限或驱动已改变');
      const data=JSON.parse(value);if(data.error)throw Error('原生驱动未完成操作');return data;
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
  return {get readingPane(){return readingPane;},get preferences(){return preferences;},get rowRegions(){return rowRegions;},get hitChecks(){return lastHitChecks;},get canFill(){return canFill;},canCapture:mac && Number.parseInt(process.getSystemVersion(),10)>=14,
    open:async()=>{
      const session=await start();
      try{
        if(mac){
          session.process.stdin.end('raise\n');
          if(!(await session.read()).raised)throw Error('所选窗口未切到前台');
        }
      }finally{if(current===session)discard();}
    },allowed:()=>!closed,dispose:()=>{closed=true;discard();},invalidate:discard,
    async observe(token,reading=false){
      const session=await start();session.token=token;session.process.stdin.write(mac&&reading==='preferences'?'observe-prefs\n':mac&&reading==='detail'?'observe-detail\n':mac&&reading?'observe-read\n':'observe\n');
      try{return await session.read();}catch(error){if(current===session)discard();throw error;}
    },
    async capture(token){
      const observed=current;
      if(!mac || !observed || observed.token!==token || observed.captured)throw Error('截图授权已失效');
      observed.captured=true;
      observed.process.stdin.write('capture\n');
      const {png,rows,pane,preferences:targets}=await observed.read();
      readingPane=pane;preferences=targets||[];
      rowRegions=rows||[];
      if(current!==observed || typeof png!=='string')throw Error('截图目标已改变');
      const image=require('electron').nativeImage.createFromBuffer(Buffer.from(png,'base64'));
      if(image.isEmpty())throw Error('未取得窗口截图');
      return image;
    },
    async classifyNavigation(token,x,y){
      const session=current;
      if(!mac||!session?.captured||session.token!==token)return false;
      session.process.stdin.write(JSON.stringify({action:'classifyNavigation',x:String(x),y:String(y)})+'\n');
      const result=await session.read();
      return current===session&&['expand','showMenu'].includes(result.navigation);
    },
    async classifyListText(token,x,y){
      const session=current;
      if(!mac||!session?.captured||session.token!==token)return false;
      session.process.stdin.write(JSON.stringify({action:'classifyListText',x:String(x),y:String(y)})+'\n');
      const result=await session.read();
      return current===session&&result.listText===true;
    },
    async apply({token,id,action,value,x,y}){
      lastHitChecks=undefined;
      const observed=current;
      if(!observed || observed.token!==token)return false;
      let retained=false;
      try{
        if(action==='enter'){
          if(!observed.verified)return false;
          observed.verified=false;
          observed.process.stdin.end('confirmed-return\n');
          return (await observed.read()).applied===true;
        }
        const visual=mac&&observed.captured&&['performNavigation','selectListText','point','doublePoint','scrollDown','scrollUp','readPageDown','listPageDown','typeText','verifyExisting'].includes(action);
        if(!visual&&((action!=='click' && !(mac&&['select','expand','showMenu','preference'].includes(action)) && !(canFill && action==='fill' && typeof value==='string' && value.length<=2000))||!/^\d+$/.test(id)))return false;
        const line=canFill?JSON.stringify({id,action,value,...(x===undefined?{}:{x:String(x),y:String(y)})}):id;
        observed.process.stdin.write(line+'\n');
        const result=await observed.read();
        if((action==='typeText'||action==='verifyExisting')&&result.applied===true){
          retained=result.verified===true && current===observed;
          observed.verified=retained;
          return retained?'verified':'unverified';
        }
        lastHitChecks=result.hitChecks;
        if(result.reason){
          const reasons={window:'已授权窗口已改变',focus:'焦点未从审批卡返回原窗口，或用户已切换应用',pixels:'目标位置或像素已改变',mouseHit:'鼠标落点由其他窗口接收或不可用',axHit:'辅助功能命中无法归属已授权窗口',unavailable:'系统不支持定向点击'};
          throw Error((reasons[result.reason]||'目标未通过复核')+(lastHitChecks?.mouseWindow?' · mouseWindow='+lastHitChecks.mouseWindow+' · accessibilityWindow='+lastHitChecks.accessibilityWindow:''));
        }
        return result.applied===true;
      }finally{if(!retained&&current===observed)discard();}
    }};
}
module.exports={listWindows,nativeDriver};
