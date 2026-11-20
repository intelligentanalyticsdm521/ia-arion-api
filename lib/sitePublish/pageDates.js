// lib/sitePublish/pageDates.js: the day each page's content last changed (Website Studio search build B4,
// MOCKUP_IA_SEO_PAGE_2026-11-15 + PLAN_IA_SITE_SEO_AI_SEARCH_2026-11-15, approved by Brandon 15 Nov 2026).
//
//   sitemap.xml   every <url> gets <lastmod>YYYY-MM-DD</lastmod>
//   the line      This page > Page > Show when this page was last updated writes
//                 <time data-ds-updated datetime="...">Month YYYY</time> (Portal design/searchData.ts);
//                 its date becomes the page's
//
// A page's date: a post's is its own last update (the post editor's); any other page's is the day its main
// content (what is inside <main>, the dated line left out, so a header or menu change does not date every
// page) last changed, kept from the last live publish's manifest (each html entry carries `ch`, the content
// hash, and `mod`, the date) while the content is the same, else the day of this publish. The first publish
// after this shipped dates every page that day: there was no record before. PURE.

import crypto from 'node:crypto';
import { localParts } from '../businessTimeZone.js';

export const UPDATED_RE = /<time data-ds-updated datetime="[^"]*">[^<]*<\/time>/g;
/** The whole dated line (turning it on or off is not a change of the page's words). */
const LINE_RE = /<p class="ds-updated"[^>]*>Page updated <time data-ds-updated[^>]*>[^<]*<\/time><\/p>/g;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** "November 2026" (UTC), the words the dated line shows. */
export function monthYear(day) {
  const d = new Date(`${String(day).slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' });
}

/** The hash of a page's own content: inside <main>, without the dated line. */
export function contentHash(html) {
  const s = String(html);
  const a = s.indexOf('<main');
  const b = s.lastIndexOf('</main>');
  const body = a >= 0 && b > a ? s.slice(a, b) : s;
  return crypto.createHash('sha256').update(body.replace(LINE_RE, '').replace(UPDATED_RE, '')).digest('hex').slice(0, 32);
}

// A post's day on the BUSINESS's clock (D-DATE-UTC-ARION-PAGE-DATES, 20 Nov 2026: it was the UTC
// day, so a post saved on the last evening of a month read "Page updated" next month). No zone: UTC.
const dayOf = (v, tz) => {
  if (!v) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return null;
  return tz ? localParts(d, tz).date : d.toISOString().slice(0, 10);
};
const seg = (v) => String(v ?? '').replace(/^\/+|\/+$/g, '');

/**
 * Every page's content hash and date.
 * @param {Map<string, Buffer>} files   the pages as the Portal compiled them (before anything is added)
 * @param {object} o
 * @param {object|null} o.previous      the last live publish's manifest
 * @param {object|null} o.content       the posts as published ({ landings, posts }, lib/sitePosts/store.js forPublish)
 * @param {string} o.today              YYYY-MM-DD
 * @param {string|null} [o.timeZone]  the business's clock, for a post's day (lib/businessTimeZone.js)
 * @returns {Map<string, { ch: string, mod: string }>}  by file path ("about/index.html")
 */
export function pageDates(files, { previous = null, content = null, today, timeZone = null }) {
  const out = new Map();
  if (!DAY.test(String(today || ''))) return out;
  const landings = new Map((content?.landings || []).map((l) => [String(l.landingId).toLowerCase(), l]));
  const postDay = new Map();
  for (const p of content?.posts || []) {
    const l = landings.get(String(p.landingId).toLowerCase());
    const day = dayOf(p.updatedAt, timeZone) || dayOf(p.publishedAt, timeZone);
    if (l && day) postDay.set(`${[seg(l.slug), seg(p.slug)].filter(Boolean).join('/')}/index.html`, day);
  }
  for (const [path, buf] of files || []) {
    if (!/(^|\/)index\.html$/.test(path)) continue;
    const ch = contentHash(buf.toString('utf8'));
    const prev = previous && previous[path];
    const kept = prev && prev.ch === ch && DAY.test(String(prev.mod || '')) ? prev.mod : null;
    out.set(path, { ch, mod: postDay.get(path) || kept || today });
  }
  return out;
}

/** "/about/" (or the full address) as its file: "about/index.html"; "/" is "index.html". */
export function fileOfLoc(loc, origin = '') {
  let p = String(loc || '');
  if (origin && p.startsWith(origin)) p = p.slice(origin.length);
  p = p.replace(/^https?:\/\/[^/]+/i, '').replace(/[?#].*$/, '');
  const s = seg(p);
  return s ? `${s}/index.html` : 'index.html';
}

/**
 * The dates into the files: each page's dated line, and sitemap.xml's <lastmod>. A page with no date is left
 * as it is. Nothing else changes.
 * @param {Map<string, Buffer>} files
 * @param {Map<string, { mod: string }>} dates
 */
export function withPageDates(files, dates) {
  if (!dates || !dates.size) return files;
  const out = new Map(files);
  for (const [path, { mod }] of dates) {
    const buf = out.get(path);
    if (!buf) continue;
    const html = buf.toString('utf8');
    if (!html.includes('data-ds-updated')) continue;
    out.set(path, Buffer.from(html.replace(UPDATED_RE, `<time data-ds-updated datetime="${mod}">${monthYear(mod)}</time>`), 'utf8'));
  }
  const sm = out.get('sitemap.xml');
  if (sm) {
    const xml = sm.toString('utf8').replace(/<url><loc>([^<]*)<\/loc>(?:<lastmod>[^<]*<\/lastmod>)?<\/url>/g, (all, loc) => {
      const d = dates.get(fileOfLoc(loc.replace(/&amp;/g, '&')));
      return d ? `<url><loc>${loc}</loc><lastmod>${d.mod}</lastmod></url>` : all;
    });
    out.set('sitemap.xml', Buffer.from(xml, 'utf8'));
  }
  return out;
}

/** The manifest with each page's content hash and date kept, for the next publish to compare. */
export function stampManifest(manifest, dates) {
  if (!dates || !dates.size) return manifest;
  const m = { ...manifest };
  for (const [path, d] of dates) if (m[path]) m[path] = { ...m[path], ch: d.ch, mod: d.mod };
  return m;
}

export default { UPDATED_RE, monthYear, contentHash, pageDates, fileOfLoc, withPageDates, stampManifest };
