// routes/arion/publish.js — publishing an ARION site, and Settings > ARION's
// Publishing (Static or WordPress) and Tracking & scripts
// (SCOPE_ARION_REDESIGN_ONE_BUILDER_STATIC_SITES_2026-10-22, work step 5).
//
//   GET  /arion/sites/:siteId/publishing                    mode, tracking, hosts (never a credential), what is live
//   PUT  /arion/sites/:siteId/publishing/mode               { mode: 'static' | 'wordpress' }
//   PUT  /arion/sites/:siteId/publishing/scheduled          { on: true | false }  scheduled posts go live on their own
//   PUT  /arion/sites/:siteId/publishing/tracking           { ga4, metaPixel, headHtml, bodyHtml }
//   POST /arion/sites/:siteId/publish                       { env, files: { path: text | { base64 } }, note }
//   GET  /arion/sites/:siteId/publish/history?env=          the releases, newest first
//   GET  /arion/sites/:siteId/publish/live-design?env=      what is live now: the design it was made from, when each page went live
//   POST /arion/sites/:siteId/publish/:releaseId/restore    put that release back
//
// Writes need a business admin (requireArionTenantAdmin). A staging publish
// needs the plan that has staging (arion_website_staging). The body of a
// publish is parsed with a larger limit in index.js (the files of a site).
//
// Mounted in routes/arion.js under /sites/:siteId.

import { Router } from 'express';
import * as S from '../../lib/sitePublish/store.js';
import { publishSite, restoreRelease, modeOf, PublishError, ENVS } from '../../lib/sitePublish/publisher.js';
import { normalizeTracking } from '../../lib/sitePublish/transforms.js';
import { toBuffers } from '../../lib/sitePublish/manifest.js';
import { incomingProblem } from '../../lib/sitePublish/fileGuard.js';
import { describeRef } from '../../lib/sitePublish/secretRef.js';
import { requireArionTenantAdmin } from '../../middleware/requireArionTenantAdmin.js';
import { featureDecision, logDecision, answerRefusal } from '../../middleware/requireFeature.js';
import { isFreeSite } from '../../lib/freeSites/policy.js';
import { actorOf } from '../../lib/actorOf.js';

/** Test seam: production never changes these. */
export const publishDeps = {
  getPool: async () => (await import('../../db/servicesPool.js')).getServicesPool(),
  loadSite: async (pool, tenantId, siteId) => (await import('../../lib/hosting/store.js')).loadSite(pool, tenantId, siteId),
  store: S,
  publishSite,
  restoreRelease,
  featureDecision,
  publishOptions: () => ({}),
};

const err = (res, status, code, message) => res.status(status).json({ error: { code, message, status } });

function parseJson(s) {
  if (!s) return null;
  try { return JSON.parse(s); } catch { return null; }
}

function who(req) {
  return actorOf(req);
}

async function withSite(req, res) {
  const pool = await publishDeps.getPool();
  const site = await publishDeps.loadSite(pool, req.tenant.tenantId, req.params.siteId);
  if (!site) { err(res, 404, 'NOT_FOUND', 'Site not found'); return null; }
  return { pool, site };
}

/** A staging publish needs the plan that has staging. Returns true when it answered. */
async function refuseStaging(req, res, env) {
  if (env !== 'staging') return false;
  const d = await publishDeps.featureDecision(req.tenant.tenantId, 'arion_website_staging', 'write');
  logDecision(d, req.tenant.tenantId, 'publish staging');
  return answerRefusal(res, d);
}

function sendPublishError(res, e, where) {
  if (e instanceof PublishError) return err(res, e.status || 400, e.code, e.message);
  console.error(`[arion/${where}]`, e);
  return err(res, 500, 'INTERNAL_ERROR', e.message);
}

const router = Router({ mergeParams: true });
router.use(requireArionTenantAdmin);

router.get('/publishing', async (req, res) => {
  try {
    const ctx = await withSite(req, res);
    if (!ctx) return;
    const targets = await publishDeps.store.listTargets(ctx.pool, ctx.site.site_id);
    const live = {};
    for (const env of ENVS) {
      const r = await publishDeps.store.lastLive(ctx.pool, ctx.site.site_id, env);
      live[env] = r ? { releaseId: r.release_id, version: r.version, at: r.finished_at || r.started_at, files: r.file_count } : null;
    }
    res.json({
      data: {
        mode: modeOf(ctx.site),
        modeChosen: ctx.site.publish_mode || null,
        tracking: parseJson(ctx.site.tracking_json) || { ga4: null, metaPixel: null, headHtml: '', bodyHtml: '' },
        targets: targets.map((t) => ({
          env: t.env, kind: t.kind, host: t.host || null, publicUrl: t.public_url || null,
          switchMode: t.switch_mode, credential: describeRef(t.secret_ref),
        })),
        live,
        // Scheduled posts: a post with a later date puts itself on the website at that time (migration 180/181).
        scheduledPublish: ctx.site.scheduled_publish === true || ctx.site.scheduled_publish === 1,
      },
    });
  } catch (e) { sendPublishError(res, e, 'publishing'); }
});

router.put('/publishing/mode', async (req, res) => {
  const mode = req.body?.mode;
  if (mode !== 'static' && mode !== 'wordpress') return err(res, 400, 'VALIDATION_ERROR', 'Choose Static or WordPress.');
  try {
    const ctx = await withSite(req, res);
    if (!ctx) return;
    await publishDeps.store.setPublishMode(ctx.pool, ctx.site.site_id, mode);
    res.json({ data: { mode } });
  } catch (e) { sendPublishError(res, e, 'publishing/mode'); }
});

router.put('/publishing/scheduled', async (req, res) => {
  const on = req.body?.on;
  if (typeof on !== 'boolean') return err(res, 400, 'VALIDATION_ERROR', 'Choose On or Off.');
  try {
    const ctx = await withSite(req, res);
    if (!ctx) return;
    if (modeOf(ctx.site) !== 'static') return err(res, 409, 'NOT_STUDIO', 'Scheduled posts go live on their own for a Website Studio website. This website is on WordPress, which publishes its own scheduled posts.');
    await publishDeps.store.setScheduledPublish(ctx.pool, ctx.site.site_id, on);
    res.json({ data: { scheduledPublish: on } });
  } catch (e) { sendPublishError(res, e, 'publishing/scheduled'); }
});

router.put('/publishing/tracking', async (req, res) => {
  let tracking;
  try { tracking = normalizeTracking(req.body || {}); } catch (e) { return err(res, 400, e.code || 'VALIDATION_ERROR', e.message); }
  try {
    const ctx = await withSite(req, res);
    if (!ctx) return;
    // ARION Free: no own code (lib/freeSites); the measurement ID and the pixel stay.
    if (isFreeSite(ctx.site) && (tracking.headHtml.trim() || tracking.bodyHtml.trim())) {
      return err(res, 403, 'FREE_PLAN_LIMIT', 'Your own code is not on the Free plan. Upgrade to add it; your Google Analytics ID and Meta pixel can still be saved.');
    }
    await publishDeps.store.setTracking(ctx.pool, ctx.site.site_id, tracking);
    res.json({ data: { tracking, note: 'Saved. It goes on the website with the next publish.' } });
  } catch (e) { sendPublishError(res, e, 'publishing/tracking'); }
});

router.post('/publish', async (req, res) => {
  const env = req.body?.env || 'production';
  if (!ENVS.includes(env)) return err(res, 400, 'BAD_ENV', 'Publish to production or staging.');
  let files;
  try { files = toBuffers(req.body?.files); } catch (e) { return err(res, 400, 'BAD_FILES', e.message); }
  // Server code and host settings files never go on a website we host (lib/sitePublish/fileGuard.js; the publisher checks again).
  const bad = incomingProblem(files);
  if (bad) return err(res, 400, 'FILE_NOT_ALLOWED', bad.message);
  try {
    if (await refuseStaging(req, res, env)) return;
    const ctx = await withSite(req, res);
    if (!ctx) return;
    // Publish now's snapshot (what the pages were compiled from): kept with a live release so a scheduled post later makes
    // the same pages (lib/sitePublish/scheduledPosts.js). One that cannot be read is left out, never a failed publish.
    let snapshotSha = null;
    const snap = checkSnapshot(req.body?.snapshot, env);
    if (snap && publishDeps.store.saveSnapshot && await publishDeps.store.snapshotReady?.(ctx.pool)) {
      try { snapshotSha = await publishDeps.store.saveSnapshot(ctx.pool, snap); } catch (e) { console.warn(`[arion/publish] snapshot not kept: ${e.message}`); }
    }
    const out = await publishDeps.publishSite({ pool: ctx.pool, site: ctx.site, env, files, note: req.body?.note || null, by: who(req), snapshotSha }, publishDeps.publishOptions(ctx.site, env));
    res.json({ data: out });
  } catch (e) { sendPublishError(res, e, 'publish'); }
});

/** The most a snapshot may weigh (the design is up to 4 MB; the kit and the icon are small). */
export const SNAPSHOT_MAX_BYTES = 8 * 1024 * 1024;

/** A live publish's snapshot as JSON text, or null (staging, none, not a Website Studio design, too big). PURE. */
export function checkSnapshot(raw, env) {
  if (env !== 'production' || !raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (raw.v !== 1 || !raw.site || raw.site.schema !== 'ia-design-site' || !Array.isArray(raw.site.pages)) return null;
  const clean = {
    v: 1,
    site: raw.site,
    kit: raw.kit && typeof raw.kit === 'object' ? raw.kit : null,
    brandIcon: raw.brandIcon && typeof raw.brandIcon === 'object' ? raw.brandIcon : null,
    origin: typeof raw.origin === 'string' && /^https?:\/\//i.test(raw.origin) ? raw.origin.slice(0, 300) : null,
    formAction: typeof raw.formAction === 'string' ? raw.formAction.slice(0, 500) : null,
    // When each page (its id) and each header or footer ("part:<id>") last went live (Pages draft + Publish, 9 Dec 2026).
    published: cleanPublished(raw.published),
  };
  const json = JSON.stringify(clean);
  return Buffer.byteLength(json, 'utf8') > SNAPSHOT_MAX_BYTES ? null : json;
}

/** The page-id -> ISO time map a snapshot keeps (at most 2000 rows, short keys, real times). PURE. */
export function cleanPublished(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  let n = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (n >= 2000) break;
    if (typeof k !== 'string' || !k || k.length > 120 || typeof v !== 'string' || Number.isNaN(Date.parse(v))) continue;
    out[k] = new Date(v).toISOString();
    n += 1;
  }
  return out;
}

/** The pages a release's files hold ("index.html" -> "/", "services/index.html" -> "/services/"). PURE. */
export function pagePathsOf(manifestJson) {
  let m = manifestJson;
  if (typeof m === 'string') { try { m = JSON.parse(m); } catch { m = null; } }
  if (!m || typeof m !== 'object') return [];
  return Object.keys(m).filter((p) => p === 'index.html' || p.endsWith('/index.html'))
    .map((p) => (p === 'index.html' ? '/' : `/${p.slice(0, -'index.html'.length)}`)).sort();
}

/*
 * What is live (Pages draft + Publish, approved 9 Dec 2026, decision M4): the last live release, the design it
 * was compiled from (its snapshot; a put-back release reads the snapshot of the release it put back, the same
 * bytes) and when each page last went live. Website > Pages and Website Studio compare the design on the account
 * with this one: a page that is not here is a Draft, a page that differs has Unpublished changes.
 */
router.get('/publish/live-design', async (req, res) => {
  const env = req.query.env || 'production';
  if (!ENVS.includes(env)) return err(res, 400, 'BAD_ENV', 'production or staging');
  try {
    const ctx = await withSite(req, res);
    if (!ctx) return;
    const rel = await publishDeps.store.lastLive(ctx.pool, ctx.site.site_id, env);
    if (!rel) return res.json({ data: { live: null, site: null, published: {}, paths: [] } });
    let snap = null;
    if (publishDeps.store.loadSnapshot) {
      snap = await publishDeps.store.loadSnapshot(ctx.pool, rel.snapshot_sha256 || null).catch(() => null);
      if (!snap && rel.restored_from) {
        const from = await publishDeps.store.getRelease(ctx.pool, ctx.site.site_id, rel.restored_from).catch(() => null);
        snap = from ? await publishDeps.store.loadSnapshot(ctx.pool, from.snapshot_sha256 || null).catch(() => null) : null;
      }
    }
    res.json({
      data: {
        live: { releaseId: rel.release_id, version: rel.version, at: rel.finished_at || rel.started_at },
        site: snap?.site && Array.isArray(snap.site.pages) ? snap.site : null,
        published: cleanPublished(snap?.published),
        paths: pagePathsOf(rel.manifest_json),
      },
    });
  } catch (e) { sendPublishError(res, e, 'publish/live-design'); }
});

router.get('/publish/history', async (req, res) => {
  const env = req.query.env || 'production';
  if (!ENVS.includes(env)) return err(res, 400, 'BAD_ENV', 'production or staging');
  try {
    const ctx = await withSite(req, res);
    if (!ctx) return;
    const rows = await publishDeps.store.listReleases(ctx.pool, ctx.site.site_id, env);
    res.json({
      data: rows.map((r) => ({
        releaseId: r.release_id, env: r.env, kind: r.target_kind, version: r.version, status: r.status,
        files: r.file_count, bytes: Number(r.total_bytes), uploaded: r.uploaded, removed: r.removed,
        note: r.note, error: r.error, restoredFrom: r.restored_from, by: r.published_by,
        startedAt: r.started_at, finishedAt: r.finished_at,
      })),
    });
  } catch (e) { sendPublishError(res, e, 'publish/history'); }
});

router.post('/publish/:releaseId/restore', async (req, res) => {
  try {
    const ctx = await withSite(req, res);
    if (!ctx) return;
    const rel = await publishDeps.store.getRelease(ctx.pool, ctx.site.site_id, req.params.releaseId);
    if (!rel) return err(res, 404, 'NOT_FOUND', "That publish is not in this website's history.");
    if (await refuseStaging(req, res, rel.env)) return;
    const out = await publishDeps.restoreRelease({ pool: ctx.pool, site: ctx.site, releaseId: rel.release_id, by: who(req) }, publishDeps.publishOptions(ctx.site, rel.env));
    res.json({ data: out });
  } catch (e) { sendPublishError(res, e, 'publish/restore'); }
});

export default router;
