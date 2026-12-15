'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
class AppGrants{
  constructor(directory){this.dir=path.join(directory,'desktop-app-grants');}
  key(app,project,model){
    return createHash('sha256').update(JSON.stringify([app.id,app.path,app.hash,project??null,model.id,model.baseUrl,model.model,'window-read-v1'])).digest('hex');
  }
  legacySettingsKey(app,model){
    return createHash('sha256').update(JSON.stringify(['settings-app-v1',app.id,app.path,app.hash,model.id,model.baseUrl,model.model])).digest('hex');
  }
  settingsKey(app){
    return createHash('sha256').update(JSON.stringify(['settings-app-v2',app.id,app.path,app.hash])).digest('hex');
  }
  projectKey(app,project){
    return createHash('sha256').update(JSON.stringify(['project-app-v2',app.id,app.path,app.hash,project??null])).digest('hex');
  }
  migrateSettings(app,models){
    const key=this.settingsKey(app);
    for(const model of models){
      const oldKey=this.legacySettingsKey(app,model),old=this.read(oldKey);
      if(!old?.scope)continue;
      if(!this.read(key))this.save(key,old.name,'本地聊天',app.path);
      this.revoke(oldKey);
    }
  }
  file(key){if(!/^[a-f0-9]{64}$/.test(key))throw Error('无效授权');return path.join(this.dir,key);}
  read(key){try{return JSON.parse(fs.readFileSync(this.file(key),'utf8'));}catch{return null;}}
  save(key,name,scope,appPath,candidateImages=false,windowImages=false){
    fs.mkdirSync(this.dir,{mode:0o700,recursive:true});
    const grant={key,name,...(windowImages?{windowImages:true}:{}),...(candidateImages?{candidateImages:true}:{}),...(scope?{scope}:{}),...(appPath?{appPath}:{}),revision:randomUUID()},temp=this.file(key)+'.'+grant.revision;
    fs.writeFileSync(temp,JSON.stringify(grant),{mode:0o600});fs.renameSync(temp,this.file(key));return grant;
  }
  list(){if(!fs.existsSync(this.dir))return [];return fs.readdirSync(this.dir).filter(k=>/^[a-f0-9]{64}$/.test(k)).map(k=>this.read(k)).filter(Boolean).map(({key,name,scope,appPath,candidateImages,windowImages})=>({key,name,...(windowImages===true?{windowImages:true}:{}),...(candidateImages===true?{candidateImages:true}:{}),...(scope?{scope}:{}),...(appPath?{appPath}:{})}));}
  revoke(key){fs.rmSync(this.file(key),{force:true});}
}
module.exports={AppGrants};
