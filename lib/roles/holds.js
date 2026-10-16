// lib/roles/holds.js - the hold of a role run in arion-api: one row per flow
// run + step in arion.flow_role_hold (migration 077), and the call that tells
// platform-api a held run can be asked again.
//
// A role run (lib/roles/runRole.js) claims its run + step FIRST, before
// anything is spent, so a repeat of the step never drafts twice:
//   drafting  the role is writing, in the background (a repeat answers held
//             "drafting"; a claim older than DRAFTING_MINUTES belongs to an
//             attempt that died and is drafted again)
//   pending   the drafts wait for the owner on Needs you (draft_refs_json);
//             every ask reads the drafts' own decisions
//   done      the answer is final (answer_json). A draft that stopped in the
//             background (a refusal, no credits, an error) is kept here with
//             ONCE_FLAG: the next ask answers it once and lets the hold go,
//             so the engine's retry starts a fresh draft (markOnce, clearHold)
//
// THE DRAFTED WAKE-UP (fix round 4, D-ROLE-STEP-TIMEOUT). The engine waits 15
// seconds for a step, and a draft takes longer, so run-role answers held
// "drafting" at once and writes in the background. When the background is
// done (drafted, nothing, or stopped) wakeFlow POSTs /internal/flows/resume
// for that run and step, and the engine asks again at once: the hold answers
// what the draft came to. A wake-up that cannot be sent is written on the
// hold (resume_error) and logged; the engine's held recheck still asks.
//
// TELLING THE FLOW. When the owner decides a draft on Needs you (the content
// queue's approve / skip, the review replies' post / skip), the route calls
// tellWaitingFlows(pool, { tenantId, ref }): every pending hold that carries
// that draft gets POST {PLATFORM_API_URL}/internal/flows/resume { flow_run_id,
// node_id } with PLATFORM_INTERNAL_TOKEN, and the engine asks the step again
// at once. When that call cannot be made it is written on the hold
// (resume_error) and the engine's own held recheck collects the decision. The
// decision itself is never stored here; the draft is its one home.
import sql from 'mssql';
import { platformApiUrl, platformInternalToken } from '../platformEnv.js';
import { argusTables } from '../argus/tables.js';

export const DRAFTING_MINUTES = 20;
/**
 * The step name Ask ARGUS uses when it asks a role for one piece of work
 * (LUMEN services/argus/chatWork.js). Its run id is the chat's own, not a
 * flow run on platform-api, so no wake-up is ever sent for it.
 */
export const CHAT_NODE = 'argus-chat';
export const RESUME_ROUTE = '/internal/flows/resume';
/** Marks a done hold whose answer is given once, then let go (a draft that stopped in the background). */
export const ONCE_FLAG = 'answer_once';
const RESUME_TIMEOUT_MS = 5000;
/**
 * The drafted wake-up's further tries (fix round 5, D-WAKE-BEFORE-HELD): a
 * draft that finishes fast can wake the run while the engine is still saving
 * the held step, and platform-api answers 409 busy. The wake-up is sent again
 * after 2, 4 and 8 seconds; resume_error is written only after the last try.
 */
export const WAKE_RETRY_MS = [2000, 4000, 8000];
const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * platform-api's 409 that means "the run is being saved, try again": reason
 * "busy" (platform-api, fix round 5), or, until both sides land together, a
 * 409 whose run is still "active" (an older engine's reason is a sentence).
 * reason "not_held" (done, moved past, waiting on a date, ...) is never busy.
 */
export function isBusyAnswer(status, body) {
  if (status !== 409 || !body || typeof body !== 'object') return false;
  if (body.reason === 'busy' || body.error === 'busy') return true;
  // platform-api's code says the engine does not have the run in hand.
  if (body.reason === 'not_held') return false;
  // An older engine sends a sentence as reason: a run still active is busy.
  return body.status === 'active';
}

function parseJson(v, dflt) {
  if (v === null || v === undefined || v === '') return dflt;
  if (typeof v !== 'string') return v;
  try { return JSON.parse(v); } catch { return dflt; }
}

/** The drafts a hold carries. PURE. */
export function refsOf(row) {
  const list = parseJson(row?.draft_refs_json, null);
  return Array.isArray(list) ? list.map(String) : [];
}

/** Has a drafting claim been sitting longer than DRAFTING_MINUTES (database clock)? PURE. */
export function draftingStale(row) {
  const made = row?.created_at == null ? NaN : new Date(row.created_at).getTime();
  const now = row?.db_now == null ? NaN : new Date(row.db_now).getTime();
  if (!Number.isFinite(made) || !Number.isFinite(now)) return false;
  return now - made >= DRAFTING_MINUTES * 60 * 1000;
}

export async function readHold(pool, flowRunId, nodeId) {
  const r = await pool.request()
    .input('run', sql.UniqueIdentifier, flowRunId)
    .input('node', sql.NVarChar(80), nodeId)
    .query(`SELECT TOP 1 hold_id, flow_run_id, node_id, tenant_id, role_key, status, draft_refs_json, answer_json, credits,
                   created_at, SYSDATETIMEOFFSET() AS db_now
              FROM arion.flow_role_hold WHERE flow_run_id = @run AND node_id = @node`);
  return r.recordset?.[0] || null;
}

/** Claim the run + step. false = another call holds it (the unique key said so). */
export async function claimHold(pool, p, { roleKey }) {
  try {
    await pool.request()
      .input('run', sql.UniqueIdentifier, p.flowRunId)
      .input('node', sql.NVarChar(80), p.nodeId)
      .input('t', sql.UniqueIdentifier, p.tenantId)
      .input('flow', sql.UniqueIdentifier, p.flowId || null)
      .input('role', sql.NVarChar(120), roleKey)
      .query(`INSERT INTO arion.flow_role_hold (flow_run_id, node_id, tenant_id, flow_id, role_key, status)
              VALUES (@run, @node, @t, @flow, @role, N'drafting')`);
    return true;
  } catch (err) {
    if (err && (err.number === 2627 || err.number === 2601)) return false;
    throw err;
  }
}

export async function dropHold(pool, holdId) {
  await pool.request().input('id', sql.Int, holdId)
    .query(`DELETE FROM arion.flow_role_hold WHERE hold_id = @id AND status = N'drafting'`);
}

export async function markPending(pool, holdId, { refs, credits }) {
  await pool.request()
    .input('id', sql.Int, holdId)
    .input('refs', sql.NVarChar(sql.MAX), JSON.stringify(refs.map(String)))
    .input('credits', sql.Int, credits == null ? null : Math.round(Number(credits)))
    .query(`UPDATE arion.flow_role_hold SET status = N'pending', draft_refs_json = @refs, credits = @credits WHERE hold_id = @id`);
}

export async function markDone(pool, holdId, { answer, refs = null, credits = undefined }) {
  const req = pool.request()
    .input('id', sql.Int, holdId)
    .input('answer', sql.NVarChar(sql.MAX), JSON.stringify(answer));
  const sets = ["status = N'done'", 'answer_json = @answer', 'finished_at = SYSDATETIMEOFFSET()'];
  if (refs) { req.input('refs', sql.NVarChar(sql.MAX), JSON.stringify(refs.map(String))); sets.push('draft_refs_json = @refs'); }
  if (credits !== undefined) { req.input('credits', sql.Int, credits == null ? null : Math.round(Number(credits))); sets.push('credits = @credits'); }
  await req.query(`UPDATE arion.flow_role_hold SET ${sets.join(', ')} WHERE hold_id = @id`);
}

/**
 * A draft that stopped in the background: its answer is kept for the next
 * ask, which answers it once and lets the hold go (clearHold). Only a claim
 * still drafting is marked: drafts already written (pending) are never undone.
 */
export async function markOnce(pool, holdId, { answer }) {
  await pool.request()
    .input('id', sql.Int, holdId)
    .input('answer', sql.NVarChar(sql.MAX), JSON.stringify({ ...answer, [ONCE_FLAG]: true }))
    .query(`UPDATE arion.flow_role_hold SET status = N'done', answer_json = @answer, finished_at = SYSDATETIMEOFFSET()
             WHERE hold_id = @id AND status = N'drafting'`);
}

/** The answer a done hold keeps once, without its flag; null for an ordinary done hold. PURE. */
export function onceAnswer(row) {
  const prior = parseJson(row?.answer_json, null);
  if (!prior || typeof prior !== 'object' || prior[ONCE_FLAG] !== true) return null;
  const { [ONCE_FLAG]: _flag, ...answer } = prior;
  return answer;
}

/** Let go of a hold whose once-answer was given, so the next ask drafts afresh. */
export async function clearHold(pool, holdId) {
  await pool.request().input('id', sql.Int, holdId)
    .query(`DELETE FROM arion.flow_role_hold WHERE hold_id = @id AND status = N'done'`);
}

/**
 * The credits these roles spent since the hold was claimed (argus.credit_use,
 * role_key: LUMEN migration 198). null when they cannot be read; never a guess.
 */
export async function creditsSince(pool, { tenantId, roleKeys, holdId }) {
  try {
    const T = await argusTables(pool);
    const req = pool.request().input('tid', sql.UniqueIdentifier, tenantId).input('hold', sql.Int, holdId);
    const keys = (roleKeys || []).map(String);
    keys.forEach((k, i) => req.input(`r${i}`, sql.NVarChar(80), k));
    const r = await req.query(`SELECT COALESCE(SUM(u.credits), 0) AS credits
                                 FROM ${T.CREDIT_USE} u
                                WHERE u.tenant_id = @tid AND u.role_key IN (${keys.map((_, i) => `@r${i}`).join(', ') || "N''"})
                                  AND u.occurred_at >= (SELECT h.created_at FROM arion.flow_role_hold h WHERE h.hold_id = @hold)`);
    const n = Number(r.recordset?.[0]?.credits);
    return Number.isFinite(n) ? n : null;
  } catch (err) {
    console.warn(`[role-run] credits for ${roleKeys} not read: ${err.message}`);
    return null;
  }
}

/**
 * POST /internal/flows/resume for one held run. Never throws. drafted: the
 * background draft is ready (platform-api's "drafted" wake-up, not the
 * owner's answer).
 */
export async function resumeRun({ flowRunId, nodeId, drafted = false }, opts = {}) {
  const env = opts.env || process.env;
  const base = platformApiUrl(env);
  const token = platformInternalToken(env);
  if (!base || !token) return { resumed: false, error: 'PLATFORM_API_URL / PLATFORM_INTERNAL_TOKEN not configured' };
  const doFetch = opts.fetchImpl || globalThis.fetch;
  try {
    const res = await doFetch(`${String(base).replace(/\/+$/, '')}${RESUME_ROUTE}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-token': token },
      body: JSON.stringify({ flow_run_id: String(flowRunId), node_id: nodeId, ...(drafted ? { drafted: true } : {}) }),
      signal: AbortSignal.timeout(RESUME_TIMEOUT_MS),
    });
    if (res && res.status >= 200 && res.status < 300) return { resumed: true };
    let body = null;
    try { body = typeof res?.json === 'function' ? await res.json() : null; } catch { body = null; }
    const said = body && typeof body.message === 'string' ? `: ${body.message}` : '';
    return { resumed: false, status: res?.status ?? null, busy: isBusyAnswer(res?.status, body), error: `platform-api answered ${res?.status}${said}` };
  } catch (err) {
    return { resumed: false, error: err?.message || 'unreachable' };
  }
}

/**
 * The owner decided a draft: tell every flow waiting on it to ask again.
 * Never throws (the decision is already saved on the draft).
 */
export async function tellWaitingFlows(pool, { tenantId, ref }, opts = {}) {
  const key = String(ref ?? '').trim();
  if (!key) return { held: false, told: 0, errors: [] };
  let rows = [];
  try {
    const r = await pool.request()
      .input('t', sql.UniqueIdentifier, tenantId)
      .input('refJson', sql.NVarChar(200), `%"${key.replace(/["%_[\]]/g, '')}"%`)
      .query(`SELECT hold_id, flow_run_id, node_id FROM arion.flow_role_hold
               WHERE tenant_id = @t AND status = N'pending' AND draft_refs_json LIKE @refJson`);
    rows = r.recordset || [];
  } catch (err) {
    console.error(`[role-run] the flows waiting on ${key} could not be read: ${err.message}`);
    return { held: false, told: 0, errors: [err.message] };
  }
  const errors = [];
  let told = 0;
  for (const row of rows) {
    // A draft Ask ARGUS asked for has no flow run to wake (CHAT_NODE).
    if (row.node_id === CHAT_NODE) continue;
    const out = await wakeFlow(pool, { holdId: row.hold_id, flowRunId: row.flow_run_id, nodeId: row.node_id }, opts);
    if (out.resumed) told += 1;
    else errors.push(out.error);
  }
  return { held: rows.length > 0, told, errors };
}

/**
 * Tell platform-api a held run can be asked again (POST /internal/flows/resume),
 * and write the call on the hold. Never throws; a call that fails is logged.
 * The background draft's "drafted" wake-up and the owner's decision both come here.
 */
export async function wakeFlow(pool, { holdId, flowRunId, nodeId, drafted = false }, opts = {}) {
  let out = await resumeRun({ flowRunId, nodeId, drafted }, opts);
  if (drafted) {
    // The engine may still be saving the held step (409 busy): try again
    // after 2, 4 and 8 seconds. A run that is done (409 not_held) is not retried.
    const sleep = typeof opts.sleep === 'function' ? opts.sleep : defaultSleep;
    for (const ms of WAKE_RETRY_MS) {
      if (out.resumed || !out.busy) break;
      await sleep(ms);
      out = await resumeRun({ flowRunId, nodeId, drafted }, opts);
    }
  }
  if (!out.resumed) {
    console.warn(`[role-run] flow run ${flowRunId} step ${nodeId}: platform-api was not told to ask again (${out.error}); the engine's held recheck will ask.`);
  }
  if (holdId != null && pool) {
    try {
      await pool.request()
        .input('id', sql.Int, holdId)
        .input('sent', sql.DateTimeOffset, out.resumed ? new Date() : null)
        .input('err', sql.NVarChar(400), out.resumed ? null : String(out.error || '').slice(0, 400))
        .query('UPDATE arion.flow_role_hold SET resume_sent_at = @sent, resume_error = @err WHERE hold_id = @id');
    } catch (e) {
      console.warn(`[role-run] resume note not written: ${e.message}`);
    }
  }
  return out;
}

export default { DRAFTING_MINUTES, ONCE_FLAG, WAKE_RETRY_MS, isBusyAnswer, refsOf, draftingStale, readHold, claimHold, dropHold, markPending, markDone, markOnce, onceAnswer, clearHold, creditsSince, resumeRun, wakeFlow, tellWaitingFlows };
