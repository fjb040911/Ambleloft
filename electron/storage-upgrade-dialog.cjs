const fs=require('node:fs');
const path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {CURRENT_SCHEMA,versionOf}=require('./storage-schema.cjs');

async function openStorageUpgrade(directory,{BrowserWindow,ipcMain}){
  const file=path.join(directory,'atelier.sqlite');
  if(!fs.existsSync(file))return;
  const db=new DatabaseSync(file,{readOnly:true});
  let version,empty;
  try{
    version=versionOf(db);
    empty=version===0&&!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' LIMIT 1").get();
  }finally{db.close();}
  if(empty||version>=CURRENT_SCHEMA)return;
  const window=new BrowserWindow({width:560,height:300,resizable:false,minimizable:false,show:false,
    webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,preload:path.join(__dirname,'storage-upgrade-preload.cjs')}});
  window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  window.webContents.on('will-navigate',event=>event.preventDefault());
  await window.loadFile(path.join(__dirname,'storage-upgrade.html'));
  function display(value){if(!window.isDestroyed())window.webContents.send('storage-upgrade:state',value);}
  function choice(value){
    return new Promise(resolve=>{
      function finish(proceed){
        ipcMain.removeListener('storage-upgrade:choice',receive);
        window.removeListener('closed',closed);
        resolve(proceed);
      }
      function closed(){finish(false);}
      function receive(event,action){
        if(event.sender!==window.webContents||event.senderFrame!==window.webContents.mainFrame)return;
        if(action==='continue'||action==='exit')finish(action==='continue');
      }
      ipcMain.on('storage-upgrade:choice',receive);window.once('closed',closed);
      display(value);window.show();
    });
  }
  function progress(status={}){
    const copying=status.phase==='copying',validating=status.phase==='validating';
    display({mode:'working',title:'正在升级本地存储',phase:copying?'正在建立历史索引':validating?'正在核对记录身份、顺序和完整性':'正在检查空间并创建一致性备份',
      detail:copying?`已处理 ${status.records} / ${status.total} 条记录。`:'校验通过后将切换到新版本。',records:status.records,total:status.total});
  }
  return {window,progress,async start(){
    const proceed=await choice({mode:'start',title:'升级本地存储',phase:`数据库版本 ${version} → ${CURRENT_SCHEMA}`,
      detail:'升级将在本地创建一致性备份并建立历史索引。聊天、执行过程和业务凭证均会保留。'});
    if(proceed){window.setClosable(false);progress();}
    return proceed;
  },complete:()=>choice({mode:'done',title:'存储升级完成',phase:'历史记录已通过数据库完整性校验。',detail:'当前数据库版本 '+CURRENT_SCHEMA+'。原版本备份已保存在本机数据目录。'})};
}
module.exports={openStorageUpgrade};
