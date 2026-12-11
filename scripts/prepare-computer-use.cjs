'use strict';
const {execFileSync}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),src=path.join(root,'core/computer-use/native');
if(process.platform==='darwin'){
  const capture=path.join(root,'build/window-capture.node'),captureSource=path.join(src,'WindowCapture.mm');
  if(!fs.existsSync(capture)||fs.statSync(captureSource).mtimeMs>fs.statSync(capture).mtimeMs){
    const headers=process.env.npm_config_nodedir?path.join(process.env.npm_config_nodedir,'include/node'):path.resolve(path.dirname(fs.realpathSync(process.execPath)),'../include/node');
    execFileSync('xcrun',['clang++','-std=c++17','-fobjc-arc','-bundle','-undefined','dynamic_lookup','-mmacosx-version-min=12.3','-I'+headers,'-framework','AppKit','-framework','ScreenCaptureKit','-framework','CoreGraphics',captureSource,'-o',capture],{stdio:'inherit'});
  }
  const output=path.join(root,'build/computer-use-probe'),source=path.join(src,'WindowProbe.swift');
  const sessionSource=path.join(src,'WindowSession.swift');
  const inputSource=path.join(src,'WindowInput.swift');
  const appSource=path.join(src,'DesktopApp.swift');
  const raster=path.join(src,'TerminalRaster.swift');
  const preferences=path.join(src,"PreferenceSurface.swift");
  if(!fs.existsSync(output)||[raster,preferences,appSource,inputSource,sessionSource,source].some(file=>fs.statSync(file).mtimeMs>fs.statSync(output).mtimeMs)){
    execFileSync('xcrun',['swiftc','-O','-parse-as-library','-target',process.arch==='arm64'?'arm64-apple-macos12.3':'x86_64-apple-macos12.3',source,sessionSource,inputSource,appSource,preferences,raster,'-o',output],{stdio:'inherit'});
  }
}else if(process.platform==='win32'){
  const dotnet=path.join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319');
  const refs=['UIAutomationClient','UIAutomationTypes','WindowsBase'].map(n=>'/reference:'+path.join(dotnet,'WPF',n+'.dll'));
  execFileSync(path.join(dotnet,'csc.exe'),['/nologo','/codepage:65001','/target:exe','/platform:x64',
    '/reference:System.Web.Extensions.dll','/reference:System.Drawing.dll',...refs,
    '/out:'+path.join(root,'build/computer-use-probe.exe'),
    path.join(src,'WindowProbe.cs'),path.join(src,'WindowsWindowVision.cs')],{stdio:'inherit'});
}
