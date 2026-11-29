// Opt-in live integration test. All projects are generated read-only fixtures.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {setTimeout: delay} = require('node:timers/promises');
const {monitorEventLoopDelay} = require('node:perf_hooks');
const {Database} = require('../electron/database.cjs');
const {AgentRuntime} = require('../electron/agent-runtime.cjs');
const {createStore} = require('../electron/store.cjs');
const {ChatInputs} = require('../core/forms/chat-inputs.cjs');
const {createProviderStore} = require('../electron/provider.cjs');

const terminal = new Set(['completed', 'failed', 'interrupted']);
const readMarker = 'Get-Content -LiteralPath .\\marker.txt -Raw';
const readSecond = 'Get-Content -LiteralPath .\\second.txt -Raw';
const delayedRead = `Start-Sleep -Seconds 8; ${readMarker}`;
const safeRead = /^Get-Content (?:-Raw )?(?:(?:-LiteralPath|-Path) )?(?:\.\\)?(?:marker|second)\.txt(?: -Raw)?$/i;
const log = value => console.log(JSON.stringify(value));

async function until(predicate, label, timeoutMs = 360000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await predicate();
    if (value) return value;
    await delay(100);
  }
  throw Error(`Timed out: ${label}`);
}

function summarize(run, marker) {
  const root = run.messages.findLast(m => m.role === 'user' && !m.turnKey);
  const final = run.messages.findLast(m => m.role === 'assistant' && m.agentRole !== 'conversation' && (m.phase === 'final_answer' || !m.kind));
  return {
    status: run.status, correct: !!final?.text?.includes(marker),
    tools: run.tools.length,
    commandCompleted: run.tools.some(t => t.type === 'commandExecution' && t.status === 'completed'),
    nativeCompleted: run.tools.filter(t => t.type === 'analysis' && t.status === 'completed').length,
    durationMs: root?.timing?.durationMs,
    firstResponseMs: root?.timing?.firstResponseMs,
    firstToolMs: root?.timing?.firstToolMs,
  };
}

function distribution(rows, field) {
  const values = rows.map(row => row[field]).sort((a, b) => a - b);
  assert.ok(values.every(Number.isFinite), `Missing timing: ${field}`);
  return {p50: values[Math.ceil(values.length * 0.5) - 1], p95: values[Math.ceil(values.length * 0.95) - 1]};
}

function observeProvider(key, requests) {
  const originalFetch = global.fetch;
  global.fetch = async (input, options) => {
    const url = new URL(typeof input === 'string' ? input : input.url || input);
    if (url.hostname !== 'api.deepseek.com') return originalFetch(input, options);
    let body = {};
    try { body = JSON.parse(options?.body || '{}'); } catch {}
    const row = {stream: body.stream === true, format: body.response_format?.type};
    const started = performance.now();
    requests.push(row);
    try {
      const response = await originalFetch(input, options);
      row.status = response.status;
      row.headersMs = Math.round(performance.now() - started);
      if (!response.ok) {
        try {
          const error = (await response.clone().json()).error;
          const message = String(error?.message || '').replaceAll(key, '[redacted]');
          row.formatNegotiation = row.status === 400 && !row.stream && row.format === 'json_schema' && /response_format.*(?:unavailable|unsupported|not supported)/i.test(message);
        } catch { row.formatNegotiation = false; }
        log({scenario: 'provider-response', ...row});
      }
      return response;
    } catch (error) {
      row.error = error.name;
      throw error;
    }
  };
  return () => { global.fetch = originalFetch; };
}

function approveFixtureRead(runtime, context, approval, shell, projectPaths) {
  let detail = {};
  try { detail = JSON.parse(approval.detail); } catch {}
  const command = String(detail.command || '').replace(/\\\\/g, '\\');
  const match = command.match(/^"([^"]+)" (?:-NoProfile )?-Command "([^"]+)"$/i);
  const normalize = value => path.resolve(value).toLowerCase();
  const sameProject = typeof detail.cwd === 'string' && projectPaths.has(normalize(context.run.cwd)) && normalize(detail.cwd) === normalize(context.run.cwd);
  const allowed = approval.method === 'item/commandExecution/requestApproval' && match && normalize(match[1]) === normalize(shell) && sameProject && (safeRead.test(match[2]) || match[2] === delayedRead);
  log({scenario: 'approval', allowed: !!allowed, method: approval.method});
  runtime.approve({runId: context.run.id, approvalId: approval.id, decision: allowed ? 'accept' : 'decline'});
  return !!allowed;
}

async function main(scenario, count, key, shell) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'amble-deepseek-stress-'));
  const database = new Database(directory);
  const workspace = createStore(directory, database);
  const projects = [];
  const requests = [], violations = new Set(), decisions = new Set(), approvedRuns = new Set();
  const restoreFetch = observeProvider(key, requests);
  const loop = monitorEventLoopDelay({resolution: 20});
  loop.enable();
  let runtime, queue, timer;
  let activePeak = 0, queuePeak = 0, pendingBytesPeak = 0, approvalsAccepted = 0;
  try {
    for (const id of ['A', 'B', 'C']) {
      const cwd = path.join(directory, 'fixture-' + id);
      await fs.mkdir(cwd);
      projects.push({id, name: 'Synthetic ' + id, path: cwd, createdAt: new Date().toISOString()});
      await fs.writeFile(path.join(cwd, 'marker.txt'), `MARKER-${id}-8127`);
      await fs.writeFile(path.join(cwd, 'second.txt'), `SECOND-${id}-9642`);
    }
    await workspace.patch({changes: projects.map(value => ({kind: 'project', action: 'put', id: value.id, expectedRevision: null, value}))});
    // The actual provider store persists capability negotiation. Only an opaque
    // fixture token is saved on disk; the API key is held in memory.
    const token = Buffer.from(randomUUID());
    const provider = createProviderStore(directory, {
      isEncryptionAvailable: () => true,
      encryptString: () => token,
      decryptString: value => { assert.ok(value.equals(token)); return key; },
    }, database);
    const model = 'deepseek-flash';
    await provider.save({name: 'DeepSeek', model, models: [model], baseUrl: 'https://api.deepseek.com/v1', protocol: 'chat', apiKey: key, reasoningSummary: true});
    runtime = new AgentRuntime({directory, database, workspace, provider, publish() {}});
    queue = new ChatInputs({database, runtime, publish() {}});
    runtime.chatInputs = queue;
    await runtime.init();
    await queue.initialize();
    const projectPaths = new Set(projects.map(project => path.resolve(project.path).toLowerCase()));
    timer = setInterval(() => {
      const running = [...runtime.contexts.values()].filter(c => c.launched && !c.done && c.run);
      activePeak = Math.max(activePeak, running.length);
      queuePeak = Math.max(queuePeak, runtime.pendingStarts.length);
      pendingBytesPeak = Math.max(pendingBytesPeak, database.pendingBytes);
      if (running.length > runtime.maxConcurrent) violations.add('worker limit exceeded');
      if (new Set(running.map(c => c.run.cwd)).size !== running.length) violations.add('same directory overlap');
      for (const context of runtime.contexts.values()) {
        for (const approval of context.run?.approvals || []) {
          const identifier = context.run.id + ':' + approval.id;
          if (decisions.has(identifier)) continue;
          decisions.add(identifier);
          try {
            if (approveFixtureRead(runtime, context, approval, shell, projectPaths)) {
              approvedRuns.add(context.run.id);
              approvalsAccepted++;
            } else violations.add('unexpected approval');
          } catch { violations.add('approval failed'); }
        }
      }
    }, 25);
    timer.unref();

    const prompt = `Use the local shell tool with this exact PowerShell command: ${readMarker}. Read only this fixture file; do not write files, access the network, read other directories, or delegate. Return the exact marker value as your final answer.`;
    const findRun = id => runtime.runs.find(run => run.id === id);
    const start = async (projectId, text = prompt) => (await runtime.start({projectId, prompt: text, permission: 'default'}, {userAuthored: true})).id;
    const waitRun = async id => {
      await until(() => ![...runtime.contexts.values()].some(c => c.run?.id === id) && terminal.has(findRun(id)?.status), 'task completion');
      return findRun(id);
    };

    if (scenario !== 'followup') {
      if (scenario !== 'cold') {
        const smoke = summarize(await waitRun(await start('A')), 'MARKER-A-8127');
        log({scenario: 'smoke', ...smoke});
        assert.equal(smoke.status, 'completed');
        assert.ok(smoke.correct && smoke.commandCompleted);
      }

      const projectIds = Array.from({length: count}, (_, i) => ['A', 'A', 'B', 'B', 'C', 'C', 'A', 'B'][i % 8]);
      const started = await Promise.all(projectIds.map(id => start(id)));
      const queued = await until(() => runtime.pendingStarts.find(c => started.includes(c.run?.id) && !c.launched), 'queued task', 60000);
      const cancelled = queued.run.id;
      await runtime.stop(cancelled);
      const complete = await Promise.all(started.map(waitRun));
      const successful = [];
      for (const [index, run] of complete.entries()) {
        const result = summarize(run, `MARKER-${projectIds[index]}-8127`);
        const expected = run.id === cancelled ? 'interrupted' : 'completed';
        log({scenario: 'burst', index, project: projectIds[index], expected, ...result});
        assert.equal(result.status, expected);
        if (expected === 'completed') {
          assert.ok(result.correct && result.commandCompleted);
          successful.push(result);
        } else assert.equal(result.tools, 0, 'queued cancellation must not launch a tool');
      }
      assert.equal(activePeak, Math.min(runtime.maxConcurrent, new Set(projectIds).size));
      assert.ok(queuePeak > 0);
      log({scenario: 'burst-performance', completed: successful.length, firstResponseMs: distribution(successful, 'firstResponseMs'), firstToolMs: distribution(successful, 'firstToolMs'), durationMs: distribution(successful, 'durationMs')});

      const nativePrompt = `In this temporary project, explicitly delegate two independent read-only tasks to two native subagents concurrently: the first runs exactly ${readMarker}, and the second runs exactly ${readSecond}. Wait for both results, then close the finished subagents and report both exact values. Verify from the children’s reported results; do not run extra commands, modify files or contact the network.`;
      const nativeRun = await waitRun(await start('C', nativePrompt));
      const native = summarize(nativeRun, 'MARKER-C-8127');
      const second = summarize(nativeRun, 'SECOND-C-9642');
      log({scenario: 'native-delegation', ...native, secondCorrect: second.correct});
      assert.equal(native.status, 'completed');
      assert.ok(native.correct && second.correct);
      assert.equal(native.nativeCompleted, 2, 'both native subagents must complete');
    }

    if (scenario !== 'burst') {
      const id = await start('A', `Run exactly this PowerShell command in the current temporary project: ${delayedRead}. Return the exact marker after the command finishes. Do not change files, delegate, use network or read other files.`);
      await until(() => approvedRuns.has(id), 'delayed read approved', 60000);
      const asked = performance.now();
      const receipt = await queue.append({runId: id, clientMutationId: randomUUID(), text: 'What is the current progress? This is only a status question. Keep the original task and command unchanged.'});
      await until(async () => (await queue.get(receipt.id)).state === 'delivered', 'status answer delivered', 60000);
      const followupMs = Math.round(performance.now() - asked);
      const run = await waitRun(id);
      const result = summarize(run, 'MARKER-A-8127');
      assert.equal(result.status, 'completed');
      assert.ok(result.correct && result.commandCompleted);
      assert.equal(run.tools.filter(t => t.type === 'commandExecution').length, 1);
      assert.ok(run.messages.some(m => m.agentRole === 'conversation' && m.id?.includes(receipt.id)), 'missing live follow-up response');
      log({scenario: 'active-followup', followupMs, ...result});
    }

    assert.deepEqual([...violations], []);
    assert.ok(requests.some(row => row.stream && row.status === 200), 'no successful real streaming request');
    assert.deepEqual(requests.filter(row => row.status !== 200 && !row.formatNegotiation), [], 'unexpected provider error');
    await runtime.flushPendingWrites();
    for (const run of runtime.runs) {
      const disk = await database.call('readRun', {id: run.id});
      assert.equal(disk.status, run.status);
      assert.deepEqual(disk.messages.map(m => [m.id, m.text]), run.messages.map(m => [m.id, m.text]));
      assert.deepEqual(disk.tools.map(t => [t.id, t.status, t.type]), run.tools.map(t => [t.id, t.status, t.type]));
    }
    for (const project of projects) {
      assert.equal(await fs.readFile(path.join(project.path, 'marker.txt'), 'utf8'), `MARKER-${project.id}-8127`);
      assert.equal(await fs.readFile(path.join(project.path, 'second.txt'), 'utf8'), `SECOND-${project.id}-9642`);
      assert.deepEqual((await fs.readdir(project.path)).sort(), ['marker.txt', 'second.txt']);
    }
    assert.equal(runtime.pendingRecords.size, 0);
    assert.equal(runtime.dirtyRuns.size, 0);
    assert.equal(runtime.contexts.size, 0);
    log({result: 'PASS', scenario, model, workerLimit: runtime.maxConcurrent, activePeak, queuePeak, pendingBytesPeak, approvalsAccepted,
      eventLoopP95Ms: Math.round(loop.percentile(95) / 1e6), requests: requests.length,
      streamRequests: requests.filter(row => row.stream).length,
      httpStatuses: requests.reduce((counts, row) => { const status = row.status || row.error; counts[status] = (counts[status] || 0) + 1; return counts; }, {}),
      formatNegotiations: requests.filter(row => row.formatNegotiation).length});
  } finally {
    clearInterval(timer);
    loop.disable();
    try {
      if (runtime) await runtime.shutdown();
      else if (queue) await queue.shutdown();
    } finally {
      try { await database.close(); } finally {
        restoreFetch();
        await fs.rm(directory, {recursive: true, force: true, maxRetries: 8, retryDelay: 100});
      }
    }
  }
}

const scenario = process.argv[2] || 'all';
const count = Number(process.argv[3] || 8);
if (scenario === '--help') {
  console.log('Usage: node scripts/test-agent-deepseek.cjs [all|cold|burst|followup] [4-24 tasks]');
} else {
  const key = process.env.AMBLE_DEEPSEEK_TEST_KEY;
  delete process.env.AMBLE_DEEPSEEK_TEST_KEY;
  const shell = process.env.AMBLE_TEST_PWSH;
  assert.ok(['all', 'cold', 'burst', 'followup'].includes(scenario), 'Unknown test scenario');
  assert.ok(Number.isSafeInteger(count) && count >= 4 && count <= 24, 'Task count must be 4–24');
  assert.equal(process.platform, 'win32', 'This live tool fixture uses Windows PowerShell');
  assert.ok(key && shell && path.isAbsolute(shell), 'Set AMBLE_DEEPSEEK_TEST_KEY and AMBLE_TEST_PWSH');
  main(scenario, count, key, shell).catch(error => {
    console.error(String(error.message).replaceAll(key, '[redacted]'));
    process.exitCode = 1;
  });
}
