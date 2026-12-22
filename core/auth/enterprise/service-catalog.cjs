'use strict'
// Host-reviewed routes and confirmation recipes. These never come from the
// extension or from runtime page input.
const local = require('./local-services.json')
function serviceFor(spec) {
  if (Object.hasOwn(local, spec.id) && local[spec.id].spec === spec) return local[spec.id].route
  const catalog = require('../../../examples/site-services.json')
  const entry = Object.hasOwn(catalog, spec.id) && catalog[spec.id]
  if (!entry || entry.resourceId !== spec.resourceId || entry.version !== spec.version)
    throw Error('POLICY_DENIED')
  return entry
}
module.exports = { serviceFor }
