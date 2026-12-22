import electron from 'electron'
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import path from 'node:path'

const empty = process.argv.includes('--empty')
const profile = path.join(homedir(), empty ? '.ambleloft-enterprise-empty' : '.ambleloft-enterprise-demo')
const env = { ...process.env, ATELIER_DEV: '0' }
delete env.ELECTRON_RUN_AS_NODE
const desktop = spawn(
  electron,
  ['.', '--enterprise-demo', ...(empty ? ['--enterprise-no-examples'] : []), '--user-data-dir=' + profile],
  { stdio: 'inherit', env },
)
desktop.once('exit', (code) => {
  process.exitCode = code ?? 1
})
