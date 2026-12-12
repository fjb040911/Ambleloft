const {test} = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const {PassThrough, Writable} = require('node:stream');
const {setTimeout: delay} = require('node:timers/promises');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const owned = require('../electron/owned-process.cjs');
const {AgentRuntime} = require('../electron/agent-runtime.cjs');
const {CodexRPC} = require('../electron/codex-rpc.cjs');
const {initializeInOrder} = require('../electron/engine-initialization.cjs');

async function until(condition) {
  const deadline = Date.now() + 4000;
  while (!condition()) {
    assert.ok(Date.now() < deadline, 'engine did not reach expected state');
    await delay(5);
  }
}

// Exercise the real RPC reader, writer, timers, home queue and task entry point.
// Only the OS process is substituted, to control late responses and exit ordering.
async function fixture(t, respond, {terminate = child => child.kill(), beforeInitialize} = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'amble-startup-'));
  const children = [], methods = [], clients = [];
  t.mock.method(owned, 'spawnOwnedProcess', () => {
    const index = children.length;
    const child = new EventEmitter();
    child.exitCode = child.signalCode = null;
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new Writable({write(data, encoding, done) {
      const {method, id} = JSON.parse(data.toString());
      methods.push(method);
      if (id && respond(index, method)) {
        const result = {thread:{id:'thread'},turn:{id:'turn'}};
        queueMicrotask(() => child.stdout.write(JSON.stringify({id,result})+'\n'));
      }
      done();
    }});
    child.kill = () => {
      child.exitCode = 1;
      child.emit('exit', 1);
    };
    children.push(child);
    return child;
  });
  t.mock.method(owned, 'stopOwnedProcess', async child => terminate(child));
  const runtime = new AgentRuntime({
    directory, publish(){}, workspace:{read:async()=>({projects:[],tasks:[]})},
    provider:{secret:async()=>({id:'test',model:'fixture',baseUrl:'http://localhost/v1',executable:process.execPath})},
    rpcFactory(options) {
      beforeInitialize?.(options.home);
      const rpc = new CodexRPC(options);
      const call = rpc.call.bind(rpc);
      rpc.call = (method, params) => call(method, params, 80);
      clients.push(rpc);
      return rpc;
    },
  });
  await runtime.init();
  t.after(async () => {
    await runtime.shutdown();
    await fs.rm(directory,{recursive:true,force:true});
  });
  const {id} = await runtime.start({prompt:'Run once'});
  const run = runtime.runs.find(item => item.id===id);
  return {runtime, run, clients, children, methods};
}

test('waiting for the same engine home does not consume the handshake timeout', async t => {
  const gate = Promise.withResolvers();
  const f = await fixture(t, () => true, {
    beforeInitialize: home => initializeInOrder(home, () => gate.promise),
  });
  try {
    await until(() => f.clients[0]?.initializing);
    await delay(140);
    assert.equal(f.children.length, 0);
    assert.equal(f.clients.length, 1);
    assert.equal(f.clients[0].closed, false);
  } finally {
    gate.resolve();
  }
  await until(() => f.run.turnId);
  assert.deepEqual(f.methods,['initialize','initialized','thread/start','turn/start']);
});

test('a stalled handshake releases its process before retrying, with one task dispatch', async t => {
  const exit = Promise.withResolvers();
  const f = await fixture(t, index => index===1, {terminate: async child => {
    if (child===f.children[0]) await exit.promise;
    child.kill();
  }});
  try {
    await until(() => f.clients[0]?.closed);
    assert.equal(f.children.length, 1);
  } finally {
    exit.resolve();
  }
  await until(() => f.run.turnId);
  assert.equal(f.children[0].stdout.destroyed,true);
  assert.equal(f.children[0].exitCode,1);
  assert.deepEqual(f.methods,['initialize','initialize','initialized','thread/start','turn/start']);
  assert.equal(f.run.retrying,false);
  assert.equal(f.run.error,'');
  assert.equal(f.run.messages.filter(m => m.role==='user').length,1);
  f.clients[0].options.exit(Error('late exit'));
  assert.equal(f.run.status,'running');
});

test('two stalled handshakes fail once without sending a task', async t => {
  const f = await fixture(t, () => false);
  await until(() => f.run.status==='failed');
  assert.deepEqual(f.methods,['initialize','initialize']);
  assert.ok(f.children.every(child => child.exitCode!==null));
  assert.match(f.run.error,/引擎请求超时：initialize/);
  assert.equal(f.run.retrying,false);
});

test('stop during teardown prevents a second launch', async t => {
  const exit = Promise.withResolvers();
  const f = await fixture(t, () => false, {terminate: async child => {await exit.promise;child.kill();}});
  try {
    await until(() => f.clients[0]?.closed);
    await f.runtime.stop(f.run.id);
  } finally {
    exit.resolve();
  }
  await assert.rejects(f.clients[0].initializing);
  assert.deepEqual(f.methods,['initialize']);
  assert.equal(f.run.status,'interrupted');
});

test('a timeout after turn dispatch never replays the turn', async t => {
  const f = await fixture(t, (_,method) => method!=='turn/start');
  await until(() => f.run.status==='failed');
  assert.deepEqual(f.methods,['initialize','initialized','thread/start','turn/start']);
  assert.match(f.run.error,/turn\/start/);
});

test('a resumed conversation retries only the handshake and keeps the original thread', async t => {
  const f = await fixture(t, index => index!==1);
  await until(() => f.run.turnId);
  const context = [...f.runtime.contexts.values()][0];
  await f.runtime.finish(context,'completed');
  const id = f.run.id;
  await f.runtime.start({runId:id, prompt:'Continue once'});
  await until(() => f.run.turnId && f.children.length===3);
  assert.deepEqual(f.methods,[
    'initialize','initialized','thread/start','turn/start',
    'initialize','initialize','initialized','thread/resume','turn/start',
  ]);
  assert.equal(f.run.threadId,'thread');
  assert.deepEqual(f.run.messages.filter(m => m.role==='user').map(m => m.text),['Run once','Continue once']);
});

test('an unconfirmed cleanup prevents a replacement process', async t => {
  const f = await fixture(t, () => false, {terminate: child => {
    child.kill();
    throw Object.assign(Error('Windows job cleanup failed'),{code:'ENGINE_TREE_CLEANUP_FAILED'});
  }});
  await until(() => f.run.status==='failed' && f.runtime.engineCleanupError);
  assert.deepEqual(f.methods,['initialize']);
  assert.equal(f.runtime.engineCleanupError.code,'ENGINE_TREE_CLEANUP_FAILED');
  // The shutdown hook must report the cleanup error, even after the task ended.
  await assert.rejects(f.runtime.shutdown(),{code:'ENGINE_TREE_CLEANUP_FAILED'});
  f.runtime.engineCleanupError=undefined;
});
