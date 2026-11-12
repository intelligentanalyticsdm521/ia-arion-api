// lib/siteMigration/htmlTree.js — a small, tolerant HTML reader for bringing a
// website over (SCOPE_ARION_REDESIGN_ONE_BUILDER_STATIC_SITES_2026-10-22,
// "move the existing sites, keeping every URL"). arion-api has no HTML parser
// dependency and the shared node_modules must not change, so this is ours:
// enough of the HTML parsing rules for what WordPress, Elementor and hand-made
// sites send (void elements, raw text in script/style, the implied closes of
// p, li, td, option), never a browser.
//
// Pure: a string in, a tree out. Nodes:
//   { type: 'root', children }
//   { type: 'el', tag, attrs: { name: value }, children, parent }
//   { type: 'text', text, parent }       text as written (entities NOT decoded)
//   { type: 'comment', text, parent }

export const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style', 'textarea', 'title', 'noscript', 'template', 'xmp']);
/** Opening one of these closes an open <p>. */
const CLOSES_P = new Set(['address', 'article', 'aside', 'blockquote', 'details', 'div', 'dl', 'fieldset', 'figcaption', 'figure', 'footer', 'form',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'main', 'menu', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul']);
/** Opening the key closes an open element of the listed tags, up to the listed boundary. */
const IMPLIED = {
  li: { close: ['li'], stop: ['ul', 'ol', 'menu'] },
  dt: { close: ['dt', 'dd'], stop: ['dl'] },
  dd: { close: ['dt', 'dd'], stop: ['dl'] },
  tr: { close: ['tr', 'td', 'th'], stop: ['table', 'thead', 'tbody', 'tfoot'] },
  td: { close: ['td', 'th'], stop: ['tr', 'table'] },
  th: { close: ['td', 'th'], stop: ['tr', 'table'] },
  option: { close: ['option'], stop: ['select', 'datalist', 'optgroup'] },
  thead: { close: ['tbody', 'tfoot'], stop: ['table'] },
  tbody: { close: ['thead', 'tbody', 'tfoot'], stop: ['table'] },
  tfoot: { close: ['thead', 'tbody'], stop: ['table'] },
};

const ATTR_RE = /([^\s"'>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;

function parseAttrs(src) {
  const attrs = {};
  ATTR_RE.lastIndex = 0;
  let m;
  while ((m = ATTR_RE.exec(src))) {
    const name = m[1].toLowerCase();
    if (name in attrs) continue;
    const raw = m[2] ?? m[3] ?? m[4];
    attrs[name] = raw === undefined ? '' : decodeEntities(raw);
  }
  return attrs;
}

/** Parse HTML into a tree. Never throws. */
export function parseHtml(html) {
  const s = String(html ?? '');
  const root = { type: 'root', tag: '#root', attrs: {}, children: [], parent: null };
  const stack = [root];
  const top = () => stack[stack.length - 1];
  const add = (n) => { n.parent = top(); top().children.push(n); };
  const openIndex = (tag, stops = []) => {
    for (let i = stack.length - 1; i > 0; i--) {
      if (stack[i].tag === tag) return i;
      if (stops.includes(stack[i].tag)) return -1;
    }
    return -1;
  };
  const closeTo = (i) => { if (i > 0) stack.length = i; };
  let i = 0;
  const n = s.length;
  while (i < n) {
    const lt = s.indexOf('<', i);
    if (lt < 0) { add({ type: 'text', text: s.slice(i) }); break; }
    if (lt > i) add({ type: 'text', text: s.slice(i, lt) });
    if (s.startsWith('<!--', lt)) {
      const end = s.indexOf('-->', lt + 4);
      add({ type: 'comment', text: s.slice(lt + 4, end < 0 ? n : end) });
      i = end < 0 ? n : end + 3;
      continue;
    }
    if (s[lt + 1] === '!' || s[lt + 1] === '?') { // doctype, CDATA, processing instruction
      const end = s.indexOf('>', lt);
      i = end < 0 ? n : end + 1;
      continue;
    }
    if (s[lt + 1] === '/') {
      const m = /^<\/\s*([a-zA-Z][a-zA-Z0-9:-]*)[^>]*>?/.exec(s.slice(lt, lt + 200));
      if (!m) { add({ type: 'text', text: '<' }); i = lt + 1; continue; }
      const tag = m[1].toLowerCase();
      const at = openIndex(tag);
      if (at > 0) closeTo(at);
      else if (tag === 'p') add({ type: 'el', tag: 'p', attrs: {}, children: [] }); // a stray </p> is an empty paragraph
      i = lt + m[0].length;
      continue;
    }
    const m = /^<([a-zA-Z][a-zA-Z0-9:-]*)/.exec(s.slice(lt, lt + 100));
    if (!m) { add({ type: 'text', text: '<' }); i = lt + 1; continue; }
    // The end of the tag: the first > outside quotes.
    let j = lt + m[0].length;
    let q = null;
    for (; j < n; j++) {
      const c = s[j];
      if (q) { if (c === q) q = null; } else if (c === '"' || c === "'") q = c; else if (c === '>') break;
    }
    const tag = m[1].toLowerCase();
    const inner = s.slice(lt + m[0].length, j);
    const selfClosing = /\/\s*$/.test(inner);
    const el = { type: 'el', tag, attrs: parseAttrs(selfClosing ? inner.replace(/\/\s*$/, '') : inner), children: [] };
    i = j + 1;
    if (CLOSES_P.has(tag)) { const p = openIndex('p', ['button', 'table', 'td', 'th', 'li']); if (p > 0) closeTo(p); }
    const imp = IMPLIED[tag];
    if (imp) for (const t of imp.close) { const at = openIndex(t, imp.stop); if (at > 0) { closeTo(at); break; } }
    add(el);
    if (VOID.has(tag) || selfClosing) continue;
    if (RAW.has(tag)) {
      const re = new RegExp(`</${tag}\\s*>`, 'i');
      const rest = s.slice(i);
      const em = re.exec(rest);
      const body = em ? rest.slice(0, em.index) : rest;
      if (body) el.children.push({ type: 'text', text: body, parent: el, raw: true });
      i = em ? i + em.index + em[0].length : n;
      continue;
    }
    stack.push(el);
  }
  return root;
}

/* ── entities ──────────────────────────────────────────────────────────── */

const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–',
  rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', copy: '©', reg: '®', trade: '™',
  bull: '•', middot: '·', rarr: '→', larr: '←', times: '×', deg: '°', laquo: '«', raquo: '»',
  eacute: 'é', egrave: 'è', aacute: 'á', oacute: 'ó', uacute: 'ú', iacute: 'í', ntilde: 'ñ',
  uuml: 'ü', ouml: 'ö', auml: 'ä', ccedil: 'ç', frac12: '½', cent: '¢', pound: '£', euro: '€',
  sect: '§', para: '¶', check: '✓', star: '☆', hearts: '♥', zwj: '‍', zwnj: '‌', shy: '­',
};

/** Decode HTML entities once. */
export function decodeEntities(s) {
  return String(s ?? '').replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]*);?/g, (whole, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole;
    }
    const v = NAMED[e] ?? NAMED[e.toLowerCase()];
    return v === undefined ? whole : v;
  });
}

const escText = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/* ── reading the tree ──────────────────────────────────────────────────── */

export const isEl = (n, tag) => !!n && n.type === 'el' && (!tag || n.tag === tag);

export function classes(n) {
  return isEl(n) ? String(n.attrs.class || '').split(/\s+/).filter(Boolean) : [];
}

export function hasClass(n, c) {
  return classes(n).includes(c);
}

export function attr(n, name) {
  return isEl(n) ? (n.attrs[name] ?? null) : null;
}

export const elements = (n) => (n?.children || []).filter((c) => c.type === 'el');

/** Every element under n (depth first, document order) that pred accepts. */
export function findAll(n, pred, out = []) {
  for (const c of n?.children || []) {
    if (c.type !== 'el') continue;
    if (pred(c)) out.push(c);
    findAll(c, pred, out);
  }
  return out;
}

/** The first element under n that pred accepts, or null. */
export function find(n, pred) {
  for (const c of n?.children || []) {
    if (c.type !== 'el') continue;
    if (pred(c)) return c;
    const hit = find(c, pred);
    if (hit) return hit;
  }
  return null;
}

/** Like findAll, but does not look inside a match. */
export function findOuter(n, pred, out = []) {
  for (const c of n?.children || []) {
    if (c.type !== 'el') continue;
    if (pred(c)) out.push(c); else findOuter(c, pred, out);
  }
  return out;
}

export function closest(n, pred) {
  for (let p = n?.parent; p; p = p.parent) if (p.type === 'el' && pred(p)) return p;
  return null;
}

/** The plain words under n, entities decoded, white space collapsed. Script and style say nothing. */
export function textOf(n) {
  const parts = [];
  const walk = (x) => {
    if (x.type === 'text') { parts.push(decodeEntities(x.text)); return; }
    if (x.type !== 'el' && x.type !== 'root') return;
    if (x.type === 'el' && (x.tag === 'script' || x.tag === 'style' || x.tag === 'noscript' || x.tag === 'template')) return;
    if (x.type === 'el' && x.tag === 'br') { parts.push(' '); return; }
    for (const c of x.children) walk(c);
    if (x.type === 'el' && !INLINE.has(x.tag)) parts.push(' ');
  };
  walk(n);
  return parts.join('').replace(/[\s ]+/g, ' ').trim();
}

export const INLINE = new Set(['a', 'abbr', 'b', 'bdi', 'bdo', 'cite', 'code', 'data', 'dfn', 'em', 'i', 'kbd', 'mark', 'q', 's', 'samp', 'small',
  'span', 'strong', 'sub', 'sup', 'time', 'u', 'var', 'wbr', 'del', 'ins', 'font', 'label']);

/** The HTML of n's children. */
export function innerHtml(n) {
  return (n?.children || []).map(outerHtml).join('');
}

/** n written back as HTML. */
export function outerHtml(n) {
  if (!n) return '';
  if (n.type === 'text') return n.raw ? n.text : n.text; // kept as written
  if (n.type === 'comment') return '';
  if (n.type === 'root') return innerHtml(n);
  const a = Object.entries(n.attrs).map(([k, v]) => (v === '' && BOOL_ATTR.has(k) ? ` ${k}` : ` ${k}="${escAttr(v)}"`)).join('');
  if (VOID.has(n.tag)) return `<${n.tag}${a}>`;
  return `<${n.tag}${a}>${innerHtml(n)}</${n.tag}>`;
}

const BOOL_ATTR = new Set(['async', 'defer', 'hidden', 'disabled', 'checked', 'selected', 'required', 'multiple', 'readonly', 'open', 'novalidate', 'autoplay', 'controls', 'loop', 'muted', 'playsinline', 'allowfullscreen', 'itemscope']);

/** Text written safely as HTML. */
export const escapeText = escText;
export const escapeAttr = escAttr;

/** Every class name used anywhere under n (n included), and every id. */
export function namesUsed(n) {
  const cls = new Set();
  const ids = new Set();
  const walk = (x) => {
    if (x.type !== 'el') { (x.children || []).forEach(walk); return; }
    for (const c of classes(x)) cls.add(c);
    if (x.attrs.id) ids.add(x.attrs.id);
    x.children.forEach(walk);
  };
  walk(n);
  return { classes: cls, ids };
}

/** The <head>'s facts a page carries: title, description, robots, canonical, social picture, the stylesheets in order. */
export function headFacts(doc) {
  const metas = findAll(doc, (e) => e.tag === 'meta');
  const meta = (key, by = 'name') => {
    const m = metas.find((e) => String(e.attrs[by] || '').toLowerCase() === key);
    return m ? String(m.attrs.content || '').trim() : null;
  };
  const title = find(doc, (e) => e.tag === 'title');
  const links = findAll(doc, (e) => e.tag === 'link');
  const canonical = links.find((e) => String(e.attrs.rel || '').toLowerCase() === 'canonical');
  const styles = [];
  // Stylesheets and <style> blocks in document order (the cascade order).
  findAll(doc, (e) => (e.tag === 'link' && /\bstylesheet\b/i.test(e.attrs.rel || '') && !!e.attrs.href && !/\bprint\b/i.test(e.attrs.media || '')) || (e.tag === 'style'))
    .forEach((e) => {
      if (e.tag === 'link') styles.push({ href: e.attrs.href, media: e.attrs.media || null });
      else styles.push({ text: innerHtml(e), media: e.attrs.media || null });
    });
  return {
    title: title ? textOf(title) : null,
    description: meta('description'),
    robots: meta('robots'),
    ogImage: meta('og:image', 'property'),
    ogSiteName: meta('og:site_name', 'property'),
    canonical: canonical ? canonical.attrs.href : null,
    generator: meta('generator'),
    styles,
    lang: (find(doc, (e) => e.tag === 'html')?.attrs.lang) || null,
  };
}

export default { parseHtml, decodeEntities, classes, hasClass, attr, elements, findAll, find, findOuter, closest, textOf, innerHtml, outerHtml, namesUsed, headFacts, isEl, escapeText, escapeAttr, VOID, INLINE };
