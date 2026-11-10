// lib/freeSites/store.js — the free websites' rows (migration 123). Every
// function takes the pool; nothing here decides.

import sql from 'mssql';
import { HOLD_FILE } from './overlay.js';

/** Before migration 123 the columns are not there: a ping or a stamp then does nothing (never an error per request). */
const notYet = (e) => e?.number === 207 || e?.number === 208;

const json = (v) => (v == null ? null : JSON.stringify(v).slice(0, 100_000));

/** The audit trail: one row per thing that happened to a free website. */
export async function recordEvent(pool, { siteId, tenantId = null, kind, reason = null, by = null, detail = null }) {
  await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('kind', sql.NVarChar(30), kind)
    .input('reason', sql.NVarChar(1000), reason ? String(reason).slice(0, 1000) : null)
    .input('by', sql.NVarChar(200), by ? String(by).slice(0, 200) : null)
    .input('detail', sql.NVarChar(sql.MAX), json(detail))
    .query(`INSERT INTO arion.free_site_event (site_id, tenant_id, kind, reason, by_who, detail_json)
            VALUES (@siteId, @tenantId, @kind, @reason, @by, @detail)`);
}

export async function listEvents(pool, siteId, limit = 50) {
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('n', sql.Int, Math.max(1, Math.min(200, limit)))
    .query('SELECT TOP (@n) event_id, kind, reason, by_who, detail_json, created_at FROM arion.free_site_event WHERE site_id = @siteId ORDER BY created_at DESC, event_id DESC');
  return r.recordset || [];
}

/** Move a free site from one state to another; false when it was not in `from` (somebody else moved it). */
export async function setState(pool, { siteId, from, to }) {
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('from', sql.NVarChar(20), from)
    .input('to', sql.NVarChar(20), to)
    .query(`UPDATE arion.site SET free_state = @to, free_state_at = SYSDATETIMEOFFSET(), updated_at = SYSDATETIMEOFFSET()
            WHERE site_id = @siteId AND free_site = 1 AND free_state = @from`);
  return (r.rowsAffected?.[0] || 0) > 0;
}

export async function getSite(pool, siteId) {
  const r = await pool.request().input('siteId', sql.UniqueIdentifier, siteId).query('SELECT * FROM arion.site WHERE site_id = @siteId');
  return r.recordset[0] || null;
}

export async function findFreeSiteByLabel(pool, label) {
  const r = await pool.request().input('label', sql.NVarChar(63), String(label || '').toLowerCase())
    .query('SELECT TOP 1 * FROM arion.site WHERE free_address = @label');
  return r.recordset[0] || null;
}

/** A visit: at most one write an hour per site. True when it was written. */
export async function stampVisit(pool, siteId) {
  try { return await stampVisitRaw(pool, siteId); } catch (e) { if (notYet(e)) return false; throw e; }
}
async function stampVisitRaw(pool, siteId) {
  const r = await pool.request().input('siteId', sql.UniqueIdentifier, siteId)
    .query(`UPDATE arion.site SET last_visit_at = SYSDATETIMEOFFSET()
            WHERE site_id = @siteId AND free_site = 1 AND (last_visit_at IS NULL OR last_visit_at < DATEADD(hour, -1, SYSDATETIMEOFFSET()))`);
  return (r.rowsAffected?.[0] || 0) > 0;
}

/**
 * Somebody signed in to the business used ARION: at most one write an hour.
 * Returns the business's sleeping free sites (to wake now).
 */
export async function stampOwnerSeen(pool, tenantId) {
  try { return await stampOwnerSeenRaw(pool, tenantId); } catch (e) { if (notYet(e)) return []; throw e; }
}
async function stampOwnerSeenRaw(pool, tenantId) {
  const r = await pool.request().input('tenantId', sql.UniqueIdentifier, tenantId)
    .query(`UPDATE arion.site SET owner_seen_at = SYSDATETIMEOFFSET()
            WHERE tenant_id = @tenantId AND free_site = 1 AND (owner_seen_at IS NULL OR owner_seen_at < DATEADD(hour, -1, SYSDATETIMEOFFSET()));
            SELECT site_id FROM arion.site WHERE tenant_id = @tenantId AND free_site = 1 AND free_state = N'sleeping';`);
  return (r.recordsets?.[r.recordsets.length - 1] || r.recordset || []).map((x) => x.site_id);
}

/**
 * Free websites that may go to sleep: active, on the Free plan, live for
 * longer than `days`, no visit and no ARION use by the business for `days`.
 * The sign-in check (platform-api) and the plan check are the caller's.
 */
export async function sleepCandidates(pool, { days, limit = 200 }) {
  const r = await pool.request()
    .input('days', sql.Int, days)
    .input('n', sql.Int, limit)
    .query(`SELECT TOP (@n) s.*
            FROM arion.site s
            WHERE s.free_site = 1 AND s.free_state = N'active'
              AND ISNULL(s.arion_tier, N'lite') = N'lite'
              AND s.created_at < DATEADD(day, -@days, SYSDATETIMEOFFSET())
              AND (s.last_visit_at IS NULL OR s.last_visit_at < DATEADD(day, -@days, SYSDATETIMEOFFSET()))
              AND (s.owner_seen_at IS NULL OR s.owner_seen_at < DATEADD(day, -@days, SYSDATETIMEOFFSET()))
              AND EXISTS (SELECT 1 FROM arion.site_publish_release r
                          WHERE r.site_id = s.site_id AND r.env = N'production' AND r.status IN (N'live', N'replaced')
                            AND r.started_at < DATEADD(day, -@days, SYSDATETIMEOFFSET()))
            ORDER BY s.created_at`);
  return r.recordset || [];
}

/** Sleeping free websites (the wake check reads each business's last sign-in). */
export async function sleepingSites(pool, { limit = 500 } = {}) {
  const r = await pool.request().input('n', sql.Int, limit)
    .query(`SELECT TOP (@n) * FROM arion.site WHERE free_site = 1 AND free_state = N'sleeping' ORDER BY free_state_at`);
  return r.recordset || [];
}

/** The last production release that was the site itself (not a hold page). */
export async function lastContentRelease(pool, siteId, limit = 30) {
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('n', sql.Int, limit)
    .query(`SELECT TOP (@n) release_id, version, status, manifest_json FROM arion.site_publish_release
            WHERE site_id = @siteId AND env = N'production' AND status IN (N'live', N'replaced')
            ORDER BY version DESC`);
  for (const row of r.recordset || []) {
    let m = null;
    try { m = JSON.parse(row.manifest_json || 'null'); } catch { m = null; }
    if (m && !Object.prototype.hasOwnProperty.call(m, HOLD_FILE)) return { ...row, manifest: m };
  }
  return null;
}

/** Hosts a free website may not link to: IDA's list, and every taken-down free site's address. */
export async function loadBadHosts(pool, freeDomain) {
  const r = await pool.request().query(`SELECT host FROM arion.free_site_bad_host;
    SELECT free_address FROM arion.site WHERE free_site = 1 AND free_state = N'taken_down' AND free_address IS NOT NULL;`);
  const sets = r.recordsets || [r.recordset || []];
  const out = new Set((sets[0] || []).map((x) => String(x.host).toLowerCase()));
  for (const x of sets[1] || []) out.add(`${String(x.free_address).toLowerCase()}.${freeDomain}`);
  return out;
}

export async function addBadHost(pool, { host, reason = null, by = null }) {
  await pool.request()
    .input('host', sql.NVarChar(253), host)
    .input('reason', sql.NVarChar(400), reason)
    .input('by', sql.NVarChar(200), by)
    .query(`IF NOT EXISTS (SELECT 1 FROM arion.free_site_bad_host WHERE host = @host)
              INSERT INTO arion.free_site_bad_host (host, reason, added_by) VALUES (@host, @reason, @by)`);
}

export async function listBadHosts(pool) {
  const r = await pool.request().query('SELECT host, reason, added_by, added_at FROM arion.free_site_bad_host ORDER BY added_at DESC');
  return r.recordset || [];
}

/* ── Reports ─────────────────────────────────────────────────────────────── */

export async function insertReport(pool, { siteId, label, reason, details, email, reporterHash }) {
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId || null)
    .input('label', sql.NVarChar(63), label)
    .input('reason', sql.NVarChar(30), reason)
    .input('details', sql.NVarChar(2000), details || null)
    .input('email', sql.NVarChar(320), email || null)
    .input('hash', sql.NVarChar(64), reporterHash || null)
    .query(`INSERT INTO arion.free_site_report (site_id, label, reason, details, reporter_email, reporter_hash)
            OUTPUT inserted.report_id
            VALUES (@siteId, @label, @reason, @details, @email, @hash)`);
  return r.recordset[0]?.report_id || null;
}

/** Reports from one place about one site in the last day (the same person reporting again is one report). */
export async function recentReportsFrom(pool, { label, reporterHash }) {
  const r = await pool.request()
    .input('label', sql.NVarChar(63), label)
    .input('hash', sql.NVarChar(64), reporterHash)
    .query(`SELECT COUNT(*) AS n FROM arion.free_site_report WHERE label = @label AND reporter_hash = @hash AND created_at > DATEADD(day, -1, SYSDATETIMEOFFSET())`);
  return Number(r.recordset[0]?.n || 0);
}

export async function listReports(pool, { status = 'open', limit = 100 } = {}) {
  const r = await pool.request()
    .input('status', sql.NVarChar(20), status)
    .input('n', sql.Int, Math.max(1, Math.min(500, limit)))
    .query(`SELECT TOP (@n) rp.report_id, rp.site_id, rp.label, rp.reason, rp.details, rp.reporter_email, rp.status,
                   rp.handled_by, rp.handled_at, rp.handled_note, rp.created_at, s.free_state, s.tenant_id,
                   (SELECT COUNT(*) FROM arion.free_site_report x WHERE x.label = rp.label AND x.status = N'open') AS open_for_site
            FROM arion.free_site_report rp LEFT JOIN arion.site s ON s.site_id = rp.site_id
            WHERE rp.status = @status ORDER BY rp.created_at DESC`);
  return r.recordset || [];
}

/** Close every open report about a site (it was taken down, or looked at and kept). */
export async function closeReports(pool, { siteId, label = null, status, by, note = null }) {
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId || null)
    .input('label', sql.NVarChar(63), label)
    .input('status', sql.NVarChar(20), status)
    .input('by', sql.NVarChar(200), by)
    .input('note', sql.NVarChar(1000), note)
    .query(`UPDATE arion.free_site_report SET status = @status, handled_by = @by, handled_at = SYSDATETIMEOFFSET(), handled_note = @note
            WHERE status = N'open' AND (site_id = @siteId OR (@label IS NOT NULL AND label = @label))`);
  return r.rowsAffected?.[0] || 0;
}

/* ── Sign-ups ────────────────────────────────────────────────────────────── */

export async function signupCounts(pool, { email, sourceHash }) {
  const r = await pool.request()
    .input('email', sql.NVarChar(320), email)
    .input('hash', sql.NVarChar(64), sourceHash)
    .query(`SELECT
              (SELECT COUNT(*) FROM arion.free_site_signup WHERE email = @email AND outcome = N'created') AS email_created,
              (SELECT COUNT(*) FROM arion.free_site_signup WHERE source_hash = @hash AND created_at > DATEADD(hour, -1, SYSDATETIMEOFFSET())) AS source_hour,
              (SELECT COUNT(*) FROM arion.free_site_signup WHERE source_hash = @hash AND outcome = N'created' AND created_at > DATEADD(day, -1, SYSDATETIMEOFFSET())) AS source_day`);
  const row = r.recordset[0] || {};
  return { emailCreated: Number(row.email_created || 0), sourceHour: Number(row.source_hour || 0), sourceDay: Number(row.source_day || 0) };
}

export async function recordSignup(pool, { email, sourceHash, sessionId = null, tenantId = null, siteId = null, outcome }) {
  await pool.request()
    .input('email', sql.NVarChar(320), email)
    .input('hash', sql.NVarChar(64), sourceHash)
    .input('sid', sql.NVarChar(200), sessionId)
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('outcome', sql.NVarChar(20), outcome)
    .query(`INSERT INTO arion.free_site_signup (email, source_hash, session_id, tenant_id, site_id, outcome)
            VALUES (@email, @hash, @sid, @tenantId, @siteId, @outcome)`);
}

/** Does this email already own an ARION website (free or paid)? */
export async function emailHasArionSite(pool, email) {
  const r = await pool.request().input('email', sql.NVarChar(320), email)
    .query(`SELECT TOP 1 1 AS x FROM arion.signup_session ss JOIN arion.site s ON s.site_id = ss.site_id WHERE LOWER(ss.email) = @email`);
  return !!r.recordset[0];
}

/** Mark the site the free sign-up made: a free website, Free plan, static. */
export async function markFreeSite(pool, siteId) {
  await pool.request().input('siteId', sql.UniqueIdentifier, siteId)
    .query(`UPDATE arion.site SET free_site = 1, free_state = N'active', free_state_at = SYSDATETIMEOFFSET(), arion_tier = N'lite',
                   publish_mode = N'static', updated_at = SYSDATETIMEOFFSET()
            WHERE site_id = @siteId`);
}

export default {
  recordEvent, listEvents, setState, getSite, findFreeSiteByLabel, stampVisit, stampOwnerSeen, sleepCandidates, sleepingSites,
  lastContentRelease, loadBadHosts, addBadHost, listBadHosts, insertReport, recentReportsFrom, listReports, closeReports,
  signupCounts, recordSignup, emailHasArionSite, markFreeSite,
};
