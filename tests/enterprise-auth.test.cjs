const { test } = require('node:test')
const assert = require('node:assert/strict')
const { setTimeout: delay } = require('node:timers/promises')
const { Enterprise } = require('../core/auth/enterprise/index.cjs')
const { startMock, directory } = require('../core/auth/enterprise/mock.cjs')
const { validateManifest } = require('../core/extensions/manifest.cjs')
const pins = require('../examples/enterprise-pins.json')
const library = require('../examples/extensions/enterprise-library/extension.json')
const review = require('../examples/extensions/enterprise-review/extension.json')

async function setup(t) {
  const database = {
    async call(method, { value }) {
      if (method === 'writeSetting') this.rows = structuredClone(value)
      return structuredClone(this.rows)
    },
  }
  const authority = await startMock(database)
  const service = {
    items: directory.map(({ id }) => ({ id, active: pins[id], enabled: true, trusted: true, generation: 1 })),
  }
  const broker = new Enterprise({
    service,
    authority,
    pins,
    notify() {},
    confirm: async () => ({ cancel: false }),
  })
  t.after(() => broker.close())
  const change = (kind, patch = {}) =>
    broker.mutate(kind, { epoch: broker.epoch, sequence: broker.sequence, ...patch })
  const login = (member = 'zhang') => change('login', { member })
  function client(index) {
    const item = service.items[index],
      spec = directory[index],
      owner = { id: index }
    const context = {
      caller: 'page',
      owner,
      extensionId: item.id,
      enterprisePage: { owner, extensionId: item.id },
    }
    const binding = (i) => ({ item, context, operation: [library, review][index].operations[i] })
    const connect = (feature = 'base') =>
      broker.operation(binding(feature === 'base' ? 0 : 2), 'beginConsent', {
        resourceId: spec.resourceId,
        feature,
      })
    const decision = (ref, op = 0) => broker.operation(binding(op), 'getDecision', { requestRef: ref })
    const consent = async (feature = 'base') => {
      let answer = await connect(feature)
      for (let i = 0; i < 100 && answer.state === 'pending'; i++) {
        await delay(5)
        answer = await decision(answer.requestRef, feature === 'base' ? 0 : 2)
      }
      return answer
    }
    const read = (sessionRef, action = spec.action, op = 1) =>
      broker.operation(binding(op), 'invoke', { sessionRef, kind: 'query', action, args: {} })
    return {
      item,
      context,
      consent,
      connect,
      decision,
      read,
      state: () => broker.state(item, spec.resourceId),
    }
  }
  return { broker, login, change, authority, database, docs: client(0), reviews: client(1) }
}

test('managed manifests require page-only read operations, declared groups and no legacy endpoint', () => {
  for (const m of [library, review]) assert.equal(validateManifest(m).ok, true)
  for (const change of [
    (m) => delete m.requiredCapabilities,
    (m) => (m.authentication.resources = []),
    (m) => (m.authentication.managedResources[0].url = 'https://invalid.example'),
    (m) => m.operations[0].exposeTo.push('agent'),
    (m) => (m.operations[0].effect = 'write'),
    (m) => (m.operations[0].enterprise.requires = ['undeclared']),
  ]) {
    const m = structuredClone(library)
    change(m)
    assert.equal(validateManifest(m).ok, false)
  }
})
test('login works without extensions and an old window cannot change another user', async (t) => {
  const { broker, login } = await setup(t)
  broker.service.items = []
  await login()
  const old = broker.snapshot()
  assert.equal(
    old.apps.some((a) => a.installed || a.since),
    false,
  )
  await login('li')
  await assert.rejects(broker.mutate('logout', old), /STALE_CONTEXT/)
  assert.equal(broker.snapshot().account.label, '李文琪')
})
test('reject unpinned package, wrong owner, agent, dev page and forged resource', async (t) => {
  const { broker, login, docs } = await setup(t)
  assert.equal((await docs.state()).state, 'signedOut')
  await assert.rejects(docs.connect(), /LOGIN_REQUIRED/)
  await login()
  await assert.rejects(broker.state(docs.item, 'reviews'), /POLICY_DENIED/)
  docs.context.caller = 'agent'
  await assert.rejects(docs.connect(), /INTERACTION_REQUIRED/)
  docs.context.caller = 'page'
  docs.context.enterprisePage.development = true
  await assert.rejects(docs.connect(), /INTERACTION_REQUIRED/)
  docs.context.enterprisePage.development = false
  docs.context.owner = { id: 0 }
  await assert.rejects(docs.connect(), /INTERACTION_REQUIRED/)
  docs.item.active = 'other'
  await assert.rejects(docs.state(), /POLICY_DENIED/)
})
test('consent belongs to the requesting page and is cancelled on close', async (t) => {
  const { broker, login, docs } = await setup(t)
  await login()
  let resolve
  broker.confirm = () =>
    new Promise((r) => {
      resolve = r
    })
  const { requestRef } = await docs.connect()
  const old = docs.context.enterprisePage
  docs.context.enterprisePage = { ...old }
  await assert.rejects(docs.decision(requestRef), /STALE_CONTEXT/)
  await assert.rejects(docs.connect(), /BUSY/)
  broker.closePage(old)
  resolve({ cancel: false })
  await delay(10)
  assert.equal((await docs.state()).state, 'notGranted')
})
test('grant isolation, denied increment, renewal, stale reference and revoke-all', async (t) => {
  const { broker, login, docs, reviews, change, database } = await setup(t)
  await login()
  const first = await docs.consent()
  const ref = first.session.sessionRef
  assert.doesNotMatch(
    JSON.stringify([first, broker.snapshot(), database.rows]),
    /"(token|login|access_token|refresh_token)"/,
  )
  assert.equal((await reviews.state()).state, 'notGranted')
  const other = (await reviews.consent()).session.sessionRef
  await assert.rejects(reviews.read(ref), /CONSENT_REQUIRED/)
  await assert.rejects(docs.read(ref, 'reviews.list'), /POLICY_DENIED/)
  await assert.rejects(docs.read(ref, 'documents.history', 3), /CONSENT_REQUIRED/)
  broker.confirm = async () => ({ cancel: true })
  assert.equal((await docs.consent('history')).state, 'declined')
  assert.equal((await docs.read(ref)).items.length, 3)
  broker.confirm = async () => ({ cancel: false })
  const upgraded = (await docs.consent('history')).session.sessionRef
  await assert.rejects(docs.read(ref), /CONSENT_REQUIRED/)
  assert.equal((await docs.read(upgraded, 'documents.history', 3)).items.length, 2)
  broker.sessions.get(docs.item.id).expiresAt = 0
  const fresh = (await docs.state()).session.sessionRef
  assert.notEqual(upgraded, fresh)
  await change('revoke', { id: docs.item.id })
  assert.equal((await docs.state()).state, 'notGranted')
  assert.equal((await reviews.read(other)).items.length, 2)
  assert.deepEqual((await docs.consent()).session.grantedGroups, ['base'])
  await assert.rejects(docs.read(fresh), /CONSENT_REQUIRED/)
  await change('revoke', { id: '*' })
  assert.equal((await reviews.state()).state, 'notGranted')
  assert.equal(broker.snapshot().account.label, '张三')
})
test('discard an in-flight response if another window revokes or changes identity', async (t) => {
  const { login, change, authority, docs } = await setup(t)
  await login()
  const call = authority.call
  for (const invalidate of [() => change('revoke', { id: docs.item.id }), () => login('li')]) {
    const session = (await docs.consent()).session
    let release, entered
    const started = new Promise((resolve) => {
      entered = resolve
    })
    authority.call = async (...args) => {
      const data = await call(...args)
      if (args[0].startsWith('/business/'))
        await new Promise((r) => {
          release = r
          entered()
        })
      return data
    }
    const pending = docs.read(session.sessionRef)
    await started
    await invalidate()
    release()
    await assert.rejects(pending, /STALE_CONTEXT/)
  }
  assert.equal((await docs.state()).state, 'notGranted')
})
test('offline revocation blocks local reads without reporting success, retry idempotently', async (t) => {
  const { login, change, authority, broker, docs } = await setup(t)
  await login()
  const ref = (await docs.consent()).session.sessionRef
  const call = authority.call
  authority.call = async () => {
    throw Error('offline')
  }
  await assert.rejects(change('revoke', { id: docs.item.id }), /offline/)
  assert.equal(broker.snapshot().apps[0].blocked, true)
  await assert.rejects(docs.read(ref), /POLICY_DENIED/)
  authority.call = call
  await change('revoke', { id: docs.item.id })
  assert.equal((await docs.state()).state, 'notGranted')
})
test('resource API independently validates token, audience, feature and grant lifetime', async (t) => {
  const {
    authority: { call },
  } = await setup(t)
  const { login } = await call('/login', { member: 'zhang' })
  const input = { login, id: 'demo.library', feature: 'base' }
  await assert.rejects(call('/issue', input), /POLICY_DENIED/)
  await call('/consent', input)
  const { token } = await call('/issue', input)
  const route = '/business/knowledge-sh/documents.list'
  assert.equal((await call(route, {}, token)).items.length, 3)
  for (const wrong of [
    '/business/reviews-sh/reviews.list',
    '/business/knowledge-sh/documents.history',
    '/grants',
  ])
    await assert.rejects(call(wrong, { login }, token), /POLICY_DENIED/)
  await call('/revoke', input)
  await call('/consent', input)
  await assert.rejects(call(route, {}, token), /POLICY_DENIED/)
})
