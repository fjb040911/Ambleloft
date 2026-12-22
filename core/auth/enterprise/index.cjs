'use strict'
const { randomUUID } = require('node:crypto')
const fail = (code) => {
  throw Error(code)
}
const exact = (input, keys) =>
  input &&
  typeof input === 'object' &&
  !Array.isArray(input) &&
  Object.keys(input).length === keys.length &&
  keys.every((k) => Object.hasOwn(input, k))
const errors = new Set([
  'POLICY_DENIED',
  'STALE_CONTEXT',
  'INTERACTION_REQUIRED',
  'LOGIN_REQUIRED',
  'CONSENT_REQUIRED',
  'BUSY',
  'INVALID_ARGUMENT',
  'UNSUPPORTED',
  'CANCELLED',
  'PAIRING_INVALID','DEVICE_REVOKED','DEVICE_OWNER','SERVICE_MISMATCH','STORAGE_UNAVAILABLE',
  'SITE_UNCONFIGURED',
  'LOGOUT_UNCONFIRMED',
])
async function envelope(fn) {
  const requestId = randomUUID()
  try {
    return { ok: true, requestId, value: await fn() }
  } catch (e) {
    return { ok: false, requestId, reason: errors.has(e.message) ? e.message : 'UNAVAILABLE' }
  }
}

// One login per profile. Sessions and stale-response fences are per installation.
class Enterprise {
  constructor({ service, authority, pins, notify, confirm }) {
    Object.assign(this, { service, authority, pins, notify, confirm, directory: authority.directory })
    this.account = null
    this.grants = []
    this.epoch = 0
    this.sequence = 0
    this.sessions = new Map()
    this.fences = new Map()
    this.pending = new Map()
    this.blocked = new Set()
    this.busy = false
  }
  remoteApp(id) {
    return this.siteState?.apps.find((a) => a.id === id)
  }
  applySnapshot(data) {
    this.siteState = data
    this.grants = data.apps.flatMap((a) => (a.grant ? [a.grant] : []))
    for (const a of data.apps) {
      if (a.denied === 'PENDING_REVOKE') this.blocked.add(a.id)
      else this.blocked.delete(a.id)
    }
  }
  async poll() {
    if (this.busy || this.polling || !this.account) return
    const account = this.account,
      seq = this.sequence
    this.polling = true
    try {
      const data = await this.authority.refresh(account)
      if (this.busy || seq !== this.sequence || this.account !== account) return
      const changed = data.apps.filter((a) => a.stamp !== this.remoteApp(a.id)?.stamp)
      const notify = changed.filter(
        (a) => ![...this.pending.values()].some((p) => p.id === a.id && p.committing),
      )
      if (changed.length !== notify.length) return
      this.applySnapshot(data)
      for (const a of notify) {
        this.invalidate(a.id)
        this.publish(a.id)
      }
    } catch (e) {
      if (this.busy || this.account !== account || seq !== this.sequence) return
      if (e.message === 'LOGIN_REQUIRED') {
        this.epoch++
        this.account = null
        this.siteState = null
        this.grants = []
        for (const app of this.directory) this.invalidate(app.id)
        this.publish(null)
      } else if (this.siteState && !this.siteState.offline) {
        this.siteState.offline = true
        for (const app of this.siteState.apps) {
          app.stamp = 'offline'
          app.denied = 'UNAVAILABLE'
          this.invalidate(app.id)
        }
        this.publish(null)
      }
    } finally {
      this.polling = false
    }
  }
  trusted(item) {
    return !!(
      item?.active &&
      item.enabled &&
      item.trusted &&
      !item.pending &&
      this.pins[item.id] === item.active &&
      this.directory.some((x) => x.id === item.id)
    )
  }
  installed(id) {
    return this.service.items.find((i) => i.id === id)
  }
  snapshot() {
    const account = this.account
    return {
      device: this.authority.device?.info(),
      remote: !!this.authority.remote,
      local: !!this.authority.local,
      org: this.authority.org,
      epoch: this.epoch,
      sequence: this.sequence,
      busy: this.busy,
      account: account ? { label: account.label, email: account.email, org: this.authority.org } : null,
      users: Object.entries(this.authority.members).map(([id, label]) => ({ id, label })),
      apps: this.directory.map((spec) => ({
        ...spec,
        denied: this.remoteApp(spec.id)?.denied,
        grantedFeatures: Object.values(spec.features || {})
          .filter((f) => this.grants.find((g) => g.id === spec.id)?.groups.includes(f.feature))
          .map((f) => f.permission),
        extraGranted: !!this.grants.find((g) => g.id === spec.id)?.groups?.includes(spec.extra?.feature),
        installed: this.trusted(this.installed(spec.id)),
        since: this.grants.find((g) => g.id === spec.id)?.since || null,
        blocked: this.blocked.has(spec.id),
      })),
    }
  }
  publish(id) {
    this.sequence++
    this.notify(id, this.sequence)
  }
  invalidate(id) {
    this.sessions.delete(id)
    this.fences.set(id, (this.fences.get(id) || 0) + 1)
    for (const [k, p] of this.pending) if (p.id === id) this.cancel(k)
  }
  cancel(k) {
    const p = this.pending.get(k)
    if (!p) return
    this.pending.delete(k)
    clearTimeout(p.timer)
    p.abort.abort()
  }
  closePage(page) {
    for (const [k, p] of this.pending) if (p.page === page) this.cancel(k)
  }
  close() {
    if (this.authority.remote && this.account) this.authority.logout(this.account).catch(() => {})
    this.epoch++
    this.account = null
    this.grants = []
    for (const spec of this.directory) this.invalidate(spec.id)
    this.authority.close()
  }
  async mutate(kind, { pairCode, member, id, epoch, sequence } = {}) {
    if (this.busy) fail('BUSY')
    if (this.epoch !== epoch || this.sequence !== sequence) fail('STALE_CONTEXT')
    if (
      kind === 'login' &&
      (this.authority.remote ? member !== undefined : !Object.hasOwn(this.authority.members, member))
    )
      fail('INVALID_ARGUMENT')
    if (!['login', 'logout', 'revoke'].includes(kind)) fail('UNSUPPORTED')
    if (kind !== 'login' && !this.account) fail('LOGIN_REQUIRED')
    if (kind === 'revoke' && id !== '*' && !this.grants.some((g) => g.id === id)) fail('INVALID_ARGUMENT')
    this.busy = true
    const old = this.account
    const targets = this.directory.filter((spec) => kind !== 'revoke' || id === '*' || spec.id === id)
    for (const spec of targets) this.invalidate(spec.id)
    if (kind !== 'revoke') {
      this.epoch++
      this.grants = []
      this.account = null
      this.blocked.clear()
      this.siteState = null
    } else for (const spec of targets) this.blocked.add(spec.id)
    this.publish(targets.length === 1 ? id : null)
    try {
      if (this.authority.remote) {
        if (kind === 'revoke') {
          await this.authority.revoke(old, this.siteState, id)
          this.applySnapshot(await this.authority.refresh(old))
        } else {
          if (old) await this.authority.logout(old).catch((e) => {
            if (e.message !== 'LOGIN_REQUIRED') fail('LOGOUT_UNCONFIRMED')
          })
          if (kind === 'login') {
            const next = await this.authority.login(pairCode)
            const snapshot = await this.authority.refresh(next).catch(async (error) => {
              await this.authority.logout(next).catch(() => {})
              throw error
            })
            this.account = next
            this.applySnapshot(snapshot)
          }
        }
      } else if (kind === 'revoke') {
        await this.authority.call('/revoke', { login: old.login, id })
        this.grants = this.grants.filter((g) => id !== '*' && g.id !== id)
        for (const spec of targets) this.blocked.delete(spec.id)
      } else {
        if (old) await this.authority.call('/logout', { login: old.login })
        if (kind === 'login') {
          const next = await this.authority.call('/login', { member })
          this.grants = await this.authority.call('/grants', { login: next.login })
          this.account = next
        }
      }
    } finally {
      this.busy = false
      this.publish(targets.length === 1 ? id : null)
    }
    return this.snapshot()
  }
  binding(context) {
    const item = this.installed(context.id)
    if (!this.trusted(item) || item.generation !== context.generation) fail('POLICY_DENIED')
    const spec = this.directory.find((x) => x.id === context.id)
    if (this.blocked.has(spec.id)) fail('POLICY_DENIED')
    return spec
  }
  capture(context) {
    const spec = this.binding(context),
      account = this.account,
      epoch = this.epoch,
      fence = this.fences.get(spec.id)
    return {
      spec,
      account,
      // Invalidate extension-side pending consent references on revocation or identity change.
      continuationVersion: epoch + '/' + (fence || 0),
      guard: () => {
        this.binding(context)
        if (epoch !== this.epoch || this.fences.get(spec.id) !== fence || this.account !== account)
          fail('STALE_CONTEXT')
      },
    }
  }
  async state(context, resourceId) {
    const { spec, account, guard } = this.capture(context)
    if (spec.resourceId !== resourceId) fail('POLICY_DENIED')
    if (!account) return { state: 'signedOut' }
    if (this.remoteApp(spec.id)?.denied)
      fail(this.remoteApp(spec.id).denied === 'UNAVAILABLE' ? 'UNAVAILABLE' : 'POLICY_DENIED')
    const grant = this.grants.find((g) => g.id === spec.id)
    if (!grant) return { state: 'notGranted' }
    let session = this.sessions.get(spec.id)
    if (!session || session.expiresAt <= Date.now()) {
      // Coalesce concurrent reads, and never reinstall a capability after revocation.
      const request = this.authority.remote
        ? Promise.resolve(this.authority.token(spec, account, this.remoteApp(spec.id)))
        : this.authority.call('/issue', { login: account.login, id: spec.id })
      session = { request, ref: randomUUID(), expiresAt: Infinity }
      this.sessions.set(spec.id, session)
      request.catch(() => {
        if (this.sessions.get(spec.id) === session) this.sessions.delete(spec.id)
      })
    }
    const issued = await session.request
    guard()
    session.expiresAt = issued.expiresAt
    return {
      state: 'ready',
      session: {
        sessionRef: session.ref,
        resourceId,
        instanceRef: spec.instance,
        grantedGroups: grant.groups || ['base'],
        expiresAt: session.expiresAt,
      },
    }
  }
  async prepareCommand({ item, operation, context, input }) {
    const { spec, account, guard } = this.capture(item)
    const page = context.enterprisePage
    if (
      !this.authority.remote ||
      spec.version !== 2 ||
      !account ||
      context.caller !== 'page' ||
      !page ||
      page.closed ||
      page.development ||
      page.extensionId !== item.id ||
      page.owner !== context.owner ||
      context.extensionId !== item.id
    )
      fail('POLICY_DENIED')
    const target = this.remoteApp(item.id)
    const issued = this.authority.token(spec, account, target)
    const action = operation.enterprise.action
    const args = structuredClone(input)
    const key = randomUUID()
    let summary, intent
    const { commands } = require('./service-catalog.cjs').serviceFor(spec)
    if (!commands || !Object.hasOwn(commands, action)) fail('POLICY_DENIED')
    const recipe = commands[action]
    const preview = await this.authority.managed(spec, recipe.preview, issued.token, args)
    if (recipe.receipt === true) {
      if (!preview.intent || !preview.digest || !preview.summary) fail('POLICY_DENIED')
      intent = preview
      summary = account.label + ' · ' + intent.summary
    } else {
      if (!recipe.fields?.length || recipe.fields.some(k => preview[k] == null)) fail('POLICY_DENIED')
      summary = account.label + ' · ' + recipe.title + ' ' + recipe.fields.map(k => preview[k]).join(' · ')
    }
    guard()
    return {
      summary,
      guard,
      execute: async () => {
        guard()
        if (page.closed || context.signal?.aborted) fail('STALE_CONTEXT')
        if (!intent) return this.authority.managed(spec, action, issued.token, args, key)
        const { receipt } = await this.authority.receipt(
          account,
          issued.token,
          target.target.resourceKey,
          intent.digest,
        )
        guard()
        if (page.closed || context.signal?.aborted) fail('STALE_CONTEXT')
        const send = () =>
          this.authority.managed(spec, action, issued.token, { intent: intent.intent, receipt }, key)
        try {
          return await send()
        } catch (e) {
          guard()
          if (['ECONNRESET', 'UNAVAILABLE', 'ETIMEDOUT'].includes(e.message)) return send()
          throw e
        }
      },
    }
  }
  async operation(binding, method, input) {
    const { item, context, operation } = binding
    const identity = { id: item.id, generation: item.generation }
    const { spec, account, guard } = this.capture(identity)
    const page = context.enterprisePage
    if (!account) fail('LOGIN_REQUIRED')
    if (
      !page ||
      page.closed ||
      page.development ||
      context.caller !== 'page' ||
      context.extensionId !== item.id ||
      page.extensionId !== item.id ||
      page.owner !== context.owner ||
      context.signal?.aborted
    )
      fail('INTERACTION_REQUIRED')
    const policy = operation.enterprise
    if (!policy || policy.resourceId !== spec.resourceId || (operation.effect !== 'read' && !binding.command))
      fail('POLICY_DENIED')
    const feature = policy.requires[0]
    const access = feature === 'base' ? spec : spec.features?.[feature] || spec.extra
    if (!access || (access !== spec && access.feature !== feature)) fail('POLICY_DENIED')
    const grant = this.grants.find((g) => g.id === spec.id)
    const allowed = grant && (grant.groups || ['base']).includes(feature)
    if (method === 'invoke') {
      if (!allowed) fail('CONSENT_REQUIRED')
      const s = this.sessions.get(spec.id)
      if (spec.version === 2) {
        const command = policy.interaction === 'confirm'
        if (
          !this.authority.remote ||
          !exact(input, ['kind', 'sessionRef', 'action', 'args']) ||
          input.kind !== (command ? 'command' : 'query') ||
          input.action !== policy.action ||
          !exact(input.args, []) ||
          !s ||
          s.ref !== input.sessionRef ||
          s.expiresAt <= Date.now() ||
          !grant.scopes.includes(policy.action) ||
          command !== !!binding.command ||
          binding.executed
        )
          fail('POLICY_DENIED')
        const issued = await s.request
        guard()
        binding.executed = true
        const data = command
          ? await binding.command.execute()
          : await this.authority.managed(spec, policy.action, issued.token, binding.input)
        guard()
        if (page.closed || context.signal?.aborted) fail('STALE_CONTEXT')
        return data
      }
      if (
        !exact(input, ['kind', 'sessionRef', 'action', 'args']) ||
        input.kind !== 'query' ||
        input.action !== access.action ||
        input.action !== policy.action ||
        policy.interaction !== 'none' ||
        !input.args ||
        typeof input.args !== 'object' ||
        Array.isArray(input.args) ||
        Object.keys(input.args).length
      )
        fail('POLICY_DENIED')
      if (!s || s.ref !== input.sessionRef || s.expiresAt <= Date.now()) fail('CONSENT_REQUIRED')
      const issued = await s.request
      guard()
      const data = this.authority.remote
        ? await this.authority.query(spec, access.action, issued.token)
        : await this.authority.call('/business/' + spec.instance + '/' + access.action, {}, issued.token)
      guard()
      if (page.closed || context.signal?.aborted || s.expiresAt <= Date.now()) fail('STALE_CONTEXT')
      return { items: data.items.map((v) => String(v).slice(0, 180)) }
    }
    if (policy.action !== 'delegation.request' || policy.interaction !== 'consent') fail('POLICY_DENIED')
    if (method === 'getDecision') {
      if (!exact(input, ['requestRef'])) fail('INVALID_ARGUMENT')
      const p = this.pending.get(input?.requestRef)
      if (!p || p.page !== page || p.id !== item.id || p.op !== operation.id) fail('STALE_CONTEXT')
      return p.value
    }
    if (
      method !== 'beginConsent' ||
      !exact(input, ['resourceId', 'feature']) ||
      input.resourceId !== spec.resourceId ||
      input.feature !== feature
    )
      fail('INVALID_ARGUMENT')
    if (!grant && feature !== 'base') fail('CONSENT_REQUIRED')
    if (this.remoteApp(spec.id)?.denied) fail('POLICY_DENIED')
    if (allowed) {
      try {
        return await this.state(identity, spec.resourceId)
      } catch (e) {
        if (!this.authority.remote || e.message !== 'INTERACTION_REQUIRED') throw e
      }
    }
    for (const p of this.pending.values()) if (p.id === item.id && p.value.state === 'pending') fail('BUSY')
    if (this.pending.size >= 64) fail('BUSY')
    const k = randomUUID()
    const p = {
      id: item.id,
      page,
      op: operation.id,
      abort: new AbortController(),
      value: { state: 'pending', requestRef: k, expiresAt: Date.now() + 120000 },
    }
    if (this.authority.remote) p.value.expiresAt = Date.now() + 300000
    p.timer = setTimeout(() => this.cancel(k), this.authority.remote ? 305000 : 125000)
    p.timer.unref()
    this.pending.set(k, p)
    const done = async () => {
      const confirm = () =>
        this.confirm(
          context.owner,
          access === spec
            ? spec
            : {
                ...spec,
                scope: access.scope,
                permission: '新增权限 · ' + access.permission + '。保留已授予的权限。',
              },
          account.label,
          p.abort.signal,
        )
      guard()
      if (this.authority.remote) {
        const ok = await this.authority.consent(
          account,
          spec,
          feature,
          this.siteState,
          p.abort.signal,
          async () => {
            const answer = await confirm()
            guard()
            if (answer?.cancel === false) p.committing = true
            return answer
          },
        )
        guard()
        if (!ok) return { state: 'declined' }
        const next = await this.authority.refresh(account)
        guard()
        this.sessions.delete(spec.id)
        this.siteState.apps = this.siteState.apps.map((a) =>
          a.id === spec.id ? next.apps.find((n) => n.id === a.id) : a,
        )
        this.siteState.collectionVersion = next.collectionVersion
        this.siteState.policyVersion = next.policyVersion
        this.grants = this.siteState.apps.flatMap((a) => (a.grant ? [a.grant] : []))
        return this.state(identity, spec.resourceId)
      }
      const answer = await confirm()
      guard()
      if (page.closed || p.abort.signal.aborted || answer?.cancel !== false) return { state: 'declined' }
      if (this.busy) fail('BUSY')
      const grants = await this.authority.call('/consent', { id: item.id, login: account.login, feature })
      guard()
      this.sessions.delete(item.id)
      // Only merge this target. Other windows may be revoking unrelated grants.
      this.grants = [
        ...this.grants.filter((g) => g.id !== spec.id),
        ...grants.filter((g) => g.id === spec.id),
      ]
      return this.state(identity, spec.resourceId)
    }
    done()
      .then(
        (value) => {
          p.value = value
        },
        (e) => {
          p.value = { state: e.message === 'CANCELLED' ? 'cancelled' : 'blocked' }
        },
      )
      .finally(() => {
        p.committing = false
        if (this.pending.has(k)) this.publish(item.id)
      })
    return p.value
  }
}
module.exports = { Enterprise, envelope }
