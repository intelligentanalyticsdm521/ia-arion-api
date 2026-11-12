// lib/siteMigration/cssPick.js — the old website's look for the parts we keep
// as HTML. A part kept as HTML (a page's own custom code, or a widget we have
// no equivalent for) keeps its classes; this picks, from the page's own
// stylesheets, only the rules that can style those classes, so the part looks
// as it did without carrying the whole old stylesheet (or styling anything
// else on the new page).
//
// THE RULE: a selector is kept when it names at least one class or id, and
// every class and id it names is used inside the kept HTML. A selector made of
// tags only (body, a, h1) is never kept: it would restyle the whole new page.
// @media and @supports keep their kept rules; @keyframes and @font-face are
// kept when a kept rule names them; :root custom properties are kept when a
// kept rule reads them (var(--x)). url(...) is made absolute against the
// stylesheet's own address, so the pictures it names can be copied over.
//
// Pure: CSS text in, CSS text out.

/** Split CSS into top-level items: { kind: 'rule', selector, body } | { kind: 'at', name, prelude, body|null }. */
export function parseCss(text) {
  const s = String(text ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  let i = 0;
  const n = s.length;
  while (i < n) {
    while (i < n && /\s|;/.test(s[i])) i++;
    if (i >= n) break;
    // Read the prelude up to { or ; (outside strings and parentheses).
    let j = i;
    let depthP = 0;
    let q = null;
    for (; j < n; j++) {
      const c = s[j];
      if (q) { if (c === q && s[j - 1] !== '\\') q = null; continue; }
      if (c === '"' || c === "'") { q = c; continue; }
      if (c === '(') depthP++;
      else if (c === ')') depthP = Math.max(0, depthP - 1);
      else if (depthP === 0 && (c === '{' || c === ';' || c === '}')) break;
    }
    const prelude = s.slice(i, j).trim();
    if (j >= n) break;
    if (s[j] === ';' || s[j] === '}') { // a statement (@import, @charset) or a stray brace
      if (prelude.startsWith('@')) out.push({ kind: 'at', name: atName(prelude), prelude, body: null });
      i = j + 1;
      continue;
    }
    // A block: find its matching close.
    let k = j + 1;
    let depth = 1;
    q = null;
    for (; k < n && depth > 0; k++) {
      const c = s[k];
      if (q) { if (c === q && s[k - 1] !== '\\') q = null; continue; }
      if (c === '"' || c === "'") q = c;
      else if (c === '{') depth++;
      else if (c === '}') depth--;
    }
    const body = s.slice(j + 1, k - 1);
    if (prelude.startsWith('@')) out.push({ kind: 'at', name: atName(prelude), prelude, body });
    else out.push({ kind: 'rule', selector: prelude, body: body.trim() });
    i = k;
  }
  return out;
}

const atName = (p) => (/^@([a-zA-Z-]+)/.exec(p)?.[1] || '').toLowerCase();

/** Split a selector list on top-level commas. */
export function splitSelectors(sel) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const c of String(sel)) {
    if (c === '(' || c === '[') depth++;
    if (c === ')' || c === ']') depth = Math.max(0, depth - 1);
    if (c === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const unescapeIdent = (s) => s.replace(/\\([0-9a-fA-F]{1,6}\s?|.)/g, (m, x) => (/^[0-9a-fA-F]/.test(x) && x.trim().length > 1 ? String.fromCodePoint(parseInt(x, 16)) : x.trim() || x));

/** The class names and ids a selector names (inside :not() and :is() too). */
export function namesIn(selector) {
  const sel = String(selector).replace(/\[[^\]]*\]/g, ''); // attribute values may hold dots
  const cls = [...sel.matchAll(/\.((?:[a-zA-Z0-9_-]|\\.)+)/g)].map((m) => unescapeIdent(m[1]));
  const ids = [...sel.matchAll(/#((?:[a-zA-Z0-9_-]|\\.)+)/g)].map((m) => unescapeIdent(m[1]));
  return { cls, ids };
}

/** Is this selector one we keep for the names used? */
export function selectorFits(selector, used) {
  const { cls, ids } = namesIn(selector);
  if (!cls.length && !ids.length) return false;
  return cls.every((c) => used.classes.has(c)) && ids.every((i) => used.ids.has(i));
}

const absolutize = (body, base) => (base ? body.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (whole, q, u) => {
  if (/^(data:|#|https?:)/i.test(u.trim())) return whole;
  try { return `url("${new URL(u.trim(), base).href}")`; } catch { return whole; }
}) : body);

function pickItems(items, used, base, keep) {
  const out = [];
  for (const it of items) {
    if (it.kind === 'rule') {
      const sels = splitSelectors(it.selector).filter((x) => selectorFits(x, used));
      if (sels.length && it.body) { const body = absolutize(it.body, base); out.push(`${sels.join(',')}{${body}}`); keep.bodies.push(body); }
      continue;
    }
    if (!it.body) continue;
    if (['media', 'supports', 'container', 'layer', 'document'].includes(it.name)) {
      const inner = pickItems(parseCss(it.body), used, base, keep);
      if (inner.length) out.push(`${it.prelude}{${inner.join('')}}`);
      continue;
    }
    if (it.name === 'keyframes' || it.name === '-webkit-keyframes') keep.keyframes.push(it);
    else if (it.name === 'font-face') keep.fonts.push(it);
  }
  return out;
}

/** Custom properties a :root (or html, body) rule sets: [{ name, value, media }]. */
function rootVars(items, media = null, out = []) {
  for (const it of items) {
    if (it.kind === 'rule' && splitSelectors(it.selector).some((x) => /^(:root|html|body)$/i.test(x.trim()))) {
      for (const d of it.body.split(';')) {
        const m = /^\s*(--[a-zA-Z0-9_-]+)\s*:\s*([\s\S]+)$/.exec(d);
        if (m) out.push({ name: m[1], value: m[2].trim(), media });
      }
    } else if (it.kind === 'at' && it.body && it.name === 'media') {
      rootVars(parseCss(it.body), it.prelude, out);
    }
  }
  return out;
}

/** A sheet's items, parsed once (a run reads the same stylesheet for every page). */
export function itemsOf(sh) {
  if (!sh._items) Object.defineProperty(sh, '_items', { value: parseCss(sh.text), enumerable: false });
  return sh._items;
}

const varsRead = (text) => new Set([...String(text).matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)/g)].map((m) => m[1]));

/**
 * The rules of `sheets` ([{ text, base }]) that style the names `used`
 * ({ classes: Set, ids: Set }), as one CSS text. Empty when none fit.
 */
export function pickCss(sheets, used) {
  const keep = { bodies: [], keyframes: [], fonts: [] };
  const parts = [];
  const allItems = [];
  for (const sh of sheets || []) {
    const items = itemsOf(sh);
    allItems.push({ items, base: sh.base || null });
    const picked = pickItems(items, used, sh.base || null, keep);
    if (picked.length) parts.push(picked.join(''));
  }
  if (!parts.length) return '';
  const kept = keep.bodies.join(';');
  // Custom properties the kept rules read, and the ones those read (two levels is plenty).
  const vars = [];
  const wanted = varsRead(kept);
  for (let pass = 0; pass < 2; pass++) {
    for (const { items } of allItems) {
      for (const v of rootVars(items)) {
        if (wanted.has(v.name) && !vars.some((x) => x.name === v.name && x.media === v.media)) {
          vars.push(v);
          for (const w of varsRead(v.value)) wanted.add(w);
        }
      }
    }
  }
  const head = [];
  const plainVars = vars.filter((v) => !v.media);
  if (plainVars.length) head.push(`:root{${plainVars.map((v) => `${v.name}:${v.value}`).join(';')}}`);
  for (const v of vars.filter((x) => x.media)) head.push(`${v.media}{:root{${v.name}:${v.value}}}`);
  const anim = keep.keyframes.filter((k) => {
    const name = k.prelude.replace(/^@(-webkit-)?keyframes\s+/i, '').trim().replace(/^["']|["']$/g, '');
    return name && new RegExp(`(^|[\\s,:])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([\\s,;]|$)`).test(kept);
  }).map((k) => `${k.prelude}{${k.body}}`);
  const fonts = keep.fonts.filter((f) => {
    const fam = /font-family\s*:\s*(["']?)([^;"']+)\1/i.exec(f.body)?.[2]?.trim();
    return fam && kept.toLowerCase().includes(fam.toLowerCase());
  }).map((f) => `@font-face{${f.body}}`);
  return [...fonts, ...head, ...parts, ...anim].join('\n');
}

/** Every url(...) a CSS text names (absolute ones). */
export function cssUrls(css) {
  return [...String(css).matchAll(/url\(\s*["']?(https?:\/\/[^"')\s]+)["']?\s*\)/g)].map((m) => m[1]);
}

/**
 * Declarations Elementor wrote for one element (its .elementor-element-<id>
 * rule outside any @media), as { prop: value }: the direction, width and
 * background of a container, the height of a spacer.
 */
export function elementDecls(sheets, elementId) {
  const out = {};
  const want = `.elementor-element-${elementId}`;
  for (const sh of sheets || []) {
    const t = String(sh.text || '');
    if (!t.includes(want)) continue;
    for (const it of itemsOf(sh)) {
      if (it.kind !== 'rule' || !it.selector.includes(want)) continue;
      // Only rules aimed at this element itself, not at something inside it.
      if (!splitSelectors(it.selector).some((x) => new RegExp(`\\.elementor-element-${elementId}(?:\\.[\\w-]+|:not\\([^)]*\\))*$`).test(x.trim()))) continue;
      for (const d of it.body.split(';')) {
        const m = /^\s*([a-zA-Z-]+)\s*:\s*([\s\S]+?)\s*$/.exec(d);
        if (m && !(m[1] in out)) out[m[1]] = m[2].replace(/\s*!important$/, '');
      }
    }
  }
  return out;
}

export default { parseCss, splitSelectors, namesIn, selectorFits, pickCss, cssUrls, elementDecls };
