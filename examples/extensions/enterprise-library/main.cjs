'use strict'
exports.activate = (context) => {
  const auth = context.enterpriseAuth
  if (!auth) throw Error('Enterprise SDK required')
  const pending = new Map()
  for (const [feature, connect, list, action] of [
    ['base', 'connect', 'list', 'documents.list'],
    ['history', 'enableHistory', 'history', 'documents.history'],
  ]) {
    context.subscriptions.push(
      context.operations.register(connect, async (input, call) => {
        const key = call.continuationKey
        for (const [k, v] of pending) if (v.expiresAt <= Date.now()) pending.delete(k)
        if (input.check && !pending.has(key)) return { state: 'cancelled' }
        const result = pending.has(key)
          ? await call.enterpriseAuth.getDecision(pending.get(key).requestRef)
          : await call.enterpriseAuth.beginConsent({ resourceId: 'docs', feature })
        if (!result.ok) {
          pending.delete(key)
          return { state: result.reason }
        }
        const value = result.value
        if (value.state === 'pending') pending.set(key, value)
        else pending.delete(key)
        return { state: value.state }
      }),
    )
    context.subscriptions.push(
      context.operations.register(list, async (_, call) => {
        const status = await auth.getState('docs')
        if (!status.ok) return { state: status.reason }
        if (status.value.state !== 'ready') return { state: status.value.state }
        if (!status.value.session.grantedGroups.includes(feature)) return { state: 'notGranted' }
        const out = await call.enterpriseAuth.invoke({
          sessionRef: status.value.session.sessionRef,
          kind: 'query',
          action,
          args: {},
        })
        return out.ok ? { state: 'ready', items: out.value.items } : { state: out.reason }
      }),
    )
  }
}
