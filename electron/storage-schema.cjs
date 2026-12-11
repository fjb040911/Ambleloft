const fs = require('node:fs');
const {randomUUID,createHash} = require('node:crypto');
const {DatabaseSync} = require('node:sqlite');

const CURRENT_SCHEMA = 18;
const versionOf = db => db.prepare('PRAGMA user_version').get().user_version;
const schemaObjects = {
  ...require('./history-query.cjs').indexes,
  ...require('./trace-maintenance.cjs').cleanupSchema,
  ...require('./history-catalog.cjs').schema,
  model_profiles:"CREATE VIEW model_profiles AS SELECT json_extract(p.value,'$.id') AS provider_id,m.value AS model_id,json_extract(p.value,'$.name') AS display_name FROM settings s,json_each(s.data,'$.providers') p,json_each(p.value,'$.models') m WHERE s.key='providers'",
  tasks:'CREATE VIEW tasks AS SELECT id,project_id,updated_at,archived_at,data AS metadata FROM runs',
  recovery_analysis: "CREATE INDEX recovery_analysis ON run_items(run_id) WHERE collection='tools' AND json_extract(data,'$.type')='analysis' AND json_extract(data,'$.status') IN ('pending','running','waiting')",
};

// Invalidate the persisted continuity scan in the same transaction as any
// member mutation, including writes from forms and the cleanup service.
for (const table of ['run_items','run_texts']) {
  for (const operation of ['INSERT','UPDATE','DELETE']) {
    const refs=operation==='UPDATE'?['OLD','NEW']:[operation==='INSERT'?'NEW':'OLD'];
    const name='invalidate_'+table+'_'+operation.toLowerCase();
    const deletes=refs.map(ref=>"DELETE FROM continuity_source_scans WHERE run_id="+ref+".run_id AND "+ref+".collection='messages'").join('; ');
    schemaObjects[name]='CREATE TRIGGER '+name+' AFTER '+operation+' ON '+table+' BEGIN '+deletes+'; END';
  }
}

function verifyBaseTables(db,sql) {
  const expected=new DatabaseSync(':memory:');
  try {
    expected.exec(sql);
    for(const {name} of expected.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").iterate()){
      const columns=database=>database.prepare('SELECT name,type,pk FROM pragma_table_info(?) ORDER BY cid').all(name);
      if(JSON.stringify(columns(db))!==JSON.stringify(columns(expected)))throw Error('数据库表结构不一致：'+name);
    }
  } finally {expected.close();}
}
function layoutHash(db,baseSchema){
  const names=new Set([...baseSchema.matchAll(/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+(\w+)/ig)].map(match=>match[1]));
  const hash=createHash('sha256');
  for(const row of db.prepare("SELECT name,sql FROM sqlite_schema WHERE type='table' ORDER BY name").iterate())
    if(names.has(row.name))hash.update(JSON.stringify(row));
  return hash.digest('hex');
}
function checkIntegrity(db) {
  if (db.prepare('PRAGMA integrity_check(1)').get().integrity_check !== 'ok' ||
      db.prepare('PRAGMA foreign_key_check').get()) throw Error('存储完整性校验失败');
}

function verifyLayout(db) {
  const definition = db.prepare('SELECT sql FROM sqlite_schema WHERE name=?');
  for (const [name,sql] of Object.entries(schemaObjects)) {
    if (definition.get(name)?.sql !== sql) throw Error('数据库结构不一致：'+name);
  }
  if (!db.prepare('SELECT 1 FROM migration_journal WHERE target=? AND phase=?').get(CURRENT_SCHEMA,'complete'))
    throw Error('存储升级完成记录缺失');
}

function preflight(db,file) {
  const version = versionOf(db);
  if (version < 0) throw Error('无法识别数据库版本');
  if (version > CURRENT_SCHEMA) throw Error('数据库版本高于当前应用，请升级应用');
  if (version === CURRENT_SCHEMA) {
    verifyLayout(db);
    return {version};
  }
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
  if(tables.some(t=>t.name==='migration_journal')&&db.prepare("SELECT 1 FROM migration_journal WHERE target=? AND phase='complete'").get(CURRENT_SCHEMA))
    throw Error('数据库版本与升级完成记录不一致');
  if (!version && !tables.length) return {version};
  if (!version && !tables.some(t => ['settings','runs','projects','drafts'].includes(t.name)))
    throw Error('无法识别旧数据库结构，请保留原文件并检查版本');
  const backup = file+'.before-v'+CURRENT_SCHEMA+'-'+randomUUID()+'.sqlite';
  const bytes = db.prepare('PRAGMA page_count').get().page_count * db.prepare('PRAGMA page_size').get().page_size;
  const free = fs.statfsSync(require('node:path').dirname(file));
  if (free.bavail * free.bsize < bytes * 2) throw Error('磁盘空间不足，备份及升级预计需要 '+Math.ceil(bytes*2/1048576)+' MiB，当前可用 '+Math.floor(free.bavail*free.bsize/1048576)+' MiB。');
  // The writer owns BEGIN IMMEDIATE. A second connection sees the same frozen
  // committed state and can use VACUUM INTO outside the writer transaction.
  const source = new DatabaseSync(file,{readOnly:true});
  try {
    fs.closeSync(fs.openSync(backup,'wx',0o600));
    source.prepare('VACUUM INTO ?').run(backup);
  } finally { source.close(); }
  const copy = new DatabaseSync(backup,{readOnly:true});
  try {
    if (versionOf(copy)!==version) throw Error('备份版本不一致');
    checkIntegrity(copy);
  } finally { copy.close(); }
  return {version,backup};
}

function upgrade(db,{version,backup},file,notify,baseSchema) {
  if (version===CURRENT_SCHEMA) return;
  const started=performance.now();
  for (const [name,sql] of Object.entries(schemaObjects)) {
    const prior=db.prepare('SELECT sql FROM sqlite_schema WHERE name=?').get(name);
    if (!prior) db.exec(sql);
    else if (prior.sql!==sql) throw Error('存储升级对象冲突：'+name);
  }
  const staged=backup?require('./storage-checkpoint.cjs').stageCatalog(db,file,backup,version,notify):undefined;
  db.exec('CREATE TABLE IF NOT EXISTS migration_journal(target INTEGER PRIMARY KEY, source INTEGER NOT NULL, phase TEXT NOT NULL,backup TEXT, completed_at TEXT NOT NULL, layout_hash TEXT NOT NULL, counts TEXT NOT NULL, elapsed_ms INTEGER NOT NULL)');
  const counts={};
  for(const table of ['runs','run_items','turn_records','message_records','trace_records','run_texts','run_text_chunks'])counts[table]=db.prepare('SELECT count(*) AS n FROM '+table).get().n;
  counts.unknownCollections=db.prepare("SELECT count(*) AS n FROM run_items WHERE collection NOT IN ('messages','tools','plans','fileChanges','artifacts','taskApps','approvals','questions','modelRequests')").get().n;
  db.prepare("INSERT INTO migration_journal VALUES(?,?,'complete',?,?,?,?,?) ON CONFLICT(target) DO UPDATE SET source=excluded.source,backup=excluded.backup,completed_at=excluded.completed_at,layout_hash=excluded.layout_hash,counts=excluded.counts,elapsed_ms=excluded.elapsed_ms").run(CURRENT_SCHEMA,version,backup||null,new Date().toISOString(),layoutHash(db,baseSchema),JSON.stringify(counts),Math.round(performance.now()-started));
  checkIntegrity(db);
  verifyLayout(db);
  db.exec('PRAGMA user_version='+CURRENT_SCHEMA);
  return staged;
}
module.exports={layoutHash,verifyBaseTables,CURRENT_SCHEMA,preflight,upgrade,versionOf};
