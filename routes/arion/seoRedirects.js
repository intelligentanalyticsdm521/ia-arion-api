// routes/arion/seoRedirects.js — ARION SEO > Redirects (SCOPE_ARION_REDESIGN step 5,
// piece 6, in place of Rank Math's redirects and 404 monitor; lib/siteRedirects/store.js,
// migration 095). Mounted at /arion/sites/:siteId/seo-redirects.
//
//   GET    /                     the redirects and the addresses people could not find
//   POST   /                     { from, to, code }           a new redirect
//   PUT    /:redirectId          { from, to, code }           change it
//   DELETE /:redirectId
//   DELETE /not-found?path=      stop showing one address people could not find
//
// Gated on arion_seo_redirects (middleware/arionRouteFeatures.js). A read-only
// member looks; changing needs any other role. A change reaches the website at
// the next publish.

import { Router } from 'express';
import * as R from '../../lib/siteRedirects/store.js';

export const redirectDeps = {
  getPool: async () => (await import('../../db/servicesPool.js')).getServicesPool(),
  loadSite: async (pool, tenantId, siteId) => (await import('../../lib/hosting/store.js')).loadSite(pool, tenantId, siteId),
  store: R,
};

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const err = (res, status, code, message) => res.status(status).json({ error: { code, message, status } });
const who = (req) => req.user?.email || req.user?.preferred_username || req.user?.name || req.user?.oid || null;
function answer(res, e, where) {
  if (e && e.status && e.status < 500) return err(res, e.status, e.code || 'BAD_REQUEST', e.message);
  console.error(`[arion/seo-redirects ${where}]`, e);
  return err(res, 500, 'INTERNAL_ERROR', 'Something went wrong. Try again in a moment.');
}

const router = Router({ mergeParams: true });

router.use((req, res, next) => {
  const write = !['GET', 'HEAD', 'OPTIONS'].includes(String(req.method || 'GET').toUpperCase());
  if (write && !req.isFounderActingOnClient && req.tenantRole === 'read_only') {
    return err(res, 403, 'READ_ONLY', 'You can look at redirects but not change them. Ask an admin on your team.');
  }
  return next();
});

router.use(async (req, res, next) => {
  if (!GUID.test(String(req.params.siteId || ''))) return err(res, 400, 'BAD_SITE', 'siteId must be a GUID');
  try {
    const pool = await redirectDeps.getPool();
    const site = await redirectDeps.loadSite(pool, req.tenant.tenantId, req.params.siteId);
    if (!site) return err(res, 404, 'NOT_FOUND', 'Site not found');
    req.redirectCtx = { pool, site };
    return next();
  } catch (e) { return answer(res, e, 'site'); }
});

router.get('/', async (req, res) => {
  const { pool, site } = req.redirectCtx;
  try {
    const [redirects, notFound] = await Promise.all([redirectDeps.store.list(pool, site.site_id), redirectDeps.store.listNotFound(pool, site.site_id)]);
    res.json({ data: { redirects, notFound } });
  } catch (e) { answer(res, e, 'GET'); }
});

router.post('/', async (req, res) => {
  const { pool, site } = req.redirectCtx;
  try {
    const r = R.checkInput(req.body || {});
    const id = await redirectDeps.store.create(pool, site.site_id, r, { by: who(req), source: req.body?.fromNotFound ? '404' : 'manual' });
    res.status(201).json({ data: { redirectId: id, ...r } });
  } catch (e) { answer(res, e, 'POST'); }
});

router.delete('/not-found', async (req, res) => {
  const { pool, site } = req.redirectCtx;
  const path = String(req.query.path || '');
  if (!path.startsWith('/')) return err(res, 400, 'BAD_PATH', 'path starts with /');
  try { res.json({ data: { cleared: await redirectDeps.store.clearNotFound(pool, site.site_id, path) } }); } catch (e) { answer(res, e, 'DELETE not-found'); }
});

router.put('/:redirectId', async (req, res) => {
  if (!GUID.test(String(req.params.redirectId))) return err(res, 400, 'BAD_ID', 'redirectId must be a GUID');
  const { pool, site } = req.redirectCtx;
  try {
    const r = R.checkInput(req.body || {});
    const ok = await redirectDeps.store.update(pool, site.site_id, req.params.redirectId, r);
    return ok ? res.json({ data: { redirectId: req.params.redirectId, ...r } }) : err(res, 404, 'NOT_FOUND', 'Redirect not found');
  } catch (e) { return answer(res, e, 'PUT'); }
});

router.delete('/:redirectId', async (req, res) => {
  if (!GUID.test(String(req.params.redirectId))) return err(res, 400, 'BAD_ID', 'redirectId must be a GUID');
  const { pool, site } = req.redirectCtx;
  try {
    const ok = await redirectDeps.store.remove(pool, site.site_id, req.params.redirectId);
    return ok ? res.json({ data: { redirectId: req.params.redirectId, deleted: true } }) : err(res, 404, 'NOT_FOUND', 'Redirect not found');
  } catch (e) { return answer(res, e, 'DELETE'); }
});

export default router;
