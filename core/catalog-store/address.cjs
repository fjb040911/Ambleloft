const {validateSource} = require('./catalog.cjs');
const key = 'catalog-store.address.v1';

// A mirror changes transport only. Never accept a signing key or a source ID from a renderer.
function normalizeAddress(value, source) {
  if (typeof value !== 'string' || value.length > 2000) throw Error('STORE_INVALID_ADDRESS');
  const raw = value.trim();
  if (!/^https?:\/\/[^/]/i.test(raw) || /[\\?#\s\x00-\x1f\x7f]/.test(raw) || raw.split('/')[2].includes('@')) throw Error('STORE_INVALID_ADDRESS');
  try {
    const url = new URL(raw);
    if (!url.pathname.endsWith('/')) url.pathname += '/';
    return validateSource({...source, baseUrl:url.href}).baseUrl;
  } catch { throw Error('STORE_INVALID_ADDRESS'); }
}

async function storeAddress(store, managed = process.env.AMBLE_STORE_SOURCE_FILE !== undefined) {
  const source = store.source;
  if (managed || !source) {
    const locked = () => ({managed:true, address:null});
    return {read:locked, save:locked};
  }
  const official = source.baseUrl;
  const stored = await store.database.call('readSetting', {key});
  if (stored != null) {
    try { source.baseUrl = normalizeAddress(stored, source); }
    catch { /* Discard invalid local preferences and retain the pinned source. */ }
  }
  const read = () => ({managed:false, address:source.baseUrl === official ? null : source.baseUrl});
  let queue = Promise.resolve();
  function save(input) {
    const task = queue.then(async () => {
      const next = input === null ? official : normalizeAddress(input, source);
      if (next === source.baseUrl) return read();
      await store.database.call('writeSetting', {key, value:next === official ? null : next});
      // Workforce and extension updates share this verified source object.
      source.baseUrl = next;
      store.refreshing = null;
      store.publish();
      return read();
    });
    queue = task.catch(() => {});
    return task;
  }
  return {read, save};
}
module.exports = {storeAddress, normalizeAddress};
