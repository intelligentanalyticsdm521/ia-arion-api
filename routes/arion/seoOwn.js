// routes/arion/seoOwn.js — SEO pages that read OUR data, not SE Ranking's
// (scope SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md, Phase 1 free sources).
//
// Mounted in routes/arion.js AFTER router.use('/seo', requireSeoAddon()), so
// every path here passes the SEO add-on gate first and names its catalog key
// through middleware/requireSeoAddon.js SEO_ROUTE_FEATURES:
//   GET /seo/opportunities  arion_seo_opportunities  Search Console positions
//   GET /seo/audit/plugin   arion_seo_site_audit     the website plugin's link and image checks
//
// buildSeoOwnRouter(deps) takes its database pool, site lookup and plugin
// client as arguments so test/seo-own-routes.test.mjs runs the real routes over
// HTTP with a fake pool and a fake plugin; the default export uses the real ones.
import { Router } from 'express';
import sql from 'mssql';
import { getServicesPool } from '../../db/servicesPool.js';
import { pluginGet as realPluginGet } from '../../lib/pluginClient.js';
import { readSearchConsoleOpportunities } from '../../lib/seoOwn/opportunities.js';
import { readPluginAudit } from '../../lib/seoOwn/pluginAudit.js';

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const OPPORTUNITY_WINDOWS = Object.freeze([28, 90, 480]);

const bad = (res, status, code, message) => res.status(status).json({ error: { code, message, status } });

async function defaultLoadSite(pool, tenantId, siteId) {
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .query('SELECT * FROM arion.site WHERE tenant_id = @tenantId AND site_id = @siteId');
  return r.recordset?.[0] || null;
}

export function buildSeoOwnRouter({ getPool = getServicesPool, loadSite = defaultLoadSite, pluginGet = realPluginGet } = {}) {
  const router = Router();

  // GET /seo/opportunities?siteId=&days=28|90|480
  router.get('/seo/opportunities', async (req, res) => {
    const tenantId = req.tenant?.tenantId;
    const siteId = req.query.siteId;
    if (!siteId) return bad(res, 400, 'MISSING_PARAM', 'siteId required');
    if (!GUID_RE.test(String(siteId))) return bad(res, 400, 'VALIDATION_ERROR', 'siteId must be a GUID');
    const asked = parseInt(req.query.days, 10);
    const days = OPPORTUNITY_WINDOWS.includes(asked) ? asked : OPPORTUNITY_WINDOWS[0];
    try {
      const pool = await getPool();
      const out = await readSearchConsoleOpportunities(pool, { tenantId, siteId: String(siteId), days });
      if (out.status === 'not_found') return bad(res, 404, 'NOT_FOUND', 'Site not found');
      return res.json(out);
    } catch (err) {
      console.error('[arion/seo/opportunities]', err);
      return bad(res, 500, 'INTERNAL_ERROR', err.message);
    }
  });

  // GET /seo/audit/plugin?siteId=
  router.get('/seo/audit/plugin', async (req, res) => {
    const tenantId = req.tenant?.tenantId;
    const siteId = req.query.siteId;
    if (!siteId) return bad(res, 400, 'MISSING_PARAM', 'siteId required');
    if (!GUID_RE.test(String(siteId))) return bad(res, 400, 'VALIDATION_ERROR', 'siteId must be a GUID');
    try {
      const pool = await getPool();
      const site = await loadSite(pool, tenantId, String(siteId));
      if (!site) return bad(res, 404, 'NOT_FOUND', 'Site not found');
      const out = await readPluginAudit(site, { pluginGet });
      return res.json({ ...out, checkedAt: new Date().toISOString() });
    } catch (err) {
      console.error('[arion/seo/audit/plugin]', err);
      return bad(res, 500, 'INTERNAL_ERROR', err.message);
    }
  });

  return router;
}

export default buildSeoOwnRouter();
