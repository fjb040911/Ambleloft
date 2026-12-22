// Register the checkout as an ordinary project so files, terminals, discussion
// experts and subsequent turns all resolve the same persistent working tree.
const {execFile}=require('node:child_process');
const execute=require('node:util').promisify(execFile);
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {quote}=require('../core/ssh/service.cjs');

async function createProjectWorktree(runtime,projectId) {
  const state=await runtime.workspace.read();
  const source=state.projects.find(p=>p.id===projectId);
  if(!source)throw Error('项目不存在');
  if(source.type==='extension')throw Error('扩展项目不支持工作树');
  const remote=source.type==='ssh', paths=remote?path.posix:path;
  async function git(...args){
    if(remote){
      const command=['git',...args].map(quote).join(' ');
      const result=await runtime.ssh.execute(source.connectionId,source.path,command,{environment:source.environment});
      if(result.exitCode!==0)throw Error(result.stderr?.trim()||'Git 工作树创建失败');
      return result.stdout.trimEnd();
    }
    const result=await execute('git',args,{cwd:source.path,windowsHide:true,maxBuffer:1024*1024});
    return result.stdout.trimEnd();
  }
  const root=await git('rev-parse','--show-toplevel');
  if(!paths.isAbsolute(root))throw Error('请选择 Git 工作区');
  const prefix=await git('rev-parse','--show-prefix');
  const id=randomUUID(),short=id.slice(0,8);
  const checkout=paths.join(paths.dirname(root),paths.basename(root)+'-worktree-'+short);
  const project={...source,id,name:source.name.slice(0,95)+' · '+short,path:paths.join(checkout,prefix),createdAt:new Date().toISOString()};
  delete project.revision;
  await git('worktree','add','-b','amble/'+short,'--',checkout,'HEAD');
  try{
    const workspace=await runtime.patchWorkspace({changes:[{kind:'project',action:'put',id,expectedRevision:null,value:project}]});
    return {id,workspace};
  }catch(error){
    // The checkout can already contain user work. Surface its path for recovery.
    throw Error('工作树已创建，项目登记失败。可用现有目录添加项目：'+project.path,{cause:error});
  }
}
module.exports={createProjectWorktree};
