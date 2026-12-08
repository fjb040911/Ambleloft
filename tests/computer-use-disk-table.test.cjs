const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');

test('window OCR reads all six fields of every mounted volume from a synthetic terminal screenshot', {skip:process.platform!=='darwin'},()=>{
  const fixture=path.join(__dirname,'fixtures/computer-use-disk-table');
  const probe=path.join(__dirname,'../build/computer-use-probe');
  execFileSync(process.execPath,[path.join(__dirname,'../scripts/prepare-computer-use.cjs')]);
  const expected=fs.readFileSync(path.join(fixture,'df-expected.txt'),'utf8').trim().split('\n');
  const input=fs.readFileSync(path.join(fixture,'df-regression-native.png'));
  const {lines}=JSON.parse(execFileSync(probe,['read-terminal-page'],{input}));
  const header=lines.findIndex(line=>line.startsWith('Filesystem '));
  assert.ok(header>=0);
  const table=lines.slice(header+1,-1);
  assert.equal(table.length,12);
  assert.equal(table.length,expected.length);
  table.forEach((row,i)=>assert.deepEqual(row.split(' '),expected[i].split(' '),'mount '+(i+1)));
});
