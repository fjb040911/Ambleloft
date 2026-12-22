'use strict'
const { Enterprise, envelope } = require('../core/auth/enterprise/index.cjs')
const { openSite } = require('../core/auth/enterprise/site.cjs')
const path = require('node:path')
const os = require('node:os')

// Site configuration selects IDs only. Pins, consent text and routes belong to the host.
function installHostAccount({ openBrowser, ...options }) {
  const bootstrap = require('../package.json').ambleloftSite
  const directory = bootstrap
    ? require('electron').app.getPath('userData')
    : path.join(os.homedir(), '.ambleloft-local-account')
  const catalog = require('../core/auth/enterprise/local-services.json')
  const { service } = options
  let selected = Object.keys(catalog)
  if (!bootstrap) {
    selected = []
    try {
      const ids = JSON.parse(require('node:fs').readFileSync(path.join(directory, 'services.json'), 'utf8'))
      if (Array.isArray(ids)) selected = ids
    } catch {
      /* Unprovisioned accounts remain optional. */
    }
  }
  const localConfig = { directory: [], pins: {} }
  for (const [id, { spec, digest }] of Object.entries(catalog)) {
    const current = service.items.find((item) => item.id === id)
    // A direct installation and a delegated installation have different manifests.
    // Never silently change a persisted contract or upgrade a running workspace.
    if (
      !selected.includes(id) ||
      (!bootstrap && current && !current.manifest.requiredCapabilities?.enterpriseDelegation)
    )
      continue
    localConfig.directory.push(spec)
    localConfig.pins[id] = digest
  }
  if (localConfig.directory.length) service.packages.bindServices(localConfig.directory, localConfig.pins)
  const authority = openSite({
    directory,
    localConfig,
    bootstrap,
    accountOnly: !localConfig.directory.length,
    database: service.database,
    encryption: service.options.encryption,
    openBrowser,
  })
  return attachAccount({ ...options, authority, pins: authority.pins })
}

function attachAccount({ service, authority, pins, windows, profileId, pageHost, ipcMain, authorize }) {
  const { directory } = authority
  const broker = new Enterprise({
    service,
    authority,
    pins,
    confirm: (owner, spec, label, signal) =>
      pageHost.interactions.request(
        owner,
        {
          kind: 'enterpriseConsent',
          extensionName: spec.name,
          extensionId: spec.id,
          title: spec.service,
          project: label,
          capabilities: [spec.scope],
          description: spec.permission,
        },
        signal,
      ),
    notify(id, sequence) {
      windows.broadcast(profileId, 'enterprise:changed')
      for (const spec of directory) {
        if (id && spec.id !== id) continue
        const e = service.hosts.entries.get(spec.id)
        if (e?.state === 'active' && !e.blocked)
          service.hosts.send(e, {
            type: 'enterpriseChanged',
            change: { resourceId: spec.resourceId, sequence },
          })
        for (const page of pageHost.owners.values()) {
          if (page.extensionId !== spec.id || page.closed || page.view?.webContents.isDestroyed()) continue
          page.enterpriseSequence = sequence
          page.view?.webContents.send('extension-page:context', pageHost.context(page))
        }
      }
    },
  })
  service.enterprise = broker
  if (authority.remote)
    authority.timer = setInterval(() => broker.poll(), authority.accountOnly ? 5000 : 1200)
  let loginOwner
  ipcMain.handle('enterprise:cancelLogin', (event) => {
    authorize(event)
    if (event.sender === loginOwner) authority.cancelLogin?.()
  })
  for (const kind of ['login', 'logout', 'revoke']) {
    ipcMain.handle('enterprise:' + kind, (event, input) =>
      envelope(async () => {
        authorize(event)
        if (
          !input ||
          Object.keys(input).some(
            (k) =>
              ![
                'epoch',
                'sequence',
                ...(kind === 'login' && authority.device ? ['pairCode'] : []),
                kind === 'login' ? 'member' : kind === 'revoke' ? 'id' : '',
              ].includes(k),
          )
        )
          throw Error('INVALID_ARGUMENT')
        if (kind !== 'login' || broker.busy) return broker.mutate(kind, input)
        loginOwner = event.sender
        const cancel = () => authority.cancelLogin?.()
        loginOwner.once('destroyed', cancel)
        try {
          return await broker.mutate(kind, input)
        } finally {
          loginOwner.removeListener('destroyed', cancel)
          loginOwner = null
        }
      }),
    )
  }
  return broker
}
module.exports = { installHostAccount, attachAccount }
