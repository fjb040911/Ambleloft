const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');

test('offline disk table matches every field in the Termius window', {skip:process.platform!=='darwin'},()=>{
  const fixture=path.join(__dirname,'../specs/computer-use/verification/agent-desktop-2026-12-06');
  const probe=path.join(__dirname,'../build/computer-use-probe');
  execFileSync(process.execPath,[path.join(__dirname,'../scripts/prepare-computer-use.cjs')]);
  const rows=fs.readFileSync(path.join(fixture,'df-expected.txt'),'utf8').trim().split('\n');
  const input=fs.readFileSync(path.join(fixture,'df-regression-native.png'));
  assert.deepEqual(JSON.parse(execFileSync(probe,['read-disk-table'],{input})),{recognizedRows:rows,unreadableRows:0});
});
