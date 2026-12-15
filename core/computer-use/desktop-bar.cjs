'use strict';
// Static, sandboxed content. Only this webContents can send task controls.
const labels={opening:'准备操作',observing:'查看窗口',acting:'正在操作',waiting:'等待界面',verifying:'核对结果',recovering:'重新定位',approval:'等待确认',thinking:'判断下一步',paused:'已暂停'};
const details={displayed:'已显示目标',scrollStopped:'滚动无变化，已停下',navigate:'打开条目',click:'点击控件',hover:'悬停查看',drag:'拖动控件',doubleClick:'双击条目',rightClick:'打开右键菜单',scroll:'滚动窗口',select:'选择条目',pressKey:'使用导航键',type:'输入文本',fill:'填写搜索框',runQuery:'核对查询命令',inspectRegion:'放大查看'};
const {emergency,placement,trayMenu}=require('./desktop-safety.cjs');
function createBar(control){
  const {BrowserWindow,screen}=require('electron');
  let position=placement(screen);
  const win=new BrowserWindow({width:400,height:54,...position,
    show:false,frame:false,transparent:true,resizable:false,focusable:false,skipTaskbar:true,
    alwaysOnTop:true,...(process.platform==='darwin'?{type:'panel'}:{}),
    webPreferences:{preload:require('node:path').join(__dirname,'desktop-bar-preload.cjs'),sandbox:true,nodeIntegration:false,contextIsolation:true}});
  win.setContentProtection(true);
  const wc=win.webContents;
  wc.setWindowOpenHandler(()=>({action:'deny'}));
  wc.on('will-navigate',e=>e.preventDefault());
  let ready=false,closed=false,state,tray;
  const stop=emergency(require('electron').globalShortcut,()=>control('stop'));
  try{tray=trayMenu(require('electron'),control,stop.registered);}catch{/* The bar remains available without a system tray. */}
  function cleanup(){
    if(closed)return;
    closed=true;stop.close();tray?.close();
  }
  function render(){
    if(!ready||closed||!state)return;
    const [name,phase,detail]=state;
    const label=details[detail]||labels[phase];
    const data=[name,label,phase==='paused',stop.registered?(process.platform==='darwin'?'⌘ ⇧ F12':'Ctrl Shift F12'):''];
    tray?.update(name,phase,label);
    wc.send('desktop-phase',...data);
  }
  wc.ipc.on('desktop-control',(event,action)=>{
    if(closed||!ready||event.senderFrame!==wc.mainFrame)return;
    if(['pause','resume','stop'].includes(action))control(action);
  });
  win.on('closed',()=>{if(!closed){cleanup();control('stop');}});
  wc.once('did-finish-load',()=>{if(!closed){ready=true;render();win.showInactive();}});
  const html=`<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'">
<style>body{margin:2px;padding:0 12px;display:flex;align-items:center;gap:9px;height:50px;background:#202226;color:white;font:13px system-ui;border-radius:15px;user-select:none}i{width:8px;height:8px;border-radius:50%;background:#64dfb4}div{flex:1;min-width:0}span{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#d2d4da;font-size:12px}button{border:0;border-radius:9px;padding:7px 11px;background:#404248;color:white;cursor:pointer}button:last-child{color:#ffb8b3}button:hover{background:#555962}</style>
<i></i><div><b>Ambleloft 正在操控电脑</b><span></span></div><button>暂停</button><button>停止</button>
`;
  win.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html)).catch(()=>{if(!closed)control('stop');});
  return {
    isVisible:()=>ready&&!closed&&!win.isDestroyed()&&win.isVisible()&&!wc.isDestroyed()&&!wc.isCrashed(),
    update(name,phase,bounds,detail){
      if(closed)return;
      if(bounds){
        const target=placement(screen,bounds);
        if(target.x!==position.x||target.y!==position.y)win.setPosition(target.x,target.y,false);
        position=target;
      }
      state=[name,phase,detail];render();
    },close(){cleanup();if(!win.isDestroyed())win.destroy();}};
}
module.exports={createBar};
