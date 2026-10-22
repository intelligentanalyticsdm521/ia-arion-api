// routes/publicSiteMedia.js — the pictures the platform keeps for a website
// (arion.site_media: a WordPress import's), read by address, so the Portal's
// post editor shows a post's pictures before the website is published. These
// are the website's own public pictures; no sign-in, no business data.
//
//   GET /public/site-media/:siteId/media/<16 hex>.<jpg|png|webp|gif|avif>
//
// Named by their content, so they never change: cached for a year.

import { Router } from 'express';
import { getSiteMedia } from '../lib/sitePublish/store.js';

export const siteMediaDeps = {
  getPool: async () => (await import('../db/servicesPool.js')).getServicesPool(),
  getSiteMedia,
};

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FILE = /^[0-9a-f]{16}\.(jpg|png|webp|gif|avif)$/;

const router = Router();

router.get('/:siteId/media/:file', async (req, res) => {
  const { siteId, file } = req.params;
  if (!GUID.test(siteId) || !FILE.test(file)) return res.status(404).end();
  try {
    const m = await siteMediaDeps.getSiteMedia(await siteMediaDeps.getPool(), siteId, `media/${file}`);
    if (!m || !/^image\/(jpeg|png|webp|gif|avif)$/.test(m.type)) return res.status(404).end();
    res.set('Content-Type', m.type);
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Cross-Origin-Resource-Policy', 'cross-origin');
    return res.send(m.bytes);
  } catch (e) {
    console.error('[public/site-media]', e.message);
    return res.status(500).end();
  }
});

export default router;
