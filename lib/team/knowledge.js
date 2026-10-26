// lib/team/knowledge.js — a role's playbook and learnings, as a job reads them,
// and the agent's proposed changes to them.
//
//   knowledgeFor(tenantId, roleKey)
//     GET  {PLATFORM_API_URL}/internal/agents/:tenantId/:roleKey/knowledge
//     -> { ok: true, knowledge: { playbook_md, playbook_settings, learnings_md, version } }
//      | { ok: false, error }
//
//   proposeKnowledge(tenantId, roleKey, { kind, body_md, settings_json?, reason, evidence_json })
//     POST {PLATFORM_API_URL}/internal/agents/:tenantId/:roleKey/proposal
//     -> { ok: true, proposal } | { ok: false, error }
//
// platform-api owns core.agent_document (SCOPE_AGENT_KNOWLEDGE_AND_LEARNING
// 3.1); this file only reads and proposes. The same two settings every other
// platform client here uses (PLATFORM_API_URL and PLATFORM_INTERNAL_TOKEN,
// read only through lib/platformEnv.js), the same header as lib/team/brief.js.
//
// NEVER THROWS, NEVER GUESSES. Any non-2xx, a timeout or a body that is not
// the knowledge shape is { ok: false }. A business with no playbook yet is a
// 200 with playbook_md null: a true answer, "none". The caller decides what
// "could not read" means for its job (a planned piece is not written without
// its playbook; the weekly run writes from the business details as before and
// says so on the run).
//
// A proposal is never active: platform-api stores it 'proposed' and the owner
// approves it. Reporting a proposal that was not stored as stored is the
// catch-swallow-report-success shape, so only a 2xx with a body counts.

import { platformApiUrl, platformInternalToken } from '../platformEnv.js';

export const REQUEST_TIMEOUT_MS = 8000;
export const PROPOSAL_KINDS = Object.freeze(['playbook', 'learnings']);

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLE = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;

function target(tenantId, roleKey, env) {
  const id = String(tenantId || '').trim().toLowerCase();
  const role = String(roleKey || '').trim();
  if (!GUID.test(id)) return { error: 'no business id' };
  if (!ROLE.test(role)) return { error: 'no role' };
  const base = platformApiUrl(env);
  const token = platformInternalToken(env);
  if (!base || !token) return { error: 'PLATFORM_API_URL / PLATFORM_INTERNAL_TOKEN not configured' };
  return { url: `${String(base).replace(/\/+$/, '')}/internal/agents/${encodeURIComponent(id)}/${encodeURIComponent(role)}`, token, id, role };
}

const text = (v) => (typeof v === 'string' && v.trim() ? v : null);

/** The knowledge body, or null when it is not the shape. PURE. */
export function readKnowledgeBody(body) {
  const b = body && typeof body === 'object' && body.data && typeof body.data === 'object' && !('playbook_md' in body) ? body.data : body;
  if (!b || typeof b !== 'object') return null;
  if (!('playbook_md' in b) && !('learnings_md' in b)) return null;
  let settings = b.playbook_settings ?? null;
  if (typeof settings === 'string') { try { settings = JSON.parse(settings); } catch { settings = null; } }
  return {
    playbook_md: text(b.playbook_md),
    playbook_settings: settings && typeof settings === 'object' && !Array.isArray(settings) ? settings : {},
    learnings_md: text(b.learnings_md),
    version: Number.isFinite(Number(b.version)) ? Number(b.version) : null,
  };
}

/**
 * @param {string} tenantId
 * @param {string} roleKey  'arion.blog' | 'arion.social' | ...
 * @param {{fetchImpl?:Function, log?:object, env?:object}} [opts]
 */
export async function knowledgeFor(tenantId, roleKey, opts = {}) {
  const log = opts.log || console;
  const env = opts.env || process.env;
  const t = target(tenantId, roleKey, env);
  const fail = (error) => {
    log.error?.(`[knowledge] could not read the ${roleKey || '(no role)'} playbook for ${tenantId || '(no business)'}: ${error}`);
    return { ok: false, error };
  };
  if (t.error) return fail(t.error);
  const doFetch = opts.fetchImpl || globalThis.fetch;
  let res;
  try {
    res = await doFetch(`${t.url}/knowledge`, {
      headers: { 'x-internal-token': t.token },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (e) {
    return fail(`unreachable (${e?.message || e})`);
  }
  if (!res || res.status !== 200) return fail(`HTTP ${res?.status}`);
  let body;
  try { body = await res.json(); } catch (e) { return fail(`unreadable answer (${e?.message || e})`); }
  const knowledge = readKnowledgeBody(body);
  if (!knowledge) return fail('the answer is not a playbook');
  return { ok: true, knowledge };
}

/**
 * Write a PROPOSED document (never active) through platform-api.
 * @returns {Promise<{ ok: true, proposal: object } | { ok: false, error: string }>}
 */
export async function proposeKnowledge(tenantId, roleKey, payload = {}, opts = {}) {
  const log = opts.log || console;
  const env = opts.env || process.env;
  const t = target(tenantId, roleKey, env);
  const fail = (error) => {
    log.error?.(`[knowledge] the ${roleKey || '(no role)'} proposal for ${tenantId || '(no business)'} was not stored: ${error}`);
    return { ok: false, error };
  };
  if (t.error) return fail(t.error);
  const kind = String(payload.kind || '');
  if (!PROPOSAL_KINDS.includes(kind)) return fail(`kind must be ${PROPOSAL_KINDS.join(' or ')}`);
  const bodyMd = text(payload.body_md);
  if (!bodyMd) return fail('nothing to propose');
  const reason = text(payload.reason);
  if (!reason) return fail('a proposal needs its reason');
  const doFetch = opts.fetchImpl || globalThis.fetch;
  let res;
  try {
    res = await doFetch(`${t.url}/proposal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-internal-token': t.token },
      body: JSON.stringify({
        kind,
        body_md: bodyMd,
        ...(payload.settings_json != null ? { settings_json: payload.settings_json } : {}),
        reason: reason.slice(0, 1000),
        evidence_json: payload.evidence_json ?? null,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (e) {
    return fail(`unreachable (${e?.message || e})`);
  }
  if (!res || res.status < 200 || res.status > 299) return fail(`HTTP ${res?.status}`);
  let body = null;
  try { body = await res.json(); } catch { body = null; }
  if (!body || typeof body !== 'object') return fail('the answer did not say the proposal was stored');
  return { ok: true, proposal: body.data ?? body };
}

export default { knowledgeFor, proposeKnowledge, readKnowledgeBody, REQUEST_TIMEOUT_MS, PROPOSAL_KINDS };
