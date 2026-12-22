'use strict'
const fs = require('node:fs')
const path = require('node:path')

// Host registration is independent of anything declared by an extension.
function registrations(directory, pins) {
  const out = Object.create(null)
  for (const { id, resourceId, serviceId, version = 1 } of directory) {
    if (Object.hasOwn(out, id) || !Object.hasOwn(pins, id) || !/^[a-f0-9]{64}$/.test(pins[id]) ||
        !resourceId || !Number.isInteger(version)) throw Error('Invalid service registration')
    out[id] = Object.freeze({ digest: pins[id], resourceId, serviceId, version })
  }
  return Object.freeze(out)
}

// Runs on the checked, link-free package snapshot. Bind before installation,
// permission diff, handler registration and expert discovery, never at request time.
function effectiveManifest(root, result, validator, digest, registry) {
  const { manifest: base, extensionId } = result
  const site = registry && Object.hasOwn(registry, extensionId) ? registry[extensionId] : null
  if (site && digest !== site.digest) throw Error('Unapproved service revision')
  const file = path.join(root, 'service-binding.json')
  let bound = base
  if (fs.existsSync(file)) {
    if (base.authentication?.managedResources || fs.statSync(file).size > 1024 * 1024)
      throw Error('Invalid service binding')
    const binding = JSON.parse(fs.readFileSync(file, 'utf8'))
    const keys = Object.keys(binding).sort().join()
    if (!['authentication,home,operations,requiredCapabilities',
          'authentication,home,operations,requiredCapabilities,workspaceViews'].includes(keys) ||
        // Legacy approved archives have a separate entry. New bindings share the exact validated home.
        !(binding.home?.webRoot === 'service-web' ||
          (binding.home?.webRoot === 'web' && require('node:util').isDeepStrictEqual(binding.home, base.contributes?.home))) ||
        binding.home.entry !== 'index.html' ||
        !fs.statSync(path.join(root, binding.home.webRoot, binding.home.entry)).isFile() ||
        !binding.requiredCapabilities?.enterpriseDelegation || !binding.operations?.length)
      throw Error('Invalid service binding')
    // The same logical action can have a different wire schema, but may not
    // silently change its handler, identity or effect across service contracts.
    if (!Array.isArray(binding.operations) || Object.keys(binding.authentication || {}).join() !== 'managedResources')
      throw Error('Invalid service contract')
    for (const op of binding.operations) {
      const prior = base.operations?.find(o => o.handler === op.handler || o.id === op.id)
      if (prior && (prior.id !== op.id || prior.handler !== op.handler || prior.effect !== op.effect))
        throw Error('Conflicting operation identity')
    }
    const { specVersion, publisher, name, version, displayName, description, engines, main } = base
    bound = { specVersion, publisher, name, version, displayName, engines, main,
      ...(description === undefined ? {} : { description }),
      permissions: [], requiredCapabilities: binding.requiredCapabilities,
      authentication: binding.authentication, contributes: { home: binding.home }, operations: binding.operations }
    const check = validator.validateManifest(bound, { defaultMessages: result.dictionaries?.default || {} })
    if (!check.ok || check.extensionId !== extensionId)
      throw Error('Invalid service contract: ' + check.errors.map(e => e.path + ': ' + e.message).join('; '))
    // A page-only projection is presentation metadata. Never inherit a directory,
    // project tree, projectPage, experts, commands or local credential permissions.
    if (Object.hasOwn(binding, 'workspaceViews')) {
      const ids = binding.workspaceViews
      const ws = base.contributes?.workspace
      if (!ws?.sidebar || binding.home.webRoot !== 'web' || !Array.isArray(ids) ||
          !ids.length || ids.length > ws.views.length || new Set(ids).size !== ids.length)
        throw Error('Invalid service workspace')
      const views = ids.map(id => {
        const page = ws.views.find(v => v.id === id && v.type === 'page')
        if (!page) throw Error('Invalid service workspace page')
        return { id, type:'page', title:page.title }
      })
      const items = views.map(({id}) => {
        const link = ws.sidebar.sections.flatMap(section => section.items || []).find(i => i.view === id)
        if (!link) throw Error('Missing service workspace navigation')
        return { view:id, icon:link.icon }
      })
      if (site) result.pageWorkspace = { title:ws.title, icon:ws.icon, views,
        sidebar:{sections:[{type:'navigation',items}]} }
    }
    if (registry && !site) throw Error('Missing service registration')
  }
  if (!site) return base
  const resources = bound.authentication?.managedResources
  if (resources?.length !== 1 || resources[0].id !== site.resourceId || resources[0].contractMajor !== site.version ||
      (site.serviceId && resources[0].serviceId !== site.serviceId))
    throw Error('Service contract does not match registration')
  return bound
}

function sameBinding(left, right) {
  return left?.requiredCapabilities?.enterpriseDelegation === right?.requiredCapabilities?.enterpriseDelegation
}
module.exports = { registrations, effectiveManifest, sameBinding }
