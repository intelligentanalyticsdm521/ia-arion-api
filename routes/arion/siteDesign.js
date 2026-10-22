// routes/arion/siteDesign.js — a website's design on the platform, per
// environment, and staging on our own data (SCOPE_ARION_REDESIGN step 5, piece 3).
//
//   GET  /arion/sites/:siteId/design?env=production|staging   the design and when it changed
//   PUT  /arion/sites/:siteId/design?env=                      { design } (the Design Builder's site)
//   GET  /arion/sites/:siteId/staging                          exists, both dates, out of sync
//   POST /arion/sites/:siteId/staging/create                   copy production -> staging
//   POST /arion/sites/:siteId/staging/sync                     copy production over staging
//   POST /arion/sites/:siteId/staging/push                     copy staging over production
//                                                              (the Portal then publishes production)
//
// /staging paths need the plan that has staging (arion_website_staging, the
// mounted gate in middleware/arionRouteFeatures.js); the staging design is
// gated here. Writes need a business admin.

import { Router } from 'express';
import * as D from '../../lib/siteDesign/store.js';
import { requireArionTenantAdmin } from '../../middleware/requireArionTenantAdmin.js';
import { featureDecision, logDecision, answerRefusal } from '../../middleware/requireFeature.js';

export const designDeps = {
  getPool: async () => (await import('../../db/servicesPool.js')).getServicesPool(),
  loadSite: async (pool, tenantId, siteId) => (await import('../../lib/hosting/store.js')).loadSite(pool, tenantId, siteId),
  store: D,
  featureDecision,
};

const err = (res, status, code, message) => res.status(status).json({ error: { code, message, status } });
const who = (req) => req.user?.email || req.user?.preferred_username || req.user?.name || req.user?.oid || null;

function parse(text) {
  try { return JSON.parse(text); } catch { return null; }
}

function view(row) {
  return row ? { design: parse(row.design_json), updatedAt: row.updated_at, updatedBy: row.updated_by || null, hash: row.content_hash, syncedFromAt: row.synced_from_at || null } : null;
}

async function ctx(req, res) {
  const pool = await designDeps.getPool();
  const site = await designDeps.loadSite(pool, req.tenant.tenantId, req.params.siteId);
  if (!site) { err(res, 404, 'NOT_FOUND', 'Site not found'); return null; }
  return { pool, site };
}

async function status(pool, site) {
  const [production, staging] = await Promise.all([
    designDeps.store.getDesign(pool, site.site_id, 'production'),
    designDeps.store.getDesign(pool, site.site_id, 'staging'),
  ]);
  return designDeps.store.stagingStatus({ site, production, staging });
}

const router = Router({ mergeParams: true });
router.use(requireArionTenantAdmin);

/** The staging design needs the plan that has staging. Returns true when it answered. */
async function refuseStaging(req, res, env) {
  if (env !== 'staging') return false;
  const d = await designDeps.featureDecision(req.tenant.tenantId, 'arion_website_staging', req.method === 'GET' ? 'read' : 'write');
  logDecision(d, req.tenant.tenantId, 'site design (staging)');
  return answerRefusal(res, d);
}

router.get('/design', async (req, res) => {
  const env = req.query.env || 'production';
  if (!D.ENVS.includes(env)) return err(res, 400, 'BAD_ENV', 'production or staging');
  try {
    if (await refuseStaging(req, res, env)) return;
    const c = await ctx(req, res);
    if (!c) return;
    res.json({ data: view(await designDeps.store.getDesign(c.pool, c.site.site_id, env)) });
  } catch (e) { console.error('[arion/design GET]', e); err(res, 500, 'INTERNAL_ERROR', e.message); }
});

router.put('/design', async (req, res) => {
  const env = req.query.env || 'production';
  if (!D.ENVS.includes(env)) return err(res, 400, 'BAD_ENV', 'production or staging');
  let text;
  try { text = D.checkDesign(req.body?.design); } catch (e) { return err(res, 400, e.code || 'BAD_DESIGN', e.message); }
  try {
    if (await refuseStaging(req, res, env)) return;
    const c = await ctx(req, res);
    if (!c) return;
    if (env === 'staging' && !c.site.staging_created_at) return err(res, 409, 'NO_STAGING', 'This website has no staging yet. Create it first.');
    const row = await designDeps.store.putDesign(c.pool, { siteId: c.site.site_id, env, text, by: who(req) });
    res.json({ data: view(row) });
  } catch (e) { console.error('[arion/design PUT]', e); err(res, 500, 'INTERNAL_ERROR', e.message); }
});

router.get('/staging', async (req, res) => {
  try {
    const c = await ctx(req, res);
    if (!c) return;
    res.json({ data: await status(c.pool, c.site) });
  } catch (e) { console.error('[arion/staging GET]', e); err(res, 500, 'INTERNAL_ERROR', e.message); }
});

router.post('/staging/create', async (req, res) => {
  try {
    const c = await ctx(req, res);
    if (!c) return;
    const prod = await designDeps.store.getDesign(c.pool, c.site.site_id, 'production');
    if (!prod) return err(res, 409, 'NO_PRODUCTION_DESIGN', 'Save your website in the Design Builder first; staging starts as a copy of it.');
    const existing = await designDeps.store.getDesign(c.pool, c.site.site_id, 'staging');
    if (!existing) await designDeps.store.putDesign(c.pool, { siteId: c.site.site_id, env: 'staging', text: prod.design_json, by: who(req), syncedFrom: prod.updated_at });
    await designDeps.store.markStagingCreated(c.pool, c.site.site_id);
    const site = await designDeps.loadSite(c.pool, req.tenant.tenantId, req.params.siteId);
    res.json({ data: await status(c.pool, site) });
  } catch (e) { console.error('[arion/staging/create]', e); err(res, 500, 'INTERNAL_ERROR', e.message); }
});

router.post('/staging/sync', async (req, res) => {
  try {
    const c = await ctx(req, res);
    if (!c) return;
    if (!c.site.staging_created_at) return err(res, 409, 'NO_STAGING', 'This website has no staging yet. Create it first.');
    const prod = await designDeps.store.getDesign(c.pool, c.site.site_id, 'production');
    if (!prod) return err(res, 409, 'NO_PRODUCTION_DESIGN', 'There is no production design to copy yet.');
    await designDeps.store.putDesign(c.pool, { siteId: c.site.site_id, env: 'staging', text: prod.design_json, by: who(req), syncedFrom: prod.updated_at });
    const out = await status(c.pool, c.site);
    res.json({ data: { ...out, design: parse(prod.design_json) } });
  } catch (e) { console.error('[arion/staging/sync]', e); err(res, 500, 'INTERNAL_ERROR', e.message); }
});

router.post('/staging/push', async (req, res) => {
  try {
    const c = await ctx(req, res);
    if (!c) return;
    if (!c.site.staging_created_at) return err(res, 409, 'NO_STAGING', 'This website has no staging yet. Create it first.');
    const stg = await designDeps.store.getDesign(c.pool, c.site.site_id, 'staging');
    if (!stg) return err(res, 409, 'NO_STAGING_DESIGN', 'Staging has nothing to push yet.');
    const prod = await designDeps.store.putDesign(c.pool, { siteId: c.site.site_id, env: 'production', text: stg.design_json, by: who(req) });
    // After a push the two are the same: staging counts as copied from this production.
    await designDeps.store.putDesign(c.pool, { siteId: c.site.site_id, env: 'staging', text: stg.design_json, by: stg.updated_by, syncedFrom: prod.updated_at });
    const out = await status(c.pool, c.site);
    res.json({ data: { ...out, design: parse(stg.design_json) } });
  } catch (e) { console.error('[arion/staging/push]', e); err(res, 500, 'INTERNAL_ERROR', e.message); }
});

export default router;
