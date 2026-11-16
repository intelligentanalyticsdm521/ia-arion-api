// lib/sitePosts/handoffDraft.js - Website Studio > Posts' half of the AI hand-off door (16 Nov 2026).
//
// Approved by Brandon 16 Nov 2026 (walks/MOCKUP_AI_HANDOFF_BATCHES_2026-11-16.html, question 1: blog posts land
// in Website Studio > Posts as DRAFTS). LUMEN's door (services/drafts/handoff.js) calls these through the
// product service door (routes/internal/argusActions.js, PLATFORM_INTERNAL_TOKEN):
//   website.blog_homes  { }                         -> data.sites [{ siteId, name, domain, hasBlog }]
//   website.blog_draft  { siteId, title, text }     -> data { postId, siteId, landingId }
// A blog post is saved with status DRAFT on the website's first blog landing page (store.js savePost, the
// same save Website Studio > Posts uses; source 'platform' with source_ref 'handoff:<key>', so no migration:
// arion.site_post's CHECK allows platform and wordpress only); nothing is published. Pinned to the business:
// a site that is not the business's is refused. The text arrives as plain words (paragraphs split on blank
// lines) and is kept as cleaned HTML by store.js.
import sql from 'mssql';
import { getServicesPool } from '../../db/servicesPool.js';
import * as S from './store.js';

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const refuse = (status, error, summary, data = null) => ({ status, ok: false, error, summary, links: [], undo: null, data });
const done = (summary, data, links = []) => ({ status: 200, ok: true, summary, links, undo: null, data });

export const handoffDeps = { getServicesPool, store: S };

/** The source_ref a hand-off draft keeps (its idempotency key). PURE. */
export const refOf = (key) => `handoff:${String(key)}`.slice(0, 100);

/** Plain words as paragraphs (a line break inside a paragraph kept). PURE. */
export function textToHtml(text) {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return String(text || '').replace(/\r\n/g, '\n').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
    .map((p) => (/^#{1,3}\s/.test(p) ? `<h2>${esc(p.replace(/^#{1,3}\s+/, ''))}</h2>` : `<p>${esc(p).replace(/\n/g, '<br>')}</p>`)).join('\n');
}

async function sitesOf(pool, tenantId) {
  const r = await pool.request().input('t', sql.UniqueIdentifier, tenantId).query(`
    SELECT s.site_id, s.domain, s.created_at,
           (SELECT TOP 1 l.landing_id FROM arion.site_post_landing l WHERE l.site_id = s.site_id AND l.kind = 'blog' ORDER BY l.created_at) AS blog_landing
      FROM arion.site s WHERE s.tenant_id = @t ORDER BY s.created_at ASC`);
  return r.recordset || [];
}

/** website.blog_homes: the business's websites, each with whether it has a blog page. */
export async function blogHomes(b) {
  const pool = await handoffDeps.getServicesPool();
  const rows = await sitesOf(pool, b.tenantId);
  const sites = rows.map((x) => ({ siteId: String(x.site_id).toLowerCase(), name: x.domain || 'Your website', domain: x.domain || null, hasBlog: !!x.blog_landing }));
  return done(sites.length ? `${sites.length} website${sites.length === 1 ? '' : 's'}.` : 'No website yet.', { sites });
}

/** website.blog_draft: one blog post saved as a DRAFT on the business's website. */
export async function blogDraft(b) {
  const input = b.input || {};
  const siteId = String(input.siteId || '').toLowerCase();
  if (!GUID.test(siteId)) return refuse(400, 'bad_site', 'Which website? Use one draft_homes lists.');
  const title = String(input.title || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const text = String(input.text || '').trim();
  if (!title || !text) return refuse(400, 'bad_post', 'A blog post needs a title and its text.');
  const pool = await handoffDeps.getServicesPool();
  const site = (await sitesOf(pool, b.tenantId)).find((x) => String(x.site_id).toLowerCase() === siteId);
  if (!site) return refuse(404, 'site_not_found', 'That website is not on this business, so the blog post was not saved.');
  if (!site.blog_landing) return refuse(409, 'no_blog_page', 'That website has no blog page yet. Set one up in Website Studio > Posts (New landing page), then save the post again.');
  // The same idempotency the doors keep: one key, one post (a repeat answers the post already saved).
  if (b.key) {
    const seen = await pool.request().input('siteId', sql.UniqueIdentifier, siteId).input('ref', sql.NVarChar(100), refOf(b.key))
      .query("SELECT TOP 1 post_id FROM arion.site_post WHERE site_id = @siteId AND source = N'platform' AND source_ref = @ref");
    if (seen.recordset?.[0]) return done('Already saved as a draft.', { postId: String(seen.recordset[0].post_id).toLowerCase(), siteId, landingId: String(site.blog_landing).toLowerCase() });
  }
  let post;
  try {
    post = handoffDeps.store.checkPost({ title, landingId: String(site.blog_landing), status: 'draft', bodyHtml: textToHtml(text) });
  } catch (e) {
    return refuse(400, e?.code ? String(e.code).toLowerCase() : 'bad_post', e?.message || 'That post could not be read.');
  }
  post.status = 'draft';
  post.publishedAt = null;
  try {
    const postId = await handoffDeps.store.savePost(pool, siteId, post, { by: b.actor?.allowedBy || b.actor?.ownerEmail || null, source: 'platform', sourceRef: b.key ? refOf(b.key) : null });
    return done(`Saved "${title}" as a draft in Website Studio > Posts. Nothing is published.`, { postId: String(postId).toLowerCase(), siteId, landingId: String(site.blog_landing).toLowerCase() },
      [{ label: 'Open Website Studio > Posts', href: '/app/services/arion_website_posts' }]);
  } catch (e) {
    if (e?.code === 'ADDRESS_TAKEN') {
      post.slug = `${post.slug}-${Date.now().toString(36)}`.slice(0, 160);
      const postId = await handoffDeps.store.savePost(pool, siteId, post, { by: b.actor?.ownerEmail || null, source: 'platform', sourceRef: b.key ? refOf(b.key) : null });
      return done(`Saved "${title}" as a draft in Website Studio > Posts. Nothing is published.`, { postId: String(postId).toLowerCase(), siteId, landingId: String(site.blog_landing).toLowerCase() });
    }
    throw e;
  }
}

export const BLOG_ACTIONS = Object.freeze({ 'website.blog_homes': blogHomes, 'website.blog_draft': blogDraft });

/** Run one of the blog hand-off actions, or null when the name is not one. */
export async function runBlogAction(name, b) {
  const fn = BLOG_ACTIONS[name];
  return fn ? fn(b) : null;
}
