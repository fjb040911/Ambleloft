const test=require('node:test');
const assert=require('node:assert/strict');
const {requestedTarget,matchTarget}=require('../core/computer-use/named-target.cjs');
test('user-specified identifiers take precedence over model guesses',()=>{
  assert.equal(requestedTarget('打开 Example Office，新建一个空白 Word 文档',['Example Office']),undefined);
  assert.equal(requestedTarget('用 Reader 连接已保存的 Atlas52，列出服务',['Reader']),'Atlas52');
  assert.equal(requestedTarget('连接到已保存的「工程 A」',['Reader']),'工程 A');
  assert.equal(requestedTarget('连接已保存的 Atlas52',['Reader'],'Other'),'Atlas52');
  assert.equal(requestedTarget('用 Browser 打开 Atlas52，然后阅读详情',['Browser'],'Terminal'),'Atlas52');
  assert.equal(requestedTarget('打开「工程 A」',['Reader']),'工程 A');
  assert.throws(()=>requestedTarget('阅读最近的文件',['Reader'],'Not in task'));
});
test('an OCR discrepancy needs independent corroboration at the same point and ambiguous rows stop',async()=>{
  const name='Atlas52',word={label:'Atls52',x:25,y:34},rows=[{x:1,y:10,w:120,h:50}];
  const run=(words,labels,crop)=>matchTarget(name,[],words,rows,async()=>({labels,crop}));
  assert.equal((await run([word],[name],name)).action,'listText');
  assert.equal(await run([word],['Another'],name),undefined);
  assert.equal(await run([word],[name],word.label),undefined);
  assert.equal(await run([word,{...word,y:45}],[name],name),undefined);
  assert.equal(await run([{label:'Terminal',x:25,y:34}],[],name),undefined);
});
test('a custom-drawn label can use two local visual readings when both window hit checks agree',async()=>{
  const word={label:'Atls52',x:20,y:25},name='Atlas52';
  const evidence={crop:name,labels:[],visualOnly:true,uniqueDetailLabel:true,hits:{mouseWindow:'target',accessibilityWindow:'target'}};
  const run=(extra,words=[word])=>matchTarget(name,[],words,[],async()=>({...evidence,...extra}));
  assert.deepEqual(await run({}),{action:'point',x:20,y:25});
  assert.deepEqual(await run({collectionItem:true}),{action:'openCollectionItem',x:20,y:25});
  assert.equal(await run({collectionItem:true,uniqueDetailLabel:false}),undefined);
  assert.equal(await run({collectionItem:true,labels:['Different']}),undefined);
  for(const override of [{uniqueDetailLabel:false},{labels:['Atlas53']},{visualOnly:false},{hits:{mouseWindow:'other',accessibilityWindow:'target'}},{crop:'Atls52'}])
    assert.equal(await run(override),undefined);
  assert.equal(await run({},[word,{...word,y:80}]),undefined);
});
test('only verified navigation reuses a named target grant',()=>{
  const {namedNavigationPolicy:policy}=require('../core/computer-use/named-target.cjs');
  for(const doubleClick of [false,true]){
    assert.equal(policy('openItem',{doubleClick}),'reuse');
    assert.equal(policy('point',{doubleClick}),'stop');
  }
  assert.equal(policy('listText',{listText:true}),'reuse');
  assert.equal(policy('listText',{listText:true,doubleClick:true}),'stop');
  assert.equal(policy('point',{pointNavigation:true}),'reuse');
  assert.equal(policy('click'),'approve');
  assert.equal(policy('click',{doubleClick:true}),'stop');
});
test('open binds a unique exact label to its own semantic control',async()=>{
  const name='Atlas52',word={label:name,x:25,y:34};
  const control={id:'6',label:name,action:'openItem'};
  const inspect=async()=>({labels:[name],crop:name,controlID:'6'});
  assert.deepEqual(await matchTarget(name,[control],[word],[],inspect),{action:'openItem',id:'6'});
  assert.equal(await matchTarget(name,[{...control,id:'7'}],[word],[],inspect),undefined);
  assert.equal(await matchTarget(name,[control,{...control,id:'7'}],[word],[],inspect),undefined);
});

test('coincident names expose both roles and only bind the locally verified collection member',async()=>{
  const words=[{label:'Atlas52',x:12,y:15},{label:'Atlas52',x:12,y:185}];
  const candidates=[];
  const inspect=async word=>({labels:['Atlas52'],crop:'Atlas52',localMatch:true,role:'AXStaticText',
    ancestry:[word.y===15?'AXTabGroup':'AXList'],collectionItem:word.y===185,
    hits:{mouseWindow:'target',accessibilityWindow:'target'}});
  assert.equal(await matchTarget('Atlas52',[],words,[],inspect,candidates),undefined);
  assert.deepEqual(candidates.map(c=>[c.ancestry,c.op?.action]),[[['AXTabGroup'],undefined],[['AXList'],'openCollectionItem']]);
  const covered=[];
  await matchTarget('Atlas52',[],words,[],async word=>({...await inspect(word),hits:{mouseWindow:'other',accessibilityWindow:'target'}}),covered);
  assert.ok(covered.every(c=>!c.op));
});
