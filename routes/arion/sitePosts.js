// routes/arion/sitePosts.js — a website's posts on the platform (SCOPE_ARION_REDESIGN
// step 5, piece 5; lib/sitePosts/*, migration 094). Mounted at /arion/sites/:siteId/site-posts.
//
//   GET    /                       landing pages, posts (no bodies), categories and tags, the plan's landing page limit
//   GET    /posts/:postId          one post with its body
//   POST   /posts                  a new post               PUT /posts/:postId   change it
//   POST   /posts/:postId/trash    into the trash           POST /posts/:postId/restore
//   POST   /landings               a new landing page (the plan's limit)
//   PUT    /landings/:landingId    DELETE /landings/:landingId (only when no post lives on it)
//   POST   /terms                  a category or tag        PUT|DELETE /terms/:termId
//   POST   /import-wordpress       { landingId, address? }  bring the WordPress site's posts over
//                                  (each old address redirects to the post's new one; categories and tags keep WordPress's addresses)
//   GET    /publish                what the website shows (live posts with bodies), for the Portal's compile
//
// Gated on arion_website_posts (middleware/arionRouteFeatures.js). A read-only
// member can look; changing needs any other role.

import { Router } from 'express';
import sql from 'mssql';
import * as S from '../../lib/sitePosts/store.js';
import * as W from '../../lib/sitePosts/wordpressImport.js';
import { highestBaseTier } from '../../lib/tierCheck.js';
import { fetchImage, mediaPath, isSignedStorageUrl } from '../../lib/sitePublish/media.js';
import { saveSiteMedia } from '../../lib/sitePublish/store.js';
import { postMoves, landingMoves, termMoves } from '../../lib/sitePosts/moves.js';
import { addAuto, bare, forPublish as redirectsForPublish } from '../../lib/siteRedirects/store.js';
import { getDesign } from '../../lib/siteDesign/store.js';
import { storageCheck } from '../../lib/arionStorage.js';
import { limitNoteOf } from '../../lib/planCap.js';
import { purchasedArionTier } from '../../lib/purchasedArionTier.js';
import { actorOf } from '../../lib/actorOf.js';
// Who wrote a post's words and how they arrived (argus.ai_text_origin, LUMEN migrations 342 + 344).
import { recordApprovedFinal, parseTextEntry } from '../../lib/argus/textOrigin.js';

export const postsDeps = {
  getPool: async () => (await import('../../db/servicesPool.js')).getServicesPool(),
  // A person saved a post in Website Studio: its words are a person's own, or "pasted" when one paste brought most of them.
  tagOrigin: (pool, p) => recordApprovedFinal(pool, p),
  loadSite: async (pool, tenantId, siteId) => (await import('../../lib/hosting/store.js')).loadSite(pool, tenantId, siteId),
  /** What the subscription says about ARION (lib/purchasedArionTier.js; never throws). */
  purchased: (tenantId) => purchasedArionTier(tenantId),
  /**
   * The business's ARION plan: the tier it PAYS for (the entitlement answer) first. Only when that has no
   * tier (platform-api unreachable, undecided) the highest of its own plan row and its sites' rows. Those
   * rows are raise-only (lib/purchaseTierSync.js), so reading them first kept a downgraded business on its
   * old plan's landing page limit (D-ARION-POSTS-TIER-LEGACY-ROWS, 16 Nov 2026).
   */
  tierOf: async (pool, tenantId) => {
    const paid = await postsDeps.purchased(tenantId);
    if (paid?.tier) return paid.tier;
    const r = await pool.request().input('tenantId', sql.UniqueIdentifier, tenantId)
      .query('SELECT [plan] AS t FROM arion.tenant WHERE tenant_id = @tenantId UNION ALL SELECT arion_tier FROM arion.site WHERE tenant_id = @tenantId AND arion_tier IS NOT NULL');
    return highestBaseTier(r.recordset.map((x) => x.t));
  },
  store: S,
  /** An address a change moved redirects to the new one (ARION SEO > Redirects, piece 6). */
  redirect: (pool, siteId, from, to, by) => addAuto(pool, siteId, from, to, by),
  readWordPress: (base) => W.readWordPressPosts(base),
  /** The redirects the website has (SEO > Redirects & 404s): an imported post's link to one of them points where it goes. */
  siteRedirects: (pool, siteId) => redirectsForPublish(pool, siteId),
  /** The addresses of the website's own pages (its live design): an import never redirects one of them away. */
  pagePaths: async (pool, siteId) => {
    const row = await getDesign(pool, siteId, 'production');
    let pages = [];
    try { pages = JSON.parse(row?.design_json || 'null')?.pages || []; } catch { pages = []; }
    return new Set(pages.map((d, i) => (i === 0 ? '/' : `/${String(d.meta?.slug ?? d.id ?? '').replace(/^\/+|\/+$/g, '')}`)));
  },
  /** 3.9: is there room for more? { refusal, note } (lib/arionStorage.js storageCheck; refuses only with CAP_ARION_STORAGE_ENFORCE on). */
  storageCheck: (pool, tenantId) => storageCheck(pool, tenantId),
  /** How an import keeps the WordPress site's pictures on the platform (arion.site_media). */
  pictureDeps: (pool, siteId) => ({
    fetchImage: (url) => fetchImage(url, { allowSvg: false }),
    mediaPath,
    save: (path, bytes, type, url) => saveSiteMedia(pool, siteId, { path, bytes, type, sourceUrl: url }),
  }),
  /** WordPress post ids already brought over to this site. */
  importedRefs: async (pool, siteId) => {
    const q = await pool.request().input('siteId', sql.UniqueIdentifier, siteId)
      .query("SELECT source_ref FROM arion.site_post WHERE site_id = @siteId AND source = N'wordpress' AND source_ref IS NOT NULL");
    return new Set(q.recordset.map((x) => String(x.source_ref)));
  },
  env: process.env,
  now: () => new Date(),
};

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const err = (res, status, code, message, extra = {}) => res.status(status).json({ error: { code, message, status, ...extra } });
const who = (req) => actorOf(req);

function answer(res, e, where) {
  if (e && e.status && e.status < 500) return err(res, e.status, e.code || 'BAD_REQUEST', e.message, e.limit != null ? { limit: e.limit } : {});
  if (e && e.status === 502) return err(res, 502, e.code || 'UPSTREAM', e.message);
  console.error(`[arion/site-posts ${where}]`, e);
  return err(res, 500, 'INTERNAL_ERROR', 'Something went wrong. Try again in a moment.');
}

const router = Router({ mergeParams: true });

// A read-only member looks; changing needs any other role (the founder acting for a business may).
router.use((req, res, next) => {
  const write = !['GET', 'HEAD', 'OPTIONS'].includes(String(req.method || 'GET').toUpperCase());
  if (write && !req.isFounderActingOnClient && req.tenantRole === 'read_only') {
    return err(res, 403, 'READ_ONLY', 'You can look at posts but not change them. Ask an admin on your team.');
  }
  return next();
});

// Every route works on one site of this business.
router.use(async (req, res, next) => {
  if (!GUID.test(String(req.params.siteId || ''))) return err(res, 400, 'BAD_SITE', 'siteId must be a GUID');
  try {
    const pool = await postsDeps.getPool();
    const site = await postsDeps.loadSite(pool, req.tenant.tenantId, req.params.siteId);
    if (!site) return err(res, 404, 'NOT_FOUND', 'Site not found');
    req.postsCtx = { pool, site };
    return next();
  } catch (e) { return answer(res, e, 'site'); }
});

const idOk = (v) => GUID.test(String(v || ''));

router.get('/', async (req, res) => {
  const { pool, site } = req.postsCtx;
  try {
    // With the bodies: the Posts list shows each post's SEO score (the Portal's seoCheck.ts).
    const [all, tier] = await Promise.all([postsDeps.store.readAll(pool, site.site_id, { withBody: true }), postsDeps.tierOf(pool, req.tenant.tenantId)]);
    // scheduledPublish: the site publishes itself at a post's date (arion.site.scheduled_publish, migration 180; absent: off).
    res.json({ data: { ...all, landingLimit: S.landingLimit(tier), scheduledPublish: site.scheduled_publish === true || site.scheduled_publish === 1, websiteStudio: site.publish_mode === 'static' } });
  } catch (e) { answer(res, e, 'GET'); }
});

router.get('/publish', async (req, res) => {
  const { pool, site } = req.postsCtx;
  try { res.json({ data: await postsDeps.store.forPublish(pool, site.site_id, postsDeps.now()) }); } catch (e) { answer(res, e, 'GET publish'); }
});

router.get('/posts/:postId', async (req, res) => {
  if (!idOk(req.params.postId)) return err(res, 400, 'BAD_ID', 'postId must be a GUID');
  const { pool, site } = req.postsCtx;
  try {
    const p = await postsDeps.store.getPost(pool, site.site_id, req.params.postId);
    return p ? res.json({ data: p }) : err(res, 404, 'NOT_FOUND', 'Post not found');
  } catch (e) { return answer(res, e, 'GET post'); }
});

async function save(req, res, postId) {
  const { pool, site } = req.postsCtx;
  try {
    const checked = S.checkPost(req.body || {}, { now: postsDeps.now() });
    // A picture from the library has a signed address that expires in an hour: keep it on the platform now.
    const { fields } = await W.keepPictures(checked, null, { ...postsDeps.pictureDeps(pool, site.site_id), accept: (u) => isSignedStorageUrl(u, postsDeps.env) });
    const before = postId ? await postsDeps.store.readAll(pool, site.site_id) : null;
    const id = await postsDeps.store.savePost(pool, site.site_id, fields, { postId, by: who(req) });
    const saved = await postsDeps.store.getPost(pool, site.site_id, id);
    await postsDeps.tagOrigin(pool, {
      tenantId: req.tenant.tenantId, kind: 'website_post', approvedBy: who(req), refTable: 'arion.site_post', refId: id,
      text: `${fields.title || ''} ${String(fields.bodyHtml || '').replace(/<[^>]+>/g, ' ')}`, matchByText: false,
      entry: parseTextEntry(req.body?.textEntry),
    });
    if (before) {
      const was = before.posts.find((x) => String(x.postId).toLowerCase() === String(postId).toLowerCase());
      const landing = (lid) => before.landings.find((l) => String(l.landingId).toLowerCase() === String(lid).toLowerCase());
      for (const m of postMoves(was, was && landing(was.landingId), saved, landing(saved.landingId), postsDeps.now())) await postsDeps.redirect(pool, site.site_id, m.from, m.to, who(req));
    }
    res.status(postId ? 200 : 201).json({ data: saved });
  } catch (e) { answer(res, e, postId ? 'PUT post' : 'POST post'); }
}
router.post('/posts', (req, res) => save(req, res, null));
router.put('/posts/:postId', (req, res) => (idOk(req.params.postId) ? save(req, res, req.params.postId) : err(res, 400, 'BAD_ID', 'postId must be a GUID')));

// The post's body built in Website Studio and its own header and footer (6 Nov 2026; migration 111).
router.put('/posts/:postId/design', async (req, res) => {
  if (!idOk(req.params.postId)) return err(res, 400, 'BAD_ID', 'postId must be a GUID');
  const { pool, site } = req.postsCtx;
  try {
    const { json } = S.checkPostDesign((req.body || {}).design);
    const saved = await postsDeps.store.savePostDesign(pool, site.site_id, req.params.postId, json, who(req));
    return saved ? res.json({ data: { postId: req.params.postId, updatedAt: saved.updatedAt } }) : err(res, 404, 'NOT_FOUND', 'Post not found');
  } catch (e) { return answer(res, e, 'PUT design'); }
});

for (const [path, trashed] of [['trash', true], ['restore', false]]) {
  router.post(`/posts/:postId/${path}`, async (req, res) => {
    if (!idOk(req.params.postId)) return err(res, 400, 'BAD_ID', 'postId must be a GUID');
    const { pool, site } = req.postsCtx;
    try {
      const ok = await postsDeps.store.setTrashed(pool, site.site_id, req.params.postId, trashed, who(req));
      return ok ? res.json({ data: { postId: req.params.postId, trashed } }) : err(res, 404, 'NOT_FOUND', 'Post not found');
    } catch (e) { return answer(res, e, path); }
  });
}

router.post('/landings', async (req, res) => {
  const { pool, site } = req.postsCtx;
  try {
    const input = S.checkLanding(req.body || {});
    const limit = S.landingLimit(await postsDeps.tierOf(pool, req.tenant.tenantId));
    const id = await postsDeps.store.createLanding(pool, site.site_id, input, { by: who(req), limit });
    res.status(201).json({ data: { landingId: id, ...input } });
  } catch (e) { answer(res, e, 'POST landing'); }
});

router.put('/landings/:landingId', async (req, res) => {
  if (!idOk(req.params.landingId)) return err(res, 400, 'BAD_ID', 'landingId must be a GUID');
  const { pool, site } = req.postsCtx;
  try {
    const input = S.checkLanding(req.body || {});
    const before = await postsDeps.store.readAll(pool, site.site_id);
    const ok = await postsDeps.store.updateLanding(pool, site.site_id, req.params.landingId, input);
    if (!ok) return err(res, 404, 'NOT_FOUND', 'Landing page not found');
    const old = before.landings.find((l) => String(l.landingId).toLowerCase() === String(req.params.landingId).toLowerCase());
    for (const m of landingMoves(old?.slug, input.slug, before.posts, req.params.landingId, postsDeps.now())) await postsDeps.redirect(pool, site.site_id, m.from, m.to, who(req));
    return res.json({ data: { landingId: req.params.landingId, ...input } });
  } catch (e) { return answer(res, e, 'PUT landing'); }
});

router.delete('/landings/:landingId', async (req, res) => {
  if (!idOk(req.params.landingId)) return err(res, 400, 'BAD_ID', 'landingId must be a GUID');
  const { pool, site } = req.postsCtx;
  try {
    const ok = await postsDeps.store.deleteLanding(pool, site.site_id, req.params.landingId);
    return ok ? res.json({ data: { landingId: req.params.landingId, deleted: true } }) : err(res, 404, 'NOT_FOUND', 'Landing page not found');
  } catch (e) { return answer(res, e, 'DELETE landing'); }
});

router.post('/terms', async (req, res) => {
  const { pool, site } = req.postsCtx;
  try {
    const t = S.checkTerm(req.body || {});
    res.status(201).json({ data: { termId: await postsDeps.store.createTerm(pool, site.site_id, t), ...t } });
  } catch (e) { answer(res, e, 'POST term'); }
});

router.put('/terms/:termId', async (req, res) => {
  if (!idOk(req.params.termId)) return err(res, 400, 'BAD_ID', 'termId must be a GUID');
  const { pool, site } = req.postsCtx;
  try {
    const t = S.checkTerm(req.body || {});
    const before = await postsDeps.store.readAll(pool, site.site_id);
    const ok = await postsDeps.store.updateTerm(pool, site.site_id, req.params.termId, t);
    if (!ok) return err(res, 404, 'NOT_FOUND', 'Not found');
    const old = before.terms.find((x) => String(x.termId).toLowerCase() === String(req.params.termId).toLowerCase());
    // Only a category or tag a live post uses has a page to move.
    if (old && old.posts > 0) for (const m of termMoves(old.kind, old.slug, t.slug)) await postsDeps.redirect(pool, site.site_id, m.from, m.to, who(req));
    return res.json({ data: { termId: req.params.termId, ...t } });
  } catch (e) { return answer(res, e, 'PUT term'); }
});

router.delete('/terms/:termId', async (req, res) => {
  if (!idOk(req.params.termId)) return err(res, 400, 'BAD_ID', 'termId must be a GUID');
  const { pool, site } = req.postsCtx;
  try {
    const ok = await postsDeps.store.deleteTerm(pool, site.site_id, req.params.termId);
    return ok ? res.json({ data: { termId: req.params.termId, deleted: true } }) : err(res, 404, 'NOT_FOUND', 'Not found');
  } catch (e) { return answer(res, e, 'DELETE term'); }
});

router.post('/import-wordpress', async (req, res) => {
  const { pool, site } = req.postsCtx;
  const landingId = req.body?.landingId;
  if (!idOk(landingId)) return err(res, 400, 'LANDING_REQUIRED', 'Choose the landing page the posts go on.');
  try {
    // 3.9: a WordPress import brings its pictures in; refused once the plan's storage is full
    // (lib/arionStorage.js). Nothing already stored is touched.
    const room = await postsDeps.storageCheck(pool, req.tenant?.tenantId || site.tenant_id);
    const full = room.refusal;
    if (full) return res.status(402).json({ error: { code: 'STORAGE_LIMIT_REACHED', message: full.message, status: 402, details: { limitGb: full.limitGb, usedBytes: full.usedBytes, ...room.cap } } });
    const base = W.importBase(site, req.body?.address || null, postsDeps.env);
    const all = await postsDeps.store.readAll(pool, site.site_id);
    if (!all.landings.some((l) => String(l.landingId).toLowerCase() === String(landingId).toLowerCase())) {
      return err(res, 400, 'LANDING_NOT_FOUND', 'That landing page is not on this website.');
    }
    const landing = all.landings.find((l) => String(l.landingId).toLowerCase() === String(landingId).toLowerCase());
    // The website's own pages and landing pages are never redirected away by an import.
    const keep = new Set([...(await postsDeps.pagePaths(pool, site.site_id)), ...all.landings.map((l) => `/${l.slug}`)].map((x) => bare(x).toLowerCase()));
    const r = await W.importWordPressPosts({ siteId: site.site_id, landingId, landingSlug: landing.slug, base }, {
      read: postsDeps.readWordPress,
      existing: () => postsDeps.importedRefs(pool, site.site_id),
      pictures: postsDeps.pictureDeps(pool, site.site_id),
      takenSlugs: async () => new Set(all.posts.filter((p) => !p.trashed && String(p.landingId).toLowerCase() === String(landingId).toLowerCase()).map((p) => p.slug)),
      siteRedirects: await postsDeps.siteRedirects(pool, site.site_id),
      // Categories and tags keep WordPress's addresses: one the website does not have yet is made with WordPress's slug.
      ensureTerms: async (list) => {
        const have = new Set(all.terms.map((t) => `${t.kind}:${String(t.name).trim().toLowerCase()}`));
        const slugs = new Set(all.terms.map((t) => `${t.kind}:${t.slug}`));
        for (const t of list) {
          if (have.has(`${t.kind}:${t.name.trim().toLowerCase()}`) || slugs.has(`${t.kind}:${t.slug}`)) continue;
          try { await postsDeps.store.createTerm(pool, site.site_id, S.checkTerm(t)); } catch (e) { if (e.code !== 'NAME_TAKEN') throw e; }
          have.add(`${t.kind}:${t.name.trim().toLowerCase()}`);
          slugs.add(`${t.kind}:${t.slug}`);
        }
      },
      // The post's WordPress address (and its author's archive) redirects to where it is now (SEO > Redirects).
      redirect: async (from, to) => {
        if (keep.has(bare(from).toLowerCase())) return false;
        return postsDeps.redirect(pool, site.site_id, from, to, who(req));
      },
      save: async (fields, sourceRef) => {
        const checked = S.checkPost(fields, { now: postsDeps.now() });
        await postsDeps.store.savePost(pool, site.site_id, checked, { by: who(req), source: 'wordpress', sourceRef });
      },
    });
    return res.json({ data: { ...r, from: base }, ...(room.note ? { limit_note: limitNoteOf('storage', room.cap) } : {}) });
  } catch (e) { return answer(res, e, 'import'); }
});

export default router;
