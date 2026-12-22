'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { Enterprise, envelope } = require('../core/auth/enterprise/index.cjs')
const { openSite } = require('../core/auth/enterprise/site.cjs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { tmpdir } = require('node:os')

function broker(authority) {
  return new Enterprise({ authority, pins: {}, service: { items: [] }, notify() {} })
}
function change(host, kind) {
  const { epoch, sequence } = host.snapshot()
  return envelope(() => host.mutate(kind, { epoch, sequence }))
}
const account = { label: 'QA', login: 'secret', sessionId: 'test-session', email: 'qa@example.com' }

test('a missing local site never blocks startup or attaches a demo directory', async () => {
  const host = broker(
    openSite({ directory: path.join(tmpdir(), randomUUID()), accountOnly: true, openBrowser: assert.fail }),
  )
  assert.deepEqual(host.snapshot().apps, [])
  assert.equal((await change(host, 'login')).reason, 'SITE_UNCONFIGURED')
  assert.equal(host.snapshot().busy, false)
  assert.equal(host.snapshot().account, null)
  host.close()
})
test('a failed first refresh closes the newly issued server session', async () => {
  let ended
  const host = broker({
    members: {},
    directory: [],
    remote: true,
    login: async () => account,
    refresh: async () => {
      throw Error('UNAVAILABLE')
    },
    logout: async (a) => {
      ended = a.sessionId
    },
  })
  assert.equal((await change(host, 'login')).ok, false)
  assert.equal(ended, account.sessionId)
  assert.equal(host.snapshot().account, null)
})
test('offline logout drops local credentials and reports missing server confirmation', async () => {
  const host = broker({
    members: {},
    directory: [],
    remote: true,
    login: async () => account,
    refresh: async () => ({ apps: [] }),
    logout: async () => {
      throw Error('UNAVAILABLE')
    },
  })
  const result = await change(host, 'login')
  assert(result.ok)
  assert(!JSON.stringify(result).includes(account.login))
  assert.equal((await change(host, 'logout')).reason, 'LOGOUT_UNCONFIRMED')
  assert.equal(host.snapshot().account, null)
  assert.equal(host.snapshot().busy, false)
})

test('new consent ignores pending decisions from a revoked extension context', () => {
  const spec = { id: 'service.a' }, other = { id: 'service.b' }
  const host = broker({members:{},directory:[spec, other]})
  const item = { id: spec.id, active: 'approved', generation: 1, trusted:true, enabled:true }
  host.pins[spec.id] = item.active
  host.service.items.push(item)
  const first = host.capture(item)
  host.invalidate(other.id)
  assert.equal(host.capture(item).continuationVersion,first.continuationVersion)
  host.invalidate(item.id)
  assert.throws(first.guard,/STALE_CONTEXT/)
  assert.notEqual(host.capture(item).continuationVersion,first.continuationVersion)
})
