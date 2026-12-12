'use strict';
function supportsChatDesktop(platform=process.platform,arch=process.arch){
  return (platform==='win32' && arch==='x64')||(platform==='darwin' && arch==='arm64');
}
function capabilities({systemPreferences},platform=process.platform){
  const localBrowser=require('./playwright-driver.cjs').installedBrowser();
  const result={appGrantScope:'application',appSettingsAvailable:supportsChatDesktop(platform),browser:localBrowser?'Playwright · 本机 Chrome / Edge 可用':'Playwright · 未检测到本机 Chrome / Edge',platform,accessibility:'不可用',screen:'不可用'};
  if(platform==='darwin'){
    result.accessibility=systemPreferences.isTrustedAccessibilityClient(false)?'已授权':'未授权';
    result.screen=systemPreferences.getMediaAccessStatus('screen');
  }
  result.discovery={
    environment:platform+'-'+process.arch,
    browser:{driver:'playwright',installation:localBrowser?'installed':'notInstalled'},
    desktop:{supported:supportsChatDesktop(platform),...(platform==='darwin'?{
      accessibility:result.accessibility==='已授权'?'granted':'denied',screenCapture:result.screen
    }:{})}
  };
  return result;
}
function executablePath(app){
  if(!['win32','darwin'].includes(process.platform))throw Error('平台尚未支持原生探测');
  const path=require('node:path');
  const binary='computer-use-probe'+(process.platform==='win32'?'.exe':'');
  return app.isPackaged?path.join(process.resourcesPath,'tools',binary):path.resolve(__dirname,'../../build',binary);
}
function windowCapture(app){
  return require(require('node:path').join(require('node:path').dirname(executablePath(app)),'window-capture.node')).capture;
}
async function probe(window,app){
  const executable=executablePath(app);
  const id=process.platform==='darwin'?window.getMediaSourceId().split(':')[1]:window.getNativeWindowHandle().readBigUInt64LE().toString();
  try{
    const stdout=await new Promise((resolve,reject)=>require('node:child_process').execFile(executable,[String(process.pid),id,...(process.platform==='darwin'?['--ax-only']:[])],{timeout:12000,maxBuffer:16384,windowsHide:true},(error,out)=>error?reject(error):resolve(out)));
    const result=JSON.parse(stdout);
    if(process.platform==='darwin'){
      try{
        const frame=await windowCapture(app)(Number(id),process.pid,window.getTitle(),false);
        const size=require('electron').nativeImage.createFromBuffer(frame.png).getSize();
        result.capture=size.width+'×'+size.height;
      }catch(error){result.capture=error.message;}
    }
    return result;
  }catch(error){throw Error('原生探测不可用 · '+(error.killed?'超时':error.code||'无效响应'));}
}
module.exports={supportsChatDesktop,capabilities,probe,executablePath,windowCapture};
