// lib/siteMigration/elementorAtomic.js — Elementor 4's "atomic" elements
// (D-IMPORTER-ATOMIC-EMPTY, 16 Nov 2026). Elementor 4 builds a page from new
// elements that look nothing like Elementor 3's:
//
//   containers   elType "e-flexbox" (display:flex, row by default),
//                "e-div-block" (display:block), "e-grid"; any other "e-*"
//                elType holds elements the same way
//   widgets      elType "widget" with widgetType "e-heading", "e-paragraph",
//                "e-button", "e-image", "e-svg", "e-divider", "e-youtube",
//                "e-self-hosted-video", ... (Elementor source,
//                modules/atomic-widgets/elements/*: get_element_type and
//                define_props_schema)
//   settings     typed values: { $$type: 'string', value: 'Hello' },
//                link { destination: url | query, isTargetBlank }, image
//                { src: { id | url, alt }, size }, svg { id | url }; text props
//                are escaped HTML (or html-v2/v3 { content, children })
//   looks        in style classes ("e-<id>-<hash>" local, others global) the
//                published stylesheet writes as ".elementor .e-<id>-<hash>{...}"
//
// Published, an atomic widget is the bare tag (<h1>, <p>, <a>, <img>, <hr>)
// carrying data-e-type="widget", data-id and its base class ("e-heading-base"),
// never Elementor 3's data-element_type / data-widget_type, which is why the
// importer read RII's pages as empty.
//
// This reads both (Elementor's data through the plugin, the published page
// without it) into ONE plain shape, then turns that into the Elementor 3
// widget the converter already maps (heading, text-editor, button, image,
// icon, divider, video). A type with no mapping returns null and the caller
// keeps it as its published HTML, named on the report.
//
// Pure: nodes and the page's stylesheets in, plain values out.

import { find, hasClass, classes, textOf, innerHtml, attr } from './htmlTree.js';
import { itemsOf, splitSelectors } from './cssPick.js';
import { colorOf, plain } from './build.js';

/** The atomic widget types this file turns into Website Studio widgets. */
export const ATOMIC_MAPPED = new Set(['e-heading', 'e-paragraph', 'e-button', 'e-image', 'e-svg', 'e-divider', 'e-youtube', 'e-self-hosted-video']);

/** A container of Elementor 4 (e-flexbox, e-div-block, e-grid, or another e-* element that holds elements). */
export const isAtomicContainer = (node) => !!node && typeof node.elType === 'string' && node.elType.startsWith('e-');

/** An Elementor 4 widget. */
export const isAtomicWidget = (node) => !!node && node.elType === 'widget' && /^e-/.test(String(node.widgetType || ''));

/* ── typed values ───────────────────────────────────────────────────────── */

/** A typed value ({ $$type, value }) as plain JavaScript, all the way down. */
export function unwrap(v) {
  if (Array.isArray(v)) return v.map(unwrap);
  if (v && typeof v === 'object') {
    if ('$$type' in v) return unwrap(v.value);
    const out = {};
    for (const [k, x] of Object.entries(v)) out[k] = unwrap(x);
    return out;
  }
  return v;
}

/** A text prop (string, escaped HTML, or html-v2/v3 { content }) as its HTML text. */
export function textProp(v) {
  const x = unwrap(v);
  if (x == null) return '';
  if (typeof x === 'string' || typeof x === 'number') return String(x);
  if (typeof x === 'object' && 'content' in x) return textProp(x.content);
  return '';
}

/** A link prop as { url, is_external } (Elementor 3's shape), or null (none, or a link to a post by its id only). */
export function linkProp(v) {
  const x = unwrap(v);
  if (!x || typeof x !== 'object') return null;
  const d = x.destination;
  const url = typeof d === 'string' ? d : (d && typeof d === 'object' && typeof d.url === 'string' ? d.url : '');
  if (!url) return null;
  return { url, is_external: !!x.isTargetBlank };
}

/* ── the plain shape, from Elementor's data ─────────────────────────────── */

/**
 * An atomic widget's settings, unwrapped, as one plain shape:
 * { title|text|html, tag, link, image: { url, id, alt }, svgUrl, source }.
 */
export function plainFromData(node) {
  const s = node.settings || {};
  const t = node.widgetType;
  const out = { link: linkProp(s.link) };
  if (t === 'e-heading') { out.html = textProp(s.title ?? s.text ?? s.content ?? s.heading); out.tag = textProp(s.tag) || 'h2'; }
  if (t === 'e-paragraph') { out.html = textProp(s.paragraph ?? s.text ?? s.content); out.tag = textProp(s.tag) || 'p'; }
  if (t === 'e-button') out.html = textProp(s.text);
  if (t === 'e-image') {
    const img = unwrap(s.image) || {};
    const src = img.src || {};
    out.image = { url: typeof src.url === 'string' ? src.url : '', id: src.id ?? null, alt: typeof src.alt === 'string' ? src.alt : '' };
  }
  if (t === 'e-svg') { const v = unwrap(s.svg) || {}; out.svgUrl = typeof v.url === 'string' ? v.url : ''; }
  if (t === 'e-youtube') out.source = textProp(s.source);
  if (t === 'e-self-hosted-video') { const v = unwrap(s.source) || {}; out.source = typeof v === 'string' ? v : (typeof v.url === 'string' ? v.url : ''); }
  return out;
}

/* ── the plain shape, from the published page ───────────────────────────── */

const linkClass = (el, kind) => find(el, (e) => e.tag === 'a' && hasClass(e, `e-${kind}-link-base`));

/** The atomic widget type a published element is ("e-heading"), from its base class; null when it is not one. */
export function atomicTypeOfDom(el) {
  if (!el || el.type !== 'el') return null;
  for (const c of classes(el)) {
    const m = /^e-([a-z][a-z-]*?)-base$/.exec(c);
    if (m && !/-link$/.test(m[1]) && m[1] !== 'flexbox' && m[1] !== 'div-block' && m[1] !== 'grid') return `e-${m[1]}`;
  }
  // A linked picture: the link carries the widget's marks, the picture its base class.
  if (hasClass(el, 'e-image-link-base') || find(el, (e) => e.tag === 'img' && hasClass(e, 'e-image-base'))) return 'e-image';
  return null;
}

/** The biggest picture of an img (its srcset), the lazy loader's real address first. */
export function imgSrc(img) {
  if (!img) return '';
  const set = img.attrs.srcset || img.attrs['data-srcset'] || '';
  const best = set.split(',').map((p) => p.trim().split(/\s+/)).filter((x) => x[0]).sort((a, b) => parseInt(b[1] || '0', 10) - parseInt(a[1] || '0', 10))[0];
  const src = img.attrs['data-src'] || img.attrs['data-lazy-src'] || img.attrs['data-src-img'] || img.attrs.src || '';
  if (best && /\d+w$/.test(best[1] || '') && parseInt(best[1], 10) > Number(img.attrs.width || 0)) return best[0];
  return /^data:/i.test(src) ? '' : src;
}

/** An atomic widget's plain shape read from its published HTML. */
export function plainFromDom(type, el) {
  const out = { link: null };
  const linkOf = (a) => (a && a.attrs.href ? { url: a.attrs.href, is_external: a.attrs.target === '_blank' } : null);
  if (type === 'e-heading' || type === 'e-paragraph') {
    const a = linkClass(el, type === 'e-heading' ? 'heading' : 'paragraph');
    // The whole widget linked: the link wraps its words (the widget's link prop).
    if (a && textOf(a) === textOf(el)) { out.link = linkOf(a); out.html = innerHtml(a).trim(); } else out.html = innerHtml(el).trim();
    out.tag = el.tag;
  } else if (type === 'e-button') {
    out.html = innerHtml(el).trim();
    out.link = el.tag === 'a' ? linkOf(el) : null;
  } else if (type === 'e-image') {
    const img = el.tag === 'img' ? el : find(el, (e) => e.tag === 'img');
    out.image = { url: imgSrc(img), id: null, alt: img?.attrs.alt || '' };
    out.link = el.tag === 'a' ? linkOf(el) : null;
  } else if (type === 'e-svg') {
    out.link = el.tag === 'a' ? linkOf(el) : null;
  } else if (type === 'e-youtube') {
    let ds = {};
    try { ds = JSON.parse(attr(el, 'data-settings') || '{}') || {}; } catch { ds = {}; }
    out.source = textProp(ds.source) || (find(el, (e) => e.tag === 'iframe')?.attrs.src || '');
  } else if (type === 'e-self-hosted-video') {
    const v = el.tag === 'video' ? el : find(el, (e) => e.tag === 'video');
    out.source = v?.attrs.src || find(v, (e) => e.tag === 'source')?.attrs.src || '';
  }
  return out;
}

/* ── into the Elementor 3 widget the converter maps ─────────────────────── */

const LEVEL = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'div', 'span']);

/**
 * An atomic widget (plain shape p, the published element el or null) as the
 * Elementor 3 widget node elementorJson.js maps, or null when there is none.
 * A picture saved by its Media Library id only takes its address from the page.
 */
export function classicOf(node, p, el) {
  const t = node.widgetType;
  const base = { id: node.id, elType: 'widget', elements: [], _atomic: t };
  switch (t) {
    case 'e-heading': {
      if (!String(p.html || '').trim()) return null;
      return { ...base, widgetType: 'heading', settings: { title: p.html, header_size: LEVEL.has(p.tag) ? p.tag : 'h2', ...(p.link ? { link: p.link } : {}) } };
    }
    case 'e-paragraph': {
      if (!String(p.html || '').trim()) return null;
      const href = p.link ? String(p.link.url).replace(/"/g, '&quot;') : '';
      const body = p.link ? `<a href="${href}"${p.link.is_external ? ' target="_blank"' : ''}>${p.html}</a>` : p.html;
      return { ...base, widgetType: 'text-editor', settings: { editor: `<p>${body}</p>` } };
    }
    case 'e-button': {
      const text = plain(p.html);
      if (!text) return null;
      return { ...base, widgetType: 'button', settings: { text, ...(p.link ? { link: p.link } : {}) } };
    }
    case 'e-image': {
      const fromPage = el ? plainFromDom('e-image', el).image : null;
      const url = p.image?.url || fromPage?.url || '';
      if (!url) return null;
      return { ...base, widgetType: 'image', settings: { image: { url, alt: p.image?.alt || fromPage?.alt || '' }, ...(p.link ? { link_to: 'custom', link: p.link } : {}) } };
    }
    case 'e-svg': return { ...base, widgetType: 'icon', settings: { selected_icon: { value: 'svg' }, ...(p.link ? { link: p.link } : {}) } };
    case 'e-divider': return { ...base, widgetType: 'divider', settings: {} };
    case 'e-youtube': return p.source ? { ...base, widgetType: 'video', settings: { video_type: 'youtube', youtube_url: p.source } } : null;
    case 'e-self-hosted-video': return p.source ? { ...base, widgetType: 'video', settings: { video_type: 'hosted', hosted_url: { url: p.source } } } : null;
    default: return null;
  }
}

/* ── looks: the style classes in the published stylesheet ──────────────── */

/** The style classes an atomic element carries (its own and global), never Elementor's base ones. */
export function styleClasses(node, el) {
  const fromData = unwrap(node?.settings?.classes);
  const list = [...(Array.isArray(fromData) ? fromData : []), ...classes(el)];
  return [...new Set(list.map(String))].filter((c) => /^[A-Za-z_][\w-]*$/.test(c) && !/^(elementor|e-con$|e-atomic-element$|e-default-|e-[a-z-]+-base$|e-lazyloaded$|lazyload)/.test(c));
}

/** Every ".elementor .X{...}" / ".X{...}" rule of a sheet outside @media, by class (read once per sheet). */
function classIndex(sh) {
  if (sh._atomicIndex) return sh._atomicIndex;
  const map = new Map();
  for (const it of itemsOf(sh)) {
    if (it.kind !== 'rule') continue;
    for (const sel of splitSelectors(it.selector)) {
      const m = /^(?:\.elementor\s+)?\.([A-Za-z_][\w-]*)$/.exec(sel.trim());
      if (!m) continue;
      const decls = map.get(m[1]) || {};
      for (const d of it.body.split(';')) {
        const x = /^\s*([a-zA-Z-]+)\s*:\s*([\s\S]+?)\s*$/.exec(d);
        if (x) decls[x[1].toLowerCase()] = x[2].replace(/\s*!important$/, '');
      }
      map.set(m[1], decls);
    }
  }
  Object.defineProperty(sh, '_atomicIndex', { value: map, enumerable: false });
  return map;
}

/** The desktop declarations an atomic element's style classes set (its own local class wins over global ones). */
export function atomicDecls(sheets, names) {
  const out = {};
  const ordered = [...names.filter((c) => /^e-[0-9a-f]{6,8}-[0-9a-f]{6,8}$/.test(c)), ...names.filter((c) => !/^e-[0-9a-f]{6,8}-[0-9a-f]{6,8}$/.test(c))];
  for (const c of ordered) {
    for (const sh of sheets || []) {
      if (!String(sh.text || '').includes(c)) continue;
      const d = classIndex(sh).get(c);
      if (d) for (const [k, v] of Object.entries(d)) if (!(k in out)) out[k] = v;
    }
  }
  return out;
}

const px = (v) => { const m = /^(-?[\d.]+)px$/.exec(String(v || '').trim()); return m ? Number(m[1]) : null; };

/** "rgb(26 26 20 / .85)" -> { color: 'rgb(26, 26, 20)', opacity: 0.85 }; a plain color -> { color, opacity: 1 }. */
export function colorAndAlpha(v) {
  const s = String(v || '').trim();
  const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*(?:[/,]\s*([\d.]+%?))?\s*\)$/i.exec(s);
  if (m) {
    const a = m[4] == null ? 1 : (m[4].endsWith('%') ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]));
    return { color: `rgb(${m[1]}, ${m[2]}, ${m[3]})`, opacity: Number.isFinite(a) ? Math.max(0, Math.min(1, a)) : 1 };
  }
  const c = colorOf(s);
  return c ? { color: c, opacity: 1 } : null;
}

/** CSS padding (shorthand and the logical sides Elementor 4 writes), px only, as our Sides. */
export function paddingOf(d) {
  const out = {};
  const short = String(d.padding || '').trim().split(/\s+/).filter(Boolean).map(px);
  if (short.length && short.every((x) => x !== null)) {
    const [t, r = t, b = t, l = r] = short;
    Object.assign(out, { top: t, right: r, bottom: b, left: l });
  }
  for (const [k, side] of [['padding-top', 'top'], ['padding-right', 'right'], ['padding-bottom', 'bottom'], ['padding-left', 'left'], ['padding-block-start', 'top'], ['padding-block-end', 'bottom'], ['padding-inline-start', 'left'], ['padding-inline-end', 'right']]) {
    const n = px(d[k]);
    if (n !== null) out[side] = n;
  }
  return Object.keys(out).length ? out : null;
}

/** A widget's simple look from its classes: color, background, size, weight, alignment. */
export function widgetLook(decls) {
  const base = {};
  const c = colorAndAlpha(decls.color);
  if (c && c.opacity === 1) base.color = c.color;
  const bg = colorAndAlpha(decls['background-color']);
  if (bg && bg.opacity === 1) base.background = bg.color;
  const fs = px(decls['font-size']);
  if (fs && fs > 0) base.fontSize = fs;
  const fw = Number(decls['font-weight']);
  if (Number.isFinite(fw) && fw >= 100 && fw <= 900) base.fontWeight = fw;
  if (['left', 'center', 'right', 'justify'].includes(decls['text-align'])) base.align = decls['text-align'];
  return Object.keys(base).length ? { base } : null;
}

/** A container's look from its classes: background color, picture (and the color laid over it), padding. */
export function boxDecls(decls) {
  const base = {};
  const bg = colorAndAlpha(decls['background-color']);
  if (bg && bg.opacity === 1) base.background = bg.color;
  const img = String(decls['background-image'] || decls.background || '');
  const url = /url\(\s*["']?([^"')\s]+)["']?\s*\)/.exec(img)?.[1] || null;
  // The first color of a gradient over the picture (Elementor 4's overlay): kept as the overlay.
  const grad = /linear-gradient\([^,]*,\s*(rgba?\([^)]*\)|#[0-9a-f]{3,8})/i.exec(img)?.[1];
  const pad = paddingOf(decls);
  if (pad) base.padding = pad;
  const mh = px(decls['min-height']);
  if (mh) base.minHeight = mh;
  return { base, url, overlay: url && grad ? colorAndAlpha(grad) : null };
}

/** Is this container laid out in a row? e-flexbox is a row unless its classes say column; the others stack. */
export function atomicIsRow(node, decls) {
  const dir = decls['flex-direction'];
  if (dir) return /^row/.test(dir);
  return node.elType === 'e-flexbox';
}

export default { ATOMIC_MAPPED, isAtomicContainer, isAtomicWidget, unwrap, textProp, linkProp, plainFromData, plainFromDom, atomicTypeOfDom, classicOf, styleClasses, atomicDecls, widgetLook, boxDecls, atomicIsRow, colorAndAlpha, paddingOf, imgSrc };
