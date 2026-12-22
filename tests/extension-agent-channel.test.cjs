const test=require('node:test'),assert=require('node:assert/strict');const {createAgentChannel}=require('../core/extensions/agent-channel.cjs');const {OperationRouter}=require('../core/extensions/operations.cjs');
test('authenticated MCP binds each project, routes writes through approval and expires on close',async()=>{let dispatched=0,approved=0;const item={id:'t.e',kind:'package',enabled:true,trusted:true,active:'v1',generation:1,manifest:{operations:[{id:'t.e.write',title:'Write',description:'Write',effect:'write',projectScoped:true,exposeTo:['agent'],requiredPermissions:[],inputSchema:{}}]}};const service={items:[item],localized:(_i,s)=>s,displayName:()=> 'Test',packages:{validateValue:async()=>true},hosts:{entries:new Map(),invoke:async(_i,_o,_v,o)=>{await o.guard();o.onDispatch();dispatched++;return {};}}};const router=new OperationRouter({service,workspace:{read:async()=>({projects:[{id:'p'},{id:'q'}]})},confirm:async()=>{approved++;return {cancel:true};}});
 const channels=[];try{for(const projectId of ['p','q'])channels.push(await createAgentChannel({list:s=>router.list({caller:'agent',projectId,signal:s}),invoke:(id,input,s)=>router.invoke(id,input,{caller:'agent',projectId,signal:s})}));
 const call=(channel,token,input)=>fetch(channel.config.url,{method:'POST',headers:{Authorization:token,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'extension_invoke_operation',arguments:{operationId:'t.e.write',input}}})});
 assert.equal((await call(channels[0],channels[1].config.http_headers.Authorization,{projectId:'p'})).status,403);
 let r=await (await call(channels[0],channels[0].config.http_headers.Authorization,{projectId:'q'})).json();assert.equal(JSON.parse(r.result.content[0].text).error.code,'FORBIDDEN');assert.equal(approved,0);
 r=await (await call(channels[0],channels[0].config.http_headers.Authorization,{projectId:'p'})).json();assert.equal(JSON.parse(r.result.content[0].text).error.code,'CANCELLED');assert.equal(approved,1);assert.equal(dispatched,0);
 channels[0].close();await assert.rejects(call(channels[0],channels[0].config.http_headers.Authorization,{projectId:'p'}));
 }finally{for(const c of channels)c.close();}});
test('closing an execution aborts pending MCP work and never replays it',async()=>{let calls=0,aborted=false,started;const ready=new Promise(r=>started=r);const channel=await createAgentChannel({list:async()=>[],invoke:async(_id,_input,signal)=>{calls++;started();await new Promise(resolve=>signal.addEventListener('abort',()=>{aborted=true;resolve();},{once:true}));return {ok:false,error:{code:'CANCELLED'}};}});const request=fetch(channel.config.url,{method:'POST',headers:{Authorization:channel.config.http_headers.Authorization},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'extension_invoke_operation',arguments:{operationId:'t.e.write',input:{}}}})});const rejected=assert.rejects(request);await ready;channel.close();await rejected;assert.equal(aborted,true);assert.equal(calls,1);});
test('engine MCP config contains no credential and applies only internal tool policy',()=>{const {configurationArgs}=require('../electron/codex-rpc.cjs');const args=configurationArgs({model:'fixture'},'/tmp/fixture',{url:'http://127.0.0.1:1/mcp',http_headers:{Authorization:'Bearer private-test-token'},tool_timeout_sec:270});assert.equal(JSON.stringify(args).includes('private-test-token'),false);assert.ok(args.includes('features.shell_snapshot=false'));assert.ok(args.includes('mcp_servers.amble_extensions.tools.extension_invoke_operation.approval_mode="approve"'));for(const tool of ['input_capabilities','input_list','input_request','input_read_answer','input_resolve_from_message','forms_list','forms_present','forms_capabilities','forms_read_submission','ui_capabilities','ui_list','ui_present','ui_update','ui_read_submission','skills_install'])assert.ok(args.includes('mcp_servers.amble_extensions.tools.'+tool+'.approval_mode="approve"'));assert.equal(args.some(a=>a.startsWith('mcp_servers.amble_extensions.approval_mode=')),false);assert.ok(args.includes('mcp_servers.amble_extensions.env_http_headers.Authorization="AMBLE_EXTENSION_AUTH"'));});
test('MCP Apps exposes standard resource metadata and structured results while keeping legacy tools',async()=>{
 const descriptor={name:'test.app.render',description:'Render',inputSchema:{type:'object'},_meta:{ui:{resourceUri:'ui://test.app/form',visibility:['model']}}};
 const channel=await createAgentChannel({list:async()=>[],tools:async()=>[descriptor],resource:async uri=>({contents:[{uri,mimeType:'text/html;profile=mcp-app',text:'<h1>Form</h1>'}]}),invoke:async()=>({ok:true,value:{amount:12}})});
 try{let id=0;const call=async(method,params={})=>(await (await fetch(channel.config.url,{method:'POST',headers:{...channel.config.http_headers,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:++id,method,params})})).json()).result;
  assert.ok((await call('initialize')).capabilities.resources);
  const list=await call('tools/list');assert.equal(list.tools.length,3);assert.deepEqual(list.tools[2],descriptor);
  assert.deepEqual((await call('tools/call',{name:descriptor.name,arguments:{}})).structuredContent,{amount:12});
  assert.equal((await call('resources/list')).resources[0].uri,descriptor._meta.ui.resourceUri);
  assert.equal((await call('resources/read',{uri:descriptor._meta.ui.resourceUri})).contents[0].mimeType,'text/html;profile=mcp-app');
 }finally{channel.close();}
});

test('tool failures remain MCP tool errors with actionable details rather than HTTP 400',async()=>{
 const channel=await createAgentChannel({list:async()=>[],ui:{present:async()=>{throw Object.assign(Error('请调用 ui_list 重新获取当前模板 key'),{code:'NOT_FOUND'});},update:async()=>{throw Object.assign(Error('数据校验失败'),{code:'INVALID_ARGUMENT',fields:{'rows.0.file':'路径无效'}});}}});
 try{for(const [name,args,code]of [['ui_present',{key:'removed-skill:review',data:{}},'NOT_FOUND'],['ui_update',{id:'ui',expectedRevision:0,data:{}},'INVALID_ARGUMENT']]){
  const response=await fetch(channel.config.url,{method:'POST',headers:{...channel.config.http_headers,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:7,method:'tools/call',params:{name,arguments:args}})});assert.equal(response.status,200);const body=await response.json();assert.equal(body.id,7);assert.equal(body.result.isError,true);const failure=JSON.parse(body.result.content[0].text);assert.equal(failure.code,code);if(code==='NOT_FOUND')assert.match(failure.message,/ui_list/);else assert.equal(failure.fields['rows.0.file'],'路径无效');
 }
 const invalid=await fetch(channel.config.url,{method:'POST',headers:channel.config.http_headers,body:'not-json'});assert.equal(invalid.status,400);
 }finally{channel.close();}
});

test('permission pause drains aborted host work, rejects new calls and resumes the same channel',async()=>{
 let started,release,aborted=false,calls=0;const ready=new Promise(r=>started=r),gate=new Promise(r=>release=r);
 const channel=await createAgentChannel({list:async()=>[],invoke:async(_id,_input,signal)=>{calls++;if(calls===1){signal.addEventListener('abort',()=>{aborted=true;},{once:true});started();await gate;}return {ok:true};}});
 const call=signal=>fetch(channel.config.url,{method:'POST',headers:channel.config.http_headers,signal,body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'extension_invoke_operation',arguments:{operationId:'test.op',input:{}}}})});
 const abort=new AbortController();const first=call(abort.signal);first.catch(()=>{});
 try{await ready;let drained=false;const pausing=channel.pause().then(()=>{drained=true;});await new Promise(r=>setTimeout(r,10));assert.equal(aborted,true);assert.equal(drained,false);
  const blocked=await (await call()).json();assert.equal(blocked.result.isError,true);assert.equal(calls,1);
  release();await pausing;abort.abort();await assert.rejects(first);channel.resume();assert.equal((await (await call()).json()).result.isError,false);assert.equal(calls,2);
 }finally{release();abort.abort();channel.close();}
});

test('ai-rule review card advertises result states and returns an actionable MCP error for completed',async t=>{
 const {validateData}=require('../core/ui/template.cjs');
 const template={fields:[],rows:{key:'issue-id',fields:[]},actions:[]};
 // Minimized from the five-finding ai-rule request. Keep finding severity separate from card state.
 const rows=['FATAL','FATAL','FATAL','WARN','WARN'].map((severity,i)=>({'issue-id':String(i+1),severity}));
 const channel=await createAgentChannel({ui:{present:({data})=>{
  assert.deepEqual(validateData(template,data),{});
  return {rows:data.rows};
 }}});
 t.after(()=>channel.close());
 async function request(method,params){
  const response=await fetch(channel.config.url,{method:'POST',headers:channel.config.http_headers,
   body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
  assert.equal(response.status,200);
  return (await response.json()).result;
 }
 const {tools}=await request('tools/list');
 const expected=require('../specs/extensions/contracts/ui.schema.json').$defs.data.properties.state.enum;
 for(const name of ['ui_present','ui_update']){
  const schema=tools.find(tool=>tool.name===name).inputSchema.properties.data;
  assert.deepEqual(schema.properties.state.enum,expected);
  assert.ok(!schema.required.includes('state'));
 }
 const present=data=>request('tools/call',{name:'ui_present',arguments:{key:'ai-rules-review',data}});
 const rejected=await present({state:'completed',rows});
 assert.equal(rejected.isError,true);
 const error=JSON.parse(rejected.content[0].text);
 assert.equal(error.code,'INVALID_ARGUMENT');
 assert.match(error.message,/data\.state.*"completed"/);
 assert.match(error.fields['data.state'],/请传 "ready" 或省略 data\.state/);
 for(const data of [...expected.map(state=>({rows,state})),{rows}]){
  const result=await present(data);
  assert.equal(result.isError,false);
  assert.deepEqual(JSON.parse(result.content[0].text).rows,rows);
 }
});

test('Worker discovers only its prepared skill catalog, including later pages and remote IDs',async t=>{
 const {skillCatalogResource}=require('../electron/skills.cjs');
 const catalog=Array.from({length:21},(_,i)=>({id:'s'+i,name:'Skill '+i,path:'/local/'+i,description:'Workflow '+i}));
 for(const remote of [false,true]){
  const channel=await createAgentChannel({skillCatalog:skillCatalogResource(catalog,remote)});
  t.after(()=>channel.close());
  const call=async(method,params)=>{const response=await fetch(channel.config.url,{method:'POST',headers:channel.config.http_headers,
   body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});return (await response.json()).result;};
  const {resources}=await call('resources/list',{});
  assert.equal(resources.length,1);
  const page=async uri=>JSON.parse((await call('resources/read',{uri})).contents[0].text);
  const first=await page(resources[0].uri),last=await page(first.next);
  assert.equal(first.entries.length,20);assert.equal(last.entries[0].id,'s20');assert.equal(last.next,undefined);
  assert.equal(first.entries[0].path,remote?undefined:'/local/0');
 }
});

test('the compact capability view keeps every authorized ID and effect while omitting input schemas',async t=>{
 const operations=['read','write'].map(effect=>({id:'test.'+effect,title:effect,effect,inputSchema:{type:'object'}}));
 const channel=await createAgentChannel({list:async()=>operations,invoke:()=>assert.fail('catalog lookup must not dispatch')});
 t.after(()=>channel.close());
 for(const args of [{view:'summary'},{view:'full'},{}]){
  const response=await fetch(channel.config.url,{method:'POST',headers:channel.config.http_headers,body:JSON.stringify({
   jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'extension_list_operations',arguments:args}
  })});
  const {result}=await response.json();
  assert.deepEqual(JSON.parse(result.content[0].text),args.view==='summary'?operations.map(({id,title,effect})=>({id,title,effect})):operations);
 }
});

test('operation lookup refreshes authorization and returns only the requested schema',async t=>{
 let visible=true;
 const op={id:'test.read',inputSchema:{type:'object',properties:{level:{type:'number'}}}};
 const channel=await createAgentChannel({list:async()=>visible?[{id:'other'},op]:[],invoke:()=>assert.fail('no dispatch')});
 t.after(()=>channel.close());
 async function query(args){
  const r=await fetch(channel.config.url,{method:'POST',headers:channel.config.http_headers,body:JSON.stringify({
   jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'extension_list_operations',arguments:args}
  })});
  return JSON.parse((await r.json()).result.content[0].text);
 }
 assert.deepEqual(await query({operationId:op.id}),[op]);
 assert.deepEqual(await query({operationId:'test.*'}),[]);
 visible=false;
 assert.deepEqual(await query({view:'full',operationId:op.id}),[]);
});

test('desktop candidate crops are MCP images alongside their scoped reference metadata',async t=>{
 const image={type:'image',mimeType:'image/png',data:'Y3JvcA=='};
 const observation={items:[{ref:'2.1',imageIndex:0}],candidateImages:[image]};
 const channel=await createAgentChannel({desktopTask:{tools:[{name:'computer_use_open_app'}],dispose(){},call:async()=>({observation})}});
 t.after(()=>channel.close());
 const response=await fetch(channel.config.url,{method:'POST',headers:channel.config.http_headers,
   body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'computer_use_open_app',arguments:{}}})});
 const {result}=await response.json();
 assert.deepEqual(result.content,[{type:'text',text:JSON.stringify({observation:{items:observation.items}})},image]);
});
