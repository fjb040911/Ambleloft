'use strict';
const {execFileSync}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),src=path.join(root,'core/computer-use/native');
if(process.platform==='darwin'){
  const output=path.join(root,'build/computer-use-probe'),source=path.join(src,'WindowProbe.swift');
  const sessionSource=path.join(src,'WindowSession.swift');
  const inputSource=path.join(src,'WindowInput.swift');
  const gridSource=path.join(src,'TerminalGrid.swift');
  const appSource=path.join(src,'DesktopApp.swift');
  const preferences=path.join(src,"PreferenceSurface.swift");
  if(!fs.existsSync(output)||[preferences,appSource,gridSource,inputSource,sessionSource,source].some(file=>fs.statSync(file).mtimeMs>fs.statSync(output).mtimeMs)){
    execFileSync('xcrun',['swiftc','-parse-as-library','-target',process.arch==='arm64'?'arm64-apple-macos12.3':'x86_64-apple-macos12.3',source,sessionSource,inputSource,gridSource,appSource,preferences,'-o',output],{stdio:'inherit'});
  }
}else if(process.platform==='win32'){
  const dotnet=path.join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319');
  const refs=['UIAutomationClient','UIAutomationTypes','WindowsBase'].map(n=>'/reference:'+path.join(dotnet,'WPF',n+'.dll'));
  execFileSync(path.join(dotnet,'csc.exe'),['/nologo','/codepage:65001','/target:exe','/platform:x64','/reference:System.Web.Extensions.dll',...refs,'/out:'+path.join(root,'build/computer-use-probe.exe'),path.join(src,'WindowProbe.cs')],{stdio:'inherit'});
}
