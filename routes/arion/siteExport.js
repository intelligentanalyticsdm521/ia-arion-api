// routes/arion/siteExport.js — take your website with you (SCOPE_ARION_REDESIGN
// step 5, piece 7: "Leaving clients get 'Download your site' (a zip of the
// files) and 'Export to WordPress' (posts as WordPress's import file, pages as
// HTML)"). Mounted at /arion/sites/:siteId/export.
//
//   GET /site.zip?env=production|staging   the files of the version live now
//                                          (every page as HTML, the styles,
//                                          the pictures, .htaccess)
//   GET /wordpress.xml                     the posts as WordPress's import file
//                                          (lib/sitePosts/wxr.js)
//
// The business's own website: anyone on the business may download it.

import { Router } from 'express';
import * as PubStore from '../../lib/sitePublish/store.js';
import * as Posts from '../../lib/sitePosts/store.js';
import { zip } from '../../lib/sitePublish/zip.js';
import { toWxr } from '../../lib/sitePosts/wxr.js';
import { resolveSiteBaseUrl } from '../../lib/pluginClient.js';

export const exportDeps = {
  getPool: async () => (await import('../../db/servicesPool.js')).getServicesPool(),
  loadSite: async (pool, tenantId, siteId) => (await import('../../lib/hosting/store.js')).loadSite(pool, tenantId, siteId),
  lastLive: PubStore.lastLive,
  loadFiles: PubStore.loadFiles,
  getTarget: PubStore.getTarget,
  readPosts: (pool, siteId) => Posts.readAll(pool, siteId, { withBody: true }),
  now: () => new Date(),
};

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const err = (res, status, code, message) => res.status(status).json({ error: { code, message, status } });
const fileBase = (site) => String(site.domain || 'website').replace(/^https?:\/\//, '').replace(/[^A-Za-z0-9.-]+/g, '-').replace(/^-+|-+$/g, '') || 'website';
const day = (d) => d.toISOString().slice(0, 10);

const router = Router({ mergeParams: true });

router.use(async (req, res, next) => {
  if (!GUID.test(String(req.params.siteId || ''))) return err(res, 400, 'BAD_SITE', 'siteId must be a GUID');
  try {
    const pool = await exportDeps.getPool();
    const site = await exportDeps.loadSite(pool, req.tenant.tenantId, req.params.siteId);
    if (!site) return err(res, 404, 'NOT_FOUND', 'Site not found');
    req.exportCtx = { pool, site };
    return next();
  } catch (e) {
    console.error('[arion/export site]', e);
    return err(res, 500, 'INTERNAL_ERROR', 'Something went wrong. Try again in a moment.');
  }
});

router.get('/site.zip', async (req, res) => {
  const env = req.query.env === 'staging' ? 'staging' : 'production';
  const { pool, site } = req.exportCtx;
  try {
    const live = await exportDeps.lastLive(pool, site.site_id, env);
    if (!live) return err(res, 404, 'NOTHING_PUBLISHED', env === 'staging' ? 'Staging has not been published yet.' : 'This website has not been published yet. Publish it first, then download it.');
    const manifest = JSON.parse(live.manifest_json || '{}');
    const files = await exportDeps.loadFiles(pool, manifest);
    const entries = [...files.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([name, data]) => ({ name, data }));
    const now = exportDeps.now();
    const body = zip(entries, { date: now });
    res.set('Content-Type', 'application/zip');
    res.set('Content-Disposition', `attachment; filename="${fileBase(site)}${env === 'staging' ? '-staging' : ''}-${day(now)}.zip"`);
    res.set('Cache-Control', 'no-store');
    return res.send(body);
  } catch (e) {
    if (e.code === 'BLOB_MISSING' || e.code === 'TOO_MANY_FILES' || e.code === 'TOO_LARGE') return err(res, 409, e.code, e.message);
    console.error('[arion/export zip]', e);
    return err(res, 500, 'INTERNAL_ERROR', 'The download could not be made. Try again in a moment.');
  }
});

router.get('/wordpress.xml', async (req, res) => {
  const { pool, site } = req.exportCtx;
  try {
    const [all, target] = await Promise.all([exportDeps.readPosts(pool, site.site_id), exportDeps.getTarget(pool, site.site_id, 'production').catch(() => null)]);
    if (!all.posts.some((p) => !p.trashed)) return err(res, 404, 'NO_POSTS', 'This website has no posts to export yet.');
    const origin = (target?.public_url || resolveSiteBaseUrl(site) || '').replace(/\/+$/, '');
    const now = exportDeps.now();
    const xml = toWxr({ origin, name: site.domain || 'Website', landings: all.landings, posts: all.posts, terms: all.terms, now });
    res.set('Content-Type', 'application/xml; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="${fileBase(site)}-posts-${day(now)}.xml"`);
    res.set('Cache-Control', 'no-store');
    return res.send(xml);
  } catch (e) {
    console.error('[arion/export wxr]', e);
    return err(res, 500, 'INTERNAL_ERROR', 'The export could not be made. Try again in a moment.');
  }
});

export default router;
