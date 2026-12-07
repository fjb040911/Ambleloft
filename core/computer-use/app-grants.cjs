'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
class AppGrants{
  constructor(directory){this.dir=path.join(directory,'desktop-app-grants');}
  key(app,project,model){
    return createHash('sha256').update(JSON.stringify([app.id,app.path,app.hash,project??null,model.id,model.baseUrl,model.model,'window-read-v1'])).digest('hex');
  }
  file(key){if(!/^[a-f0-9]{64}$/.test(key))throw Error('无效授权');return path.join(this.dir,key);}
  read(key){try{return JSON.parse(fs.readFileSync(this.file(key),'utf8'));}catch{return null;}}
  save(key,name){
    fs.mkdirSync(this.dir,{mode:0o700,recursive:true});
    const grant={key,name,revision:randomUUID()},temp=this.file(key)+'.'+grant.revision;
    fs.writeFileSync(temp,JSON.stringify(grant),{mode:0o600});fs.renameSync(temp,this.file(key));return grant;
  }
  list(){if(!fs.existsSync(this.dir))return [];return fs.readdirSync(this.dir).filter(k=>/^[a-f0-9]{64}$/.test(k)).map(k=>this.read(k)).filter(Boolean).map(({key,name})=>({key,name}));}
  revoke(key){fs.rmSync(this.file(key),{force:true});}
}
module.exports={AppGrants};
