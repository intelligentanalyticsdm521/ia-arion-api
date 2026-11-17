/**
 * /arion/plugin/* — cross-product plugin proxy endpoints.
 *
 * LUMEN-API (and any other product) calls these endpoints to talk to the
 * IA WordPress plugin without needing to know about per-site tokens. ARION
 * already owns the arion.site table and the X-Arion-Site-Token outbound
 * client, so we route plugin calls through here.
 *
 * Auth: same as the rest of /arion/* — bearer token + tenant header + the
 * caller must have ARION access for this business.
 */
import { Router } from 'express';
import sql from 'mssql';
import { getServicesPool } from '../../db/servicesPool.js';

import { resolveSiteHost, isLoopbackHost } from '../../lib/pluginClient.js';
import { composePostFromHtml } from '../../lib/websiteBuilder/postComposer.js';
import { isStudioSite, pickNewsletterSite, postToStudioSite } from '../../lib/sitePosts/newsletterPost.js';

const router = Router();

/**
 * Pick the primary site for a tenant — newest non-archived site that has
 * either a domain or wp_admin_url configured. Returns null if none.
 */
export async function pickPrimarySite(pool, tenantId, explicitSiteId) {
  if (explicitSiteId) {
    const r = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, explicitSiteId)
      .query('SELECT TOP 1 * FROM arion.site WHERE tenant_id=@tenantId AND site_id=@siteId');
    return r.recordset[0] || null;
  }
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .query(`SELECT TOP 1 *
            FROM arion.site
            WHERE tenant_id = @tenantId
              AND (domain IS NOT NULL OR wp_admin_url IS NOT NULL)
            ORDER BY created_at DESC`);
  return r.recordset[0] || null;
}

/* ==========================================================================
 * DELETED 2026-09-09 (ARION pack 2, D-ARION-C): POST /publish-newsletter.
 *
 * It forwarded to the IA plugin's `/publish-newsletter` route, and the plugin
 * has never registered such a route - `grep register_rest_route` across
 * intelligent-analytics.php and includes/ finds no such path in any version.
 * So publishing a newsletter to WordPress from the Portal answered
 * `plugin_call_failed` on the first real call and has never once worked
 * (GAP_ANALYSIS_2026-09-08, ARION). Keeping a proxy to nothing meant the
 * failure looked like a website problem instead of a missing feature.
 *
 * WRITING A POST NOW HAS A REAL HOME: ARION -> Website -> Pages -> New post
 * composes a blog post in the same section editor as a page, through the
 * plugin routes that do exist (POST /pages with type=post, then the section
 * save and the page-settings sheet for its categories, tags and picture).
 *
 * SETTLED 2026-09-09 (D-82). The two callers left over have been moved onto
 * the post path, because publishing an article to the website IS a live
 * feature - the Portal offers it on SPARK -> Newsletter Studio with a button
 * and a paragraph explaining it - and a live feature does not get to stay
 * broken because the mechanism under it moved:
 *
 *   - LUMEN-API `/newsletters/:id/publish` now calls POST /arion/plugin/posts
 *     below, and treats a refusal as a refusal instead of answering 200 with
 *     the failure tucked into a `wp_status` field.
 *   - `lib/contentAgent/publisher.js` posted to the same never-registered
 *     plugin route; it now composes through the same path.
 * ======================================================================== */

/**
 * GET /arion/plugin/posts?category=Newsletter&limit=50
 * Returns recent WordPress posts from the tenant's primary site so SPARK
 * Newsletter Studio can offer an "Import from ARION" flow.
 *
 * 2026-06-13 fix: the IA plugin never registered a /posts REST route —
 * SPARK's calls 404'd with "rest_no_route" every time. WordPress core
 * already ships /wp-json/wp/v2/posts publicly for published content, no
 * auth needed. We hit that directly, resolve the category by name → id
 * via /wp/v2/categories?search=…, then return a normalized payload that
 * matches the shape SparkNewsletterPage expects.
 */
async function wpGet(host, path, query = {}) {
  const qs = new URLSearchParams(query).toString();
  // The dev stack's WordPress answers on plain http at a loopback host (lib/pluginClient.js isLoopbackHost:
  // presence-gated, so a typo'd client domain never drops to cleartext). Found 22 Oct 2026 clicking Newsletter
  // Studio's "From a website post" on dev: the list always asked https and answered "fetch failed".
  const url = `${isLoopbackHost(host) ? 'http' : 'https'}://${host}/wp-json/wp/v2${path}${qs ? '?' + qs : ''}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const r = await fetch(url, { headers: { Accept: 'application/json' }, signal: ctrl.signal });
    const body = await r.text();
    let data = null;
    try { data = body ? JSON.parse(body) : null; } catch { /* not JSON */ }
    return { ok: r.ok, status: r.status, data, errorText: !r.ok ? (data?.message || body || '').slice(0, 300) : null };
  } catch (e) {
    return { ok: false, status: 0, data: null, errorText: e.message };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * GET /arion/plugin/posts/:postId
 *
 * One post, WITH its rendered body.
 *
 * The list endpoint above deliberately returns only a 300-character excerpt:
 * pulling full HTML for fifty posts to draw a picker is wasteful, and most of
 * it is thrown away. But importing a newsletter needs the actual article, and
 * until now nothing could reach it — the Newsletter Studio's import recorded a
 * title and a link and had no way to mail what the post said.
 *
 * Answers { post_id, title, content_html, excerpt, post_url, published_at }.
 */
router.get('/posts/:postId', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const postId = parseInt(req.params.postId, 10);
  if (!Number.isFinite(postId)) return res.status(400).json({ error: 'bad_post_id' });
  try {
    const pool = await getServicesPool();
    const site = await pickPrimarySite(pool, tenantId, req.query.site_id || null);
    if (!site) {
      return res.status(404).json({
        error: 'no_arion_site',
        message: 'No ARION-managed WordPress site found for this business.',
      });
    }
    const host = resolveSiteHost(site);
    if (!host) {
      return res.status(404).json({
        error: 'no_site_host',
        message: 'Site row has no domain or wp_admin_url configured.',
      });
    }

    const r = await wpGet(host, `/posts/${postId}`, {});
    if (!r.ok) {
      return res.status(r.status === 404 ? 404 : 502).json({
        error: r.status === 404 ? 'post_not_found' : 'wp_fetch_failed',
        plugin_status: r.status === 404 ? undefined : 'error',
        details: r.errorText,
      });
    }
    const p = r.data || {};
    return res.json({
      ok: true,
      site_id: site.site_id,
      post: {
        post_id: p.id,
        title: (p.title?.rendered || '').replace(/<[^>]+>/g, '').trim(),
        // The body, as WordPress renders it. Kept verbatim — the caller decides
        // how to make it email-safe, because that transformation depends on
        // where it is going and doing it here would lose the original.
        content_html: p.content?.rendered || '',
        excerpt: (p.excerpt?.rendered || '').replace(/<[^>]+>/g, '').trim(),
        post_url: p.link,
        published_at: p.date_gmt ? p.date_gmt + 'Z' : p.date,
      },
    });
  } catch (err) {
    console.error('[arion/plugin/posts/:postId]', err);
    res.status(500).json({ error: 'internal_error', message: err.message });
  }
});

router.get('/posts', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  // 2026-06-13: per-tenant taxonomy override. Default is `both` taxonomies
  // (category OR tag) matching the term "newsletter". Caller can pass:
  //   - taxonomy_type=category|tag|both (default 'both')
  //   - taxonomy_value=<term>           (default 'newsletter')
  //   - Legacy: ?category=X is kept for backward compat. If provided we
  //     treat it as taxonomy_type=both, taxonomy_value=X.
  const legacyCategory = (req.query.category || '').toString().trim();
  const taxonomyType  = (req.query.taxonomy_type || (legacyCategory ? 'both' : 'both')).toString().toLowerCase();
  const taxonomyValue = (req.query.taxonomy_value || legacyCategory || 'newsletter').toString().trim();
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 50));
  try {
    const pool = await getServicesPool();
    const site = await pickPrimarySite(pool, tenantId, req.query.site_id || null);
    if (!site) {
      return res.status(404).json({
        error: 'no_arion_site',
        message: 'No ARION-managed WordPress site found for this business.',
      });
    }
    const host = resolveSiteHost(site);
    if (!host) {
      return res.status(404).json({
        error: 'no_site_host',
        message: 'Site row has no domain or wp_admin_url configured.',
      });
    }

    // Resolve the taxonomy term against WP. Type controls which side(s) of
    // the taxonomy we query — caller-configured per tenant.
    let categoryId = null;
    let tagId = null;
    if (taxonomyValue) {
      const wanted = taxonomyValue.toLowerCase();
      const pickMatch = (list) => list?.find(x => String(x.slug || '').toLowerCase() === wanted)
                              || list?.find(x => String(x.name || '').toLowerCase() === wanted)
                              || list?.find(x => x.count > 0)
                              || list?.[0];

      const tasks = [];
      if (taxonomyType === 'category' || taxonomyType === 'both') {
        tasks.push(wpGet(host, '/categories', { search: taxonomyValue, per_page: '10' }).then(r => ({ kind: 'cat', r })));
      }
      if (taxonomyType === 'tag' || taxonomyType === 'both') {
        tasks.push(wpGet(host, '/tags', { search: taxonomyValue, per_page: '10' }).then(r => ({ kind: 'tag', r })));
      }
      const taskResults = await Promise.all(tasks);
      const failures = taskResults.filter(t => !t.r.ok);
      if (failures.length === taskResults.length && taskResults.length > 0) {
        return res.status(502).json({
          error: 'wp_taxonomy_failed',
          plugin_status: failures[0].r.status === 404 ? 'wp_rest_disabled' : 'error',
          details: failures[0].r.errorText,
        });
      }
      for (const t of taskResults) {
        if (!t.r.ok) continue;
        if (t.kind === 'cat') categoryId = pickMatch(t.r.data)?.id || null;
        if (t.kind === 'tag') tagId = pickMatch(t.r.data)?.id || null;
      }
    }

    // Build a single combined post list. Run each filter as its own query and
    // dedupe by post id. If neither taxonomy matched, fall through to recent
    // posts (no filter) so the modal isn't empty for a brand-new tenant.
    const baseQuery = { per_page: String(limit), status: 'publish', orderby: 'date', order: 'desc' };
    const queries = [];
    if (categoryId) queries.push({ ...baseQuery, categories: String(categoryId) });
    if (tagId)      queries.push({ ...baseQuery, tags: String(tagId) });
    if (queries.length === 0) queries.push(baseQuery);

    const results = await Promise.all(queries.map(q => wpGet(host, '/posts', q)));
    const firstError = results.find(r => !r.ok);
    if (firstError && results.every(r => !r.ok)) {
      return res.status(502).json({
        error: 'wp_posts_failed',
        plugin_status: firstError.status === 404 ? 'wp_rest_disabled' : 'error',
        details: firstError.errorText,
      });
    }
    const merged = new Map();
    for (const r of results) {
      if (!r.ok) continue;
      for (const p of (r.data || [])) {
        if (!merged.has(p.id)) merged.set(p.id, p);
      }
    }
    const postsRes = { ok: true, data: Array.from(merged.values()).slice(0, limit) };

    // Normalize to the shape SparkNewsletterPage expects
    const posts = (postsRes.data || []).map(p => ({
      post_id: p.id,
      title: (p.title?.rendered || '').replace(/<[^>]+>/g, '').trim(),
      excerpt: (p.excerpt?.rendered || '').replace(/<[^>]+>/g, '').trim().slice(0, 300),
      post_url: p.link,
      published_at: p.date_gmt ? p.date_gmt + 'Z' : p.date,
      categories: Array.isArray(p.categories) ? p.categories : [],
      issue_number: null,
      edition_date: null,
      from_spark: false,
    }));

    return res.json({
      ok: true,
      site_id: site.site_id,
      posts,
      count: posts.length,
    });
  } catch (err) {
    console.error('[arion/plugin/posts]', err);
    res.status(500).json({ error: 'internal_error', message: err.message });
  }
});

/**
 * POST /arion/plugin/posts — write one article to the tenant's website as a
 * live blog post.
 *
 * D-82 (2026-09-09). This is what SPARK's "Publish to site" button needed and
 * never had. The proxy it used to call forwarded to a plugin route that has
 * never existed in any version, so the button has never once worked; the
 * gravestone above says the rest.
 *
 * GET lists the posts on the site (the Newsletter Studio's import). POST puts
 * one there. Both live here because this is the surface another product calls
 * when it does not want to know about per-site tokens — the WRITE itself goes
 * through exactly the plugin routes the Portal's own "New post" uses, which
 * is the one mechanism (lib/websiteBuilder/postComposer.js).
 *
 * Body: { title, content_html, excerpt?, categories?: string[], site_id?, post_id? }
 * Answers 201 with { ok, post_id, post_url, warning? }, or a real error
 * status — never a 200 carrying a failure in a field. With `post_id` (the id
 * a previous call answered) the same post is rewritten and the answer is 200
 * — a newsletter published twice is one post, not two (register
 * spark-newsletter-republish-creates-a-second-post, 2026-09-25).
 */
/**
 * Write a newsletter (or any article) to the business's website: the post
 * this business's primary site holds, made or rewritten in place.
 *
 * ONE door for both callers: the Portal's Publish to site (POST /posts below,
 * as the signed-in owner) and the newsletter scheduler (POST
 * /internal/newsletter-post, server to server, at the scheduled time).
 *
 * Every newsletter post carries a category AND a tag (Brandon 28 Oct 2026:
 * "tags and categories are crucial"). They are the business's own: Newsletter
 * settings' Category and Tag (LUMEN lumen.newsletter_settings, sent by the
 * caller as categories / tags), which go on every newsletter post. Only when
 * the caller names none does a post get "Newsletter" (the settings' default).
 */
export const NEWSLETTER_TERMS = ['Newsletter'];

/** The terms that land: the caller's (trimmed, once each), else NEWSLETTER_TERMS. PURE. */
export function newsletterTerms(list) {
  const own = [...new Set((Array.isArray(list) ? list : []).map((x) => String(x ?? '').trim()).filter(Boolean))];
  return own.length ? own : [...NEWSLETTER_TERMS];
}

/** A draft's address is not public yet (WordPress hands out ?p=ID), so a draft
 *  with an address of its own answers the address it WILL have once published:
 *  the site and the address picked. A published post answers its own permalink. */
export function plannedUrl(site, status, result, slug) {
  const clean = String(slug || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 190);
  if (status !== 'draft' || !clean) return result.postUrl || null;
  const host = resolveSiteHost(site);
  return host ? `https://${String(host).replace(/^https?:\/\//, '').replace(/\/+$/, '')}/${clean}/` : (result.postUrl || null);
}

export async function postToSite(tenantId, b = {}, { getPool = getServicesPool, compose = composePostFromHtml, studio = postToStudioSite } = {}) {
  const title = String(b.title || '').trim();
  const contentHtml = String(b.content_html || '');
  const excerpt = b.excerpt == null ? null : String(b.excerpt);
  const categories = newsletterTerms(b.categories);
  const tags = newsletterTerms(b.tags);
  const existingPostId = Number(b.post_id) || null;
  const status = b.status === 'draft' ? 'draft' : 'publish';
  const slug = b.slug ? String(b.slug) : null;
  if (!title) return { status: 400, body: { error: 'title_required', message: 'Give the article a title first.' } };
  const pool = await getPool();
  // The business's Website Studio site with a Newsletter page first, else the primary site (D-NEWSLETTER-TO-STUDIO-SITE).
  const site = await pickNewsletterSite(pool, tenantId, b.site_id || null, pickPrimarySite);
  if (!site) return { status: 404, body: { error: 'no_arion_site', message: 'This business has no website in ARION yet. Add one in Digital Presence > Website, then post the issue again.' } };
  // A Website Studio site keeps its posts on the platform: the issue goes on its Newsletter page (lib/sitePosts/newsletterPost.js).
  if (isStudioSite(site)) {
    return studio(pool, site, { title, contentHtml, excerpt, categories, tags, status, slug, sitePostId: b.site_post_id || null, wpPostId: existingPostId, keepPost: b.keep_post === true });
  }
  // keep_post is a Website Studio post's (Newsletter from a post): a WordPress site has none to keep.
  if (b.keep_post === true) return { status: 400, body: { error: 'keep_post_studio_only', message: 'This issue was written as a post on a website built in Website Studio, and that website is not the one picked.' } };
  const result = await compose({ site, title, contentHtml, excerpt, categories, tags, existingPostId, status, slug });
  if (!result.ok) {
    // 400 when WE refused it (an empty article, no title) — the caller can
    // fix that. 502 when the WEBSITE refused it, including a body refused
    // after the post was made: a `post_id` in that answer is the draft left
    // behind, which is the difference between "try again" and "go and tidy
    // up first".
    const ourFault = (result.step === 'body' && !result.postId)
      || result.step === 'title' || result.step === 'site';
    const status = result.step === 'site' ? 404 : (ourFault ? 400 : 502);
    return { status, body: { error: 'publish_failed', step: result.step, post_id: result.postId || null, message: result.message } };
  }
  return {
    status: result.updated ? 200 : 201,
    body: { ok: true, site_id: site.site_id, post_id: result.postId, post_url: plannedUrl(site, status, result, slug), status, updated: !!result.updated, warning: result.warning || null, categories, tags },
  };
}

router.post('/posts', async (req, res) => {
  try {
    const out = await postToSite(req.tenant.tenantId, req.body || {});
    return res.status(out.status).json(out.body);
  } catch (err) {
    console.error('[arion/plugin/posts:create]', err);
    res.status(500).json({ error: 'internal_error', message: err.message });
  }
});

export default router;
