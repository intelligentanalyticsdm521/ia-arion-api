// lib/spamMonitor.js — is the robot check enough? (Brandon, 22 Oct 2026)
//
// Per website and overall, per week and per month, from the submissions the
// spam guard judged (arion.site_form_submission and arion.site_booking_request,
// the ones with a spam score):
//   received   every submission judged
//   stopped    held as spam by the checks, by reason: the robot check, the
//              trap, too fast, rate limits, content
//   passed     not held by the checks
//   leaked     passed, and later marked "Mark as spam" by the business or by IA
//   leak rate  leaked / passed
// A site is FLAGGED when, in a month, more than SPAM_LEAK_MAX_PER_MONTH got
// through (default 3) or, once SPAM_LEAK_RATE_MIN_PASSED passed (default 20), the
// leak rate is over SPAM_LEAK_RATE_MAX (default 5%):
// "Consider adding the extra robot check for this site" (Turnstile with the
// site's own keys, a few cents a month). The thresholds are settings.
//
// Pure counting over rows; the SQL is one read per window.

import sql from 'mssql';

export const REASON_GROUPS = Object.freeze(['robot', 'trap', 'tooFast', 'rate', 'content']);
const ROBOT_CODES = new Set(['altcha_failed', 'altcha_missing', 'altcha_replayed', 'altcha_expired', 'turnstile_failed', 'turnstile_missing', 'bad_stamp']);

export function thresholds(env = process.env) {
  const n = Number(env.SPAM_LEAK_MAX_PER_MONTH);
  const r = Number(env.SPAM_LEAK_RATE_MAX);
  const m = Number(env.SPAM_LEAK_RATE_MIN_PASSED);
  return {
    maxLeaksPerMonth: Number.isFinite(n) && n >= 0 ? n : 3,
    maxLeakRate: Number.isFinite(r) && r >= 0 && r <= 1 ? r : 0.05,
    // A rate means little on a handful of messages (1 of 2 is 50%): it counts from this many passed.
    minPassedForRate: Number.isFinite(m) && m >= 0 ? Math.floor(m) : 20,
  };
}

function reasonsOf(stored) {
  if (!stored) return [];
  try { const v = typeof stored === 'string' ? JSON.parse(stored) : stored; return Array.isArray(v) ? v : []; } catch { return []; }
}

/** The one reason group a held submission is counted under (the strongest kind of evidence first). */
export function groupOf(reasons) {
  const codes = reasons.map((r) => r?.code).filter(Boolean);
  if (codes.some((c) => ROBOT_CODES.has(c))) return 'robot';
  if (codes.includes('trap')) return 'trap';
  if (codes.includes('too_fast')) return 'tooFast';
  if (codes.some((c) => c === 'rate_ip' || c === 'rate_site')) return 'rate';
  return 'content';
}

const THRESHOLD = 5;

/**
 * @param {{spam_score:number|null, spam_verdict:string|null, spam_by:string|null, spam_reasons:string|null}[]} rows
 */
export function summarize(rows) {
  const out = { received: 0, stopped: 0, byReason: Object.fromEntries(REASON_GROUPS.map((g) => [g, 0])), passed: 0, leaked: 0, leakRate: null };
  for (const r of rows || []) {
    if (r.spam_score == null) continue; // taken before the checks existed: never judged
    out.received += 1;
    const heldByChecks = Number(r.spam_score) >= THRESHOLD;
    if (heldByChecks) {
      out.stopped += 1;
      out.byReason[groupOf(reasonsOf(r.spam_reasons))] += 1;
    } else {
      out.passed += 1;
      if (r.spam_verdict === 'spam' && r.spam_by === 'owner') out.leaked += 1;
    }
  }
  out.leakRate = out.passed ? Math.round((out.leaked / out.passed) * 10000) / 10000 : null;
  return out;
}

export function flagged(month, t = thresholds()) {
  if (!month) return false;
  const rateCounts = (month.passed ?? 0) >= (t.minPassedForRate ?? 0);
  return month.leaked > t.maxLeaksPerMonth || (rateCounts && month.leakRate != null && month.leakRate > t.maxLeakRate);
}

export const FLAG_WORDS = 'Consider adding the extra robot check for this site';

/** The windows: the last 7 days and this calendar month (UTC). */
export function windows(nowMs = Date.now()) {
  const d = new Date(nowMs);
  return {
    week: new Date(nowMs - 7 * 24 * 3600 * 1000),
    month: new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)),
  };
}

/** Judged submissions since a moment, for one site or every site. */
export async function readRows(pool, { since, siteId = null }) {
  const req = pool.request().input('since', sql.DateTimeOffset, since);
  if (siteId) req.input('siteId', sql.UniqueIdentifier, siteId);
  const where = `COALESCE(submitted_at, created_at) >= @since AND spam_score IS NOT NULL${siteId ? ' AND site_id = @siteId' : ''}`;
  const r = await req.query(`
    SELECT site_id, tenant_id, spam_score, spam_verdict, spam_by, spam_reasons FROM arion.site_form_submission WHERE ${where}
    UNION ALL
    SELECT site_id, tenant_id, spam_score, spam_verdict, spam_by, spam_reasons FROM arion.site_booking_request WHERE ${where}`);
  return r.recordset || [];
}

/** One site: { week, month, flagged } for Website > Overview. */
export async function siteSummary(pool, siteId, { nowMs = Date.now(), env = process.env, read = readRows } = {}) {
  const w = windows(nowMs);
  const [weekRows, monthRows] = await Promise.all([read(pool, { since: w.week, siteId }), read(pool, { since: w.month, siteId })]);
  const month = summarize(monthRows);
  return { week: summarize(weekRows), month, flagged: flagged(month, thresholds(env)), thresholds: thresholds(env) };
}

/** Every site, and overall, for IA's page and the weekly summary. */
export async function allSites(pool, { nowMs = Date.now(), env = process.env, read = readRows } = {}) {
  const w = windows(nowMs);
  const [weekRows, monthRows] = await Promise.all([read(pool, { since: w.week }), read(pool, { since: w.month })]);
  const t = thresholds(env);
  const ids = new Map();
  for (const r of [...weekRows, ...monthRows]) ids.set(String(r.site_id).toLowerCase(), { siteId: r.site_id, tenantId: r.tenant_id });
  const sites = [...ids.values()].map(({ siteId, tenantId }) => {
    const key = String(siteId).toLowerCase();
    const month = summarize(monthRows.filter((r) => String(r.site_id).toLowerCase() === key));
    return { siteId, tenantId, week: summarize(weekRows.filter((r) => String(r.site_id).toLowerCase() === key)), month, flagged: flagged(month, t) };
  });
  sites.sort((a, b) => (Number(b.flagged) - Number(a.flagged)) || ((b.month.leakRate ?? -1) - (a.month.leakRate ?? -1)) || (b.month.received - a.month.received));
  return { overall: { week: summarize(weekRows), month: summarize(monthRows) }, sites, thresholds: t };
}

/** The weekly summary to IA, in plain words. Pure. */
export function renderWeekly(report, names = new Map()) {
  const o = report.overall;
  const pct = (x) => (x == null ? 'n/a' : `${(x * 100).toFixed(1)}%`);
  const lines = [
    `Last 7 days, every website: ${o.week.received} received, ${o.week.stopped} spam stopped (robot check ${o.week.byReason.robot}, trap ${o.week.byReason.trap}, too fast ${o.week.byReason.tooFast}, rate limits ${o.week.byReason.rate}, content ${o.week.byReason.content}), ${o.week.passed} passed, ${o.week.leaked} got through (leak rate ${pct(o.week.leakRate)}).`,
    `This month: ${o.month.received} received, ${o.month.stopped} stopped, ${o.month.leaked} got through (leak rate ${pct(o.month.leakRate)}).`,
  ];
  const flaggedSites = report.sites.filter((s) => s.flagged);
  if (flaggedSites.length) {
    lines.push(`${flaggedSites.length === 1 ? 'One website needs' : `${flaggedSites.length} websites need`} a look (more than ${report.thresholds.maxLeaksPerMonth} got through this month, or over ${pct(report.thresholds.maxLeakRate)} once ${report.thresholds.minPassedForRate} passed):`);
    for (const s of flaggedSites) lines.push(`  ${names.get(String(s.siteId).toLowerCase()) || s.siteId}: ${s.month.leaked} got through of ${s.month.passed} passed (${pct(s.month.leakRate)}). ${FLAG_WORDS}.`);
  } else {
    lines.push('No website crossed the line this month: the robot check is holding.');
  }
  const esc = (x) => String(x).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  return {
    subject: flaggedSites.length ? `Website spam this week: ${flaggedSites.length} site${flaggedSites.length === 1 ? '' : 's'} to look at` : 'Website spam this week: the robot check is holding',
    text: lines.join('\n'),
    html: lines.map((l) => `<p>${esc(l)}</p>`).join(''),
  };
}

export default { summarize, groupOf, flagged, thresholds, windows, readRows, siteSummary, allSites, renderWeekly, FLAG_WORDS, REASON_GROUPS };
