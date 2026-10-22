// routes/arion/seoExtras.js - the SEO pages in the new shape (SCOPE_ARION_REDESIGN
// _ONE_BUILDER_STATIC_SITES_2026-10-22 step 3; the replacement read-through,
// 10 Oct 2026, extras):
//
//   GET  /seo/next-steps?siteId=[&words=0]   Overview > What to do next (our rules choose; a model only words)
//   GET  /seo/grid?siteId=[&keywordId=]      Keywords & Rankings > Map grid
//   GET  /seo/mentions?siteId=               Links & Mentions > the mention finder's five lists
//   POST /seo/mentions/:id/ask?siteId=       the "ask for the link" email (the owner sends it)
//   PUT  /seo/mentions/:id/status?siteId=    { status: open | asked | fixed | dismissed }
//   GET  /seo/content-gap?siteId=            Site Audit > Competitor content gap
//   POST /seo/content-gap/check?siteId=      check now (free; once a week at most)
//   PUT  /seo/content-gap/:id/status?siteId= { status: open | planned | dismissed }
//   GET  /seo/audit-fixes?siteId=            the latest audit's findings with their buttons, and the changes made
//   POST /seo/audit-fixes/preview?siteId=    { issueKey, url } -> Fix it / Approve / How to
//   POST /seo/audit-fixes/apply?siteId=      { issueKey, url, field, value }
//   POST /seo/audit-fixes/:id/undo?siteId=
//   GET  /search/leads?siteId=&days=         Search Performance > searches that brought leads and bookings
//   GET  /search/old-pages?siteId=           Search Performance > old pages that used to earn clicks
//   GET  /search/bing/crawl-issues?siteId=   Site Audit > Indexing > Bing crawl issues (free, every tier)
//
// The /seo paths are mounted after router.use('/seo', requireSeoAddon()), so
// each keeps its catalog key (SEO_ROUTE_FEATURES): /grid -> arion_seo_rankings,
// /mentions -> arion_seo_mention_finder (Authority), /content-gap and /audit-fixes ->
// arion_seo_site_audit, /next-steps -> arion_seo_overview. A read below the
// key's rung answers { locked: true, needs } for the page's own card. Nothing
// here buys from the data feed; the timers do that (routes/internal/seoGridTick.js,
// seoMentionsTick.js) inside the caps.

import { Router } from 'express';
import sql from 'mssql';
import { getServicesPool } from '../../db/servicesPool.js';
import { readSiteGrid } from '../../lib/seoGrid/read.js';
import { readSiteMentions, draftAsk, setMentionStatus } from '../../lib/seoMentions/read.js';
import { readContentGap, runContentGap, setGapStatus } from '../../lib/seoExtras/contentGap.js';
import { readNextSteps } from '../../lib/seoExtras/nextSteps.js';
import { readSearchLeads } from '../../lib/seoExtras/searchLeads.js';
import { readOldPages } from '../../lib/seoExtras/oldPages.js';
import { previewFix, applyFix, undoFix, listFixes, listFindings } from '../../lib/seoExtras/auditFix.js';
import { shapeCrawlIssues } from '../../lib/seoExtras/bingCrawlIssues.js';
import { getCrawlIssues } from '../../lib/bingWebmaster.js';
import { SEO_ADDON_TIERS } from '../../middleware/requireSeoAddon.js';

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad = (res, status, code, message, extra = {}) => res.status(status).json({ error: { code, message, status, ...extra } });

async function defaultLoadSite(pool, tenantId, siteId) {
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .query('/* seoExtras:site */ SELECT TOP 1 * FROM arion.site WHERE tenant_id = @tenantId AND site_id = @siteId');
  return r.recordset?.[0] || null;
}

const byLabel = (req) => String(req.platformUser?.displayName || req.platformUser?.email || 'Someone on the team').slice(0, 200);
const userIdOf = (req) => (GUID_RE.test(String(req.platformUser?.userId || '')) ? req.platformUser.userId : null);

/** The extras that need a rung, for the reads outside /seo (Search Performance). */
export function rungAtLeast(site, rung) {
  const have = SEO_ADDON_TIERS.indexOf(String(site?.seo_addon_tier || '').trim().toLowerCase());
  return have >= 0 && have >= SEO_ADDON_TIERS.indexOf(rung);
}

export function createSeoExtrasRouter({ getPool = getServicesPool, loadSite = defaultLoadSite, deps = {} } = {}) {
  const router = Router();

  /** The site for this request, or the answer already sent. */
  async function siteFor(req, res) {
    const tenantId = req.tenant?.tenantId;
    const siteId = String(req.query.siteId || req.body?.siteId || '');
    if (!tenantId) { bad(res, 403, 'no_business', 'Choose a business first, then try again.'); return null; }
    if (!siteId) { bad(res, 400, 'MISSING_PARAM', 'siteId required'); return null; }
    if (!GUID_RE.test(siteId)) { bad(res, 400, 'BAD_PARAM', 'siteId is not a site id'); return null; }
    const pool = await getPool();
    const site = await loadSite(pool, tenantId, siteId);
    if (!site) { bad(res, 404, 'NOT_FOUND', 'Site not found'); return null; }
    return { pool, site };
  }

  /** A read below the page's rung: the page's own "needs" card. */
  const locked = (req) => (req.seoFeature && req.seoFeature.met === false ? { locked: true, needs: req.seoFeature.needs } : null);

  const handle = (name, fn) => async (req, res) => {
    try {
      const got = await siteFor(req, res);
      if (!got) return;
      await fn(req, res, got);
    } catch (err) {
      console.error(`[arion/${name}]`, err);
      bad(res, 500, `${name.replace(/\W+/g, '_')}_failed`, "We couldn't load this just now. Please try again in a minute.");
    }
  };

  router.get('/seo/next-steps', handle('seo/next-steps', async (req, res, { pool, site }) => {
    const words = String(req.query.words || '1') !== '0';
    res.json(await readNextSteps(pool, { site, userId: userIdOf(req), words, deps: deps.nextSteps || {} }));
  }));

  router.get('/seo/grid', handle('seo/grid', async (req, res, { pool, site }) => {
    const lock = locked(req);
    if (lock) return res.json(lock);
    const keywordId = /^\d+$/.test(String(req.query.keywordId || '')) ? Number(req.query.keywordId) : null;
    res.json(await readSiteGrid(pool, { site, keywordId }));
  }));

  router.get('/seo/mentions', handle('seo/mentions', async (req, res, { pool, site }) => {
    const lock = locked(req);
    if (lock) return res.json(lock);
    res.json(await readSiteMentions(pool, { site }));
  }));

  router.post('/seo/mentions/:id/ask', handle('seo/mentions/ask', async (req, res, { pool, site }) => {
    if (!/^\d+$/.test(req.params.id)) return bad(res, 400, 'BAD_PARAM', 'That is not a row on the list.');
    const draft = await draftAsk(pool, { site, mentionId: Number(req.params.id), userId: userIdOf(req), callImpl: deps.callImpl || null });
    if (!draft) return bad(res, 404, 'NOT_FOUND', 'That row is not on the list any more.');
    res.json(draft);
  }));

  router.put('/seo/mentions/:id/status', handle('seo/mentions/status', async (req, res, { pool, site }) => {
    const status = String(req.body?.status || '');
    if (!/^\d+$/.test(req.params.id) || !['open', 'asked', 'fixed', 'dismissed'].includes(status)) return bad(res, 400, 'BAD_PARAM', 'That is not a status a row can have.');
    const ok = await setMentionStatus(pool, { site, mentionId: Number(req.params.id), status, by: byLabel(req) });
    if (!ok) return bad(res, 404, 'NOT_FOUND', 'That row is not on the list any more.');
    res.json({ ok: true });
  }));

  router.get('/seo/content-gap', handle('seo/content-gap', async (req, res, { pool, site }) => {
    const lock = locked(req);
    if (lock) return res.json(lock);
    res.json(await readContentGap(pool, { site }));
  }));

  router.post('/seo/content-gap/check', handle('seo/content-gap/check', async (req, res, { pool, site }) => {
    const r = await runContentGap(pool, { site, startedBy: 'by_hand', deps: deps.contentGap || {} });
    if (!r.ok) return res.status(r.code === 'needs_growth' ? 403 : 409).json({ error: { code: r.code, message: r.message } });
    res.json({ ok: true, message: r.message, gapsFound: r.gaps.length });
  }));

  router.put('/seo/content-gap/:id/status', handle('seo/content-gap/status', async (req, res, { pool, site }) => {
    const status = String(req.body?.status || '');
    if (!/^\d+$/.test(req.params.id) || !['open', 'planned', 'dismissed'].includes(status)) return bad(res, 400, 'BAD_PARAM', 'That is not a status a topic can have.');
    const ok = await setGapStatus(pool, { site, gapId: Number(req.params.id), status, by: byLabel(req) });
    if (!ok) return bad(res, 404, 'NOT_FOUND', 'That topic is not on the list any more.');
    res.json({ ok: true });
  }));

  router.get('/seo/audit-fixes', handle('seo/audit-fixes', async (req, res, { pool, site }) => {
    res.json({ ...(await listFindings(pool, { site })), fixes: await listFixes(pool, { site }) });
  }));

  router.post('/seo/audit-fixes/preview', handle('seo/audit-fixes/preview', async (req, res, { pool, site }) => {
    const { issueKey, url } = req.body || {};
    if (!issueKey || !url) return bad(res, 400, 'MISSING_PARAM', 'issueKey and url are required');
    res.json(await previewFix(pool, { site, issueKey: String(issueKey), url: String(url), userId: userIdOf(req), deps: deps.auditFix || {} }));
  }));

  router.post('/seo/audit-fixes/apply', handle('seo/audit-fixes/apply', async (req, res, { pool, site }) => {
    const { issueKey, url, field, value } = req.body || {};
    if (!issueKey || !url || !field) return bad(res, 400, 'MISSING_PARAM', 'issueKey, url and field are required');
    const r = await applyFix(pool, { site, issueKey: String(issueKey), url: String(url), field: String(field), value: String(value ?? ''), by: byLabel(req), userId: userIdOf(req), deps: deps.auditFix || {} });
    if (!r.ok) return res.status(r.code === 'not_valid' || r.code === 'not_fixable' ? 422 : 409).json({ error: { code: r.code, message: r.message }, fixId: r.fixId || null });
    res.json(r);
  }));

  router.post('/seo/audit-fixes/:id/undo', handle('seo/audit-fixes/undo', async (req, res, { pool, site }) => {
    if (!/^\d+$/.test(req.params.id)) return bad(res, 400, 'BAD_PARAM', 'That is not a change made here.');
    const r = await undoFix(pool, { site, fixId: Number(req.params.id), by: byLabel(req), deps: deps.auditFix || {} });
    if (!r.ok) return res.status(r.code === 'not_found' ? 404 : 409).json({ error: { code: r.code, message: r.message } });
    res.json(r);
  }));

  // ---- Search Performance (outside /seo: the page is not an add-on page) --
  router.get('/search/leads', handle('search/leads', async (req, res, { pool, site }) => {
    if (!rungAtLeast(site, 'essentials')) return res.json({ locked: true, needs: 'the ARION SEO add-on (Essentials)' });
    res.json(await readSearchLeads(pool, { site, days: Number(req.query.days) || 30 }));
  }));

  router.get('/search/old-pages', handle('search/old-pages', async (req, res, { pool, site }) => {
    if (!rungAtLeast(site, 'essentials')) return res.json({ locked: true, needs: 'the ARION SEO add-on (Essentials)' });
    res.json(await readOldPages(pool, { site, ...(deps.checkTarget ? { checkTarget: deps.checkTarget } : {}) }));
  }));

  router.get('/search/bing/crawl-issues', handle('search/bing/crawl-issues', async (req, res, { site }) => {
    const key = site.bing_api_key || process.env.BING_WMT_API_KEY || null;
    if (!site.bing_connected || !key) return res.json({ connected: false, issues: [] });
    const raw = await (deps.getCrawlIssues || getCrawlIssues)(key, site.bing_site_url || `https://${site.domain}`);
    if (!raw) return res.json({ connected: true, error: 'Bing did not answer just now. Try again later.', issues: [] });
    res.json({ connected: true, issues: shapeCrawlIssues(raw) });
  }));

  return router;
}

export default createSeoExtrasRouter;
