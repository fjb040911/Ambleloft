// Live macOS desktop acceptance. Requires a saved vision-capable DeepSeek2 provider,
// a connected/trusted SSH project and macOS Accessibility for the test runner.
// Override the profile location or project with ATELIER_TEST_PROFILE / ATELIER_TEST_SSH_PROJECT.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { _electron, expect } from '@playwright/test';
import storage from '../electron/database.cjs';

assert.equal(process.platform, 'darwin', 'This native picker test requires an interactive macOS desktop');
const exec = promisify(execFile);
const fixture = name => path.join(import.meta.dirname, 'fixtures', name);
const root = await mkdtemp('/tmp/amble-attachment-');
const profile = path.join(root, 'profile');
const directory = '.amble-regression-' + randomUUID();
const projectName = process.env.ATELIER_TEST_SSH_PROJECT || 'home_agent';
const binary = path.join(root, 'input');
let app, remote, created, runId, page;

async function seedProfile() {
  const source = process.env.ATELIER_TEST_PROFILE || path.join(homedir(), 'Library/Application Support/Atelier');
  const sourceDb = new DatabaseSync(path.join(source, 'atelier.sqlite'), { readOnly: true });
  const db = new storage.Database(profile);
  try {
    const setting = key => JSON.parse(sourceDb.prepare('SELECT data FROM settings WHERE key=?').get(key).data);
    const provider = setting('providers').providers.find(p => p.name.toLowerCase() === 'deepseek2');
    const project = sourceDb.prepare('SELECT data FROM projects').all().map(row => JSON.parse(row.data))
      .find(p => p.type === 'ssh' && p.name === projectName);
    assert.ok(provider && project, 'Missing DeepSeek2 or saved SSH project: ' + projectName);
    const connection = setting('sshConnections').find(c => c.id === project.connectionId);
    const hostKey = 'sshHost:' + JSON.stringify([connection.host, connection.port]);
    provider.modelImageInputs = { ...provider.modelImageInputs, [provider.model]: 'supported' };
    await db.call('ready');
    for (const [key, value] of [['providers', { version: 2, defaultId: provider.id, providers: [provider] }],
      ['sshConnections', [connection]], [hostKey, setting(hostKey)]]) {
      await db.call('writeSetting', { key, value });
    }
    const workspace = await db.call('readWorkspace');
    const isolated = { ...project, id: randomUUID(), name: 'Attachment regression', path: path.posix.join(project.path, directory) };
    await db.call('writeWorkspace', { ...workspace, projects: [isolated], language: 'zh-CN', layoutMode: 'classic' });
    return project;
  } finally {
    sourceDb.close();
    await db.close();
  }
}

async function screenshot(code) {
  // Only the pixels carry the nonce. Neither the prompt nor the filename contains it.
  const image = await page.evaluate(value => {
    const canvas = document.createElement('canvas');
    canvas.width = 460;
    canvas.height = 140;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white'; ctx.fillRect(0, 0, 460, 140);
    ctx.fillStyle = 'black'; ctx.font = '24px sans-serif'; ctx.fillText('Verification code', 15, 35);
    ctx.font = 'bold 72px monospace'; ctx.fillText(value, 15, 116);
    return canvas.toDataURL('image/png').split(',')[1];
  }, code);
  const file = path.join(root, 'screen.png');
  await writeFile(file, Buffer.from(image, 'base64'));
  return file;
}

const button = name => page.getByRole('button', { name, exact: true });
const editor = () => page.getByRole('textbox', { name: '继续对话', exact: true });
const history = () => page.evaluate(id => window.desktop.getRunPage({ id }), runId);
async function attach(kind, file, text, submit, input = editor()) {
  const composer = input.locator('xpath=ancestor::form[1]');
  await input.fill(text);
  if (kind === 'paste') {
    await app.evaluate(({ app, BrowserWindow }) => {
      app.focus({ steal: true });
      const window = BrowserWindow.getAllWindows()[0];
      window.show(); window.focus(); window.webContents.focus();
    });
    const clipboard = spawn(binary, [String(app.process().pid), kind, file], { stdio: ['pipe', 'pipe', 'inherit'] });
    const closed = once(clipboard, 'close');
    try {
      const ready = await Promise.race([once(clipboard.stdout, 'data'), closed]);
      assert.equal(String(ready[0]).trim(), 'ready', 'Could not set the native clipboard');
      await input.focus();
      await page.evaluate(() => document.addEventListener('paste', event => {
        window.attachmentPaste = { trusted: event.isTrusted, target: event.target.tagName,
          mime: Array.from(event.clipboardData.files, file => file.type) };
      }, { capture: true, once: true }));
      await input.press('Meta+v');
      await expect(composer.getByRole('button', { name: /移除附件/ })).toBeVisible();
      expect(await page.evaluate(() => window.attachmentPaste)).toEqual({ trusted: true, target: 'TEXTAREA', mime: ['image/png'] });
    } finally {
      clipboard.stdin.end();
      await closed;
    }
  } else {
    // Set only the starting location. Electron still opens its native panel and
    // the chosen item returns through the real attachment IPC handler.
    await app.evaluate(({ dialog }, defaultPath) => {
      const open = dialog.showOpenDialog;
      dialog.showOpenDialog = (owner, options) => {
        dialog.showOpenDialog = open;
        return open.call(dialog, owner, { ...options, defaultPath });
      };
    }, file);
    await composer.getByRole('button', {name:'添加内容',exact:true}).click();
    await button('添加图片或文件').click();
    await exec(binary, [String(app.process().pid), kind, file], { timeout: 18000 });
  }
  const chip = kind === 'paste' ? /移除附件/ : '移除附件 ' + path.basename(file);
  await expect(composer.getByRole('button', { name: chip })).toBeVisible();
  await composer.getByRole('button', { name:submit, exact:true }).click();
  await expect(composer.getByRole('button', { name:chip })).toHaveCount(0);
}
async function completed(turns) {
  await expect.poll(async () => {
    const run = await history();
    if (run.totalTurns !== turns) return 'waiting for submitted turn';
    if (['failed', 'interrupted'].includes(run.status)) throw Error(run.error || run.status);
    return run.status;
  }, { timeout: 180000, intervals: [500] }).toBe('completed');
  return history();
}
function finalAnswer(run, key) {
  return run.messages.findLast(m => m.turnKey === key && m.role === 'assistant' &&
    m.agentRole !== 'conversation' && m.phase === 'final_answer')?.text || '';
}
function ack(run, id) {
  assert.match(run.messages.find(m => m.id === id && m.agentRole === 'conversation')?.text || '', /已收到附件/);
}

async function verifyProjectChat(tokens, folder, file) {
  await page.getByRole('combobox', { name: '当前项目' }).click();
  await page.getByRole('option', { name: /Attachment regression/ }).click();
  await button('默认权限').click(); await button('完全访问').click();
  await page.getByRole('alertdialog').getByRole('button', { name: '允许完全访问' }).click();
  await page.getByRole('textbox', { name: '任务内容', exact: true }).fill(
    '先用 remote_exec 执行 bash original.sh 一次并保留命令输出。运行期间我会补发截图、文件、文件夹。' +
    '收到后读取截图验证码及三个文本标记。最终原样列出命令输出和四个标记。无需委派。');
  await button('发送任务').click();
  await expect.poll(() => remote('if [ -s attempts ]; then echo started; fi'), { timeout: 90000 }).toBe('started');
  const runs = await page.evaluate(() => window.desktop.listRuns());
  assert.equal(runs.length, 1);
  runId = runs[0].id;
  const original = await history();
  assert.equal(original.status, 'running');
  assert.ok(original.turnId && original.threadId);
  const code = String(randomInt(100000, 1000000));
  const inputs = [
    ['paste', await screenshot(code), '请直接读取截图中的验证码。'],
    ['file', file, '请读取所附普通文件的标记。'],
    ['folder', folder, '资料齐了。请读取文件夹根目录及子目录里的文本标记，再完成原任务。'],
  ];
  const inbox = () => page.evaluate(id => window.desktop.inputs.list({ runId: id }), runId);
  for (const [kind, file, text] of inputs) {
    await attach(kind, file, text, '发送补充');
    await expect.poll(async () => (await inbox()).deliveries.filter(d => d.text === text).length).toBe(1);
  }
  const stagingDirectories = () => remote("find . -maxdepth 1 -type d -name '.amble-attachments-*' -print");
  assert.equal(await stagingDirectories(), '', 'Sending a supplement staged an attachment');
  await remote('touch continue.flag');
  const run = await completed(1);
  const attempts = await remote('cat attempts');
  assert.match(attempts, /^[0-9a-f]{32}$/, 'Original command must execute exactly once');
  const deliveries = (await inbox()).deliveries;
  assert.equal(deliveries.length, 3);
  const key = original.messages.find(m => m.role === 'user').id;
  for (const [, , text] of inputs) {
    const item = deliveries.find(d => d.text === text);
    assert.equal(item?.state, 'delivered', text);
    assert.deepEqual([item.target.mode, item.target.threadId, item.target.turnId, item.target.turnKey],
      ['steer', original.threadId, original.turnId, key]);
    assert.equal(run.messages.find(m => m.userInputId === item.id)?.attachments?.length, 1);
    ack(run, 'conversation:' + item.id + ':' + key);
  }
  for (const value of [attempts, code, ...tokens]) assert.ok(finalAnswer(run, key).includes(value), 'Missing ' + value);
  assert.equal(await stagingDirectories(), '', 'Local inspection uploaded an attachment');
  console.log('PASS: all four local markers reached the original Worker; zero SSH attachment directories.');

  // The same UI after completion starts a continuation, which has a different router entry.
  const nextCode = String((Number(code) + randomInt(1, 900000) - 100000) % 900000 + 100000);
  await attach('paste', await screenshot(nextCode), '输出看截图', '发送后续消息');
  const continued = await completed(2);
  const message = continued.messages.find(m => m.role === 'user' && m.text === '输出看截图');
  assert.equal(message?.attachments?.length, 1);
  ack(continued, 'conversation:' + message.id);
  assert.ok(finalAnswer(continued, message.id).includes(nextCode), 'Continuation did not read the new screenshot');
  assert.equal(await remote('cat attempts'), attempts);
  assert.equal(await stagingDirectories(), '', 'Viewing the second screenshot uploaded it');
  console.log('PASS: completed-chat continuation acknowledged the new image and returned its code.');

  const verifyRemote = '在 SSH 服务器上用 sha256sum 校验刚才 bundle/子目录/detail.txt 的实际文件，只传这一个文件，并返回命令输出。';
  await editor().fill(verifyRemote);
  await button('发送后续消息').click();
  const verified = await completed(3);
  const verification = verified.messages.find(m => m.role === 'user' && m.text === verifyRemote);
  const digest = createHash('sha256').update(tokens[2]).digest('hex');
  assert.ok(finalAnswer(verified, verification.id).includes(digest), 'Missing checksum from the remote command');
  const stagedFiles = await remote("find . -path './.amble-attachments-*/*' -type f -print");
  assert.match(stagedFiles, /^\.\/\.amble-attachments-[0-9a-f-]+\/0\/detail\.txt$/);
  assert.equal((await remote('sha256sum ' + stagedFiles)).split(' ')[0], digest);
  assert.equal(await remote('cat attempts'), attempts);
  console.log('PASS: remote checksum matched; only the requested nested file was uploaded.');
}

try {
  await mkdir(profile);
  const workforce = process.argv.includes('--workforce');
  await exec('swiftc', [fixture('attachment-picker.swift'), '-o', binary]);
  const project = await seedProfile();
  app = await _electron.launch({ args: [fixture('ssh-attachment-desktop-main.cjs'), '--user-data-dir=' + profile],
    env: { ...process.env, ATELIER_DEV: '0' } });
  page = await app.firstWindow();
  await page.waitForFunction(() => !!window.desktop?.ssh);
  await page.evaluate(id => window.desktop.ssh.connect({ id }), project.connectionId);
  remote = async (command, parent = false) => {
    const cwd = parent ? project.path : path.posix.join(project.path, directory);
    const result = await app.evaluate((_, args) => global.attachmentTestSsh.execute(...args),
      [project.connectionId, cwd, command, { environment: project.environment }]);
    assert.equal(result.exitCode, 0, result.stderr);
    return result.stdout.trim();
  };
  await remote('mkdir -m 700 -- ' + directory, true);
  created = true;
  // Gate completion on the three UI submissions. An append-only log detects a replay
  // even if a second execution happens to produce the same final answer.
  await remote(`cat > original.sh <<'SCRIPT'
set -eu
token=$(od -An -N16 -tx1 /dev/urandom | tr -d ' \\n')
echo "$token" >> attempts
for i in $(seq 1 100); do
  if [ -f continue.flag ]; then echo "$token"; exit 0; fi
  sleep 1
done
exit 1
SCRIPT`);
  const tokens = Array.from({ length: 3 }, () => randomBytes(8).toString('hex'));
  const folder = path.join(root, 'bundle'), file = path.join(root, 'report.txt');
  await mkdir(path.join(folder, '子目录'), { recursive: true });
  await writeFile(file, tokens[0]);
  await writeFile(path.join(folder, 'root.txt'), tokens[1]);
  await writeFile(path.join(folder, '子目录', 'detail.txt'), tokens[2]);
  if (workforce) {
    const { verifyWorkforce } = await import('./probes/workforce-attachments.mjs');
    await verifyWorkforce({ page, attach, root, remote, screenshot, tokens, folder, file, track: id => { runId = id; } });
  } else await verifyProjectChat(tokens, folder, file);
} finally {
  try {
    if (app && runId) {
      const run = await history();
      if (['queued', 'running', 'waiting'].includes(run.status)) await page.evaluate(id => window.desktop.stopRun(id), runId);
    }
  } finally {
    try { if (created) await remote('rm -rf -- ' + directory, true); }
    finally { try { await app?.close(); } finally { await rm(root, { recursive: true, force: true }); } }
  }
}
