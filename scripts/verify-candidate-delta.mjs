import assert from 'node:assert/strict';
import {createReadStream} from 'node:fs';
import * as fs from 'node:fs/promises';
import {createServer} from 'node:http';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {_electron} from '@playwright/test';
import yaml from 'js-yaml';

assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
const exe = process.env.QA_EXECUTABLE;
const resources = path.join(path.dirname(exe), 'resources');
const cfgPath = path.join(resources, 'app-update.yml');
const cfg = yaml.load(await fs.readFile(cfgPath, 'utf8'));
const cache = path.join(process.env.LOCALAPPDATA, cfg.updaterCacheDirName);
const feed = path.resolve('feed');
const candidate = 'Ambleloft-0.9.29-windows-x64.exe';
const previous = 'Ambleloft-0.9.28-windows-x64.exe';
await fs.mkdir(cache, {recursive: true});
await fs.copyFile(path.join(feed, previous), path.join(cache, 'installer.exe'));
await fs.copyFile(path.join(feed, previous + '.blockmap'), path.join(cache, 'current.blockmap'));

let received = 0;
let fullRequests = 0;
let ranges = 0;
const files = new Set(await fs.readdir(feed));
const server = createServer(async (req, res) => {
  const name = new URL(req.url, 'http://localhost').pathname.slice(1);
  if (!files.has(name)) { res.writeHead(404).end(); return; }
  const file = path.join(feed, name);
  const {size} = await fs.stat(file);
  const range = req.headers.range;
  const match = range && /^bytes=(\d+)-(\d+)$/.exec(range);
  if (range && !match) { res.writeHead(416).end(); return; }
  const start = match ? Number(match[1]) : 0;
  const end = match ? Number(match[2]) : size - 1;
  if (end >= size || start > end) { res.writeHead(416).end(); return; }
  const headers = {'Content-Length': end-start+1, 'Accept-Ranges': 'bytes'};
  if (match) headers['Content-Range'] = 'bytes '+start+'-'+end+'/'+size;
  res.writeHead(match ? 206 : 200, headers);
  if (req.method === 'HEAD') { res.end(); return; }
  const stream = createReadStream(file, {start, end});
  if (name === candidate) {
    if (match) ranges++; else fullRequests++;
    stream.on('data', chunk => { received += chunk.length; });
  }
  stream.pipe(res);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
try {
  await fs.writeFile(cfgPath, yaml.dump({provider:'generic',url:'http://127.0.0.1:'+server.address().port+'/',useMultipleRangeRequest:false,updaterCacheDirName:cfg.updaterCacheDirName}));
  const app = await _electron.launch({executablePath:exe,timeout:60000});
  const page = await app.firstWindow();
  const identity = await app.evaluate(({app}) => ({version:app.getVersion(),profile:app.getPath('userData'),packaged:app.isPackaged}));
  assert.equal(identity.version,'0.9.28');
  assert.equal(identity.packaged,true);
  await page.waitForFunction(async () => (await window.desktop?.updates?.snapshot())?.currentVersion, null, {timeout:60000});
  await page.evaluate(() => window.desktop.updates.preferences({autoCheck:false,autoDownload:false}));
  const prefs = path.join(identity.profile,'updates','preferences.json');
  const before = await fs.readFile(prefs,'utf8');
  const state = await page.evaluate(() => window.desktop.updates.check());
  assert.equal(state.version,'0.9.29',JSON.stringify(state));
  const ready = await page.evaluate(() => window.desktop.updates.download());
  const fullSize = (await fs.stat(path.join(feed,candidate))).size;
  console.log(JSON.stringify({ready,received,fullSize,ranges,fullRequests}));
  assert.equal(ready.status,'ready');
  assert.ok(received > 0 && received < fullSize && ranges > 0);
  assert.equal(fullRequests,0);
  await app.evaluate(({dialog}) => {
    const original = dialog.showMessageBox.bind(dialog);
    dialog.showMessageBox = (...args) => args.at(-1)?.title === '重启并更新' ? Promise.resolve({response:1,checkboxChecked:false}) : original(...args);
  });
  const closed = app.waitForEvent('close',{timeout:90000});
  await page.evaluate(() => { void window.desktop.updates.restart('0.9.29'); });
  await closed;
  const deadline = Date.now()+180000;
  while (Date.now() < deadline) {
    await delay(1000);
    const txn = JSON.parse(await fs.readFile(path.join(identity.profile,'updates','transaction.json'),'utf8'));
    if (txn.target !== '0.9.29' || txn.status !== 'healthy') continue;
    assert.equal(await fs.readFile(prefs,'utf8'),before);
    console.log(JSON.stringify({from:identity.version,to:txn.target,healthy:txn.status,preferencesPreserved:true}));
    break;
  }
  assert.ok(Date.now() < deadline,'Missing healthy restart');
} finally {
  server.closeAllConnections();
  server.close();
}
