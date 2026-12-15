'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {placement,trayMenu}=require('../core/computer-use/desktop-safety.cjs');

// Windows capture uses physical pixels with a monitor-local scale. The bar uses DIP.
for(const scale of [1,1.25,1.5,2]){
  test('target screen at '+scale*100+'%, left of primary with top taskbar',()=>{
    const primary={workArea:{x:0,y:0,width:1920,height:1040}};
    const secondary={workArea:{x:-1280,y:40,width:1280,height:760}};
    let conversions=0;
    const screen={
      screenToDipPoint(p){
        conversions++;
        assert.deepEqual(p,{x:-640*scale,y:400*scale});
        return {x:p.x/scale,y:p.y/scale};
      },
      getCursorScreenPoint:()=>({x:300,y:200}),
      getDisplayNearestPoint:p=>p.x<0?secondary:primary
    };
    const target={x:-960,y:200,width:640,height:400};
    const pixels=Object.fromEntries(Object.entries(target).map(([k,v])=>[k,v*scale]));
    assert.deepEqual(placement(screen),{x:760,y:8});
    assert.deepEqual(placement(screen,target),{x:-840,y:48});
    assert.deepEqual(placement(screen,{...pixels,physical:true}),{x:-840,y:48});
    assert.equal(conversions,1);
    assert.deepEqual(placement(screen,{...pixels,physical:true,x:NaN}),{x:760,y:8});
  });
}
test('menu follows current phase and only advertises a registered emergency shortcut',()=>{
  for(const hotkey of [false,true]){
    const actions=[];
    let menu,destroyed=false;
    class Tray {
      setContextMenu(value){menu=value;}
      setToolTip(){}
      destroy(){destroyed=true;}
    }
    const tray=trayMenu({Tray,Menu:{buildFromTemplate:t=>t},nativeImage:{createFromBitmap:()=>({setTemplateImage(){}})}},
      action=>actions.push(action),hotkey);
    tray.update('Test','thinking','Test');
    assert.equal(menu.length,hotkey?3:2);
    if(hotkey)assert.equal(menu[2].enabled,false);
    menu[0].click();
    tray.update('Test','paused','Test');menu[0].click();
    tray.update('Test','recovering','Test');menu[1].click();
    assert.deepEqual(actions,['pause','resume','stop']);
    tray.close();
    assert.equal(destroyed,true);
  }
});
