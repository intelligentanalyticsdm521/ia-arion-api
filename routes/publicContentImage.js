// routes/publicContentImage.js - a planned blog draft's featured image, for
// the Portal's Needs you card before the post is on the website.
//
//   GET /public/content-image/:outputId/:signature.jpg
//
// Only an address this API signed opens it (lib/contentPlan/imageLink.js).
// The picture is read from the private content-agent container, checked
// against the draft's own business. No sign-in, because an <img> cannot send one.

import { Router } from 'express';
import sql from 'mssql';
import { imageSignatureOk, videoSignatureOk, slideSignatureOk, extraSignatureOk } from '../lib/contentPlan/imageLink.js';
import { parseReel } from '../lib/socialPlan/reelStore.js';
import { readAsset } from '../lib/contentAgent/assetStore.js';

export const contentImageDeps = {
  getPool: async () => (await import('../db/servicesPool.js')).getServicesPool(),
  readAsset,
};

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FILE = /^([0-9a-f]{32})\.jpg$/;
const VIDEO = /^([0-9a-f]{32})\.mp4$/;
const SLIDE = /^slide-(\d{1,2})-([0-9a-f]{32})\.png$/;
const EXTRA = /^(reel|story|pdf)-([0-9a-f]{32})\.(mp4|pdf)$/;

const router = Router();

// A reel made by Canvas Studio (IDA runs your social media, 16 Nov 2026): the Social Hub card plays it,
// LUMEN fetches it to attach to the post, and TikTok's "Post it yourself" downloads it. Its own signature.
router.get('/:outputId/:file', async (req, res, next) => {
  const { outputId, file } = req.params;
  const v = VIDEO.exec(String(file || ''));
  if (!v) return next();
  if (!GUID.test(outputId) || !videoSignatureOk(outputId, v[1])) return res.status(404).end();
  try {
    const pool = await contentImageDeps.getPool();
    const r = await pool.request()
      .input('o', sql.UniqueIdentifier, outputId)
      .query("SELECT tenant_id, CASE WHEN COL_LENGTH('arion.content_agent_output','video_uri') IS NOT NULL THEN video_uri END AS video_uri FROM arion.content_agent_output WHERE output_id = @o");
    const row = r.recordset?.[0];
    if (!row?.video_uri) return res.status(404).end();
    const clip = await contentImageDeps.readAsset({ tenantId: String(row.tenant_id), path: row.video_uri });
    res.set('Content-Type', 'video/mp4');
    res.set('Cache-Control', 'private, max-age=300');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Cross-Origin-Resource-Policy', 'cross-origin');
    if (req.query.download === '1') res.set('Content-Disposition', 'attachment; filename="reel.mp4"');
    return res.send(clip.buffer);
  } catch (e) {
    console.error('[public/content-video]', e.message);
    return res.status(404).end();
  }
});

// A carousel's slide N (IDA made it on the render server; asset_uri lists the stored slides in order). Its own
// signature per slide, so the Needs you card can draw the strip. Checked against the draft's own business.
router.get('/:outputId/:file', async (req, res, next) => {
  const { outputId, file } = req.params;
  const s = SLIDE.exec(String(file || ''));
  if (!s) return next();
  const n = Number(s[1]);
  if (!GUID.test(outputId) || !slideSignatureOk(outputId, n, s[2])) return res.status(404).end();
  try {
    const pool = await contentImageDeps.getPool();
    const r = await pool.request()
      .input('o', sql.UniqueIdentifier, outputId)
      .query('SELECT tenant_id, asset_uri FROM arion.content_agent_output WHERE output_id = @o');
    const row = r.recordset?.[0];
    const path = String(row?.asset_uri || '').split(',').map((x) => x.trim()).filter(Boolean)[n - 1];
    if (!path) return res.status(404).end();
    const img = await contentImageDeps.readAsset({ tenantId: String(row.tenant_id), path });
    res.set('Content-Type', /^image\/(jpeg|png|webp)$/.test(img.contentType) ? img.contentType : 'image/png');
    res.set('Cache-Control', 'private, max-age=300');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Cross-Origin-Resource-Policy', 'cross-origin');
    return res.send(img.buffer);
  } catch (e) {
    console.error('[public/content-slide]', e.message);
    return res.status(404).end();
  }
});

// An infographic draft's other files (its reel, its story, a carousel's PDF), each with its own signature, read from the
// stored paths kept in reel_json.extras and checked against the draft's own business.
router.get('/:outputId/:file', async (req, res, next) => {
  const { outputId, file } = req.params;
  const x = EXTRA.exec(String(file || ''));
  if (!x) return next();
  if (!GUID.test(outputId) || !extraSignatureOk(outputId, x[1], x[2])) return res.status(404).end();
  try {
    const pool = await contentImageDeps.getPool();
    const r = await pool.request()
      .input('o', sql.UniqueIdentifier, outputId)
      .query("SELECT tenant_id, CASE WHEN COL_LENGTH('arion.content_agent_output','reel_json') IS NOT NULL THEN reel_json END AS reel_json FROM arion.content_agent_output WHERE output_id = @o");
    const row = r.recordset?.[0];
    const path = parseReel(row?.reel_json)?.extras?.[x[1]];
    if (!path) return res.status(404).end();
    const asset = await contentImageDeps.readAsset({ tenantId: String(row.tenant_id), path });
    res.set('Content-Type', x[3] === 'pdf' ? 'application/pdf' : 'video/mp4');
    res.set('Cache-Control', 'private, max-age=300');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Cross-Origin-Resource-Policy', 'cross-origin');
    if (req.query.download === '1') res.set('Content-Disposition', `attachment; filename="${x[1]}.${x[3]}"`);
    return res.send(asset.buffer);
  } catch (e) {
    console.error('[public/content-extra]', e.message);
    return res.status(404).end();
  }
});

router.get('/:outputId/:file', async (req, res) => {
  const { outputId, file } = req.params;
  const m = FILE.exec(String(file || ''));
  if (!GUID.test(outputId) || !m || !imageSignatureOk(outputId, m[1])) return res.status(404).end();
  try {
    const pool = await contentImageDeps.getPool();
    const r = await pool.request()
      .input('o', sql.UniqueIdentifier, outputId)
      .query('SELECT tenant_id, featured_image_uri FROM arion.content_agent_output WHERE output_id = @o');
    const row = r.recordset?.[0];
    if (!row?.featured_image_uri) return res.status(404).end();
    const img = await contentImageDeps.readAsset({ tenantId: String(row.tenant_id), path: row.featured_image_uri });
    res.set('Content-Type', /^image\/(jpeg|png|webp)$/.test(img.contentType) ? img.contentType : 'image/jpeg');
    res.set('Cache-Control', 'private, max-age=300');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Cross-Origin-Resource-Policy', 'cross-origin');
    return res.send(img.buffer);
  } catch (e) {
    console.error('[public/content-image]', e.message);
    return res.status(404).end();
  }
});

export default router;
