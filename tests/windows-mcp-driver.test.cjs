'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createWindowsMcpDriver}=require('../core/computer-use/windows-mcp-driver.cjs');

function fixture(ocr){
  const signal=new AbortController().signal;
  const frame={keyboard:[42,80,10],identity:[42,80,10,10,'Editor',[-100,0,600,500]],
    nodes:[['按钮','新建',10,40],['按钮','删除',100,30],['编辑','private',300,120]],
    png:Buffer.from('test').toString('base64')};
  const state={frame,signal,sent:0,reads:0};
  const transport={stop(){},async request(msg,signal,commit){
    if(msg.op==='observe'){state.reads++;return frame;}
    assert.deepEqual(msg.point,[10,40]);
    commit();state.sent++;
    if(state.unknown)throw Error('bad transport');
    return {sent:true};
  }};
  const image={getSize:()=>({width:700,height:500}),crop:()=>({toPNG:()=>Buffer.from(state.changed?'different':'crop')})};
  state.driver=createWindowsMcpDriver({id:'window:42:0',exe:'editor.exe',pid:80},{
    transport,decode:()=>image,ocr:ocr||(async()=>[{label:'选 项(L)',x:20,y:120,width:48,height:18}])});
  state.observe=(share=true)=>state.driver.observe('t','detail',signal,{task:'新建空白文字文档，打开选项',creation:'text',share});
  state.click=(check=()=>{})=>state.driver.apply({token:'t',action:'click',id:0},signal,check);
  return state;
}

test('candidate image grant is separate from observation and OCR does not authorize creation',async()=>{
  const f=fixture();
  const {mcp}=await f.observe();
  assert.equal(mcp.images.length,2);
  assert.ok(!JSON.stringify(mcp).includes('private'));
  assert.ok(mcp.items[0].create);
  assert.ok(mcp.items[1].requested);
  assert.ok(!mcp.items[1].create);
  assert.ok(!mcp.items[2].navigation && !mcp.items[2].requested);
  assert.deepEqual((await f.observe(false)).mcp.images,[]);
});
test('revocation after preflight, stale pixels, movement, and a replaced surface stop before commit',async()=>{
  for(const cause of ['revoke','pixels','move','replace']){
    const f=fixture();await f.observe();
    if(cause==='move')f.frame.nodes[0][2]++;
    if(cause==='pixels')f.changed=true;
    if(cause==='replace')f.frame.identity[2]++;
    let checks=0;
    await assert.rejects(f.click(()=>{if(++checks===2&&cause==='revoke')throw Error('revoked');}),{code:'MCP_NOT_DISPATCHED'});
    assert.equal(f.sent,0);
  }
});
test('one-shot commit and unknown result cannot replay a reference',async()=>{
  for(const unknown of [true,false]){
    const f=fixture();await f.observe();f.unknown=unknown;
    if(unknown)await assert.rejects(f.click(),/未知/);
    else assert.equal(await f.click(),true);
    await assert.rejects(f.click(),{code:'MCP_NOT_DISPATCHED'});
    assert.equal(f.sent,1);
    assert.equal(f.reads,2);
  }
});
test('localized toolbar menu toggles are distinct from document text and other checkboxes',async()=>{
  const f=fixture();
  f.frame.nodes=[['复选框','文件',20,50],['复选框','删除',130,30],['复选框','编辑',200,320],
    ['Word','新建',250,70],['按钮','新建',320,70]];
  const {mcp}=await f.observe();
  assert.deepEqual(mcp.items.map(i=>[i.label,i.role]),[['文件','UIA CheckBox'],['新建','UIA Button'],['选项','visible text']]);
  assert.equal(mcp.items[0].navigation,true);
  assert.equal(mcp.items[2].navigation,false);
});
test('a suspect popup label needs independent crop evidence and retains raw text',async()=>{
  let crop='选 项 囤 |';
  const f=fixture(async(png,han,signal,region)=>region?[{label:crop}]:[
    {label:'远 项 〔 L 〕',x:50,y:155,width:37,height:12}
  ]);
  f.frame.identity.push(99,11);
  const {mcp}=await f.observe();
  assert.equal(mcp.popup,true);
  assert.equal(mcp.items[1].verifyLabel,true);
  assert.equal(mcp.items[1].ocr,'远 项 〔 L 〕');
  assert.equal(mcp.items[1].imageIndex,1);
  crop='其他';
  assert.equal((await f.observe()).mcp.items.some(c=>c.requested),false);
});
test('Windows x64 prefers configured MCP, keeps explicit UIA and never redirects macOS',()=>{
  const {desktopBackend}=require('../core/computer-use/desktop-backend.cjs');
  const env={AMBLELOFT_WINDOWS_MCP_PYTHON:'configured'};
  const host={platform:'win32',arch:'x64',env};
  assert.equal(desktopBackend(host),'windows-mcp');
  assert.equal(desktopBackend({...host,env:{}}),'uia');
  env.AMBLELOFT_WINDOWS_DRIVER='uia';
  assert.equal(desktopBackend(host),'uia');
  env.AMBLELOFT_WINDOWS_DRIVER='windows-mcp-experimental';
  assert.equal(desktopBackend(host),'windows-mcp');
  assert.equal(desktopBackend({...host,platform:'darwin',arch:'arm64'}),'native');
  assert.equal(desktopBackend({...host,platform:'linux'}),'native');
  env.AMBLELOFT_WINDOWS_DRIVER='invalid';
  assert.equal(desktopBackend(host),'unavailable');
  assert.deepEqual(require('../core/computer-use/desktop-tools.cjs').desktopTools(host),[]);
});

test('both platforms share the tool names without exposing unsupported MCP actions',()=>{
  const {desktopTools}=require('../core/computer-use/desktop-tools.cjs');
  const env={AMBLELOFT_WINDOWS_MCP_PYTHON:'configured'};
  const win=desktopTools({platform:'win32',arch:'x64',env});
  const mac=desktopTools({platform:'darwin',arch:'arm64',env});
  assert.deepEqual(win.map(t=>t.name),mac.map(t=>t.name));
  assert.deepEqual(win[1].inputSchema.properties.action.enum,['observe','navigate','click']);
  assert.ok(!win[1].inputSchema.properties.command);
  assert.ok(mac[1].inputSchema.properties.action.enum.includes('runQuery'));
  assert.ok(!mac[1].inputSchema.properties.visualLabel);
});

test('MCP accepts local Python paths with either separator, never a command or network path',()=>{
  const {pythonPath}=require('../core/computer-use/windows-mcp-driver.cjs');
  const local=String.raw`C:\Test Env\Scripts\python.exe`;
  assert.equal(pythonPath(local),local);
  assert.equal(pythonPath('C:/Test Env/Scripts/python.exe'),local);
  for(const bad of [undefined,'python.exe','//host/share/python.exe','C:/bin/python.exe -c','C:/bin/other.exe'])
    assert.throws(()=>pythonPath(bad),/Windows-MCP/);
});

test('activation targets only the binding and rechecks the grant before focus',async()=>{
  const signal=new AbortController().signal;
  let revoked=false,focused=false,attempts=0;
  const driver=createWindowsMcpDriver({id:'window:18:0',exe:'editor.exe',pid:71},{
    transport:{async request(msg,s,commit){
      assert.deepEqual(msg,{op:'activate',target:{hwnd:18,pid:71,exe:'editor.exe'}});
      assert.equal(s,signal);
      attempts++;
      commit();
      return {focused};
    }}
  });
  await assert.rejects(driver.open(signal,()=>{}),{code:'WINDOW_NOT_FOCUSED'});
  assert.equal(attempts,1);
  focused=true;
  await driver.open(signal,()=>{});
  await assert.rejects(driver.open(signal,()=>{if(revoked)throw Error('revoked');revoked=true;}),/revoked/);
  await assert.rejects(driver.open(AbortSignal.abort(),()=>{}),{name:'AbortError'});
  assert.equal(attempts,3);
});

test('readback waits for stable identity, stops on revocation and never activates',async()=>{
  const {settledForeground}=require('../core/computer-use/windows-mcp-chat.cjs');
  const signal=new AbortController().signal;
  const window={id:12,pid:1,name:'Editor',focused:true};
  const frames=[[],[window],[{...window,pid:2}],[{...window,name:'Selected'}],[{...window,name:'Selected'}]];
  const wait=async()=>{};
  const result=await settledForeground(async()=>({windows:frames.shift()}),signal,()=>{},wait);
  assert.equal(result.name,'Selected');
  assert.equal(frames.length,0);
  await assert.rejects(settledForeground(async()=>({windows:[]}),signal,()=>{},wait),/不要重复点击/);
  let reads=0;
  await assert.rejects(settledForeground(async()=>{reads++;return {windows:[window]};},signal,()=>{
    if(reads)throw Error('revoked');
  },wait),/revoked/);
  assert.equal(reads,1);
});

test('noninteractive creation labels and status are scoped context, never clickable refs',async()=>{
  const f=fixture(async()=>['新 建 文 档','正文里的删除','字 数: 0'].map((label,i)=>({
    label,x:60,y:40+i*30,width:56,height:12
  })));
  const {mcp}=await f.observe();
  assert.deepEqual(mcp.context.map(c=>c.label),['新建文档','字数:0']);
  assert.ok(mcp.context.every(c=>Number.isInteger(c.imageIndex) && !c.ref));
  assert.ok(!mcp.items.some(c=>c.label==='新建文档'));
  const next=await f.observe(false);
  assert.ok(next.mcp.context.every(c=>c.imageIndex===undefined));
  assert.equal(next.mcp.images.length,0);
});

test('tab icon candidates need visual permission and cannot drift to another tab',async()=>{
  const f=fixture();
  f.frame.tabs=[[24,25,4,5,120,45]];
  assert.ok(!(await f.observe(false)).mcp.items.some(c=>c.source==='tab'));
  const {mcp}=await f.observe();
  assert.equal(mcp.items[0].source,'tab');
  assert.equal(mcp.items[0].imageIndex,0);
  f.frame.tabs[0][4]++;
  await assert.rejects(f.click(),{code:'MCP_NOT_DISPATCHED'});
  assert.equal(f.sent,0);
});

test('blank creation needs a live editor and never passes arbitrary keys',async()=>{
  let count='字 数 ： 0';
  const f=fixture(async()=>['插入','引用','视图',count].map((label,i)=>({
    label,x:40+i*40,y:i===3?460:45,width:30,height:15
  })));
  assert.ok(!(await f.observe()).mcp.editor);
  f.frame.nodes.push(['复选框','文件',15,50]);
  const {mcp}=await f.observe();
  assert.equal(mcp.items[0].newDocument,true);
  assert.equal(mcp.editor.kind,'text');
  count='失焦';
  await assert.rejects(f.driver.apply({token:'t',action:'newDocument',id:0},f.signal,()=>{}),{code:'MCP_NOT_DISPATCHED'});
  assert.equal(f.sent,0);
  assert.ok(!(await f.observe()).mcp.editor);
  count='字数: 0';
  f.frame.identity.push(55,11);
  assert.ok(!(await f.observe()).mcp.editor);
});

test('a verified creation command is bound to one observation and one literal operation',async()=>{
  const f=fixture();
  f.frame.nodes=[['按钮','文件',10,40]];
  let sends=0;
  const driver=createWindowsMcpDriver({id:'window:42:0',exe:'editor.exe',pid:80},{
    transport:{async request(msg,signal,commit){
      if(msg.op==='observe')return f.frame;
      assert.deepEqual(msg,{op:'newDocument',target:{hwnd:42,pid:80,exe:'editor.exe'}});
      commit();sends++;return {sent:true};
    }},
    decode:()=>({getSize:()=>({width:700,height:500}),crop:()=>({toPNG:()=>Buffer.from('test')})}),
    ocr:async()=>['Home','Insert','Review','0 words'].map((label,i)=>({
      label,x:10+i*52,y:i===3?470:30,width:35,height:14
    }))
  });
  const observe=task=>driver.observe('turn','detail',f.signal,{task,creation:'text',share:true});
  assert.ok(!(await observe('new document')).mcp.editor);
  const {mcp}=await observe('new blank text document');
  const refs=new Map(),state={visitedMenus:new Set()};
  const present=()=>require('../core/computer-use/windows-mcp-chat.cjs').mcpObservation(mcp,{
    state,refs,key:'editor',w:{id:42,name:'Editor'},observation:1,remembered:true,requestedCreation:'text',userTask:'new blank text document'
  });
  const item=present().items.find(c=>c.source==='editor');
  assert.equal(item.interaction,'create');
  const op={...refs.get(item.ref),token:'turn',command:'ignored'};
  assert.equal(await driver.apply(op,f.signal,()=>{}),true);
  await assert.rejects(driver.apply(op,f.signal,()=>{}),{code:'MCP_NOT_DISPATCHED'});
  assert.equal(sends,1);
  state.creationSent=true;
  assert.ok(!present().items.some(c=>c.source==='editor'));
});

test('masked chrome reread recovers split status, pins keyboard identity and never adds OCR actions',async()=>{
  const regions=[];
  const f=fixture(async(_png,_han,_signal,region)=>{
    if(!region)return [{label:'字 数',x:91,y:482,width:24,height:12}];
    regions.push(region);
    return (region.y>400?['字 数 ： 0']:['开 始','插 入','引 用','视 图','选项'])
      .map((label,i)=>({label,x:10+i*40,y:10,width:28,height:12}));
  });
  f.frame.nodes=[['复选框','文件',15,55]];
  f.frame.keyboard=null;
  assert.equal((await f.observe()).mcp.editor,undefined);
  assert.equal(regions.length,0);
  f.frame.keyboard=[55,99,101];
  const {mcp}=await f.observe(false);
  assert.equal(mcp.editor.wordCount,'字数:0');
  assert.equal(mcp.items[0].newDocument,true);
  assert.equal(mcp.items.some(c=>c.label==='选项'),false);
  assert.equal(mcp.images.length,0);
  assert.deepEqual(regions,[{x:0,y:35,width:700,height:40},{x:0,y:468,width:240,height:32}]);
  f.frame.keyboard=[55,99,102];
  await assert.rejects(f.driver.apply({token:'t',action:'newDocument',id:0},f.signal,()=>{}),
    {code:'MCP_NOT_DISPATCHED'});
  assert.equal(f.sent,0);
});

test('semantic recheck still snapshots pixels and nodes without waiting for OCR',async()=>{
  let calls=0;
  const f=fixture(async()=>{calls++;return [];});
  await f.observe();
  assert.equal(await f.click(),true);
  assert.equal(f.reads,2);
  assert.equal(calls,1);
});

test('window changes in one authorized process keep the server but invalidate old and in-flight refs',async()=>{
  const f=fixture();
  const path='editor.exe';
  await f.observe();
  assert.equal(f.driver.bindWindow(43,81,path),false);
  assert.equal(f.driver.bindWindow(43,80,'other.exe'),false);
  assert.equal(f.driver.bindWindow(43,80,path),true);
  await assert.rejects(f.click(),{code:'MCP_NOT_DISPATCHED'});
  f.frame.identity[0]=43;
  await f.observe();
  const pending=f.click();
  assert.equal(f.driver.bindWindow(42,80,path),true);
  await assert.rejects(pending,{code:'MCP_NOT_DISPATCHED'});
  assert.equal(f.sent,0);
  f.frame.identity[0]=42;
  await f.observe();
  assert.equal(await f.click(),true);
  f.driver.dispose();
  assert.equal(f.driver.bindWindow(43,80,path),false);
});
test('a clipped gallery may expand, partial text requires a second aligned reading and an image',async()=>{
  const words=[{label:'新建文档',x:20,y:160,width:60,height:16}];
  let detail={label:'空 白',x:68,y:34};
  const f=fixture(async(png,han,signal,region)=>region?[detail]:words);
  f.frame.identity[4]='新建文档 - Application';
  f.frame.identity.push(42);
  f.frame.expandable=true;
  const read=async(template=true)=> (await f.driver.observe('t','detail',f.signal,
    {task:'新建一个空白文字文档',creation:'text',template,share:true})).mcp;
  assert.equal((await read(false)).gallery,undefined);
  assert.equal((await read()).items[0].source,'expand');
  const candidate={label:'空 苎 文',x:535,y:370,width:43,height:12};
  words.push(candidate);
  const frame=await read();
  assert.equal(frame.items[0].label,'空白文档');
  assert.equal(frame.items[0].verifyLabel,true);
  assert.equal(frame.items[0].imageIndex,0);
  detail.x=0;
  await assert.rejects(f.click(),{code:'MCP_NOT_DISPATCHED'});
  detail.x=68;
  words.push({...candidate,y:260});
  assert.equal((await read()).items.some(i=>i.source==='gallery'),false);
  words.pop();
  f.frame.identity[4]='新建表格';
  assert.equal((await read()).gallery,undefined);
  assert.equal(f.sent,0);
});
