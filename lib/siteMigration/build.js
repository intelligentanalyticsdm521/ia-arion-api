// lib/siteMigration/build.js — the pieces of a Website Studio design the
// converters make (the Design Builder's format: Portal src/design/schema.ts,
// widgets in src/design/widgets/*). One place builds each widget, so every
// converter (Elementor's data through the plugin, Elementor's published page,
// a plain WordPress or HTML page) writes the same shapes.
//
// THE PAGE CONTEXT (makeContext) carries what a page's conversion needs and
// collects what the report says about it: the parts kept as HTML (named, with
// why), the forms, the pictures it uses. Pure: no network, no database.

import crypto from 'node:crypto';
import { pickCss } from './cssPick.js';
import { parseHtml, findAll, namesUsed, outerHtml, textOf, decodeEntities, escapeText, isEl } from './htmlTree.js';
import { sameSite } from './fetcher.js';

export const MAX_BOX_DEPTH = 6;

/** A short id piece from any text: 8 hex characters of its sha1. */
export const idHash = (s) => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 8);

/** Ids the Design Builder accepts: letters, digits, dashes, underscores; at most 64. */
export function cleanId(raw, fallback = 'x') {
  const s = String(raw ?? '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^[-_]+|-+$/g, '').slice(0, 64);
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(s) ? s : fallback;
}

/* ── rich text (the same allow-list as the Portal's design/html.ts sanitizeRich) ── */

const RICH_TAGS = new Set(['p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'a', 'ul', 'ol', 'li', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'code', 'span', 'sup', 'sub', 'small', 'mark']);

/** Rich text the Text widget keeps: h1 becomes h2; links made local (ctx.link). */
export function richOf(html, ctx) {
  const s = String(html ?? '').replace(/<(script|style|iframe|object|embed|template|noscript|svg)\b[\s\S]*?<\/\1\s*>/gi, '').replace(/<!--[\s\S]*?-->/g, '');
  return s.replace(/<\/?([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g, (whole, tagRaw, attrs) => {
    let tag = tagRaw.toLowerCase();
    if (tag === 'h1') tag = 'h2';
    if (tag === 'div') return whole.startsWith('</') ? '' : '';
    if (!RICH_TAGS.has(tag)) return '';
    if (whole.startsWith('</')) return tag === 'br' ? '' : `</${tag}>`;
    if (tag !== 'a') return `<${tag}>`;
    const href = /\bhref\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
    const target = /\btarget\s*=\s*("_blank"|'_blank'|_blank)/i.test(attrs);
    const h = href ? ctx.link(decodeEntities(href[2] ?? href[3] ?? href[4] ?? '')) : '#';
    return `<a href="${String(h).replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"${target ? ' target="_blank" rel="noopener"' : ''}>`;
  }).replace(/<p>\s*<\/p>/g, '').trim();
}

/** Plain words of a bit of HTML (a heading, a button label). */
export const plain = (html) => textOf(parseHtml(String(html ?? '')));

/* ── links and pictures ─────────────────────────────────────────────────── */

/**
 * The page context. opts: { origin, pageKey, pathMap: Map(oldBarePath -> newPath),
 * sheets: [{ text, base }], dom (the published page's tree, or null), menus }.
 */
export function makeContext(opts) {
  const prefix = cleanId(opts.idPrefix || `m${idHash(opts.pageKey || 'page')}`, 'm');
  let n = 0;
  const ctx = {
    ...opts,
    nextId: (hint = 'w') => cleanId(`${prefix}-${hint}${++n}`, `${prefix}-${n}`),
    htmlParts: [],
    htmlWidgets: [],
    cssUsed: { classes: new Set(), ids: new Set() },
    lost: [],
    forms: [],
    pictures: new Set(),
    menusUsed: [],
    popups: [],
    /** A link as the new site writes it: this website's own pages by path, the rest as they were. */
    link(href) {
      const h = String(href ?? '').trim();
      if (!h || /^(javascript|data|vbscript):/i.test(h.replace(/\s+/g, ''))) return '#';
      if (/^(mailto:|tel:|sms:|#)/i.test(h)) return h;
      let u;
      try { u = new URL(h, opts.origin); } catch { return h; }
      if (!sameSite(u.href, opts.origin)) return h;
      if (/\/wp-content\/uploads\//.test(u.pathname)) return u.href; // a file: copied with the pictures, else kept at its address
      const to = mapPath(u.pathname, opts.pathMap);
      return `${to}${u.search && !/^\?(p|page_id)=/.test(u.search) ? u.search : ''}${u.hash}`;
    },
    /** A picture's address made absolute (it is copied into the Media Library after conversion). */
    src(raw) {
      const s = String(raw ?? '').trim();
      if (!s || /^data:/i.test(s)) return /^data:image\//i.test(s) ? s : '';
      try { const u = new URL(s, opts.origin).href; ctx.pictures.add(u); return u; } catch { return ''; }
    },
  };
  return ctx;
}

/** An old path to its new one through the run's address map (a path not in the map is kept). */
export function mapPath(pathname, pathMap) {
  let p = pathname || '/';
  try { p = decodeURI(p); } catch { /* keep */ }
  const key = barePath(p);
  if (pathMap && pathMap.has(key)) return pathMap.get(key);
  return p;
}

/** "/About/" -> "/About" (the root stays "/"). */
export const barePath = (p) => { const s = String(p || '/'); return s.length > 1 ? s.replace(/\/+$/, '') || '/' : s; };

export function linkValue(href, ctx, { newTab = false, nofollow = false } = {}) {
  const h = ctx.link(href);
  if (!h || h === '#') return null;
  const v = { href: h };
  if (newTab) v.newTab = true;
  if (nofollow) v.nofollow = true;
  return v;
}

export function imageValue(src, alt, ctx, { width, height } = {}) {
  const s = ctx.src(src);
  if (!s) return null;
  const v = { src: s, alt: String(alt ?? '').trim(), origin: 'url' };
  const w = Number(width); const h = Number(height);
  if (w > 0 && w < 20000) v.width = Math.round(w);
  if (h > 0 && h < 20000) v.height = Math.round(h);
  return v;
}

/* ── widgets ─────────────────────────────────────────────────────────────── */

const widget = (ctx, type, content, options, extra = {}) => {
  const w = { id: ctx.nextId(type.replace(/[^a-z]/g, '').slice(0, 4)), type, content };
  if (options && Object.keys(options).length) w.options = options;
  return Object.assign(w, extra);
};

const LEVELS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p']);

export const W = {
  heading: (ctx, text, level = 'h2', link = null, style = null) => {
    const content = { text: String(text ?? '').trim() };
    if (link) content.link = link;
    return widget(ctx, 'heading', content, { level: LEVELS.has(level) ? level : 'p' }, style ? { style } : {});
  },
  text: (ctx, html, style = null) => widget(ctx, 'text', { body: richOf(html, ctx) }, null, style ? { style } : {}),
  image: (ctx, img, { caption = '', link = null, lightbox = false } = {}, style = null) => {
    const content = { image: img };
    if (caption) content.caption = caption;
    if (link) content.link = link;
    return widget(ctx, 'image', content, lightbox ? { lightbox: true } : null, style ? { style } : {});
  },
  button: (ctx, label, link, { variant = 'primary', size = 'm' } = {}, style = null) =>
    widget(ctx, 'button', { label: String(label ?? '').trim() || 'Learn more', link: link || { href: '#' } }, { variant, size }, style ? { style } : {}),
  spacer: (ctx, height = 40) => widget(ctx, 'spacer', {}, { height: Math.max(0, Math.min(400, Math.round(Number(height) || 0))) }),
  divider: (ctx) => widget(ctx, 'divider', {}),
  video: (ctx, url, title = '') => widget(ctx, 'video', { url, ...(title ? { title } : {}) }),
  audio: (ctx, url, title = '') => widget(ctx, 'audio', { url, ...(title ? { title } : {}) }),
  map: (ctx, address, height = 320) => widget(ctx, 'map', { address }, { height: Math.max(120, Math.min(900, Math.round(height) || 320)) }),
  iconList: (ctx, items, inline = false) => widget(ctx, 'icon-list', { items }, inline ? { inline: true } : null),
  iconBox: (ctx, title, body, link) => widget(ctx, 'icon-box', { title, body: richOf(body, ctx), ...(link ? { link } : {}) }),
  imageBox: (ctx, img, title, body, link) => widget(ctx, 'image-box', { ...(img ? { image: img } : {}), title, body: richOf(body, ctx), ...(link ? { link } : {}) }),
  testimonial: (ctx, quote, name, role, photo) => widget(ctx, 'testimonial', { quote, name, role, ...(photo ? { photo } : {}) }),
  counter: (ctx, value, label, prefix = '', suffix = '') => widget(ctx, 'counter', { value: String(value), label, prefix, suffix }),
  rating: (ctx, value, label = '') => widget(ctx, 'rating', { value: Number(value) || 0, label }),
  progress: (ctx, label, value) => widget(ctx, 'progress-bar', { label, value: Math.max(0, Math.min(100, Number(value) || 0)), showValue: true }),
  alert: (ctx, title, body, kind = 'info') => widget(ctx, 'alert', { title, body: richOf(body, ctx) }, { kind: ['info', 'success', 'warning', 'danger'].includes(kind) ? kind : 'info' }),
  accordion: (ctx, items, faq = false, type = 'accordion') => widget(ctx, type, { items: items.map((x) => ({ title: x.title, body: richOf(x.body, ctx) })) }, faq ? { faq: true } : null),
  tabs: (ctx, items) => widget(ctx, 'tabs', { items: items.map((x) => ({ title: x.title, body: richOf(x.body, ctx) })) }),
  gallery: (ctx, images, columns = 3) => widget(ctx, 'gallery', { images: images.map((image) => ({ image })) }, { columns: Math.max(1, Math.min(6, Number(columns) || 3)) }),
  carousel: (ctx, slides) => widget(ctx, 'carousel', { slides }),
  socialIcons: (ctx, links) => widget(ctx, 'social-icons', { links }),
  siteLogo: (ctx, img, link) => widget(ctx, 'site-logo', { ...(img ? { image: img } : {}), link: link || { href: '/' } }),
  siteTitle: (ctx, text) => widget(ctx, 'site-title', { text }),
  navMenu: (ctx, items, label = '') => widget(ctx, 'nav-menu', { items, ...(label ? { label } : {}) }),
  form: (ctx, form) => widget(ctx, 'form', form),
  posts: (ctx, columns = 3, count = 6) => widget(ctx, 'posts', { posts: [], source: 'latest' }, { columns: Math.max(1, Math.min(4, columns)), count: Math.max(1, Math.min(24, count)) }),
  search: (ctx, placeholder = 'Search', button = 'Search') => widget(ctx, 'site-search', { placeholder, button }),
  ctaBox: (ctx, img, title, body, button, link) => widget(ctx, 'cta', { ...(img ? { image: img } : {}), title, body: richOf(body, ctx), button, ...(link ? { link } : {}) }),
  flipBox: (ctx, front, frontBody, back, backBody, link) => widget(ctx, 'flip-box', { front, frontBody, back, backBody, ...(link ? { link } : {}) }),
  anchor: (ctx, name) => widget(ctx, 'anchor', { name }),
  icon: (ctx, icon, link = null) => widget(ctx, 'icon', { icon, ...(link ? { link } : {}) }),
  group: (ctx, children, { direction = 'column', gap } = {}, style = null) => {
    const options = { direction };
    if (Number.isFinite(gap)) options.gap = gap;
    return widget(ctx, 'group', {}, options, { children, ...(style ? { style } : {}) });
  },
  /** Raw HTML: code kept as it was published, with the old site's look for its classes. */
  html: (ctx, code, label = '') => widget(ctx, 'html', { code }, null, label ? { label } : {}),
};

/**
 * Keep a piece of the old page as a Raw HTML block (nothing is lost): links
 * made local, pictures noted for copying, and the old stylesheets' rules for
 * its classes added in a <style> before it. `name` is what the report and the
 * Structure panel call it; `why` says why it is HTML.
 */
export function keepAsHtml(ctx, nodeOrHtml, { name, why, kind = 'no-equivalent' }) {
  const tree = typeof nodeOrHtml === 'string' ? parseHtml(nodeOrHtml) : { type: 'root', children: [nodeOrHtml] };
  // Links to this website's pages become local; pictures are noted (copied later, by address).
  for (const a of findAll(tree, (e) => e.tag === 'a' && e.attrs.href)) a.attrs.href = ctx.link(a.attrs.href);
  // Pictures: one address each (the largest of its srcset), so one copy goes into the Media Library.
  for (const img of findAll(tree, (e) => e.tag === 'img' || e.tag === 'source')) {
    const set = img.attrs.srcset || img.attrs['data-srcset'] || img.attrs['data-lazy-srcset'] || '';
    const best = set.split(',').map((p) => p.trim().split(/\s+/)).filter((x) => x[0] && /\d+w$/.test(x[1] || '')).sort((x, y) => parseInt(y[1], 10) - parseInt(x[1], 10))[0];
    const real = img.attrs['data-src'] || img.attrs['data-lazy-src'] || (img.attrs.src && !/^data:/i.test(img.attrs.src) ? img.attrs.src : null) || best?.[0];
    const pick = best && parseInt(best[1], 10) > Number(img.attrs.width || 0) ? best[0] : real;
    if (pick) img.attrs[img.tag === 'source' ? 'srcset' : 'src'] = ctx.src(pick);
    for (const k of ['data-src', 'data-lazy-src', 'data-srcset', 'data-lazy-srcset', 'sizes']) delete img.attrs[k];
    if (img.tag === 'img') delete img.attrs.srcset;
    if (img.attrs.class) img.attrs.class = img.attrs.class.replace(/lazyload(ed)?/g, '').trim();
  }
  // Scripts that belonged to the old builder do nothing here; a page's own script is kept.
  for (const s of findAll(tree, (e) => e.tag === 'script')) {
    const src = s.attrs.src || '';
    if (/elementor|jquery|wp-includes|wp-content/i.test(src)) s.tag = 'template';
  }
  const code = outerHtml(tree).trim();
  const used = namesUsed(tree);
  for (const c of used.classes) ctx.cssUsed.classes.add(c);
  for (const i of used.ids) ctx.cssUsed.ids.add(i);
  ctx.htmlParts.push({ name, why, kind });
  const w = W.html(ctx, code, name);
  ctx.htmlWidgets.push(w);
  return w;
}

/**
 * After a page (or a header, a footer) is converted: the old stylesheets'
 * rules for every class its HTML blocks use, written ONCE, in a <style> at the
 * top of its first HTML block (each block alone would repeat them). Returns
 * the CSS size in bytes.
 */
export function finishCss(ctx) {
  if (!ctx.htmlWidgets.length || !ctx.sheets?.length) return 0;
  const css = pickCss(ctx.sheets, ctx.cssUsed);
  const fonts = (ctx.fontLinks || []).map((h) => `@import url("${h}");`).join('');
  if (!css && !fonts) return 0;
  for (const u of css.matchAll(/url\(\s*"?(https?:\/\/[^")\s]+)"?\s*\)/g)) if (/\.(png|jpe?g|gif|webp|avif|svg)(\?|$)/i.test(u[1])) ctx.pictures.add(u[1]);
  const first = ctx.htmlWidgets[0];
  first.content.code = `<style data-old-site-look>${fonts}${css.replace(/<\/style/gi, '<\\/style')}</style>${first.content.code}`;
  return Buffer.byteLength(css, 'utf8');
}

/* ── structure ───────────────────────────────────────────────────────────── */

export function column(ctx, widgets, span) {
  const c = { id: ctx.nextId('c'), widgets: widgets.filter(Boolean) };
  if (Number.isFinite(span) && span >= 1 && span <= 12) c.span = Math.round(span);
  return c;
}

export function section(ctx, columns, { width, style, tag, label, anchor } = {}) {
  const s = { id: ctx.nextId('s'), columns: columns.length ? columns : [column(ctx, [])] };
  if (width) s.width = width;
  if (style) s.style = style;
  if (tag) s.tag = tag;
  if (label) s.label = label;
  if (anchor) s.anchor = cleanId(anchor, undefined);
  return s;
}

/** A share of 100 as a span of 12 (at least 1). */
export const spanOf = (percent) => (Number.isFinite(percent) && percent > 0 ? Math.max(1, Math.min(12, Math.round((percent / 100) * 12))) : undefined);

/** A color the brand check can read: #hex, rgb(), or null. Elementor's global colors are dropped (the theme decides). */
export function colorOf(v) {
  const s = String(v ?? '').trim();
  if (/^#[0-9a-f]{3,8}$/i.test(s) || /^rgba?\([\d\s.,%]+\)$/i.test(s) || /^hsla?\([\d\s.,%deg]+\)$/i.test(s)) return s;
  return null;
}

/**
 * How many widgets sections hold: what is inside Boxes counted, a Box itself
 * not (an empty Box shows nothing), Raw HTML blocks counted. A page or header
 * that comes to 0 came over EMPTY and is never reported as imported
 * (D-IMPORTER-ATOMIC-EMPTY).
 */
export function widgetCount(sections) {
  const inList = (list) => (list || []).reduce((n, w) => n + (w.type === 'group' ? 0 : 1) + inList(w.children), 0);
  return (sections || []).reduce((n, s) => n + (s.columns || []).reduce((m, c) => m + inList(c.widgets), 0), 0);
}

/** Elementor's { top, right, bottom, left, unit } as our Sides (px only). */
export function sidesOf(v) {
  if (!v || typeof v !== 'object' || (v.unit && v.unit !== 'px')) return null;
  const out = {};
  for (const k of ['top', 'right', 'bottom', 'left']) {
    const n = Number(v[k]);
    if (v[k] !== '' && Number.isFinite(n)) out[k] = n;
  }
  return Object.keys(out).length ? out : null;
}

/** A form's field kind in our Form widget. */
export function fieldKind(t) {
  const k = String(t || 'text').toLowerCase();
  if (['email', 'tel', 'textarea', 'select', 'radio', 'checkbox', 'acceptance', 'number', 'date'].includes(k)) return k;
  if (k === 'phone') return 'tel';
  if (k === 'url' || k === 'text' || k === 'password') return 'text';
  if (k === 'time') return 'text';
  return null;
}

export const fieldName = (label, fallback) => cleanId(String(label || fallback || 'field').toLowerCase().replace(/[^a-z0-9]+/g, '_'), fallback || 'field').replace(/-/g, '_').slice(0, 40);

/** Words written safely as text inside HTML. */
export const escText = escapeText;

export { isEl, textOf };

export default { iconFromSvg, W, keepAsHtml, finishCss, widgetCount, makeContext, column, section, spanOf, colorOf, sidesOf, richOf, plain, cleanId, idHash, linkValue, imageValue, mapPath, barePath, fieldKind, fieldName, MAX_BOX_DEPTH };

/* ── icons ────────────────────────────────────────────────────────────────── */

const SVG_TAGS = new Set(['path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon', 'g']);
const SVG_ATTRS = new Set(['d', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'width', 'height', 'points', 'transform', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'fill-rule', 'clip-rule', 'opacity', 'fill-opacity', 'stroke-opacity']);

/**
 * An icon the old page drew as inline SVG (Elementor's icons, a theme's) as our
 * icon value: its drawing kept, cleaned the way the Portal's design/icons.ts
 * sanitizeSvg cleans an uploaded one (shapes and their geometry only). null
 * when there is no SVG (an icon font draws it; the widget is kept as HTML).
 */
export function iconFromSvg(svg, name = 'icon') {
  if (!isEl(svg, 'svg')) return null;
  const vb = String(svg.attrs.viewbox || svg.attrs.viewBox || '').trim();
  const viewBox = /^[\d.\s-]+$/.test(vb) && vb.split(/\s+/).length === 4 ? vb : '0 0 24 24';
  const walk = (n) => (n.children || []).map((c) => {
    if (c.type !== 'el' || !SVG_TAGS.has(c.tag)) return '';
    const a = Object.entries(c.attrs).filter(([k, v]) => SVG_ATTRS.has(k) && !/url\(|javascript:/i.test(v)).map(([k, v]) => ` ${k}="${String(v).replace(/"/g, '&quot;')}"`).join('');
    return `<${c.tag}${a}>${walk(c)}</${c.tag}>`;
  }).join('');
  const inner = walk(svg);
  if (!inner) return null;
  return { name: cleanId(name, 'icon'), svg: inner, viewBox, paint: 'fill' };
}
