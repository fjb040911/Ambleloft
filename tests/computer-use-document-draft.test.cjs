'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {draftScope,prose,wantsDraft,compareLines}=require('../core/computer-use/document-draft.cjs');
const {desktopIntent}=require('../core/computer-use/desktop-intent.cjs');
const {requestedTarget}=require('../core/computer-use/named-target.cjs');

const prompt='打开abc，新建一个word文档，文档内容写一篇短文';
test('only a unique authorized acronym is a launch alias, never an item prefix',async()=>{
  for(const appPath of ['/Applications/Editor.app','C:\\Tools\\Editor.exe']){
    const list=[{scope:'本地聊天',appPath,name:'ABC Office',key:'first'}];
    const resolve=text=>desktopIntent(text,{list:()=>list,read:()=>({revision:'a'})},async()=>undefined);
    const app=await resolve(prompt);
    assert.equal(app.alias,'abc');
    assert.equal(requestedTarget(prompt,app.aliases),undefined);
    assert.equal(requestedTarget('打开abc，选择 abc.42',app.aliases),'abc.42');
    assert.equal(await resolve('打开ab，新建文档'),undefined);
    list.push({...list[0],name:'ABC Writer',key:'second'});
    assert.equal(await resolve(prompt),undefined);
  }
});
test('drafts require explicit composition, a new focused blank editor and a single dispatch',()=>{
  for(const s of ['新建一个文档','新建文档，不要写正文','新建文档，在搜索框输入名字'])assert.equal(wantsDraft(s,'text'),false);
  assert.equal(wantsDraft(prompt,'sheet'),false);
  assert.equal(wantsDraft('打开写字板，新建文档','text'),false);
  assert.equal(wantsDraft('Create a text document, then write an introduction','text'),true);
  for(const s of ['','\n','a\r','a\t','\x1b','\u202e','a'.repeat(2001)])assert.throws(()=>prose(s));
  const home={id:1,pid:15,name:'Home',focused:true},editor={...home,name:'Untitled 2'};
  const scope=draftScope(prompt,'text');
  assert.equal(scope.offer(editor,[editor],true),false);
  const prior={...editor,id:3,focused:false};
  scope.created(home,[home,prior]);
  for(const w of [{...prior,focused:true},{...editor,hasSheet:true},{...editor,foreground:false},{...editor,name:'existing.docx'}])
    assert.equal(scope.offer(w,[w],true),false);
  assert.equal(scope.offer(editor,[editor],false),false);
  assert.equal(scope.offer(editor,[editor,home],true),false);
  assert.equal(scope.offer(editor,[editor],true),true);
  scope.consume(editor,'one\ntwo');
  assert.throws(()=>scope.consume(editor,'again'));
  scope.created(home,[home]);
  assert.equal(scope.offer(editor,[editor],true),false);
  for(const cancel of [s=>s.invalidate(),s=>s.track(home),s=>s.track({...editor,pid:600})]){
    const s=draftScope(prompt,'text');
    s.created(home,[home]);
    assert.ok(s.offer(editor,[editor],true));
    cancel(s);
    assert.throws(()=>s.consume(editor,'again'));
  }
});
test('one independent reading must match every nonempty line including punctuation',()=>{
  const body='甲，\n\n乙。',readings=[['甲，','丙。'],['甲','乙。']];
  assert.equal(compareLines(body,readings).matched,false);
  assert.deepEqual(compareLines(body,[['丙'],['甲，','乙.']]).uncertain,[2]);
  assert.equal(compareLines('A·B',[['A•B']]).matched,false);
  assert.equal(compareLines(body,[['甲，乙。']]).matched,false);
  readings.push(['甲 ，','乙。']);
  assert.equal(compareLines(body,readings).reading,3);
});
