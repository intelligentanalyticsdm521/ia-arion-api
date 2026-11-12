// routes/arion/siteDesign.js — a website's design on the platform, per
// environment, and staging on our own data (SCOPE_ARION_REDESIGN step 5, piece 3).
//
//   GET  /arion/sites/:siteId/design?env=production|staging   the design and when it changed
//   PUT  /arion/sites/:siteId/design?env=                      { design, kind?: autosave|save, baseHash? }
//                                                              (the Design Builder's site; it autosaves here,
//                                                              2 Nov 2026). baseHash makes it conditional:
//                                                              409 DESIGN_CHANGED with the current row when the
//                                                              account's copy is not the one the builder had.
//   GET  /arion/sites/:siteId/design/versions?env=             the kept saves, newest first (no JSON)
//   GET  /arion/sites/:siteId/design/versions/:versionId?env=  one kept save, with its design
//   POST /arion/sites/:siteId/design/versions/:versionId/restore?env=   make it the design again
//   POST /arion/sites/:siteId/design/versions?env=             { design } keep a copy as a version only
//                                                              (a browser copy the owner chose not to use)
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
import { isFreeSite } from '../../lib/freeSites/policy.js';
import { designHasRawHtml, designPageCount, FREE_PAGE_LIMIT_DEFAULT } from '../../lib/freeSites/gates.js';
import { planStagingHost, setUpStagingHost, stagingHostView, StagingSetupError, STEP_LABELS, WORDPRESS_NOTE } from '../../lib/sitePublish/stagingHost.js';

export const designDeps = {
  getPool: async () => (await import('../../db/servicesPool.js')).getServicesPool(),
  loadSite: async (pool, tenantId, siteId) => (await import('../../lib/hosting/store.js')).loadSite(pool, tenantId, siteId),
  store: D,
  featureDecision,
  // Staging's own address and host for a static website (lib/sitePublish/stagingHost.js, 12 Nov 2026).
  stagingHost: { plan: (pool, site) => planStagingHost(pool, site), setUp: (pool, site, plan) => setUpStagingHost(pool, site, plan), view: (pool, site) => stagingHostView(pool, site) },
};

const err = (res, status, code, message) => res.status(status).json({ error: { code, message, status } });
// Who saved it. Production's sign-in check (middleware/requireAuth.js) puts the signed-in person's claims on
// req.auth; req.user is only set by dev sign-in. Reading only req.user left every Website Studio save, staging
// copy and push on production with no name (found 6 Nov 2026: the games business's staging copy had none).
export const who = (req) => req.auth?.email || req.auth?.preferred_username
  || (Array.isArray(req.auth?.emails) ? req.auth.emails[0] : null)
  || req.user?.email || req.user?.preferred_username || req.user?.name || req.auth?.oid || req.user?.oid || null;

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

/** The status plus staging's address (Website > Staging shows it with Preview and Copy link). */
async function statusWithHost(pool, site) {
  const [s, host] = await Promise.all([status(pool, site), designDeps.stagingHost.view(pool, site)]);
  return { ...s, host };
}

function sendStagingError(res, e, steps) {
  return res.status(e.status || 409).json({ error: { code: e.code, message: e.message, status: e.status || 409, steps, made: e.made || [] } });
}

const router = Router({ mergeParams: true });
router.use(requireArionTenantAdmin);

/** How many pages a design's text holds, or null when it cannot be read. PURE. */
export function pageCountOf(text) {
  try { const d = typeof text === 'string' ? JSON.parse(text) : text; return Array.isArray(d?.pages) ? d.pages.length : null; } catch { return null; }
}

/** The words for a design past the plan's pages (no em dashes). */
export const PAGE_LIMIT_WORDS = (limit) => `Your Free plan includes up to ${limit} pages. Move up to ARION Standard for unlimited pages.`;

/**
 * ARION Free: up to 5 pages (SCOPE_ARION_CATALOG_2026-11-10 amendment; catalog row arion_pages_limit,
 * Free 5, Standard and up no limit). A save that ADDS pages past the plan's number is refused; a
 * save that keeps or lowers the count always goes through, so a site that already has more pages
 * (made before the plan said so) is never stuck. An answer we could not get never refuses.
 * Returns true when it answered.
 */
async function refusePagesOverLimit(req, res, { pool, site, env, text }) {
  const pages = pageCountOf(text);
  if (pages === null) return false;
  const d = await designDeps.featureDecision(req.tenant.tenantId, 'arion_pages_limit', 'write');
  const limit = d && d.entry ? d.entry.limit : null;
  if (!Number.isInteger(limit) || pages <= limit) return false;
  const before = await designDeps.store.getDesign(pool, site.site_id, env);
  const had = before ? pageCountOf(before.design_json) : 0;
  if (had !== null && pages <= had) return false;
  logDecision(d, req.tenant.tenantId, 'site design (pages)');
  res.status(403).json({ error: { code: 'PAGE_LIMIT_REACHED', status: 403, message: PAGE_LIMIT_WORDS(limit), details: { pages, limit } } });
  return true;
}

/**
 * ARION Free (lib/freeSites): a free website's design has no Raw HTML block,
 * and no more pages than the plan has, decided from the site itself (a free
 * website is a fact on its row, so this never waits on the plan answer). A save
 * that keeps or lowers the page count still goes through. Returns true when it answered.
 */
export const FREE_RAW_HTML_WORDS = 'Raw HTML blocks are not on the Free plan. Remove the block, or upgrade to use your own code.';
async function refuseFreeDesign(res, { pool, site, env, text }) {
  if (!isFreeSite(site)) return false;
  let design = null;
  try { design = JSON.parse(text); } catch { design = null; }
  if (design && designHasRawHtml(design)) {
    res.status(403).json({ error: { code: 'FREE_PLAN_LIMIT', status: 403, message: FREE_RAW_HTML_WORDS } });
    return true;
  }
  const pages = designPageCount(design);
  if (pages !== null && pages > FREE_PAGE_LIMIT_DEFAULT) {
    const before = await designDeps.store.getDesign(pool, site.site_id, env);
    const had = before ? designPageCount(before.design_json) : 0;
    if (had === null || pages > had) {
      res.status(403).json({ error: { code: 'PAGE_LIMIT_REACHED', status: 403, message: PAGE_LIMIT_WORDS(FREE_PAGE_LIMIT_DEFAULT), details: { pages, limit: FREE_PAGE_LIMIT_DEFAULT } } });
      return true;
    }
  }
  return false;
}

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
  const kind = req.body?.kind || 'save';
  if (!D.PUT_KINDS.includes(kind)) return err(res, 400, 'BAD_KIND', 'autosave or save');
  // Present (even null) = conditional; absent = save whatever is there.
  const hasBase = !!req.body && Object.prototype.hasOwnProperty.call(req.body, 'baseHash');
  const baseHash = hasBase ? (req.body.baseHash == null ? null : String(req.body.baseHash).toLowerCase()) : undefined;
  if (hasBase && baseHash !== null && !/^[0-9a-f]{64}$/.test(baseHash)) return err(res, 400, 'BAD_BASE', 'baseHash is a sha256, or null for a site with no design yet');
  let text;
  try { text = D.checkDesign(req.body?.design); } catch (e) { return err(res, 400, e.code || 'BAD_DESIGN', e.message); }
  try {
    if (await refuseStaging(req, res, env)) return;
    const c = await ctx(req, res);
    if (!c) return;
    if (env === 'staging' && !c.site.staging_created_at) return err(res, 409, 'NO_STAGING', 'This website has no staging yet. Create it first.');
    if (await refusePagesOverLimit(req, res, { pool: c.pool, site: c.site, env, text })) return;
    if (await refuseFreeDesign(res, { pool: c.pool, site: c.site, env, text })) return;
    const row = await designDeps.store.putDesign(c.pool, { siteId: c.site.site_id, env, text, by: who(req), kind, baseHash });
    if (row && row.conflict) {
      return res.status(409).json({
        error: {
          code: 'DESIGN_CHANGED', status: 409,
          message: row.current
            ? 'Your website on the account changed after this copy was opened (another tab, another person, or Staging).'
            : 'The website on the account has no design any more.',
        },
        data: view(row.current),
      });
    }
    res.json({ data: view(row) });
  } catch (e) { console.error('[arion/design PUT]', e); err(res, 500, 'INTERNAL_ERROR', e.message); }
});

function versionView(v) {
  return { id: String(v.version_id), kind: v.kind, savedAt: v.saved_at, savedBy: v.saved_by || null, hash: v.content_hash, pages: v.page_count ?? null, bytes: v.bytes ?? null };
}

/** The env of a versions call, its plan check and its site; null when it answered. */
async function versionsCtx(req, res) {
  const env = req.query.env || 'production';
  if (!D.ENVS.includes(env)) { err(res, 400, 'BAD_ENV', 'production or staging'); return null; }
  if (await refuseStaging(req, res, env)) return null;
  const c = await ctx(req, res);
  if (!c) return null;
  return { ...c, env };
}

const versionIdOf = (req) => (/^\d{1,18}$/.test(String(req.params.versionId || '')) ? String(req.params.versionId) : null);

router.get('/design/versions', async (req, res) => {
  try {
    const c = await versionsCtx(req, res);
    if (!c) return;
    const [rows, current] = await Promise.all([
      designDeps.store.listVersions(c.pool, c.site.site_id, c.env),
      designDeps.store.getDesign(c.pool, c.site.site_id, c.env),
    ]);
    res.json({ data: { versions: rows.map(versionView), currentHash: current?.content_hash || null, keep: D.KEEP_VERSIONS } });
  } catch (e) { console.error('[arion/design/versions GET]', e); err(res, 500, 'INTERNAL_ERROR', e.message); }
});

router.get('/design/versions/:versionId', async (req, res) => {
  const id = versionIdOf(req);
  if (!id) return err(res, 404, 'NOT_FOUND', 'That version is not kept.');
  try {
    const c = await versionsCtx(req, res);
    if (!c) return;
    const v = await designDeps.store.getVersion(c.pool, c.site.site_id, c.env, id);
    if (!v) return err(res, 404, 'NOT_FOUND', 'That version is not kept.');
    res.json({ data: { ...versionView(v), design: parse(v.design_json) } });
  } catch (e) { console.error('[arion/design/version GET]', e); err(res, 500, 'INTERNAL_ERROR', e.message); }
});

router.post('/design/versions/:versionId/restore', async (req, res) => {
  const id = versionIdOf(req);
  if (!id) return err(res, 404, 'NOT_FOUND', 'That version is not kept.');
  try {
    const c = await versionsCtx(req, res);
    if (!c) return;
    if (c.env === 'staging' && !c.site.staging_created_at) return err(res, 409, 'NO_STAGING', 'This website has no staging yet. Create it first.');
    const v = await designDeps.store.getVersion(c.pool, c.site.site_id, c.env, id);
    if (!v) return err(res, 404, 'NOT_FOUND', 'That version is not kept.');
    // The design it replaces is already a kept version (every save keeps one), so a restore can itself be undone.
    const row = await designDeps.store.putDesign(c.pool, { siteId: c.site.site_id, env: c.env, text: v.design_json, by: who(req), kind: 'restore' });
    res.json({ data: view(row) });
  } catch (e) { console.error('[arion/design/version restore]', e); err(res, 500, 'INTERNAL_ERROR', e.message); }
});

router.post('/design/versions', async (req, res) => {
  let text;
  try { text = D.checkDesign(req.body?.design); } catch (e) { return err(res, 400, e.code || 'BAD_DESIGN', e.message); }
  try {
    const c = await versionsCtx(req, res);
    if (!c) return;
    if (c.env === 'staging' && !c.site.staging_created_at) return err(res, 409, 'NO_STAGING', 'This website has no staging yet. Create it first.');
    const kept = await designDeps.store.keepVersion(c.pool, { siteId: c.site.site_id, env: c.env, text, by: who(req), kind: 'browser' });
    res.status(201).json({ data: { id: kept?.versionId != null ? String(kept.versionId) : null } });
  } catch (e) { console.error('[arion/design/versions POST]', e); err(res, 500, 'INTERNAL_ERROR', e.message); }
});

router.get('/staging', async (req, res) => {
  try {
    const c = await ctx(req, res);
    if (!c) return;
    res.json({ data: await statusWithHost(c.pool, c.site) });
  } catch (e) { console.error('[arion/staging GET]', e); err(res, 500, 'INTERNAL_ERROR', e.message); }
});

// Create staging (12 Nov 2026). WordPress: the copy, as before, with the note that IA sets up its address.
// Static: every check first (planStagingHost reads only), then the copy, staging's address on the
// website's Hostinger hosting, its publish target and HTTPS (lib/sitePublish/stagingHost.js); staging
// only counts as made (staging_created_at) once its host is there. Pressed again it carries on: the
// copy is kept, an address or host already made is reused, HTTPS is checked again. The Portal then
// publishes the first staging version.
router.post('/staging/create', async (req, res) => {
  try {
    const c = await ctx(req, res);
    if (!c) return;
    const prod = await designDeps.store.getDesign(c.pool, c.site.site_id, 'production');
    if (!prod) return err(res, 409, 'NO_PRODUCTION_DESIGN', 'Save your website in the Design Builder first; staging starts as a copy of it.');
    let plan;
    try { plan = await designDeps.stagingHost.plan(c.pool, c.site); } catch (e) {
      if (e instanceof StagingSetupError) return sendStagingError(res, e, [{ key: 'copy', label: STEP_LABELS.copy, status: 'not_started', text: '' }]);
      throw e;
    }
    const existing = await designDeps.store.getDesign(c.pool, c.site.site_id, 'staging');
    // A copy left by a create whose host step failed is not staging yet: it is made fresh from production.
    const keep = existing && (plan.kind === 'wordpress' || c.site.staging_created_at);
    if (!keep) await designDeps.store.putDesign(c.pool, { siteId: c.site.site_id, env: 'staging', text: prod.design_json, by: who(req), syncedFrom: prod.updated_at, kind: 'create' });
    const copy = { key: 'copy', label: STEP_LABELS.copy, status: 'done', text: keep ? 'Your staging copy was already made; it is kept as it is.' : 'Your website was copied into staging.' };
    if (plan.kind === 'wordpress') {
      await designDeps.store.markStagingCreated(c.pool, c.site.site_id);
      const site = await designDeps.loadSite(c.pool, req.tenant.tenantId, req.params.siteId);
      return res.json({ data: { ...(await statusWithHost(c.pool, site)), steps: [copy], note: WORDPRESS_NOTE } });
    }
    let out;
    try { out = await designDeps.stagingHost.setUp(c.pool, c.site, plan); } catch (e) {
      if (e instanceof StagingSetupError) {
        console.warn('[arion/staging/create] host not made', c.site.site_id, e.code, e.message);
        return sendStagingError(res, e, [{ ...copy, text: `${copy.text} It becomes your staging once its address is made.` }, ...e.steps]);
      }
      throw e;
    }
    await designDeps.store.markStagingCreated(c.pool, c.site.site_id);
    const site = await designDeps.loadSite(c.pool, req.tenant.tenantId, req.params.siteId);
    const steps = [copy, ...out.steps];
    res.json({ data: { ...(await statusWithHost(c.pool, site)), steps, retry: steps.some((s) => s.status === 'failed'), https: out.https } });
  } catch (e) { console.error('[arion/staging/create]', e); err(res, 500, 'INTERNAL_ERROR', e.message); }
});

router.post('/staging/sync', async (req, res) => {
  try {
    const c = await ctx(req, res);
    if (!c) return;
    if (!c.site.staging_created_at) return err(res, 409, 'NO_STAGING', 'This website has no staging yet. Create it first.');
    const prod = await designDeps.store.getDesign(c.pool, c.site.site_id, 'production');
    if (!prod) return err(res, 409, 'NO_PRODUCTION_DESIGN', 'There is no production design to copy yet.');
    await designDeps.store.putDesign(c.pool, { siteId: c.site.site_id, env: 'staging', text: prod.design_json, by: who(req), syncedFrom: prod.updated_at, kind: 'sync' });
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
    const prod = await designDeps.store.putDesign(c.pool, { siteId: c.site.site_id, env: 'production', text: stg.design_json, by: who(req), kind: 'push' });
    // After a push the two are the same: staging counts as copied from this production.
    await designDeps.store.putDesign(c.pool, { siteId: c.site.site_id, env: 'staging', text: stg.design_json, by: stg.updated_by, syncedFrom: prod.updated_at, kind: 'push' });
    const out = await status(c.pool, c.site);
    res.json({ data: { ...out, design: parse(stg.design_json) } });
  } catch (e) { console.error('[arion/staging/push]', e); err(res, 500, 'INTERNAL_ERROR', e.message); }
});

export default router;
