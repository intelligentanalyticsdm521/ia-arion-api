// lib/sitePublish/store.js — publish targets, releases and the file store
// (migration 089). Every function takes the pool; nothing here decides.

import crypto from 'node:crypto';
import sql from 'mssql';
import { turnOnForNewStatic, setScheduledPublish } from './scheduledDefault.js';

export async function getTarget(pool, siteId, env) {
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('env', sql.NVarChar(20), env)
    .query(`SELECT * FROM arion.site_publish_target WHERE site_id = @siteId AND env = @env`);
  return r.recordset[0] || null;
}

export async function listTargets(pool, siteId) {
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .query(`SELECT * FROM arion.site_publish_target WHERE site_id = @siteId`);
  return r.recordset || [];
}

/** IA staff only (scripts/site-publish-target.mjs): where an environment publishes. */
export async function upsertTarget(pool, t) {
  await pool.request()
    .input('siteId', sql.UniqueIdentifier, t.siteId)
    .input('env', sql.NVarChar(20), t.env)
    .input('kind', sql.NVarChar(20), t.kind)
    .input('host', sql.NVarChar(255), t.host || null)
    .input('port', sql.Int, t.port || null)
    .input('username', sql.NVarChar(128), t.username || null)
    .input('secretRef', sql.NVarChar(200), t.secretRef || null)
    .input('root', sql.NVarChar(400), t.rootPath || null)
    .input('url', sql.NVarChar(400), t.publicUrl || null)
    .input('switch', sql.NVarChar(20), t.switchMode || 'swap')
    .query(`
      MERGE arion.site_publish_target AS t
      USING (SELECT @siteId AS site_id, @env AS env) AS s ON t.site_id = s.site_id AND t.env = s.env
      WHEN MATCHED THEN UPDATE SET kind = @kind, host = @host, port = @port, username = @username, secret_ref = @secretRef,
                                   root_path = @root, public_url = @url, switch_mode = @switch, updated_at = SYSDATETIMEOFFSET()
      WHEN NOT MATCHED THEN INSERT (site_id, env, kind, host, port, username, secret_ref, root_path, public_url, switch_mode)
                            VALUES (@siteId, @env, @kind, @host, @port, @username, @secretRef, @root, @url, @switch);`);
}

export async function setPublishMode(pool, siteId, mode) {
  // A site that becomes a Website Studio site starts with Scheduled posts on (D-SCHEDULED-POSTS-OFF-NO-OWNER-SWITCH).
  const before = mode === 'static'
    ? (await pool.request().input('siteId', sql.UniqueIdentifier, siteId).query('SELECT publish_mode FROM arion.site WHERE site_id = @siteId')).recordset?.[0]?.publish_mode
    : null;
  await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('mode', sql.NVarChar(20), mode)
    .query(`UPDATE arion.site SET publish_mode = @mode, updated_at = SYSDATETIMEOFFSET() WHERE site_id = @siteId`);
  if (mode === 'static') await turnOnForNewStatic(pool, siteId, before);
}

export { setScheduledPublish };

export async function setTracking(pool, siteId, tracking) {
  await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('json', sql.NVarChar(sql.MAX), tracking ? JSON.stringify(tracking) : null)
    .query(`UPDATE arion.site SET tracking_json = @json, updated_at = SYSDATETIMEOFFSET() WHERE site_id = @siteId`);
}

/** A publish still running on this site and environment (started in the last 10 minutes). */
export async function runningRelease(pool, siteId, env) {
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('env', sql.NVarChar(20), env)
    .query(`SELECT TOP 1 release_id FROM arion.site_publish_release
             WHERE site_id = @siteId AND env = @env AND status = N'publishing'
               AND started_at > DATEADD(minute, -10, SYSDATETIMEOFFSET())`);
  return r.recordset[0] || null;
}

export async function lastLive(pool, siteId, env) {
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('env', sql.NVarChar(20), env)
    .query(`SELECT TOP 1 * FROM arion.site_publish_release WHERE site_id = @siteId AND env = @env AND status = N'live' ORDER BY version DESC`);
  return r.recordset[0] || null;
}

/** Claim the next version with a 'publishing' row (the unique version index settles a race). */
/* What a live publish was compiled from (migration 180): the column is read once per process. */
let snapshotCol = null;
export async function snapshotReady(pool) {
  if (snapshotCol === true) return true;
  try {
    const r = await pool.request().query("SELECT CASE WHEN COL_LENGTH('arion.site_publish_release', 'snapshot_sha256') IS NULL THEN 0 ELSE 1 END AS ok");
    snapshotCol = r.recordset?.[0]?.ok === 1;
  } catch { snapshotCol = false; }
  return snapshotCol;
}
export function _resetSnapshotReady() { snapshotCol = null; }

/** Keep a publish's snapshot (JSON) in the blob store; its sha256. */
export async function saveSnapshot(pool, json) {
  const bytes = Buffer.from(String(json), 'utf8');
  const sha = crypto.createHash('sha256').update(bytes).digest('hex');
  await pool.request().input('sha', sql.Char(64), sha).input('size', sql.Int, bytes.length).input('content', sql.VarBinary(sql.MAX), bytes)
    .query(`IF NOT EXISTS (SELECT 1 FROM arion.site_publish_blob WHERE sha256 = @sha)
              INSERT INTO arion.site_publish_blob (sha256, size_bytes, content) VALUES (@sha, @size, @content)`);
  return sha;
}

/** A kept snapshot, parsed; null when there is none or it cannot be read. */
export async function loadSnapshot(pool, sha) {
  if (!sha) return null;
  const r = await pool.request().input('sha', sql.Char(64), String(sha)).query('SELECT content FROM arion.site_publish_blob WHERE sha256 = @sha');
  const row = r.recordset?.[0];
  if (!row) return null;
  try { return JSON.parse(Buffer.from(row.content).toString('utf8')); } catch { return null; }
}

export async function startRelease(pool, { siteId, tenantId, env, kind, manifest, totals, note, by, restoredFrom, snapshotSha = null }) {
  const id = crypto.randomUUID();
  // The snapshot column only when migration 180 is in and there is one (a publish never fails over it).
  const snap = snapshotSha && await snapshotReady(pool);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const r = await pool.request()
        .input('id', sql.UniqueIdentifier, id)
        .input('siteId', sql.UniqueIdentifier, siteId)
        .input('tenantId', sql.UniqueIdentifier, tenantId)
        .input('env', sql.NVarChar(20), env)
        .input('kind', sql.NVarChar(20), kind)
        .input('manifest', sql.NVarChar(sql.MAX), JSON.stringify(manifest))
        .input('count', sql.Int, totals.count)
        .input('bytes', sql.BigInt, totals.bytes)
        .input('note', sql.NVarChar(400), note ? String(note).slice(0, 400) : null)
        .input('by', sql.NVarChar(200), by ? String(by).slice(0, 200) : null)
        .input('restoredFrom', sql.UniqueIdentifier, restoredFrom || null)
        .input('snap', sql.Char(64), snap ? snapshotSha : null)
        .query(`
          DECLARE @v INT = ISNULL((SELECT MAX(version) FROM arion.site_publish_release WHERE site_id = @siteId AND env = @env), 0) + 1;
          INSERT INTO arion.site_publish_release
            (release_id, site_id, tenant_id, env, target_kind, version, status, manifest_json, file_count, total_bytes, note, published_by, restored_from${snap ? ', snapshot_sha256' : ''})
          VALUES (@id, @siteId, @tenantId, @env, @kind, @v, N'publishing', @manifest, @count, @bytes, @note, @by, @restoredFrom${snap ? ', @snap' : ''});
          SELECT @v AS version;`);
      return { releaseId: id, version: r.recordset[0].version };
    } catch (e) {
      if ((e?.number === 2601 || e?.number === 2627) && attempt < 2) continue;
      throw e;
    }
  }
  throw new Error('could not claim a release version');
}

export async function finishRelease(pool, { releaseId, siteId, env, ok, result, error }) {
  const req = pool.request()
    .input('id', sql.UniqueIdentifier, releaseId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('env', sql.NVarChar(20), env)
    .input('status', sql.NVarChar(20), ok ? 'live' : 'failed')
    .input('uploaded', sql.Int, result?.uploaded ?? null)
    .input('removed', sql.Int, result?.removed ?? null)
    .input('error', sql.NVarChar(1000), error ? String(error).slice(0, 1000) : null);
  await req.query(`
    UPDATE arion.site_publish_release SET status = @status, uploaded = @uploaded, removed = @removed, error = @error, finished_at = SYSDATETIMEOFFSET()
     WHERE release_id = @id;
    IF @status = N'live'
      UPDATE arion.site_publish_release SET status = N'replaced'
       WHERE site_id = @siteId AND env = @env AND status = N'live' AND release_id <> @id;`);
}

export async function listReleases(pool, siteId, env, limit = 30) {
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('env', sql.NVarChar(20), env)
    .input('n', sql.Int, limit)
    .query(`SELECT TOP (@n) release_id, env, target_kind, version, status, file_count, total_bytes, uploaded, removed, note, error,
                   restored_from, published_by, started_at, finished_at
              FROM arion.site_publish_release WHERE site_id = @siteId AND env = @env ORDER BY version DESC`);
  return r.recordset || [];
}

export async function getRelease(pool, siteId, releaseId) {
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('id', sql.UniqueIdentifier, releaseId)
    .query(`SELECT * FROM arion.site_publish_release WHERE site_id = @siteId AND release_id = @id`);
  return r.recordset[0] || null;
}

/** Store each file once (by sha256). @param {Map<string, Buffer>} files @param {object} manifest */
export async function saveBlobs(pool, files, manifest) {
  const seen = new Set();
  for (const [path, b] of files) {
    const sha = manifest[path].sha;
    if (seen.has(sha)) continue;
    seen.add(sha);
    await pool.request()
      .input('sha', sql.Char(64), sha)
      .input('size', sql.Int, b.length)
      .input('content', sql.VarBinary(sql.MAX), b)
      .query(`IF NOT EXISTS (SELECT 1 FROM arion.site_publish_blob WHERE sha256 = @sha)
                INSERT INTO arion.site_publish_blob (sha256, size_bytes, content) VALUES (@sha, @size, @content)`);
  }
}

/** A release's files back, from the store. @returns {Promise<Map<string, Buffer>>} */
export async function loadFiles(pool, manifest) {
  const shas = [...new Set(Object.values(manifest).map((f) => f.sha))];
  const bySha = new Map();
  for (let i = 0; i < shas.length; i += 200) {
    const part = shas.slice(i, i + 200);
    const r = await pool.request()
      .input('shas', sql.NVarChar(sql.MAX), JSON.stringify(part))
      .query(`SELECT sha256, content FROM arion.site_publish_blob WHERE sha256 IN (SELECT value FROM OPENJSON(@shas))`);
    for (const row of r.recordset || []) bySha.set(row.sha256, Buffer.from(row.content));
  }
  const out = new Map();
  for (const [path, f] of Object.entries(manifest)) {
    const b = bySha.get(f.sha);
    if (!b) throw Object.assign(new Error(`A file of that release is no longer stored (${path}).`), { code: 'BLOB_MISSING' });
    out.set(path, b);
  }
  return out;
}

export async function saveStorage(pool, siteId, bytes) {
  await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('mb', sql.Int, Math.max(1, Math.ceil(bytes / (1024 * 1024))))
    .query(`UPDATE arion.site SET storage_used_mb = @mb WHERE site_id = @siteId`);
}

export default { getTarget, listTargets, upsertTarget, setPublishMode, setTracking, runningRelease, lastLive, startRelease, snapshotReady, saveSnapshot, loadSnapshot, finishRelease, listReleases, getRelease, saveBlobs, loadFiles, saveStorage };

/* ── Pictures the platform keeps for a site (piece 5; arion.site_media, migration 094) ── */

/** Keep one picture for a site at its path (media/<hash>.<ext>); the bytes go in the blob store once. */
export async function saveSiteMedia(pool, siteId, { path, bytes, type, sourceUrl = null }) {
  const sha = crypto.createHash('sha256').update(bytes).digest('hex');
  await pool.request().input('sha', sql.Char(64), sha).input('size', sql.Int, bytes.length).input('content', sql.VarBinary(sql.MAX), bytes)
    .query(`IF NOT EXISTS (SELECT 1 FROM arion.site_publish_blob WHERE sha256 = @sha)
              INSERT INTO arion.site_publish_blob (sha256, size_bytes, content) VALUES (@sha, @size, @content)`);
  await pool.request().input('siteId', sql.UniqueIdentifier, siteId).input('path', sql.NVarChar(300), path).input('sha', sql.Char(64), sha)
    .input('type', sql.NVarChar(100), type).input('size', sql.Int, bytes.length).input('src', sql.NVarChar(1000), sourceUrl ? String(sourceUrl).slice(0, 1000) : null)
    .query(`IF NOT EXISTS (SELECT 1 FROM arion.site_media WHERE site_id = @siteId AND path = @path)
              INSERT INTO arion.site_media (site_id, path, sha256, content_type, size_bytes, source_url) VALUES (@siteId, @path, @sha, @type, @size, @src)`);
  return { path, sha };
}

/** Every picture the platform keeps for a site: Map path -> bytes. */
export async function loadSiteMedia(pool, siteId) {
  const r = await pool.request().input('siteId', sql.UniqueIdentifier, siteId)
    .query(`SELECT m.path, b.content FROM arion.site_media m JOIN arion.site_publish_blob b ON b.sha256 = m.sha256 WHERE m.site_id = @siteId`);
  return new Map((r.recordset || []).map((row) => [row.path, Buffer.from(row.content)]));
}

/** One kept picture (the post editor shows them through the public media route). */
export async function getSiteMedia(pool, siteId, path) {
  const r = await pool.request().input('siteId', sql.UniqueIdentifier, siteId).input('path', sql.NVarChar(300), path)
    .query(`SELECT m.content_type, b.content FROM arion.site_media m JOIN arion.site_publish_blob b ON b.sha256 = m.sha256 WHERE m.site_id = @siteId AND m.path = @path`);
  const row = r.recordset?.[0];
  return row ? { type: row.content_type, bytes: Buffer.from(row.content) } : null;
}

/** The website's redirects, for a publish (piece 6; arion.site_redirect, migration 095). */
export async function loadRedirects(pool, siteId) {
  return (await import('../siteRedirects/store.js')).forPublish(pool, siteId);
}

/** What structured data needs (piece 6): the business's facts and the live posts. */
export async function loadStructuredFacts(pool, site, env = 'production') {
  const [{ loadBrandContext }, { forPublish }] = await Promise.all([import('../websiteBuilder/brandContext.js'), import('../sitePosts/store.js')]);
  const [{ getAddChoice }, { brandForSite, siteIdentity, searchDetails }, { getDesign }] = await Promise.all([import('../addWebsite/store.js'), import('./structuredData.js'), import('../siteDesign/store.js')]);
  const [brand, content, addChoice, design] = await Promise.all([loadBrandContext(pool, { tenantId: site.tenant_id, siteId: site.site_id }), forPublish(pool, site.site_id), getAddChoice(pool, site.site_id).catch(() => null), getDesign(pool, site.site_id, env).catch(() => null)]);
  // Another brand's website speaks for that brand, not the owning business (getida.ai under IA, 15 Nov 2026).
  // The site's own name and logo (its design's Brand kit for this site) win over both when it sets them.
  // Website Studio > Site settings > Business details for search (studio build B3): the site's phone, hours, city and
  // state, area served, profiles and the email switch.
  return { brand: brandForSite(brand, addChoice), content, identity: siteIdentity(design?.design_json ?? null), details: searchDetails(design?.design_json ?? null) };
}
