// routes/arion/seoReports.js — SEO > Reports (scope
// SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md section 3 row "Reports",
// section 5.7). Replaces the page's five static cards and dead button.
//
//   GET  /seo/reports?siteId=              the site's schedule and its report
//                                          history (newest first)
//   GET  /seo/reports/preview?siteId=      the report for the last 30 days, made
//                                          from our tables now (the model and its
//                                          number rows, as the PDF and the email
//                                          print them); nothing is kept
//   POST /seo/reports                      { siteId } make a report now (the last
//                                          30 days) and keep it in the history
//   PUT  /seo/reports/schedule             { siteId, cadence: 'weekly' |
//                                          'biweekly' | 'monthly' | 'off',
//                                          recipients?: [] }
//   GET  /seo/reports/:reportId/pdf?siteId= the white-label PDF of a kept report,
//                                          painted from the model kept with it
//                                          (the person presses Download; the
//                                          file is never sent anywhere else)
//
// GATE. Mounted in routes/arion.js under /seo, behind requireSeoAddon(), which
// names the catalog key arion_seo_reports for /reports (SEO_ROUTE_FEATURES).
// A report reads what our own checks already stored: making one costs nothing
// and calls no paid provider. The scheduled send is lib/seoReport/runner.js.
//
// SCOPE: the site is looked up by the resolved business (req.tenant.tenantId)
// and the siteId; every read and write after that names both.

import { Router } from 'express';
import sql from 'mssql';
import { getServicesPool } from '../../db/servicesPool.js';
import { attachAgencyContext } from '../../lib/agency.js';
import { flippedByLabel } from './seoFeed.js';
import { buildSeoReport, periodFor, firstDueOn, REPORT_CADENCES, REPORTS_START_ON } from '../../lib/seoReport/build.js';
import { readReportInputs, readBranding } from '../../lib/seoReport/read.js';
import { renderSeoReportPdf, reportRows } from '../../lib/seoReport/paint.js';
import { cleanRecipients, MAX_RECIPIENTS } from '../../lib/seoReport/send.js';
import { createReportStore, scheduleShape, reportShape } from '../../lib/seoReport/store.js';
import { makeReport } from '../../lib/seoReport/runner.js';

export const REPORTS_FEATURE = 'arion_seo_reports';
const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad = (res, status, code, message) => res.status(status).json({ error: { code, message, status } });

/** The words the page shows for the schedule. */
export const SCHEDULE_WORDS = Object.freeze({
  off: 'No report is scheduled for this website.',
  weekly: 'A report for the week before goes out every Monday.',
  biweekly: 'A report for the two weeks before goes out every other Monday.',
  monthly: 'A report for the month before goes out on the first Monday of each month.',
  whoDefault: "It goes to the business's own email address.",
  tooMany: `A report can go to at most ${MAX_RECIPIENTS} addresses.`,
  badAddress: 'One of the addresses is not an email address.',
});

async function defaultLoadSite(pool, tenantId, siteId) {
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .query('SELECT site_id, tenant_id, domain, seo_addon_tier FROM arion.site WHERE tenant_id = @tenantId AND site_id = @siteId');
  return r.recordset?.[0] || null;
}

async function defaultFetchLogo(url) {
  const { fetchLogoDataUri } = await import('../../lib/audit/runner.js');
  const { safeFetch } = await import('../../lib/audit/safeFetch.js');
  return fetchLogoDataUri(url, (u, o) => safeFetch(u, o));
}

/** A file name for the download: letters, digits and dashes only. */
export function pdfFileName(model) {
  const base = String(model?.site?.domain || 'website').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'website';
  return `seo-report-${base}-${model?.period?.start || 'period'}-to-${model?.period?.end || 'end'}.pdf`;
}

/**
 * @param {object} [deps] { getPool, loadSite, store(pool), readInputs, readBrand, paintPdf, fetchLogo, now, agencyContext, agencyName, log }
 */
export function createSeoReportsRouter(deps = {}) {
  const getPool = deps.getPool || getServicesPool;
  const loadSite = deps.loadSite || defaultLoadSite;
  const storeFor = deps.store || ((pool) => createReportStore(pool));
  const now = deps.now || (() => new Date());
  const log = deps.log || console;
  const paintPdf = deps.paintPdf || renderSeoReportPdf;
  const fetchLogo = deps.fetchLogo || defaultFetchLogo;
  const readDeps = { readReportInputs: deps.readInputs, readBranding: deps.readBrand };
  const router = Router();
  router.use(deps.agencyContext || attachAgencyContext());

  async function load(req, res, siteId) {
    const tenantId = req.tenant?.tenantId;
    if (!siteId) { bad(res, 400, 'MISSING_PARAM', 'siteId required'); return null; }
    if (!GUID_RE.test(String(siteId))) { bad(res, 400, 'VALIDATION_ERROR', 'siteId must be a GUID'); return null; }
    if (req.seoFeature && req.seoFeature.key !== REPORTS_FEATURE) { bad(res, 403, 'feature_not_in_plan', "This needs the SEO add-on's reports."); return null; }
    const pool = await getPool();
    const site = await loadSite(pool, tenantId, String(siteId));
    if (!site) { bad(res, 404, 'NOT_FOUND', 'Site not found'); return null; }
    return { pool, site, store: storeFor(pool) };
  }

  async function listing(ctx) {
    const [schedule, rows] = await Promise.all([
      ctx.store.schedule(ctx.site.tenant_id, ctx.site.site_id),
      ctx.store.list(ctx.site.tenant_id, ctx.site.site_id),
    ]);
    const s = scheduleShape(schedule);
    const active = s && s.enabled ? s : null;
    return {
      siteId: ctx.site.site_id,
      schedule: s,
      scheduleWords: active ? SCHEDULE_WORDS[active.cadence] : SCHEDULE_WORDS.off,
      recipientsWords: active && active.recipients.length ? null : SCHEDULE_WORDS.whoDefault,
      maxRecipients: MAX_RECIPIENTS,
      reports: rows.map(reportShape),
    };
  }

  router.get('/', async (req, res) => {
    try {
      const ctx = await load(req, res, req.query.siteId);
      if (!ctx) return undefined;
      return res.json(await listing(ctx));
    } catch (err) {
      log.error?.('[arion/seo/reports GET]', err);
      return bad(res, 500, 'INTERNAL_ERROR', 'The reports could not be read.');
    }
  });

  router.get('/preview', async (req, res) => {
    try {
      const ctx = await load(req, res, req.query.siteId);
      if (!ctx) return undefined;
      const at = now();
      const period = periodFor('last30', at);
      const inputs = await (deps.readInputs || readReportInputs)(ctx.pool, { site: ctx.site, period, deps: { log } });
      const brand = await (deps.readBrand || readBranding)(ctx.site.tenant_id);
      const model = buildSeoReport({ site: ctx.site, businessName: brand.businessName, agency: brand.agency, period, ...inputs, now: at });
      return res.json({ model, rows: reportRows(model) });
    } catch (err) {
      log.error?.('[arion/seo/reports/preview]', err);
      return bad(res, 500, 'INTERNAL_ERROR', 'The report could not be made just now.');
    }
  });

  router.post('/', async (req, res) => {
    try {
      const ctx = await load(req, res, req.body?.siteId);
      if (!ctx) return undefined;
      const byLabel = await flippedByLabel(req, { agencyName: deps.agencyName });
      const userId = GUID_RE.test(String(req.platformUser?.userId || '')) ? req.platformUser.userId : null;
      const at = now();
      const made = await makeReport(ctx.pool, ctx.site, {
        kind: 'by_hand', period: periodFor('last30', at), byUserId: userId, byLabel, now: at, store: ctx.store,
        deps: { ...readDeps, log },
      });
      if (made.error) return bad(res, 500, 'REPORT_NOT_MADE', 'The report could not be made this time. Nothing was sent.');
      return res.json({ reportId: made.reportId, model: made.model, rows: reportRows(made.model), ...(await listing(ctx)) });
    } catch (err) {
      log.error?.('[arion/seo/reports POST]', err);
      return bad(res, 500, 'INTERNAL_ERROR', 'The report could not be made this time. Nothing was sent.');
    }
  });

  router.put('/schedule', async (req, res) => {
    try {
      const { siteId, cadence, recipients } = req.body || {};
      if (![...REPORT_CADENCES, 'off'].includes(cadence)) return bad(res, 400, 'VALIDATION_ERROR', 'cadence must be weekly, biweekly, monthly or off');
      const raw = Array.isArray(recipients) ? recipients.filter((x) => String(x || '').trim()) : [];
      if (raw.length > MAX_RECIPIENTS) return bad(res, 400, 'VALIDATION_ERROR', SCHEDULE_WORDS.tooMany);
      const list = cleanRecipients(raw);
      if (list.length !== new Set(raw.map((x) => String(x).trim().toLowerCase())).size) return bad(res, 400, 'VALIDATION_ERROR', SCHEDULE_WORDS.badAddress);
      const ctx = await load(req, res, siteId);
      if (!ctx) return undefined;
      const existing = await ctx.store.schedule(ctx.site.tenant_id, ctx.site.site_id);
      const byLabel = await flippedByLabel(req, { agencyName: deps.agencyName });
      const userId = GUID_RE.test(String(req.platformUser?.userId || '')) ? req.platformUser.userId : null;
      if (cadence === 'off') {
        if (existing) {
          await ctx.store.saveSchedule(ctx.site.tenant_id, ctx.site.site_id, {
            cadence: existing.cadence, enabled: false, recipients: list.length ? list : (JSON.parse(existing.recipients_json || 'null') || []),
            nextDueOn: existing.next_due_on, byUserId: userId, byLabel,
          });
        }
      } else {
        await ctx.store.saveSchedule(ctx.site.tenant_id, ctx.site.site_id, {
          cadence, enabled: true, recipients: list, nextDueOn: firstDueOn(cadence, now(), REPORTS_START_ON), byUserId: userId, byLabel,
        });
      }
      return res.json(await listing(ctx));
    } catch (err) {
      log.error?.('[arion/seo/reports/schedule PUT]', err);
      return bad(res, 500, 'INTERNAL_ERROR', 'The schedule could not be saved.');
    }
  });

  router.get('/:reportId/pdf', async (req, res) => {
    try {
      if (!/^\d{1,18}$/.test(String(req.params.reportId))) return bad(res, 400, 'VALIDATION_ERROR', 'reportId must be a number');
      const ctx = await load(req, res, req.query.siteId);
      if (!ctx) return undefined;
      const row = await ctx.store.get(ctx.site.tenant_id, ctx.site.site_id, req.params.reportId);
      if (!row) return bad(res, 404, 'NOT_FOUND', 'Report not found');
      let model = null;
      try { model = row.model_json ? JSON.parse(row.model_json) : null; } catch { model = null; }
      if (row.state !== 'built' || !model) return bad(res, 409, 'REPORT_NOT_READY', 'This report was not made, so there is no PDF for it.');
      const logoDataUri = model.agency?.logoUrl ? await fetchLogo(model.agency.logoUrl).catch(() => null) : null;
      const pdf = await paintPdf(model, { logoDataUri });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${pdfFileName(model)}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      return res.send(pdf);
    } catch (err) {
      log.error?.('[arion/seo/reports/pdf]', err);
      return bad(res, 500, 'INTERNAL_ERROR', 'The PDF could not be made just now.');
    }
  });

  return router;
}

export default createSeoReportsRouter();
