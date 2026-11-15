// lib/sitePosts/wordpressImport.js — bring a WordPress site's published posts,
// with their categories, tags, pictures and dates, onto the platform (piece 5:
// "IA Posts becomes the source"). Read from WordPress's own public posts feed
// (/wp-json/wp/v2/posts with _embed), so it needs no plugin and no password,
// and it never writes to WordPress.
//
// Where it reads: the site's own address. Another address is taken only when
// its host is the site's own, or (dev only, when SITE_POSTS_IMPORT_ALLOW_LOOPBACK
// is set) a loopback host. Never an address someone typed that points inside
// our network.
//
// A post already brought over (same WordPress id) is skipped, so importing
// twice is safe. The site's own pictures are copied onto the platform as they
// come (keepPictures), so leaving WordPress breaks none of them.
//
// Addresses (link audit, 15 Nov 2026: the IA site's 95 posts lived at the
// root, /<post>/, and the platform puts a post at /<landing>/<post>/): every
// post's WordPress address redirects to its new one (deps.redirect, a 301 in
// SEO > Redirects), each author archive to the landing page, categories and
// tags keep their WordPress addresses (deps.ensureTerms makes them with
// WordPress's own slugs), and a link in a post to another post of the site
// points at that post's new address (to a redirected address: where it goes;
// to any other page of the site: the same path on the new site), so no link
// needs a hop and none goes back to WordPress.

import { resolveSiteBaseUrl, resolveSiteHost, isLoopbackHost } from '../pluginClient.js';
import { cleanPostHtml, textOf, slugify } from './html.js';

export const MAX_PAGES = 20; // 100 posts a page: 2,000 posts
const UA = 'IA-ARION-posts-import/1.0';

const fail = (code, message, status = 400) => Object.assign(new Error(message), { code, status });

/** The WordPress address to read from, checked. */
export function importBase(site, address, env = process.env) {
  const own = resolveSiteBaseUrl(site);
  if (!address) {
    if (!own) throw fail('NO_ADDRESS', 'This website has no address to read posts from.');
    return own;
  }
  let u;
  try { u = new URL(String(address).trim()); } catch { throw fail('BAD_ADDRESS', 'That address could not be read. It looks like https://yourwebsite.com'); }
  const host = u.host.toLowerCase();
  const ownHost = String(resolveSiteHost(site) || '').toLowerCase();
  const wwwLess = (h) => h.replace(/^www\./, '');
  if (ownHost && wwwLess(host) === wwwLess(ownHost) && u.protocol === 'https:') return `https://${host}`;
  if (isLoopbackHost(host) && env.SITE_POSTS_IMPORT_ALLOW_LOOPBACK === 'true') return `${u.protocol}//${host}`;
  throw fail('ADDRESS_NOT_ALLOWED', "Posts can be brought over from this website's own address only.");
}

const decode = (s) => textOf(s);
const bareHost = (h) => String(h || '').toLowerCase().replace(/^www\./, '');
/** An address without its last slash ("/" stays "/"), as SEO > Redirects keeps it. */
const barePath = (p) => (String(p).length > 1 ? String(p).replace(/\/+$/, '') : String(p));

/** A WordPress address of the site itself (its host, with or without www) as a path; null for another site or no address. */
export function ownPath(href, base) {
  let u; let b;
  try { b = new URL(base); u = new URL(String(href).replace(/&amp;/g, '&'), b); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || bareHost(u.host) !== bareHost(b.host)) return null;
  return { path: u.pathname || '/', rest: `${u.search}${u.hash}` };
}

/** One WordPress post (with _embed) as our post fields. Pure. `base` (the WordPress site) gives the post's old address. */
export function mapWordPressPost(wp, { landingId, base = null }) {
  const terms = (wp._embedded?.['wp:term'] || []).flat().filter(Boolean);
  const media = wp._embedded?.['wp:featuredmedia']?.[0];
  const author = wp._embedded?.author?.[0]?.name || null;
  const image = media?.source_url && /^https?:\/\//i.test(media.source_url)
    ? { src: media.source_url, alt: decode(media.alt_text || ''), width: media.media_details?.width, height: media.media_details?.height }
    : null;
  const dateGmt = wp.date_gmt ? `${String(wp.date_gmt).replace(/Z$/, '')}Z` : wp.date || null;
  const own = base && wp.link ? ownPath(wp.link, base) : null;
  const authorLink = base && wp._embedded?.author?.[0]?.link ? ownPath(wp._embedded.author[0].link, base) : null;
  return {
    sourceRef: String(wp.id),
    // Where WordPress showed it (its permalink), and its author's archive: both redirect once it moves.
    oldPath: own && own.path !== '/' ? own.path : null,
    authorPath: authorLink && authorLink.path !== '/' ? authorLink.path : null,
    // Categories and tags with WordPress's own addresses (/category/<slug>/ stays the same).
    terms: terms.filter((t) => (t.taxonomy === 'category' && t.slug !== 'uncategorized') || t.taxonomy === 'post_tag')
      .map((t) => ({ kind: t.taxonomy === 'category' ? 'category' : 'tag', name: decode(t.name), slug: slugify(t.slug || t.name, 120) }))
      .filter((t) => t.name && t.slug),
    fields: {
      landingId,
      title: decode(wp.title?.rendered || '') || 'Untitled',
      slug: slugify(wp.slug || wp.title?.rendered || '', 160) || `post-${wp.id}`,
      status: wp.status === 'publish' ? 'published' : 'draft',
      publishedAt: dateGmt,
      excerpt: decode(wp.excerpt?.rendered || '').replace(/\s*\[(?:&hellip;|…|\.\.\.)\]\s*$/, '').slice(0, 1000) || null,
      bodyHtml: cleanPostHtml(wp.content?.rendered || ''),
      image,
      authorName: author,
      categories: terms.filter((t) => t.taxonomy === 'category' && t.slug !== 'uncategorized').map((t) => decode(t.name)),
      tags: terms.filter((t) => t.taxonomy === 'post_tag').map((t) => decode(t.name)),
    },
  };
}

/** Read every published post (newest first), page by page. */
export async function readWordPressPosts(base, { fetchImpl = fetch, timeoutMs = 20_000 } = {}) {
  const out = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let res;
    try {
      res = await fetchImpl(`${base}/wp-json/wp/v2/posts?per_page=100&page=${page}&_embed=1&orderby=date&order=desc`, {
        headers: { Accept: 'application/json', 'User-Agent': UA }, signal: ctrl.signal, redirect: 'follow',
      });
    } catch (e) {
      throw fail('WORDPRESS_UNREACHABLE', `The website at ${base} did not answer (${e.name === 'AbortError' ? 'it took too long' : 'no connection'}).`, 502);
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 400 && page > 1) break; // past the last page
    if (res.status === 404) throw fail('NOT_WORDPRESS', `${base} does not have a WordPress posts feed.`, 502);
    if (!res.ok) throw fail('WORDPRESS_ERROR', `The website at ${base} answered ${res.status}.`, 502);
    const rows = await res.json().catch(() => null);
    if (!Array.isArray(rows)) throw fail('NOT_WORDPRESS', `${base} does not have a WordPress posts feed.`, 502);
    out.push(...rows);
    const pages = Number(res.headers.get('x-wp-totalpages')) || 1;
    if (page >= pages || rows.length === 0) break;
  }
  return out;
}

/** WordPress's own picture service (Jetpack) serves the site's pictures from these. */
const WP_CDN = /^i[0-3]\.wp\.com$/i;

/** Is this picture the WordPress site's own (its host, or WordPress's picture service)? */
export function isOwnPicture(src, base) {
  let u; let b;
  try { u = new URL(src); b = new URL(base); } catch { return false; }
  const bare = (h) => h.toLowerCase().replace(/^www\./, '');
  if (bare(u.hostname) === bare(b.hostname) && u.port === b.port) return u.protocol === b.protocol || u.protocol === 'https:';
  return u.protocol === 'https:' && WP_CDN.test(u.hostname);
}

/**
 * Keep a post's pictures on the platform (copied while WordPress still
 * answers), so leaving WordPress breaks none of them: the featured picture
 * and every picture in the body that is the site's own (or that deps.accept
 * takes). deps: { fetchImage(url)
 * -> {bytes, type} | null, mediaPath(bytes, type), save(path, bytes, type, url) }.
 * A picture that cannot be fetched keeps its address. Returns { fields, kept, missed }.
 */
export async function keepPictures(fields, base, deps) {
  const done = new Map();
  let missed = 0;
  const keep = async (src) => {
    const plain = String(src).replace(/&amp;/g, '&');
    if (!(deps.accept ? deps.accept(plain) : isOwnPicture(plain, base))) return null;
    if (done.has(plain)) return done.get(plain);
    const img = await deps.fetchImage(plain);
    const path = img && deps.mediaPath(img.bytes, img.type);
    if (!path) { missed++; done.set(plain, null); return null; }
    await deps.save(path, img.bytes, img.type, plain);
    done.set(plain, `/${path}`);
    return `/${path}`;
  };
  const out = { ...fields };
  if (out.image?.src) {
    const to = await keep(out.image.src);
    if (to) out.image = { ...out.image, src: to };
  }
  let body = out.bodyHtml || '';
  for (const m of [...body.matchAll(/<img src="([^"]+)"/g)]) {
    const to = await keep(m[1]);
    if (to) body = body.split(`src="${m[1]}"`).join(`src="${to}"`);
  }
  out.bodyHtml = body;
  return { fields: out, kept: [...done.values()].filter(Boolean).length, missed };
}

/**
 * Point a post's links to the site's own pages at their addresses on the new
 * site: a post brought over at its new address, a redirected address where it
 * goes, any other page of the site the same path (no host, so it stays on the
 * new site). WordPress's uploaded files (wp-content) keep their address and are
 * counted (they would go when WordPress goes). Pure. Returns { html, changed, files }.
 */
export function pointOwnLinks(html, base, resolve) {
  let changed = 0;
  let files = 0;
  const out = String(html || '').replace(/<a href="([^"]*)"/g, (whole, href) => {
    if (!href || href.startsWith('#') || /^(mailto|tel):/i.test(href)) return whole;
    const own = ownPath(href, base);
    if (!own) return whole;
    if (/^\/wp-(content|includes)\//.test(own.path)) { files++; return whole; }
    const to = resolve(barePath(own.path));
    const next = to ? (/^https?:/i.test(to) ? to : `${to}${own.rest}`) : `${own.path}${own.rest}`;
    if (next === href.replace(/&amp;/g, '&')) return whole;
    changed++;
    return `<a href="${next.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`;
  });
  return { html: out, changed, files };
}

/**
 * Bring them over. deps: { read(base), existing(siteId) -> Set of WordPress ids
 * already here,
 * takenSlugs(landingId) -> Set, save(fields, sourceRef), and optionally
 * pictures: the keepPictures deps; redirect(from, to) -> true when kept: an old
 * address goes to the new one; ensureTerms([{ kind, name, slug }]): the
 * categories and tags, with WordPress's addresses, made before the posts are
 * saved; siteRedirects: [{ from, to }] the website already has (a link to one
 * of those points where it goes) }. `landingSlug` is the landing page's
 * address (the posts' new home).
 * Returns { found, imported, skipped, renamed, pictures, picturesMissed, redirects, linksPointed, filesLeft }.
 */
export async function importWordPressPosts({ siteId, landingId, landingSlug = null, base }, deps) {
  const rows = await deps.read(base);
  const have = await deps.existing(siteId);
  const taken = await deps.takenSlugs(landingId);
  let skipped = 0;
  let renamed = 0;
  let pictures = 0;
  let picturesMissed = 0;
  let redirects = 0;
  let linksPointed = 0;
  let filesLeft = 0;
  // Oldest first, so a later post that shares an address is the one renamed.
  const todo = [];
  for (const wp of [...rows].reverse()) {
    const m = mapWordPressPost(wp, { landingId, base });
    if (have.has(m.sourceRef)) { skipped++; continue; }
    let slug = m.fields.slug;
    for (let n = 2; taken.has(slug); n++) slug = `${m.fields.slug}-${n}`;
    if (slug !== m.fields.slug) renamed++;
    taken.add(slug);
    todo.push({ ...m, fields: { ...m.fields, slug }, newPath: landingSlug ? `/${landingSlug}/${slug}/` : null });
  }
  // Where each old address goes now: the posts brought over, then the website's own redirects.
  const moved = new Map(todo.filter((t) => t.oldPath && t.newPath).map((t) => [barePath(t.oldPath), t.newPath]));
  const redirected = new Map((deps.siteRedirects || []).map((r) => [barePath(r.from), r.to]));
  const resolve = (path) => moved.get(path) || redirected.get(path) || null;
  if (deps.ensureTerms) {
    const seen = new Map();
    for (const t of todo.flatMap((x) => x.terms || [])) {
      const k = `${t.kind}:${t.name.toLowerCase()}`;
      if (!seen.has(k)) seen.set(k, t);
    }
    if (seen.size) await deps.ensureTerms([...seen.values()]);
  }
  let imported = 0;
  for (const t of todo) {
    let ready = t.fields;
    if (landingSlug) {
      const pointed = pointOwnLinks(ready.bodyHtml, base, resolve);
      ready = { ...ready, bodyHtml: pointed.html };
      linksPointed += pointed.changed;
      filesLeft += pointed.files;
    }
    if (deps.pictures) {
      const k = await keepPictures(ready, base, deps.pictures);
      ready = k.fields;
      pictures += k.kept;
      picturesMissed += k.missed;
    }
    await deps.save(ready, t.sourceRef);
    imported++;
    if (deps.redirect && t.oldPath && t.newPath && barePath(t.oldPath) !== barePath(t.newPath)) {
      if (await deps.redirect(t.oldPath, t.newPath)) redirects++;
    }
  }
  // Each author's WordPress archive goes to the landing page (the platform has no author pages).
  if (deps.redirect && landingSlug) {
    for (const a of new Set(todo.map((t) => t.authorPath).filter(Boolean))) if (await deps.redirect(a, `/${landingSlug}/`)) redirects++;
  }
  return { found: rows.length, imported, skipped, renamed, pictures, picturesMissed, redirects, linksPointed, filesLeft };
}

export default { MAX_PAGES, importBase, ownPath, mapWordPressPost, readWordPressPosts, isOwnPicture, keepPictures, pointOwnLinks, importWordPressPosts };
