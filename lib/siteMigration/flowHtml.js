// lib/siteMigration/flowHtml.js — a page that is not Elementor's (a WordPress
// page written in the block editor or the classic editor, or a hand-made HTML
// page) as Website Studio sections.
//
// THE READING: the page's main content (main, article, the WordPress content
// area, else the body without its header, footer and menus); each top-level
// block (a section, a group, a div that holds blocks) becomes a section; the
// block editor's columns become columns; inside, headings, paragraphs and
// lists, pictures, buttons, videos, maps, forms and dividers become our
// widgets. Anything else that carries content (a table, an embedded widget, a
// drawing) is kept as HTML with its look, named on the report.
//
// Pure: the page's tree and the context in, sections out.

import { W, keepAsHtml, column, section, linkValue, imageValue, fieldKind, fieldName, plain, richOf } from './build.js';
import { parseHtml, find, findAll, textOf, innerHtml, outerHtml, classes, hasClass, isEl, INLINE, elements } from './htmlTree.js';

const TEXTY = new Set(['p', 'ul', 'ol', 'blockquote', 'dl', 'address', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const SKIP = new Set(['script', 'style', 'noscript', 'template', 'link', 'meta', 'nav', 'button', 'input', 'select', 'textarea']);
const CONTAINER = new Set(['div', 'section', 'article', 'main', 'aside', 'header', 'footer', 'figure', 'span', 'center', 'font']);

/** The page's main content element (or the body). */
export function mainContent(doc) {
  const body = find(doc, (e) => e.tag === 'body') || doc;
  return find(body, (e) => e.tag === 'main' || e.attrs.role === 'main')
    || find(body, (e) => hasClass(e, 'entry-content') || hasClass(e, 'wp-block-post-content') || hasClass(e, 'page-content') || e.attrs.id === 'content' || e.attrs.id === 'main')
    || find(body, (e) => e.tag === 'article')
    || body;
}

const isButtonLink = (a) => isEl(a, 'a') && (/\b(btn|button|wp-block-button__link|cta)\b/i.test(a.attrs.class || '') || a.attrs.role === 'button');
const hasBlockChild = (e) => elements(e).some((c) => !INLINE.has(c.tag) && c.tag !== 'br' && c.tag !== 'img');

function videoUrl(src) {
  const s = String(src || '');
  const yt = /(?:youtube(?:-nocookie)?\.com\/embed\/|youtu\.be\/)([\w-]{6,})/i.exec(s);
  if (yt) return `https://www.youtube.com/watch?v=${yt[1]}`;
  const vm = /player\.vimeo\.com\/video\/(\d+)/i.exec(s);
  if (vm) return `https://vimeo.com/${vm[1]}`;
  return null;
}

function mapAddress(src) {
  try {
    const u = new URL(String(src || ''));
    if (!/google\.[a-z.]+$/i.test(u.hostname) || !/\/maps/.test(u.pathname)) return null;
    return u.searchParams.get('q') || u.searchParams.get('query') || null;
  } catch { return null; }
}

/** A <form> as our Form (a search form as Search). */
export function formFromDom(ctx, form) {
  if (form.attrs.role === 'search' || findAll(form, (e) => e.tag === 'input' && e.attrs.name === 's').length) return W.search(ctx, findAll(form, (e) => e.tag === 'input' && e.attrs.name === 's')[0]?.attrs.placeholder || 'Search');
  const labels = new Map(findAll(form, (e) => e.tag === 'label' && e.attrs.for).map((l) => [l.attrs.for, textOf(l)]));
  const fields = [];
  const seenRadio = new Set();
  for (const f of findAll(form, (e) => ['input', 'textarea', 'select'].includes(e.tag))) {
    const type = f.tag === 'input' ? String(f.attrs.type || 'text').toLowerCase() : f.tag;
    if (['hidden', 'submit', 'button', 'reset', 'image', 'file'].includes(type)) continue;
    if (/honeypot|hp_|url_hp|website_url|ak_|g-recaptcha|cf-turnstile/i.test(`${f.attrs.name || ''} ${f.attrs.class || ''}`) || f.attrs.tabindex === '-1') continue;
    const kind = fieldKind(type === 'checkbox' && !f.attrs.value ? 'acceptance' : type);
    if (!kind) continue;
    if ((kind === 'radio' || kind === 'checkbox') && f.attrs.name) {
      if (seenRadio.has(f.attrs.name)) continue;
      seenRadio.add(f.attrs.name);
    }
    const wrapLabel = (() => { for (let p = f.parent; p && p !== form; p = p.parent) if (p.tag === 'label') return textOf(p); return ''; })();
    const label = (f.attrs.id && labels.get(f.attrs.id)) || wrapLabel || f.attrs['aria-label'] || f.attrs.placeholder || f.attrs.name || kind;
    const field = { label: label.replace(/\s*\*\s*$/, '').trim(), name: fieldName(f.attrs.name || label, `field_${fields.length + 1}`), kind, required: 'required' in f.attrs || f.attrs['aria-required'] === 'true' };
    if (f.attrs.placeholder) field.placeholder = f.attrs.placeholder;
    if (kind === 'select') field.choices = findAll(f, (e) => e.tag === 'option').map((o) => textOf(o)).filter((x) => x && !/^(select|choose|--)/i.test(x)).join(', ');
    if (kind === 'radio' || kind === 'checkbox') field.choices = findAll(form, (e) => e.tag === 'input' && e.attrs.name === f.attrs.name).map((o) => o.attrs.value).filter(Boolean).join(', ');
    fields.push(field);
  }
  if (!fields.length) return null;
  const submit = findAll(form, (e) => (e.tag === 'button' && (e.attrs.type || 'submit') === 'submit') || (e.tag === 'input' && e.attrs.type === 'submit'))[0];
  const was = form.attrs.action ? (() => { try { return new URL(form.attrs.action, ctx.origin).host; } catch { return null; } })() : null;
  ctx.forms.push({ name: form.attrs.name || form.attrs.id || 'Form', fields: fields.length, purpose: 'contact', ...(was && was !== new URL(ctx.origin).host ? { wasSentTo: was } : {}) });
  return W.form(ctx, { fields, submit: (submit ? (submit.tag === 'input' ? submit.attrs.value : textOf(submit)) : '') || 'Send', thanks: 'Thank you. We will be in touch soon.', purpose: 'contact' });
}

/** The widgets one block makes (array). */
export function blockWidgets(ctx, el, depth = 0) {
  if (el.type === 'text') { const t = textOf({ type: 'root', children: [el] }); return t ? [W.text(ctx, `<p>${t.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p>`)] : []; }
  if (!isEl(el) || SKIP.has(el.tag)) return [];
  const t = el.tag;
  if (/^h[1-6]$/.test(t)) {
    const a = find(el, (e) => e.tag === 'a');
    const text = textOf(el);
    return text ? [W.heading(ctx, text, t, a ? linkValue(a.attrs.href, ctx) : null)] : [];
  }
  if (t === 'img') {
    const img = imageValue(el.attrs['data-src'] || el.attrs['data-lazy-src'] || el.attrs.src, el.attrs.alt, ctx, { width: el.attrs.width, height: el.attrs.height });
    return img ? [W.image(ctx, img)] : [];
  }
  if (t === 'picture') return blockWidgets(ctx, find(el, (e) => e.tag === 'img') || { type: 'comment' }, depth);
  if (t === 'figure' && find(el, (e) => e.tag === 'img') && !find(el, (e) => ['table', 'iframe', 'video'].includes(e.tag))) {
    const imgs = findAll(el, (e) => e.tag === 'img');
    if (imgs.length > 1) return [W.gallery(ctx, imgs.map((i) => imageValue(i.attrs['data-src'] || i.attrs.src, i.attrs.alt, ctx)).filter(Boolean), Math.min(4, imgs.length))];
    const i = imgs[0];
    const a = find(el, (e) => e.tag === 'a');
    const cap = find(el, (e) => e.tag === 'figcaption');
    const img = imageValue(i.attrs['data-src'] || i.attrs['data-lazy-src'] || i.attrs.src, i.attrs.alt, ctx, { width: i.attrs.width, height: i.attrs.height });
    return img ? [W.image(ctx, img, { caption: cap ? textOf(cap) : '', link: a ? linkValue(a.attrs.href, ctx) : null })] : [];
  }
  if (t === 'hr') return [W.divider(ctx)];
  if (t === 'iframe') {
    const v = videoUrl(el.attrs.src || el.attrs['data-src']);
    if (v) return [W.video(ctx, v, el.attrs.title || '')];
    const m = mapAddress(el.attrs.src || el.attrs['data-src']);
    if (m) return [W.map(ctx, m, Number(el.attrs.height) || 320)];
    return [keepAsHtml(ctx, el, { name: 'Embedded content', why: 'it shows another website inside the page' })];
  }
  if (t === 'form') { const f = formFromDom(ctx, el); return f ? [f] : []; }
  if (t === 'a' && isButtonLink(el)) return [W.button(ctx, textOf(el), linkValue(el.attrs.href, ctx, { newTab: el.attrs.target === '_blank' }))];
  if (['table', 'svg', 'canvas', 'video', 'audio', 'object', 'embed', 'pre', 'details', 'dl', 'select'].includes(t)) {
    const name = { table: 'Table', svg: 'Drawing', canvas: 'Drawing', video: 'Video file', audio: 'Audio file', pre: 'Preformatted text', details: 'Expanding block', dl: 'Definition list' }[t] || 'Embedded content';
    return [keepAsHtml(ctx, el, { name, why: 'Website Studio has no widget like it yet' })];
  }
  if (TEXTY.has(t)) {
    if (find(el, (e) => ['img', 'table', 'iframe', 'form', 'svg', 'video'].includes(e.tag))) return flowChildren(ctx, el, depth + 1);
    const html = outerHtml(el);
    const w = W.text(ctx, html);
    return w.content.body ? [w] : [];
  }
  // WordPress's own blocks.
  if (hasClass(el, 'wp-block-buttons') || hasClass(el, 'wp-block-button')) {
    return findAll(el, (e) => e.tag === 'a').map((a) => W.button(ctx, textOf(a), linkValue(a.attrs.href, ctx, { newTab: a.attrs.target === '_blank' })));
  }
  if (hasClass(el, 'wp-block-spacer')) return [W.spacer(ctx, parseInt(/height:\s*(\d+)px/.exec(el.attrs.style || '')?.[1] || '40', 10))];
  if (CONTAINER.has(t) || t === 'li') {
    if (!hasBlockChild(el)) {
      // A div that holds only words and inline bits: one paragraph (or a lone button link).
      const kids = elements(el);
      if (kids.length === 1 && isButtonLink(kids[0]) && !textOf(el).replace(textOf(kids[0]), '').trim()) return blockWidgets(ctx, kids[0], depth);
      if (kids.length === 1 && kids[0].tag === 'img') return blockWidgets(ctx, kids[0], depth);
      const text = textOf(el);
      if (!text) return find(el, (e) => e.tag === 'img') ? flowChildren(ctx, el, depth + 1) : [];
      const w = W.text(ctx, `<p>${innerHtml(el)}</p>`);
      return w.content.body ? [w] : [];
    }
    if (depth >= 4) return [keepAsHtml(ctx, el, { name: 'Layout block', why: 'it is nested deeper than Website Studio boxes go' })];
    return flowChildren(ctx, el, depth + 1);
  }
  if (INLINE.has(t)) {
    const text = textOf(el);
    return text ? [W.text(ctx, `<p>${outerHtml(el)}</p>`)] : [];
  }
  return [keepAsHtml(ctx, el, { name: 'Content block', why: 'Website Studio has no widget like it yet' })];
}

/** A container's children as widgets, with runs of words joined into one Text widget. */
export function flowChildren(ctx, el, depth = 0) {
  const out = [];
  let run = [];
  const flush = () => {
    if (!run.length) return;
    const w = W.text(ctx, run.join(''));
    if (w.content.body) out.push(w);
    run = [];
  };
  let inlineRun = [];
  const flushInline = () => {
    const html = inlineRun.join('').trim();
    if (html && textOf(parseHtml(html))) run.push(`<p>${html}</p>`);
    inlineRun = [];
  };
  for (const c of el.children || []) {
    if (c.type === 'comment') continue;
    if (c.type === 'text') { inlineRun.push(c.text); continue; }
    if (c.type !== 'el') continue;
    if ((INLINE.has(c.tag) || c.tag === 'br') && !isButtonLink(c) && !find(c, (e) => !INLINE.has(e.tag) && e.tag !== 'br')) { inlineRun.push(outerHtml(c)); continue; }
    flushInline();
    if ((c.tag === 'p' || c.tag === 'ul' || c.tag === 'ol' || c.tag === 'blockquote') && !find(c, (e) => ['img', 'table', 'iframe', 'form', 'svg', 'video'].includes(e.tag)) && !(c.tag === 'p' && elements(c).length === 1 && isButtonLink(elements(c)[0]) && textOf(c) === textOf(elements(c)[0]))) {
      run.push(outerHtml(c));
      continue;
    }
    flush();
    if (c.tag === 'p' && elements(c).length === 1 && isButtonLink(elements(c)[0])) { out.push(...blockWidgets(ctx, elements(c)[0], depth)); continue; }
    out.push(...blockWidgets(ctx, c, depth));
  }
  flushInline();
  flush();
  return out;
}

/** The text-editor's HTML (or any rich bit) as widgets: the flow converter over a fragment. */
export function flowFragment(ctx, html) {
  return flowChildren(ctx, parseHtml(html), 1);
}

/** One top-level block as a section: the block editor's columns become columns. */
function sectionOf(ctx, el) {
  const cols = hasClass(el, 'wp-block-columns') ? el : find(el, (e) => hasClass(e, 'wp-block-columns') && e.parent === el);
  if (cols) {
    const columns = elements(cols).filter((c) => hasClass(c, 'wp-block-column')).map((c) => {
      const basis = /flex-basis:\s*([\d.]+)%/.exec(c.attrs.style || '');
      return column(ctx, flowChildren(ctx, c, 1), basis ? Math.max(1, Math.min(12, Math.round(Number(basis[1]) / 100 * 12))) : undefined);
    });
    if (columns.length) return section(ctx, columns);
  }
  const widgets = el.type === 'el' && (CONTAINER.has(el.tag) && hasBlockChild(el)) ? flowChildren(ctx, el, 1) : blockWidgets(ctx, el, 1);
  return widgets.length ? section(ctx, [column(ctx, widgets)]) : null;
}

/**
 * A page's main content as sections. A top-level wrapper that only wraps is
 * looked through (down to where the page's blocks are side by side).
 */
export function convertFlow(ctx, root) {
  let el = root;
  for (let i = 0; i < 6; i++) {
    const kids = elements(el).filter((c) => !SKIP.has(c.tag) && !(c.tag === 'header' || c.tag === 'footer' || hasClass(c, 'site-header') || hasClass(c, 'site-footer')));
    const hasWords = (el.children || []).some((c) => c.type === 'text' && c.text.trim());
    if (kids.length === 1 && !hasWords && CONTAINER.has(kids[0].tag) && hasBlockChild(kids[0])) el = kids[0];
    else break;
  }
  const out = [];
  let loose = [];
  const flushLoose = () => {
    if (!loose.length) return;
    const widgets = flowChildren(ctx, { type: 'root', children: loose }, 1);
    if (widgets.length) out.push(section(ctx, [column(ctx, widgets)]));
    loose = [];
  };
  for (const c of el.children || []) {
    if (c.type === 'el' && (SKIP.has(c.tag) || c.tag === 'header' || c.tag === 'footer' || hasClass(c, 'site-header') || hasClass(c, 'site-footer'))) continue;
    const big = c.type === 'el' && (['section', 'article', 'aside'].includes(c.tag) || (c.tag === 'div' && hasBlockChild(c)) || hasClass(c, 'wp-block-group') || hasClass(c, 'wp-block-columns') || hasClass(c, 'wp-block-cover'));
    if (!big) { loose.push(c); continue; }
    flushLoose();
    const s = sectionOf(ctx, c);
    if (s) out.push(s);
  }
  flushLoose();
  return out;
}

export { richOf, plain };
export default { convertFlow, flowChildren, flowFragment, blockWidgets, mainContent, formFromDom };
