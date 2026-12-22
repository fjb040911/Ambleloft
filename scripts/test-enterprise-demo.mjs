import { _electron as electron } from '@playwright/test'
import { mkdtemp, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const root = await mkdtemp(path.join(tmpdir(), 'amble-enterprise-'))
let app, host
async function capture(name) {
  const folder = process.env.AMBLE_ENTERPRISE_SCREENSHOTS
  if (!folder) return
  await mkdir(folder, { recursive: true })
  await delay(350)
  await host.screenshot({ path: path.join(folder, name + '.png') })
}
async function start(...flags) {
  app = await electron.launch({
    args: ['.', '--user-data-dir=' + root, '--enterprise-demo', ...flags],
    env: { ...process.env, ATELIER_DEV: '0' },
    timeout: 15000,
  })
  host = await app.firstWindow({ timeout: 12000 })
  host.setDefaultTimeout(8000)
}
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const button = (name, parent = host) => parent.getByRole('button', { name, exact: typeof name === 'string' })
const click = async name => {
  if (name === '登录 Ambleloft') await button('账号与帮助').click()
  await button(name).click()
  if (['张三','李文琪'].includes(name)) {
    await button('账号与扩展授权').click()
    await button('账号与扩展授权').waitFor({state:'hidden'})
  }
}
const view = (code) =>
  app.evaluate(({ webContents }, script) => {
    const w = webContents.getAllWebContents().find((w) => w.getURL().startsWith('amble-extension://'))
    return w?.executeJavaScript(script)
  }, code)
async function wait(text) {
  for (let i = 0; i < 100; i++) {
    if ((await view('document.body?.innerText'))?.includes(text)) return
    await delay(80)
  }
  throw Error('Missing extension text ' + text)
}
async function press(selector = 'button') {
  for (let i = 0; i < 80; i++) {
    if (
      await view(
        `(()=>{const b=document.querySelector(${JSON.stringify(selector)});if(!b||b.hidden||b.disabled)return false;b.click();return true})()`,
      )
    )
      return
    await delay(50)
  }
  throw Error('Button unavailable ' + selector)
}
try {
  await start('--enterprise-no-examples')
  await click('登录 Ambleloft')
  await click('使用张三登录')
  await click('张三')
  await button('已授权 0').waitFor()
  assert.ok((await host.evaluate(() => window.desktop.enterprise.snapshot())).apps.every((a) => !a.installed))
  await app.close()
  console.log('PASS: host login before either package is installed')
  await start()
  await button('账号与帮助').waitFor()
  await capture('home')
  await click('登录 Ambleloft')
  await click('使用张三登录')
  await button('张三').waitFor()
  await button(/团队知识库/, host.locator('[aria-label="企业扩展"]')).click()
  await wait('申请访问')
  await press()
  await click('允许访问')
  await wait('模拟电路设计规范')
  await wait('查看版本记录')
  const history = () => press('#history')
  await history()
  await button('允许访问').waitFor()
  await capture('increment')
  await click('取消')
  await wait('仍可阅读文档')
  await wait('模拟电路设计规范')
  await history()
  await click('允许访问')
  await wait('增补可靠性要求')
  await click('张三')
  await click('全部扩展 2')
  await click('打开扩展')
  await wait('申请访问')
  await press()
  await click('允许访问')
  await wait('ADC-001')
  await click('张三')
  await button('已授权 2').waitFor()
  await capture('grants')
  await button('撤销', host.locator('[data-enterprise="demo.library"]')).click()
  await click('确认撤销')
  await button('已授权 1').waitFor()
  await click('返回应用')
  await wait('ADC-001')
  await press()
  await wait('ADC-001')
  await click('张三')
  await click('全部扩展 2')
  await click('打开扩展')
  await wait('申请访问')
  assert.doesNotMatch(await view('document.body.innerText'), /模拟电路|可靠性/)
  await press()
  await click('取消')
  await wait('未授予访问权限')
  await press()
  await click('允许访问')
  await wait('模拟电路设计规范')
  await wait('查看版本记录')
  await click('张三')
  await click('切换账号')
  await click('使用李文琪登录')
  await button('已授权 0').waitFor()
  await click('返回应用')
  await wait('申请访问')
  await press()
  await click('允许访问')
  await wait('验证报告归档指南')
  assert.doesNotMatch(await view('document.body.innerText'), /模拟电路/)
  await click('李文琪')
  await click('退出登录')
  await click('确认退出')
  await click('返回应用')
  await wait('请先在 Ambleloft')
  await click('登录 Ambleloft')
  await click('使用张三登录')
  await wait('模拟电路设计规范')
  const opened = app.waitForEvent('window', { timeout: 10000 })
  await host.evaluate(() => window.desktop.newWindow())
  const second = await opened
  await button('张三', second).click({ timeout: 8000 })
  await button('账号与扩展授权',second).click()
  await button('已授权 2', second).waitFor()
  await button('撤销全部授权', second).click()
  await button('确认撤销', second).click()
  await button('已授权 0', second).waitFor()
  await wait('申请访问')
  assert.doesNotMatch(await view('document.body.innerText'), /模拟电路/)
  await button('张三').waitFor()
  await second.close()
  await click('张三')
  await button('已授权 0').waitFor()
  await click('返回应用')
  await wait('申请访问')
  console.log('PASS: independent grants, incremental consent, switch, sign-out and two-window revoke')
  await app.close()
  app = null
  host = null
  await start()
  await click('登录 Ambleloft')
  await click('使用李文琪登录')
  await click('李文琪')
  await button('已授权 1').waitFor()
  await click('撤销全部授权')
  await click('确认撤销')
  await button('已授权 0').waitFor()
  console.log('PASS: re-login after restart restores only the current user’s grants')
} catch (e) {
  console.log(String(e).slice(0, 600))
  if (host) {
    console.log((await host.locator('body').innerText()).slice(-600))
    console.log(await view('document.body?.innerText'))
  }
  process.exitCode = 1
} finally {
  await app?.close()
  await rm(root, { recursive: true, force: true, maxRetries: 5 })
}
