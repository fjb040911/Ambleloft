const test = require('node:test')
const assert = require('node:assert/strict')
const { HostManager } = require('../core/extensions/hosts.cjs')
const { PageHost } = require('../electron/extensions/page-host.cjs')
const { createDevice } = require('../core/auth/enterprise/device.cjs')
const { rootCertificates } = require('node:tls')
const { randomUUID } = require('node:crypto')
const path = require('node:path')
const os = require('node:os')

test('managed package refuses an old direct Connector before page creation or process launch',async t=>{
  const pkg = require('../package.json')
  const previous = pkg.ambleloftSite
  t.after(()=>{if(previous===undefined)delete pkg.ambleloftSite;else pkg.ambleloftSite=previous})
  pkg.ambleloftSite={version:1}
  const id='fixture.managed-connector'
  const catalog=require('../core/auth/enterprise/local-services.json')
  catalog[id]={}
  t.after(()=>{delete catalog[id]})
  const item={id,kind:'package',enabled:true,trusted:true,manifest:{main:'main.cjs',contributes:{home:{}}}}
  const service={items:[item]}
  const host=new HostManager({service,adapter:{spawn:assert.fail}})
  await assert.rejects(host.activate(id),{code:'UNTRUSTED'})
  const page={service}
  assert.throws(()=>PageHost.prototype.item.call(page,id),/FORBIDDEN/)
  delete pkg.ambleloftSite
  assert.equal(PageHost.prototype.item.call(page,id),item)
})

test('discovery cannot replace a release digest or redirect login, and does not touch the keychain', async()=>{
  const calls=[]
  const device=createDevice({
    root:path.join(os.tmpdir(),randomUUID()),
    bootstrap:{version:1,ca:rootCertificates[0]},
    encryption:{isEncryptionAvailable:assert.fail,decryptString:assert.fail},
    pins:{'amble.eda-connector':'a'.repeat(64)},
    request:async (options,port,route)=>{
      calls.push([port,route])
      return {version:1,services:[{id:'amble.eda-connector',digest:'b'.repeat(64)}],url:'https://invalid.example'}
    }
  })
  assert.deepEqual(device.info(),{id:null})
  assert.deepEqual(calls,[])
  await assert.rejects(device.connect('x'.repeat(43)),/SERVICE_MISMATCH/)
  assert.deepEqual(calls,[[19460,'/discovery']])
})
