const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('upgrade',{
  onChange:listener=>ipcRenderer.on('storage-upgrade:state',(_event,value)=>listener(value)),
});
