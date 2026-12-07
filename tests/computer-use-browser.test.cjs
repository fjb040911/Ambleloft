const test=require('node:test');
const assert=require('node:assert/strict');
const {mkdtempSync,rmSync}=require('node:fs');
const path=require('node:path'),os=require('node:os');
const {targetURL,bounded}=require('../core/computer-use/browser-driver.cjs');
const {OfficeSessions}=require('../core/computer-use/office-session.cjs');
const {createAgentChannel}=require('../core/extensions/agent-channel.cjs');

function fixture(t){
  const directory=mkdtempSync(path.join(os.tmpdir(),'amble-cu-test-'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const service=new OfficeSessions(directory);
  const driver={allowed:()=>true,observe:async()=>({elements:[{id:'1',action:'fill',label:'摘要'}]}),apply:async()=>true,
    capture:()=>{throw Error('不支持视觉的模型不应截图');}};
  const s={driver,browser:true,run:'task',owner:1,project:'project',id:'session',state:'ready',events:[],undo:[],images:true,win:{focus(){},destroy(){}}};
  service.sessions.set(s.run,s);
  const binding=service.bind(s.run,1,()=>({baseUrl:'http://fixture',model:'m',modelImageInputs:{m:'unsupported'}}),'project');
  const act=(action,arg)=>service.action(s.run,1,s.id,action,action==='allowRead'?(arg||{baseUrl:'http://fixture',model:'m'}):arg);
  const observe=()=>binding.call('computer_use_observe',{});
  async function propose(){
    await act('allowRead');const result=await observe();
    assert.equal(result.content.length,1);const {observationId,mode}=JSON.parse(result.content[0].text);
    assert.equal(mode,'semantic');
    await binding.call('computer_use_preview_draft',{observationId,action:'fill',elementId:'1',value:'synthetic-secret'});
    return s.pending.id;
  }
  return {s,service,directory,binding,act,observe,propose};
}
test('scope accepts HTTPS and loopback HTTP only',()=>{
  for(const target of ['http://127.0.0.1:1234','http://[::1]/','https://office.invalid'])assert.ok(targetURL(target));
  for(const target of ['https://one:two@office.invalid','http://office.invalid','file:///','data:text/plain,x','httpsx://foo','http://127.0.0.1.attacker.invalid'])assert.throws(()=>targetURL(target));
});
test('single-use consent, stale previews, project boundaries and restart',async t=>{
  const {s,service,directory,act,observe,propose}=fixture(t);
  await assert.rejects(observe(),/读取一次/);
  const first=await propose();await act('pause');await act('resume');await assert.rejects(act('apply',first));
  const second=await propose();await act('reject',second);await assert.rejects(act('apply',second));
  const last=await propose();let applied=0;s.driver.apply=async()=>{applied++;throw Error('unexpected page close');};
  await assert.rejects(act('apply',last),/结果未知/);await assert.rejects(act('apply',last));assert.equal(applied,1);
  const restarted=new OfficeSessions(directory);const snapshot=restarted.snapshot(s.run,1,'project');
  assert.equal(snapshot.records.at(-1).kind,'结果未知');assert.equal(snapshot.session,null);assert.doesNotMatch(JSON.stringify(snapshot),/synthetic-secret|摘要/);
  assert.deepEqual(restarted.snapshot(s.run,1,'other-project').records,[]);
  assert.throws(()=>service.bind(s.run,1,()=>({}),'other-project'));assert.equal(service.bind(s.run,2,()=>({}),'project'),undefined);
});
test('interrupted write-ahead record survives without a replay token',async t=>{
  const {s,service,directory,propose,act}=fixture(t);
  const id=await propose();let finish;s.driver.apply=()=>new Promise(r=>{finish=r;});
  const writing=act('apply',id);const rest=new OfficeSessions(directory);
  assert.equal(rest.snapshot(s.run,1,s.project).records.at(-1).kind,'开始执行');
  await assert.rejects(rest.action(s.run,1,s.id,'apply',id));
  await service.closeRun(s.run);finish(true);await assert.rejects(writing);
});
test('MCP tool returns scoped errors and stops an in-flight observation',async t=>{
  const {s,binding,act}=fixture(t);
  const channel=await createAgentChannel({computerUse:binding});t.after(()=>channel.close());
  const call=()=>fetch(channel.config.url,{method:'POST',headers:channel.config.http_headers,body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'computer_use_observe',arguments:{}}})});
  assert.equal((await (await call()).json()).result.isError,true);
  await act('allowRead');let entered,finish;const started=new Promise(r=>{entered=r;});
  s.driver.observe=()=>{entered();return new Promise(r=>{finish=r;});};
  const result=call().catch(()=>null);await started;await channel.pause();finish({elements:[]});channel.close();await result;assert.equal(s.observation,null);
});
test('driver read deadline and cancellation bound stalled calls',async()=>{
  const pending=new Promise(()=>{});await assert.rejects(bounded(pending,null,5),/超时/);
  const ctrl=new AbortController();const read=bounded(pending,ctrl.signal);ctrl.abort();await assert.rejects(read,/取消/);
});
test('explicit model tool limits fail before MCP binding',t=>{
  const {service,s}=fixture(t);
  assert.throws(()=>service.bind(s.run,1,()=>({model:'plain',modelToolCalls:{plain:'unsupported'}}),s.project),/不支持工具调用/);
});
test('a paused or cancelled observation cannot publish a screenshot',async t=>{
  const {s,service,act}=fixture(t);
  const binding=service.bind(s.run,1,()=>({baseUrl:'http://fixture',model:'vision',modelImageInputs:{vision:'supported'}}),s.project);
  let started,finish;const capturing=new Promise(r=>{started=r;});
  s.driver.capture=()=>{started();return new Promise(r=>{finish=r;});};
  await act('allowRead',{baseUrl:'http://fixture',model:'vision'});const read=binding.call('computer_use_observe',{});await capturing;await act('pause');
  finish({resize:()=>({toPNG:()=>Buffer.from('pixels')})});await assert.rejects(read);assert.equal(s.observation,null);
});
test('changing the recipient consumes the read grant before observing',async t=>{
  const {s,binding,act}=fixture(t);let reads=0;s.driver.observe=async()=>{reads++;};
  await act('allowRead',{baseUrl:'https://other.invalid',model:'m'});
  await assert.rejects(binding.call('computer_use_observe',{}),/服务已改变/);
  assert.equal(reads,0);assert.equal(s.readAllowed,null);
});
test('origin proxy denies unauthenticated access and cross-origin HTTP and CONNECT',async t=>{
  const http=require('node:http'),{originProxy}=require('../core/computer-use/origin-proxy.cjs');
  const proxy=await originProxy(targetURL('https://office.invalid'));t.after(()=>proxy.close());
  const auth='Basic '+Buffer.from(proxy.config.username+':'+proxy.config.password).toString('base64');
  const send=(method,path,authenticated)=>new Promise((resolve,reject)=>{
    const req=http.request(proxy.config.server,{method,path,headers:authenticated?{'Proxy-Authorization':auth}:{}},res=>{res.resume();resolve(res.statusCode);});
    req.on('connect',(res,socket)=>{socket.destroy();resolve(res.statusCode);});req.on('error',reject);req.end();
  });
  assert.equal(await send('CONNECT','office.invalid:443',false),407);
  assert.equal(await send('CONNECT','other.invalid:443',true),403);
  assert.equal(await send('GET','http://other.invalid/',true),403);
});
test('macOS permission denial is reported before enumerating any window',async()=>{
  const {listWindows}=require('../core/computer-use/native-driver.cjs');
  let enumerated=false;
  for(const [ax,screen] of [[false,'granted'],[true,'denied']]){
    await assert.rejects(listWindows({desktopCapturer:{getSources(){enumerated=true;}},systemPreferences:{
      isTrustedAccessibilityClient(prompt){assert.equal(prompt,false);return ax;},getMediaAccessStatus(){return screen;}
    }},'darwin'),/授权辅助功能及屏幕录制/);
  }
  assert.equal(enumerated,false);
});
test('native capture requires explicit one-shot authorization for a supported driver and recipient',async t=>{
  const {s,service,act}=fixture(t);
  s.native=true;
  const config={baseUrl:'http://fixture',model:'m',modelImageInputs:{m:'supported'}};
  const binding=service.bind(s.run,1,()=>config,s.project);
  const observe=()=>binding.call('computer_use_observe',{});
  const actions=()=>binding.tools()[1].inputSchema.properties.action.enum;
  assert.deepEqual(actions(),['click']);
  await assert.rejects(act('allowReadImage',config),/不支持/);
  s.driver.canFill=s.driver.canCapture=true;
  assert.deepEqual(actions(),['click','fill']);
  let captures=0;
  s.driver.capture=async token=>{assert.equal(token,s.observation.token);captures++;return {toPNG:()=>Buffer.from('png')};};
  await act('allowRead',config);
  assert.equal((await observe()).content.length,1);
  await act('allowReadImage',config);
  assert.equal((await observe()).content[1].type,'image');
  await assert.rejects(observe(),/读取一次/);
  await act('allowReadImage',config);
  config.modelImageInputs.m='unsupported';
  assert.equal((await observe()).content.length,1);
  assert.equal(captures,1);
});
test('changing the recipient during native capture discards the result',async t=>{
  const {s,service,act}=fixture(t);s.native=true;s.driver.canCapture=true;
  let config={baseUrl:'http://fixture',model:'m',modelImageInputs:{m:'supported'}};
  const binding=service.bind(s.run,1,()=>config,s.project);
  s.driver.capture=async()=>{config={...config,baseUrl:'http://other'};return {toPNG:()=>Buffer.from('png')};};
  await act('allowReadImage',config);
  await assert.rejects(binding.call('computer_use_observe',{}));
  assert.equal(s.observation,null);
  assert.equal(s.readAllowed,null);
});
test('local visual input requires a fresh frame and a separate decision for each action',async t=>{
  const {s,act,binding}=fixture(t);
  s.native=true;s.driver.canCapture=true;
  s.driver.capture=async()=>({getSize:()=>({width:200,height:100}),toDataURL:()=>'data:image/png;base64,AA=='});
  const calls=[];s.driver.apply=async op=>{calls.push(op);return op.action==='typeText'?'verified':true;};
  const frame=async()=>(await act('localCapture')).frame.id;
  let observationId=await frame();
  await assert.rejects(binding.call('computer_use_preview_window_input',{action:'enter',observationId}));
  await assert.rejects(act('localPreview',{action:'point',x:200,y:0,observationId}));
  await assert.rejects(act('localPreview',{action:'typeText',value:'df -h\n',observationId}));
  await act('localPreview',{action:'doublePoint',x:20,y:50,observationId});const rejected=s.pending.id;
  await act('reject',rejected);await assert.rejects(act('apply',rejected));assert.equal(calls.length,0);
  observationId=await frame();
  await assert.rejects(act('localPreview',{action:'enter',observationId}));
  await act('localPreview',{action:'typeText',value:'df -h',observationId});
  const typing=s.pending.id;await act('apply',typing);
  assert.match(s.pending.status,/确认回车/);assert.notEqual(s.pending.id,typing);
  await assert.rejects(act('apply',typing));
  const submit=s.pending.id;await act('apply',submit);await assert.rejects(act('apply',submit));
  assert.deepEqual(calls.map(c=>c.action),['typeText','enter']);
});

test('partial readback never offers Return and cannot replay typing',async t=>{
  const {s,act}=fixture(t);s.native=true;s.driver.canCapture=true;
  s.driver.capture=async()=>({getSize:()=>({width:20,height:10}),toDataURL:()=>''});
  let writes=0;s.driver.apply=async()=>{writes++;return 'unverified';};
  const {frame}=await act('localCapture');
  await act('localPreview',{action:'typeText',value:'df -h',observationId:frame.id});
  const id=s.pending.id;await act('apply',id);
  assert.equal(s.pending,null);assert.match(s.status,/回车已禁用/);
  await assert.rejects(act('apply',id));assert.equal(writes,1);
});

test('verify existing text consumes a local frame and creates only a separate Return decision',async t=>{
  const {s,act}=fixture(t);s.native=true;s.driver.canCapture=true;
  s.driver.capture=async()=>({getSize:()=>({width:200,height:100}),toDataURL:()=>''});
  const calls=[];
  s.driver.apply=async op=>{
    calls.push(op.action);
    if(op.action==='verifyExisting')return op.value==='echo ok]'?'verified':'unverified';
    return op.action==='enter';
  };
  async function verify(value){
    const {frame}=await act('localCapture');
    await act('verifyExisting',{observationId:frame.id,value});
    await assert.rejects(act('verifyExisting',{observationId:frame.id,value}));
  }
  await verify('echo ok');assert.equal(s.pending,null);
  await verify('echo ok]');assert.equal(s.pending.value,'echo ok]');
  const id=s.pending.id;await act('apply',id);await assert.rejects(act('apply',id));
  assert.deepEqual(calls,['verifyExisting','verifyExisting','enter']);
});

test('taking over after approval cancels the queued native action even after resuming',async t=>{
  const {s,act,propose}=fixture(t);
  let attempts=0;
  s.driver.guardedDispatch=true;
  s.driver.apply=async()=>{attempts++;return true;};
  const id=await propose();
  const result=act('apply',id);
  assert.equal(s.state,'checking');
  await act('pause');
  await act('resume');
  await result;
  assert.equal(attempts,0);
  assert.equal(s.state,'ready');
  await assert.rejects(act('apply',id));
});

test('takeover while the driver is checking identity blocks final dispatch', async t=>{
  const {s,act,propose}=fixture(t);
  s.driver.guardedDispatch=true;
  let entered,release,deliveries=0;
  const checking=new Promise(resolve=>{entered=resolve;});
  const wait=new Promise(resolve=>{release=resolve;});
  s.driver.apply=async(_operation,dispatch)=>{
    entered();
    await wait;
    if (!dispatch()) return false;
    deliveries++;
    return true;
  };
  const id=await propose();
  const result=act('apply',id);
  await checking;
  await act('pause');
  await act('resume');
  release();
  await result;
  assert.equal(s.state,'ready');
  assert.equal(deliveries,0);
  await assert.rejects(act('apply',id));
});

test('agent-desktop foreground double-click needs its own matching approval',async t=>{
  const {s,binding,act,observe}=fixture(t);
  s.native=true;
  s.driver.canDoubleClick=true;
  const ref='@s0123:e23';
  const {controls}=require('../core/computer-use/agent-desktop-driver.cjs');
  const elements=controls({role:'button',name:'test-host',ref_id:ref,available_actions:['Click']},'s0123');
  assert.deepEqual(elements.map(e=>e.action),['click','doubleClick']);
  s.driver.observe=async()=>({elements});
  const executed=[];
  s.driver.apply=async op=>{executed.push(op);return true;};
  async function preview(){
    await act('allowRead');
    const {observationId}=JSON.parse((await observe()).content[0].text);
    await binding.call('computer_use_preview_draft',{observationId,elementId:ref,action:'doubleClick'});
    assert.match(s.pending.status,/前台双击「test-host」/);
    return s.pending.id;
  }
  const stale=await preview();
  await act('reject',stale);
  await assert.rejects(act('apply',stale));
  assert.deepEqual(executed,[]);
  const approved=await preview();
  await act('apply',approved);
  assert.deepEqual(executed.map(o=>[o.action,o.id]),[['doubleClick',ref]]);
  await assert.rejects(act('apply',approved));
});

test('agent-desktop terminal input needs the focused Termius field and single-line approval',()=>{
  const {controls,splitPrompt,validTerminalText}=require('../core/computer-use/agent-desktop-driver.cjs');
  const field={role:'textfield',name:'Terminal input',ref_id:'@s1:e1',states:['focused'],available_actions:['TypeText']};
  assert.equal(controls(field,'s1',true)[0].action,'typeText');
  assert.deepEqual(controls(field,'s1',false),[]);
  assert.deepEqual(controls({...field,states:[]},'s1',true),[]);
  assert.deepEqual(controls({...field,states:['focused','protected']},'s1',true),[]);
  for(const text of ['df -h\n','df -h\r','df -h\u2028',' df -h',''])assert.equal(validTerminalText(text),false);
  assert.ok(validTerminalText('df -h'));
  for(const cmd of ['df -h','df -','df -h]','df -h|'])
    assert.equal(splitPrompt({line:'user@host:~# '+cmd,y:0.1,caret:42}).command,cmd);
  assert.equal(splitPrompt({line:'df -h'}),null);
});
