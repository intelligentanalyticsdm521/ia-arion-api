// lib/siteMigration/store.js — the import runs, the pages each run brought
// over, and the pictures already copied (migration 141).

import crypto from 'node:crypto';
import sql from 'mssql';

const U = sql.UniqueIdentifier;
/** A run that has not moved for this long stopped (the server restarted under it). */
export const STALE_MS = 20 * 60 * 1000;

const parse = (s) => { if (!s) return null; try { return JSON.parse(s); } catch { return null; } };

export function runView(r) {
  if (!r) return null;
  const stale = r.status === 'running' && Date.now() - new Date(r.updated_at).getTime() > STALE_MS;
  return {
    migrationId: r.migration_id,
    address: r.source_url,
    kind: r.source_kind || null,
    status: stale ? 'failed' : r.status,
    startedAt: r.started_at,
    updatedAt: r.updated_at,
    finishedAt: r.finished_at || null,
    startedBy: r.started_by || null,
    progress: parse(r.progress_json),
    report: parse(r.report_json),
    error: stale ? 'The import stopped before it finished. Start it again; pages already brought over are kept.' : (r.error || null),
  };
}

/** Start a run, unless one is running (then null). */
export async function startRun(pool, { siteId, tenantId, address, by }) {
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const busy = await new sql.Request(tx).input('siteId', U, siteId).input('stale', sql.Int, STALE_MS / 1000)
      .query(`SELECT TOP 1 migration_id FROM arion.site_migration WITH (UPDLOCK, HOLDLOCK)
               WHERE site_id = @siteId AND status = N'running' AND updated_at > DATEADD(SECOND, -@stale, SYSDATETIMEOFFSET())`);
    if (busy.recordset.length) { await tx.rollback(); return null; }
    const r = await new sql.Request(tx).input('siteId', U, siteId).input('tenantId', U, tenantId)
      .input('url', sql.NVarChar(400), String(address).slice(0, 400)).input('by', sql.NVarChar(200), by ? String(by).slice(0, 200) : null)
      .query(`INSERT INTO arion.site_migration (site_id, tenant_id, source_url, started_by, progress_json)
              OUTPUT INSERTED.migration_id VALUES (@siteId, @tenantId, @url, @by, N'{"phase":"start"}')`);
    await tx.commit();
    return r.recordset[0].migration_id;
  } catch (e) {
    try { await tx.rollback(); } catch { /* already */ }
    throw e;
  }
}

export async function setProgress(pool, migrationId, progress, kind = undefined) {
  await pool.request().input('id', U, migrationId).input('p', sql.NVarChar(4000), JSON.stringify(progress).slice(0, 4000))
    .input('kind', sql.NVarChar(20), kind ?? null).input('setKind', sql.Bit, kind === undefined ? 0 : 1)
    .query(`UPDATE arion.site_migration SET progress_json = @p, updated_at = SYSDATETIMEOFFSET(),
              source_kind = CASE WHEN @setKind = 1 THEN @kind ELSE source_kind END WHERE migration_id = @id`);
}

export async function finishRun(pool, migrationId, { ok, report = null, error = null }) {
  await pool.request().input('id', U, migrationId).input('status', sql.NVarChar(20), ok ? 'done' : 'failed')
    .input('report', sql.NVarChar(sql.MAX), report ? JSON.stringify(report) : null).input('error', sql.NVarChar(1000), error ? String(error).slice(0, 1000) : null)
    .query(`UPDATE arion.site_migration SET status = @status, report_json = COALESCE(@report, report_json), error = @error,
              finished_at = SYSDATETIMEOFFSET(), updated_at = SYSDATETIMEOFFSET(), progress_json = N'{"phase":"finished"}' WHERE migration_id = @id`);
}

export async function latestRun(pool, siteId) {
  const r = await pool.request().input('siteId', U, siteId)
    .query('SELECT TOP 1 * FROM arion.site_migration WHERE site_id = @siteId ORDER BY started_at DESC');
  return runView(r.recordset[0]);
}

export async function getRun(pool, siteId, migrationId) {
  const r = await pool.request().input('siteId', U, siteId).input('id', U, migrationId)
    .query('SELECT * FROM arion.site_migration WHERE site_id = @siteId AND migration_id = @id');
  return runView(r.recordset[0]);
}

/** What earlier runs brought over: Map(source_key -> { pageId, hash, newPath }). */
export async function trackedPages(pool, siteId) {
  const r = await pool.request().input('siteId', U, siteId)
    .query('SELECT source_key, page_id, imported_hash, new_path FROM arion.site_migration_page WHERE site_id = @siteId');
  return new Map(r.recordset.map((x) => [x.source_key, { pageId: x.page_id, hash: x.imported_hash, newPath: x.new_path }]));
}

export async function trackPages(pool, siteId, migrationId, rows) {
  for (const row of rows) {
    await pool.request().input('siteId', U, siteId).input('key', sql.NVarChar(400), row.key).input('pageId', sql.NVarChar(64), row.pageId)
      .input('hash', sql.Char(64), row.hash).input('path', sql.NVarChar(400), row.newPath || null).input('run', U, migrationId)
      .query(`MERGE arion.site_migration_page WITH (HOLDLOCK) AS t
              USING (SELECT @siteId AS site_id, @key AS source_key) AS s ON t.site_id = s.site_id AND t.source_key = s.source_key
              WHEN MATCHED THEN UPDATE SET page_id = @pageId, imported_hash = @hash, new_path = @path, last_migration_id = @run, imported_at = SYSDATETIMEOFFSET()
              WHEN NOT MATCHED THEN INSERT (site_id, source_key, page_id, imported_hash, new_path, last_migration_id) VALUES (@siteId, @key, @pageId, @hash, @path, @run);`);
  }
}

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

/** Pictures already in the Media Library: Map(source url -> { assetId, url }). */
export async function knownMedia(pool, siteId) {
  const r = await pool.request().input('siteId', U, siteId)
    .query('SELECT source_url, asset_id, url FROM arion.site_migration_media WHERE site_id = @siteId');
  return new Map(r.recordset.map((x) => [x.source_url, { assetId: x.asset_id, url: x.url }]));
}

export async function rememberMedia(pool, siteId, sourceUrl, { assetId, url }) {
  await pool.request().input('siteId', U, siteId).input('h', sql.Char(64), sha(sourceUrl)).input('src', sql.NVarChar(1000), String(sourceUrl).slice(0, 1000))
    .input('asset', sql.NVarChar(100), assetId || null).input('url', sql.NVarChar(1000), String(url).slice(0, 1000))
    .query(`IF NOT EXISTS (SELECT 1 FROM arion.site_migration_media WHERE site_id = @siteId AND source_hash = @h)
              INSERT INTO arion.site_migration_media (site_id, source_hash, source_url, asset_id, url) VALUES (@siteId, @h, @src, @asset, @url)`);
}

export default { startRun, setProgress, finishRun, latestRun, getRun, trackedPages, trackPages, knownMedia, rememberMedia, runView, STALE_MS };
