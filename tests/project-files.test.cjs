const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {createProjectFiles,TEXT_LIMIT}=require('../electron/project-files.cjs');
async function fixture(t){
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'atelier-files-'));t.after(()=>fs.rm(temp,{recursive:true,force:true}));
 const root=path.join(temp,'project');await fs.mkdir(root);await fs.mkdir(path.join(root,'docs'));await fs.writeFile(path.join(root,'docs','readme.md'),'# Hello');await fs.writeFile(path.join(temp,'secret.txt'),'outside');
 const state={projects:[{id:'p',path:root}]},runs=[{id:'r',projectId:'p',cwd:root}];
 return {root,temp,state,runs,api:createProjectFiles({getWorkspace:async()=>state,getRuns:()=>runs}),input:{projectId:'p',runId:'r'}};
}
test('file access is scoped to project and session; traversal and escaping symlinks are rejected',async t=>{
 const {api,input,root}=await fixture(t);
 assert.equal((await api.read({...input,path:'docs/readme.md'})).text,'# Hello');
 for(const file of ['../secret.txt','docs/../../secret.txt','/etc/passwd'])await assert.rejects(api.read({...input,path:file}));
 await fs.symlink('../secret.txt',path.join(root,'outside.txt'));
 await assert.rejects(api.read({...input,path:'outside.txt'}));
 await assert.rejects(api.read({...input,runId:'wrong',path:'docs/readme.md'}));
 await assert.rejects(api.read({...input,projectId:'wrong',path:'docs/readme.md'}));
 await assert.rejects(api.read({...input,path:'docs'}));
});
test('reads are bounded, change-aware, and handle binary/non-UTF-8 files',async t=>{
 const {api,input,root}=await fixture(t);
 const first=await api.read({...input,path:'docs/readme.md'});
 assert.equal((await api.read({...input,path:'docs/readme.md',version:first.version})).unchanged,true);
 await fs.writeFile(path.join(root,'docs/readme.md'),'# Updated');
 assert.equal((await api.read({...input,path:'docs/readme.md',version:first.version})).text,'# Updated');
 await fs.writeFile(path.join(root,'large.txt'),'a'.repeat(TEXT_LIMIT+10));
 const large=await api.read({...input,path:'large.txt'});assert.equal(large.text.length,TEXT_LIMIT);assert.equal(large.truncated,true);
 await fs.writeFile(path.join(root,'binary.bin'),Buffer.from([0,1,2]));assert.equal((await api.read({...input,path:'binary.bin'})).kind,'unsupported');
 await fs.writeFile(path.join(root,'legacy.txt'),Buffer.from([255,254,123]));assert.equal((await api.read({...input,path:'legacy.txt'})).kind,'unsupported');
});
test('directory search filters generated files and resource URLs keep the same boundary',async t=>{
 const {api,input,root,state}=await fixture(t);
 await fs.mkdir(path.join(root,'node_modules'));await fs.writeFile(path.join(root,'node_modules','hidden.md'),'hidden');
 assert.equal((await api.search({...input,query:'.md'})).entries.length,1);
 assert.equal((await api.search({...input,query:'.md',hidden:true})).entries.length,2);
 const context=await api.context(input);
 await fs.writeFile(path.join(root,'index.html'),'<h1>Preview</h1>');
 const resource=await api.resource({url:context.baseUrl+'index.html'});
 assert.equal(resource.status,200);assert.match(resource.headers.get('Content-Security-Policy'),/connect-src 'none'/);
 assert.match(await resource.text(),/^<h1>Preview<\/h1>/);
 await fs.symlink('../secret.txt',path.join(root,'outside.html'));
 assert.equal((await api.resource({url:context.baseUrl+'outside.html'})).status,404);
 assert.equal((await api.resource({url:context.baseUrl+'..%2Fsecret.txt'})).status,404);
 state.projects=[];assert.equal((await api.resource({url:context.baseUrl+'index.html'})).status,404);
});
test('default open and reveal use resolved files; arbitrary application requests are rejected',async t=>{
 const {api,input,root}=await fixture(t);const calls=[];
 const shell={openPath:async file=>{calls.push(['open',file]);return '';},showItemInFolder:file=>calls.push(['reveal',file])};
 await api.open({...input,path:'docs/readme.md'},{shell});await api.open({...input,path:'docs/readme.md',action:'reveal'},{shell});
 assert.deepEqual(calls,[['open',await fs.realpath(path.join(root,'docs/readme.md'))],['reveal',await fs.realpath(path.join(root,'docs/readme.md'))]]);
 await assert.rejects(api.open({...input,path:'docs/readme.md',application:'/tmp/arbitrary.app'},{shell}));
});

test('file browser requires a project even for a valid standalone conversation',async t=>{
 const f=await fixture(t);
 try {
  f.runs.push({id:'standalone',projectId:null,cwd:f.root});
  const input={runId:'standalone'};
  await assert.rejects(f.api.context(input),/请选择项目/);
  await assert.rejects(f.api.read({...input,path:'../outside.txt'}));
  await assert.rejects(f.api.context({runId:'missing'}));
  await assert.rejects(f.api.context({runId:'r'}));
  await assert.rejects(f.api.context({...input,projectId:'p'}));
 } finally {await fs.rm(f.temp,{recursive:true,force:true});}
});

test('platform adapter opens opaque native IDs and custom choices are listed only for their file type',async t=>{
 const {root,state,runs,input}=await fixture(t);await fs.writeFile(path.join(root,'image.png'),'image');
 let approved=[],chosen=null;const launches=[];
 const api=createProjectFiles({getWorkspace:async()=>state,getRuns:()=>runs,getApprovedApps:async()=>approved,setApprovedApps:async value=>{approved=value;},applications:{
  list:async()=>[{id:'default',applicationId:'windows:Browser',name:'Browser'},{id:'windows:Editor',name:'Editor'}],
  validApplication:async id=>id==='C:\\Editor.exe',describe:async id=>({id,name:'Custom editor'}),choose:async()=>chosen,
  open:async(file,id)=>{launches.push({file,id});return {id,name:'Editor'};}
 }});
 await api.open({...input,path:'docs/readme.md',application:'windows:Editor'},{});assert.equal(launches[0].id,'windows:Editor');
 await api.open({...input,path:'docs/readme.md',application:'windows:Browser'},{});assert.equal(launches[1].id,'windows:Browser');
 await assert.rejects(api.open({...input,path:'docs/readme.md',application:'windows:Unregistered'},{}),/应用已不可用/);
 assert.equal(await api.open({...input,path:'docs/readme.md',application:'choose'},{}),null);assert.equal(approved.length,0);
 chosen='C:\\Editor.exe';await api.open({...input,path:'docs/readme.md',application:'choose'},{});
 assert.deepEqual(approved,[{id:chosen,extensions:['md']}]);assert.ok((await api.apps({...input,path:'docs/readme.md'})).some(a=>a.id===chosen));assert.ok(!(await api.apps({...input,path:'image.png'})).some(a=>a.id===chosen));
});

test('registered deliverables resolve to the same relative path through either workspace alias',async t=>{
 const {root,temp,runs,api}=await fixture(t);
 const alias=path.join(temp,'alias');await fs.symlink(root,alias,process.platform==='win32'?'junction':'dir');
 await fs.writeFile(path.join(root,'report.xlsx'),'workbook');
 for(const [cwd,recorded] of [[alias,root],[root,alias]]){
  runs[0].cwd=cwd;runs[0].artifacts=[{id:'book',path:path.join(recorded,'report.xlsx')}];
  const input={runId:runs[0].id,artifactId:'book'};
  for(const scope of [input,{...input,projectId:'p'}]){
   const context=await api.context(scope);
   assert.equal(context.artifactPath,'report.xlsx');
   assert.equal((await api.read({...scope,path:context.artifactPath})).name,'report.xlsx');
  }
  await assert.rejects(api.read({...input,path:'docs/readme.md'}),/所选交付文件/);
 }
});

test('chat file actions share project and registered-delivery boundaries and save the entire file',async t=>{
 const {api,input,runs,root,temp}=await fixture(t);
 const name='docs/readme.md',destination=path.join(temp,'copy.md');
 const host={dialog:{showSaveDialog:async()=>({filePath:destination})}};
 await api.open({...input,path:name,action:'saveAs'},host);
 assert.equal(await fs.readFile(destination,'utf8'),'# Hello');
 runs.push({id:'chat',cwd:root,tools:[{type:'deliverable',status:'completed',detail:JSON.stringify({path:name,title:'Readme'})}]});
 const target={runId:'chat',deliveryReference:true,path:name};
 assert.equal((await api.read(target)).text,'# Hello');
 let revealed;
 await api.open({...target,action:'reveal'},{shell:{showItemInFolder:p=>revealed=p}});
 assert.equal(revealed,await fs.realpath(path.join(root,name)));
 await api.open({...target,action:'saveAs'},{dialog:{showSaveDialog:async()=>({canceled:true})}});
 for(const file of ['other.md','../secret.txt'])await assert.rejects(api.open({...target,path:file,action:'saveAs'},host),/当前任务/);
 await fs.unlink(path.join(root,name));await fs.symlink(path.join(temp,'secret.txt'),path.join(root,name));
 await assert.rejects(api.read(target),/工作目录/);
});
