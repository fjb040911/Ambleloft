'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {mcpObservation}=require('../core/computer-use/windows-mcp-chat.cjs');
const button=(label,create=false)=>({label,create,source:'semantic',role:'UIA Button'});
const home=[{source:'tab',imageIndex:0,label:'Tab'},button('新建',true),button('新建',true)];
function setup(){
  const state={visitedMenus:new Set()},refs=new Map();
  let observation=0;
  function read(items=home,extra={},args={}){
    refs.clear();
    return mcpObservation({surface:42,items,images:[],context:[{role:'visible text',label:'模板'}],...extra},{
      state,refs,observation:++observation,userTask:'新建一个空白文字文档',requestedCreation:'text',
      remembered:true,w:{id:42,pid:8,name:'Workspace'},key:'main',...args});
  }
  function open(){
    const item=refs.get(read().directMatches[0].ref);
    assert.ok(item.mcpNavigation && !item.create);
    state.pickerEntry=item.pickerEntry;
  }
  return {state,refs,read,open};
}
test('a tab and a template hint leave both semantic New entries available until one dispatch',()=>{
  const {read,open}=setup();
  assert.deepEqual(read().directMatches.map(i=>i.interaction),['navigate','navigate']);
  open();
  const unchanged=read();
  assert.equal(unchanged.pickerDispatch,'sent');
  assert.equal(unchanged.creationDispatch,'not sent');
  assert.equal(unchanged.creationSurface,'transition unverified');
  assert.deepEqual(unchanged.directMatches,[]);
  assert.equal(read([button('Different')]).creationSurface,'transition unverified');
});
test('a same-window chooser needs a transition and a verified choice for the requested type',()=>{
  const {read,open,refs,state}=setup();
  const choices=[button('文字'),button('表格')];
  assert.equal(read(choices).directMatches.length,0);
  open();
  const picker=read(choices);
  assert.equal(picker.creationSurface,'chooser');
  assert.equal(picker.directMatches.length,1);
  assert.equal(refs.get(picker.directMatches[0].ref).typedChoice,true);
  const blank=[button('Blank document',true)];
  assert.equal(read(blank).directMatches.length,1);
  state.creationSent=true;
  assert.equal(read(blank).directMatches.length,0);
  assert.equal(read().directMatches.length,0);
});
test('direct editor arrival, ambiguous outcomes and untrusted surfaces cannot replay creation',()=>{
  const {open,read,state,refs}=setup();
  open();
  const cmd={source:'editor',newDocument:true,create:true,label:'New'};
  const blank=[button('空白文档',true)];
  assert.equal(read(blank,{}, {w:{id:42,pid:9}}).directMatches.length,0);
  assert.equal(read([cmd],{editor:{kind:'text'}}).directMatches.length,0);
  assert.equal(read(blank).directMatches.length,0);
  state.unknown=true;
  read();
  assert.equal(refs.size,0);
});
test('a vanished chooser may reopen only once on the same page after a rejected choice',()=>{
  const {open,read,state,refs}=setup();
  open();
  assert.equal(read().directMatches.length,0);
  state.choiceNotSent=true;
  assert.equal(read(home,{}, {key:'other'}).directMatches.length,0);
  assert.equal(read([...home,button('different')]).directMatches.length,0);
  const retry=read();
  assert.ok(retry.recovery);
  state.pickerEntry=refs.get(retry.directMatches[0].ref).pickerEntry;
  assert.equal(read().directMatches.length,0);
});
test('gallery navigation never counts as creation and requires a scoped crop for blank',()=>{
  const {open,state,read,refs}=setup();
  open();
  state.typeOrigin={pid:8,key:'picker'};
  const page={gallery:'New document'},scope={windowsTypeAttempted:true};
  const expand={label:'Maximize',source:'expand',role:'window',navigation:true};
  assert.equal(read([expand],page,scope).directMatches[0].interaction,'navigate');
  const card={label:'空白文档',source:'gallery',role:'blank template',create:true,verifyLabel:true};
  assert.equal(read([card],page,scope).directMatches.length,0);
  card.imageIndex=0;
  const result=read([card],page,scope);
  assert.equal(result.creationDispatch,'not sent');
  assert.equal(result.creationSurface,'template gallery');
  assert.ok(refs.get(result.directMatches[0].ref).blankTemplate);
  assert.equal(read([card],page,{...scope,key:'picker'}).directMatches.length,0);
  state.creationSent=true;
  assert.equal(read([card],page,scope).directMatches.length,0);
});
test('only the unique explicitly requested display checkbox may reveal a panel',()=>{
  const {read}=setup();
  const c={role:'UIA CheckBox',source:'semantic',label:'详细查看',checked:false};
  const args={userTask:'给我看示例应用的详细查看界面',requestedCreation:null};
  assert.equal(read([c],{},args).items[0].interaction,'navigate');
  for(const controls of [[c,c],[{...c,checked:true}],[{...c,label:'删除'}]]){
    assert.ok(read(controls,{},args).items.every(i=>!i.ref));
  }
  assert.ok(!read([c],{},{...args,remembered:false}).items[0].ref);
});
test('dropdown reports the current selection without exposing edit values',()=>{
  const {read}=setup();
  const control={selectedValue:'sample'};
  const combo={role:'UIA ComboBox',source:'semantic',label:'Category',dropdown:true,navigation:true,control};
  const edit={role:'UIA Edit',source:'semantic',label:'Search',search:true,control};
  const result=read([combo,edit],{},{requestedCreation:null});
  assert.equal(result.items[0].value,'sample');
  assert.ok(!('value' in result.items[1]));
});
test('an explicit app prefix preserves a unique display toggle with a read-only follow-up',()=>{
  const {read}=setup();
  const c={role:'UIA CheckBox',source:'semantic',label:'详细查看',checked:false};
  const desktopIntent={alias:'示例工具',revision:'r'};
  const options={requestedCreation:null,desktopIntent};
  const prompt='打开示例工具，给我看详细查看面板。';
  for(const userTask of [prompt,'打开示例工具，展开详细查看，告诉我当前类别和分组。']){
    const args={...options,userTask};
    assert.equal(read([c],{},args).items[0].interaction,'navigate');
    for(const value of [null,{alias:'别的工具',revision:'r'},{alias:'示例工具'}])
      assert.ok(!read([c],{},{...args,desktopIntent:value}).items[0].ref);
    for(const patch of [{checked:true},{source:'ocr'},{role:'UIA Button'}])
      assert.ok(!read([{...c,...patch}],{},args).items[0].ref);
    assert.ok(!read([c,c],{},args).items.some(i=>i.ref));
  }
  for(const userTask of ['打开示例工具，不要展开详细查看','打开示例工具，展开详细查看，然后删除项目',
    '打开示例工具，展开详细查看，告诉我当前类别，发送','打开示例工具，展开详细查看设置'])
    assert.ok(!read([c],{},{...options,userTask}).items[0].ref);
});
