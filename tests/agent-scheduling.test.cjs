const test = require('node:test');
const assert = require('node:assert/strict');
const {AgentRuntime} = require('../electron/agent-runtime.cjs');

function fixture() {
  const database = {pendingBytes: 0, pressure: false};
  const runtime = new AgentRuntime({directory: 'unused', database, publish() {}});
  // Exercise admission without starting engines or writing to a profile.
  runtime.changed = () => {};
  runtime.publishRun = () => {};
  const launches = [];
  function enqueue(cwd) {
    const id = String(runtime.contexts.size);
    const run = {id, cwd, queued: true};
    const context = {run, async launch() { launches.push(id); }};
    runtime.contexts.set(id, context);
    runtime.pendingStarts.push(context);
    return context;
  }
  return {runtime, database, launches, enqueue};
}

test('admission fills worker slots without overlapping the same workspace and skips cancelled queued work', () => {
  const {runtime, launches, enqueue} = fixture();
  assert.equal(runtime.maxConcurrent, 2);
  const first = enqueue('A');
  const same = enqueue('A');
  const other = enqueue('B');
  const cancelled = enqueue('C');
  const next = enqueue('C');
  runtime.drain();
  assert.deepEqual(launches, [first.run.id, other.run.id]);
  assert.equal(same.run.queued, true);
  assert.equal(next.run.queued, true);

  cancelled.cancelled = true;
  other.done = true;
  runtime.drain();
  assert.deepEqual(launches, [first.run.id, other.run.id, next.run.id]);
  assert.ok(!runtime.pendingStarts.includes(cancelled));
  assert.ok(!cancelled.launched);
  assert.ok(!same.launched);

  first.done = true;
  runtime.drain();
  assert.deepEqual(launches, [first.run.id, other.run.id, next.run.id, same.run.id]);
  assert.equal(same.run.queued, false);
  assert.equal(runtime.pendingStarts.length, 0);
});

test('storage backpressure pauses admission and releases queued work after the low watermark', () => {
  const {runtime, database, launches, enqueue} = fixture();
  const first = enqueue('A');
  const second = enqueue('B');
  database.pendingBytes = 16 * 1024 * 1024;
  runtime.updateStoragePressure();
  runtime.drain();
  assert.equal(runtime.storagePressure, true);
  assert.deepEqual(launches, []);

  database.pendingBytes = 5 * 1024 * 1024;
  runtime.updateStoragePressure();
  assert.equal(runtime.storagePressure, true);
  assert.deepEqual(launches, []);

  database.pendingBytes = 4 * 1024 * 1024;
  runtime.updateStoragePressure();
  assert.equal(runtime.storagePressure, false);
  assert.deepEqual(launches, [first.run.id, second.run.id]);
  assert.equal(runtime.pendingStarts.length, 0);
});
