'use strict'
const path = require('node:path')

async function install({
  service,
  database,
  windows,
  profileId,
  pageHost,
  ipcMain,
  authorize,
  examples,
  remote,
}) {
  const { directory } = remote || require('../core/auth/enterprise/mock.cjs')
  const pins = remote?.pins || require('../examples/enterprise-pins.json')
  if (remote) {
    const reviewed = require('../examples/enterprise-pins.json')
    if (directory.some((spec) => !Object.hasOwn(reviewed, spec.id) || pins[spec.id] !== reviewed[spec.id]))
      throw Error('Unapproved enterprise site package')
  }
  const catalog = require('../examples/site-services.json')
  service.packages.bindServices(directory.map(spec => {
    if (!Object.hasOwn(catalog, spec.id)) return spec
    const { serviceId } = require('../core/auth/enterprise/service-catalog.cjs').serviceFor(spec)
    return { ...spec, serviceId }
  }), pins)
  // Never trust a directory or a publisher name alone. Check the exact demo revision.
  for (const spec of examples ? directory : []) {
    const revision = pins[spec.id]
    const existing = service.items.find((i) => i.id === spec.id)
    if (existing?.active === revision) {
      if (existing.manifest?.requiredCapabilities?.enterpriseDelegation !== (spec.version || 1))
        throw Error('Service binding changed. Use an isolated site profile.')
      continue
    }
    const entry = Object.hasOwn(catalog, spec.id) && catalog[spec.id]
    const source = entry
      ? path.resolve(__dirname, entry.history?.[revision] || entry.archive)
      : path.resolve(__dirname, '../examples/extensions/enterprise-' + spec.id.split('.')[1])
    await service.installPackage(source, entry ? 'archive' : 'directory', (r) => {
      if (r.id !== spec.id || r.digest !== revision)
        throw Error('Unapproved enterprise demo package: ' + spec.id)
      return true
    })
  }
  const authority = remote || (await require('../core/auth/enterprise/mock.cjs').startMock(database))
  return require('./host-account.cjs').attachAccount({service,authority,pins,windows,profileId,pageHost,ipcMain,authorize})
}
module.exports = { install }
