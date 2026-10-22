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

/** Save one environment's design. `syncedFrom` (staging) = when the copy was taken from production. */
export async function putDesign(pool, { siteId, env, text, by = null, syncedFrom = undefined }) {
  const hash = hashOf(text);
  const req = pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('env', sql.NVarChar(20), env)
    .input('json', sql.NVarChar(sql.MAX), text)
    .input('hash', sql.Char(64), hash)
    .input('by', sql.NVarChar(200), by ? String(by).slice(0, 200) : null)
    .input('setSynced', sql.Bit, syncedFrom === undefined ? 0 : 1)
    .input('synced', sql.DateTimeOffset, syncedFrom ? new Date(syncedFrom) : null);
  await req.query(`
    MERGE arion.site_design AS t
    USING (SELECT @siteId AS site_id, @env AS env) AS s ON t.site_id = s.site_id AND t.env = s.env
    WHEN MATCHED THEN UPDATE SET design_json = @json, content_hash = @hash, updated_by = @by,
         updated_at = CASE WHEN t.content_hash = @hash THEN t.updated_at ELSE SYSDATETIMEOFFSET() END,
         synced_from_at = CASE WHEN @setSynced = 1 THEN @synced ELSE t.synced_from_at END
    WHEN NOT MATCHED THEN INSERT (site_id, env, design_json, content_hash, updated_by, synced_from_at)
         VALUES (@siteId, @env, @json, @hash, @by, CASE WHEN @setSynced = 1 THEN @synced ELSE NULL END);`);
  return getDesign(pool, siteId, env);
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

export default { checkDesign, hashOf, getDesign, putDesign, markStagingCreated, stagingStatus, ENVS, MAX_DESIGN_BYTES };
