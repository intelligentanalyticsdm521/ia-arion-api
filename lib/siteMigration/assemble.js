// lib/siteMigration/assemble.js — the converted pages put into the website's
// STAGING design (never production), safely again and again.
//
// ADDRESSES. Every old address is kept: /about/ stays /about/, and a page
// under another keeps its place (/services/roofing/, its parent set). An
// address Website Studio cannot write as it was (a .html ending, capitals,
// spaces, an address another page already has, a reserved name) gets the
// nearest one it can, and the old address gets a redirect (ARION SEO >
// Redirects, 301), so no link or search result breaks.
//
// RE-RUNS. Each imported page is remembered (arion.site_migration_page: its
// old address, its page id, the fingerprint of the page as imported). On the
// next run a page is replaced only when it is still exactly as imported; a
// page the owner changed or removed since is KEPT as the owner has it, and the
// report asks before replacing it (overwrite). A page at the same address
// that the import did not make (built in Website Studio) is never replaced
// without asking either.
//
// Pure: designs in, a design and the outcome of every page out.

import crypto from 'node:crypto';
import { barePath, cleanId, idHash } from './build.js';

export const RESERVED_FIRST = new Set(['assets', 'media', 'category', 'tag', 'page', 'sitemap', 'robots', 'wp-admin', 'wp-content', 'wp-json', 'api', 'feed', '404', '__forms']);
export const DEFAULT_THEME = Object.freeze({ skin: 'signal', scheme: 'light', preset: 'simple', useBrandColors: true });
export const HEADER_ID = 'imported-header';
export const FOOTER_ID = 'imported-footer';
export const HEADER_KEY = '#header';
export const FOOTER_KEY = '#footer';

/** One path segment as Website Studio writes it. */
export function cleanSegment(seg) {
  return String(seg || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/\.(html?|php|aspx?|jsp|cfm)$/i, '').replace(/&/g, '-and-').replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
}

/** An old key ("/About Us.html") as the new address's slug ("about-us"); "" for home. */
export function slugOf(key) {
  if (!key || key === '/') return '';
  const segs = key.split('/').filter(Boolean).map(cleanSegment).filter(Boolean);
  if (segs.length && RESERVED_FIRST.has(segs[0])) segs[0] = `${segs[0]}-page`;
  return segs.join('/');
}

const pathOfSlug = (slug) => (slug ? `/${slug}/` : '/');

/**
 * The new address of every page, and the redirects for the ones that changed.
 * keys: old keys in order. taken: slugs already used by pages the import does
 * not own. Returns { paths: Map(key -> '/new/'), slugs: Map(key -> slug), redirects: [{ from, to }] }.
 */
export function planPaths(keys, taken = new Set()) {
  const used = new Set(taken);
  const paths = new Map();
  const slugs = new Map();
  const redirects = [];
  // Addresses that stay exactly as they were claim theirs first; the ones that must change take what is left.
  const exact = (k) => k === '/' || barePath(k) === `/${slugOf(k)}`;
  for (const key of [...keys.filter(exact), ...keys.filter((k) => !exact(k))]) {
    let slug = slugOf(key);
    if (key !== '/') {
      if (!slug) slug = `page-${idHash(key).slice(0, 6)}`;
      const base = slug;
      for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`;
      used.add(slug);
    }
    const to = pathOfSlug(slug);
    paths.set(key, to);
    slugs.set(key, slug);
    if (barePath(key) !== barePath(to)) redirects.push({ from: key, to });
  }
  return { paths, slugs, redirects };
}

/** The page id an imported page keeps from run to run. */
export const pageIdFor = (key) => (key === '/' ? 'home' : cleanId(`p-${idHash(key)}`, 'p'));

/* ── fingerprints: is the page still as imported? ──────────────────────── */

function canon(v) {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === 'object') {
    const out = {};
    // A Media Library picture's address is refreshed from its asset id when a design opens: the id is what it is.
    const skipSrc = typeof v.assetId === 'string' && v.assetId;
    for (const k of Object.keys(v).sort()) {
      if (skipSrc && k === 'src') continue;
      if (v[k] === undefined) continue;
      out[k] = canon(v[k]);
    }
    return out;
  }
  return v;
}

const widgetShape = (w) => ({ id: w.id, type: w.type, content: w.content || {}, options: w.options, style: w.style, children: w.children ? w.children.map(widgetShape) : undefined });
const sectionShape = (s) => ({ ...s, label: undefined, editorHidden: undefined, ext: undefined, columns: (s.columns || []).map((c) => ({ ...c, editorHidden: undefined, ext: undefined, widgets: (c.widgets || []).map(widgetShape) })) });

/**
 * What a page IS, for "changed since the import?": its title, address and
 * search settings, its sections and widgets (what the builder keeps when it
 * reads a design back), never the builder's own bookkeeping.
 */
export function fingerprint(docOrSections) {
  const shape = Array.isArray(docOrSections)
    ? { sections: docOrSections.map(sectionShape) }
    : { title: docOrSections.title, meta: docOrSections.meta, background: docOrSections.background, parts: docOrSections.parts, sections: (docOrSections.sections || []).map(sectionShape) };
  return crypto.createHash('sha256').update(JSON.stringify(canon(shape))).digest('hex');
}

/* ── the merge ──────────────────────────────────────────────────────────── */

/** A new, empty website design (staging, before anything is imported). */
export function emptySite({ id, name, lang = 'en' }) {
  return { schema: 'ia-design-site', version: 1, id: cleanId(id, 'site'), name: name || 'Website', lang, theme: { ...DEFAULT_THEME }, header: [], footer: [], pages: [] };
}

/** The site's headers and footers as parts (an older design's one header and footer become "Main header" / "Main footer"). */
export function withParts(site) {
  if (Array.isArray(site.parts)) return site;
  const parts = [];
  if (site.header?.length) parts.push({ id: 'main-header', kind: 'header', name: 'Main header', rules: [{ show: true, place: 'site' }], sections: site.header });
  if (site.footer?.length) parts.push({ id: 'main-footer', kind: 'footer', name: 'Main footer', rules: [{ show: true, place: 'site' }], sections: site.footer });
  return { ...site, parts, header: [], footer: [] };
}

/**
 * Put the import into the base design.
 *  base       the staging design (or a copy of production, or emptySite)
 *  pages      [{ key, doc }] in order, home first; doc.id is pageIdFor(key) or the tracked id
 *  parts      { header: sections|null, footer: sections|null }
 *  tracking   Map(key -> { pageId, hash }) from earlier runs
 *  overwrite  Set of page ids (and HEADER_ID / FOOTER_ID) the owner said may be replaced
 *  now        ISO time (the parts' updatedAt)
 * Returns { design, outcomes: [{ key, pageId, status, why? }], track: [{ key, pageId, hash }] }.
 * status: added | updated | unchanged | kept_yours | removed_by_you | address_taken
 */
export function mergeImport({ base, pages, parts = {}, tracking = new Map(), overwrite = new Set(), now }) {
  const design = withParts(JSON.parse(JSON.stringify(base)));
  const outcomes = [];
  const track = [];
  const indexOf = (id) => design.pages.findIndex((p) => p.id === id);
  const pathOf = (doc, i) => (i === 0 && !doc.meta?.slug ? '/' : `/${String(doc.meta?.slug || doc.id).replace(/^\/+|\/+$/g, '')}/`);

  for (const { key, doc } of pages) {
    const t = tracking.get(key);
    const id = doc.id;
    const fresh = fingerprint(doc);
    const at = indexOf(id);
    const allowed = overwrite.has(id);
    const place = (i) => {
      if (key === '/') {
        // The home page is the design's first page.
        if (i >= 0) design.pages.splice(i, 1);
        design.pages.unshift(doc);
      } else if (i >= 0) design.pages[i] = doc;
      else design.pages.push(doc);
    };
    if (t) {
      if (at < 0) {
        if (!allowed) { outcomes.push({ key, pageId: id, status: 'removed_by_you', why: 'You removed this page after the last import, so it was not brought back.' }); continue; }
        place(-1);
        outcomes.push({ key, pageId: id, status: 'added' });
      } else {
        const cur = fingerprint(design.pages[at]);
        if (cur !== t.hash && !allowed) {
          outcomes.push({ key, pageId: id, status: 'kept_yours', why: 'You changed this page after the last import, so your version was kept.' });
          continue;
        }
        if (cur === fresh) { outcomes.push({ key, pageId: id, status: 'unchanged' }); track.push({ key, pageId: id, hash: fresh }); continue; }
        place(at);
        outcomes.push({ key, pageId: id, status: 'updated' });
      }
      track.push({ key, pageId: id, hash: fresh });
      continue;
    }
    // Never imported before. A page of the owner's at the same address is never replaced without asking.
    const wantPath = key === '/' ? '/' : `/${doc.meta?.slug || ''}/`;
    const clash = design.pages.findIndex((p, i) => p.id !== id && pathOf(p, i) === wantPath);
    if (clash >= 0 && !overwrite.has(design.pages[clash].id)) {
      outcomes.push({ key, pageId: id, status: 'address_taken', why: `Website Studio already has a page at ${wantPath}, so it was kept.`, theirs: design.pages[clash].id });
      continue;
    }
    if (clash >= 0) design.pages.splice(clash, 1);
    place(indexOf(id));
    outcomes.push({ key, pageId: id, status: at >= 0 ? 'updated' : 'added' });
    track.push({ key, pageId: id, hash: fresh });
  }

  // Parents point at pages that are in the design.
  const ids = new Set(design.pages.map((p) => p.id));
  for (const p of design.pages) if (p.meta?.parent && !ids.has(p.meta.parent)) delete p.meta.parent;

  for (const [kind, key, id, name] of [['header', HEADER_KEY, HEADER_ID, 'Header (from your old site)'], ['footer', FOOTER_KEY, FOOTER_ID, 'Footer (from your old site)']]) {
    const sections = parts[kind];
    if (!sections || !sections.length) continue;
    const fresh = fingerprint(sections);
    const t = tracking.get(key);
    const at = design.parts.findIndex((p) => p.id === id);
    if (t && at >= 0 && fingerprint(design.parts[at].sections) !== t.hash && !overwrite.has(id)) {
      outcomes.push({ key, pageId: id, status: 'kept_yours', why: `You changed the ${kind} after the last import, so your version was kept.` });
      continue;
    }
    if (t && at < 0 && !overwrite.has(id)) {
      outcomes.push({ key, pageId: id, status: 'removed_by_you', why: `You removed the imported ${kind}, so it was not brought back.` });
      continue;
    }
    const part = { id, kind, name, rules: [{ show: true, place: 'site' }], sections, updatedAt: now };
    if (at >= 0) {
      const same = fingerprint(design.parts[at].sections) === fresh;
      if (!same) design.parts[at] = part;
      outcomes.push({ key, pageId: id, status: same ? 'unchanged' : 'updated' });
    } else {
      design.parts.push(part);
      outcomes.push({ key, pageId: id, status: 'added' });
    }
    track.push({ key, pageId: id, hash: fresh });
  }
  return { design, outcomes, track };
}

export default { slugOf, cleanSegment, planPaths, pageIdFor, fingerprint, mergeImport, emptySite, withParts, HEADER_ID, FOOTER_ID, HEADER_KEY, FOOTER_KEY, DEFAULT_THEME };
