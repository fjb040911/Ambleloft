const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {EasyedaBridge,prepare}=require('../electron/extensions/easyeda-bridge.cjs');

test('a corrupt release is never promoted, and a failed download can be retried',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'eda-cache-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  if(!['darwin-arm64','darwin-x64','linux-x64','linux-arm64','win32-x64'].includes(process.platform+'-'+process.arch))return t.skip('no release binary');
  const signal=new AbortController().signal;
  const cache=path.join(root,'easyeda-runtime','v1.22.0');
  await assert.rejects(prepare(root,async()=>new Response('not a release'),signal),/INTEGRITY/);
  assert.deepEqual(await fs.readdir(cache),[]);
  await assert.rejects(prepare(root,async()=>new Response(null,{status:503}),signal),/HTTP 503/);
  assert.deepEqual(await fs.readdir(cache),[]);
});

test('parallel callers share one start; stopping an owned bridge aborts in-flight preparation',async()=>{
  const bridge=new EasyedaBridge('');
  let started=0;
  bridge.start=async signal=>{started++;await new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true}));};
  const initial=bridge.ensure();
  assert.equal(initial,bridge.ensure());
  bridge.stop();
  await assert.rejects(initial,/cancelled/);
  bridge.start=async()=>{started++;};
  await bridge.ensure();
  assert.equal(started,2);
});

test('a settings probe cannot target a port outside the editor bridge range',async()=>{
  const bridge=new EasyedaBridge('');
  await assert.rejects(bridge.verify({port:443,windowId:'window'}),/INVALID_PORT/);
});
