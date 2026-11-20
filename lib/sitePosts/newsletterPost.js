// lib/sitePosts/newsletterPost.js - a SPARK Newsletter Studio issue on a
// Website Studio site (D-NEWSLETTER-TO-STUDIO-SITE, 17 Nov 2026).
//
// Newsletter Studio's website step (LUMEN newsletterSchedule.js, the Portal's
// Post to my website) reaches arion-api's one writer, routes/arion/plugin.js
// postToSite. That writer only knew WordPress (a post through the IA plugin,
// an INT post id). A website built in Website Studio (arion.site.publish_mode
// 'static', lib/siteType.js) keeps its posts on the platform (arion.site_post,
// migration 094), so for it the issue becomes a platform post:
//
//   WHERE      the site's Newsletter page: its first landing page of kind
//              'newsletter' (Website > Posts > Landing pages). None: its first
//              landing page of any kind, and the answer says so. No landing
//              page at all: refused with the way to add one.
//   WHICH POST the issue's own post (site_post_id, the GUID this answers),
//              else the post the WordPress import brought over for the issue's
//              old WordPress post (source 'wordpress', source_ref = wp_post_id),
//              else a new one. Rewritten in place: its picture, author, search
//              fields, landing page and address stay as they are.
//   TERMS      exactly the caller's (Newsletter settings' Category and Tag).
//   STATUS     'draft' -> draft; 'publish' -> published (a post already
//              published keeps its first date).
//   LIVE       a Website Studio site's pages are compiled at Publish (Portal
//              src/arion/sites/postPages.ts). A post saved here shows on the
//              website at the site's next Publish, and the answer says so;
//              with Scheduled posts on (20 Nov 2026) the site publishes itself
//              a minute or two later (lib/sitePublish/scheduledPosts.js).
//
// WHICH SITE (the second cause, read on production 17 Nov 2026): pickPrimarySite
// takes the NEWEST site with a domain, so a business with two sites (IA:
// intelligentanalyticsdm.com and getida.ai) sent its newsletter to the newer
// one. A newsletter goes to the business's Website Studio site that HAS a
// Newsletter page first.

import sql from 'mssql';
import * as S from './store.js';
import { resolveSiteHost } from '../pluginClient.js';

const U = sql.UniqueIdentifier;
const low = (v) => String(v ?? '').toLowerCase();
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Who the post's history names. */
export const NEWSLETTER_BY = 'Newsletter Studio';

/** A site built in Website Studio (the Fast website type). An empty type is WordPress (lib/sitePublish/publisher.js modeOf). PURE. */
export function isStudioSite(site) {
  return String(site?.publish_mode || '').trim().toLowerCase() === 'static';
}

/**
 * The landing page a newsletter goes on, from the site's landing pages in the
 * order they were made: the first Newsletter one, else the first of any kind
 * (fallback true), else none. PURE.
 */
export function newsletterLanding(landings) {
  const list = Array.isArray(landings) ? landings : [];
  const nl = list.find((l) => l && l.kind === 'newsletter');
  if (nl) return { landing: nl, fallback: false };
  return list[0] ? { landing: list[0], fallback: true } : { landing: null, fallback: false };
}

/** A Website Studio post's address: /<landing>/<post>/ (postPages.ts). PURE. */
export function studioPostUrl(site, landingSlug, postSlug) {
  const host = resolveSiteHost(site);
  if (!host || !landingSlug || !postSlug) return null;
  return `https://${String(host).replace(/^https?:\/\//, '').replace(/\/+$/, '')}/${landingSlug}/${postSlug}/`;
}

/**
 * The words for the fallback and for when the post reaches the live website: by itself in a minute or two with
 * Scheduled posts on (arion.site.scheduled_publish, lib/sitePublish/scheduledPosts.js, 20 Nov 2026), else at the
 * next Publish. PURE.
 */
export function studioWarning({ fallback, landing, status, scheduled = false }) {
  const notes = [];
  if (fallback && landing) notes.push(`This website has no Newsletter page, so the issue went on ${landing.name} (/${landing.slug}/). To keep issues together, add a landing page of kind Newsletter in Digital Presence > Website > Posts.`);
  if (status === 'published') notes.push(scheduled ? 'Your website publishes it by itself in a minute or two.' : 'It shows on your website at the next Publish in Website Studio.');
  return notes.length ? notes.join(' ') : null;
}

/** The site row's Scheduled posts switch (absent before migration 180: off). PURE. */
export const scheduledOf = (site) => site?.scheduled_publish === true || site?.scheduled_publish === 1;

/** The refusal when the site has nowhere for posts. */
export const NO_LANDING = Object.freeze({
  error: 'no_posts_page',
  message: 'This website has no page for posts yet. Add one in Digital Presence > Website > Posts (Landing pages, kind Newsletter), then post the issue again.',
});

export const newsletterDeps = {
  store: S,
  /** The post the WordPress import brought over for this WordPress post id (not in the trash). */
  findImported: async (pool, siteId, wpPostId) => {
    const r = await pool.request().input('siteId', U, siteId).input('ref', sql.NVarChar(100), String(wpPostId))
      .query("SELECT TOP 1 post_id FROM arion.site_post WHERE site_id = @siteId AND source = N'wordpress' AND source_ref = @ref AND trashed_at IS NULL");
    return r.recordset[0]?.post_id || null;
  },
  now: () => new Date(),
};

/**
 * The site a newsletter goes to: the one named; else the business's newest
 * Website Studio site with a Newsletter page; else `fallback` (pickPrimarySite).
 */
export async function pickNewsletterSite(pool, tenantId, explicitSiteId, fallback) {
  if (explicitSiteId) return fallback(pool, tenantId, explicitSiteId);
  const r = await pool.request().input('tenantId', U, tenantId)
    .query(`SELECT TOP 1 s.* FROM arion.site s
             WHERE s.tenant_id = @tenantId AND s.publish_mode = N'static'
               AND EXISTS (SELECT 1 FROM arion.site_post_landing l WHERE l.site_id = s.site_id AND l.kind = N'newsletter')
             ORDER BY s.created_at DESC`);
  return r.recordset?.[0] || fallback(pool, tenantId, null);
}

/**
 * WHERE A NEWSLETTER IS WRITTEN (Newsletter from a post, 17 Nov 2026): the
 * business's Website Studio site with a Newsletter page (the newest, as
 * pickNewsletterSite) and that page (its first of kind newsletter). Null when
 * none has one. Newsletter Studio's + New post opens Website > Posts there.
 */
export async function newsletterHome(pool, tenantId) {
  const r = await pool.request().input('tenantId', U, tenantId)
    .query(`SELECT TOP 1 s.site_id, s.domain, l.landing_id, l.name, l.slug
             FROM arion.site s
             JOIN arion.site_post_landing l ON l.site_id = s.site_id AND l.kind = N'newsletter'
             WHERE s.tenant_id = @tenantId AND s.publish_mode = N'static'
             ORDER BY s.created_at DESC, l.created_at ASC`);
  const x = r.recordset?.[0];
  return x ? { siteId: x.site_id, domain: x.domain || null, landing: { landingId: x.landing_id, name: x.name, slug: x.slug } } : null;
}

/**
 * Make or rewrite the issue's post on a Website Studio site.
 * In: { title, contentHtml, excerpt, categories, tags, status ('draft'|'publish'), slug, sitePostId, wpPostId }
 * Out: { status, body } as postToSite answers.
 */
export async function postToStudioSite(pool, site, input, deps = newsletterDeps) {
  const { store } = deps;
  const siteId = site.site_id;
  // An issue written as a post on the Newsletters page (Newsletter from a post, 17 Nov 2026): only publish it.
  if (input.keepPost) return publishKeptPost(pool, site, input, deps);
  const status = input.status === 'draft' ? 'draft' : 'published';
  const all = await store.readAll(pool, siteId);
  const landingById = new Map(all.landings.map((l) => [low(l.landingId), l]));

  // Which post: the issue's own, else the one imported for its WordPress post.
  let existingId = null;
  if (GUID.test(String(input.sitePostId || ''))) {
    const p = all.posts.find((x) => low(x.postId) === low(input.sitePostId) && !x.trashed);
    if (p) existingId = p.postId;
  }
  if (!existingId && Number(input.wpPostId) > 0) existingId = await deps.findImported(pool, siteId, Number(input.wpPostId));
  const existing = existingId ? await store.getPost(pool, siteId, existingId) : null;

  let landing; let fallback = false;
  if (existing && landingById.has(low(existing.landingId))) {
    landing = landingById.get(low(existing.landingId));
  } else {
    ({ landing, fallback } = newsletterLanding(all.landings));
    if (!landing) return { status: 404, body: { ...NO_LANDING } };
  }

  const raw = {
    landingId: landing.landingId,
    title: input.title,
    slug: existing ? existing.slug : (input.slug || input.title),
    status,
    // A post already published keeps its first date; a new publish is dated now (checkPost).
    publishedAt: status === 'published' && existing?.status === 'published' && existing.publishedAt ? existing.publishedAt : null,
    excerpt: input.excerpt == null ? (existing?.excerpt ?? null) : input.excerpt,
    bodyHtml: input.contentHtml,
    image: existing?.image || null,
    authorName: existing?.authorName ?? null,
    seoTitle: existing?.seoTitle ?? null,
    seoDescription: existing?.seoDescription ?? null,
    focusKeyword: existing?.focusKeyword ?? null,
    noindex: existing?.noindex === true,
    categories: input.categories,
    tags: input.tags,
  };
  let checked;
  try { checked = store.checkPost(raw, { now: deps.now() }); } catch (e) {
    return { status: e.status || 400, body: { error: 'publish_failed', step: 'post', code: e.code || null, message: e.message } };
  }

  // A new post whose address is taken on the page gets -2, -3 ... (as WordPress did).
  let id = null;
  const base = checked.slug;
  for (let n = 1; n <= 9 && !id; n += 1) {
    const fields = n === 1 ? checked : { ...checked, slug: `${base.slice(0, 155)}-${n}` };
    try {
      id = await store.savePost(pool, siteId, fields, { postId: existing ? existing.postId : null, by: NEWSLETTER_BY });
      checked = fields;
    } catch (e) {
      if (e.code === 'ADDRESS_TAKEN' && !existing && n < 9) continue;
      if (e.status && e.status < 500) return { status: e.status, body: { error: 'publish_failed', step: 'post', code: e.code || null, message: e.message } };
      throw e;
    }
  }

  return {
    status: existing ? 200 : 201,
    body: {
      ok: true,
      site_id: siteId,
      site_type: 'studio',
      post_id: null,
      site_post_id: id,
      post_url: studioPostUrl(site, landing.slug, checked.slug),
      status: status === 'published' ? 'publish' : 'draft',
      updated: !!existing,
      landing: { landing_id: landing.landingId, name: landing.name, slug: landing.slug, kind: landing.kind, fallback },
      live_at_next_publish: status === 'published' && !scheduledOf(site),
      goes_live_by_itself: status === 'published' && scheduledOf(site),
      warning: studioWarning({ fallback, landing, status, scheduled: scheduledOf(site) }),
      categories: checked.categories,
      tags: checked.tags,
    },
  };
}

/**
 * KEEP THE POST (Newsletter from a post, approved 17 Nov 2026): the issue was
 * written as this post on the Newsletters page, so the post IS the website
 * version. The slot's website time and Post to my website now only make it
 * published: its title, body, address, landing page, Category and Tags stay as
 * the owner wrote them (question 5: the post's own win). A post already
 * published keeps its date; a draft is dated now.
 */
export async function publishKeptPost(pool, site, input, deps = newsletterDeps) {
  const { store } = deps;
  const siteId = site.site_id;
  const wanted = String(input.sitePostId || '');
  if (!GUID.test(wanted)) return { status: 400, body: { error: 'post_required', message: 'This issue has no post on your website yet. Save its post in Digital Presence > Website > Posts first.' } };
  const p = await store.getPost(pool, siteId, wanted);
  if (!p || p.trashed) return { status: 404, body: { error: 'post_not_found', message: "This issue's post is not on your website any more (it may be in the trash). Restore it in Digital Presence > Website > Posts, then post the issue again." } };
  const all = await store.readAll(pool, siteId);
  const landing = all.landings.find((l) => low(l.landingId) === low(p.landingId)) || null;
  const already = p.status === 'published' && !!p.publishedAt;
  if (!already) await store.publishPost(pool, siteId, p.postId, deps.now(), NEWSLETTER_BY);
  return {
    status: 200,
    body: {
      ok: true,
      site_id: siteId,
      site_type: 'studio',
      post_id: null,
      site_post_id: p.postId,
      post_url: landing ? studioPostUrl(site, landing.slug, p.slug) : null,
      status: 'publish',
      updated: true,
      kept: true,
      already_published: already,
      live_at_next_publish: !already && !scheduledOf(site),
      goes_live_by_itself: !already && scheduledOf(site),
      warning: already ? null : studioWarning({ fallback: false, landing, status: 'published', scheduled: scheduledOf(site) }),
    },
  };
}

export default { newsletterHome, publishKeptPost, isStudioSite, newsletterLanding, studioPostUrl, studioWarning, pickNewsletterSite, postToStudioSite, newsletterDeps, NO_LANDING, NEWSLETTER_BY };
