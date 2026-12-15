'use strict';
// Manual opt-in. Requires an unlocked Mac with AX enabled and a free emergency shortcut.
// No model or external app. Uses the real status menu, shortcut and a disposable test window.
const {app, BrowserWindow, globalShortcut, screen, systemPreferences}=require('electron');
const {execFile, execFileSync, spawn}=require('node:child_process');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');
const {promisify}=require('node:util');
const {createBar}=require('../core/computer-use/desktop-bar.cjs');
const {nativeDriver}=require('../core/computer-use/native-driver.cjs');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'desktop-bar-test-'));
const shortcut='CommandOrControl+Shift+F12';
app.setPath('userData',directory);
app.on('window-all-closed',()=>{});
async function until(check,what){
  for(let n=0;n<240;n++){if(await check())return;await delay(50);}
  throw Error(what);
}
app.whenReady().then(async()=>{
  assert.equal(process.platform,'darwin');
  assert.ok(systemPreferences.isTrustedAccessibilityClient(false));
  assert.ok(!globalShortcut.isRegistered(shortcut));
  function compile(name){
    const binary=path.join(directory,name);
    execFileSync('xcrun',['swiftc',path.join(__dirname,'fixtures',name+'.swift'),'-o',binary]);
    return binary;
  }
  const helper=compile('ComputerUseControls');
  const send=action=>promisify(execFile)(helper,[String(process.pid),action],{timeout:4000});
  const name=path.basename(directory);
  const target=spawn(compile('ComputerUseWindow'),[name],{stdio:['ignore','pipe','inherit']});
  let bar,driver,owner,events='',phase='observing';
  const actions=[];
  target.stdout.on('data',s=>events+=s);
  try{
    await until(()=>events.includes('ready '),'No test window');
    const id=events.match(/ready (\d+)/)[1];
    driver=nativeDriver({id:'window:'+id+':0',name});
    await driver.open();
    bar=createBar(action=>{
      actions.push(action);
      if(action==='stop'){bar.close();return;}
      phase=action==='pause'?'paused':'recovering';
      bar.update('QA',phase);
    });
    bar.update('QA',phase);
    await until(bar.isVisible,'Bar unavailable');
    const panel=BrowserWindow.getAllWindows()[0];
    assert.equal(panel.isFocused(),false);
    for(const d of screen.getAllDisplays()){
      bar.update('QA',phase,d.bounds);
      const expected=[Math.round(d.workArea.x+(d.workArea.width-400)/2),d.workArea.y+8];
      await until(()=>panel.getPosition().every((x,i)=>Math.abs(x-expected[i])<2),'Bar position');
      console.log('display',d.scaleFactor,panel.getPosition());
    }
    for(const [label,status] of [['暂停操控','paused'],['继续操控','recovering']]){
      await send(label);
      await until(()=>phase===status,label);
      console.log('verified',label);
    }
    await driver.open();
    const view=await driver.observe('before','detail');
    const field=view.elements.find(e=>e.action==='fill');
    assert.ok(field);
    owner=new BrowserWindow({width:350,height:200,title:'QA',show:false});
    await owner.loadURL('data:text/plain,QA');
    app.focus({steal:true});owner.show();owner.focus();
    await until(()=>owner.isFocused(),'No focus switch');
    assert.ok(globalShortcut.isRegistered(shortcut),'Shortcut registration unavailable');
    await send('stop');
    await until(()=>!bar.isVisible(),'Emergency key');
    assert.deepEqual(actions,['pause','resume','stop']);
    assert.equal(globalShortcut.isRegistered(shortcut),false);
    console.log('verified system shortcut and cleanup');
    // Force a late commit in the native layer even though the host would have cancelled.
    // Switching back removes the focus guard so only the input stamp can prevent writing.
    const refocus=nativeDriver({id:'window:'+id+':0',name});
    try{await refocus.open();}finally{refocus.dispose();}
    await assert.rejects(driver.apply({token:'before',action:'fill',id:field.id,value:'Sample',watchInput:true}),
      {code:'DESKTOP_TAKEOVER'});
    await delay(400);
    assert.ok(!events.includes('inputVerified'));
    console.log('verified interrupted commit blocked after focus returned');
  }finally{
    bar?.close();driver?.dispose();owner?.destroy();target.kill();
  }
}).catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{
  fs.rmSync(directory,{recursive:true,force:true});
  app.exit(process.exitCode||0);
});
