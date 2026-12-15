'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {decorate,plan,regionOf,keys}=require('../core/computer-use/desktop-actions.cjs');
const {emergency,placement}=require('../core/computer-use/desktop-safety.cjs');
const {evidence,failure,journal,preview,progressGuard,readStable,fingerprint}=require('../core/computer-use/desktop-progress.cjs');
function controls(mcp,restricted=false){
  const items=['one','two','new','write'].map((label,id)=>({label,ref:'1.'+id,interaction:id===3?'type':'confirm'}));
  const refs=new Map(items.map(({ref,label},id)=>[ref,{id,label,kind:mcp?'UIA ListItem':'AXRow',action:id===3?'fill':mcp?'click':'select',
    source:'semantic',create:id===2,editable:id===3,x:20+id,y:100}]));
  const view={items,windowId:7};
  decorate(view,refs,{extended:true,mcp,restricted,keyboard:true,observation:1});
  const use=(action,options={},index=0)=>plan({action,...options},refs.get(items[index].ref),refs,'type sample',mcp);
  return {view,use,refs};
}
for(const mcp of [false,true]){
  test((mcp?'Windows':'Mac')+' gestures require supported fresh refs, two for a drag',()=>{
    const {view,use}=controls(mcp);
    assert.ok(view.items[0].actions.includes('hover'));
    assert.equal(use('hover').approve,false);
    assert.equal(use('rightClick').approve,true);
    assert.equal(use('select').approve,mcp);
    const drag=use('drag',{toRef:'1.1'});
    assert.ok(drag.approve);
    assert.equal(mcp?drag.op.toId:drag.op.x2,mcp?1:21);
    for(const toRef of ['1.0','1.2','1.3','0.1',undefined])assert.throws(()=>use('drag',{toRef}));
    assert.throws(()=>use('rightClick',{},2));
    assert.throws(()=>controls(mcp,true).use('hover'));
    assert.equal(controls(mcp,true).view.keyboard,undefined);
    assert.equal(use('type',{value:'sample'},3).approve,true);
    for(const value of ['','secret','sample\n','\t'])assert.throws(()=>use('type',{value},3));
  });
}
test('navigation keys never accept enter, arbitrary shortcuts or text',()=>{
  const {view,refs}=controls(true);
  const use=key=>plan({action:'pressKey',key},refs.get(view.keyboard.ref),refs,'',true);
  for(const key of keys)assert.equal(use(key).approve,true);
  for(const key of ['enter','ctrl+n','cmd+q','tab\n','paste',undefined])assert.throws(()=>use(key));
});
test('crop stays inside the current window and is independently size limited',()=>{
  for(const x of [-1,.5,NaN,1001])assert.throws(()=>regionOf({x,y:1,width:20,height:20}));
  assert.throws(()=>regionOf({x:1,y:800,width:90,height:201}));
  const image={getSize:()=>({width:800,height:600}),crop(rect){
    assert.deepEqual(rect,{x:400,y:450,width:400,height:150});
    return {getSize:()=>rect,resize:size=>{assert.equal(size.width,800);return {toJPEG:()=>Buffer.alloc(50)}}};
  }};
  assert.equal(preview(image,{x:500,y:750,width:500,height:250}).mimeType,'image/jpeg');
});
test('readback waits past intermediate view, counts only state-bearing rows and never infers task completion',async()=>{
  const goal={state:'selected',label:'B'};
  const page={windowId:2,items:[{label:'B'},{label:'B',selected:true}]};
  const steps=[{windowId:2,items:[{label:'loading'}]},page];
  const view=await readStable(async()=>steps.shift(),fingerprint({windowId:1}),new AbortController().signal,()=>{},async()=>{},goal);
  assert.equal(evidence(view,goal),'matched');
  assert.equal(evidence({...page,items:[...page.items,{label:'B',selected:false}]},goal),'ambiguous');
  const track=journal();
  assert.equal(track({dispatched:true,observation:page},'select',goal).expected.status,'matched');
  assert.ok(!track(page).expected);
  assert.equal(failure(Error('no result'),{currentDispatch:'unknown'}).code,'DISPATCH_UNKNOWN');
  const guard=progressGuard();
  guard(page);
  for(let i=1;i<=3;i++)assert.equal(!!guard({dispatched:true,observation:{...page,readback:'unchanged'}}).stop,i===3);
});
test('emergency control is shared, releases only its own hotkey, screen coordinates use Windows DIP',()=>{
  let triggered,removed=0,stopped=0;
  const shortcut={register(name,f){triggered=f;return true},unregister(){removed++}};
  const a=emergency(shortcut,()=>stopped++),b=emergency(shortcut,()=>stopped++);
  triggered();assert.equal(stopped,2);
  a.close();a.close();assert.equal(removed,0);
  b.close();assert.equal(removed,1);
  const conflict=emergency({...shortcut,register:()=>false},()=>{});
  assert.equal(conflict.registered,false);conflict.close();assert.equal(removed,1);
  assert.deepEqual(placement({screenToDipPoint:({x,y})=>({x:x/2,y:y/2}),getDisplayNearestPoint(p){
    assert.deepEqual(p,{x:-450,y:200});return {workArea:{x:-800,y:40,width:800}};
  }},{x:-1200,y:200,width:600,height:400,physical:true}),{x:-600,y:48});
});
test('Windows MCP revalidates drag endpoint, keyboard focus and same-window pointer arguments at commit',async()=>{
  const {createWindowsMcpDriver}=require('../core/computer-use/windows-mcp-driver.cjs');
  const signal=new AbortController().signal;
  const frame={keyboard:[42,80,10,[7]],identity:[42,80,10,10,'Example',[0,0,600,500],42],
    nodes:[['Button','alpha',10,40],['Button','beta',130,40]],png:'cG5n'};
  const sent=[];
  const transport={stop(){},async request(msg,s,commit){
    if(msg.op==='observe')return frame;
    commit();sent.push(msg);return {sent:true};
  }};
  const driver=createWindowsMcpDriver({id:'window:42:0',exe:'editor.exe',pid:80},{
    transport,decode:()=>({getSize:()=>({width:600,height:500}),crop:()=>({toPNG:()=>Buffer.from('patch')})}),ocr:async()=>[]});
  const observe=()=>driver.observe('t','detail',signal,{task:'example'});
  const apply=options=>driver.apply({token:'t',action:'click',id:0,...options},signal,()=>{});
  for(const gesture of ['doubleClick','rightClick','hover','scroll','drag']){
    await observe();
    await apply({gesture,direction:'down',toId:1});
    assert.equal(sent.at(-1).gesture,gesture);
    assert.deepEqual(sent.at(-1).point,[10,40]);
    await assert.rejects(apply({gesture}));
  }
  assert.deepEqual(sent.at(-1).to,[130,40]);
  await observe();frame.nodes[1][2]++;
  await assert.rejects(apply({gesture:'drag',toId:1}),{code:'MCP_NOT_DISPATCHED'});
  await observe();frame.keyboard=[42,80,10,[8]];
  await assert.rejects(apply({action:'pressKey',key:'tab'}),{code:'MCP_NOT_DISPATCHED'});
  assert.equal(sent.length,5);
});
test('shown destination can prove selection only with live pane evidence',()=>{
  const selected={label:'A',state:'selected'};
  assert.equal(evidence({title:'A',items:[],displayedDestination:'A'},selected),'missing');
  assert.equal(evidence({title:'A',items:[],displayedDestination:'A',selectedPane:'A'},selected),'matched');
});
