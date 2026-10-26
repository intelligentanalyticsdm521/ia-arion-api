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
import { imageSignatureOk } from '../lib/contentPlan/imageLink.js';
import { readAsset } from '../lib/contentAgent/assetStore.js';

export const contentImageDeps = {
  getPool: async () => (await import('../db/servicesPool.js')).getServicesPool(),
  readAsset,
};

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FILE = /^([0-9a-f]{32})\.jpg$/;

const router = Router();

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
