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
    if(msg.op==='writeDocument'){
      assert.equal(msg.authorizedStamp,123);
      assert.equal(msg.value,'one\ntwo');
      commit();state.sent++;
      return {sent:true,verified:!state.mismatch};
    }
    assert.deepEqual(msg.point,[10,40]);
    state.stamp=msg.authorizedStamp;
    commit();
    if(state.takeover)return {failed:true,interrupted:true};
    state.sent++;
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
  assert.deepEqual(win[1].inputSchema.properties.action.enum,['observe','navigate','click','writeDocument','fill','hover','rightClick','select','drag','type','pressKey','inspectRegion','doubleClick','scroll']);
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
  await assert.rejects(driver.open(signal,()=>{if(revoked)throw Error('revoked');revoked=true;}),{code:'MCP_PERMISSION_DENIED'});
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
test('requested unchecked-state controls are contextual only, never an action',async()=>{
  const f=fixture(async()=>[]);
  f.frame.nodes=[['复选框','详细信息(D)',120,320],['复选框','其他',150,360]];
  const {mcp}=await f.driver.observe('t','detail',f.signal,{task:'显示详细信息',share:false});
  assert.deepEqual(mcp.context,[{label:'详细信息',role:'UIA CheckBox',reason:'toggleStateUnverified'}]);
  assert.deepEqual(mcp.items,[]);
  assert.equal(f.sent,0);
});
test('control recheck refuses a checkbox that changed independently',async()=>{
  const f=fixture(async()=>[]);
  const control={kind:'toggle',name:'详细查看(V)',handle:3,checked:false};
  f.frame.nodes=[['复选框','详细查看(V)',10,40,control]];
  const {mcp}=await f.observe();
  assert.equal(mcp.items[0].checked,false);
  f.frame.nodes[0][4]={...control,checked:true};
  await assert.rejects(f.click(),{code:'MCP_NOT_DISPATCHED'});
  assert.equal(f.sent,0);
});
test('verified search fields accept fill only, dropdowns expose navigation',async()=>{
  const f=fixture(async()=>[]);
  f.frame.nodes=[['编辑','搜索',10,40,{kind:'search',name:'搜索',handle:3}],
    ['组合框','分类',60,40,{kind:'dropdown',name:'分类',handle:4}],
    ['编辑','账号',65,150,{kind:'search',name:'账号',handle:5}]];
  const {mcp}=await f.observe();
  assert.equal(mcp.items.length,2);
  assert.ok(mcp.items[0].search && mcp.items[1].navigation);
  await assert.rejects(f.click(),{code:'MCP_NOT_DISPATCHED'});
  await f.observe();
  assert.equal(await f.driver.apply({token:'t',action:'fill',id:0,value:'sample'},f.signal,()=>{}),true);
  assert.equal(f.sent,1);
});

test('semantic navigation skips unused OCR but refreshes pixels and checked state',async()=>{
  let calls=0;
  const f=fixture(async()=>{calls++;return [];});
  const control={kind:'toggle',name:'详细信息',handle:7,checked:false};
  f.frame.nodes=[['CheckBox',control.name,10,40,control]];
  const observe=async()=> (await f.driver.observe('t','detail',f.signal,
    {task:'显示详细信息页面',share:true})).mcp;
  const prior=await observe();
  assert.equal(prior.items[0].checked,false);
  assert.equal(prior.images.length,1);
  f.changed=true;
  await assert.rejects(f.click(),{code:'MCP_NOT_DISPATCHED'});
  assert.equal(f.sent,0);
  await observe();
  await f.click();
  f.frame.nodes[0][4]={...control,checked:true};
  const after=await observe();
  assert.equal(after.items[0].checked,true);
  assert.notEqual(after.items[0].digest,prior.items[0].digest);
  assert.equal(f.reads,5);
  assert.equal(f.sent,1);
  assert.equal(calls,0);
});

test('OCR remains available for requested visual destinations and creation evidence',async()=>{
  for(const policy of [{task:'查看偏好设置'},{task:'Show OPTIONS'},{task:'新建文档',creation:'text'}]){
    let calls=0;
    const f=fixture(async()=>{calls++;return [{label:'Options',x:20,y:120,width:48,height:18}]});
    const {mcp}=await f.driver.observe('t','detail',f.signal,policy);
    assert.equal(calls,1);
    if(policy.task==='Show OPTIONS')assert.ok(mcp.items.some(i=>i.requested&&i.source==='ocr'));
  }
});

test('host control binds a single reference to uninterrupted input through native commit',async()=>{
  for(const stage of ['normal','no-grant','before','after','missing','revoked']){
    const f=fixture();
    if(stage!=='missing')f.frame.inputStamp=0;
    await f.observe();
    if(stage==='before')f.frame.inputStamp=1;
    f.takeover=stage==='after';
    let checks=0;
    const run=()=>f.driver.apply({token:'t',action:'click',id:0,hostControl:stage!=='no-grant'},f.signal,()=>{
      if(++checks===2&&stage==='revoked')throw Error('revoked');
    });
    if(['normal','no-grant'].includes(stage)){
      assert.equal(await run(),true);
      assert.equal(f.stamp,stage==='normal'?0:undefined);
      assert.equal(f.sent,1);
    }else{
      await assert.rejects(run(),{code:stage==='revoked'?'MCP_NOT_DISPATCHED':'MCP_TAKEOVER'});
      assert.equal(f.sent,0);
    }
    await assert.rejects(run(),{code:'MCP_NOT_DISPATCHED'});
  }
});

test('semantic selection survives MCP translation without granting actions to tab evidence',async()=>{
  const {mcpObservation}=require('../core/computer-use/windows-mcp-chat.cjs');
  const {selectionDestination}=require('../core/computer-use/desktop-progress.cjs');
  const f=fixture(async()=>[]);
  f.frame.identity[4]='History – Library';
  f.frame.nodes=[['TabItem','History',10,40,null,true],['列表项','Other',100,30,null,false],['TreeItem','Unknown',80,90]];
  const {mcp}=await f.observe(false);
  const userTask='show the History tab';
  const view=mcpObservation(mcp,{w:{name:mcp.title,id:42,pid:80},userTask,state:{visitedMenus:new Set()},
    refs:new Map(),observation:1,remembered:true});
  const row=name=>view.items.find(item=>item.label===name);
  assert.equal(row('History').selected,true);
  assert.equal(row('History').ref,undefined);
  assert.equal(row('Other').selected,false);
  assert.equal(row('Unknown').selected,undefined);
  assert.equal(selectionDestination(userTask,view),'History');
  assert.equal(f.sent,0);
});

test('new tab evidence cannot be clicked and changing selection invalidates the old action',async()=>{
  const f=fixture(async()=>[]);
  f.frame.nodes=[['TabItem','Details',10,40,null,true]];
  await f.observe(false);
  await assert.rejects(f.click(),{code:'MCP_NOT_DISPATCHED'});
  f.frame.nodes=[['ListItem','Details',10,40,null,false]];
  await f.observe(false);
  f.frame.nodes[0][5]=true;
  await assert.rejects(f.click(),{code:'MCP_NOT_DISPATCHED'});
  assert.equal(f.sent,0);
});

test('radio evidence stays read-only even with duplicate requested OCR and menu button hits',async()=>{
  const f=fixture();
  f.frame.radios=[
    {label:'新建',selected:false,bounds:[0,20,80,62],basis:'win32',group:1},
    {label:'选项',selected:true,bounds:[-92,99,-20,150],basis:'win32',group:1}
  ];
  const {mcp}=await f.observe();
  const choices=mcp.items.filter(t=>t.role==='UIA RadioButton');
  assert.equal(choices.length,2);
  assert.ok(choices.every(c=>c.observationOnly && c.group===1 && !c.navigation && !c.create));
  assert.equal(mcp.items.filter(t=>['选项','新建'].includes(t.label)).length,2);
  const {mcpObservation}=require('../core/computer-use/windows-mcp-chat.cjs');
  const refs=new Map();
  const read=()=>mcpObservation(mcp,{state:{visitedMenus:new Set()},w:{id:42},refs,observation:1,userTask:'选择选项',remembered:true});
  const rows=read().items.filter(r=>r.kind==='UIA RadioButton');
  assert.deepEqual(rows.map(r=>r.selected),[false,true]);
  assert.ok(rows.every(r=>!r.ref && r.group.basis==='win32'));
  choices[0].selected=true;
  assert.ok(read().items.filter(r=>r.kind==='UIA RadioButton').every(r=>r.conflictingSelection && r.selected===undefined));
  await assert.rejects(f.click(),{code:'MCP_NOT_DISPATCHED'});
  assert.equal(f.sent,0);
});

test('switch uses one current observation and checks revocation at commit, never a synthetic click',async()=>{
  for(const mode of ['ok','revoked','popup','denied']){
    const operations=[];
    let revoked=false;
    const driver=createWindowsMcpDriver({id:'window:42:0',exe:'viewer.exe',pid:8},{
      decode:()=>({getSize:()=>({width:90,height:60})}),
      transport:{stop(){},async request(msg,signal,commit){
        operations.push(msg.op);
        if(msg.op==='observe')return {identity:[42,8,1,1,'A',[0,0,90,60],mode==='popup'?13:42],
          inputStamp:0,nodes:[],png:'dGVzdA=='};
        assert.equal(msg.op,'switchWindow');
        assert.deepEqual(msg.target,{hwnd:53,pid:9,exe:'viewer.exe'});
        assert.equal(msg.inputStamp,0);
        revoked=mode==='revoked';
        commit();
        return {focused:mode!=='denied'};
      }}
    });
    const signal=new AbortController().signal;
    const run=()=>driver.switchWindow({id:53,pid:9,name:'B'},signal,()=>{if(revoked)throw Error('revoked')});
    await driver.observe('t','detail',signal,{task:'read'});
    if(mode==='ok')await run();
    else await assert.rejects(run());
    await assert.rejects(run());
    assert.deepEqual(operations,mode==='popup'?['observe']:['observe','switchWindow']);
  }
});

test('same-label radios retain independent group state, with no tab hit or navigation proof',async()=>{
  const f=fixture(async()=>[]);
  f.frame.nodes=[];
  f.frame.tabs=[[10,40,0,22,100,60]];
  f.frame.radios=['Top','Bottom'].map((groupLabel,i)=>({
    label:'History',selected:true,bounds:[0,20+i*100,80,62+i*100],basis:'uia',group:i+1,groupLabel
  }));
  const {mcp}=await f.observe();
  assert.equal(mcp.items.length,2);
  const {mcpObservation}=require('../core/computer-use/windows-mcp-chat.cjs');
  const {selectionDestination}=require('../core/computer-use/desktop-progress.cjs');
  const refs=new Map(),userTask='show the History view';
  const view=mcpObservation({...mcp,title:'History'},{state:{visitedMenus:new Set()},
    w:{id:42},refs,observation:1,userTask,remembered:true});
  assert.deepEqual(view.items.map(i=>[i.group.label,i.selected,i.effect]),
    [['Top',true,'choiceOnly'],['Bottom',true,'choiceOnly']]);
  assert.equal(selectionDestination(userTask,view),undefined);
  assert.equal(refs.size,0);
  assert.equal(f.sent,0);
});

test('pipe preserves focus authorization denial at ready and never commits after cancellation',async t=>{
  const {EventEmitter}=require('node:events');
  const {PassThrough}=require('node:stream');
  const {failure}=require('../core/computer-use/desktop-progress.cjs');
  const key='AMBLELOFT_WINDOWS_MCP_PYTHON',previous=process.env[key];
  t.after(()=>{if(previous===undefined)delete process.env[key];else process.env[key]=previous;});
  process.env[key]='C:/fixture/python.exe';
  let child;
  t.mock.method(require('node:child_process'),'spawn',()=>child);
  for(const mode of ['revoked','abort','malformed']){
    const writes=[],controller=new AbortController();
    child=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),kill:t.mock.fn()});
    child.stdin.on('data',data=>writes.push(data.toString()));
    const driver=createWindowsMcpDriver({id:'window:42:0',pid:80,exe:'viewer.exe'});
    let checks=0;
    const opening=driver.open(controller.signal,()=>{
      if(++checks!==2)return;
      if(mode==='revoked')throw Error('private detail');
      controller.abort();
    });
    child.stdout.write(mode==='malformed'?'invalid\n':'{"ready":true}\n');
    await assert.rejects(opening,error=>{
      if(mode==='revoked'){
        assert.equal(error.code,'MCP_PERMISSION_DENIED');
        assert.doesNotMatch(error.message,/private detail|超时/);
        const receipt=failure(error,{currentDispatch:'notDispatched'});
        assert.equal(receipt.dispatched,false);
        assert.match(receipt.recovery,/Stop input/);
      }else assert.notEqual(error.code,'MCP_PERMISSION_DENIED');
      return true;
    });
    assert.equal(checks,mode==='malformed'?1:2);
    assert.equal(child.kill.mock.callCount(),1);
    assert.equal(writes.length,2); // bundled source and request, no commit
    assert.equal(JSON.parse(writes[1]).op,'activate');
  }
});

test('document input revalidates the editor, focus, physical input and the value receipt',async()=>{
  for(const mode of ['good','focus','filled','takeover','mismatch']){
    const f=fixture();
    Object.assign(f.frame,{document:{id:'document'},inputStamp:123});
    await f.observe(false);
    const submit=()=>f.driver.apply({token:'t',action:'writeDocument',id:'document',value:'one\ntwo',hostControl:true},f.signal,()=>{});
    if(mode==='focus')f.frame.keyboard=[42,80,11];
    if(mode==='filled')delete f.frame.document;
    if(mode==='takeover')f.frame.inputStamp++;
    if(mode==='mismatch')f.mismatch=true;
    if(mode==='good')assert.equal(await submit(),true);
    else await assert.rejects(submit(),mode==='mismatch'?/未知/:/未派发|人工操作/);
    await assert.rejects(submit());
    assert.equal(f.sent,['good','mismatch'].includes(mode)?1:0);
  }
});
