'use strict';
// One emergency accelerator across local turns. Never unregister someone else's.
const stops=new Set();
const accelerator='CommandOrControl+Shift+F12';
let registered=false;
function emergency(shortcut,stop){
  if(!stops.size){
    try{registered=shortcut.register(accelerator,()=>{for(const fn of [...stops])fn();});}catch{registered=false;}
  }
  stops.add(stop);
  return {registered,close(){
    if(stops.delete(stop)&&!stops.size&&registered){
      registered=false;shortcut.unregister(accelerator);
    }
  }};
}
function placement(screen,bounds){
  const point=bounds&&[bounds.x,bounds.y,bounds.width,bounds.height].every(Number.isFinite)?
    {x:Math.round(bounds.x+bounds.width/2),y:Math.round(bounds.y+bounds.height/2)}:null;
  const display=screen.getDisplayNearestPoint(point?(bounds.physical?screen.screenToDipPoint(point):point):screen.getCursorScreenPoint());
  const {x,y,width}=display.workArea;
  return {x:Math.round(x+(width-400)/2),y:y+8};
}
function trayMenu({Tray,Menu,nativeImage},control,hotkey){
  // The icon is local, with no dependency on packaged app resource paths.
  const bytes=Buffer.alloc(18*18*4);
  for(let y=2;y<16;y++)for(let x=1;x<17;x++){
    if(x===1||x===16||y===2||y===13||y===15&&x>4&&x<13||x>6&&x<11&&y>5&&y<10)
      bytes.writeUInt32LE(0xff30aa84,4*(x+18*y));
  }
  const icon=nativeImage.createFromBitmap(bytes,{width:18,height:18});
  if(process.platform==='darwin')icon.setTemplateImage(true);
  const tray=new Tray(icon);
  let held;
  return {update(name,phase,label){
    tray.setToolTip('Ambleloft · '+name+' · '+label);
    if(held===(phase==='paused'))return;
    held=phase==='paused';
    tray.setContextMenu(Menu.buildFromTemplate([
      {label:held?'继续操控':'暂停操控',click:()=>control(held?'resume':'pause')},
      {label:'停止操控',click:()=>control('stop')},
      ...(hotkey?[{label:(process.platform==='darwin'?'⌘':'Ctrl')+' + Shift + F12 停止所有桌面任务',enabled:false}]:[])
    ]));
  },close:()=>tray.destroy()};
}
module.exports={emergency,placement,trayMenu};
