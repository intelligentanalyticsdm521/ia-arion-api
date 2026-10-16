// lib/team/roleFlow.js - "is this business's role flow on?", read from the
// platform database the way the role run reads its own hold: one statement,
// no cache, no guess. Copied from LUMEN src/lib/team/roleFlow.js roleFlowOn
// (agents phase B fix round 2, 16 Oct 2026, verdict M2), with ARION's start.
//
// Agents phase B (platform-api lib/flows/roleSwitch.js): each business's copy
// of a role's flow is the core.flow row with source_ref 'setting:role:<role>'.
// It answers for the business only when ALL of these hold:
//   - the flow is switched on (status 'active')
//   - its published version starts with the start this product feeds
//     (ARION's Reviews: arion.start_review_received)
//   - that start is switched on on the platform (core.flow_step_type.active);
//     the engine starts nothing from a switched-off start, so a flow whose
//     start is off answers nobody
// ARION's reader is the review intake (lib/gbpReplyRunner.js
// runReviewReplyTick): a review is taken in only while the business's Reviews
// role flow is on, because that flow is the only thing that answers it.
//
// roleFlowOn(tenantId, roleKey, { getPool }) ->
//   { ok: true, on: boolean, flow_id: string|null }
//   { ok: false, error }   could not read: the caller decides nothing on it
import sql from 'mssql';

/** The start each role's flow listens on, for the roles ARION asks about. */
export const ROLE_FLOW_STARTS = Object.freeze({
  'arion.reviews': 'arion.start_review_received',
});

export const ROLE_FLOW_SQL = `SELECT TOP 1 f.flow_id
  FROM core.flow f
  JOIN core.flow_version v ON v.flow_id = f.flow_id AND v.version = f.published_version
 WHERE f.tenant_id = @t AND f.source_ref = @src AND f.status = N'active'
   AND JSON_VALUE(v.definition_json, '$.start.step_key') = @start
   AND EXISTS (SELECT 1 FROM core.flow_step_type st WHERE st.step_key = @start AND st.active = 1)`;

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function roleFlowOn(tenantId, roleKey, opts = {}) {
  const start = ROLE_FLOW_STARTS[roleKey];
  if (!start) return { ok: false, error: `${roleKey} has no role flow ARION reads` };
  if (!GUID_RE.test(String(tenantId || ''))) return { ok: false, error: 'no business id' };
  try {
    const get = opts.getPool || (await import('../../db/platformPool.js')).getPlatformPool;
    const pool = await get();
    if (!pool || typeof pool.request !== 'function') throw new Error('no platform database connection');
    const r = await pool.request()
      .input('t', sql.UniqueIdentifier, String(tenantId))
      .input('src', sql.NVarChar(200), `setting:role:${roleKey}`)
      .input('start', sql.NVarChar(80), start)
      .query(ROLE_FLOW_SQL);
    const rows = r?.recordset;
    if (!Array.isArray(rows)) throw new Error('the platform database gave an answer this code does not understand');
    const flowId = rows[0]?.flow_id ? String(rows[0].flow_id) : null;
    return { ok: true, on: !!flowId, flow_id: flowId };
  } catch (err) {
    return { ok: false, error: `could not read ${roleKey}'s flow: ${err?.message || err}` };
  }
}

/** A flow run that is still going (platform-api lib/flows/store.js LIVE): the run will answer its record. */
export const LIVE_RUN_STATUSES = Object.freeze(['active', 'waiting', 'held']);

/**
 * Which of these records have a LIVE run in any flow (active, waiting or
 * held), read from core.flow_run (record_type / record_id, migration 051).
 * The review intake's re-ring rings every review with none: one that never
 * got a run, and one whose run ended without answering it (failed, done or
 * exited while the row is still 'new'; fix round 3).
 * @returns {Promise<{ ok: true, live: Set<string> } | { ok: false, error: string }>}  ids lower-cased
 */
export async function recordsWithLiveRuns(tenantId, recordType, ids, opts = {}) {
  const list = [...new Set((ids || []).map((x) => String(x).toLowerCase()).filter((x) => GUID_RE.test(x)))];
  if (!list.length) return { ok: true, live: new Set() };
  try {
    const get = opts.getPool || (await import('../../db/platformPool.js')).getPlatformPool;
    const pool = await get();
    if (!pool || typeof pool.request !== 'function') throw new Error('no platform database connection');
    const req = pool.request()
      .input('t', sql.UniqueIdentifier, String(tenantId))
      .input('rtype', sql.NVarChar(40), recordType);
    const names = list.map((id, i) => { req.input(`r${i}`, sql.NVarChar(100), id); return `@r${i}`; });
    const r = await req.query(`SELECT DISTINCT LOWER(record_id) AS record_id FROM core.flow_run
                                WHERE tenant_id = @t AND LOWER(record_type) = @rtype AND LOWER(record_id) IN (${names.join(', ')})
                                  AND status IN (${LIVE_RUN_STATUSES.map((s) => `N'${s}'`).join(', ')})`);
    if (!Array.isArray(r?.recordset)) throw new Error('the platform database gave an answer this code does not understand');
    return { ok: true, live: new Set(r.recordset.map((x) => String(x.record_id).toLowerCase())) };
  } catch (err) {
    return { ok: false, error: `could not read the flow runs: ${err?.message || err}` };
  }
}

export default { roleFlowOn, recordsWithLiveRuns, LIVE_RUN_STATUSES, ROLE_FLOW_STARTS, ROLE_FLOW_SQL };
