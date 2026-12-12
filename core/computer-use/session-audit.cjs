'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');

class SessionAudit {
  constructor(directory){this.directory=directory && path.join(directory,'computer-use');}
  file(run,project){return path.join(this.directory,createHash('sha256').update(JSON.stringify([run,project??null])).digest('hex')+'.json');}
  read(run,project){
    if(!this.directory)return [];
    try{return JSON.parse(fs.readFileSync(this.file(run,project),'utf8'));}
    catch(error){if(error.code==='ENOENT')return [];throw Error('无法读取会话审计');}
  }
  append(session,kind,evidence){
    if(!this.directory)return;
    const rows=this.read(session.run,session.project).slice(-99);
    rows.push({id:session.id,kind,at:new Date().toISOString(),...(evidence?{evidence}:{})});
    fs.mkdirSync(this.directory,{recursive:true,mode:0o700});
    const file=this.file(session.run,session.project),temp=file+'.'+randomUUID();
    try{fs.writeFileSync(temp,JSON.stringify(rows),{mode:0o600,flush:true});fs.renameSync(temp,file);}
    finally{fs.rmSync(temp,{force:true});}
  }
}
module.exports={SessionAudit};
