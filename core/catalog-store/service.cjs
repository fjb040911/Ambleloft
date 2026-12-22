const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const {listingCategories} = require('./discovery-categories.cjs');
const {PackageStore} = require('../extensions/packages.cjs');
const {installationOrigin, catalogEntries, isRuntimePackage, validateSource, verifyEnvelope, checkCompatibility, hashDirectory, MAX_CATALOG, MAX_ARTIFACT} = require('./catalog.cjs');

// Packaged and source builds share the pinned, public Store. An explicit local
// configuration still overrides it; invalid overrides fail closed.
async function loadSources(file = process.env.AMBLE_STORE_SOURCE_FILE ?? path.join(__dirname, 'sources.json')) {
  if (!file) return [];
  const stat = await fs.stat(file); if (!stat.isFile() || stat.size > 16000) throw Error('STORE_INVALID_SOURCE_FILE');
  const values = JSON.parse(await fs.readFile(file, 'utf8'));
  // Settings can override the transport address of the one pinned source.
  if (!Array.isArray(values) || values.length > 1) throw Error('STORE_INVALID_SOURCE_FILE');
  return values.map(validateSource);
}
async function download(url, limit, {signal, fetcher = fetch, timeout = 30000, body} = {}) {
  const controller = new AbortController(), abort = () => controller.abort();
  signal?.addEventListener('abort', abort, {once: true}); if (signal?.aborted) abort();
  const timer = setTimeout(abort, timeout); let response;
  try {
    response = await fetcher(url, {redirect: 'error', signal: controller.signal, ...(body ? {method:'POST',body,headers:{'Content-Type':'application/json'}} : {})});
    if (!response.ok || !response.body) throw Error('STORE_DOWNLOAD_FAILED');
    const length = response.headers.get('content-length');
    if (length && (!/^\d+$/.test(length) || Number(length) > limit)) throw Error('STORE_DOWNLOAD_TOO_LARGE');
    const parts = []; let size = 0;
    for await (const chunk of response.body) { size += chunk.length; if (size > limit) throw Error('STORE_DOWNLOAD_TOO_LARGE'); parts.push(chunk); }
    if (controller.signal.aborted) throw Error('STORE_DOWNLOAD_CANCELLED');
    return Buffer.concat(parts);
  } finally { controller.abort(); clearTimeout(timer); signal?.removeEventListener('abort', abort); }
}
class CatalogStore {
  constructor({directory, database, skills, extensions, sources = [], publish = () => {}, fetcher, now = Date.now, hostVersion = require('../../package.json').version}) {
    this.root = path.join(directory, 'catalog-store'); this.database = database; this.skills = skills; this.extensions = extensions;
    this.sources = sources.map(validateSource); this.defaultAddress = this.sources[0]?.baseUrl; this.publish = publish; this.fetcher = fetcher; this.now = now; this.hostVersion = hostVersion;
    this.skillPackages = new PackageStore(path.join(this.root, 'skills'), path.join(__dirname, 'skill-validator.cjs'));
    this.busy = new Map(); this.queue = Promise.resolve(); this.refreshing = null; this.cacheQueue = Promise.resolve(); this.mappingQueue = Promise.resolve();
  }
  async initialize() { await fs.mkdir(this.root, {recursive: true}); await this.skillPackages.initialize(); }
  get source() { return this.sources[0]; }
  get catalogFile() {
    const url = this.source?.baseUrl;
    return path.join(this.root, !url || url === this.defaultAddress ? 'catalog.json' :
      'catalog-' + crypto.createHash('sha256').update(url).digest('hex') + '.json');
  }
  async readCache() {
    try {
      const file = this.catalogFile, stat = await fs.stat(file);
      if (stat.size > MAX_CATALOG) return null;
      const envelope = JSON.parse(await fs.readFile(file, 'utf8'));
      return {...verifyEnvelope(envelope, this.source, this.now()), envelope};
    } catch { return null; }
  }
  async refresh(signal) {
    if (!this.source) throw Error('STORE_NOT_CONFIGURED');
    const file = this.catalogFile, baseUrl = this.source.baseUrl;
    const old = await this.readCache();
    const raw = await download(new URL('catalog.json', baseUrl).href, MAX_CATALOG, {fetcher: this.fetcher, signal});
    const envelope = JSON.parse(raw.toString('utf8')), verified = verifyEnvelope(envelope, this.source, this.now());
    if (verified.stale) throw Error('STORE_CATALOG_EXPIRED');
    if (old && Date.parse(verified.catalog.generatedAt) < Date.parse(old.catalog.generatedAt)) throw Error('STORE_CATALOG_ROLLBACK');
    const save = this.cacheQueue.then(async () => {
      if (file !== this.catalogFile) throw Error('STORE_ADDRESS_CHANGED');
      const latest = await this.readCache();
      if (latest && Date.parse(verified.catalog.generatedAt) < Date.parse(latest.catalog.generatedAt)) throw Error('STORE_CATALOG_ROLLBACK');
      const tmp = path.join(this.root, 'catalog-' + crypto.randomUUID() + '.tmp');
      try { await fs.writeFile(tmp, raw, {flag: 'wx'}); await fs.rename(tmp, file); } finally { await fs.rm(tmp, {force: true}); }
    });
    this.cacheQueue = save.catch(() => {}); await save;
    return verified;
  }
  async mappings() { return await this.database.call('readSetting', {key: 'catalog-store.installations.v1'}) || []; }
  changeMappings(change) {
    const action = this.mappingQueue.then(async () => {
      const rows = change(await this.mappings());
      await this.database.call('writeSetting', {key: 'catalog-store.installations.v1', value: rows}); return rows;
    });
    this.mappingQueue = action.catch(() => {}); return action;
  }
  saveMapping(row) { return this.changeMappings(rows => [...rows.filter(value => value.sourceId !== row.sourceId || value.listingId !== row.listingId || value.releaseVersion !== row.releaseVersion), row]); }
  async recoverMappings() {
    const rows = await this.mappings(); if (!rows.some(row => row.pending)) return rows;
    const skills = await this.skills.list(), recovered = [];
    for (const row of rows.filter(value => value.pending)) {
      let matches = [];
      if (row.kind === 'skill') {
        for (const skill of skills.filter(value => value.name === row.entityName)) {
          try { if (hashDirectory(path.dirname(skill.path)) === row.installedDigest) matches.push({entityId: skill.id, installedRevision: skill.revision}); } catch { /* incomplete or edited installation */ }
        }
      } else {
        const item = this.extensions.items.find(value => value.id === row.entityName && value.active === row.installedDigest);
        const revision = item?.revisions?.find(value => value.digest === item.active);
        try { if (revision && hashDirectory(path.join(this.extensions.packages.root, revision.relativePath)) === row.installedDigest) matches.push({entityId: item.id, installedRevision: item.active}); } catch { /* do not infer ownership from a display name */ }
      }
      if (matches.length === 1) { const {pending, journalId, entityName, ...complete} = row; recovered.push({journalId, row: {...complete, ...matches[0]}}); }
    }
    if (!recovered.length) return rows;
    return this.changeMappings(current => current.map(row => recovered.find(value => row.pending && value.journalId === row.journalId)?.row || row));
  }

  async installations(cachedListings = new Map()) {
    const rows = await this.recoverMappings(), skills = await this.skills.list(), items = this.extensions.items;
    const result = [];
    for (const row of rows) {
      if (row.pending) continue;
      const entity = row.kind === 'skill' ? skills.find(item => item.id === row.entityId) : items.find(item => item.id === row.entityId);
      if (!entity) continue;
      let locallyModified = true;
      try {
        if (row.kind === 'skill') locallyModified = entity.revision !== row.installedRevision || hashDirectory(path.dirname(entity.path)) !== row.installedDigest;
        else {
          const revision = entity.revisions?.find(value => value.digest === entity.active);
          locallyModified = entity.active !== row.installedRevision || !revision || hashDirectory(path.join(this.extensions.packages.root, revision.relativePath)) !== row.installedRevision;
        }
      } catch { /* unreadable packages are never safe to overwrite */ }
      const {installedDigest, installedRevision, artifactSha256, ...display} = row;
      const cached = row.sourceId === this.source?.id ? cachedListings.get(row.listingId) : undefined;
      if (!display.origin && cached && artifactSha256 === cached.release.artifactSha256) {
        display.origin = installationOrigin(cached);
      }
      result.push({...display, kind: row.connector ? 'connector' : row.kind, locallyModified});
    }
    // A previous version can still have a mapping after an upgrade or rollback.
    return result.filter(row => !row.locallyModified || !result.some(other => !other.locallyModified &&
      other.sourceId === row.sourceId && other.listingId === row.listingId && other.entityId === row.entityId));
  }
  async catalog({localOnly = false, refresh = false, refreshIfExpired = false, page, detailId} = {}) {
    const address = this.source?.baseUrl;
    let value = this.source ? await this.readCache() : null, error;
    if (!localOnly && this.source && (refresh || this.refreshing || !value || (value.stale && refreshIfExpired))) {
      try { if (!this.refreshing) { const pending = this.refresh().finally(() => { if (this.refreshing === pending) this.refreshing = null; }); this.refreshing = pending; } value = await this.refreshing; }
      catch (failure) { error = failure.message; }
    }
    if (address !== this.source?.baseUrl) return this.catalog({localOnly,refresh,refreshIfExpired,page,detailId});
    const entries=value ? catalogEntries(value.catalog) : [];
    // Older signed snapshots identified connectors with a category. Preserve offline installs.
    const items=entries.map(item=>({...item,kind:item.kind==='extension'&&item.categoryIds?.includes('connector')?'connector':item.kind,categories:listingCategories(item)}));
    if(detailId!==undefined&&(typeof detailId!=='string'||detailId.length>120))throw Error('STORE_INVALID_PAGE');
    const result=detailId!==undefined?{items:items.filter(item=>item.id===detailId)}:page?require('./pagination.cjs').catalogPage(items,page,crypto.createHash('sha256').update(JSON.stringify(items)).digest('hex')):{items:items.filter(item=>item.kind!=='connector')};
    const connectorIds = new Set(items.filter(item => item.kind === 'connector').map(item => item.id));
    const cachedListings = new Map(entries.map(item => [item.id, item]));
    const installed = (await this.installations(cachedListings)).map(row => row.sourceId === this.source?.id && row.kind === 'extension' && (row.connector || connectorIds.has(row.listingId)) ? {...row, kind:'connector'} : row);
    return {source: this.source ? {id: this.source.id, title: this.source.title} : null, ...result, stale: !value || value.stale || !!error, ...(error ? {error} : !this.source ? {error: 'STORE_NOT_CONFIGURED'} : {}), installed, busy: [...this.busy.keys()]};
  }
  cancel({listingId}) { const operation = this.busy.get(listingId); if (operation && !operation.committing) operation.controller.abort(); return {cancelled: !!operation && !operation.committing}; }
  async shutdown() { this.closed = true; await this.updates?.stop(); for (const operation of this.busy.values()) if (!operation.committing) operation.controller.abort(); await this.queue; }
  install(input, confirmations = {}) {
    if (this.closed) return Promise.reject(Error('STORE_CLOSED'));
    if (!input || input.sourceId !== this.source?.id || typeof input.listingId !== 'string') return Promise.reject(Error('STORE_INVALID_SOURCE'));
    if (this.busy.has(input.listingId)) return Promise.reject(Error('STORE_INSTALL_BUSY'));
    const operation = {controller: new AbortController(), committing: false}; this.busy.set(input.listingId, operation); this.publish();
    const action = this.queue.then(() => this.installOne(input, confirmations, operation));
    this.queue = action.catch(() => {});
    return action.finally(() => { this.busy.delete(input.listingId); this.publish(); });
  }
  async installOne(input, confirmations, operation) {
    const signal = operation.controller.signal; let expiresAt;
    const check = () => { if (signal.aborted) throw Error('STORE_INSTALL_CANCELLED'); if (expiresAt && expiresAt <= this.now()) throw Error('STORE_CATALOG_EXPIRED'); };
    check();
    const current = (await this.installations()).find(row => row.sourceId === input.sourceId && row.listingId === input.listingId);
    if (current && !input.updateEntityId && !input.upgradeFromDigest) return {kind: current.kind, entityId: current.entityId};
    // Notification-driven upgrades revalidate only this installed extension.
    const target = input.updateEntityId ? await this.updates.detail(input.updateEntityId,signal) : null;
    if (target && (target.outcome !== 'update' || target.item.id !== input.listingId || target.item.release.artifactSha256 !== input.targetDigest || !input.upgradeFromDigest)) throw Error('STORE_UPDATE_CHANGED');
    const {catalog} = target || await this.refresh(signal); expiresAt = Date.parse(catalog.expiresAt); check();
    const item = catalogEntries(catalog).find(entry => entry.id === input.listingId);
    if (!item || item.release.status !== 'published') throw Error('STORE_RELEASE_UNAVAILABLE');
    const release = item.release; checkCompatibility(release, {version: this.hostVersion});
    const bytes = await download(new URL(release.artifactPath, this.source.baseUrl).href, Math.min(MAX_ARTIFACT, release.artifactSize), {signal, fetcher: this.fetcher}); check();
    if (bytes.length !== release.artifactSize || crypto.createHash('sha256').update(bytes).digest('hex') !== release.artifactSha256) throw Error('STORE_ARTIFACT_INTEGRITY');
    const journalId = crypto.randomUUID(); let journalWritten = false;
    const origin = installationOrigin(item);
    const journal = async installedDigest => {
      await this.saveMapping({pending: true, journalId, origin, sourceId: this.source.id, listingId: item.id, kind: item.kind, entityName: item.entityName, installedDigest, releaseVersion: release.version, artifactSha256: release.artifactSha256, installedAt: new Date(this.now()).toISOString()});
      journalWritten = true; check();
    };
    const stage = await fs.mkdtemp(path.join(this.root, 'download-'));
    try {
      const file = path.join(stage, 'package.zip'); await fs.writeFile(file, bytes, {flag: 'wx'}); check();
      let entityId, installedRevision, installedDigest;
      if (isRuntimePackage(item.kind)) {
        let accepted = false;
        await this.extensions.installPackage(file, 'archive', async revision => {
          check();
          if (revision.id !== item.entityName || revision.digest !== release.packageDigest || revision.manifest.version !== release.version) throw Error('STORE_PACKAGE_IDENTITY');
          // Callback runs inside the extension service mutation queue. Never replace an unrelated install.
          const existing = this.extensions.items.find(value => value.id === revision.id);
          if (input.upgradeFromDigest || existing) {
            const active = existing?.revisions?.find(value => value.digest === existing.active);
            if (!active || existing.active !== input.upgradeFromDigest || !item.upgradeFromDigests?.includes(existing.active) ||
                hashDirectory(path.join(this.extensions.packages.root, active.relativePath)) !== existing.active) throw Error('STORE_IDENTITY_CONFLICT');
          }
          const trustedUpgrade = existing?.kind==='package' && existing.trusted && existing.sourceMode==='archive' && !!input.upgradeFromDigest;
          const consent = await confirmations.extension?.(revision, item, trustedUpgrade ? existing : undefined);
          accepted = consent===true || consent?.accepted===true; check();
          if (accepted && target) {
            const latest = await this.updates.detail(input.updateEntityId,signal);
            if (latest.outcome !== 'update' || latest.item.release.artifactSha256 !== release.artifactSha256) throw Error('STORE_UPDATE_CHANGED');
            expiresAt = Date.parse(latest.catalog.expiresAt); check();
          }
          if (accepted) { await journal(revision.digest); operation.committing = true; entityId = revision.id; installedRevision = revision.digest; installedDigest = revision.digest; }
          return accepted ? consent : false;
        });
        if (!accepted) return {kind: item.kind, entityId: '', cancelled: true};
      } else {
        const revision = await this.skillPackages.prepare(file, 'archive'); check();
        if (revision.digest !== release.packageDigest || revision.manifest.name !== item.entityName) throw Error('STORE_PACKAGE_IDENTITY');
        if ((await this.skills.list()).some(existing => existing.name === item.entityName)) throw Error('STORE_IDENTITY_CONFLICT');
        if (await confirmations.skill?.(item) !== true) return {kind: item.kind, entityId: '', cancelled: true}; check();
        const importedRoot = path.join(this.skillPackages.root, revision.relativePath);
        await journal(item.capabilityProtocol?release.packageDigest:hashDirectory(importedRoot, {skillImport: true}));
        operation.committing = true;
        const result = item.capabilityProtocol
          ? await this.skills.installFrozen(importedRoot,{sourceId:this.source.id,listingId:item.id,version:release.version,packageDigest:release.packageDigest,artifactSha256:release.artifactSha256},
             {capabilityProtocol:item.capabilityProtocol,title:item.title,summary:item.summary})
          : await this.skills.importFolder(importedRoot);
        if (!result.skill) throw Error('STORE_IDENTITY_CONFLICT');
        entityId = result.skill.id; installedRevision = result.skill.revision;
        installedDigest = hashDirectory(path.dirname(result.skill.path));
      }
      const mapping = {origin, sourceId: this.source.id, listingId: item.id, kind: item.kind, entityId, releaseVersion: release.version, artifactSha256: release.artifactSha256, installedRevision, installedDigest, installedAt: new Date(this.now()).toISOString()};
      await this.saveMapping(mapping);
      return {kind: item.kind, entityId};
    } finally {
      try { if (journalWritten && !operation.committing) await this.changeMappings(rows => rows.filter(row => row.journalId !== journalId)); }
      finally { await fs.rm(stage, {recursive: true, force: true}); }
    }
  }
}
module.exports = {CatalogStore, loadSources, download};
