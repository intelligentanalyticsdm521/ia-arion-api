// lib/siteDesign/store.js — a website's design per environment (migration 091)
// and the staging rules: create, sync, push, out of sync.
//
// THE SEAM WITH THE BUILDER. The design is the Design Builder's site JSON
// (schema 'ia-design-site', Portal src/design/schema.ts). This store keeps it
// as the builder wrote it and never reads inside it beyond checking that it is
// one: the builder owns the format.

import crypto from 'node:crypto';
import sql from 'mssql';

export const MAX_DESIGN_BYTES = 4 * 1024 * 1024;
export const ENVS = Object.freeze(['production', 'staging']);

/** Is this a builder site? Throws with a plain sentence. Returns the JSON text. */
export function checkDesign(design) {
  if (!design || typeof design !== 'object' || Array.isArray(design)) throw Object.assign(new Error('That is not a website design.'), { code: 'BAD_DESIGN' });
  if (design.schema !== 'ia-design-site') throw Object.assign(new Error('That is not a website design from the Design Builder.'), { code: 'BAD_DESIGN' });
  if (!Array.isArray(design.pages)) throw Object.assign(new Error('The design has no pages.'), { code: 'BAD_DESIGN' });
  const text = JSON.stringify(design);
  if (Buffer.byteLength(text, 'utf8') > MAX_DESIGN_BYTES) throw Object.assign(new Error('The design is larger than a website can be (4 MB).'), { code: 'DESIGN_TOO_LARGE' });
  return text;
}

export function hashOf(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

export async function getDesign(pool, siteId, env) {
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('env', sql.NVarChar(20), env)
    .query(`SELECT site_id, env, design_json, content_hash, updated_at, updated_by, synced_from_at FROM arion.site_design WHERE site_id = @siteId AND env = @env`);
  return r.recordset[0] || null;
}

/* ── Versions (migration 109) ─────────────────────────────────────────────
 * The builder autosaves to the account (2 Nov 2026), so every write keeps a
 * version, and a bad save can be undone from the builder's Versions list.
 * The newest KEEP_VERSIONS per site and env are kept. An autosave by the same
 * person within VERSION_MERGE_MS of the newest autosave updates that version
 * instead of adding one (otherwise 30 versions would be a minute of typing);
 * every Save, restore, sync, push and kept browser copy is a version of its own.
 */
export const KEEP_VERSIONS = 30;
export const VERSION_MERGE_MS = 5 * 60 * 1000;
/** 'import': Bring your current site over wrote it (migration 141). */
export const VERSION_KINDS = Object.freeze(['autosave', 'save', 'restore', 'browser', 'sync', 'push', 'create', 'import']);
/** What the builder may say a PUT is. */
export const PUT_KINDS = Object.freeze(['autosave', 'save']);

/**
 * Add a version, update the newest, or skip. Pure.
 * @param {{content_hash:string, kind:string, saved_by:string|null, saved_at:string|Date}|null} newest
 * @param {{hash:string, kind:string, by:string|null, now:number}} next
 * @returns {'insert'|'update'|'skip'}
 */
export function versionDecision(newest, next) {
  if (!newest) return 'insert';
  // Nothing changed: the newest already holds it (a kept browser copy is always its own row).
  if (newest.content_hash === next.hash && next.kind !== 'browser') return 'skip';
  if (next.kind === 'autosave' && newest.kind === 'autosave' && (newest.saved_by || null) === (next.by || null)) {
    const at = new Date(newest.saved_at).getTime();
    if (Number.isFinite(at) && next.now - at >= 0 && next.now - at < VERSION_MERGE_MS) return 'update';
  }
  return 'insert';
}

/** The page count and size of a design's JSON text, for the Versions list. */
export function designStats(text) {
  let pages = null;
  try { const d = JSON.parse(text); pages = Array.isArray(d?.pages) ? d.pages.length : null; } catch { /* stays null */ }
  return { pages, bytes: Buffer.byteLength(text, 'utf8') };
}

const reqOf = (db) => (db instanceof sql.Transaction ? new sql.Request(db) : db.request());

/** Keep one version of a design (inside the caller's transaction when given one). */
export async function recordVersion(db, { siteId, env, text, hash = hashOf(text), kind, by = null, now = Date.now() }) {
  if (!VERSION_KINDS.includes(kind)) throw Object.assign(new Error(`Unknown version kind ${kind}`), { code: 'BAD_KIND' });
  const who = by ? String(by).slice(0, 200) : null;
  const top = await reqOf(db)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('env', sql.NVarChar(20), env)
    .query(`SELECT TOP 1 version_id, content_hash, kind, saved_by, saved_at FROM arion.site_design_version WITH (UPDLOCK, HOLDLOCK)
             WHERE site_id = @siteId AND env = @env ORDER BY version_id DESC`);
  const newest = top.recordset[0] || null;
  const decision = versionDecision(newest, { hash, kind, by: who, now });
  if (decision === 'skip') return { decision, versionId: newest.version_id };
  const st = designStats(text);
  if (decision === 'update') {
    await reqOf(db)
      .input('id', sql.BigInt, newest.version_id)
      .input('json', sql.NVarChar(sql.MAX), text)
      .input('hash', sql.Char(64), hash)
      .input('pages', sql.Int, st.pages)
      .input('bytes', sql.Int, st.bytes)
      .query(`UPDATE arion.site_design_version SET design_json = @json, content_hash = @hash, page_count = @pages, bytes = @bytes, saved_at = SYSDATETIMEOFFSET()
               WHERE version_id = @id`);
    return { decision, versionId: newest.version_id };
  }
  const ins = await reqOf(db)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('env', sql.NVarChar(20), env)
    .input('json', sql.NVarChar(sql.MAX), text)
    .input('hash', sql.Char(64), hash)
    .input('kind', sql.NVarChar(20), kind)
    .input('by', sql.NVarChar(200), who)
    .input('pages', sql.Int, st.pages)
    .input('bytes', sql.Int, st.bytes)
    .query(`INSERT INTO arion.site_design_version (site_id, env, design_json, content_hash, kind, saved_by, page_count, bytes)
            OUTPUT INSERTED.version_id
            VALUES (@siteId, @env, @json, @hash, @kind, @by, @pages, @bytes)`);
  await reqOf(db)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('env', sql.NVarChar(20), env)
    .input('keep', sql.Int, KEEP_VERSIONS)
    .query(`DELETE FROM arion.site_design_version
             WHERE site_id = @siteId AND env = @env
               AND version_id NOT IN (SELECT TOP (@keep) version_id FROM arion.site_design_version
                                       WHERE site_id = @siteId AND env = @env ORDER BY version_id DESC)`);
  return { decision, versionId: ins.recordset[0]?.version_id ?? null };
}

/** The kept versions of one site and env, newest first, without their JSON. */
export async function listVersions(pool, siteId, env) {
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('env', sql.NVarChar(20), env)
    .query(`SELECT version_id, kind, saved_at, saved_by, content_hash, page_count, bytes FROM arion.site_design_version
             WHERE site_id = @siteId AND env = @env ORDER BY version_id DESC`);
  return r.recordset;
}

/** One kept version, with its JSON; null when it is not this site's and env's. */
export async function getVersion(pool, siteId, env, versionId) {
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('env', sql.NVarChar(20), env)
    .input('id', sql.BigInt, versionId)
    .query(`SELECT version_id, kind, saved_at, saved_by, content_hash, page_count, bytes, design_json FROM arion.site_design_version
             WHERE version_id = @id AND site_id = @siteId AND env = @env`);
  return r.recordset[0] || null;
}

/**
 * Save one environment's design, and keep the save as a version, in one
 * transaction. `syncedFrom` (staging) = when the copy was taken from production.
 *
 * `baseHash` makes the save conditional (the builder's autosave): undefined =
 * save whatever is there (Sync, Push); null = only when the site has no design
 * yet; a hash = only when the design on the account is still that one. When
 * the condition fails nothing is written and the answer is
 * { conflict: true, current } (the row as it is), so a browser that missed a
 * change never writes over it.
 */
export async function putDesign(pool, { siteId, env, text, by = null, syncedFrom = undefined, kind = 'save', baseHash = undefined }) {
  const hash = hashOf(text);
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const r = await new sql.Request(tx)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('env', sql.NVarChar(20), env)
      .input('json', sql.NVarChar(sql.MAX), text)
      .input('hash', sql.Char(64), hash)
      .input('by', sql.NVarChar(200), by ? String(by).slice(0, 200) : null)
      .input('setSynced', sql.Bit, syncedFrom === undefined ? 0 : 1)
      .input('synced', sql.DateTimeOffset, syncedFrom ? new Date(syncedFrom) : null)
      .input('checkBase', sql.Bit, baseHash === undefined ? 0 : 1)
      .input('base', sql.Char(64), baseHash || null)
      .query(`
        MERGE arion.site_design WITH (HOLDLOCK) AS t
        USING (SELECT @siteId AS site_id, @env AS env) AS s ON t.site_id = s.site_id AND t.env = s.env
        WHEN MATCHED AND (@checkBase = 0 OR t.content_hash = @base) THEN UPDATE SET design_json = @json, content_hash = @hash, updated_by = @by,
             updated_at = CASE WHEN t.content_hash = @hash THEN t.updated_at ELSE SYSDATETIMEOFFSET() END,
             synced_from_at = CASE WHEN @setSynced = 1 THEN @synced ELSE t.synced_from_at END
        WHEN NOT MATCHED AND (@checkBase = 0 OR @base IS NULL) THEN INSERT (site_id, env, design_json, content_hash, updated_by, synced_from_at)
             VALUES (@siteId, @env, @json, @hash, @by, CASE WHEN @setSynced = 1 THEN @synced ELSE NULL END);
        SELECT @@ROWCOUNT AS n;`);
    const n = r.recordset?.[0]?.n ?? 0;
    if (!n) {
      await tx.rollback();
      return { conflict: true, current: await getDesign(pool, siteId, env) };
    }
    await recordVersion(tx, { siteId, env, text, hash, kind, by });
    await tx.commit();
  } catch (e) {
    try { await tx.rollback(); } catch { /* already rolled back */ }
    throw e;
  }
  return getDesign(pool, siteId, env);
}

/** Keep a copy as a version only (a browser copy the owner chose not to use); the design stays as it is. */
export async function keepVersion(pool, { siteId, env, text, by = null, kind = 'browser' }) {
  return recordVersion(pool, { siteId, env, text, kind, by });
}

export async function markStagingCreated(pool, siteId) {
  await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .query(`UPDATE arion.site SET staging_created_at = COALESCE(staging_created_at, SYSDATETIMEOFFSET()) WHERE site_id = @siteId`);
}

/**
 * Staging's state, from the two rows. Pure.
 * Out of sync: production changed after staging was last copied from it.
 */
export function stagingStatus({ site, production, staging }) {
  const exists = !!(site?.staging_created_at && staging);
  const prodAt = production ? new Date(production.updated_at).getTime() : null;
  const syncedAt = staging?.synced_from_at ? new Date(staging.synced_from_at).getTime() : null;
  const outOfSync = !!(exists && prodAt != null && (syncedAt == null || prodAt > syncedAt + 1000));
  return {
    exists,
    createdAt: site?.staging_created_at || null,
    production: production ? { updatedAt: production.updated_at, hash: production.content_hash } : null,
    staging: staging ? { updatedAt: staging.updated_at, syncedFromAt: staging.synced_from_at || null, hash: staging.content_hash } : null,
    outOfSync,
    same: !!(production && staging && production.content_hash === staging.content_hash),
  };
}

export default { checkDesign, hashOf, getDesign, putDesign, markStagingCreated, stagingStatus, ENVS, MAX_DESIGN_BYTES, KEEP_VERSIONS, VERSION_MERGE_MS, VERSION_KINDS, PUT_KINDS, versionDecision, designStats, recordVersion, listVersions, getVersion, keepVersion };
