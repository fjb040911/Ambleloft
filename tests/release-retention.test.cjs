const test=require('node:test');
const assert=require('node:assert/strict');
const {retentionPlan}=require('../scripts/prune-release-installers.cjs');
test('retention protects five newest published stable releases and deletes only old installers',()=>{
  const names=['app.dmg','app.exe','app.zip','app.deb','app.AppImage','app.zip.blockmap','latest.yml','SHA256SUMS.txt','intro.mp4','app.zip.sha256'];
  const release=(id,extra={})=>({id,tag_name:`v${id}`,published_at:`2026-11-${String(id).padStart(2,'0')}T00:00:00Z`,draft:false,prerelease:false,assets:names.map((name,i)=>({id:id*100+i,name,size:1})),...extra});
  const result=retentionPlan([release(1),release(9,{prerelease:true}),release(6),release(3),release(2),release(7,{draft:true}),release(5),release(4),release(8,{immutable:true,prerelease:true})]);
  assert.deepEqual(result.keep,['v6','v5','v4','v3','v2']);
  assert.deepEqual(result.candidates.map(a=>a.id),[100,101,102,103,104,900,901,902,903,904]);
});
test('unpublished and immutable assets never enter the deletion plan',()=>{
  const result=retentionPlan([{id:1,tag_name:'draft',draft:true,assets:[{id:1,name:'x.zip'}]},{id:2,tag_name:'immutable',published_at:'2026-01-01T00:00:00Z',immutable:true,prerelease:true,assets:[{id:2,name:'x.exe'}]}]);
  assert.deepEqual(result.candidates,[]);
});
