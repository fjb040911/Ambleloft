const assert=require('node:assert/strict');
const http=require('node:http');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {AgentRuntime}=require('../electron/agent-runtime.cjs');
const {CodexRPC}=require('../electron/codex-rpc.cjs');
(async()=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'atelier-bridge-test-'));let mode='tool';let requests=[];const events=[];
 const imagePath=path.join(directory,'fixture.png');
 await fs.writeFile(imagePath,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAF0lEQVR4nGP4z8BAEiJN9aiGUQ1DSgMAkPn/Afnh+ngAAAAASUVORK5CYII=','base64'));
 const server=http.createServer(async(req,res)=>{
  let raw='';for await(const chunk of req)raw+=chunk;const data=JSON.parse(raw);requests.push(data);
  if(mode==='no-vision'){
   res.writeHead(400,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{message:'This model does not support image inputs.'}}));return;
  }
  if(mode==='image-error'){
   res.writeHead(400,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{code:'invalid_request_error',message:'Fixture rejection after image tool result'}}));return;
  }
  res.writeHead(200,{'Content-Type':'text/event-stream'});
  if(mode==='hang'){res.write(': waiting\n\n');return;}
  const send=(delta,finish_reason=null)=>res.write('data: '+JSON.stringify({choices:[{index:0,delta,finish_reason}]})+'\n\n');
  send({reasoning_content:'Check environment.',reasoning:'Check environment.'});
  await new Promise(r=>setTimeout(r,40));
  if(mode==='error'){res.end();return;}
  if(mode==='loop'){
   assert.ok(data.tools.some(t=>t.function.name==='write_stdin'),'engine advertises polling tool');
   send({tool_calls:[{index:0,id:'call_loop_'+requests.length,type:'function',function:{name:'exec_command',arguments:JSON.stringify({cmd:'echo loop-probe-'+requests.length})}}]},'tool_calls');
  }else if(mode==='tool'&&!data.messages.some(m=>m.role==='tool')){
   const tool=data.tools.find(t=>(t.function.name==='exec_command'||t.function.name.startsWith('exec_command_')));assert.ok(tool);
   send({content:'I will check the working directory.'});
   send({tool_calls:[{index:0,id:'call_fixture',type:'function',function:{name:tool.function.name,arguments:'{"cmd":"pwd",'}}]});
   send({tool_calls:[{index:0,function:{arguments:'"max_output_tokens":100}'}}]},'tool_calls');
  }else if(mode==='image'){
   const tool=data.tools.find(t=>t.function.name==='view_image');assert.ok(tool);
   mode='image-error';send({tool_calls:[{index:0,id:'call_image',type:'function',function:{name:tool.function.name,arguments:JSON.stringify({path:imagePath})}}]},'tool_calls');
  }else if(mode==='question'){
   const tool=data.tools.find(t=>(t.function.name==='request_user_input'||t.function.name.startsWith('request_user_input_')));assert.ok(tool);
   mode='text';send({tool_calls:[{index:0,id:'call_question',type:'function',function:{name:tool.function.name,arguments:JSON.stringify({questions:[{id:'audience',header:'Audience',question:'Who is this for?',options:[{label:'Designer',description:'Design work'},{label:'Developer',description:'Engineering'}]}]})}}]},'tool_calls');
  }else if(mode==='plan'){
   const tool=data.tools.find(t=>(t.function.name==='update_plan'||t.function.name.startsWith('update_plan_')||t.function.name.endsWith('__update_plan')));assert.ok(tool);
   mode='text';send({tool_calls:[{index:0,id:'call_plan',type:'function',function:{name:tool.function.name,arguments:JSON.stringify({plan:[{step:'Verify',status:'completed'}]})}}]},'tool_calls');
  }else {send({content:'Done.'},'stop');}
  res.end('data: [DONE]\n\n');
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const config={baseUrl:`http://127.0.0.1:${server.address().port}/v1`,model:'fixture',protocol:'chat',modelImageInputs:{fixture:'supported'},apiKey:'',effectiveLimits:{contextWindow:100000,autoCompactTokenLimit:80000}};const updates=[];
 const runtime=new AgentRuntime({directory,provider:{secret:async()=>config},workspace:{read:async()=>({projects:[]})},publish:r=>updates.push(r),rpcFactory:options=>new CodexRPC({...options,notification:message=>{events.push(message);options.notification(message);}})});
 async function finished(id){const until=Date.now()+40000;while(runtime.active&&Date.now()<until)await new Promise(r=>setTimeout(r,50));const r=runtime.list().find(r=>r.id===id);assert.ok(!runtime.active,'timeout');return r;}
 try{
  await runtime.init();
  mode='text';delete config.modelImageInputs.fixture;
  const upload=await runtime.start({prompt:'Inspect my attached screenshot.',attachments:[{name:'fixture.png',path:imagePath}]});
  assert.equal((await finished(upload.id)).status,'completed');
  const hasPixels=()=>requests.at(-1).messages.some(m=>m.role==='user'&&Array.isArray(m.content)&&m.content.some(c=>c.type==='image_url'));
  assert.ok(hasPixels(),'auto model receives user-selected pixels');
  await runtime.start({runId:upload.id,prompt:'Continue in text.'});
  assert.equal((await finished(upload.id)).status,'completed');
  assert.ok(!hasPixels(),'auto model does not replay historic pixels');
  mode='no-vision';
  const rejected=await runtime.start({prompt:'Read this image',attachments:[{name:'fixture.png',path:imagePath}]});
  const failed=await finished(rejected.id);
  assert.equal(failed.status,'failed');
  assert.deepEqual(failed.imageInputFailure?.attachments,[{name:'fixture.png',path:imagePath}]);
  assert.equal(failed.imageInputFailure.text,'Read this image');
  config.modelImageInputs.fixture='supported';mode='tool';
  const first=await runtime.start({permission:'full',prompt:'Check the current directory.'});let result=await finished(first.id);assert.equal(result.status,'completed',result.error);
  assert.ok(result.tools.some(t=>t.type==='commandExecution'&&t.status==='completed'));
  assert.ok(result.messages.some(m=>m.phase==='commentary'));
  assert.equal(result.messages.filter(m=>m.kind==='reasoning')[0].text,'Check environment.');
  assert.ok(updates.some(r=>r.messages.some(m=>m.kind==='reasoning'&&m.text&&m.status==='running')));
  const history=requests.at(-1).messages;assert.ok(history.some(m=>m.role==='tool'));assert.equal(history.find(m=>m.tool_calls)?.reasoning_content,'Check environment.');
  mode='text';await runtime.start({runId:first.id,prompt:'Continue.'});result=await finished(first.id);assert.equal(result.status,'completed',result.error);assert.ok(JSON.stringify(requests.at(-1).messages).includes('Check the current directory.'));
  mode='plan';const plan=await runtime.start({permission:'full',prompt:'Plan the work.'});result=await finished(plan.id);assert.equal(result.status,'completed',result.error);assert.equal(result.plans[0].steps[0].step,'Verify');
  mode='question';const questionRun=await runtime.start({permission:'full',prompt:'Ask who this is for.'});
  const untilQuestion=Date.now()+10000;while(runtime.active&&!runtime.list().find(r=>r.id===questionRun.id).questions?.length&&Date.now()<untilQuestion)await new Promise(r=>setTimeout(r,50));
  const question=runtime.list().find(r=>r.id===questionRun.id).questions?.[0];assert.ok(question,'native question event received');
  runtime.answer({runId:questionRun.id,requestId:question.id,answers:{audience:'Designer'}});
  assert.equal((await finished(questionRun.id)).status,'completed');
  assert.ok(JSON.stringify(requests.at(-1).messages).includes('Designer'));
  mode='image';const imageRun=await runtime.start({permission:'full',prompt:'Inspect the fixture image.'});result=await finished(imageRun.id);
  assert.equal(result.status,'failed');assert.match(result.error,/HTTP 400/);assert.match(result.error,/Fixture rejection/);
  const imageHistory=requests.at(-1).messages;
  assert.ok(imageHistory.some(m=>Array.isArray(m.content)&&m.content.some(c=>c.type==='image_url')),'image is forwarded as multimodal content: '+JSON.stringify(imageHistory.filter(m=>m.role==='tool')));
  assert.ok(imageHistory.filter(m=>m.role==='tool').every(m=>!m.content.includes('base64,')));
  mode='text';await runtime.start({runId:imageRun.id,prompt:'Continue after the failure.'});result=await finished(imageRun.id);
  assert.equal(result.status,'completed',result.error);
  assert.ok(requests.at(-1).messages.some(m=>Array.isArray(m.content)&&m.content.some(c=>c.type==='image_url')),'resumed thread retains image history');
  config.modelImageInputs.fixture='unsupported';
  await runtime.start({runId:imageRun.id,prompt:'Continue with text-only checks.'});result=await finished(imageRun.id);
  assert.equal(result.status,'completed',result.error);
  const textOnlyRequest=requests.at(-1);
  assert.ok(!JSON.stringify(textOnlyRequest).includes('data:image/png;base64,'));
  assert.ok(!textOnlyRequest.tools.some(t=>t.function.name==='view_image'));
  assert.match(JSON.stringify(textOnlyRequest.messages),/当前模型不支持图片/);
  const usage=events.filter(e=>e.method==='thread/tokenUsage/updated').at(-1);
  assert.ok(usage,'engine reports token usage');
  assert.equal(usage.params.tokenUsage.modelContextWindow,95000,'configured context window reaches the real engine (95% usable)');
  mode='error';const error=await runtime.start({permission:'full',prompt:'Broken stream.'});assert.equal((await finished(error.id)).status,'failed');
  mode='loop';const loopRun=await runtime.start({permission:'full',prompt:'Synthetic no-progress loop test.'});result=await finished(loopRun.id);
  assert.equal(result.status,'interrupted',result.error);assert.match(result.error,/重复调用/);
  assert.equal(result.tools.filter(t=>t.type==='commandExecution').length,12,'pause after twelve no-op commands');
  assert.ok(result.modelRequests.some(d=>d.loopGuard?.action==='warn'));
  assert.equal(result.modelRequests.at(-1).loopGuard.action,'pause');
  assert.ok(result.modelRequests.some(d=>d.tools?.some(t=>t.name==='write_stdin')));
  mode='text';await runtime.start({runId:loopRun.id,prompt:'Continue with a different strategy.'});result=await finished(loopRun.id);
  assert.equal(result.status,'completed',result.error);
  mode='hang';const count=requests.length;const pending=await runtime.start({permission:'full',prompt:'Wait.'});const until=Date.now()+10000;while(requests.length===count&&Date.now()<until)await new Promise(r=>setTimeout(r,50));assert.ok(requests.length>count);await runtime.stop(pending.id);assert.equal((await finished(pending.id)).status,'interrupted');
  console.log('PASS real Codex bridge: reasoning stream, deduplication, commentary, command execution, reasoning replay, resume, MCP plan, native user question and answer, image tool result and failure recovery, configured context window, broken stream, loop pause/resume and cancellation');
 }finally{await runtime.shutdown();server.closeAllConnections();server.close();await fs.rm(directory,{recursive:true,force:true,maxRetries:20,retryDelay:250}).catch(error=>{if(error.code!=='EBUSY'&&error.code!=='EPERM')throw error;console.warn('Temporary test profile remains locked:',directory);});}
})().catch(e=>{console.error(e);process.exitCode=1;});
