// lib/contentPlan/sitePosts.js — the business's OWN website posts, as ARION's
// memory reads them (SCOPE_AGENT_KNOWLEDGE_AND_LEARNING 3.2, "ALREADY COVERED").
//
// A business usually has years of posts written before ARION. Without them the
// plan and the drafts repeat what the site already says, and an internal link
// can only be guessed (a guessed address is a broken link on a client's site).
// So the primary ARION site's posts are read:
//
//   published  the site's public WordPress posts list, which needs no token:
//              /wp-json/wp/v2/posts?per_page=100&page=N&status=publish
//                &_fields=id,date_gmt,title,link,categories,tags   (paged)
//              and the category and tag names the same way
//              (/wp-json/wp/v2/categories, /wp-json/wp/v2/tags)
//   scheduled  the IA plugin's own page list (pageClient fetchPages, the site
//              token), posts whose status is 'future'. The public list never
//              shows a scheduled post.
//
// CACHED PER BUSINESS FOR AN HOUR (in this process). A read that failed is not
// cached, and never reads as "the site has no posts": the answer says
// { ok: false } and the caller writes without the list (and says so).
//
// Generic for every business: nothing here knows any one site's categories.

import { pickPrimarySite } from '../contentAgent/publisher.js';
import { resolveSiteBaseUrl } from '../pluginClient.js';
import { fetchPages } from '../websiteBuilder/pageClient.js';
import { readAll as readStudioPosts } from '../sitePosts/store.js';
import { isStudioSite, studioPostUrl } from '../sitePosts/newsletterPost.js';

export const CACHE_TTL_MS = 60 * 60 * 1000;
export const MAX_PAGES = 10;            // 1,000 posts is plenty of memory
export const PER_PAGE = 100;
const TIMEOUT_MS = 15_000;

const _cache = new Map(); // TENANT -> { at, answer }

/** For tests. */
export function _resetSitePostsCache() { _cache.clear(); }

const decode = (s) => String(s || '')
  .replace(/<[^>]*>/g, '')
  .replace(/&#8217;|&#039;|&rsquo;/g, "'")
  .replace(/&#8220;|&#8221;|&quot;|&ldquo;|&rdquo;/g, '"')
  .replace(/&#8211;|&ndash;/g, '-')
  .replace(/&#8212;|&mdash;/g, '-')
  .replace(/&amp;/g, '&')
  .replace(/&nbsp;/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

/** WordPress's date_gmt ('2026-10-01T14:00:00', no zone) as an ISO instant. PURE. */
export function gmtIso(v) {
  const s = String(v || '').trim();
  if (!s) return null;
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** A real address on this site, or null (never a guessed one). PURE. */
export function realUrl(v, base) {
  const s = String(v || '').trim();
  if (!/^https?:\/\//i.test(s)) return null;
  if (base) {
    try {
      if (new URL(s).host.replace(/^www\./, '') !== new URL(base).host.replace(/^www\./, '')) return null;
    } catch { return null; }
  }
  return s;
}

async function getJson(fetchImpl, url) {
  const res = await fetchImpl(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res || !res.ok) {
    const err = new Error(`HTTP ${res?.status} from ${url.split('?')[0]}`);
    err.status = res?.status;
    throw err;
  }
  const total = Number(res.headers?.get?.('x-wp-totalpages')) || null;
  return { body: await res.json(), totalPages: total };
}

/** Every page of a WordPress list, up to MAX_PAGES. */
async function allPages(fetchImpl, base, path, fields) {
  const out = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const sep = path.includes('?') ? '&' : '?';
    let got;
    try {
      got = await getJson(fetchImpl, `${base}/wp-json/wp/v2/${path}${sep}per_page=${PER_PAGE}&page=${page}&_fields=${fields}`);
    } catch (err) {
      // WordPress answers 400 for a page past the end: that is the end, not a failure.
      if (page > 1 && err.status === 400) break;
      throw err;
    }
    const rows = Array.isArray(got.body) ? got.body : [];
    out.push(...rows);
    if (rows.length < PER_PAGE) break;
    if (got.totalPages && page >= got.totalPages) break;
  }
  return out;
}

/**
 * A Website Studio site's posts (lib/sitePosts/store.js readAll) in this file's shape, newest first: published ones
 * already out are 'publish', published ones dated ahead are 'future'; drafts and the trash are left out. PURE.
 */
export function studioPostsOf(all, site, now = Date.now()) {
  const terms = new Map((all?.terms || []).map((t) => [String(t.termId).toLowerCase(), t]));
  const landing = new Map((all?.landings || []).map((l) => [String(l.landingId).toLowerCase(), l.slug]));
  const names = (ids, kind) => (ids || []).map((i) => terms.get(String(i).toLowerCase())).filter((t) => t && t.kind === kind).map((t) => decode(t.name).replace(/[‘’]/g, "'"));
  return (all?.posts || [])
    .filter((p) => p && !p.trashed && p.status === 'published' && p.publishedAt && decode(p.title))
    .map((p) => {
      const date = new Date(p.publishedAt).toISOString();
      return {
        id: null,
        date,
        title: decode(p.title),
        url: studioPostUrl(site, landing.get(String(p.landingId).toLowerCase()), p.slug),
        categories: names(p.termIds, 'category'),
        tags: names(p.termIds, 'tag'),
        status: Date.parse(date) > now ? 'future' : 'publish',
      };
    })
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
}

/**
 * The site's posts, newest first.
 * @returns {Promise<{ ok: true, site: string|null, posts: Array<{ id, date, title, url, categories: string[], tags: string[], status }> }
 *                 | { ok: false, error: string }>}
 */
export async function readSitePosts(pool, tenantId, deps = {}) {
  const T = String(tenantId || '').toUpperCase();
  const now = (deps.now || Date.now)();
  const hit = _cache.get(T);
  if (hit && now - hit.at < CACHE_TTL_MS && !deps.noCache) return hit.answer;

  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const pickSite = deps.pickSite || pickPrimarySite;
  const listPlugin = deps.fetchPages || fetchPages;

  let site;
  try { site = await pickSite(pool, tenantId); } catch (err) {
    console.warn(`[site-posts] ${tenantId}: the website could not be looked up: ${err.message}`);
    return { ok: false, error: 'site_lookup_failed' };
  }
  if (!site) {
    const answer = { ok: true, site: null, posts: [] };
    _cache.set(T, { at: now, answer });
    return answer;
  }
  // A Website Studio site keeps its posts in arion.site_post; its WordPress API answers 404 (D-ARION-TOPIC-REPEAT-
  // BLIND-STUDIO, 9 Dec 2026: IA's "Quantum ... One Year Later" was planned 10 weeks after "Quantum Computing
  // Revisited" went out, because the 90-day check read nothing from the site).
  if (isStudioSite(site)) {
    let all;
    try { all = await (deps.readStudio || readStudioPosts)(pool, site.site_id); } catch (err) {
      console.warn(`[site-posts] ${tenantId}: the Studio site's posts could not be read: ${err.message}`);
      return { ok: false, error: 'site_posts_unreadable' };
    }
    const answer = { ok: true, site: site.domain || null, posts: studioPostsOf(all, site, now) };
    _cache.set(T, { at: now, answer });
    return answer;
  }

  const base = resolveSiteBaseUrl(site);
  if (!base) return { ok: false, error: 'no_site_address' };

  let raw;
  let cats;
  let tags;
  try {
    raw = await allPages(fetchImpl, base, 'posts?status=publish', 'id,date_gmt,title,link,categories,tags');
    [cats, tags] = await Promise.all([
      allPages(fetchImpl, base, 'categories', 'id,name').catch(() => []),
      allPages(fetchImpl, base, 'tags', 'id,name').catch(() => []),
    ]);
  } catch (err) {
    console.warn(`[site-posts] ${tenantId}: the website's posts could not be read: ${err.message}`);
    return { ok: false, error: 'site_posts_unreadable' };
  }
  const catName = new Map(cats.map((c) => [Number(c.id), decode(c.name)]));
  const tagName = new Map(tags.map((c) => [Number(c.id), decode(c.name)]));
  const names = (ids, map) => (Array.isArray(ids) ? ids.map((i) => map.get(Number(i))).filter(Boolean) : []);

  const posts = raw.map((p) => ({
    id: Number(p.id) || null,
    date: gmtIso(p.date_gmt),
    title: decode(p.title?.rendered ?? p.title),
    url: realUrl(p.link, base),
    categories: names(p.categories, catName),
    tags: names(p.tags, tagName),
    status: 'publish',
  })).filter((p) => p.title);

  // Scheduled posts: only the plugin sees them. Best effort; the published list stands without them.
  try {
    const listed = await listPlugin(site);
    const rows = listed?.ok && Array.isArray(listed.data?.pages) ? listed.data.pages : [];
    const seen = new Set(posts.map((p) => p.id));
    for (const p of rows) {
      if (String(p.type || '') !== 'post' || String(p.status || '') !== 'future') continue;
      const id = Number(p.page_id) || null;
      if (id && seen.has(id)) continue;
      posts.push({
        id, date: p.date || p.modified || null, title: decode(p.title), url: null,
        categories: [], tags: [], status: 'future',
      });
    }
  } catch (err) {
    console.warn(`[site-posts] ${tenantId}: the scheduled posts could not be read: ${err.message}`);
  }

  posts.sort((a, b) => (Date.parse(b.date || '') || 0) - (Date.parse(a.date || '') || 0));
  const answer = { ok: true, site: site.domain || base, posts };
  _cache.set(T, { at: now, answer });
  return answer;
}

export default { readSitePosts, studioPostsOf, realUrl, CACHE_TTL_MS, _resetSitePostsCache };
