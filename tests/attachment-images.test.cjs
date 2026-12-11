const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {readAttachmentImage,MAX_IMAGE_BYTES}=require('../electron/attachment-images.cjs');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jA4kAAAAASUVORK5CYII=','base64');
test('image previews return raster data and thumbnails instead of file URLs',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'image-preview-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const file=path.join(root,'截图.png');await fs.writeFile(file,png);
 assert.deepEqual(await readAttachmentImage({path:file}),{dataUrl:'data:image/png;base64,'+png.toString('base64')});
 const image={isEmpty:()=>false,getSize:()=>({width:1000,height:500}),resize(options){assert.equal(options.width,192);return {toDataURL:()=> 'data:image/png;base64,thumbnail'};}};
 assert.deepEqual(await readAttachmentImage({path:file,thumbnail:true},{createThumbnailFromPath:async()=>image,createFromBuffer:()=>image}),{dataUrl:'data:image/png;base64,thumbnail'});
});
test('missing, oversized and non-image files fail without exposing their contents',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'image-preview-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const fake=path.join(root,'fake.png');await fs.writeFile(fake,'<svg onload="alert(1)">private content</svg>');
 await assert.rejects(readAttachmentImage({path:fake}),/无法预览/);
 await assert.rejects(readAttachmentImage({path:root}),/无法预览/);
 await assert.rejects(readAttachmentImage({path:'relative.png'}),/路径无效/);
 await assert.rejects(readAttachmentImage({path:path.join(root,'missing.png')}),/不可访问/);
 await fs.truncate(fake,MAX_IMAGE_BYTES+1);await assert.rejects(readAttachmentImage({path:fake}),/25 MB/);
});
test('sent attachment metadata survives runtime restart and history pagination',async t=>{
 const {AgentRuntime}=require('../electron/agent-runtime.cjs'),{createProviderStore}=require('../electron/provider.cjs'),{pageRun}=require('../electron/history-pages.cjs');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'image-history-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const file=path.join(root,'截图.png');await fs.writeFile(file,png);
 const provider=createProviderStore(root,{});await provider.save({create:true,name:'Fixture',baseUrl:'https://fixture.example/v1',model:'fixture',executable:process.execPath});
 const runtime=new AgentRuntime({directory:root,provider,workspace:{read:async()=>({projects:[]})},publish(){},rpcFactory:()=>({close(){}})});await runtime.init();runtime.execute=async()=>{};
 try{const run=await runtime.start({prompt:'看一下图片',attachments:[{name:'截图.png',path:file}]});await runtime.finish(runtime.active,'completed');assert.deepEqual(run.messages[0].attachments,[{name:'截图.png',path:file}]);}finally{await runtime.shutdown();}
 const restored=new AgentRuntime({directory:root,publish(){}});await restored.init();
 try{const message=pageRun(restored.runs[0]).messages[0];assert.deepEqual(message.attachments,[{name:'截图.png',path:file}]);assert.ok(!JSON.stringify(message).includes('data:image'));}finally{await restored.shutdown();}
});

test('SSH turns send selected client images as image inputs and keep host paths out of the prompt',async t=>{
 const {AgentRuntime}=require('../electron/agent-runtime.cjs');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'ssh-image-turn-'));
 const file=path.join(root,'image.png');
 await fs.writeFile(file,png);
 const project={id:'remote',type:'ssh',connectionId:'host',path:'/work/project'};
 const config={id:'fixture',model:'vision',baseUrl:'http://127.0.0.1:1/v1',protocol:'chat',executable:process.execPath,modelImageInputs:{}};
 const inputs=[];
 const runtime=new AgentRuntime({directory:root,provider:{secret:async()=>({...config})},workspace:{read:async()=>({projects:[project],tasks:[]})},publish(){},
  rpcFactory:()=>({send(){},close(){},async call(method,params){
   if(method==='thread/start'||method==='thread/resume')return {thread:{id:'thread'}};
   if(method==='turn/start'){inputs.push(params.input);return {turn:{id:'turn-'+inputs.length}};}
  }})});
 runtime.ssh={async connect(){},async connected(){},async directory(){return project.path;}};
 t.after(async()=>{await runtime.shutdown();await fs.rm(root,{recursive:true,force:true});});
 await runtime.init();
 const request={projectId:project.id,prompt:'What is in the screenshot?',attachments:[{path:file}]};
 // The service has never declared image support.
 const run=await runtime.start(request);
 await waitForTurn(1);
 assert.equal(inputs[0][0].type,'text');
 assert.ok(inputs[0][0].text.includes(request.prompt));assert.ok(!inputs[0][0].text.includes(root));
 assert.deepEqual(inputs[0].slice(1),[{type:'localImage',path:file}]);
 assert.equal(run.messages[0].attachments[0].path,file);assert.ok(inputs[0][0].text.includes(run.messages[0].attachments[0].attachmentId));
 await runtime.finish(runtime.active,'completed');
 await runtime.start({runId:run.id,prompt:'Continue.'});
 await waitForTurn(2);
 assert.equal(inputs[1].length,1);
 await runtime.finish(runtime.active,'completed');
 async function waitForTurn(count){
  for(let i=0;i<200&&!runtime.active?.run.turnId;i++)await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(inputs.length,count,runtime.runs[0]?.error);
 }
});

async function sshWorkerFixture(t, vision = false) {
 const {Client,Server}=require('ssh2');
 const {spawn}=require('node:child_process');
 const {generateKeyPairSync,randomBytes}=require('node:crypto');
 const {AgentRuntime}=require('../electron/agent-runtime.cjs');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'ssh-chat-'));
 const remote=path.join(root,"remote ' project");
 await fs.mkdir(remote);
 const client=new Client();
 const password=randomBytes(32).toString('hex');
 const server=new Server({hostKeys:[generateKeyPairSync('rsa',{modulusLength:2048}).privateKey.export({format:'pem',type:'pkcs1'})]},conn=>{
  conn.on('authentication',ctx=>ctx.method==='password'&&ctx.password===password?ctx.accept():ctx.reject(['password'])).on('ready',()=>conn.on('session',accept=>accept().on('exec',(accept,_reject,info)=>{
   const channel=accept(), child=spawn('/bin/sh',['-c',info.command]);
   channel.pipe(child.stdin);child.stdin.on('error',()=>{});
   child.stdout.pipe(channel,{end:false});child.stderr.pipe(channel.stderr,{end:false});
   child.on('close',code=>{channel.exit(code);channel.end();});
  })));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{client.end();await new Promise(resolve=>server.close(resolve));await fs.rm(root,{recursive:true,force:true});});
 await new Promise((resolve,reject)=>client.once('ready',resolve).once('error',reject).connect({host:'127.0.0.1',port:server.address().port,username:'test',password}));
 const ssh={connected:async()=>client,connect:async()=>client,directory:async()=>remote};
 const project={id:'remote',type:'ssh',connectionId:'test',path:remote};
 const inputs=[],steers=[],config={id:'fixture',model:'test',baseUrl:'http://127.0.0.1:1/v1',protocol:'chat',executable:process.execPath};
 if (!vision) config.modelImageInputs={test:'unsupported'};
 const runtime=new AgentRuntime({directory:root,provider:{secret:async()=>({...config})},workspace:{read:async()=>({projects:[project],tasks:[]})},publish(){},
  rpcFactory:()=>({send(){},close(){},async call(method,params){
   if(method==='thread/start'||method==='thread/resume')return {thread:{id:'thread'}};
   if(method==='turn/steer'){steers.push(params);return {};}
   if(method==='turn/start'){inputs.push(params.input);return {turn:{id:'turn-'+inputs.length}};}
  }})});
 runtime.ssh=ssh;await runtime.init();t.after(()=>runtime.shutdown());
 return {runtime,root,remote,project,client,ssh,inputs,steers};
}

test('SSH stages only explicitly bound inputs after approval, including images on text-only models', {skip: process.platform==='win32'}, async t=>{
 const {randomBytes}=require('node:crypto');
 const {runtime,root,remote,project,client,ssh,inputs}=await sshWorkerFixture(t);
 const folder=path.join(root,"资料 ' $(false)"),image=path.join(root,'image.png');
 await fs.mkdir(path.join(folder,'empty'),{recursive:true});
 const binary=randomBytes(2*1024*1024+3);
 await fs.writeFile(path.join(folder,'raw.bin'),binary);await fs.writeFile(image,png);
 const link=path.join(folder,'external');await fs.symlink(root,link);
 await runtime.start({projectId:project.id,prompt:'Inspect attachments',attachments:[{path:image},{path:folder}]});
 for(let i=0;i<200&&!runtime.active?.run.turnId;i++)await new Promise(resolve=>setTimeout(resolve,10));
 const context=runtime.active,run=context.run;
 const [picture,directory]=run.messages[0].attachments;
 assert.equal(inputs[0].length,1,'Text-only model must not receive a vision input');
 assert.ok(!inputs[0][0].text.includes(root));
 assert.deepEqual(await fs.readdir(remote),[]);
 const tools=require('../core/ssh/agent-tools.cjs').createRemoteTools(runtime,context,project);
 const signal=new AbortController().signal;
 const call=(name,args)=>tools.call(name,args,signal);
 const read=(id,p)=>call('attachment_read',{id,path:p});
 assert.equal((await read(picture.attachmentId)).base64,png.toString('base64'));
 assert.equal((await read(directory.attachmentId,'raw.bin')).nextOffset,16384);
 assert.ok((await read(directory.attachmentId)).entries.some(e=>e.name==='empty'));
 await assert.rejects(read(directory.attachmentId,'external/image.png'),/符号链接/);
 await assert.rejects(read(directory.attachmentId,'../image.png'),/相对路径/);
 await assert.rejects(read('not-in-this-run'),/没有这个附件/);
 assert.deepEqual(await fs.readdir(remote),[]);

 const execArgs={command:'cat "$AMBLE_ATTACHMENT_1" | wc -c',attachments:[{id:directory.attachmentId,path:'raw.bin'}]};
 ssh.list=async()=>[];
 const denied=call('remote_exec',execArgs);
 while(!context.remoteApprovals?.size)await new Promise(resolve=>setImmediate(resolve));
 assert.ok(run.approvals[0].detail.includes('raw.bin'));
 context.remoteApprovals.values().next().value(false);
 await assert.rejects(denied,/批准/);
 assert.deepEqual(await fs.readdir(remote),[]);
 run.permission='full';
 const {runChannel}=require('../core/ssh/channel.cjs');
 const {quote}=require('../core/ssh/service.cjs');
 ssh.execute=async(id,cwd,cmd,opts)=>{
  const result=await runChannel(client,'cd '+quote(cwd)+' && '+cmd,opts);
  return {stdout:result.stdout.toString(),exitCode:result.exitCode};
 };
 await assert.rejects(call('remote_exec',{command:'false',attachments:[{id:directory.attachmentId}]}),/符号链接/);
 assert.deepEqual(await fs.readdir(remote),[]);
 const executed=await call('remote_exec',execArgs);
 assert.equal(executed.exitCode,0);
 assert.equal(Number(executed.stdout),binary.length);
 assert.deepEqual(await fs.readFile(path.join(remote,executed.attachments[0].remotePath)),binary);
 await fs.unlink(link);
 await runtime.finish(context,'completed');
 // Exercise the same byte stream with Docker exec routing, without a daemon.
 const {DockerService}=require('../core/ssh/docker.cjs');
 const environment={kind:'docker',endpoint:'unix:///var/run/docker.sock',containerId:'a'.repeat(64),user:'1001'};
 const docker=new DockerService(ssh);
 docker.inspect=async(id,target)=>{assert.equal(id,'test');assert.deepEqual(target,environment);};
 docker.run=async(id,endpoint,args,options)=>{
  assert.equal(id,'test');assert.equal(endpoint,environment.endpoint);
  assert.deepEqual(args.slice(0,-1),['exec','-i','--user','1001','--workdir',remote,environment.containerId,'sh','-c']);
  return runChannel(client,'cd '+quote(remote)+' && '+args.at(-1),options);
 };
 const {uploadChatAttachments}=require('../core/ssh/chat-attachments.cjs');
 const [copy]=await uploadChatAttachments({...ssh,docker},{...project,environment},remote,[{path:folder}]);
 assert.deepEqual(await fs.readFile(path.join(remote,copy.remotePath,'raw.bin')),binary);
 const published=await fs.readdir(remote);
 const cancel=new AbortController();
 const dockerRun=docker.run;
 docker.run=(id,endpoint,args,options)=>{
  if(options.input)cancel.abort();
  return dockerRun(id,endpoint,args,options);
 };
 await assert.rejects(uploadChatAttachments({...ssh,docker},{...project,environment},remote,[{path:folder}],cancel.signal));
 assert.deepEqual(await fs.readdir(remote),published,'Cancelled copy must clean up staging');


});


test('three SSH supplements deliver readable contents to the original Worker turn', {skip: process.platform==='win32'}, async t=>{
 const {root,remote,runtime,project,inputs,steers}=await sshWorkerFixture(t,true);
 await runtime.start({projectId:project.id,prompt:'Continue the original operation'});
 for(let i=0;i<200&&!runtime.active?.run.turnId;i++)await new Promise(resolve=>setTimeout(resolve,10));
 const run=runtime.active.run;
 assert.equal(run.status,'running');
 const {turnId,threadId}=run;
 assert.ok(turnId&&threadId);
 const screenshot=path.join(root,'image.png'),file=path.join(root,'report.txt'),folder=path.join(root,'bundle');
 await fs.mkdir(path.join(folder,'子目录'),{recursive:true});
 await fs.writeFile(screenshot,png);
 await fs.writeFile(file,'ordinary file contents');
 await fs.writeFile(path.join(folder,'root.txt'),'top level contents');
 await fs.writeFile(path.join(folder,'子目录','detail.txt'),'nested contents');
 for(const attachment of [screenshot,file,folder]){
  const name=path.basename(attachment);
  await runtime.deliverFormInput({id:name,source:'user',runId:run.id,text:'Inspect '+name,attachments:[{path:attachment,name}]},{
   saveUploads:async()=>{},
   onDispatch:async target=>assert.deepEqual([target.mode,target.turnId,target.threadId],['steer',turnId,threadId]),
  });
  const bubble=run.messages.find(m=>m.userInputId===name);
  assert.equal(bubble?.inputDeliveryState,'delivered');
  const rpc=steers.at(-1);
  assert.deepEqual([rpc.clientUserMessageId,rpc.expectedTurnId,rpc.threadId],[name,turnId,threadId]);
  if(attachment===screenshot){
   const image=rpc.input.find(part=>part.type==='localImage');
   assert.deepEqual(await fs.readFile(image.path),png);
  }else{
   const {attachmentId:id}=bubble.attachments[0];
   assert.ok(id&&rpc.input[0].text.includes(id));
   const tools=require('../core/ssh/agent-tools.cjs').createRemoteTools(runtime,runtime.active,project);
   const read=relative=>tools.call('attachment_read',{id,path:relative},new AbortController().signal);
   if(attachment===file)assert.equal((await read()).text,'ordinary file contents');
   else{
    assert.equal((await read('root.txt')).text,'top level contents');
    assert.equal((await read('子目录/detail.txt')).text,'nested contents');
   }
   assert.deepEqual(await fs.readdir(remote),[]);
  }
 }
 assert.equal(steers.length,3);
 assert.equal(inputs.length,1,'Supplement replayed the original turn/start');
 await runtime.finish(runtime.active,'completed');
});

test('local attachment pages preserve UTF-8 boundaries and cannot expand a selected file into a directory', async t=>{
 const {prepareAttachments}=require('../electron/chat-attachments.cjs');
 const {readAttachment}=require('../core/ssh/local-attachments.cjs');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'local-attachment-pages-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const file=path.join(root,'report.txt'),text='a'.repeat(16383)+'截屏';
 await fs.writeFile(file,text);
 const {records:[attachment]}=await prepareAttachments([{path:file}],{project:{type:'ssh'},config:{}});
 const signal=new AbortController().signal;
 const first=await readAttachment(attachment,'',0,signal);
 const second=await readAttachment(attachment,'',first.nextOffset,signal);
 assert.equal(first.text+second.text,text);
 assert.equal(second.nextOffset,undefined);
 await fs.unlink(file);
 await fs.mkdir(file);
 await assert.rejects(readAttachment(attachment,'',0,signal),/类型已变更/);
});
