// lib/sitePosts/html.js — a post's body is kept as cleaned HTML: the words and
// their simple formatting, links and pictures. Nothing that runs. Pure, DOM-free,
// deterministic (the same body in, the same body out), so a WordPress import,
// the Portal's editor and the published page all hold the same thing.
//
// The Design Builder's rich text keeps fewer tags (no pictures); the Portal
// splits a post's body at its pictures into the builder's own text and image
// widgets when it compiles the post's page.

const KEEP = new Set([
  'p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'a', 'ul', 'ol', 'li',
  'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'code', 'pre', 'span', 'sup', 'sub', 'small', 'mark',
  'hr', 'figure', 'figcaption', 'img',
]);
const VOID = new Set(['br', 'hr', 'img']);
const DROP_BLOCKS = /<(script|style|iframe|object|embed|template|noscript|svg|math|form|select|textarea|button)\b[\s\S]*?<\/\1\s*>/gi;

export const MAX_BODY = 400_000;

const escAttr = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function attr(attrs, name) {
  const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(attrs);
  if (!m) return null;
  // The value as written in HTML: entities decoded once, so escaping it again is exact.
  return String(m[2] ?? m[3] ?? m[4] ?? '').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

/** A link a published page may carry: http(s), mailto, tel, a site path or an anchor. */
export function safeHref(raw) {
  const s = String(raw ?? '').trim().replace(/&amp;/g, '&');
  const flat = s.replace(/[\s\u0000-\u001f]+/g, '').toLowerCase();
  if (!s || /^(javascript|data|vbscript|file):/.test(flat)) return null;
  if (/^(https?:\/\/|mailto:|tel:|\/|#|\?)/i.test(s)) return s;
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return null; // any other scheme
  return s; // relative
}

/** A picture address: https/http or a site path. Never data: or script. */
export function safeSrc(raw) {
  const s = String(raw ?? '').trim().replace(/&amp;/g, '&');
  return /^(https?:\/\/|\/)[^\s"'<>]*$/i.test(s) && !/^\/\//.test(s) ? s : null;
}

/** Clean a post body. h1 becomes h2 (the post's title is the page's h1). */
export function cleanPostHtml(raw) {
  const s = String(raw ?? '').slice(0, MAX_BODY).replace(DROP_BLOCKS, '').replace(/<!--[\s\S]*?-->/g, '');
  const out = s.replace(/<\/?([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g, (whole, tagRaw, attrs) => {
    let tag = tagRaw.toLowerCase();
    if (tag === 'h1') tag = 'h2';
    if (!KEEP.has(tag)) return '';
    if (whole.startsWith('</')) return VOID.has(tag) ? '' : `</${tag}>`;
    if (tag === 'a') {
      const href = safeHref(attr(attrs, 'href'));
      const blank = /\btarget\s*=\s*("_blank"|'_blank'|_blank)/i.test(attrs);
      return `<a href="${escAttr(href || '#')}"${blank ? ' target="_blank" rel="noopener"' : ''}>`;
    }
    if (tag === 'img') {
      const src = safeSrc(attr(attrs, 'src'));
      if (!src) return '';
      const w = Number(attr(attrs, 'width')); const h = Number(attr(attrs, 'height'));
      return `<img src="${escAttr(src)}" alt="${escAttr(attr(attrs, 'alt') || '')}"${w > 0 && w < 10000 ? ` width="${Math.round(w)}"` : ''}${h > 0 && h < 10000 ? ` height="${Math.round(h)}"` : ''}>`;
    }
    return `<${tag}>`;
  });
  return out.replace(/<p>\s*<\/p>/g, '').trim();
}

/** Plain words of some HTML. */
export function textOf(html) {
  return String(html ?? '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&#8217;|&rsquo;/g, "'")
    .replace(/&#8220;|&#8221;|&ldquo;|&rdquo;/g, '"').replace(/&#8211;|&ndash;/g, '-').replace(/&#8230;|&hellip;/g, '...')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
    .replace(/\s+/g, ' ').trim();
}

/** A summary from the body when the author gave none: about 30 words. */
export function excerptOf(html, words = 30) {
  const all = textOf(html).split(' ').filter(Boolean);
  return all.length <= words ? all.join(' ') : `${all.slice(0, words).join(' ')}...`;
}

/** An address part: lower case letters, digits and dashes. */
export function slugify(s, max = 120) {
  return String(s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max).replace(/-+$/g, '');
}

/** Addresses a landing page may not take: the site's own files and post archives. */
export const RESERVED_SLUGS = new Set(['assets', 'category', 'tag', 'page', 'sitemap', 'robots', 'wp-admin', 'wp-content', 'wp-json', 'api', 'feed', '404']);

export default { cleanPostHtml, textOf, excerptOf, slugify, safeHref, safeSrc, RESERVED_SLUGS, MAX_BODY };
