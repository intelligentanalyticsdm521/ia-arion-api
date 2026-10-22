// lib/formSpamGuard.js — the spam verdict for a website form or booking that
// reaches arion-api (POST /forms/submit, POST /bookings/submit, and the
// form.submitted site event). The rules themselves are in formSpamRules.mjs
// (pure, shared byte for byte with LUMEN's SPARK-hosted forms); this file does
// the parts that need the world: the rate counters, the database (the owner's
// learned patterns, the 24-hour duplicate), and Cloudflare.
//
// THE RULES THAT MATTER (Brandon, 22 Oct 2026):
//   - a spam submission is KEPT, marked, never deleted;
//   - it is never sent on: no SPARK contact, no platform event, so no SPARK
//     inbox lead, no flow, no notification;
//   - Turnstile is checked here with TURNSTILE_SECRET_KEY. With no secret set,
//     the check is skipped and logged ONCE per process — a missing key never
//     makes every real inquiry spam, and never fails silently either;
//   - Cloudflare unreachable is never spam (our outage must not cost a lead).
//
// Only a flood is refused outright (HTTP 429, nothing stored): more than
// HARD_IP_LIMIT submissions from one visitor address in ten minutes. Below
// that, "too many" is a spam reason and the row is kept like any other.

import sql from 'mssql';
import * as R from './formSpamRules.mjs';
import { checkRate } from './rateLimiter.js';

export const SOFT_IP_LIMIT = 5;      // per visitor address, 10 minutes → spam reason
export const HARD_IP_LIMIT = 30;     // per visitor address, 10 minutes → 429, not stored
export const SITE_LIMIT = 60;        // per website, 1 hour → spam reason
export const DUPLICATE_HOURS = 24;

// Test seam: production never changes these.
export const guardDeps = {
  env: process.env,
  fetch: (...a) => globalThis.fetch(...a),
  now: () => Date.now(),
  checkRate,
  log: (...a) => console.warn(...a),
};

let loggedNoSecret = false;
/** For tests: forget that the missing-secret line was printed. */
export function _resetGuardLogOnce() { loggedNoSecret = false; }

export function turnstileKeys(env = guardDeps.env) {
  return {
    secret: String(env.TURNSTILE_SECRET_KEY || '').trim(),
    siteKey: String(env.TURNSTILE_SITE_KEY || '').trim(),
  };
}

const IP_RE = /^(?:\d{1,3}\.){3}\d{1,3}$|^[0-9a-f:]{2,45}$/i;

/**
 * The VISITOR's address. A WordPress site posts from its own server, so the
 * plugin forwards the address it saw (ia_client_ip); anything else uses the
 * request's own. Only a well-formed address is believed.
 */
export function visitorIp(req, body) {
  const fromSite = R.guardValue(body, R.CLIENT_IP_FIELD).trim();
  if (fromSite && IP_RE.test(fromSite)) return fromSite.slice(0, 45);
  const xff = req?.headers?.['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) return xff.split(',')[0].trim().replace(/:\d+$/, '').slice(0, 45);
  return String(req?.socket?.remoteAddress || req?.ip || 'unknown').slice(0, 45);
}

/** The owner's learned patterns for these candidates, as R.contentReasons wants them. */
export async function loadLearned(pool, tenantId, patterns) {
  const learned = new Map();
  if (!pool || !tenantId || !patterns.length) return learned;
  try {
    const r = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('keys', sql.NVarChar(sql.MAX), JSON.stringify(patterns.map((p) => `${p.kind}|${p.pattern}`)))
      .query(`
        SELECT kind, pattern, spam_marks, ham_marks
          FROM arion.form_spam_pattern
         WHERE tenant_id = @tenantId
           AND CONCAT(kind, N'|', pattern) IN (SELECT value FROM OPENJSON(@keys))`);
    for (const row of r.recordset || []) learned.set(`${row.kind}|${row.pattern}`, row);
  } catch (e) {
    // The table is new (migration 086): a business must not lose a lead
    // because the learning could not be read.
    guardDeps.log('[formSpamGuard] learned patterns unreadable:', e.message);
  }
  return learned;
}

/** Was the same message from the same person stored in the last 24 hours? */
export async function seenWithin24h(pool, { table, tenantId, siteId, hash }) {
  if (!pool || !hash) return false;
  const t = table === 'booking' ? 'arion.site_booking_request' : 'arion.site_form_submission';
  try {
    const r = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('hash', sql.Char(64), hash)
      .input('hours', sql.Int, DUPLICATE_HOURS)
      .query(`SELECT TOP 1 1 AS hit FROM ${t}
               WHERE tenant_id = @tenantId AND site_id = @siteId AND content_hash = @hash
                 AND created_at >= DATEADD(HOUR, -@hours, SYSDATETIMEOFFSET())`);
    return (r.recordset || []).length > 0;
  } catch (e) {
    guardDeps.log('[formSpamGuard] duplicate check skipped:', e.message);
    return false;
  }
}

/**
 * The verdict for one website submission.
 *
 * @returns {Promise<{
 *   verdict: 'clean'|'spam', score: number, reasons: object[],
 *   contentHash: string|null, clientIp: string, hardBlock: boolean,
 *   retryAfter?: number, turnstile: string
 * }>}
 */
export async function judgeWebsiteSubmission({
  pool, req, body, tenantId, siteId, siteToken, email, phone, message, fields, table = 'form',
}) {
  const now = guardDeps.now();
  const clientIp = visitorIp(req, body);

  // A flood is refused before anything is read or stored.
  const hard = guardDeps.checkRate({ key: `formspam:hard:${clientIp}`, windowSec: 600, maxHits: HARD_IP_LIMIT });
  if (!hard.ok) {
    return { verdict: 'spam', score: 0, reasons: [], contentHash: null, clientIp, hardBlock: true, retryAfter: hard.retryAfter, turnstile: 'not_checked' };
  }

  const reasons = [];

  // Robots: the trap, the signed time stamp, Turnstile.
  const trap = R.trapFilled(body);
  const stamp = R.checkStamp({
    stamp: R.guardValue(body, R.STAMP_FIELD),
    secret: siteToken,
    scope: String(siteId).toLowerCase(),
    nowMs: now,
  });
  const { secret } = turnstileKeys();
  const shown = R.guardValue(body, R.TURNSTILE_SHOWN_FIELD) === '1';
  let turnstile;
  if (trap) {
    turnstile = { state: 'not_checked' }; // already decided; spend no call on it
  } else {
    turnstile = await R.verifyTurnstile({
      secret, token: R.guardValue(body, R.TURNSTILE_FIELD), shown, ip: clientIp, fetchImpl: guardDeps.fetch,
    });
  }
  if (turnstile.state === 'skipped' && !loggedNoSecret) {
    loggedNoSecret = true;
    guardDeps.log('[formSpamGuard] TURNSTILE_SECRET_KEY is not set: the robot check is SKIPPED on website forms (trap, time, rate and content checks still run). Logged once per process.');
  }
  if (turnstile.state === 'unavailable') {
    guardDeps.log(`[formSpamGuard] Turnstile could not be checked (${(turnstile.codes || []).join(',')}); not counted against the visitor`);
  }
  reasons.push(...R.robotReasons({ trap, stamp, turnstile }));

  // Rates.
  const soft = guardDeps.checkRate({ key: `formspam:ip:${clientIp}`, windowSec: 600, maxHits: SOFT_IP_LIMIT });
  if (!soft.ok) reasons.push({ code: 'rate_ip', points: R.POINTS.rate_ip, text: `More than ${SOFT_IP_LIMIT} messages from one address in 10 minutes` });
  const site = guardDeps.checkRate({ key: `formspam:site:${String(siteId).toLowerCase()}`, windowSec: 3600, maxHits: SITE_LIMIT });
  if (!site.ok) reasons.push({ code: 'rate_site', points: R.POINTS.rate_site, text: `More than ${SITE_LIMIT} messages to this website in an hour` });

  // Content.
  const text = R.textOf({ message, fields });
  const candidates = R.patternsOf({ email, text });
  const learned = await loadLearned(pool, tenantId, candidates);
  reasons.push(...R.contentReasons({ email, text, learned }));

  const contentHash = R.contentHash({ email, phone, text });
  if (contentHash && await seenWithin24h(pool, { table, tenantId, siteId, hash: contentHash })) {
    reasons.push({ code: 'duplicate', points: R.POINTS.duplicate, text: 'Same message as one received in the last 24 hours' });
  }

  const { verdict, score } = R.verdictOf(reasons);
  return { verdict, score, reasons, contentHash, clientIp, hardBlock: false, turnstile: turnstile.state };
}

/**
 * The owner's mark teaches the patterns of that one submission.
 *   previous: the owner's earlier mark on it ('spam'|'clean'|null) — undone first,
 *             so changing your mind never counts twice.
 *   next:     'spam' | 'clean'
 */
export async function learnFromMark(executor, { tenantId, patterns, previous, next }) {
  if (!patterns.length || previous === next) return 0;
  const col = (v) => (v === 'spam' ? 'spam_marks' : 'ham_marks');
  let n = 0;
  for (const { kind, pattern } of patterns) {
    const reqst = new sql.Request(executor)
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('kind', sql.NVarChar(20), kind)
      .input('pattern', sql.NVarChar(200), pattern);
    const undo = previous ? `${col(previous)} = CASE WHEN ${col(previous)} > 0 THEN ${col(previous)} - 1 ELSE 0 END,` : '';
    await reqst.query(`
      IF NOT EXISTS (SELECT 1 FROM arion.form_spam_pattern WITH (UPDLOCK, HOLDLOCK)
                      WHERE tenant_id = @tenantId AND kind = @kind AND pattern = @pattern)
        INSERT INTO arion.form_spam_pattern (tenant_id, kind, pattern, spam_marks, ham_marks)
        VALUES (@tenantId, @kind, @pattern, 0, 0);
      UPDATE arion.form_spam_pattern
         SET ${undo} ${col(next)} = ${col(next)} + 1, last_marked_at = SYSDATETIMEOFFSET()
       WHERE tenant_id = @tenantId AND kind = @kind AND pattern = @pattern;`);
    n++;
  }
  return n;
}

/** The plain sentence list a screen shows for a stored verdict. */
export function reasonsOf(stored) {
  if (!stored) return [];
  try {
    const v = typeof stored === 'string' ? JSON.parse(stored) : stored;
    return Array.isArray(v) ? v.filter((r) => r && r.text) : [];
  } catch {
    return [];
  }
}
