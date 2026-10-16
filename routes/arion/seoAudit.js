// routes/arion/seoAudit.js
//
// The Site Audit page's routes, on OUR site audit (scope
// SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md sections 3 and 5.4; the crawl
// is arion-func's, the tables are migrations 079 and 080). Mounted at
// /seo/audit in routes/arion.js, after requireSeoAddon, so every path here is
// gated on the site's SEO add-on and the feature catalog key
// arion_seo_site_audit (middleware/requireSeoAddon.js SEO_ROUTE_FEATURES:
// /audit -> arion_seo_site_audit; a POST is a 'spend' intent, so an undecided
// plan holds it and a rung below the catalog's is refused).
//
//   GET  /arion/seo/audit?siteId=              the latest finished audit, in the
//                                             shape this route always answered
//                                             (the Site Audit page and the SEO
//                                             Overview's audit card read it).
//                                             NEVER starts anything: opening
//                                             the Overview used to start a paid
//                                             audit (scope section 6); now a
//                                             page view only reads.
//   GET  /arion/seo/audit/page?siteId=&pageId= one page's audit detail (pageId is
//                                             our page row id)
//   POST /arion/seo/audit/recheck {siteId}     queue an audit now (once an hour)
//   GET  /arion/seo/audit/runs?siteId=         the site's audit history
//   GET  /arion/seo/audit/runs/:runId?siteId=  one audit with its issues
//
// SIDE BY SIDE (Phase 1): ?source=se_ranking on GET / and GET /page passes the
// request on to the old SE Ranking reads in routes/arion.js, read only, for the
// month the two run together. Nothing here deletes or changes an SE Ranking
// object. A site switched off the old tracker (lib/seoOwn/switchOff.js
// isSwitchedOff; arion.site.seo_se_ranking_off_at, migration 085) is answered
// from our tables even with ?source=se_ranking, and never passed on.
//
// SCOPE: everything is read by req.tenant.tenantId (the RESOLVED business) and
// the siteId, joined in SQL (lib/auditSeoRead.js); a page or run id alone opens
// nothing.

import { Router } from 'express';
import { getServicesPool } from '../../db/servicesPool.js';
import { createAuditSeoRepo, shapeAudit, shapePage, runListRow, RECHECK_GAP_MINUTES } from '../../lib/auditSeoRead.js';
import { isSwitchedOff } from '../../lib/seoOwn/switchOff.js';

/**
 * The Domain Metrics card: our link strength and the site's own link counts
 * from our link checks (lib/seoLinks/read.js), or null so the card hides.
 * Never a vendor's trust score.
 */
async function defaultReadDomain(site) {
  const { readAuditDomain } = await import('../../lib/seoLinks/read.js');
  return readAuditDomain(await getServicesPool(), { site });
}

export const SITE_AUDIT_FEATURE = 'arion_seo_site_audit';

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID_RE = /^[1-9][0-9]{0,17}$/;
const fail = (res, status, code, message, extra = {}) => res.status(status).json({ error: { code, message, status, ...extra } });

export function createSeoAuditRouter({ repo = createAuditSeoRepo(getServicesPool), now = () => new Date(), log = console, readDomain = null } = {}) {
  const router = Router({ mergeParams: true });

  /** The business and site of a request, or an answer already sent. */
  async function siteOf(req, res) {
    const tenantId = req.tenant?.tenantId;
    const siteId = String(req.query?.siteId || req.body?.siteId || '');
    if (!tenantId) { fail(res, 403, 'no_business', 'Choose a business first, then try again.'); return null; }
    if (!siteId) { fail(res, 400, 'MISSING_PARAM', 'siteId required'); return null; }
    if (!GUID_RE.test(siteId)) { fail(res, 400, 'BAD_PARAM', 'siteId is not a site id'); return null; }
    const site = await repo.site(tenantId, siteId);
    if (!site) { fail(res, 404, 'NOT_FOUND', 'Site not found'); return null; }
    return { tenantId, siteId, site };
  }

  /**
   * ?source=se_ranking: pass on to the old reads only for a site NOT switched
   * off the old tracker. True when the request was passed on (next('router')
   * already called) or answered (an error); false when ours answers it.
   */
  async function passedToOld(req, res, next) {
    if (String(req.query.source || '').toLowerCase() !== 'se_ranking') return false;
    const tenantId = req.tenant?.tenantId;
    const siteId = String(req.query?.siteId || '');
    if (!tenantId || !GUID_RE.test(siteId)) { next('router'); return true; } // the old handler answers these as it always did
    let site;
    try {
      site = await repo.site(tenantId, siteId);
    } catch (err) {
      log.error?.(`[arion/seo/audit] ${err.message}`);
      fail(res, 500, 'audit_read_failed', "We couldn't load the site audit. Please try again in a minute.");
      return true;
    }
    if (site && isSwitchedOff(site)) return false;
    next('router');
    return true;
  }

  router.get('/', async (req, res, next) => {
    if (await passedToOld(req, res, next)) return undefined;
    try {
      const ctx = await siteOf(req, res);
      if (!ctx) return undefined;
      const runs = await repo.runs(ctx.tenantId, ctx.siteId);
      const latest = runs.find((r) => r.status === 'finished');
      const pages = latest ? await repo.pages(ctx.tenantId, ctx.siteId, latest.audit_run_id) : [];
      const body = shapeAudit({ runs, pages, site: ctx.site, now: now() });
      if (readDomain && body && typeof body === 'object' && 'domain' in body) {
        try {
          body.domain = await readDomain(ctx.site);
        } catch (e) {
          log.warn?.(`[arion/seo/audit] link strength read failed: ${e.message}`);
          body.domain = null;
        }
      }
      return res.json(body);
    } catch (err) {
      log.error?.(`[arion/seo/audit] ${err.message}`);
      return fail(res, 500, 'audit_read_failed', "We couldn't load the site audit. Please try again in a minute.");
    }
  });

  router.get('/page', async (req, res, next) => {
    if (await passedToOld(req, res, next)) return undefined;
    try {
      const ctx = await siteOf(req, res);
      if (!ctx) return undefined;
      const pageId = String(req.query.pageId || '');
      if (!pageId) return fail(res, 400, 'MISSING_PARAM', 'siteId and pageId required');
      if (!ID_RE.test(pageId)) return res.json({ connected: true, status: 'unavailable', page: null, issues: [] });
      const found = await repo.page(ctx.tenantId, ctx.siteId, pageId);
      if (!found) return res.json({ connected: true, status: 'unavailable', page: null, issues: [] });
      return res.json(shapePage(found));
    } catch (err) {
      log.error?.(`[arion/seo/audit/page] ${err.message}`);
      return fail(res, 500, 'audit_read_failed', "We couldn't load that page's audit. Please try again in a minute.");
    }
  });

  router.post('/recheck', async (req, res) => {
    try {
      const ctx = await siteOf(req, res);
      if (!ctx) return undefined;
      if (!String(ctx.site.domain || '').trim()) {
        return fail(res, 409, 'NO_ADDRESS', 'This website has no address on file yet, so there is nothing to check.');
      }
      const userId = GUID_RE.test(String(req.platformUser?.userId || '')) ? req.platformUser.userId : null;
      const q = await repo.queueRecheck(ctx.tenantId, ctx.siteId, userId);
      if (q.outcome === 'running') {
        return res.json({ status: 'running', auditRunId: q.auditRunId, alreadyRunning: true, message: 'A site audit is already running for this website. The results show here when it finishes.' });
      }
      if (q.outcome === 'too_soon') {
        return fail(res, 429, 'RECHECK_TOO_SOON', `This website was checked by hand less than ${RECHECK_GAP_MINUTES} minutes ago. Try again after that.`, { retryAt: q.retryAt || null });
      }
      return res.status(202).json({ status: 'queued', auditRunId: q.auditRunId, message: 'The site audit is queued. A small website is usually done within a few minutes; a big one takes longer.' });
    } catch (err) {
      log.error?.(`[arion/seo/audit/recheck] ${err.message}`);
      return fail(res, 500, 'recheck_failed', "We couldn't start the site audit. Please try again in a minute.");
    }
  });

  router.get('/runs', async (req, res) => {
    try {
      const ctx = await siteOf(req, res);
      if (!ctx) return undefined;
      const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 30));
      const runs = await repo.runs(ctx.tenantId, ctx.siteId, limit);
      return res.json({ data: runs.map(runListRow) });
    } catch (err) {
      log.error?.(`[arion/seo/audit/runs] ${err.message}`);
      return fail(res, 500, 'audit_read_failed', "We couldn't load the audit history. Please try again in a minute.");
    }
  });

  router.get('/runs/:runId', async (req, res) => {
    try {
      const ctx = await siteOf(req, res);
      if (!ctx) return undefined;
      if (!ID_RE.test(String(req.params.runId))) return fail(res, 404, 'not_found', "We couldn't find that site audit.");
      const found = await repo.run(ctx.tenantId, ctx.siteId, req.params.runId);
      if (!found) return fail(res, 404, 'not_found', "We couldn't find that site audit.");
      let summary = {};
      try { summary = found.run.summary_json ? JSON.parse(found.run.summary_json) : {}; } catch { summary = {}; }
      const names = new Map((summary.issueTypes || []).map((t) => [t.key, t]));
      return res.json({
        data: {
          ...runListRow(found.run),
          scoreLabel: summary.scoreLabel || 'Our score',
          issueTypes: summary.issueTypes || [],
          comparison: summary.comparison || null,
          issues: found.issues.map((i) => ({
            url: i.url,
            slug: i.issue_key,
            name: names.get(i.issue_key)?.name || i.issue_key,
            severity: i.severity,
            category: i.category,
            categoryName: names.get(i.issue_key)?.categoryName || null,
            httpStatus: i.http_status ?? null,
            detail: i.detail_plain || null,
            isNew: String(i.first_seen_run_id) === String(found.run.audit_run_id),
            firstSeenRunId: i.first_seen_run_id == null ? null : String(i.first_seen_run_id),
          })),
        },
      });
    } catch (err) {
      log.error?.(`[arion/seo/audit/runs/:id] ${err.message}`);
      return fail(res, 500, 'audit_read_failed', "We couldn't load that site audit. Please try again in a minute.");
    }
  });

  return router;
}

// The mounted router reads the Domain Metrics card from our link checks; a
// router built with its own repo (the tests) reads them only when given readDomain.
export default createSeoAuditRouter({ readDomain: defaultReadDomain });
