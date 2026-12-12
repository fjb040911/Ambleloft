const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('upgrade',{
  choose:choice=>ipcRenderer.send('storage-upgrade:choice',choice),
  onChange:listener=>ipcRenderer.on('storage-upgrade:state',(_event,value)=>listener(value)),
});
