// routes/internal/newsletterPost.js - the newsletter scheduler's door to the
// business's website (Brandon 28 Oct 2026): a newsletter slot's web post and
// the draft every save keeps, with the business's own Category and Tag
// (Newsletter settings; "Newsletter" when none is configured).
//
//   POST /internal/newsletter-post
//        { tenantId, title, content_html, excerpt?, post_id?, site_post_id?, site_id?, categories?, tags?, status?, slug? }
//   header x-internal-token = PLATFORM_INTERNAL_TOKEN (flowActionGuard)
//
// The same writer as the Portal's Publish to site (routes/arion/plugin.js
// postToSite), so the two can never post differently. A Website Studio site
// gets the issue on its Newsletter page as a platform post (site_post_id in,
// site_post_id out; lib/sitePosts/newsletterPost.js); a WordPress site, a
// WordPress post (post_id), as before (D-NEWSLETTER-TO-STUDIO-SITE, 17 Nov 2026).
import express from 'express';
import { flowActionGuard } from './flowActions.js';
import { postToSite } from '../arion/plugin.js';

const TENANT_RE = /^[0-9a-f-]{36}$/i;

export function createNewsletterPostRouter({ env = process.env, post = postToSite } = {}) {
  const router = express.Router();
  router.use(express.json({ limit: '4mb' }));
  router.use(flowActionGuard(env));
  router.post('/', async (req, res) => {
    const b = req.body || {};
    if (!TENANT_RE.test(String(b.tenantId || ''))) return res.status(400).json({ ok: false, error: 'bad_tenant' });
    try {
      const out = await post(String(b.tenantId), b);
      return res.status(out.status).json(out.body);
    } catch (err) {
      console.error('[internal/newsletter-post]', err);
      return res.status(500).json({ ok: false, error: 'internal_error', message: err.message });
    }
  });
  return router;
}
