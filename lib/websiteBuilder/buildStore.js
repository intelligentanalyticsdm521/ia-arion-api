// lib/websiteBuilder/buildStore.js — arion.site_build (migration 112): one AI
// website build, its progress (what the Building screen shows) and its result.

import sql from 'mssql';

const parse = (s, fallback = null) => { if (!s) return fallback; try { return JSON.parse(s); } catch { return fallback; } };

export function viewOf(row) {
  if (!row) return null;
  return {
    buildId: row.build_id,
    siteId: row.site_id,
    tenantId: row.tenant_id,
    status: row.status,
    path: row.path,
    siteType: row.site_type,
    look: row.look,
    steps: parse(row.steps_json, []),
    result: parse(row.result_json, null),
    error: row.error || null,
    previewUrl: row.preview_url || null,
    previewPublishedAt: row.preview_published_at || null,
    sentToClientAt: row.sent_to_client_at || null,
    tourSeenAt: row.tour_seen_at || null,
    createdAt: row.created_at,
    finishedAt: row.finished_at || null,
  };
}

export async function createBuild(pool, { siteId, tenantId, path, siteType, look, inputs, steps, by }) {
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('path', sql.NVarChar(20), path)
    .input('type', sql.NVarChar(20), siteType)
    .input('look', sql.NVarChar(20), look)
    .input('inputs', sql.NVarChar(sql.MAX), JSON.stringify(inputs || {}))
    .input('steps', sql.NVarChar(sql.MAX), JSON.stringify(steps || []))
    .input('by', sql.NVarChar(200), by ? String(by).slice(0, 200) : null)
    .query(`INSERT INTO arion.site_build (site_id, tenant_id, path, site_type, look, inputs_json, steps_json, created_by)
            OUTPUT INSERTED.* VALUES (@siteId, @tenantId, @path, @type, @look, @inputs, @steps, @by)`);
  return r.recordset[0];
}

export async function getBuild(pool, buildId, tenantId) {
  const r = await pool.request()
    .input('id', sql.UniqueIdentifier, buildId)
    .input('tid', sql.UniqueIdentifier, tenantId)
    .query('SELECT * FROM arion.site_build WHERE build_id = @id AND tenant_id = @tid');
  return r.recordset[0] || null;
}

export async function latestBuild(pool, siteId, tenantId) {
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('tid', sql.UniqueIdentifier, tenantId)
    .query('SELECT TOP 1 * FROM arion.site_build WHERE site_id = @siteId AND tenant_id = @tid ORDER BY created_at DESC');
  return r.recordset[0] || null;
}

export async function saveProgress(pool, buildId, { status, steps, result, error, previewUrl, finished }) {
  await pool.request()
    .input('id', sql.UniqueIdentifier, buildId)
    .input('status', sql.NVarChar(20), status || null)
    .input('steps', sql.NVarChar(sql.MAX), steps ? JSON.stringify(steps) : null)
    .input('result', sql.NVarChar(sql.MAX), result ? JSON.stringify(result) : null)
    .input('error', sql.NVarChar(1000), error ? String(error).slice(0, 1000) : null)
    .input('preview', sql.NVarChar(400), previewUrl || null)
    .input('finished', sql.Bit, finished ? 1 : 0)
    .query(`UPDATE arion.site_build SET
              status = COALESCE(@status, status),
              steps_json = COALESCE(@steps, steps_json),
              result_json = COALESCE(@result, result_json),
              error = CASE WHEN @error IS NULL THEN error ELSE @error END,
              preview_url = COALESCE(@preview, preview_url),
              finished_at = CASE WHEN @finished = 1 THEN SYSDATETIMEOFFSET() ELSE finished_at END,
              updated_at = SYSDATETIMEOFFSET()
            WHERE build_id = @id`);
}

/** A column that records when something happened once (the preview went live, the client was sent it, the tour was seen). */
const STAMPS = Object.freeze({ preview: 'preview_published_at', sent: 'sent_to_client_at', tour: 'tour_seen_at' });

export async function stamp(pool, buildId, tenantId, which, extra = {}) {
  const col = STAMPS[which];
  if (!col) throw new Error(`unknown stamp ${which}`);
  const r = await pool.request()
    .input('id', sql.UniqueIdentifier, buildId)
    .input('tid', sql.UniqueIdentifier, tenantId)
    .input('preview', sql.NVarChar(400), extra.previewUrl || null)
    .query(`UPDATE arion.site_build SET ${col} = COALESCE(${col}, SYSDATETIMEOFFSET()),
              preview_url = COALESCE(@preview, preview_url), updated_at = SYSDATETIMEOFFSET()
            OUTPUT INSERTED.* WHERE build_id = @id AND tenant_id = @tid`);
  return r.recordset[0] || null;
}

export default { createBuild, getBuild, latestBuild, saveProgress, stamp, viewOf };
