// A run's provider is historical evidence. Resolve its next turn separately.
function followsDefault(run, catalog) {
  return !!(run && (run.followDefaultProvider || (run.providerId
    ? catalog.removedIds?.includes(run.providerId)
    : catalog.legacyDefaultRuns?.includes(run.id))));
}
function affectedRuns(catalog, id, runs) {
  const service = catalog.providers.find(item => item.id === id);
  if (!service) throw Error('模型服务不存在');
  const sameEndpoint = catalog.providers.filter(item => item.baseUrl === service.baseUrl);
  return runs.filter(run => {
    if (followsDefault(run, catalog)) return id === catalog.defaultId;
    if (run.providerId) return run.providerId === id;
    return run.baseUrl === service.baseUrl && (sameEndpoint.length === 1 || (service.models || [service.model]).includes(run.model));
  });
}
function removalImpact(catalog, id, runs) {
  const affected = affectedRuns(catalog, id, runs);
  const replacement = catalog.providers.find(p => p.id !== id && (id === catalog.defaultId || p.id === catalog.defaultId));
  return {replacementId:replacement?.id || null, tasks:affected.length, projects:new Set(affected.map(r => r.projectId).filter(Boolean)).size};
}
module.exports = {followsDefault, affectedRuns, removalImpact};
