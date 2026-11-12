// lib/siteMigration/discover.js — which pages a website has, read three ways:
//
//   plugin     a WordPress site with the IA plugin: the plugin's GET /pages
//              (every page with its Elementor data on request) and GET /menus.
//   wordpress  any WordPress site: its public pages list (/wp-json/wp/v2/pages).
//   html       anything else: its sitemap (robots.txt's Sitemap lines, then
//              /sitemap.xml and /sitemap_index.xml), else the pages its own
//              links reach from the home page, at most MAX_PAGES.
//
// Each page: { key, url, path, title, wpId, parentKey, modified }. The home
// page ("/") is always first, whether the site lists it or not. Never writes.

import { getUrl, sameSite, pause } from './fetcher.js';
import { parseHtml, findAll } from './htmlTree.js';
import { barePath, plain } from './build.js';

export const MAX_PAGES = 150;
const NOT_PAGE = /\.(jpe?g|png|gif|webp|avif|svg|ico|pdf|zip|docx?|xlsx?|pptx?|mp4|mov|mp3|wav|css|js|json|xml|txt|woff2?|ttf|eot)(\?|$)/i;
const WP_NOISE = /^\/(wp-admin|wp-login\.php|wp-json|wp-content|wp-includes|feed|comments|xmlrpc\.php|cart|checkout|my-account)(\/|$)|\/feed\/?$|\/(category|tag|author)\//i;

/** A page address as the run's key: the decoded path without its last slash ("/" for home). */
export function keyOf(url) {
  try {
    const u = new URL(url);
    let p = u.pathname;
    try { p = decodeURI(p); } catch { /* keep */ }
    if (/^\/index\.(html?|php)$/i.test(p)) p = '/';
    return barePath(p);
  } catch { return null; }
}

function byPath(list) {
  const seen = new Map();
  for (const p of list) if (p.key && !seen.has(p.key)) seen.set(p.key, p);
  const out = [...seen.values()];
  out.sort((a, b) => (a.key === '/' ? -1 : b.key === '/' ? 1 : a.key.localeCompare(b.key)));
  return out;
}

function withParents(list) {
  const keys = new Set(list.map((p) => p.key));
  for (const p of list) {
    if (p.key === '/') continue;
    const up = p.key.replace(/\/[^/]+$/, '') || '/';
    p.parentKey = up !== '/' && keys.has(up) ? up : null;
  }
  return list;
}

/** The plugin's pages. pluginGet(path) -> { ok, data }. */
export async function fromPlugin(origin, pluginGet) {
  const r = await pluginGet('/pages');
  if (!r.ok || !Array.isArray(r.data?.pages)) return null;
  const all = r.data.pages;
  const pages = all.filter((p) => p.type === 'page' && p.status === 'publish' && p.permalink && sameSite(p.permalink, origin))
    .map((p) => ({ key: keyOf(p.permalink), url: p.permalink, title: plain(p.title), wpId: p.page_id, modified: p.modified || null, sections: p.section_count || 0 }));
  const menus = await pluginGet('/menus');
  if (!pages.some((p) => p.key === '/')) pages.push({ key: '/', url: `${origin}/`, title: 'Home', wpId: null });
  return {
    kind: 'plugin', pages: withParents(byPath(pages)), menus: menus.ok ? (menus.data?.menus || []) : [],
    postsFound: all.filter((p) => p.type === 'post' && p.status === 'publish').length,
  };
}

/** Is it WordPress? Its REST index answers with wp/v2. */
export async function isWordPress(origin, read) {
  const r = await read(`${origin}/wp-json/`, { accept: 'application/json' });
  if (r.status !== 200) return false;
  try { return (JSON.parse(r.text).namespaces || []).includes('wp/v2'); } catch { return false; }
}

/** WordPress's public pages list. */
export async function fromWordPress(origin, read) {
  const pages = [];
  for (let n = 1; n <= 10; n++) {
    const r = await read(`${origin}/wp-json/wp/v2/pages?per_page=100&page=${n}&_fields=id,slug,link,parent,title,modified_gmt,status`, { accept: 'application/json' });
    if (r.status === 400 && n > 1) break;
    if (r.status !== 200) { if (n === 1) return null; break; }
    let rows;
    try { rows = JSON.parse(r.text); } catch { return n === 1 ? null : { pages }; }
    if (!Array.isArray(rows)) return n === 1 ? null : { pages };
    for (const p of rows) {
      if (p.status && p.status !== 'publish') continue;
      if (!p.link || !sameSite(p.link, origin)) continue;
      pages.push({ key: keyOf(p.link), url: p.link, title: plain(p.title?.rendered || p.slug || ''), wpId: p.id, modified: p.modified_gmt ? `${p.modified_gmt}Z` : null });
    }
    if (n >= (Number(r.headers?.wpTotalPages) || 1) || rows.length < 100) break;
  }
  if (!pages.some((p) => p.key === '/')) pages.push({ key: '/', url: `${origin}/`, title: 'Home', wpId: null });
  let postsFound = null;
  const posts = await read(`${origin}/wp-json/wp/v2/posts?per_page=1&_fields=id`, { accept: 'application/json' });
  if (posts.status === 200) postsFound = Number(posts.headers?.wpTotal) || 0;
  return { kind: 'wordpress', pages: withParents(byPath(pages)), menus: [], postsFound };
}

/** <loc> entries of a sitemap or sitemap index. */
export function sitemapLocs(xml) {
  const s = String(xml || '');
  const index = /<sitemapindex\b/i.test(s);
  const locs = [...s.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]\s]+)\s*(?:\]\]>)?\s*<\/loc>/gi)].map((m) => m[1].replace(/&amp;/g, '&'));
  return { index, locs };
}

/** A sitemap's pages (an index's child sitemaps read too, at most 12; post and taxonomy sitemaps of WordPress skipped). */
export async function fromSitemap(origin, read) {
  const starts = [];
  const robots = await read(`${origin}/robots.txt`, { accept: 'text/plain' });
  if (robots.status === 200) for (const m of robots.text.matchAll(/^\s*sitemap:\s*(\S+)/gim)) if (sameSite(m[1], origin)) starts.push(m[1]);
  starts.push(`${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`, `${origin}/wp-sitemap.xml`);
  const seen = new Set();
  const urls = [];
  const queue = [...new Set(starts)];
  let reads = 0;
  while (queue.length && reads < 14) {
    const sm = queue.shift();
    if (seen.has(sm)) continue;
    seen.add(sm);
    reads++;
    const r = await read(sm, { accept: 'application/xml,text/xml' });
    if (r.status !== 200 || !/<(urlset|sitemapindex)\b/i.test(r.text || '')) continue;
    const { index, locs } = sitemapLocs(r.text);
    if (index) {
      for (const l of locs) if (sameSite(l, origin) && !/(post|category|tag|author|product|portfolio|attachment|taxonom|local)-?sitemap|wp-sitemap-(posts-post|taxonomies|users)/i.test(l)) queue.push(l);
    } else {
      for (const l of locs) if (sameSite(l, origin) && !NOT_PAGE.test(l)) urls.push(l);
    }
    if (urls.length) break; // the first sitemap with pages answers it (a WordPress index lists its page sitemap first)
  }
  if (!urls.length) return null;
  const pages = urls.map((u) => ({ key: keyOf(u), url: u, title: null }));
  if (!pages.some((p) => p.key === '/')) pages.unshift({ key: '/', url: `${origin}/`, title: 'Home' });
  return { kind: 'html', pages: withParents(byPath(pages.filter((p) => p.key && !WP_NOISE.test(p.key)))), menus: [], postsFound: null };
}

/** The pages the home page's links reach (breadth first), keeping each page's HTML so it is not read twice. */
export async function fromCrawl(origin, read, { max = MAX_PAGES, delayMs = 250, cache = new Map() } = {}) {
  const queue = [`${origin}/`];
  const seen = new Set([keyOf(`${origin}/`)]);
  const pages = [];
  while (queue.length && pages.length < max) {
    const url = queue.shift();
    const r = cache.get(url) || await read(url, { accept: 'text/html' });
    if (delayMs) await pause(delayMs);
    if (r.status !== 200 || !/html/.test(r.type || 'text/html')) continue;
    cache.set(url, r);
    const final = r.url || url;
    pages.push({ key: keyOf(final), url: final, title: null });
    const dom = parseHtml(r.text);
    for (const a of findAll(dom, (e) => e.tag === 'a' && e.attrs.href)) {
      let u;
      try { u = new URL(a.attrs.href, final); } catch { continue; }
      u.hash = ''; u.search = '';
      if (!sameSite(u.href, origin) || NOT_PAGE.test(u.pathname) || WP_NOISE.test(u.pathname)) continue;
      const k = keyOf(u.href);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      queue.push(u.href);
    }
  }
  return { kind: 'html', pages: withParents(byPath(pages)), menus: [], postsFound: null, cache, more: queue.length > 0 };
}

/**
 * Which pages, and how to read them. deps: { read(url, { accept }) -> getUrl
 * result, pluginGet(path) | null }. Returns { kind, pages, menus, postsFound, more }.
 */
export async function discover(origin, deps) {
  if (deps.pluginGet) {
    const p = await fromPlugin(origin, deps.pluginGet);
    if (p) return cap(p);
  }
  if (await isWordPress(origin, deps.read)) {
    const w = await fromWordPress(origin, deps.read);
    if (w) return cap(w);
  }
  const s = await fromSitemap(origin, deps.read);
  if (s) return cap(s);
  return cap(await fromCrawl(origin, deps.read, { delayMs: deps.delayMs ?? 250 }));
}

function cap(r) {
  const more = r.pages.length > MAX_PAGES || !!r.more;
  return { ...r, pages: r.pages.slice(0, MAX_PAGES), more, total: r.pages.length };
}

export const readWith = (origin, opts = {}) => (url, o = {}) => getUrl(url, { allow: (u) => sameSite(u, origin), accept: o.accept || 'text/html', ...opts });

export default { discover, fromPlugin, fromWordPress, fromSitemap, fromCrawl, sitemapLocs, keyOf, isWordPress, readWith, MAX_PAGES };
