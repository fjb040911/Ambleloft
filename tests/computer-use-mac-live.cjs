'use strict';
// Opt-in, requires an unlocked Mac and Electron's AX and capture permissions.
// Run after node scripts/prepare-computer-use.cjs with Electron, outside the Node suite.
const {app,systemPreferences}=require('electron');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict');
const {spawn,execFileSync}=require('node:child_process');
const {setTimeout:delay}=require('node:timers/promises');
const {nativeDriver}=require('../core/computer-use/native-driver.cjs');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'desktop-test-'));
app.setPath('userData',directory);
app.whenReady().then(async()=>{
  assert.equal(process.platform,'darwin');
  assert.ok(systemPreferences.isTrustedAccessibilityClient(false));
  assert.equal(systemPreferences.getMediaAccessStatus('screen'),'granted');
  const binary=path.join(directory,'Fixture'),name=path.basename(directory);
  execFileSync('xcrun',['swiftc',path.join(__dirname,'fixtures/ComputerUseWindow.swift'),'-o',binary]);
  const target=spawn(binary,[name],{stdio:['pipe','pipe','inherit']});
  let driver,events='';
  target.stdout.on('data',s=>events+=s);
  try{
    for(let i=0;i<80&&!events.includes('ready ');i++)await delay(100);
    const id=events.match(/ready (\d+)/)?.[1];
    assert.ok(id,'Test window unavailable');
    driver=nativeDriver({id:'window:'+id+':0',name});
    await driver.open();
    const sample=await driver.observe('read','detail');
    await driver.capture('read');
    const area=sample.elements.find(i=>i.role==='AXTextArea');
    const anchor=driver.geometry.anchors[area.id];
    assert.ok(anchor);
    const words=["- Text ‘Example’ 42","— Text 'Example' 43","Text 'Example' 42"].map(label=>({...anchor,label}));
    words.push({...words[0],x:1,y:1});
    assert.deepEqual(await driver.checkText('read',words),["— Text 'Example' 42",'','','']);
    console.log('verified visible punctuation, changed number, incomplete line and wrong hit');
    for(const [action,pattern] of [
      ['hoverPoint',/move/],['scrollUp',/scroll 1488/],['scrollDown',/scroll 1400/],
      ['pressKey',/pageDown\nreleased/],['fill',/inputVerified/],
      ['rightPoint',/mouse 3\nmouse 4/],['doublePoint',/mouse 1\nmouse 2\nmouse 1\nmouse 2/],
      ['dragPoint',/mouse 1\n(mouse 6\n)+mouse 2/]
    ]){
      const token=action;
      const view=await driver.observe(token,'detail');
      const {width,height}=(await driver.capture(token)).getSize();
      const point={x:Math.floor(width*.3),y:Math.floor(height*.4)};
      const args=action==='fill'?{id:view.elements.find(i=>i.role==='AXTextField')?.id,value:'Sample'}:
        action==='pressKey'?{key:'pageDown'}:action==='dragPoint'?{...point,x2:Math.floor(width*.6),y2:point.y}:point;
      events='';
      assert.equal(await driver.apply({token,action,...args}),true,action);
      for(let i=0;i<25&&!pattern.test(events);i++)await delay(60);
      assert.match(events,pattern,action+' did not reach the test window');
      console.log('verified',action);
    }
    async function transition(code,pattern){
      events='';
      target.stdin.write(Buffer.from([code]));
      for(let i=0;i<40&&!pattern.test(events);i++)await delay(60);
      assert.match(events,pattern);
    }
    for(const [code,pattern] of [[1,/other focused/],[2,/sheet visible/]]){
      const token='pending-'+code;
      const snapshot=await driver.observe(token,'detail');
      const field=snapshot.elements.find(i=>i.role==='AXTextField');
      assert.ok(field);
      const stale={token,action:'fill',id:field.id,value:'Sample'};
      await transition(code,pattern);
      const result=await driver.apply(stale).catch(e=>{
        assert.equal(e.code,'DESKTOP_PREFLIGHT_BLOCKED');
        return false;
      });
      assert.equal(result,false);
      await delay(200);
      assert.doesNotMatch(events,/inputVerified/);
      await transition(3,/original focused/);
      assert.equal(await driver.apply(stale),false);
      console.log('verified',code===1?'window switch':'sheet','no stale input');
    }
  }finally{
    driver?.dispose();
    target.kill();
  }
}).catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>{
  fs.rmSync(directory,{recursive:true,force:true});
  app.exit(process.exitCode||0);
});
