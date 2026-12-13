import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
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
const previous = 'Ambleloft-0.10.0-windows-x64.exe';
assert.equal(cfg.provider,'github');
await fs.mkdir(cache, {recursive: true});
await fs.copyFile(path.join(feed, previous), path.join(cache, 'installer.exe'));
await fs.copyFile(path.join(feed, previous + '.blockmap'), path.join(cache, 'current.blockmap'));

  const app = await _electron.launch({executablePath:exe,timeout:60000});
  const page = await app.firstWindow();
  const identity = await app.evaluate(({app}) => ({version:app.getVersion(),profile:app.getPath('userData'),packaged:app.isPackaged}));
  assert.equal(identity.version,'0.10.0');
  assert.equal(identity.packaged,true);
  await page.waitForFunction(async () => (await window.desktop?.updates?.snapshot())?.currentVersion, null, {timeout:60000});
  await page.evaluate(() => window.desktop.updates.preferences({autoCheck:false,autoDownload:false}));
  const prefs = path.join(identity.profile,'updates','preferences.json');
  const before = await fs.readFile(prefs,'utf8');
  await app.evaluate(()=>{
    const req=process.getBuiltinModule('node:module').createRequire(process.resourcesPath+'/tools/updater.cjs');
    const {updater}=req('./updater.cjs');
    globalThis.publicUpgradeLog=[];
    updater.logger=Object.fromEntries(['info','warn','error','debug'].map(level=>[level,(...m)=>globalThis.publicUpgradeLog.push([level,...m.map(value=>String(value).split('?',1)[0])])]));
  });
  const state = await page.evaluate(() => window.desktop.updates.check());
  console.log(JSON.stringify({state}));
  assert.equal(state.version,'0.10.2',JSON.stringify(state));
  const ready = await page.evaluate(() => window.desktop.updates.download());
  console.log(JSON.stringify({ready,log:await app.evaluate(()=>globalThis.publicUpgradeLog)}));
  assert.equal(ready.status,'ready');
  await app.evaluate(({dialog}) => {
    const original = dialog.showMessageBox.bind(dialog);
    dialog.showMessageBox = (...args) => args.at(-1)?.title === '重启并更新' ? Promise.resolve({response:1,checkboxChecked:false}) : original(...args);
  });
  const closed = app.waitForEvent('close',{timeout:90000});
  await page.evaluate(() => { void window.desktop.updates.restart('0.10.2'); });
  await closed;
  const deadline = Date.now()+180000;
  while (Date.now() < deadline) {
    await delay(1000);
    const txn = JSON.parse(await fs.readFile(path.join(identity.profile,'updates','transaction.json'),'utf8'));
    if (txn.target !== '0.10.2' || txn.status !== 'healthy') continue;
    assert.equal(await fs.readFile(prefs,'utf8'),before);
    console.log(JSON.stringify({from:identity.version,to:txn.target,healthy:txn.status,preferencesPreserved:true}));
    break;
  }
  assert.ok(Date.now() < deadline,'Missing healthy restart');
