// lib/siteMigration/convert.js — one page of the old website as a Website
// Studio page, and the site's header and footer as Website Studio headers and
// footers. Chooses the reading:
//
//   Elementor data (plugin)   elementorJson.convertTree on the page's _elementor_data
//   Elementor's published page elementorHtml.treeFromDom, then the same converter
//   anything else             flowHtml.convertFlow on the page's main content
//
// Pure: the page's HTML (already read) and the run's context in.

import { parseHtml, find, findAll, hasClass, textOf, headFacts, outerHtml } from './htmlTree.js';
import { makeContext, finishCss, W, column, section, imageValue, linkValue, keepAsHtml, widgetCount } from './build.js';
import { convertTree, domIndex, navFromDom } from './elementorJson.js';
import { treeFromDom, elementorDocs } from './elementorHtml.js';
import { convertFlow, mainContent } from './flowHtml.js';
import { DEFAULT_THEME } from './assemble.js';

/** The page's own title: the <title> without the site's name after it. */
export function pageTitle(raw, siteName) {
  const t = String(raw || '').trim();
  if (!t) return '';
  const parts = t.split(/\s+[|–—-]\s+/);
  if (parts.length > 1 && siteName && parts[parts.length - 1].trim().toLowerCase() === String(siteName).trim().toLowerCase()) return parts.slice(0, -1).join(' - ').trim();
  return t;
}

/** The fonts the old page loaded from a web font service (kept with its HTML blocks). */
export function fontLinksOf(facts) {
  return facts.styles.filter((s) => s.href && /^https:\/\/fonts\.(googleapis|bunny)\.(com|net)\/css2?\?/i.test(s.href)).map((s) => s.href).slice(0, 4);
}

/**
 * One page. input: { origin, key, url, title, html, elementorData, sheets,
 * pathMap, menus, siteName, pageId, slug, parentId, theme }. Returns
 * { doc, ctx, builder, popups, dom }.
 */
export function convertPage(input) {
  const dom = input.dom || parseHtml(input.html || '');
  const facts = headFacts(dom);
  const docs = elementorDocs(dom);
  const ctx = makeContext({
    origin: input.origin, pageKey: input.key, idPrefix: input.pageId, pathMap: input.pathMap, sheets: input.sheets || [], fontLinks: fontLinksOf(facts),
    menus: input.menus || [], siteName: input.siteName || '', pageTitle: input.title || pageTitle(facts.title, input.siteName),
    domById: domIndex(docs.page),
  });
  let sections;
  let builder;
  if (Array.isArray(input.elementorData) && input.elementorData.length) {
    builder = 'elementor';
    sections = convertTree(ctx, input.elementorData);
  } else if (docs.page) {
    builder = 'elementor';
    sections = convertTree(ctx, treeFromDom(docs.page));
  } else {
    builder = 'html';
    sections = convertFlow(ctx, mainContent(dom));
  }
  ctx.cssBytes = finishCss(ctx);
  const title = input.title || pageTitle(facts.title, input.siteName) || 'Page';
  const meta = {};
  const searchTitle = String(facts.title || '').trim();
  if (searchTitle && searchTitle !== title) meta.title = searchTitle.slice(0, 200);
  if (facts.description) meta.description = facts.description.slice(0, 400);
  if (input.slug) meta.slug = input.slug;
  if (input.parentId) meta.parent = input.parentId;
  if (/noindex/i.test(facts.robots || '')) meta.noindex = true;
  if (facts.ogImage && /^https?:\/\//i.test(facts.ogImage)) meta.image = ctx.src(facts.ogImage);
  const doc = {
    schema: 'ia-design', version: 1, mode: 'website', id: input.pageId, title,
    theme: { ...(input.theme || DEFAULT_THEME) }, meta, sections,
    ext: { migration: { from: input.url, key: input.key } },
  };
  const popups = docs.popups.map((p) => ({ id: p.attrs['data-elementor-id'] || '', words: textOf(p).slice(0, 300), html: outerHtml(p).slice(0, 100_000) }));
  return { doc, ctx, builder, popups, dom, facts, docs };
}

/* ── the header and footer ─────────────────────────────────────────────── */

const isHeader = (e) => (e.tag === 'header' || hasClass(e, 'site-header') || e.attrs.id === 'masthead' || e.attrs.role === 'banner') && !e.attrs['data-elementor-type'];
const isFooter = (e) => (e.tag === 'footer' || hasClass(e, 'site-footer') || e.attrs.id === 'colophon' || e.attrs.role === 'contentinfo') && !e.attrs['data-elementor-type'];
const isButtonish = (a) => /\b(btn|button|cta)\b/i.test(a.attrs.class || '');

/** A theme's own header (not Elementor's) as one section: the logo or site name, the menu, its buttons. */
export function genericHeader(ctx, el) {
  const home = (a) => { try { const u = new URL(a.attrs.href, ctx.origin); return u.pathname === '/' && u.host === new URL(ctx.origin).host; } catch { return false; } };
  const logoImg = find(el, (e) => e.tag === 'img' && (hasClass(e, 'custom-logo') || /logo/i.test(`${e.attrs.class || ''} ${e.attrs.alt || ''} ${e.attrs.src || ''}`))) || find(el, (e) => e.tag === 'a' && home(e) && !!find(e, (x) => x.tag === 'img'))?.children.find((x) => x.tag === 'img');
  const title = find(el, (e) => hasClass(e, 'site-title') || hasClass(e, 'logo'));
  const cols = [];
  if (logoImg) cols.push(column(ctx, [W.siteLogo(ctx, imageValue(logoImg.attrs['data-src'] || logoImg.attrs.src, logoImg.attrs.alt || 'Logo', ctx, { width: logoImg.attrs.width, height: logoImg.attrs.height }), { href: '/' })], 3));
  else if (title && textOf(title)) cols.push(column(ctx, [W.siteTitle(ctx, textOf(title))], 3));
  const nav = find(el, (e) => e.tag === 'nav') || el;
  const items = navFromDom(ctx, nav);
  if (items.length) { cols.push(column(ctx, [W.navMenu(ctx, items)], 6)); ctx.menusUsed.push({ name: 'Menu', items: items.length }); }
  const buttons = findAll(el, (e) => e.tag === 'a' && isButtonish(e) && !find(nav, (x) => x === e)).slice(0, 3)
    .map((a) => W.button(ctx, textOf(a), linkValue(a.attrs.href, ctx, { newTab: a.attrs.target === '_blank' }), { size: 's' }));
  if (buttons.length) cols.push(column(ctx, buttons, 3));
  if (!cols.length) return [section(ctx, [column(ctx, [keepAsHtml(ctx, el, { name: 'Header', why: 'its parts could not be read into widgets' })])], { tag: 'header' })];
  return [section(ctx, cols, { tag: 'header' })];
}

/** The library's header or footer shown on the entire site (its condition include/general), else the first of that kind. */
export function siteWide(library, kind) {
  const list = (library || []).filter((d) => d.kind === kind && Array.isArray(d.elementor_data) && d.elementor_data.length);
  return list.find((d) => (d.conditions || []).some((x) => String(x).startsWith('include/general'))) || list[0] || null;
}

/** A library pop-up for the report: its name, where it shows and its words (never drawn). */
export function popupOf(doc) {
  const words = [];
  const walk = (n) => { const s = n.settings || {}; for (const k of ['title', 'editor', 'text', 'description_text', 'title_text']) if (typeof s[k] === 'string') words.push(s[k]); (n.elements || []).forEach(walk); };
  (doc.elementor_data || []).forEach(walk);
  const text = textOf(parseHtml(words.join(' '))).slice(0, 300);
  return { id: String(doc.id), title: doc.title || '', words: text, conditions: doc.conditions || [], triggers: doc.popup?.triggers || null };
}

/**
 * The site's header and footer from one page (the home page). Elementor's
 * header and footer documents are converted like a page; a theme's own are
 * read for their logo, menu and buttons (header) and their words and links
 * (footer). Returns { header, footer, headerCtx, footerCtx } (sections or null),
 * and headerEmpty / footerEmpty when the old site has one that came to no widgets.
 */
export function convertChrome({ dom, docs, origin, sheets, pathMap, menus, siteName, library = null }) {
  const out = { header: null, footer: null, headerCtx: null, footerCtx: null };
  const facts = headFacts(dom);
  for (const kind of ['header', 'footer']) {
    const ctx = makeContext({ origin, pageKey: `#${kind}`, idPrefix: kind === 'header' ? 'hd' : 'ft', pathMap, sheets, fontLinks: fontLinksOf(facts), menus, siteName });
    let sections = null;
    const elDoc = docs?.[kind];
    // Through the plugin (GET /site/library): the site-wide header or footer exactly as built.
    const built = siteWide(library, kind);
    if (built) {
      ctx.domById = domIndex(elDoc);
      sections = convertTree(ctx, built.elementor_data);
    } else if (elDoc) {
      ctx.domById = domIndex(elDoc);
      sections = convertTree(ctx, treeFromDom(elDoc));
    } else {
      const body = find(dom, (e) => e.tag === 'body') || dom;
      const el = kind === 'header' ? find(body, isHeader) : findAll(body, isFooter).pop();
      if (el) sections = kind === 'header' ? genericHeader(ctx, el) : convertFlow(ctx, el);
      if (el && kind === 'footer' && !sections.length) sections = [section(ctx, [column(ctx, [keepAsHtml(ctx, el, { name: 'Footer', why: 'its parts could not be read into widgets' })])])];
    }
    // One the old site has that comes to no widgets came over EMPTY: none is kept, and the report says so.
    if (sections && !widgetCount(sections)) { out[`${kind}Empty`] = true; sections = null; }
    if (sections && sections.length) {
      for (const s of sections) s.tag = kind;
      ctx.cssBytes = finishCss(ctx);
      out[kind] = sections;
      out[`${kind}Ctx`] = ctx;
    }
  }
  return out;
}

export default { siteWide, popupOf, convertPage, convertChrome, genericHeader, pageTitle, fontLinksOf };
