const fs=require('node:fs');
const path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {CURRENT_SCHEMA,versionOf}=require('./storage-schema.cjs');

async function openStorageUpgrade(directory,{BrowserWindow}){
  const file=path.join(directory,'atelier.sqlite');
  if(!fs.existsSync(file))return;
  const db=new DatabaseSync(file,{readOnly:true});
  let version,empty;
  try{
    version=versionOf(db);
    empty=version===0&&!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' LIMIT 1").get();
  }finally{db.close();}
  if(empty||version>=CURRENT_SCHEMA)return;
  const window=new BrowserWindow({width:560,height:300,resizable:false,closable:false,minimizable:false,show:false,
    webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,preload:path.join(__dirname,'storage-upgrade-preload.cjs')}});
  window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  window.webContents.on('will-navigate',event=>event.preventDefault());
  await window.loadFile(path.join(__dirname,'storage-upgrade.html'));
  function display(value){if(!window.isDestroyed())window.webContents.send('storage-upgrade:state',value);}
  function progress(status={}){
    const copying=status.phase==='copying',validating=status.phase==='validating';
    display({version:`数据库版本 ${version} → ${CURRENT_SCHEMA}`,phase:copying?'正在建立历史索引':validating?'正在核对记录身份、顺序和完整性':'正在检查空间并创建一致性备份',
      detail:copying?`已处理 ${status.records} / ${status.total} 条记录。`:'校验通过后将切换到新版本。',records:status.records,total:status.total});
  }
  progress();
  window.show();
  return {window,progress};
}
module.exports={openStorageUpgrade};
