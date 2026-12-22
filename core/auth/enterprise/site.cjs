'use strict'
const https = require('node:https')
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID, sign } = require('node:crypto')
const { createLoginAttempt } = require('../login-attempt.cjs')

function request(credentials, port, route, { body, token, key = randomUUID(), peer } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        ...credentials,
        agent: false,
        ...(peer
          ? {
              checkServerIdentity: (_, cert) =>
                cert.subject.CN === peer ? undefined : Error('POLICY_DENIED'),
            }
          : {}),
        hostname: '127.0.0.1',
        port,
        path: route,
        method: body ? 'POST' : 'GET',
        headers: {
          'Content-Type': 'application/json',
          'X-Request-Id': randomUUID(),
          'Idempotency-Key': key,
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
        timeout: 12000,
      },
      (res) => {
        let data = ''
        res.setEncoding('utf8')
        res.on('error', reject).on('data', (d) => {
          data += d
          if (Buffer.byteLength(data) > 196608) res.destroy(Error('TOO_LARGE'))
        })
        res.on('end', () => {
          let reply
          try {
            reply = JSON.parse(data)
          } catch {
            return reject(Error('UNAVAILABLE'))
          }
          if (res.statusCode !== 200)
            return reject(
              Error(reply.error?.code || (res.statusCode === 401 ? 'INTERACTION_REQUIRED' : 'UNAVAILABLE')),
            )
          resolve(reply.data)
        })
      },
    )
    req.on('timeout', () => req.destroy(Error('UNAVAILABLE'))).on('error', reject)
    req.end(body ? JSON.stringify(body) : undefined)
  })
}
function openSite({ directory, openBrowser, database, encryption, accountOnly = false, localConfig, bootstrap }) {
  const read = (file) => fs.readFileSync(path.join(directory, file))
  const config = localConfig || (accountOnly ? { directory: [], pins: {} } : JSON.parse(read('site.json')))
  // A missing local service must never prevent startup or use of local tools.
  const device = bootstrap ? require('./device.cjs').createDevice({
    root: directory, bootstrap, encryption, pins: config.pins, request, openBrowser,
  }) : null
  let credentials
  const loadCredentials = () => ({
    ca: read('ca.pem'),
    cert: read('client.pem'),
    key: read('client.key'),
    rejectUnauthorized: true,
  })
  const running = new Set(),
    issued = new Map()
  const api = (route, token, body, key) => {
    if (device && !credentials) throw Error('LOGIN_REQUIRED')
    if (!device && (!credentials || ((accountOnly || localConfig) && route === 'login/start'))) {
      try { credentials = loadCredentials() } catch { throw Error('SITE_UNCONFIGURED') }
    }
    return request(credentials, bootstrap?.ports?.devices ?? 19443, '/me/' + route, { token, body, key, peer: device ? (bootstrap.version===2?'devices':'gateway') : undefined }).catch(e=>{
      if(device && (e.message==='DEVICE_REVOKED' || Date.parse(device.info().expires)<=Date.now())){
        device.forget()
        credentials=null
        throw Error(route==='login/start'?'DEVICE_REVOKED':'LOGIN_REQUIRED')
      }
      throw e
    })
  }
  const params = (a) => ({ state: a.state, redirectUri: a.redirectUri, codeChallenge: a.challenge })
  async function browse(launch, a, signal) {
    const url = new URL(launch.url)
    if (url.origin !== (bootstrap?.issuer ?? 'http://127.0.0.1:19110') || url.pathname !== '/auth' || signal?.aborted)
      throw Error('POLICY_DENIED')
    signal?.addEventListener('abort', a.cancel, { once: true })
    try {
      await openBrowser(launch.url)
      const result = await a.result
      if (result.status !== 'callback' || signal?.aborted) throw Error('CANCELLED')
      return { flow: launch.flow, verifier: a.verifier, code: result.code }
    } finally {
      signal?.removeEventListener('abort', a.cancel)
    }
  }
  async function withAttempt(fn) {
    const a = await createLoginAttempt()
    running.add(a)
    try {
      return await fn(a)
    } finally {
      running.delete(a)
      a.cancel()
    }
  }
  // Persistent local gate, keyed by the authenticated owner. Never store the bearer.
  const storage = localConfig ? 'host.site.pending.v1' : 'enterprise.site.pending.v1'
  async function readQueue() {
    const blob = await database.call('readSetting', { key: storage })
    return blob ? JSON.parse(encryption.decryptString(Buffer.from(blob, 'base64'))) : []
  }
  async function saveQueue(list) {
    if (list.length && encryption.isEncryptionAvailable?.() === false) throw Error('UNAVAILABLE')
    const value = list.length ? encryption.encryptString(JSON.stringify(list)).toString('base64') : ''
    await database.call('writeSetting', { key: storage, value })
  }
  async function sync(account, input) {
    let list = await readQueue()
    if (input) {
      list = list.filter((e) => e.owner !== account.principalId || e.id !== input.id)
      list.push({ owner: account.principalId, ...input, key: randomUUID() })
      await saveQueue(list)
    }
    for (const entry of list.filter((e) => e.owner === account.principalId)) {
      try {
        await api('desktop-grants/revoke', account.login, entry.body, entry.key)
      } catch (e) {
        if (e.message === 'STALE_VERSION') continue
        throw e
      }
      list = list.filter((e) => e !== entry)
      await saveQueue(list)
    }
    return list.filter((e) => e.owner === account.principalId).map((e) => e.id)
  }
  let queue = Promise.resolve()
  function serial(account, input) {
    const work = queue.then(() => sync(account, input))
    queue = work.catch(() => {})
    return work
  }
  let loginAttempt
  const site = {
    remote: true,
    accountOnly,
    local: !!localConfig,
    device,
    org: device ? (bootstrap?.organization || '本机受管站点') : (accountOnly || localConfig) ? '本机站点' : '芯源研发中心',
    members: {},
    directory: config.directory,
    pins: config.pins,
    cancelLogin() {
      loginAttempt?.abort()
    },
    async login(pairCode) {
      const controller = new AbortController()
      loginAttempt = controller
      try {
        if(device)credentials=await device.connect(pairCode,controller.signal)
        if(controller.signal.aborted)throw Error('CANCELLED')
        return await withAttempt(async (a) => {
          const launch = await api('login/start', null, params(a))
          if (controller.signal.aborted) throw Error('CANCELLED')
          const callback = await browse(launch, a, controller.signal)
          // After the browser has returned, finish the exchange exactly once.
          loginAttempt = null
          const { handle, sessionId, label, email, principalId } = await api('login/complete', null, callback)
          issued.clear()
          return { login: handle, sessionId, label, email, principalId }
        })
      } finally {
        loginAttempt = null
      }
    },
    async logout(account) {
      issued.clear()
      await api('desktop-sessions/' + account.sessionId + '/end', account.login, { reason: 'logout' })
    },
    async refresh(account) {
      const blocked = accountOnly ? [] : await serial(account)
      const data = await api('desktop-context', account.login)
      const apps = config.directory.map((spec) => {
        const target = data.resources.find(
          (t) => t.registrationId === spec.id && t.instanceRef === spec.instance,
        )
        const grant = data.items.find((g) => g.registrationId === spec.id && g.instanceRef === spec.instance)
        let denied = target?.denied
        if (
          !denied &&
          (!target || target.releaseDigest !== config.pins[spec.id] || target.resourceId !== spec.resourceId)
        )
          denied = 'CLIENT_BLOCKED'
        if (blocked.includes('*') || blocked.includes(spec.id)) denied = 'PENDING_REVOKE'
        const stamp = [
          data.loginSessionId,
          target?.generation,
          target?.revision,
          target?.instanceRevision,
          target?.partitionVersion,
          target?.resourceEpoch,
          grant?.grantId,
          denied,
        ].join('/')
        return {
          id: spec.id,
          stamp,
          denied,
          target,
          grant: grant && { ...grant, id: spec.id, since: grant.confirmedAt },
        }
      })
      return { apps, collectionVersion: data.collectionVersion, policyVersion: data.policyVersion }
    },
    async revoke(account, state, id) {
      const grant = state.apps.find((a) => a.id === id)?.grant
      const body =
        id === '*'
          ? { selector: 'all', collectionVersion: state.collectionVersion }
          : { selector: 'grant', grantId: grant.grantId, expectedRevision: grant.revision }
      const pending = await serial(account, { id, body })
      if (pending.includes(id)) throw Error('STALE_CONTEXT')
    },
    token(spec, account, current) {
      const s = issued.get(spec.id)
      if (
        !s ||
        s.login !== account.login ||
        s.grantId !== current.grant?.grantId ||
        s.revision !== current.grant?.revision ||
        s.partitionVersion !== current.target.partitionVersion ||
        s.expiresAt <= Date.now() ||
        s.generation !== current.target.generation ||
        s.instanceRevision !== current.target.instanceRevision
      )
        throw Error('INTERACTION_REQUIRED')
      return s
    },
    async consent(account, spec, feature, state, signal, confirm) {
      return withAttempt(async (a) => {
        const current = state.apps.find((x) => x.id === spec.id)
        if (current.denied) throw Error('POLICY_DENIED')
        const { target, grant } = current
        const mode = !grant ? 'create' : grant.groups.includes(feature) ? 'reconnect' : 'expand'
        const requestedScopes = [...new Set([...(grant?.scopes || []), ...target.groups[feature]])]
        const { challenge } = await api('installation-challenges', account.login, {
          resourceKey: target.resourceKey,
        })
        const payload = {
          challenge,
          ...params(a),
          mode,
          feature,
          requestedScopes,
          registrationId: spec.id,
          instanceRef: spec.instance,
          releaseDigest: config.pins[spec.id],
          resourceKey: target.resourceKey,
          generation: target.generation,
          policyVersion: state.policyVersion,
          partitionVersion: target.partitionVersion,
          grantId: grant?.grantId,
          expectedRevision: grant?.revision || 0,
        }
        const proof = sign('sha256', Buffer.from(JSON.stringify(payload)), credentials.key).toString(
          'base64url',
        )
        const preview = await api('grant-transactions', account.login, { ...payload, proof })
        const base = 'grant-transactions/' + preview.transactionId
        let completed = false
        try {
          if (signal.aborted) throw Error('CANCELLED')
          const accept = mode === 'reconnect' || (await confirm())?.cancel === false
          if (signal.aborted) throw Error('CANCELLED')
          const decision = await api(base + '/decision', account.login, {
            previewVersion: preview.previewVersion,
            decision: accept ? 'accept' : 'decline',
          })
          if (!accept) {
            completed = true
            return false
          }
          const token = await api('complete', account.login, await browse(decision, a, signal))
          completed = true
          if (signal.aborted) throw Error('CANCELLED')
          issued.set(spec.id, {
            ...token,
            login: account.login,
            generation: target.generation,
            instanceRevision: target.instanceRevision,
          })
          return true
        } finally {
          if (!completed) await api(base + '/cancel', account.login, { reason: 'cancelled' }).catch(() => {})
        }
      })
    },
    async managed(spec, action, token, body, key) {
      const { route } = require('./service-catalog.cjs').serviceFor(spec)
      if (!/^[a-z][a-zA-Z0-9_-]*(?:\.[a-zA-Z][a-zA-Z0-9_-]*)*$/.test(action)) throw Error('POLICY_DENIED')
      return request(credentials, spec.port, route + action, { body, token, key, peer: spec.peer })
    },
    async receipt(account, token, resourceKey, digest) {
      const { challenge } = await api('installation-challenges', account.login, { resourceKey })
      const payload = { challenge, token, digest }
      const proof = sign('sha256', Buffer.from(JSON.stringify(payload)), credentials.key).toString(
        'base64url',
      )
      return api('command-receipts', account.login, { ...payload, proof })
    },
    async query(spec, action, token) {
      const routes = {
        'documents.list': '/documents',
        'documents.history': '/documents/history',
        'reviews.list': '/reviews',
      }
      if (!Object.hasOwn(routes, action)) throw Error('POLICY_DENIED')
      try {
        const result = await request(credentials, spec.port, routes[action], { token })
        if (
          !Array.isArray(result?.items) ||
          result.items.length > 20 ||
          result.items.some((x) => typeof x !== 'string')
        )
          throw Error('INVALID_ARGUMENT')
        return result
      } catch (e) {
        if (issued.get(spec.id)?.token === token) issued.delete(spec.id)
        throw e
      }
    },
    close() {
      for (const a of running) a.cancel()
      issued.clear()
      clearInterval(site.timer)
    },
  }
  return site
}
module.exports = { openSite }
