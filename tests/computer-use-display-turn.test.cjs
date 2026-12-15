'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {displayRequest,displayTurn}=require('../core/computer-use/display-turn.cjs');
const {startChatBridge,readSSE}=require('../electron/chat-bridge.cjs');
const {AgentRuntime}=require('../electron/agent-runtime.cjs');
const {diagnosticReport}=require('../electron/run-diagnostics.cjs');

const prompt='打开 Example 查看器，给我看历史页面。';
const intent={revision:'r1',key:'k',alias:'Example 查看器'};
const namespace='mcp__amble_extensions',name='computer_use_open_app';
const diagnostic={threadId:'root'};
const tools=[{type:'namespace',name:namespace,tools:[name,'computer_use_app_window','extension_list_operations'].map(name=>({name,type:'function',parameters:{type:'object',properties:{app:{type:'string'},targetName:{type:'string'}}}}))}];
const first={stream:true,tool_choice:'auto',tools,input:[{role:'user',content:prompt}]};
const evidence={window:{id:7},displayedDestination:'历史',progress:{displaySatisfied:true},
  currentDispatch:'notDispatched',evidence:{id:'unique-receipt',targetRef:'bound-window',stage:'destinationObserved'}};
const result={...first,input:[...first.input,{type:'function_call',namespace,name,call_id:'id',arguments:'{}'},
  {type:'function_call_output',call_id:'id',output:JSON.stringify({desktop:evidence})}]};

function fixture(){
  const context={turnKey:'turn',config:{},desktopIntent:intent,run:{threadId:'root'}};
  const grants={read:()=>({revision:'r1'})};
  const task=displayTurn(context,prompt,grants);
  return {task,context,grants,route:(data=first,meta=diagnostic)=>task.route(data,meta)};
}
test('only unambiguous display requests opt in, not connector queries, edits, or questions',()=>{
  assert.equal(displayRequest(prompt,intent).target,'历史页面');
  assert.equal(displayRequest('Open Viewer, show me the Blue list.',{...intent,alias:'Viewer'}).target,'Blue list');
  for(const text of ['打开 Example 查看器，统计当前工程的元件数量，再打开工程设置给我看',
    '打开 Example 查看器，给我看历史页面并删除记录','打开 Example 查看器，给我看历史页面？',
    '用 Example 查看器查找书名','打开 Example 查看器，给我看历史页面，然后阅读正文',
    '打开 Example 查看器 Plus，给我看历史页面','打开 Example 查看器，给我看历史页面。再打开设置',
    'Open Viewer, show the list and edit settings','不要'+prompt])
    assert.equal(displayRequest(text,intent),undefined);
  assert.equal(displayRequest(prompt,{alias:intent.alias}),undefined);
  for(const block of [{attachments:['file']},{discussionUpdate:{}},{skills:{explicit:'task'}},{creationActive:true}])
    assert.equal(displayTurn({desktopIntent:intent,...block},prompt,{}),undefined);
});

test('require the advertised authorized entry once and keep the original catalog intact',()=>{
  const {route,task}=fixture();
  assert.equal(route(first,{threadId:'other'}),undefined);
  assert.equal(route(first,{...diagnostic,parentThreadId:'parent'}),undefined);
  const {data}=route();
  assert.equal(data.tool_choice,'required');
  assert.equal(data.parallel_tool_calls,false);
  assert.deepEqual(data.tools[0].tools.map(t=>t.name),[name]);
  const entry=data.tools[0].tools[0];
  assert.deepEqual(Object.keys(entry.parameters.properties),['app']);
  assert.deepEqual(entry.parameters.required,['app']);
  assert.equal(entry.parameters.additionalProperties,false);
  assert.ok(tools[0].tools[0].parameters.properties.targetName);
  assert.equal(tools[0].tools.length,3);
  assert.equal(route(),undefined);
  assert.equal(task.missingCall(),true);
  task.begin();
  assert.equal(task.missingCall(),false);
  for(const patch of [{tools:[]},{tools:[...tools,...tools]},{tool_choice:'none'},
     {tools:[{...tools[0],name:'other'}]},{stream:false},{input:result.input}])
    assert.equal(fixture().route({...first,...patch}),undefined);
});

test('only a fresh host observation echoed by its own tool can close the turn',()=>{
  const {route,task}=fixture();
  route();task.begin();
  assert.equal(route(result),undefined);
  for(const invalid of [{failure:{}},{window:null},{currentDispatch:'unknown'},{progress:{}},
    {lastAction:{status:'unknown'}},{displayedDestination:'其他'},{evidence:{stage:'observed'}}]){
    task.record(name,{...evidence,...invalid});
    assert.equal(route(result),undefined);
  }
  task.record(name,evidence);
  const [user,call,out]=result.input;
  for(const input of [[user,call,{...out,output:'old'}],[user,{...call,namespace:'other'},out],
    [user,call,{...out,call_id:'other'}],[user,call,out,user]])
    assert.equal(route({...result,input}),undefined);
  assert.match(route(result).confirmation,/电脑操控.*历史页面/);
  assert.equal(route(result),undefined);
});

test('new input, lost permission, pause, changed task and a superseding action invalidate confirmation',()=>{
  for(const change of [f=>f.task.disable(),f=>f.task.begin(),f=>f.grants.read=()=>null,
    f=>f.grants.read=()=>({revision:'other'}),f=>f.context.turnKey='other',f=>f.context.config={},
    f=>f.context.cancelled=true,f=>f.context.run.approvals=[{}],f=>f.context.run.desktopActivity={phase:'paused'},
    f=>f.context.formInputs=new Map([['x',{}]])]){
    const f=fixture();f.route();f.task.begin();f.task.record(name,evidence);change(f);
    assert.equal(f.route(result),undefined);
  }
});

test('a completed model reply without a required desktop call is not a verified success',async()=>{
  const f=fixture();f.route();
  const runtime=new AgentRuntime({directory:'/unused',publish(){}});
  runtime.persist=async()=>{};runtime.changed=()=>{};
  const run={id:'test',threadId:'root',turnId:'t',messages:[],tools:[],approvals:[]};
  const context={...f.context,displayTurn:f.task,run,key:'test'};
  runtime.contexts.set(context.key,context);
  await runtime.finish(context,'completed');
  assert.equal(run.status,'failed');
  assert.match(run.error,/未调用桌面工具/);
});

for(const protocol of ['responses','chat'])test(protocol+' streams a labelled local receipt without another inference',async t=>{
  const f=fixture(),logs=[],requests=[],usage=[];
  const original=global.fetch;
  global.fetch=async(_,options)=>{
    requests.push(JSON.parse(options.body));
    const frame=protocol==='responses'?{type:'response.completed',response:{status:'completed',output:[]}}:
      {choices:[{delta:{content:'test'},finish_reason:'stop'}]};
    return new Response('data: '+JSON.stringify(frame)+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
  };
  const bridge=await startChatBridge({baseUrl:'https://fixture.invalid/v1',model:'fixture'},'sample',protocol==='responses',
    d=>logs.push(d),u=>usage.push(u),{displayRoute:f.task.route});
  t.after(()=>{bridge.close();global.fetch=original;});
  const send=data=>original(bridge.config.baseUrl+'/responses',{method:'POST',headers:{
    Authorization:'Bearer '+bridge.config.apiKey,'thread-id':'root'},body:JSON.stringify(data)});
  await (await send(first)).text();
  assert.equal(requests[0].tool_choice,'required');
  const used=usage.length;
  f.task.begin();f.task.record(name,evidence);
  const events=[];
  for await(const data of readSSE((await send(result)).body))events.push(JSON.parse(data));
  assert.equal(requests.length,1);
  assert.equal(usage.length,used);
  assert.equal(logs.at(-1).stage,'desktop_receipt');
  assert.equal(events.at(-1).type,'response.completed');
  assert.match(events.at(-1).response.output[0].content[0].text,/电脑操控已核对/);
  assert.ok(!JSON.stringify(events).includes('unique-receipt'));
  const rt=new AgentRuntime({directory:'/unused',publish(){}});
  const ctx={timing:{},run:{modelRequests:[]}};
  rt.modelDiagnostic(ctx,logs.at(-1));
  assert.equal(ctx.run.modelRequests.length,0);
  const report=diagnosticReport({messages:[{id:'u',role:'user',timing:ctx.timing}]},'test');
  assert.equal(report.turnTimings[0].desktopConfirmation,'host');
});

test('only explicit tool choice rejection retries once, without widening the catalog',async t=>{
  const original=global.fetch;
  t.after(()=>{global.fetch=original;});
  for(const [status,message,retry] of [[400,'unsupported tool_choice',true],[422,'invalid tool choice',true],
    [400,'invalid image',false],[401,'invalid tool_choice',false],[429,'tool_choice limited',false]]){
    const f=fixture(),logs=[],requests=[];
    global.fetch=async(_,options)=>{
      requests.push(JSON.parse(options.body));
      if(requests.length===1)return new Response(JSON.stringify({error:{message}}),{status});
      return new Response('data: {"type":"response.completed","response":{"status":"completed","output":[]}}\n\n',
        {headers:{'content-type':'text/event-stream'}});
    };
    const bridge=await startChatBridge({baseUrl:'https://fixture.invalid/v1',model:'fixture'},'sample',true,
      d=>logs.push(d),()=>{},{displayRoute:f.task.route});
    try{
      const response=await original(bridge.config.baseUrl+'/responses',{method:'POST',headers:{
        Authorization:'Bearer '+bridge.config.apiKey,'thread-id':'root'},body:JSON.stringify(first)});
      await response.text();
      assert.equal(requests.length,retry?2:1,message);
      assert.equal(requests[0].tool_choice,'required');
      assert.equal(!!logs.at(-1).toolChoiceFallback,retry);
      if(retry){
        assert.equal(requests[1].tool_choice,undefined);
        assert.deepEqual(requests[1].tools,requests[0].tools);
        assert.equal(requests[1].parallel_tool_calls,false);
        assert.equal(f.task.missingCall(),true);
      }
    }finally{bridge.close();}
  }
});

test('flattened entry retains the original app schema and cannot drop another required field',()=>{
  const tool={...tools[0].tools[0],name:namespace+'__'+name};
  const {data}=fixture().route({...first,tools:[tool]});
  assert.deepEqual(data.tools[0].parameters.properties,{app:{type:'string'}});
  assert.equal(data.tools[0].name,tool.name);
  for(const parameters of [{},{...tool.parameters,required:['targetName']}]){
    assert.equal(fixture().route({...first,tools:[{...tool,parameters}]}),undefined);
  }
});

test('an old receipt or a closed owner cannot short-circuit a provider request',t=>{
  let now=1;
  t.mock.method(performance,'now',()=>now);
  const f=fixture();
  f.route();f.task.begin();f.task.record(name,evidence);
  now+=5001;
  assert.equal(f.route(result),undefined);
  f.task.record(name,evidence);
  f.context.owner={window:{isDestroyed:()=>true}};
  assert.equal(f.route(result),undefined);
});
