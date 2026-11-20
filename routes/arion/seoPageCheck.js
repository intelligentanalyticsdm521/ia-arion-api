// routes/arion/seoPageCheck.js
//
// GET /arion/seo/keywords/page-check?siteId=&url=&keyword=
//
// The on-page checker: one page of the site against one keyword (scope
// SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md section 3). The work is in
// lib/seoPageCheck.js; this file is the door.
//
// GATE. Mounted in routes/arion.js under /seo, behind requireSeoAddon(), so the
// site must have the SEO add-on (arion.site.seo_addon_tier) and the path
// /keywords/page-check names the catalog key arion_seo_keywords
// (middleware/requireSeoAddon.js SEO_ROUTE_FEATURES). A GET is a read: no SE
// Ranking call, no data bill. The route also names the key itself
// (FEATURE_KEY) and refuses to run when the gate in front of it did not set
// req.seoFeature to that key, so mounting it anywhere else fails closed.
//
// The page must be on the site's own web address: the checker never reads or
// speed-tests another site's page.

import { Router } from 'express';
import sql from 'mssql';
import { buildPageCheck, normalizeKeyword, normalizeTargetUrl, KEYWORD_MIN, KEYWORD_MAX } from '../../lib/seoPageCheck.js';

export const FEATURE_KEY = 'arion_seo_keywords';
const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const err = (res, status, code, message) => res.status(status).json({ error: { code, message, status } });

/** Real dependencies, loaded on first use so tests that inject their own never import the network clients. */
async function defaultDeps() {
  const [{ getServicesPool }, { plugin }, { runPageSpeedTest }, { siteSearchToken }, { getAccessToken }, { resolveGscProperty }] = await Promise.all([
    import('../../db/servicesPool.js'),
    import('../../lib/pluginClient.js'),
    import('../../lib/pagespeed.js'),
    import('../../lib/gbpTokenAtRest.js'),
    import('../../lib/googleBusiness.js'),
    import('../../lib/googleServices.js'),
  ]);
  const query = async (text, params = {}) => {
    const pool = await getServicesPool();
    const r = pool.request();
    for (const [k, v] of Object.entries(params)) {
      if (k === 'tenantId' || k === 'siteId') r.input(k, sql.UniqueIdentifier, v);
      else if (k === 'runId') r.input(k, sql.BigInt, v);
      else r.input(k, sql.NVarChar(1000), v);
    }
    const out = await r.query(text);
    return out.recordset || [];
  };
  return {
    query,
    loadSite: async (tenantId, siteId) => (await query('SELECT TOP 1 * FROM arion.site WHERE tenant_id = @tenantId AND site_id = @siteId', { tenantId, siteId }))[0] || null,
    plugin,
    runPageSpeedTest,
    openToken: siteSearchToken,
    getAccessToken,
    resolveProperty: resolveGscProperty,
    // The business's clock for the crawl's day (D-DATE-UTC-ARION-PAGE-CHECK).
    timeZoneOf: async (tenantId) => (await import('../../lib/businessTimeZone.js')).businessTimeZone(await getServicesPool(), tenantId),
  };
}

/**
 * @param {object} [injected] test seam: { loadSite, query, plugin, runPageSpeedTest, openToken, getAccessToken, resolveProperty, fetch, now }
 */
export function createSeoPageCheckRouter(injected = null) {
  const router = Router();
  let depsPromise = injected ? Promise.resolve(injected) : null;
  const deps = () => (depsPromise ||= defaultDeps());

  router.get('/', async (req, res) => {
    const tenantId = req.tenant?.tenantId;
    const { siteId, url: rawUrl, keyword: rawKeyword } = req.query || {};
    if (!siteId || !GUID_RE.test(String(siteId))) return err(res, 400, 'MISSING_PARAM', 'siteId required');
    // Fail closed: only behind the SEO gate, and only for this key. The gate
    // lets a request through without its answer only when it could not read
    // the site's add-on; that is said as it is, never run on a guess.
    if (!req.seoFeature) {
      return res.status(503).json({ error: 'plan_not_confirmed', feature: FEATURE_KEY, message: 'The SEO add-on could not be confirmed for this site just now. Try again in a minute.' });
    }
    if (req.seoFeature.key !== FEATURE_KEY || req.seoFeature.met === false) {
      const needs = req.seoFeature.needs || 'the ARION SEO add-on';
      return res.status(403).json({ error: 'feature_not_in_plan', feature: FEATURE_KEY, needs, message: `Not in your plan. This needs ${needs}.` });
    }
    const keyword = normalizeKeyword(rawKeyword);
    if (!keyword) return err(res, 400, 'MISSING_PARAM', `Type a keyword of ${KEYWORD_MIN} to ${KEYWORD_MAX} characters.`);

    try {
      const d = await deps();
      const site = await d.loadSite(tenantId, String(siteId));
      if (!site) return err(res, 404, 'NOT_FOUND', 'Site not found');
      const target = normalizeTargetUrl(site, rawUrl);
      if (!target.ok) return err(res, target.code === 'NO_DOMAIN' ? 409 : 400, target.code, target.message);
      const timeZone = d.timeZoneOf ? await d.timeZoneOf(tenantId).catch(() => null) : null;
      const report = await buildPageCheck({ site, tenantId, siteId: String(siteId), url: target.url, keyword }, { ...d, timeZone });
      return res.json({ data: report });
    } catch (e) {
      console.error('[arion/seo/keywords/page-check]', e);
      return err(res, 500, 'INTERNAL_ERROR', 'The page check could not be put together just now. Try again.');
    }
  });

  return router;
}

export default createSeoPageCheckRouter();
