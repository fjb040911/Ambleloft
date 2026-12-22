const statusLine = document.querySelector('[role=status]'),
  button = document.querySelector('button'),
  list = document.querySelector('ul')
const historyButton = document.querySelector('#history'),
  versions = document.querySelector('#versions')
historyButton.onclick = () => connect('enableHistory')
const run = async (method, args = {}) => {
  const result = await window.ambleExtension.invoke('demo.library.' + method, args)
  if (!result.ok) return { state: result.error.code }
  return result.value
}
let generation = 0,
  waiting = false
async function refresh() {
  const stamp = ++generation
  list.replaceChildren()
  versions.replaceChildren()
  historyButton.hidden = true
  button.hidden = true
  statusLine.textContent = '正在检查授权…'
  const { state, items } = await run('list')
  if (stamp !== generation) return
  if (state === 'signedOut') {
    statusLine.textContent = '请先在 Ambleloft 右上角登录企业账号。'
    return
  }
  if (state === 'ready') {
    for (const title of items) {
      const li = document.createElement('li')
      li.textContent = title
      list.append(li)
    }
    statusLine.textContent = '已授权 · ' + items.length + ' 项　可在「设置 → 账号」撤销访问'
    button.textContent = '刷新数据'
    button.onclick = refresh
    const history = await run('history')
    if (stamp !== generation) return
    historyButton.hidden = history.state !== 'notGranted'
    if (history.state === 'ready') {
      for (const note of history.items) {
        const li = document.createElement('li')
        li.textContent = note
        versions.append(li)
      }
    }
  } else if (state==='INTERACTION_REQUIRED'){
    statusLine.textContent='已有授权，请通过企业身份服务恢复本机连接。'
    button.textContent='恢复连接'
    button.onclick=()=>connect('connect')
  } else if(state==='POLICY_DENIED'){
    statusLine.textContent='暂无访问权限。请联系管理员检查服务分配与扩展准入。'
    return
  } else if (state === 'notGranted') {
    statusLine.textContent = '尚未授权。仅申请读取权限。'
    button.textContent = '申请访问'
    button.onclick = () => connect('connect')
  } else {
    statusLine.textContent = '暂时无法读取，请检查宿主账号及授权。'
    button.textContent = '重新检查'
    button.onclick = refresh
  }
  button.hidden = false
}
async function connect(method) {
  historyButton.disabled = true
  waiting = true
  button.disabled = true
  try {
    let reply = await run(method)
    while (reply.state === 'pending') {
      await new Promise((resolve) => setTimeout(resolve, 400))
      reply = await run(method, { check: true })
    }
    waiting = false
    await refresh()
    if (reply.state === 'declined' || reply.state === 'cancelled')
      statusLine.textContent =
        method === 'connect' ? '未授予访问权限。可随时重新申请。' : '未授权版本记录，仍可阅读文档。'
  } finally {
    historyButton.disabled = false
    waiting = false
    button.disabled = false
  }
}
let sequence
window.ambleExtension.onHostContextChanged((ctx) => {
  if (sequence === ctx.enterpriseSequence) return
  sequence = ctx.enterpriseSequence
  generation++
  list.replaceChildren()
  versions.replaceChildren()
  historyButton.hidden = true
  if (!waiting) refresh()
})
refresh()
