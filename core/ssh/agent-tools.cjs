const {sameTarget,targetLabel}=require('./environment.cjs');
const {randomUUID,createHash}=require('node:crypto');
const {quote} = require('./service.cjs');
const {uploadChatAttachments} = require('./chat-attachments.cjs');
const {selectedAttachment, localPath, readAttachment} = require('./local-attachments.cjs');
const schema=properties=>({type:'object',properties,additionalProperties:false});
const attachmentRef = {...schema({id:{type:'string'}, path:{type:'string', description:'Optional entry within the selected directory.'}}), required:['id']};
const tools=[
 {name:'attachment_read',description:'Read a user-selected attachment on the client without SSH upload. Give its ID and optionally a relative path inside the directory. Lists directories and reads UTF-8 text or binary bytes (base64) in pages. Continue at nextOffset when present.',inputSchema:{...schema({...attachmentRef.properties,offset:{type:'integer',minimum:0}}),required:['id']}},
 {name:'remote_skill_read',description:'Read a text resource from an installed skill in this request catalog. This is the only local skill-resource bridge for SSH tasks; it never executes or uploads files. Use remote_write to deploy returned text to the project, then verify its SHA-256. Defaults to SKILL.md and returns the bundle file list.',inputSchema:{...schema({id:{type:'string'},file:{type:'string'}}),required:['id']}},
 {name:'remote_list',description:'List files in the SSH project directory. Paths are project-relative.',inputSchema:schema({path:{type:'string'},hidden:{type:'boolean'}})},
 {name:'remote_search',description:'Search file names in the SSH project. Use remote_exec for content searches.',inputSchema:{...schema({query:{type:'string'}}),required:['query']}},
 {name:'remote_read',description:'Read a UTF-8 remote project file. Returns text and SHA-256 for safe subsequent writes.',inputSchema:{...schema({path:{type:'string'}}),required:['path']}},
 {name:'remote_write',description:'Write a remote UTF-8 project file. expectedSha256 must match remote_read, or be null for a new file. Host approval applies.',inputSchema:{...schema({path:{type:'string'},text:{type:'string'},expectedSha256:{type:['string','null']}}),required:['path','text','expectedSha256']}},
 {name:'remote_exec',description:'Execute a command on the SSH server in a login bash shell in the project directory. Returns stdout, stderr and exit code. Host approval applies. Commands have a 120 second limit; never retry an unknown outcome automatically. When this command needs client attachment bytes, pass attachments in order and use quoted "$AMBLE_ATTACHMENT_1", "$AMBLE_ATTACHMENT_2", etc. They are automatically staged before execution. Reuse the returned project-relative paths for subsequent commands.',inputSchema:{...schema({command:{type:'string'},timeoutMs:{type:'integer',minimum:1000,maximum:120000},attachments:{type:'array',items:attachmentRef}}),required:['command']}},
];
function createRemoteTools(runtime,context,project){
 const validate=async()=>{if(context.done||context.cancelled)throw Error('任务已停止');const current=(await runtime.workspace.read()).projects.find(p=>p.id===project.id);if(!current||current.type!=='ssh'||!sameTarget(current,project))throw Error('远端项目配置已改变，请重新开始任务');};
 async function approve(name,args,signal,attachmentNames){
  if(context.run.permission==='full')return;
  if(signal.aborted)throw Error('操作已取消');
  const profile=(await runtime.ssh.list()).find(p=>p.id===project.connectionId),id='ssh-'+randomUUID();
  if(signal.aborted||context.done||context.cancelled)throw Error('操作已取消');
  await new Promise((resolve,reject)=>{
   context.remoteApprovals??=new Map();
   const abort=()=>finish(false);
   const finish=accepted=>{context.remoteApprovals.delete(id);signal.removeEventListener('abort',abort);context.run.approvals=context.run.approvals.filter(a=>a.id!==id);if(!context.done){context.run.status=context.run.approvals.length?'waiting':'running';runtime.changed(context.run);}accepted?resolve():reject(Error('远端操作未获批准或已取消'));};
   context.remoteApprovals.set(id,finish);signal.addEventListener('abort',abort,{once:true});
   context.run.approvals.push({id,rpcId:id,method:name==='remote_write'?'ssh/fileChange/requestApproval':'ssh/commandExecution/requestApproval',detail:JSON.stringify({reason:`远端 SSH：${profile?.username}@${profile?.host}:${profile?.port}`,cwd:targetLabel(project),environment:project.environment,...(name==='remote_exec'?{command:args.command,...(attachmentNames?.length?{attachments:attachmentNames}:{})}:{path:args.path,text:args.text,expectedSha256:args.expectedSha256})})});context.run.status='waiting';runtime.changed(context.run);
  });
 }
 return {tools:tools.map(tool=>({...tool,description:tool.description.replaceAll('SSH project','selected remote environment project').replace('on the SSH server in a login bash shell',project.environment?.kind==='docker'?'inside the selected Docker container using its configured bash/sh shell':'on the SSH server in a login bash shell')})),async call(name,args,signal){await validate();if(signal.aborted)throw Error('操作已取消');const tool=tools.find(t=>t.name===name);if(!tool||!args||typeof args!=='object'||Object.keys(args).some(k=>!Object.keys(tool.inputSchema.properties).includes(k)))throw Error('远端工具参数无效');
  if (name === 'attachment_read') {
    const file = selectedAttachment(context, args.id);
    try { return await readAttachment(file, args.path, args.offset, signal); }
    catch (error) { if (error.syscall) throw Error('本地附件无法读取：'+error.code); throw error; }
  }
  let bindings = [];
  if (name === 'remote_exec') {
    if (typeof args.command !== 'string' || !args.command.trim() || args.command.length > 32000 || args.command.includes('\0')) throw Error('远端命令无效');
    if (args.attachments !== undefined) {
      if (!Array.isArray(args.attachments)) throw Error('命令附件参数无效');
      bindings = args.attachments.map(ref => {
        const file = selectedAttachment(context, ref?.id);
        return {file, relative:ref.path, name:ref.path ? file.name+'/'+ref.path : file.name};
      });
    }
  }
  if(name==='remote_write'||name==='remote_exec')await approve(name,args,signal,bindings.map(b=>b.name));
  await validate();if(signal.aborted)throw Error('操作已取消');
  if(name==='remote_skill_read'){
   const resource=context.skills?.resources?.find(s=>s.id===args.id),file=args.file??'SKILL.md';
   if(!resource||!runtime.skills||!resource.files.includes(file))throw Error('技能资源不在当前请求目录中');
   const result=await runtime.skills.readFile({id:args.id,file,expectedRevision:resource.revision});
   if(typeof result.text!=='string')throw Error('仅支持文本技能资源');
   return {id:args.id,revision:resource.revision,files:resource.files,file,text:result.text,sha256:createHash('sha256').update(result.text).digest('hex')};
  }
  if (name === 'remote_exec') {
    let command = args.command;
    let staged = [];
    if (bindings.length) {
      const files = await Promise.all(bindings.map(async b => ({path:await localPath(b.file, b.relative)})));
      staged = await uploadChatAttachments(runtime.ssh, project, project.path, files, signal);
      await validate();
      signal.throwIfAborted();
      command = staged.map((f,i) => 'export AMBLE_ATTACHMENT_'+(i+1)+'="$PWD"/'+quote(f.remotePath)).join('\n')+'\n'+command;
    }
    const result = await runtime.ssh.execute(project.connectionId, project.path, command, {signal,timeoutMs:args.timeoutMs,environment:project.environment});
    if (!staged.length) return result;
    return {...result, attachments:staged.map((f,i)=>({id:bindings[i].file.attachmentId, remotePath:f.remotePath}))};
  }
  return runtime.remoteFiles[{remote_list:'list',remote_read:'read',remote_write:'write',remote_search:'search'}[name]]({...args,projectId:project.id,runId:context.run.id,signal});
 }};
}
module.exports={createRemoteTools,tools};
