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
