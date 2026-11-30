// Walk only the selected discussion branch, starting with the most recent round.
function discussionLineage(requests, latest) {
  const byId = new Map(requests.map(request => [request.id, request]));
  const lineage = [], seen = new Set();
  for (let round = latest; round && round.spaceId === latest.spaceId && round.mode === 'discussion' && !seen.has(round.id); round = byId.get(round.replyTo)) {
    seen.add(round.id);
    lineage.push(round);
  }
  return lineage;
}

// Resolve the destination for a user-initiated round before recording or dispatching it.
async function resolveRemovedChoice(providers, requested, previous, hasHistory, confirm, historySource) {
  if (!providers?.list) return requested;
  const catalog = await providers.list();
  const retired = id => !!id && catalog.removedIds?.includes(id);
  // A different participant's destination cannot establish consent for a retired binding.
  previous ||= retired(requested?.providerId) ? requested : historySource;
  const follows = requested?.followDefaultProvider || retired(requested?.providerId) || (!requested?.providerId && previous?.followDefaultProvider);
  if (!follows && !retired(previous?.providerId) && !previous?.followDefaultProvider) return requested;
  const id = follows ? catalog.defaultId : requested?.providerId || catalog.defaultId;
  const target = catalog.providers.find(provider => provider.id === id);
  if (!target) throw Error('请先添加模型服务，再继续对话。');
  if (hasHistory && (previous?.providerId !== id || previous?.baseUrl && previous.baseUrl !== target.baseUrl)) {
    if (!await confirm?.(target)) throw Error('已取消切换模型服务。');
  }
  return {providerId:id, model:follows ? target.model : requested?.model || target.model,
    baseUrl:target.baseUrl, followDefaultProvider:!!(follows || (previous?.followDefaultProvider || retired(previous?.providerId)) && id === catalog.defaultId)};
}
module.exports = {resolveRemovedChoice, discussionLineage};
