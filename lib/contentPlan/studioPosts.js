// lib/contentPlan/studioPosts.js - an approved ARION blog post on a Website Studio site
// (D-SCHEDULED-POSTS-WORDPRESS-ONLY, 20 Nov 2026).
//
// Brandon, 20 Nov 2026 (verbatim): "The posts and everything should be able to be scheduled, right? Do we not
// have a scheduler for posts?" and "we need to be able to do exactly what I'm doing, write all my blog posts
// for the month of december and then schedule them to be published."
//
// A Website Studio site (arion.site.publish_mode 'static') keeps its posts on the platform (arion.site_post),
// so an approved draft NEVER goes to WordPress there (lib/contentAgent/publisher.js publishApproved sends it
// here first; a leftover wp_admin_url changes nothing). It becomes a Studio post:
//
//   WHERE      the site's blog page (a landing page of kind 'blog'): the one whose posts already carry the
//              post's category most, else the first blog page. None: refused with the way to add one.
//   WHICH      the draft's own post (source 'arion', source_ref = the draft's output id), rewritten while it
//              is not live yet and nobody changed it on Website > Posts (updated_by is still ours).
//   WHEN       published, dated its planned moment (a plan row) or now (Put it on your website). A date ahead
//              is a SCHEDULED post: it is not on the website until then (sitePosts/store.js isLive).
//   WHAT       the approved words (articleHtmlOf: the owner's edit when there is one), the title, the address
//              the plan gave, the summary, Search title / description / focus keyword, the featured image kept
//              on the site (arion.site_media), categories and tags matched to the site's OWN (a name the site
//              does not have is left off and said, as on WordPress).
//   LIVE       with Scheduled posts on (arion.site.scheduled_publish) the site publishes itself at the post's
//              date (lib/sitePublish/scheduledPosts.js); otherwise at the next Publish now.
//
// WRITTEN AHEAD (syncPlannedStudioPosts, every content-plan tick): approved planned posts of the next 62 days
// are written as scheduled Studio posts, so Website > Posts shows December scheduled the day it is approved.
// A post written ahead whose draft is no longer approved (or its row removed) goes back to a draft before
// its date; a moved date moves it.
//
// PUBLISHED ON THE DRAFT (markCoveredStudioPosts, every minute from scheduledPosts.js): a Studio post of ours
// that a live publish carries (a live release started at or after its date) marks its draft and plan row
// published with its address. Never before: "published" is never said of a post that is not on the site.

import sql from 'mssql';
import * as Posts from '../sitePosts/store.js';
import { studioPostUrl, isStudioSite } from '../sitePosts/newsletterPost.js';
import { saveSiteMedia } from '../sitePublish/store.js';
import { mediaPath } from '../sitePublish/media.js';
import { matchTerms } from './siteTerms.js';
import { markPublished } from './store.js';
import { articleHtmlOf } from '../contentAgent/chatDraft.js';
import { postTitleOf } from '../contentAgent/drafting.js';
import { readAsset as defaultReadAsset } from '../contentAgent/assetStore.js';

const U = sql.UniqueIdentifier;
const low = (v) => String(v ?? '').toLowerCase();

export const STUDIO_SOURCE = 'arion';
export const STUDIO_WRITER = 'ARION (planned post)';
export const AHEAD_DAYS = 62;

export const STUDIO_WORDS = Object.freeze({
  noBlog: 'Your website has no blog page yet, so the post could not be put on it. Add one in Digital Presence > Website > Posts (Landing pages, kind Blog). The post is still approved.',
  scheduledOn: (when) => `It is on your website's blog page, scheduled for ${when}: your website publishes it by itself then.`,
  scheduledOff: (when) => `It is on your website's blog page, scheduled for ${when}. It shows on your live website at the first Publish now after that.`,
  nowOn: 'It is on your website\'s blog page: your website publishes it by itself in a minute or two.',
  nowOff: 'It is on your website\'s blog page. It shows on your live website at the next Publish now (Digital Presence > Website > Posts).',
  ownerChanged: 'Its post was changed on Website > Posts, so ARION left it as you made it.',
  termsLeftOff: (names) => `Left off because your website has no such category or tag: ${names.join(', ')}.`,
  noPicture: 'Its picture could not be found, so the post has none.',
});

export { isStudioSite };

/**
 * The blog page a post goes on: the blog landing page whose posts carry one of `categories` most, else the
 * first blog page; null when the site has none. PURE.
 * @param {{ landings, posts, terms }} all  readAll's answer
 */
export function chooseLanding(all, categories = []) {
  const blogs = (all?.landings || []).filter((l) => l && l.kind === 'blog');
  if (!blogs.length) return null;
  const wanted = new Set((all.terms || []).filter((t) => t.kind === 'category' && categories.some((c) => low(c) === low(t.name))).map((t) => low(t.termId)));
  if (wanted.size) {
    const score = new Map();
    for (const p of all.posts || []) {
      if (p.trashed) continue;
      if ((p.termIds || []).some((id) => wanted.has(low(id)))) score.set(low(p.landingId), (score.get(low(p.landingId)) || 0) + 1);
    }
    const best = blogs.map((l) => [l, score.get(low(l.landingId)) || 0]).sort((a, b) => b[1] - a[1])[0];
    if (best && best[1] > 0) return best[0];
  }
  return blogs[0];
}

/** The plan's website settings as names (publisher.js plannedWebsite, here so this file has no cycle). PURE. */
export function plannedNames(row) {
  let w = null;
  try { w = row?.website_json ? JSON.parse(row.website_json) : null; } catch { w = null; }
  const list = (v) => (Array.isArray(v) ? v : (v ? [v] : [])).map((x) => String(x || '').trim()).filter(Boolean);
  return { categories: list(w?.categories ?? w?.category), tags: list(w?.tags), slug: String(w?.slug || row?.url_slug || '').trim() || null };
}

/** The fields a Studio post gets from a draft row (before checkPost). PURE. */
export function studioFields(row, { landing, categories, tags, image, now }) {
  const web = plannedNames(row);
  const title = postTitleOf(row.title);
  const planned = row.plan_item_id && row.planned_at ? new Date(row.planned_at) : null;
  return {
    landingId: landing.landingId,
    title,
    slug: web.slug || title,
    status: 'published',
    publishedAt: planned && !Number.isNaN(planned.getTime()) ? planned : now,
    excerpt: row.meta_description || null,
    bodyHtml: articleHtmlOf(row),
    image: image || null,
    authorName: null,
    seoTitle: row.title || null,
    seoDescription: row.meta_description || null,
    focusKeyword: row.primary_keyword || null,
    noindex: false,
    categories,
    tags,
  };
}

/** Does a saved post already hold these fields? PURE. */
export function sameAsSaved(existing, checked, termNames) {
  const t = (d) => (d ? new Date(d).getTime() : null);
  const names = (kind) => (existing.termIds || []).map((id) => termNames.get(low(id))).filter((x) => x && x.kind === kind).map((x) => x.name).sort().join('|');
  return existing.title === checked.title && existing.slug === checked.slug && (existing.excerpt || null) === (checked.excerpt || null)
    && String(existing.bodyHtml || '') === String(checked.bodyHtml || '') && t(existing.publishedAt) === t(checked.publishedAt)
    && low(existing.landingId) === low(checked.landingId) && (existing.image?.src || null) === (checked.image?.src || null)
    && existing.status === checked.status && (existing.seoTitle || null) === (checked.seoTitle || null)
    && (existing.seoDescription || null) === (checked.seoDescription || null) && (existing.focusKeyword || null) === (checked.focusKeyword || null)
    && names('category') === [...checked.categories].sort().join('|') && names('tag') === [...checked.tags].sort().join('|');
}

/** Is the site's Scheduled posts switch on? (migration 180; false before it.) */
export async function scheduledOn(pool, siteId) {
  try {
    const r = await pool.request().input('id', U, siteId)
      .query("SELECT CASE WHEN COL_LENGTH('arion.site', 'scheduled_publish') IS NULL THEN 0 ELSE 1 END AS ok");
    if (r.recordset?.[0]?.ok !== 1) return false;
    const s = await pool.request().input('id', U, siteId).query('SELECT scheduled_publish FROM arion.site WHERE site_id = @id');
    return !!s.recordset?.[0]?.scheduled_publish;
  } catch { return false; }
}

export const studioDeps = {
  store: Posts,
  readImage: defaultReadAsset,
  saveMedia: (pool, siteId, m) => saveSiteMedia(pool, siteId, m),
  scheduledOn,
};

/**
 * Write (or rewrite) a draft's post on a Website Studio site.
 * @param {object} row  publisher.loadPublishable's row (output, plan moment, website settings)
 * @returns {Promise<{ ok:true, sitePostId, postUrl, publishedAt, live:boolean, written:boolean, kept?:boolean, warnings:string[], words:string }
 *                  | { ok:false, alert }>}
 */
export async function writeStudioPost(pool, { tenantId, site, row, now = new Date(), whenWords = (d) => d.toISOString(), deps = studioDeps }) {
  const store = deps.store || Posts;
  const siteId = site.site_id;
  const all = await store.readAll(pool, siteId, { withBody: true });
  const termById = new Map(all.terms.map((t) => [low(t.termId), t]));
  const outputRef = String(row.output_id).toUpperCase();
  const existing = all.posts.find((p) => p.source === STUDIO_SOURCE && low(p.sourceRef) === low(outputRef) && !p.trashed) || null;
  const on = await (deps.scheduledOn || scheduledOn)(pool, siteId);
  const landingOf = (id) => all.landings.find((l) => low(l.landingId) === low(id)) || null;
  const answer = (post, extra = {}) => {
    const landing = landingOf(post.landingId);
    const at = post.publishedAt ? new Date(post.publishedAt) : now;
    const live = at.getTime() <= now.getTime();
    const words = live ? (on ? STUDIO_WORDS.nowOn : STUDIO_WORDS.nowOff) : (on ? STUDIO_WORDS.scheduledOn(whenWords(at)) : STUDIO_WORDS.scheduledOff(whenWords(at)));
    return { ok: true, siteId, sitePostId: post.postId, postUrl: landing ? studioPostUrl(site, landing.slug, post.slug) : null, publishedAt: at.toISOString(), live, written: false, warnings: [], words, scheduledPublish: on, ...extra };
  };

  // Changed by a person on Website > Posts: theirs now. Already due: never rewritten (it may be on the live site).
  if (existing && existing.updatedBy !== STUDIO_WRITER) return answer(existing, { kept: true, warnings: [STUDIO_WORDS.ownerChanged] });
  if (existing && existing.status === 'published' && existing.publishedAt && new Date(existing.publishedAt).getTime() <= now.getTime()) return answer(existing);

  const web = plannedNames(row);
  const siteTerms = (kind) => all.terms.filter((t) => t.kind === kind).map((t) => ({ name: t.name, slug: t.slug }));
  const cats = matchTerms(web.categories, siteTerms('category'));
  const tags = matchTerms(web.tags, siteTerms('tag'));
  const landing = existing ? (landingOf(existing.landingId) || chooseLanding(all, cats.names)) : chooseLanding(all, cats.names);
  if (!landing) return { ok: false, alert: { failure_mode: 'F5', code: 'no_blog_page', message: STUDIO_WORDS.noBlog } };

  const warnings = [];
  const missing = [...cats.missing, ...tags.missing];
  if (missing.length) warnings.push(STUDIO_WORDS.termsLeftOff(missing));
  let image = existing?.image || null;
  if (row.featured_image_uri) {
    try {
      const img = await deps.readImage({ tenantId, path: row.featured_image_uri });
      const type = img.contentType || 'image/jpeg';
      const path = mediaPath(img.buffer, type);
      if (path) {
        await deps.saveMedia(pool, siteId, { path, bytes: img.buffer, type });
        image = { src: `/${path}`, alt: String(row.featured_image_alt || row.title || '').slice(0, 300) };
      }
    } catch (e) {
      console.warn(`[studioPosts] ${row.output_id}: the featured image could not be read: ${e.message}`);
      if (!image) warnings.push(STUDIO_WORDS.noPicture);
    }
  }

  let checked = store.checkPost(studioFields(row, { landing, categories: cats.names, tags: tags.names, image, now }), { now });
  if (existing && sameAsSaved(existing, checked, termById)) return answer(existing, { warnings });

  let id = null;
  const base = checked.slug;
  for (let n = 1; n <= 9 && !id; n += 1) {
    const fields = n === 1 ? checked : { ...checked, slug: `${base.slice(0, 155)}-${n}` };
    try {
      id = await store.savePost(pool, siteId, fields, { postId: existing ? existing.postId : null, by: STUDIO_WRITER, source: STUDIO_SOURCE, sourceRef: outputRef });
      checked = fields;
    } catch (e) {
      if (e.code === 'ADDRESS_TAKEN' && n < 9) continue;
      throw e;
    }
  }
  return answer({ postId: id, landingId: landing.landingId, slug: checked.slug, publishedAt: checked.publishedAt }, { written: true, warnings });
}

/**
 * WRITE AHEAD: every approved, unpublished planned blog post of the next AHEAD_DAYS on a Website Studio site
 * becomes (or stays) a scheduled Studio post; one of ours whose draft is no longer approved goes back to a draft
 * before its date. @returns {Promise<{ written, unchanged, unscheduled, refused, notes }>}
 */
export async function syncPlannedStudioPosts(pool, { now = new Date(), log = () => {}, deps = {} } = {}) {
  const out = { written: 0, unchanged: 0, unscheduled: 0, refused: 0, notes: [] };
  const load = deps.loadPublishable || (await import('../contentAgent/publisher.js')).loadPublishable;
  const pick = deps.pickSite || (await import('../contentAgent/publisher.js')).pickPrimarySite;
  const guard = deps.guard || (await import('../team/guardrails.js')).guardBeforePublish;
  const write = deps.write || writeStudioPost;
  const r = await pool.request().input('now', sql.DateTimeOffset, now).input('days', sql.Int, AHEAD_DAYS)
    .query(`SELECT i.tenant_id, i.item_id, i.output_id, i.planned_at
              FROM arion.content_plan_item i
              JOIN arion.content_agent_output o ON o.tenant_id = i.tenant_id AND o.output_id = i.output_id
             WHERE i.status = 'drafted' AND i.content_type = 'blog_post' AND i.published_at IS NULL
               AND i.planned_at > @now AND i.planned_at <= DATEADD(DAY, @days, @now)
               AND o.review_status IN ('approved','edited') AND o.approved_at IS NOT NULL AND o.published_at IS NULL
               AND EXISTS (SELECT 1 FROM arion.site s WHERE s.tenant_id = i.tenant_id AND s.publish_mode = N'static')
             ORDER BY i.planned_at`);
  for (const x of r.recordset || []) {
    const tenantId = String(x.tenant_id);
    try {
      const row = await load(pool, tenantId, String(x.output_id));
      const site = await pick(pool, tenantId, row.site_id);
      if (!site || !isStudioSite(site)) continue;
      const g = await guard({ tenantId, content: { title: row.title || '', meta: row.meta_description || '', body: articleHtmlOf(row) }, extra: { audience: 'public' } });
      if (!g.ok) { out.refused += 1; log(`planned post ${x.item_id} not written ahead: ${g.reason}`); continue; }
      const w = await write(pool, { tenantId, site, row, now });
      if (!w.ok) { out.refused += 1; log(`planned post ${x.item_id} not written ahead: ${w.alert?.code}`); continue; }
      if (w.written) out.written += 1; else out.unchanged += 1;
    } catch (e) {
      out.refused += 1;
      out.notes.push(`planned post ${x.item_id}: ${e.message}`);
    }
  }
  // Ours, not live yet, whose draft is no longer approved or whose row was removed: back to a draft.
  const gone = await pool.request().input('now', sql.DateTimeOffset, now).input('by', sql.NVarChar(200), STUDIO_WRITER)
    .query(`UPDATE sp SET sp.status = N'draft', sp.updated_at = SYSDATETIMEOFFSET()
              OUTPUT inserted.post_id
              FROM arion.site_post sp
              JOIN arion.site s ON s.site_id = sp.site_id
              LEFT JOIN arion.content_agent_output o ON o.tenant_id = s.tenant_id AND o.output_id = TRY_CONVERT(UNIQUEIDENTIFIER, sp.source_ref)
              LEFT JOIN arion.content_plan_item i ON i.tenant_id = o.tenant_id AND i.item_id = o.plan_item_id
             WHERE sp.source = N'arion' AND sp.status = N'published' AND sp.trashed_at IS NULL AND sp.updated_by = @by
               AND sp.published_at > @now
               AND (o.output_id IS NULL OR o.review_status NOT IN ('approved','edited') OR i.status = 'removed')`);
  out.unscheduled = gone.recordset?.length || 0;
  return out;
}

/**
 * Our Studio posts a live publish now carries: their draft and plan row say published (with the address).
 * @returns {Promise<number>} how many were marked
 */
export async function markCoveredStudioPosts(pool, { now = new Date(), log = () => {} } = {}) {
  const r = await pool.request().input('now', sql.DateTimeOffset, now)
    .query(`SELECT sp.post_id, sp.slug, sp.published_at, l.slug AS landing_slug, s.site_id, s.domain, s.wp_admin_url, o.tenant_id, o.output_id, o.plan_item_id
              FROM arion.site_post sp
              JOIN arion.site s ON s.site_id = sp.site_id
              JOIN arion.site_post_landing l ON l.landing_id = sp.landing_id
              JOIN arion.content_agent_output o ON o.tenant_id = s.tenant_id AND o.output_id = TRY_CONVERT(UNIQUEIDENTIFIER, sp.source_ref)
             OUTER APPLY (SELECT TOP 1 rr.started_at FROM arion.site_publish_release rr
                           WHERE rr.site_id = sp.site_id AND rr.env = N'production' AND rr.status = N'live' ORDER BY rr.version DESC) lr
             WHERE sp.source = N'arion' AND sp.status = N'published' AND sp.trashed_at IS NULL
               AND sp.published_at <= @now AND o.published_at IS NULL
               AND lr.started_at IS NOT NULL AND lr.started_at >= sp.published_at`);
  let n = 0;
  for (const x of r.recordset || []) {
    const tenantId = String(x.tenant_id);
    const url = studioPostUrl({ domain: x.domain, wp_admin_url: x.wp_admin_url }, x.landing_slug, x.slug);
    const u = await pool.request().input('t', U, tenantId).input('id', U, x.output_id)
      .query(`UPDATE arion.content_agent_output SET published_at = SYSDATETIMEOFFSET()
               WHERE tenant_id = @t AND output_id = @id AND review_status IN ('approved','edited') AND approved_at IS NOT NULL AND published_at IS NULL`);
    if (u.rowsAffected?.[0] !== 1) continue;
    if (x.plan_item_id) await markPublished(pool, { tenantId, itemId: String(x.plan_item_id), wordpressPostId: null, url });
    n += 1;
    log(`ARION post ${x.post_id} is on the live website: draft ${x.output_id} marked published (${url})`);
  }
  return n;
}

export default { STUDIO_SOURCE, STUDIO_WRITER, STUDIO_WORDS, AHEAD_DAYS, chooseLanding, plannedNames, studioFields, sameAsSaved, scheduledOn, writeStudioPost, syncPlannedStudioPosts, markCoveredStudioPosts };
