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

/**
 * A build that is still "queued" or "running" but has not saved any progress for
 * this long was left behind by a process that stopped (a deploy, a restart, a
 * crash): every step saves its progress, and the whole build takes 3-5 minutes.
 * Left as "running" it was reused by every later start, so the business could
 * never build again (found on dev 9 Nov 2026).
 */
export const ABANDONED_AFTER_MS = 15 * 60 * 1000;
export const ABANDONED_WORDS = 'The build stopped before it finished. Your answers are kept: go back to them and build again.';

export function isAbandoned(row, now = Date.now()) {
  if (!row || !['queued', 'running'].includes(row.status)) return false;
  const at = new Date(row.updated_at || row.created_at).getTime();
  return Number.isFinite(at) && now - at > ABANDONED_AFTER_MS;
}

/** Marks a left-behind build failed and hands back the row as it now reads; any other row is returned as it is. */
export async function settleAbandoned(pool, row, now = Date.now()) {
  if (!isAbandoned(row, now)) return row;
  const steps = (() => { try { return JSON.parse(row.steps_json || '[]'); } catch { return []; } })()
    .map((s) => (s && s.state === 'working' ? { ...s, state: 'failed' } : s));
  await saveProgress(pool, row.build_id, { status: 'failed', steps, error: ABANDONED_WORDS, finished: true });
  return { ...row, status: 'failed', steps_json: JSON.stringify(steps), error: ABANDONED_WORDS };
}

export default { createBuild, getBuild, latestBuild, saveProgress, stamp, viewOf, isAbandoned, settleAbandoned };

/**
 * The Brand step's "Not picked yet" (8 Dec 2026, decision 8): did the latest build use IDA's first pick because the
 * owner pressed Skip for now (or went on without picking)? Read from the build's own answers. Pure.
 */
export function brandNotPickedYet(row) {
  if (!row || !row.inputs_json) return { notPickedYet: false, presetName: null };
  let inputs = null;
  try { inputs = JSON.parse(row.inputs_json); } catch { inputs = null; }
  const b = inputs?.brand || {};
  return { notPickedYet: b.notPickedYet === true, presetName: typeof b.presetName === 'string' ? b.presetName : null };
}

/** "Keep this as my brand" in Brand kit: the latest build's brand is the owner's now (its answers, nothing else). */
export async function markBrandPicked(pool, buildId, tenantId) {
  await pool.request()
    .input('id', sql.UniqueIdentifier, buildId)
    .input('tid', sql.UniqueIdentifier, tenantId)
    .query(`UPDATE arion.site_build SET inputs_json = JSON_MODIFY(inputs_json, '$.brand.notPickedYet', CAST(0 AS BIT))
            WHERE build_id = @id AND tenant_id = @tid AND ISJSON(inputs_json) = 1`);
}
