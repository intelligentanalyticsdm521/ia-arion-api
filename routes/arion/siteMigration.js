// routes/arion/siteMigration.js — Website > Pages > Bring your current site over
// (SCOPE_ARION_REDESIGN_ONE_BUILDER_STATIC_SITES_2026-10-22: "move the existing
// sites, keeping every URL"; Brandon 12 Nov 2026: "Get it built and yes our
// site will be the first to migrate").
//
//   POST /arion/sites/:siteId/migration            { address?, overwrite?: [pageId] }
//        starts an import (202 with the run); 409 while one is running
//   GET  /arion/sites/:siteId/migration            the latest run: progress, then the report
//   GET  /arion/sites/:siteId/migration/:runId     one run
//
// The import reads the website at the site's own address (lib/siteMigration),
// writes its pages into the site's STAGING design, never production, and never
// writes to the old website. It needs the plan that has Staging
// (arion_website_staging) and a business admin. The run goes on in the
// background; the screen asks for it until it is finished.

import { Router } from 'express';
import { requireArionTenantAdmin } from '../../middleware/requireArionTenantAdmin.js';
import { featureDecision, logDecision, answerRefusal } from '../../middleware/requireFeature.js';
import * as D from '../../lib/siteDesign/store.js';
import * as M from '../../lib/siteMigration/store.js';
import { runMigration } from '../../lib/siteMigration/runner.js';
import { checkAddress, getUrl, sameSite } from '../../lib/siteMigration/fetcher.js';
import { fetchPicture, uploadToLibrary } from '../../lib/siteMigration/media.js';
import { pluginGet, resolveSiteHost } from '../../lib/pluginClient.js';
import { hasSiteToken } from '../../lib/siteSecretsAtRest.js';
import { addAuto } from '../../lib/siteRedirects/store.js';
import { who } from './siteDesign.js';
import { bareHost } from '../../lib/siteMigration/fetcher.js';

export const migrationDeps = {
  getPool: async () => (await import('../../db/servicesPool.js')).getServicesPool(),
  loadSite: async (pool, tenantId, siteId) => (await import('../../lib/hosting/store.js')).loadSite(pool, tenantId, siteId),
  featureDecision,
  store: M,
  designStore: D,
  run: runMigration,
  env: process.env,
  now: () => new Date().toISOString(),
  /** Background work: the answer goes back first. */
  later: (fn) => setImmediate(fn),
};

const err = (res, status, code, message) => res.status(status).json({ error: { code, message, status } });
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const router = Router({ mergeParams: true });
router.use(requireArionTenantAdmin);

/** Bringing a site over lands in Staging, so it needs the plan that has Staging. Returns true when it answered. */
async function refusePlan(req, res) {
  const d = await migrationDeps.featureDecision(req.tenant.tenantId, 'arion_website_staging', req.method === 'GET' ? 'read' : 'write');
  logDecision(d, req.tenant.tenantId, 'site migration');
  return answerRefusal(res, d);
}

/** The plugin may be read only when it is this website's and connected. */
export function pluginFor(site, origin) {
  if (!hasSiteToken(site) || (site.plugin_status && site.plugin_status !== 'connected')) return null;
  const host = resolveSiteHost(site);
  try { if (bareHost(new URL(origin).host) !== bareHost(host)) return null; } catch { return null; }
  return (path) => pluginGet(site, path, { timeoutMs: 30_000 });
}

/** Everything one run touches, bound to its site and run. */
export function runDeps({ pool, site, tenantId, migrationId, origin, by }) {
  const env = migrationDeps.env;
  const read = (url, o = {}) => getUrl(url, { allow: (u) => sameSite(u, origin), accept: o.accept || 'text/html', env });
  return {
    read,
    pluginGet: pluginFor(site, origin),
    fetchPicture: (url) => fetchPicture(url, origin, { env }),
    upload: ({ bytes, type, filename }) => uploadToLibrary({ tenantId, bytes, type, filename }, { env }),
    store: {
      setProgress: (p, kind) => M.setProgress(pool, migrationId, p, kind),
      trackedPages: () => M.trackedPages(pool, site.site_id),
      trackPages: (rows) => M.trackPages(pool, site.site_id, migrationId, rows),
      knownMedia: () => M.knownMedia(pool, site.site_id),
      rememberMedia: (url, row) => M.rememberMedia(pool, site.site_id, url, row),
    },
    design: {
      get: (env2) => migrationDeps.designStore.getDesign(pool, site.site_id, env2),
      put: (text, { syncedFrom } = {}) => migrationDeps.designStore.putDesign(pool, { siteId: site.site_id, env: 'staging', text, by, kind: 'import', syncedFrom }),
      markStaging: () => migrationDeps.designStore.markStagingCreated(pool, site.site_id),
      check: (design) => migrationDeps.designStore.checkDesign(design),
    },
    redirect: (from, to) => addAuto(pool, site.site_id, from, to, by),
    now: migrationDeps.now,
    pauseMs: Number(env.SITE_MIGRATION_PAUSE_MS ?? 250),
  };
}

router.post('/migration', async (req, res) => {
  try {
    if (await refusePlan(req, res)) return;
    const pool = await migrationDeps.getPool();
    const site = await migrationDeps.loadSite(pool, req.tenant.tenantId, req.params.siteId);
    if (!site) return err(res, 404, 'NOT_FOUND', 'Site not found');
    let addr;
    try { addr = checkAddress(site, req.body?.address, migrationDeps.env); } catch (e) { return err(res, e.status || 400, e.code || 'BAD_ADDRESS', e.message); }
    const overwrite = (Array.isArray(req.body?.overwrite) ? req.body.overwrite : []).map(String).filter((x) => /^[A-Za-z0-9_-]{1,64}$/.test(x)).slice(0, 500);
    const by = who(req);
    const migrationId = await migrationDeps.store.startRun(pool, { siteId: site.site_id, tenantId: req.tenant.tenantId, address: addr.origin, by });
    if (!migrationId) return err(res, 409, 'ALREADY_RUNNING', 'Your site is already being brought over. Wait for it to finish.');
    migrationDeps.later(async () => {
      try {
        const report = await migrationDeps.run({ site, origin: addr.origin, overwrite, by }, runDeps({ pool, site, tenantId: req.tenant.tenantId, migrationId, origin: addr.origin, by }));
        await migrationDeps.store.finishRun(pool, migrationId, { ok: true, report });
      } catch (e) {
        console.error('[arion/migration run]', e);
        const message = e.code === 'DESIGN_TOO_LARGE'
          ? 'Your website is larger than one Website Studio site can hold (4 MB). Nothing was changed. Ask us to bring it over in parts.'
          : `The import stopped: ${String(e.message || e).slice(0, 300)}. Nothing in Staging was changed.`;
        try { await migrationDeps.store.finishRun(pool, migrationId, { ok: false, error: message }); } catch { /* the run shows as stopped after a while */ }
      }
    });
    res.status(202).json({ data: await migrationDeps.store.getRun(pool, site.site_id, migrationId) });
  } catch (e) { console.error('[arion/migration POST]', e); err(res, 500, 'INTERNAL_ERROR', e.message); }
});

router.get('/migration', async (req, res) => {
  try {
    if (await refusePlan(req, res)) return;
    const pool = await migrationDeps.getPool();
    const site = await migrationDeps.loadSite(pool, req.tenant.tenantId, req.params.siteId);
    if (!site) return err(res, 404, 'NOT_FOUND', 'Site not found');
    const own = bareHost(String(site.domain || '').replace(/^https?:\/\//, '').replace(/\/.*$/, ''));
    res.json({ data: { run: await migrationDeps.store.latestRun(pool, site.site_id), address: own ? `https://${own}` : null } });
  } catch (e) { console.error('[arion/migration GET]', e); err(res, 500, 'INTERNAL_ERROR', e.message); }
});

router.get('/migration/:runId', async (req, res) => {
  if (!GUID.test(req.params.runId)) return err(res, 404, 'NOT_FOUND', 'That import is not known.');
  try {
    if (await refusePlan(req, res)) return;
    const pool = await migrationDeps.getPool();
    const site = await migrationDeps.loadSite(pool, req.tenant.tenantId, req.params.siteId);
    if (!site) return err(res, 404, 'NOT_FOUND', 'Site not found');
    const run = await migrationDeps.store.getRun(pool, site.site_id, req.params.runId);
    if (!run) return err(res, 404, 'NOT_FOUND', 'That import is not known.');
    res.json({ data: run });
  } catch (e) { console.error('[arion/migration GET one]', e); err(res, 500, 'INTERNAL_ERROR', e.message); }
});

export default router;
