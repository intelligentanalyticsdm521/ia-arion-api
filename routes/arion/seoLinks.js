// routes/arion/seoLinks.js - our link checks for one site (scope sections 3
// and 5.6):
//
//   GET /seo/competitors/links?siteId=   every website the site's link checks
//                                        read (its own and its competitors'):
//                                        linking websites, links, new and lost
//                                        since the last check, our link
//                                        strength, the next check day, and the
//                                        published formula (labelled ours)
//
// Mounted in routes/arion.js after router.use('/seo', requireSeoAddon()), so
// the path keeps the catalog key arion_seo_competitors (SEO_ROUTE_FEATURES
// /competitors). It reads only; nothing here buys or writes.

import { Router } from 'express';
import sql from 'mssql';
import { getServicesPool } from '../../db/servicesPool.js';
import { readSiteLinks } from '../../lib/seoLinks/read.js';

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad = (res, status, code, message) => res.status(status).json({ error: { code, message, status } });

async function defaultLoadSite(pool, tenantId, siteId) {
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .query('SELECT site_id, tenant_id, domain, seo_addon_tier FROM arion.site WHERE tenant_id = @tenantId AND site_id = @siteId');
  return r.recordset?.[0] || null;
}

export function createSeoLinksRouter({ getPool = getServicesPool, loadSite = defaultLoadSite, read = readSiteLinks } = {}) {
  const router = Router();
  router.get('/seo/competitors/links', async (req, res) => {
    const tenantId = req.tenant?.tenantId;
    const siteId = String(req.query.siteId || '');
    if (!tenantId) return bad(res, 403, 'no_business', 'Choose a business first, then try again.');
    if (!siteId) return bad(res, 400, 'MISSING_PARAM', 'siteId required');
    if (!GUID_RE.test(siteId)) return bad(res, 400, 'BAD_PARAM', 'siteId is not a site id');
    try {
      const pool = await getPool();
      const site = await loadSite(pool, tenantId, siteId);
      if (!site) return bad(res, 404, 'NOT_FOUND', 'Site not found');
      return res.json(await read(pool, { site }));
    } catch (err) {
      console.error('[arion/seo/competitors/links]', err);
      return bad(res, 500, 'links_read_failed', "We couldn't load the link checks. Please try again in a minute.");
    }
  });
  return router;
}

export default createSeoLinksRouter;
