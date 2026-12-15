'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {orderedViews}=require('../core/computer-use/ordered-views.cjs');
const intent={revision:'1',alias:'Example'};
const request='打开 Example，先切换到历史页面，再切换到统计页面，告诉我最后显示的是哪个页面。';
function sample(state,selected,{kind='AXButton',target='same',labels=['历史','统计'],patch={},viewPatch={}}={}){
  const refs=new Map();
  const items=labels.map((label,i)=>{
    const ref=String(i+1);
    refs.set(ref,{label,kind,action:kind==='AXRow'?'select':'click',toolbarSegment:kind==='AXButton',...patch});
    return {label,ref,kind,selected:label===selected,actions:['click']};
  });
  refs.set('keyboard',{action:'pressKey'});
  const view={windowId:7,items,keyboard:{ref:'keyboard'},directMatches:[{ref:'2'}],...viewPatch};
  state.observe(view,refs,target);
  return {view,refs};
}
test('a matching final page at startup cannot skip an explicitly requested earlier page',()=>{
  const task=orderedViews(request,intent);
  const first=sample(task,'统计');
  assert.equal(first.view.selectionProgress.complete,false);
  assert.deepEqual([...first.refs.keys()],['1']);
  assert.equal(first.refs.get('1').page,true);
  assert.deepEqual(first.view.items[0].actions,['navigate']);
  assert.equal(first.view.items[1].ref,undefined);
  assert.equal(first.view.keyboard,undefined);
  assert.equal(first.view.directMatches,undefined);
  task.sent();
  assert.equal(sample(task,'统计').refs.size,0);
  for(const options of [{target:'other'},{viewPatch:{surface:'popup'}},{viewPatch:{visibleDialogTitles:['warning']}},
    {labels:['历史','历史','统计']},{labels:['统计']},{patch:{verifyLabel:true}}]){
    const blocked=sample(task,'历史',options);
    assert.equal(blocked.refs.size,0);
    assert.deepEqual(blocked.view.selectionProgress.verified,[]);
  }
  assert.deepEqual([...sample(task,'历史').refs.keys()],['2']);
  assert.equal(sample(task,'统计').view.selectionProgress.complete,false);
  task.sent();
  const final=sample(task,'统计');
  assert.equal(final.refs.size,0);
  assert.deepEqual(final.view.selectionProgress,{verified:['历史','统计'],complete:true});
  assert.equal(sample(task,'历史').view.selectionProgress.complete,false);
});
test('selected rows can be reused without a dispatch and unverified controls never gain permission',()=>{
  const request='打开 Example，先选择历史，再选择统计';
  const options={kind:'AXRow'};
  const task=orderedViews(request,intent);
  const second=sample(task,'历史',options);
  assert.deepEqual([...second.refs.keys()],['2']);
  assert.equal(second.refs.get('2').page,undefined);
  task.sent();
  assert.equal(sample(task,'统计',options).view.selectionProgress.complete,true);
  for(const patch of [{action:'click'},{create:true},{toggle:true},{verifyLabel:true}]){
    const {view,refs}=sample(orderedViews(request,intent),'历史',{...options,patch});
    assert.equal(view.selectionProgress,undefined);
    assert.equal(refs.size,0);
  }
});
test('Windows semantic controls retain their own navigation policy and observation-only tabs stay read-only',()=>{
  const request='打开 Example，先选择历史，然后选择统计';
  const task=orderedViews(request,intent);
  const settings={kind:'UIA ListItem',patch:{source:'semantic',mcpNavigation:true}};
  for(const options of [{...settings,patch:{source:'semantic',mcpNavigation:false}},
    {...settings,kind:'UIA TabItem'},{...settings,patch:{source:'ocr',mcpNavigation:true}}]){
    assert.equal(sample(task,'历史',options).view.selectionProgress,undefined);
  }
  const {refs}=sample(task,'统计',settings);
  assert.deepEqual([...refs.keys()],['1']);
  assert.equal(refs.get('1').page,undefined);
});
test('ordered navigation excludes unrelated goals, negative, destructive and ambiguous requests',()=>{
  for(const text of ['打开 Example，先选择历史，再选择删除','打开 Example，先选择历史，再选择历史',
    '打开 Example，先选择历史，再选择统计，发送结果','打开 Example，先选择历史，不要再选择统计',
    '打开 Example，先切换到历史页面，再选择统计','打开 Else，先选择历史，再选择统计',
    '打开 Example，先切换到删除页面，再切换到统计页面','打开 Example，先选择历史，再选择Send']){
    assert.equal(orderedViews(text,intent),undefined);
  }
  assert.equal(orderedViews(request,{alias:'Example'}),undefined);
});
test('three destinations require three distinct observations and no out-of-order replay',()=>{
  const task=orderedViews('打开 Example，先切换到甲页面，再切换到乙页面，然后切换到丙页面',intent);
  const options={labels:['甲','乙','丙']};
  assert.deepEqual([...sample(task,'丙',options).refs.keys()],['1']);
  task.sent();
  assert.deepEqual([...sample(task,'甲',options).refs.keys()],['2']);
  task.sent();
  assert.equal(sample(task,'丙',options).refs.size,0);
  assert.deepEqual([...sample(task,'乙',options).refs.keys()],['3']);
  task.sent();
  assert.deepEqual(sample(task,'丙',options).view.selectionProgress,{verified:options.labels,complete:true});
});

test('verified app prefixes with or without a comma preserve the original requested labels',()=>{
  const {displayToggle}=require('../core/computer-use/desktop-intent.cjs');
  const selection='先切换到 Alpha 选项卡，然后切换到 Beta 选项卡。';
  const reveal='展开高级查看面板，告诉我当前分类';
  assert.ok(orderedViews('在测试中心里'+selection,{...intent,alias:'测试中心'}));
  for(const prefix of ['在 Example 中','请在 example 里，','使用 Example，','请 打开 Example, ']){
    const state=orderedViews(prefix+selection,intent);
    const options={kind:'AXRadioButton',patch:{action:'select'},labels:['Alpha','Beta']};
    const {view,refs}=sample(state,'Beta',options);
    assert.deepEqual(view.allowedActions,['observe','navigate']);
    assert.deepEqual([...refs.keys()],['1']);
    assert.equal(refs.get('1').page,undefined);
    state.sent();
    assert.deepEqual([...sample(state,'Alpha',options).refs.keys()],['2']);
    assert.ok(displayToggle(prefix+reveal,'高级查看',intent));
  }
  for(const prefix of ['在 Example 另外的窗口里','在 Example2 里','不要在 Example 中','在 Example 中再删除，']){
    assert.equal(orderedViews(prefix+selection,intent),undefined);
    assert.equal(displayToggle(prefix+reveal,'高级查看',intent),false);
  }
  assert.equal(displayToggle('请在 Example 中'+reveal+'，再保存','高级查看',intent),false);
  assert.equal(displayToggle('请在 Example 中'+reveal,'高级查看',{alias:'Example'}),false);
});

test('changed control roles cannot advance an already dispatched selection',()=>{
  const task=orderedViews(request,intent);
  sample(task,'统计');
  task.sent();
  const changed=sample(task,'历史',{kind:'AXRadioButton',patch:{action:'select'}});
  assert.equal(changed.refs.size,0);
  assert.deepEqual(changed.view.selectionProgress.verified,[]);
  assert.deepEqual([...sample(task,'历史').refs.keys()],['2']);
});

test('MCP retains evidence but never reissues a visited menu reference, including across a popup',()=>{
  const {mcpObservation}=require('../core/computer-use/windows-mcp-chat.cjs');
  const userTask='在 Example 中先选择历史，再选择统计';
  const state={visitedMenus:new Set()},refs=new Map(),task=orderedViews(userTask,intent);
  let observation=0;
  function read(selected,popup=false){
    refs.clear();
    const items=['历史','统计'].map((label,x)=>({role:'UIA ListItem',source:'semantic',
      navigation:true,label,selected:label===selected,x,y:0}));
    const view=mcpObservation({surface:7,items,popup,images:[]},{w:{id:7,pid:20,name:'Example'},
      key:'original',state,refs,userTask,observation:++observation,remembered:true});
    task.observe(view,refs,'same');
    return view;
  }
  function dispatch(label){
    assert.equal(refs.size,1);
    const [op]=refs.values();
    assert.equal(op.label,label);
    state.visitedMenus.add(op.menuKey);
    task.sent();
  }
  read('统计');
  dispatch('历史');
  assert.equal(read('统计').items[0].alreadyDispatched,true);
  assert.equal(refs.size,0);
  assert.deepEqual(read('历史',true).selectionProgress.verified,[]);
  assert.equal(refs.size,0);
  assert.deepEqual(read('历史').selectionProgress.verified,['历史']);
  dispatch('统计');
  assert.equal(read('统计').selectionProgress.complete,true);
  assert.equal(refs.size,0);
});

test('a popup before the first observation cannot authorize underlying actions or bind the wrong window',()=>{
  const task=orderedViews(request,intent);
  for(const viewPatch of [{surface:'popup'},{visibleDialogTitles:['Alert']},{waitingFor:'controls'},
    {pane:{scrollDownRef:'1'},queryRef:'2'}]){
    const {view,refs}=sample(task,'统计',{target:'popup',viewPatch});
    assert.equal(refs.size,0);
    assert.equal(view.queryRef,undefined);
    assert.equal(view.pane?.scrollDownRef,undefined);
    assert.deepEqual(view.allowedActions,['observe']);
  }
  assert.deepEqual([...sample(task,'统计').refs.keys()],['1']);
});
