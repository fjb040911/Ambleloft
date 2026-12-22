const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const {CatalogStore} = require('../core/catalog-store/service.cjs');
const {storeAddress, normalizeAddress} = require('../core/catalog-store/address.cjs');
const pinned = require('../core/catalog-store/sources.json')[0];

test('Store address validates directory URLs and rejects credentials and non-local plaintext', () => {
  for (const value of [undefined, '', {}, 'file:///tmp', 'https://u:p@mirror/', 'https://example.test?token=1',
    'http://other.test/', 'https://example.test#', 'https://a b', 'https:///', 'https://a\\evil', 'https://host/'+'a'.repeat(2000)]) {
    assert.throws(()=>normalizeAddress(value,pinned), /STORE_INVALID_ADDRESS/);
  }
  assert.equal(normalizeAddress('  https://Mirror.EXAMPLE:443/catalog ',pinned),'https://mirror.example/catalog/');
  assert.equal(normalizeAddress('http://[::1]:8010',pinned),'http://[::1]:8010/');
});

test('hidden default, restart, write failure, managed source and one-click reset', async () => {
  let saved=null, count=0, fail=false;
  const database={call:async(op,{value})=>{
    if(op==='readSetting')return saved;
    if(fail)throw Error('io');
    saved=value;
  }};
  const make=()=>({source:{...pinned},database,publish(){count++}});
  const first=make(), a=await storeAddress(first,false);
  assert.deepEqual(a.read(),{address:null,managed:false});
  await a.save('https://mirror.example/alt');
  assert.equal(first.source.baseUrl,'https://mirror.example/alt/');
  assert.equal(first.source.publicKey,pinned.publicKey);
  fail=true;
  await assert.rejects(a.save(null),/io/);
  assert.equal(a.read().address,first.source.baseUrl);
  const managed=make(),locked=await storeAddress(managed,true);
  assert.deepEqual(await locked.save('https://other.example/'),{address:null,managed:true});
  assert.equal(managed.source.baseUrl,pinned.baseUrl);
  fail=false;
  const next=make(),b=await storeAddress(next,false);
  assert.deepEqual(b.read(),a.read());
  await b.save(null);
  assert.equal(saved,null);
  assert.equal(next.source.baseUrl,pinned.baseUrl);
  assert.deepEqual(b.read(),{address:null,managed:false});
  assert.equal(count,2);
});

test('in-flight Store refresh cannot contaminate new mirror cache, unsigned responses refused',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'store-address-'));
  t.after(()=>fs.rm(directory,{force:true,recursive:true}));
  const pair=crypto.generateKeyPairSync('ed25519');
  const source={...pinned,publicKey:pair.publicKey.export({type:'spki',format:'pem'})};
  const bytes=Buffer.from(JSON.stringify({schemaVersion:1,sourceId:source.id,items:[],generatedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+60000).toISOString()}));
  const payload=bytes.toString('base64');
  const envelope={payload,signature:crypto.sign(null,bytes,pair.privateKey).toString('base64'),keyId:source.keyId};
  const calls=[],started=Promise.withResolvers(),release=Promise.withResolvers();
  const store=new CatalogStore({directory,database:{call:async()=>null},sources:[source],fetcher:async url=>{
    calls.push(url);
    if(calls.length===1){started.resolve();await release.promise;}
    return Response.json(calls.length===3?{...envelope,signature:'invalid'}:envelope);
  }});
  await store.initialize();
  const settings=await storeAddress(store,false);
  const pending=store.refresh();
  await started.promise;
  await settings.save('https://mirror.example/new');
  release.resolve();
  await assert.rejects(pending,/STORE_ADDRESS_CHANGED/);
  await store.refresh();
  assert.equal(calls[1],'https://mirror.example/new/catalog.json');
  assert.ok(await store.readCache());
  await settings.save(null);
  assert.equal(await store.readCache(),null);
  await assert.rejects(store.refresh(),/STORE_INVALID_SIGNATURE/);
  assert.equal(calls[2],pinned.baseUrl+'catalog.json');
});
