const test=require('node:test');
const assert=require('node:assert/strict');
const {createChatTask}=require('../core/computer-use/chat-task.cjs');

function fixture(){
  const events=[];
  const win=Object.assign(new (require('node:events').EventEmitter)(),{
    webContents:{isDestroyed:()=>false,send:(_channel,ref)=>events.push('open '+ref.recordId)},
    isDestroyed:()=>false,isMinimized:()=>true,restore:()=>events.push('restore'),
    show:()=>events.push('show'),focus:()=>events.push('focus')
  });
  const context={owner:{window:win},run:{id:'run1',approvals:[],status:'running'},config:{}};
  const task=createChatTask({changed:run=>events.push(run.status)},context,{focus(){}});
  const abort=new AbortController();
  return {context,abort,events,win,request:(args={app:'Termius',target:'server1',command:'df -h'})=>task.call('computer_use_request_task',args,abort.signal),
    observe:()=>task.call('computer_use_task_action',{action:'observe'},abort.signal)};
}
test('scope is checked before a card or window is opened',async()=>{
  const f=fixture();
  await assert.rejects(f.observe(),/请先申请/);
  await assert.rejects(f.request({app:'Termius',target:'server1',command:'pwd'}),/不支持/);
  assert.equal(f.context.run.approvals.length,0);
});
test('pending approval reveals its own chat and restored window; window close cancels it',async()=>{
  const f=fixture(),pending=f.request();
  assert.deepEqual(f.events,['waiting','open run1','restore','show','focus']);
  f.win.emit('closed');
  await assert.rejects(pending,/未获授权/);
  assert.equal(f.context.desktopApprovals.size,0);
  assert.equal(f.context.run.approvals.length,0);
});
test('refusal consumes this turn’s request and grants no window access',async()=>{
  const f=fixture(),pending=f.request();
  const [card]=f.context.run.approvals;
  assert.match(JSON.parse(card.detail).reason,/server1/);
  await assert.rejects(f.observe(),/正在执行/);
  f.context.desktopApprovals.get(card.id)(false);
  await assert.rejects(pending,/未获授权/);
  await assert.rejects(f.request(),/已申请过/);
  await assert.rejects(f.observe(),/请先申请/);
});
test('cancel removes a pending card and revokes capability',async()=>{
  const f=fixture(),pending=f.request();
  f.abort.abort();
  await assert.rejects(pending);
  assert.equal(f.context.run.approvals.length,0);
  await assert.rejects(f.observe());
});
test('accepted scope is bound to the current model and turn',async()=>{
  const f=fixture(),pending=f.request();
  f.context.desktopApprovals.get(f.context.run.approvals[0].id)(true);
  assert.equal((await pending).maxSubmissions,1);
  assert.equal(f.context.run.approvals.length,0);
  f.context.config={};
  await assert.rejects(f.observe(),/已停止/);
});

test('remembered window read grants survive restart and are scoped and revocable', t=>{
  const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
  const {AppGrants}=require('../core/computer-use/app-grants.cjs');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'app-grants-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const grants=new AppGrants(dir),app={id:'org.example.reader',path:'/Applications/Example.app',hash:'abc'};
  const model={id:'p',baseUrl:'https://model.invalid',model:'example'};
  const key=grants.key(app,'project',model);
  assert.equal(grants.read(key),null);
  const saved=grants.save(key,'Example');
  assert.equal(new AppGrants(dir).read(key).revision,saved.revision);
  for(const other of [grants.key(app,'other',model),grants.key({...app,hash:'def'},'project',model),grants.key(app,'project',{...model,baseUrl:'https://other.invalid'})])assert.equal(grants.read(other),null);
  grants.revoke(key);
  assert.equal(grants.read(key),null);
  assert.notEqual(grants.save(key,'Example').revision,saved.revision);
  assert.throws(()=>grants.revoke('../wrong'));
});
