'use strict'
// Development-only, loopback authority + two resource APIs. Only grants survive restart.
const http = require('node:http')
const { randomUUID } = require('node:crypto')
const members = { zhang: '张三', li: '李文琪' }
const directory = [
  {
    id: 'demo.library',
    name: '团队知识库',
    resourceId: 'docs',
    action: 'documents.list',
    scope: 'documents.read',
    extra: {
      feature: 'history',
      scope: 'documents.history.read',
      action: 'documents.history',
      permission: '查看共享文档的版本记录',
    },
    instance: 'knowledge-sh',
    permission: '搜索并阅读团队共享文档',
    service: '研发知识空间',
  },
  {
    id: 'demo.review',
    name: '工程评审助手',
    resourceId: 'reviews',
    action: 'reviews.list',
    scope: 'review.summary.read',
    instance: 'reviews-sh',
    permission: '查看本人参与的工程评审摘要',
    service: '工程评审服务',
  },
]
const content = {
  'demo.library': {
    zhang: ['模拟电路设计规范 · 第 3 版', '工艺库使用指南 · 28 nm', '设计评审准备清单'],
    li: ['验证报告归档指南', '测试平台命名规范'],
  },
  'demo.review': {
    zhang: ['ADC-001 · 高速 ADC　待确认工艺角覆盖', 'ADC-002 · 低功耗 ADC　噪声评审已通过'],
    li: ['ADC-002 · 低功耗 ADC　补充测试记录'],
  },
}
async function startMock(database) {
  const key = 'demo.enterprise.grants.v1',
    control = randomUUID()
  let grants = (await database.call('readSetting', { key })) || []
  const sessions = new Map(),
    tokens = new Map()
  let queue = Promise.resolve()
  const denied = () => {
    throw Error('POLICY_DENIED')
  }
  async function dispatch(route, bearer, input) {
    if (route.startsWith('/business/')) {
      const t = tokens.get(bearer)
      if (
        !t ||
        !sessions.has(t.login) ||
        t.expiresAt <= Date.now() ||
        !grants.some((g) => g.grant === t.grant && g.member === t.member && g.id === t.id) ||
        !route.startsWith('/business/' + t.instance + '/')
      )
        denied()
      const action = route.slice(('/business/' + t.instance + '/').length)
      if (t.extra && action === t.extra.action && t.groups.includes(t.extra.feature)) {
        return {
          items:
            t.member === 'zhang'
              ? ['设计规范 v3 · 增补可靠性要求', '设计规范 v2 · 更新验收标准']
              : ['归档指南 v2 · 更新目录结构'],
        }
      }
      if (action !== t.action) denied()
      return { items: content[t.id][t.member] }
    }
    if (bearer !== control) denied()
    if (route === '/login') {
      if (!Object.hasOwn(members, input.member)) denied()
      const login = randomUUID()
      sessions.set(login, input.member)
      return { login, member: input.member, label: members[input.member] }
    }
    const member = sessions.get(input.login)
    if (!member) denied()
    if (route === '/logout') {
      sessions.delete(input.login)
      for (const [id, t] of tokens) if (t.login === input.login) tokens.delete(id)
      return {}
    }
    const list = () => grants.filter((g) => g.member === member)
    if (route === '/grants') return list()
    const spec = directory.find((row) => row.id === input.id)
    if (route === '/revoke') {
      if (!spec && input.id !== '*') denied()
      const next = grants.filter((g) => g.member !== member || (spec && g.id !== spec.id))
      await database.call('writeSetting', { key, value: next })
      grants = next
      for (const [id, t] of tokens) if (!next.some((g) => g.grant === t.grant)) tokens.delete(id)
      return list()
    }
    if (!spec) denied()
    let grant = list().find((g) => g.id === spec.id)
    if (route === '/consent') {
      const feature = input.feature
      if (feature !== 'base' && (!spec.extra || feature !== spec.extra.feature || !grant)) denied()
      if (!grant || !(grant.groups || ['base']).includes(feature)) {
        const groups = feature === 'base' ? ['base'] : ['base', feature]
        const next = [
          ...grants.filter((g) => g !== grant),
          { id: spec.id, member, groups, grant: randomUUID(), since: Date.now() },
        ]
        await database.call('writeSetting', { key, value: next })
        grants = next
      }
      return list()
    }
    if (route !== '/issue' || !grant) denied()
    for (const [key, t] of tokens)
      if (t.expiresAt <= Date.now() || (t.login === input.login && t.id === spec.id)) tokens.delete(key)
    const token = randomUUID(),
      expiresAt = Date.now() + 300000
    tokens.set(token, {
      ...spec,
      groups: grant.groups || ['base'],
      login: input.login,
      grant: grant.grant,
      member,
      expiresAt,
    })
    return { token, expiresAt }
  }
  const server = http.createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json')
    res.setHeader('Cache-Control', 'no-store')
    try {
      if (req.method !== 'POST' || req.headers.origin || !req.headers.authorization?.startsWith('Bearer '))
        denied()
      let raw = ''
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 4096) denied()
      }
      const run = queue.then(() => dispatch(req.url, req.headers.authorization.slice(7), JSON.parse(raw)))
      queue = run.catch(() => {})
      res.end(JSON.stringify(await run))
    } catch {
      res.writeHead(403)
      res.end('{}')
    }
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  const origin = 'http://127.0.0.1:' + server.address().port
  async function call(route, input, token = control) {
    const r = await fetch(origin + route, {
      method: 'POST',
      body: JSON.stringify(input),
      redirect: 'error',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(5000),
    })
    if (!r.ok) denied()
    return r.json()
  }
  return {
    call,
    members,
    directory,
    org: '芯源研发中心',
    close() {
      tokens.clear()
      sessions.clear()
      server.close()
      server.closeAllConnections()
    },
  }
}
module.exports = { members, directory, startMock }
