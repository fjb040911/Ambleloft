'use strict';
const path=require('node:path'),fs=require('node:fs');
const {targetURL,inspectPage}=require('./browser-driver.cjs');
const {originProxy}=require('./origin-proxy.cjs');

function installedBrowser(){
  const bases=[process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA].filter(Boolean);
  const paths=process.platform==='darwin'?['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']:
    process.platform==='win32'?bases.flatMap(base=>[path.join(base,'Microsoft/Edge/Application/msedge.exe'),path.join(base,'Google/Chrome/Application/chrome.exe')]):['/usr/bin/google-chrome','/usr/bin/chromium'];
  return paths.find(file=>fs.existsSync(file));
}
function createPlaywrightDriver(target,invalidate,onClose){
  let browser,proxy,page,cdp,profile,closed=false;
  let observation=null;
  function invalidateObservation(){observation=null;}
  function isCurrent(read){
    return read && read===observation && !closed && !page.isClosed() && page.url()===read.url && allowed(read.url);
  }
  const executablePath=installedBrowser();
  if(!executablePath)throw Error('本机未安装受支持的 Chrome 或 Edge，请选择内置 Chromium');
  const allowed=url=>{try{return targetURL(url).origin===target.origin;}catch{return false;}};
  async function dispose(){
    closed=true;invalidateObservation();proxy?.close();await browser?.close().catch(()=>{});
    if(profile)await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:3,retryDelay:50});
  }
  async function evaluate(expression){
    if(!page||!allowed(page.url()))throw Error('目标已改变');
    const {frameTree}=await cdp.send('Page.getFrameTree');
    const {executionContextId}=await cdp.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'Ambleloft'});
    const result=await cdp.send('Runtime.evaluate',{contextId:executionContextId,expression,returnByValue:true});
    if(result.exceptionDetails)throw Error('页面语义读取失败');
    return result.result.value;
  }
  return {
    async open(){
      proxy=await originProxy(target);
      try{
        if(closed)throw Error();
        const {chromium}=require('playwright-core');
        profile=await fs.promises.mkdtemp(path.join(require('node:os').tmpdir(),'amble-browser-'));
        browser=await chromium.launch({executablePath,headless:false,chromiumSandbox:true,proxy:proxy.config,timeout:10000,
          ignoreDefaultArgs:true,args:['--remote-debugging-pipe','--user-data-dir='+profile,'--no-startup-window','--no-first-run','--no-default-browser-check',
            '--disable-background-networking','--disable-extensions','--disable-quic','--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
            '--proxy-server='+proxy.config.server,'--proxy-bypass-list=<-loopback>']});
        if(closed)throw Error();
        browser.once('disconnected',onClose);
        const context=await browser.newContext({acceptDownloads:false,serviceWorkers:'block',permissions:[],viewport:null});
        await context.route('**/*',route=>{
          const request=route.request();
          try{
            if(allowed(request.url()) && request.frame().page()===page && request.frame()===page.mainFrame())return route.continue();
          }catch{}
          return route.abort();
        });
        await context.routeWebSocket('**/*',socket=>socket.close());
        page=await context.newPage();
        context.on('page',other=>{if(other!==page)void other.close().catch(()=>{});});
        page.once('close',onClose);
        page.on('framenavigated',frame=>{
          if(frame!==page.mainFrame())return;
          invalidateObservation();invalidate();
          if(!allowed(frame.url())&&frame.url()!=='about:blank')onClose();
        });
        cdp=await context.newCDPSession(page);
        await page.goto(target.href,{timeout:10000,waitUntil:'domcontentloaded'});await page.bringToFront();
      }catch(error){await dispose();throw error;}
    },
    dispose,invalidate:invalidateObservation,focus:()=>page?.bringToFront().catch(()=>{}),allowed:()=>!!page&&!closed&&allowed(page.url()),
    address:()=>{if(!page||!allowed(page.url()))return target.origin;const url=new URL(page.url());return url.origin+url.pathname;},
    async observe(token){
      const read={token,url:page.url()};
      observation=read;
      const result=await evaluate('('+inspectPage.toString()+')('+JSON.stringify(token)+')');
      if(!isCurrent(read))throw Error('观察期间页面已改变');
      return result;
    },
    async apply({token,id,action,value}){
      if(!isCurrent(observation)||observation.token!==token)return false;
      invalidateObservation();
      return evaluate('globalThis.browserAction?.(...'+JSON.stringify([token,id,action,value,Date.now()+9500])+') === true');
    },
    async capture(token){
      const read=observation;
      if(!isCurrent(read)||read.token!==token||read.captured)throw Error('截图授权已失效');
      read.captured=true;
      const png=await page.screenshot({type:'png',timeout:8000});
      if(!isCurrent(read))throw Error('截图期间页面已改变');
      return require('electron').nativeImage.createFromBuffer(png);
    }
  };
}
module.exports={installedBrowser,createPlaywrightDriver};
