// Run once per variant with the same built dist/ and provider:
// node scripts/probes/deepseek-request-timing.cjs SOURCE_PROFILE/atelier.sqlite [APP_ROOT] > sample.json
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {DatabaseSync} = require('node:sqlite');
const {_electron, expect} = require('@playwright/test');

const turns = [
  ['simple', 'Read marker.txt in the current directory using one shell command. Return just the value you read.'],
  ['seed', 'Remember this reference ID: LAB-5943. Run "sleep 8 && cat marker.txt" in the shell once. The following synthetic records are for the next turn.\n' +
    Array.from({length: 160}, (_, i) => 'Reference row ' + i + ': spare offline benchmark sample.').join('\n') +
    '\nAfter the shell command finishes, report its output and LAB-5943.'],
  ['resume', 'Retrieve the reference ID from my prior request, and read second.txt using one shell command. Reply with the reference ID and the file value, in plain text.']
];

function readRows(file, sql) {
  const db = new DatabaseSync(file, {readOnly: true});
  try { return db.prepare(sql).all().map(row => JSON.parse(row.data)); }
  finally { db.close(); }
}

// Observe the first render frame with the response text in a laid-out article.
// Keep transient text in the isolated renderer only.
function observeReplies() {
  window.probePaints = [];
  const seen = new WeakMap();
  let scheduled = false;
  const observer = new MutationObserver(() => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      for (const element of document.querySelectorAll('[role=article][aria-label]')) {
        if (!['助手消息', 'Assistant message'].includes(element.getAttribute('aria-label'))) continue;
        const text = element.innerText.trim();
        if (!text || seen.get(element) === text || !element.getClientRects().length) continue;
        seen.set(element, text);
        window.probePaints.push({text, at: performance.timeOrigin + performance.now()});
      }
    });
  });
  observer.observe(document.body, {childList: true, subtree: true, characterData: true});
}

async function measure(app, page) {
  const stages = [];
  let runId;
  for (const [kind, prompt] of turns) {
    await app.evaluate((_, stage) => { global.probeStage = stage; }, kind);
    const submitted = await page.evaluate(async input => {
      const at = performance.timeOrigin + performance.now();
      const run = await window.desktop.startRun(input);
      return {at, id: run.id, turnId: run.messages.findLast(m => m.role === 'user' && !m.turnKey).id};
    }, {projectId: 'probe', runId, prompt});
    if (!runId) {
      await app.evaluate(({BrowserWindow}, id) => BrowserWindow.getAllWindows()[0].webContents.send(
        'extension:open-conversation', {kind: 'run', recordId: id}), submitted.id);
    }
    runId = submitted.id;
    const read = () => page.evaluate(id => window.desktop.getRunPage({id, limit: 100}), runId);
    const stage = {kind, at: submitted.at};
    const replies = [{stage, id: 'conversation:' + submitted.turnId}];
    stages.push(stage);
    if (kind === 'seed') {
      await expect.poll(async () => (await read()).tools.some(t => t.turnKey === submitted.turnId),
        {timeout: 90000, intervals: [90]}).toBe(true);
      await app.evaluate(() => { global.probeStage = 'followup'; });
      const followup = await page.evaluate(async input => {
        const at = performance.timeOrigin + performance.now();
        const receipt = await window.desktop.inputs.append(input);
        return {at, id: receipt.id};
      }, {runId, clientMutationId: randomUUID(), text: 'What is the current status? This is only a progress question. Keep the existing task unchanged.'});
      const question = {kind: 'followup', at: followup.at};
      stages.push(question);
      replies.push({stage: question, id: 'conversation:' + followup.id + ':' + submitted.turnId});
    }
    await expect.poll(async () => (await read()).status, {timeout: 100000, intervals: [100]}).toBe('completed');
    const {messages} = await read();
    stage.durationMs = messages.find(m => m.id === submitted.turnId).timing.durationMs;
    const final = messages.findLast(m => m.turnKey === submitted.turnId && m.role === 'assistant' && !m.kind && m.agentRole !== 'conversation');
    const markers = kind === 'resume' ? ['LAB-5943', 'VT-8324'] : kind === 'seed' ? ['QZ-4971', 'LAB-5943'] : ['QZ-4971'];
    stage.correct = markers.every(marker => final?.text.includes(marker));
    for (const reply of replies) {
      const text = messages.find(m => m.id === reply.id)?.text;
      assert.ok(text, 'Missing conversation-agent reply: ' + reply.stage.kind);
      reply.stage.display = await page.evaluate(({at, text}) => {
        const normalize = value => value.replace(/[^\p{L}\p{N}]/gu, '');
        return window.probePaints.find(p => p.at >= at && normalize(p.text) === normalize(text))?.at;
      }, {at: reply.stage.at, text});
      assert.ok(reply.stage.display, 'Missing renderer frame: ' + reply.stage.kind);
    }
  }
  return stages;
}

async function main() {
  const [, , source, root = path.resolve(__dirname, '../..')] = process.argv;
  assert.ok(source, 'Pass the path of an existing profile database containing the configured DeepSeek provider.');
  const appRoot = path.resolve(root);
  const [settings] = readRows(source, "SELECT data FROM settings WHERE key='providers'");
  const config = settings?.providers.find(p => p.name === 'DeepSeek');
  assert.ok(config, 'DeepSeek provider not configured');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'amble-deepseek-probe-'));
  const profile = path.join(dir, 'profile'), project = path.join(dir, 'fixture');
  let app;
  try {
    await fs.mkdir(profile);
    await fs.mkdir(project);
    await fs.writeFile(path.join(project, 'marker.txt'), 'QZ-4971');
    await fs.writeFile(path.join(project, 'second.txt'), 'VT-8324');
    const db = new (require(path.join(appRoot, 'electron/database.cjs')).Database)(profile);
    try { await db.call('writeSetting', {key: 'providers', value: {version: 2, defaultId: config.id, providers: [config]}}); }
    finally { await db.close(); }
    app = await _electron.launch({args: [path.join(__dirname, 'deepseek-request-timing-main.cjs'), '--user-data-dir=' + profile],
      env: {...process.env, PROBE_MODEL: config.model, PROBE_APP_ROOT: appRoot, ATELIER_DEV: '0'}});
    const page = await app.firstWindow();
    await page.waitForFunction(() => !!window.desktop);
    await page.evaluate(project => window.desktop.patchWorkspace({changes: [{kind: 'project', action: 'put', id: 'probe',
      expectedRevision: null, value: {id: 'probe', name: 'Probe', path: project, createdAt: new Date().toISOString()}}]}), project);
    await page.evaluate(() => sessionStorage.setItem('atelier.active-view.v1', JSON.stringify({page: 'home', projectId: 'probe', activeGroup: 'projects'})));
    await page.reload();
    await page.evaluate(observeReplies);
    const stages = await measure(app, page);
    const requests = await app.evaluate(() => global.probeRequests);
    const usage = readRows(path.join(profile, 'atelier.sqlite'), 'SELECT data FROM project_usage ORDER BY occurred')
      .map(({startedAt, origin, counts, status, quality}) => ({startedAt, origin, counts, status, quality}));
    console.log(JSON.stringify({model: config.model, stages, requests, usage}, null, 2));
  } finally {
    try { await app?.close(); } finally { await fs.rm(dir, {recursive: true, force: true, maxRetries: 4}); }
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
