'use strict';
function capabilities({systemPreferences},platform=process.platform){
  const localBrowser=require('./playwright-driver.cjs').installedBrowser();
  const result={browser:'内置 Chromium · '+(localBrowser?'本机 Playwright 浏览器可用':'未检测到本机 Chrome / Edge'),platform,accessibility:'不可用',screen:'不可用'};
  if(platform==='darwin'){
    result.agentDesktop=process.arch==='arm64' && require('node:fs').existsSync(require('./agent-desktop-driver.cjs').binaryPath(require('electron').app));
    result.accessibility=systemPreferences.isTrustedAccessibilityClient(false)?'已授权':'未授权';
    result.screen=systemPreferences.getMediaAccessStatus('screen');
  }
  return result;
}
function executablePath(app){
  if(!['win32','darwin'].includes(process.platform))throw Error('平台尚未支持原生探测');
  const path=require('node:path');
  const binary='computer-use-probe'+(process.platform==='win32'?'.exe':'');
  return app.isPackaged?path.join(process.resourcesPath,'tools',binary):path.resolve(__dirname,'../../build',binary);
}
async function probe(window,app){
  const executable=executablePath(app);
  const id=process.platform==='darwin'?window.getMediaSourceId().split(':')[1]:window.getNativeWindowHandle().readBigUInt64LE().toString();
  try{
    const stdout=await new Promise((resolve,reject)=>require('node:child_process').execFile(executable,[String(process.pid),id],{timeout:12000,maxBuffer:16384,windowsHide:true},(error,out)=>error?reject(error):resolve(out)));
    return JSON.parse(stdout);
  }catch(error){throw Error('原生探测不可用 · '+(error.killed?'超时':error.code||'无效响应'));}
}
module.exports={capabilities,probe,executablePath};
