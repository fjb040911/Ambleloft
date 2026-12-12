'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {execFileSync, spawnSync} = require('node:child_process');

assert.equal(process.platform, 'win32');
assert.equal(process.arch, 'x64');
const root = path.resolve(process.argv[2]);
const resources = path.join(root, 'resources');
const probeName = 'computer-use-probe.exe';
const probe = path.join(resources, 'tools', probeName);
function hash(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}
assert.equal(hash(probe), hash(path.join(__dirname, '../build', probeName)), 'Packaged UIA probe differs from build');
const usage = spawnSync(probe, [], {cwd:root, timeout:15000, windowsHide:true});
if (usage.error) throw usage.error;
assert.equal(usage.status, 2, 'UIA executable must start and reject missing target arguments');

const manifest = JSON.parse(fs.readFileSync(path.join(resources, 'engine/manifest.json')));
assert.equal(manifest.platform, 'win32');
assert.equal(manifest.arch, 'x64');
const engine = path.join(resources, 'engine/bin/codex.exe');
assert.equal(hash(engine), manifest.files[path.join('bin', 'codex.exe')]);
execFileSync(engine, ['--version'], {cwd:root, timeout:30000, stdio:'inherit'});

// Resolve modules with packaged Electron's ASAR support, outside the checkout.
const verifyModules = `
  const assert = require('node:assert/strict');
  const path = require('node:path');
  const archive = path.join(process.cwd(), 'resources', 'app.asar');
  const load = require('node:module').createRequire(path.join(archive, 'package.json'));
  assert.equal(process.arch, 'x64');
  assert.ok(load.resolve('playwright-core').startsWith(archive + path.sep));
  assert.equal(typeof load('playwright-core').chromium.launch, 'function');
  assert.equal(typeof load('./core/computer-use/playwright-driver.cjs').createPlaywrightDriver, 'function');
  assert.equal(typeof load('./core/computer-use/native-driver.cjs').nativeDriver, 'function');
  assert.equal(typeof load('./core/computer-use/windows-mcp-driver.cjs').createWindowsMcpDriver, 'function');
  assert.equal(typeof load('./core/computer-use/windows-mcp-chat.cjs').mcpObservation, 'function');
  assert.equal(typeof load('./core/computer-use/desktop-tools.cjs').desktopTools, 'function');
  assert.ok(require('node:fs').existsSync(path.join(archive,'core/computer-use/native/windows_mcp_host.py')));
  for(const retired of ['winapp-driver.cjs','browser-lab.cjs'])
    assert.ok(!require('node:fs').existsSync(path.join(archive,'core/computer-use',retired)));
  assert.equal(typeof load('./core/computer-use/office-session.cjs').OfficeSessions, 'function');
`;
execFileSync(path.join(root, 'Ambleloft.exe'), ['-e', verifyModules], {
  cwd:root, env:{...process.env, ELECTRON_RUN_AS_NODE:'1', NODE_PATH:''}, stdio:'inherit', timeout:30000
});
console.log('PASS: ZIP payload, packaged x64 Electron, Playwright, Computer Use modules, UIA probe and Codex engine');
