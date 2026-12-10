// lib/seoReport/runner.js — making an SEO report and the scheduled run.
//
//   makeReport(pool, site, opts)  claim the history row, read our tables, build
//                                 the model, keep it on the row. Used by the
//                                 Reports page ("Make a report now") and by the
//                                 scheduled run.
//   runSeoReportTick(pool, deps)  POST /internal/seo-reports/tick (rung daily
//                                 by arion-func src/functions/seoReports.js):
//                                 every schedule that is due, for a site that
//                                 still has the SEO add-on, whose plan still
//                                 includes arion_seo_reports (a cancelled
//                                 add-on is refused there; a plan that cannot be
//                                 read holds the schedule this run): claim the
//                                 week's or month's report once, build it, send
//                                 it (lib/seoReport/send.js), move the schedule
//                                 on to its next due day.
//
// A schedule whose report could not be built is NOT moved on: the next run
// asks again (lib/seoReport/store.js claim takes the failed row back), and the
// history row says what went wrong. A schedule whose plan no longer includes
// SEO reports is moved on with nothing made; one whose plan cannot be read is
// held where it is. A report that was
// built and whose email was refused or held is moved on (the report is in the
// history, downloadable, with the email's answer beside it); sending it again
// is a person's decision.
//
// Nothing here calls SE Ranking or the data feed: a report reads what our own
// checks already stored. It costs nothing to make.

import { buildSeoReport, periodFor, nextDueAfter, firstDueOn, REPORTS_START_ON } from './build.js';
import { businessTimeZone } from '../businessTimeZone.js';
import { readReportInputs, readBranding } from './read.js';
import { renderSeoReportEmail } from './paint.js';
import { sendSeoReport } from './send.js';
import { createReportStore, dueSchedules, ensureDefaultSchedules, alignDefaultSchedules } from './store.js';

export const REPORT_FEATURE_KEY = 'arion_seo_reports';
const DEFAULT_BUDGET_MS = 100_000;
const parse = (s) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };
const todayOf = (d) => d.toISOString().slice(0, 10);

/** The portal's Reports page for a site, or null when no portal address is configured. */
export function reportsUrlFor(env = process.env) {
  const base = String(env.PUBLIC_PORTAL_URL || env.PORTAL_URL || '').trim().replace(/\/+$/, '');
  if (!base) return null;
  return `${base}/app/services/arion_seo_reports`;
}

/**
 * Build one report and keep it.
 * @param {object} pool
 * @param {object} site   { site_id, tenant_id, domain, seo_addon_tier }
 * @param {object} opts   { kind: 'scheduled'|'by_hand', period, scheduleId, byUserId, byLabel, deps, now }
 * @returns {Promise<{ reportId: string|null, model?: object, branding?: object, claimed: boolean, error?: string }>}
 */
export async function makeReport(pool, site, { kind, period, scheduleId = null, byUserId = null, byLabel = null, deps = {}, now = new Date(), store = null } = {}) {
  const s = store || createReportStore(pool);
  const reportId = await s.claim(site.tenant_id, site.site_id, { scheduleId, kind, period, byUserId, byLabel });
  if (!reportId) return { reportId: null, claimed: false };
  try {
    const inputs = await (deps.readReportInputs || readReportInputs)(pool, { site, period, deps });
    const branding = await (deps.readBranding || readBranding)(site.tenant_id, deps);
    const timeZone = await (deps.timeZoneOf || businessTimeZone)(pool, site.tenant_id).catch(() => null);
    const model = buildSeoReport({ site, businessName: branding.businessName, agency: branding.agency, period, ...inputs, now, timeZone });
    await s.built(site.tenant_id, site.site_id, reportId, model);
    return { reportId, model, branding, claimed: true };
  } catch (err) {
    (deps.log || console).error?.(`[seo-report] report ${reportId} for site ${site.site_id} could not be made`, err);
    await s.failed(site.tenant_id, site.site_id, reportId, 'The report could not be made this time.').catch(() => {});
    return { reportId, claimed: true, error: err.message };
  }
}

/**
 * One scheduled run. Never throws for one schedule.
 * @param {object} pool
 * @param {object} [deps] { env, now, startOn (first send day, default REPORTS_START_ON; null = none), getEntitlements, featureDecision, canSend, send, readReportInputs, readBranding, store, dueSchedules, log, budgetMs, onlySites }
 */
export async function runSeoReportTick(pool, deps = {}) {
  const started = Date.now();
  const env = deps.env || process.env;
  const now = (deps.now || (() => new Date()))();
  const log = deps.log || ((m) => console.log(`[seo-report] ${m}`));
  const budgetMs = deps.budgetMs ?? DEFAULT_BUDGET_MS;
  const decide = deps.featureDecision || (await import('../featureGate.js')).featureDecision;
  const store = deps.store || createReportStore(pool);
  const summary = { ok: true, due: 0, made: 0, sent: 0, notSent: 0, failed: 0, held: 0, refused: 0, already: 0, defaultsCreated: 0, defaultsAligned: 0, more: false, notes: [] };

  const today = todayOf(now);
  const startOn = deps.startOn === undefined ? REPORTS_START_ON : deps.startOn;
  // The first due day per cadence: always a Monday, never before the first
  // send day (REPORTS_START_ON, Brandon 10 Dec 2026: nothing before launch).
  const firstDue = Object.fromEntries(['weekly', 'biweekly', 'monthly'].map((c) => [c, firstDueOn(c, now, startOn)]));
  // Every SEO site without a schedule gets the default one first, at its
  // rung's cadence (D-SEO-GROWTH-NO-REPORT-DELIVERED,
  // D-SEO-REPORT-CADENCE-NOT-BY-TIER). A failure here is logged and the due
  // schedules still run.
  try {
    summary.defaultsCreated = await (deps.ensureDefaultSchedules || ensureDefaultSchedules)(pool, firstDue);
    if (summary.defaultsCreated) log(`${summary.defaultsCreated} default schedule(s) made for SEO sites that had none`);
  } catch (err) {
    log(`the default schedules could not be made: ${err.message}`);
    summary.notes.push('The default report schedules could not be made this run.');
  }
  // A default schedule whose site changed rung follows the new rung; one a
  // person set on the Reports page is never changed.
  try {
    summary.defaultsAligned = await (deps.alignDefaultSchedules || alignDefaultSchedules)(pool, firstDue);
    if (summary.defaultsAligned) log(`${summary.defaultsAligned} default schedule(s) moved to their SEO rung's cadence`);
  } catch (err) {
    log(`the default schedules could not follow their rung: ${err.message}`);
    summary.notes.push('The default report schedules could not follow their SEO rung this run.');
  }
  if (startOn && today < startOn) {
    // Nothing is made or sent before the first send day.
    summary.notes.push(`No scheduled report is made before ${startOn}.`);
    return summary;
  }
  const only = deps.onlySites || null;
  const due = (await (deps.dueSchedules || dueSchedules)(pool, today)).filter((x) => !only || only.has(String(x.site_id).toUpperCase()));
  summary.due = due.length;
  for (const row of due) {
    if (Date.now() - started > budgetMs) { summary.more = true; break; }
    const site = { site_id: row.site_id, tenant_id: row.tenant_id, domain: row.domain, seo_addon_tier: row.seo_addon_tier };
    try {
      const gate = await decide(row.tenant_id, REPORT_FEATURE_KEY, 'spend', { getEntitlements: deps.getEntitlements });
      if (gate.action === 'refuse') {
        // The plan no longer includes SEO reports: nothing is made for this
        // period, and the schedule moves on to the next one, so a refused
        // schedule never sits at the front of the due list (oldest first,
        // fifty a run) ahead of the ones that should go.
        summary.refused += 1;
        log(`site ${row.site_id}: the plan does not include SEO reports; nothing made`);
        await store.advance(row.tenant_id, row.site_id, row.schedule_id, { nextDueOn: nextDueAfter(row.cadence, periodFor(row.cadence, now).end), reportId: null });
        continue;
      }
      if (gate.action !== 'run') { summary.held += 1; log(`site ${row.site_id}: held (${gate.reason})`); continue; }

      const period = periodFor(row.cadence, now);
      const made = await makeReport(pool, site, { kind: 'scheduled', period, scheduleId: row.schedule_id, byLabel: 'Scheduled', deps: { ...deps, log: { warn: log, error: log } }, now, store });
      if (!made.claimed) {
        // This week's or month's report was made by an earlier run: move on.
        summary.already += 1;
        await store.advance(row.tenant_id, row.site_id, row.schedule_id, { nextDueOn: nextDueAfter(row.cadence, period.end), reportId: null });
        continue;
      }
      if (made.error) { summary.failed += 1; summary.notes.push(`A report for ${row.domain || row.site_id} could not be made.`); continue; }
      summary.made += 1;

      const email = renderSeoReportEmail(made.model, { reportsUrl: reportsUrlFor(env) });
      const result = await sendSeoReport({
        tenantId: row.tenant_id,
        recipients: parse(row.recipients_json) || [],
        businessEmail: made.branding?.businessEmail || null,
        email,
        fromName: made.model.agency?.name || undefined,
        correlationId: `seo-report-${String(row.site_id).toLowerCase()}-${period.start}`,
      }, { env, canSend: deps.canSend, send: deps.send, log: { warn: log } });
      await store.emailed(row.tenant_id, row.site_id, made.reportId, result);
      if (result.status === 'sent') summary.sent += 1; else summary.notSent += 1;
      await store.advance(row.tenant_id, row.site_id, row.schedule_id, { nextDueOn: nextDueAfter(row.cadence, period.end), reportId: made.reportId });
    } catch (err) {
      summary.failed += 1;
      log(`site ${row.site_id}: ${err.message}`);
    }
  }
  return summary;
}

export default { makeReport, runSeoReportTick, reportsUrlFor, REPORT_FEATURE_KEY };
