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
  const abort=new AbortController();
  const request=()=>require('../core/computer-use/chat-task.cjs').requestApproval({changed:run=>events.push(run.status)},context,{focus(){}},abort.signal,{method:'computerUse/app/requestApproval',detail:{reason:'读取授权窗口'}});
  return {context,abort,events,win,request};
}
test('pending approval reveals its own chat and closing the window cancels it',async()=>{
  const f=fixture(),pending=f.request();
  assert.deepEqual(f.events,['waiting','open run1','restore','show','focus']);
  f.win.emit('closed');
  await assert.rejects(pending,{code:'CANCELLED'});
  assert.equal(f.context.run.approvals.length,0);
});
test('cancelling a pending request clears the approval',async()=>{
  const f=fixture(),pending=f.request();
  f.abort.abort();
  await assert.rejects(pending);
  assert.equal(f.context.desktopApprovals.size,0);
});
test('ordinary desktop tools require a bound application and the current model',async()=>{
  const f=fixture(),task=createChatTask({},f.context,{});
  assert.deepEqual(task.tools.map(t=>t.name),['computer_use_open_app','computer_use_app_window']);
  const observe=()=>task.call('computer_use_app_window',{action:'observe'},f.abort.signal);
  await assert.rejects(observe(),e=>e.code==='WINDOW_NOT_BOUND' && e.desktop.evidence.stage==='unbound' && e.desktop.currentDispatch==='notDispatched');
  f.context.config={};
  await assert.rejects(observe(),/已停止/);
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

test('old settings grants migrate only when the signed application and original provider match',t=>{
  const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
  const {AppGrants}=require('../core/computer-use/app-grants.cjs');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'grant-migration-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const store=new AppGrants(dir),app={id:'reader',path:'/Applications/Reader.app',hash:'abc'};
  const model={id:'provider',model:'reader',baseUrl:'https://example.invalid'};
  const old=store.legacySettingsKey(app,model);
  store.save(old,'Reader','本地聊天 · reader');
  store.migrateSettings({...app,hash:'other'},[model]);
  store.migrateSettings(app,[{...model,id:'other'}]);
  assert.equal(store.list()[0].key,old);
  store.migrateSettings(app,[model]);
  const key=store.settingsKey(app);
  assert.deepEqual(store.list(),[{key,name:'Reader',scope:'本地聊天',appPath:app.path}]);
  store.revoke(key);
  store.migrateSettings(app,[model]);
  assert.deepEqual(store.list(),[]);
});

test('explicit desktop approval denial is distinguishable from cancellation',async()=>{
  const f=fixture(), pending=f.request();
  const finish=[...f.context.desktopApprovals.values()][0];
  finish(false);
  await assert.rejects(pending,{code:'APPROVAL_DENIED'});
  assert.equal(f.context.desktopApprovals.size,0);
});
