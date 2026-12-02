const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const exec=require('node:util').promisify(require('node:child_process').execFile);
const {createProjectWorktree}=require('../electron/project-worktree.cjs');
for(const remote of [false,true])test('isolated Git checkout preserves source changes and project subdirectory '+(remote?'via SSH adapter':'locally'),{skip:remote&&process.platform==='win32'},async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'amble-worktree-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const repo=path.join(root,"source's repo"),cwd=path.join(repo,'nested');
  await fs.mkdir(cwd,{recursive:true});
  const git=(...args)=>exec('git',args,{cwd:repo});
  await git('init','-q');await fs.writeFile(path.join(cwd,'note'),'base');
  await git('add','.');await git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','initial');
  await fs.writeFile(path.join(cwd,'note'),'source edits');
  let registered;
  const source={id:'source',name:'Source',path:cwd,...(remote?{type:'ssh',connectionId:'server'}:{})};
  const runtime={workspace:{read:async()=>({projects:[source]})},patchWorkspace:async({changes})=>{
    registered=changes[0].value;return {projects:[source,registered]};
  },ssh:{execute:async(id,working,command)=>{
    assert.equal(id,'server');const r=await exec('/bin/sh',['-c',command],{cwd:working});return {...r,exitCode:0};
  }}};
  const result=await createProjectWorktree(runtime,'source');
  assert.equal(result.id,registered.id);assert.equal(path.basename(registered.path),'nested');
  assert.equal(await fs.readFile(path.join(registered.path,'note'),'utf8'),'base');
  assert.equal(await fs.readFile(path.join(cwd,'note'),'utf8'),'source edits');
  assert.match((await exec('git',['branch','--show-current'],{cwd:registered.path})).stdout,/^amble\//);
});
