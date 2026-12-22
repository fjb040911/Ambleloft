import electron from 'electron'
import { spawn } from 'node:child_process'
import path from 'node:path'
import { homedir } from 'node:os'
import { existsSync } from 'node:fs'
const device = process.argv.includes('--second') ? 'desktop2' : 'desktop'
const config = path.resolve('../ambleloft-platform/.local/clients', device)
if (!existsSync(path.join(config, 'site.json')) || !existsSync('dist/index.html'))
  throw Error('请先启动 ambleloft-platform 并运行 npm run build:enterprise')
const env = { ...process.env, ATELIER_DEV: '0' }
delete env.ELECTRON_RUN_AS_NODE
const child = spawn(
  electron,
  [
    '.',
    '--enterprise-site=' + config,
    '--user-data-dir=' + path.join(homedir(), '.ambleloft-site-' + device),
  ],
  { env, stdio: 'inherit' },
)
child.on('exit', (code) => {
  process.exitCode = code ?? 1
})
