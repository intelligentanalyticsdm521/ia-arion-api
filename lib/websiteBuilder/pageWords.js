// lib/websiteBuilder/pageWords.js: words of a built site that code keeps right whatever the model wrote
// (defects found on the live IA Game Lab site, built 8 Dec 2026).
//
//   proseWithoutPaths    D-FREESITE-FAQ-RAW-PATH: "Contact us at /contact/" reads "Contact us at our Contact page".
//                        A bare site path in running prose becomes the page's name; hrefs, links and addresses are
//                        never touched.
//   distinctPageHeads    D-FREESITE-SAME-HERO-EVERY-PAGE: an inner page whose header (or closing banner) repeats
//                        words an earlier page already has gets a header that names its own page.
//
// PURE: no I/O.

const SKIP_KEYS = /(^|_)(href|url|link|src|image|icon|icon_name|background_style|kind)$|^(cta_href|primary_cta_href|secondary_cta_href)$/i;

const humanize = (seg) => String(seg || '').replace(/[-_]+/g, ' ').trim().replace(/\b\w/g, (c) => c.toUpperCase());

/**
 * A text with bare site paths turned into the page's name ("/contact/" -> "our Contact page"). A path counts only
 * when it stands on its own (after a space, a bracket or the start), so "and/or", "24/7" and "https://x/contact/" stay.
 * @param {string} text
 * @param {Array} [plan]  pagePlan(): { href, title }
 */
export function textWithoutPaths(text, plan = []) {
  if (typeof text !== 'string' || !text.includes('/')) return text;
  const byHref = new Map((Array.isArray(plan) ? plan : []).filter((p) => p && p.href && p.title).map((p) => [String(p.href).replace(/\/+$/, ''), p.title]));
  return text.replace(/(^|[\s(])\/([a-z][a-z0-9-]*(?:\/[a-z0-9-]+)*)\/?(?![\w/])/g, (_m, lead, path) => {
    const title = byHref.get(`/${path}`) || humanize(path.split('/').pop());
    return `${lead}our ${title} page`;
  });
}

/** A written block with every prose string cleaned of bare paths (a copy). Button and link fields are left alone. */
export function proseWithoutPaths(value, plan = [], key = '') {
  if (typeof value === 'string') return SKIP_KEYS.test(key) ? value : textWithoutPaths(value, plan);
  if (Array.isArray(value)) return value.map((v) => proseWithoutPaths(v, plan, key));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = proseWithoutPaths(v, plan, k);
    return out;
  }
  return value;
}

const STOP = new Set(['the', 'and', 'for', 'with', 'your', 'our', 'you', 'who', 'all', 'from', 'that', 'this', 'are', 'not', 'every', 'everywhere', 'just']);
const wordsOf = (t) => new Set((String(t || '').toLowerCase().match(/[a-z0-9']+/g) || []).filter((w) => w.length > 2 && !STOP.has(w)));

/** How alike two lines are, 0..1 (shared content words over all content words). */
export function likeness(a, b) {
  const x = wordsOf(a); const y = wordsOf(b);
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const w of x) if (y.has(w)) both += 1;
  return both / (x.size + y.size - both);
}

const SAME = 0.45;

/** What each inner page's own header says when the model's repeated an earlier one. */
function ownHeader(kind, title, name) {
  if (kind === 'about') return { headline: `The story of ${name}`, subheadline: 'Who we are and what we care about.' };
  if (kind === 'services') return { headline: `What ${name} offers`, subheadline: 'A look at everything we can help you with.' };
  if (kind === 'contact') return { headline: `How to reach ${name}`, subheadline: 'Send us a message and tell us what you need.' };
  return { headline: `${title} at ${name}`, subheadline: '' };
}

function ownBanner(kind, title, name) {
  if (kind === 'about') return { headline: `Want to work with ${name}?`, subheadline: '' };
  if (kind === 'services') return { headline: `Ready to choose a service from ${name}?`, subheadline: '' };
  return { headline: `Talk to ${name} about ${title.toLowerCase()}`, subheadline: '' };
}

/**
 * Inner pages' header heroes and closing banners that repeat an earlier page's words are replaced by ones naming
 * their own page. The Home page is never changed. Returns a new blocksByPage.
 * @param {object} blocksByPage { [pageId]: [{ kind, block }] }
 * @param {Array} plan pagePlan()
 * @param {string} name the business name
 */
export function distinctPageHeads(blocksByPage, plan, name) {
  const out = {};
  const seen = { hero: [], cta: [] };
  for (const p of plan) {
    const list = Array.isArray(blocksByPage[p.id]) ? blocksByPage[p.id] : null;
    if (!list) continue;
    out[p.id] = list.map((b) => {
      const field = b.kind === 'hero' || b.kind === 'cta' ? 'headline' : null;
      const text = field && b.block ? String(b.block.headline || '') : '';
      if (!field || !text) return b;
      const earlier = seen[b.kind];
      const repeats = p.kind !== 'home' && p.kind !== 'service' && earlier.some((e) => likeness(e, text) >= SAME);
      earlier.push(text);
      if (!repeats) return b;
      const mine = (b.kind === 'hero' ? ownHeader : ownBanner)(p.kind, p.title, name || 'us');
      earlier[earlier.length - 1] = mine.headline;
      return { ...b, block: { ...b.block, headline: mine.headline, subheadline: mine.subheadline } };
    });
  }
  for (const id of Object.keys(blocksByPage)) if (!out[id]) out[id] = blocksByPage[id];
  return out;
}

export default { textWithoutPaths, proseWithoutPaths, distinctPageHeads, likeness };
