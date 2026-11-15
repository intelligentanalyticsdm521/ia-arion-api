// lib/siteIndex/build.js - what a published website says, read from its Website Studio design.
// PURE: the same design and posts always give the same rows (no clock, no random order).
//
// "Ask your business" (SCOPE_ASK_YOUR_BUSINESS_2026-11-15, Phase 1; migration 172). Brandon,
// 15 Nov 2026: "Their website has all of their information. IDA Intake is just like the list of
// the products and services. Some generic answers and then push to CTA." The website chat's IDA
// Intake buttons are the TOPIC rows below: the products and services found on the site, never
// typed in by the owner. Phase 2 (IDA Basic for websites: our own text matching, no model) reads
// the same rows: each page's headings, description and SECTIONS with their anchors ("here's the
// breakdown" with one button per section, page#anchor; no anchor = the page link).
//
// buildIndex(design, { origin, posts }) -> rows:
//   { kind: 'page',  item_key: '/seo/', url, title, description, headings: [..], sections: [{heading, text, anchor}], rank }
//   { kind: 'post',  item_key: '/blog/my-post/', url, title, description, headings, sections, rank }
//   { kind: 'video', item_key: <video address>, url, page_url, title, rank }
//   { kind: 'topic', item_key: 'topic:/seo/', url, page_url, title, group_title, group_url, rank }
//     rank 1 = the first button; group_title = the menu group it sits in ("Digital Presence")
//
// TOPICS ARE THE BUSINESS'S PRODUCTS AND SERVICES ONLY (Brandon's walk, 15 Nov 2026: never About,
// Pricing, For agencies, How-to, Blog, Contact or legal pages). Found, first that gives any:
//   1. the menu's offerings: a top menu link named like Services / Products / Solutions / What we
//      do / Shop with links under it. A mega menu's groups keep their names ("Digital Presence:
//      Web Design, Hosting & Care ..."); a plain drop-down's links have no group;
//   2. the offerings PAGE (a Services / Products menu link with nothing under it, or the page at
//      /services/ or /products/): its cards (icon boxes, each with the link of the button under it)
//      when it has two or more, else its section headings, linked to their anchors;
//   2b. a section named like Services / What we do with a list in it: the list's items;
//   3. pages whose address sits under /services/, /products/ or /solutions/.
// Nothing else: a site with none of these has no topics (its chat still takes typed messages).
// Every one is kept (no cap below MAX_TOPICS). A link that is only its group's anchor
// (/services/#digital-presence) is replaced by a page on the site that names the service
// ("SEO" -> "Website design and SEO") when there is one; the anchor is the fallback.
// The names are the site's own, casing kept. The owner can hide or rename one (LUMEN card).

const MAX_TOPICS = 60;
const MAX_HEADINGS = 24;
const MAX_SECTION_TEXT = 600;

const OFFER_RE = /\b(services?|products?|solutions?|what we do|offerings?|shop|treatments?|programs?|our work|capabilities)\b/i;
const OFFER_PATH_RE = /^\/(services?|products?|solutions?|shop|treatments?|programs?)\/[^/]+/i;
const GENERIC_RE = /^(home|about|about us|who we are|our story|contact|contact us|get in touch|blog|news|articles|posts|careers|jobs|privacy|privacy policy|terms|terms of service|faq|faqs|team|our team|reviews|testimonials|gallery|portfolio|log ?in|sign ?in|sign ?up|cart|account|my account|resources|events|locations?|pricing|prices|book|book now|book a call|get a quote|get a free quote|free quote|start free|menu|search|sitemap|404|thank you|thanks|insights|our services|services|products|what we do)$/i;
/** A section heading on an offerings page that is not an offering ("Why choose us", "Ready to start?"). */
const NOT_OFFERING_RE = /\?|^(our|why|ready|get|contact|call|book|what|how|who|faq|testimonials?|reviews?|meet|about|let's|start)\b/i;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', hellip: '...', mdash: ', ', ndash: ' to ', middot: ' ', bull: ' ' };

/** HTML to plain words. PURE. */
export function plain(html) {
  return String(html ?? '')
    .replace(/<(style|script)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|li|h[1-6]|tr|div)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&([a-z]+);/gi, (m, k) => (Object.prototype.hasOwnProperty.call(ENTITIES, k.toLowerCase()) ? ENTITIES[k.toLowerCase()] : ' '))
    .replace(/—/g, ', ')
    .replace(/–/g, ' to ')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[ \t]+/g, ' ')
    .split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
}

const oneLine = (html) => plain(html).replace(/\s*\n\s*/g, ' ').trim();

/** The anchor as the compiler writes it (Portal design/compile.ts section id). PURE. */
export function anchorOf(section) {
  if (!section || typeof section !== 'object') return null;
  if (section.anchor) {
    const a = String(section.anchor).toLowerCase().replace(/[^a-z0-9-]+/g, '-');
    return a || null;
  }
  const css = String(section.style?.cssId ?? '').trim();
  return /^[A-Za-z][\w-]{0,63}$/.test(css) ? css : null;
}

/** A page's address as the compiler writes it (Portal design/compile.ts pagePathOf). PURE. */
export function pagePathOf(doc, index) {
  const slug = String(doc?.meta?.slug ?? (index === 0 ? '' : doc?.id ?? '')).toLowerCase().replace(/[^a-z0-9-/]+/g, '-').replace(/^\/+|\/+$/g, '');
  return slug ? `/${slug}/` : '/';
}

/** The widgets of a list of sections, depth first, each with the section it sits in. */
function eachWidget(sections, fn) {
  const walkW = (w, sec) => {
    if (!w || typeof w !== 'object') return;
    fn(w, sec);
    for (const c of Array.isArray(w.children) ? w.children : []) walkW(c, sec);
  };
  for (const s of Array.isArray(sections) ? sections : []) {
    for (const col of Array.isArray(s?.columns) ? s.columns : []) for (const w of Array.isArray(col?.widgets) ? col.widgets : []) walkW(w, s);
    if (Array.isArray(s?.sections)) eachWidget(s.sections, fn);
  }
}

/** The words one widget says (headings handled by the caller). PURE. */
function widgetText(w) {
  const c = w.content || {};
  switch (w.type) {
    case 'text': return oneLine(c.body);
    case 'icon-box': return oneLine([c.title, c.body].filter(Boolean).join(' '));
    case 'icon-list': return (c.items || []).map((i) => oneLine(i?.text)).filter(Boolean).join('. ');
    case 'list': return (c.items || []).map((i) => oneLine(i?.text ?? i)).filter(Boolean).join('. ');
    case 'accordion': return (c.items || []).map((i) => oneLine(`${i?.title || ''} ${i?.body || ''}`)).filter(Boolean).join('. ');
    case 'price-table': return oneLine([c.name, c.subtitle].filter(Boolean).join(': '));
    default: return '';
  }
}

/** One page's headings and sections. PURE. */
function readSections(sections) {
  const headings = [];
  const out = [];
  let current = null;
  let pendingAnchor = null;
  let lastSection = null;
  const cards = [];
  let lastCard = null;
  eachWidget(sections, (w, sec) => {
    if (sec !== lastSection) { lastSection = sec; pendingAnchor = null; lastCard = null; }
    // Cards (icon boxes): an offerings page's products ("ARION", "SPARK" ...), each with the link
    // of its own box or of the first button after it in the same section.
    if (w.type === 'icon-box') {
      const title = oneLine(w.content?.title);
      if (title) {
        lastCard = { title: title.slice(0, 120), link: w.content?.link?.href || null, anchor: anchorOf(sec) };
        cards.push(lastCard);
      }
    } else if (w.type === 'button' && lastCard && w.content?.link?.href) {
      // The first button on the site itself wins over a link to somewhere else.
      const href = String(w.content.link.href);
      const onSite = (h) => /^[/#]/.test(String(h || ''));
      if (!lastCard.link || (!onSite(lastCard.link) && onSite(href))) lastCard.link = href;
    }
    if (w.type === 'anchor') {
      const a = String(w.content?.name ?? '').toLowerCase().replace(/[^a-z0-9-]+/g, '-');
      pendingAnchor = a || null;
      return;
    }
    if (w.type === 'heading') {
      const words = oneLine(w.content?.text);
      if (!words) return;
      const level = String(w.options?.level || 'h2').toLowerCase();
      if (/^h[1-3]$/.test(level) && headings.length < MAX_HEADINGS) headings.push(words);
      if (level === 'h2' || level === 'h3') {
        current = { heading: words, text: '', anchor: pendingAnchor || anchorOf(sec) };
        pendingAnchor = null;
        out.push(current);
      }
      return;
    }
    // A text block can carry its own headings (<h3>Drain Cleaning</h3><p>...</p>): each is a section.
    if (w.type === 'text' && /<h[23]\b/i.test(String(w.content?.body || ''))) {
      const body = String(w.content.body);
      const first = body.search(/<h[1-3]\b/i);
      const before = oneLine(body.slice(0, first));
      if (before && current && current.text.length < MAX_SECTION_TEXT) current.text = `${current.text} ${before}`.trim().slice(0, MAX_SECTION_TEXT);
      const inner = readPostBody(body);
      for (const h of inner.headings) if (headings.length < MAX_HEADINGS) headings.push(h);
      inner.sections.forEach((s, i) => {
        current = { ...s, anchor: s.anchor || (i === 0 ? pendingAnchor || anchorOf(sec) : null) };
        out.push(current);
      });
      pendingAnchor = null;
      return;
    }
    // A list under a heading is that section's items ("What we do": Drain Cleaning; Water Heater Install).
    if ((w.type === 'icon-list' || w.type === 'list') && current) {
      const items = (w.content?.items || []).map((i) => oneLine(i?.text ?? i?.title ?? i)).filter(Boolean).slice(0, 20);
      if (items.length) current.items = [...(current.items || []), ...items].slice(0, 20);
    }
    const t = widgetText(w);
    if (t && current && current.text.length < MAX_SECTION_TEXT) current.text = `${current.text} ${t}`.trim().slice(0, MAX_SECTION_TEXT);
  });
  return { headings, sections: out, cards };
}

/** The sections of a post's body: h2/h3 with their ids. PURE. */
function readPostBody(html) {
  const headings = [];
  const sections = [];
  const re = /<h([1-3])\b([^>]*)>([\s\S]*?)<\/h\1>/gi;
  const marks = [];
  let m;
  while ((m = re.exec(String(html || '')))) marks.push({ level: m[1], attrs: m[2], words: oneLine(m[3]), start: m.index, end: re.lastIndex });
  marks.forEach((h, i) => {
    if (!h.words) return;
    if (headings.length < MAX_HEADINGS) headings.push(h.words);
    if (h.level === '1') return;
    const id = (/\bid\s*=\s*"([^"]+)"/i.exec(h.attrs) || [])[1] || null;
    const next = marks[i + 1] ? marks[i + 1].start : String(html).length;
    sections.push({ heading: h.words, text: oneLine(String(html).slice(h.end, next)).slice(0, MAX_SECTION_TEXT), anchor: id });
  });
  return { headings, sections };
}

/** Every menu on the site's headers: [{ label, href, children: [{label, href}] }]. PURE. */
export function menusOf(design) {
  const headers = [design?.header || []];
  for (const p of Array.isArray(design?.parts) ? design.parts : []) if (p?.kind === 'header') headers.push(p.sections || p.header || []);
  const items = [];
  const linksUnder = (obj, out) => {
    if (!obj || typeof obj !== 'object') return;
    if (Array.isArray(obj)) { obj.forEach((o) => linksUnder(o, out)); return; }
    if (typeof obj.label === 'string' && obj.link && typeof obj.link.href === 'string') out.push({ label: oneLine(obj.label), href: obj.link.href });
    for (const [k, v] of Object.entries(obj)) if (k !== 'link' && v && typeof v === 'object') linksUnder(v, out);
  };
  for (const sections of headers) {
    eachWidget(sections, (w) => {
      if (w.type !== 'nav-menu') return;
      for (const it of Array.isArray(w.content?.items) ? w.content.items : []) {
        if (!it || typeof it.label !== 'string') continue;
        // A mega menu's groups: { name, link, links: [{ label, link }] } (Portal design/widgets/site.ts).
        const groups = (Array.isArray(it.groups) ? it.groups : [])
          .map((g) => ({ name: oneLine(g?.name), href: g?.link?.href || '', links: (Array.isArray(g?.links) ? g.links : []).map((l) => ({ label: oneLine(l?.label), href: l?.link?.href || '' })).filter((l) => l.label) }))
          .filter((g) => g.name && g.links.length);
        const children = [];
        for (const [k, v] of Object.entries(it)) if (k !== 'link' && k !== 'label' && k !== 'groups' && v && typeof v === 'object') linksUnder(v, children);
        items.push({ label: oneLine(it.label), href: it.link?.href || '', groups, children: children.filter((c) => c.label) });
      }
    });
  }
  return items;
}

/** A link as a full address on the site; null for tel:, mailto: and javascript:. PURE. */
export function absolute(href, origin) {
  const h = String(href || '').trim();
  if (!h || /^(tel|mailto|javascript|data):/i.test(h)) return null;
  if (/^https?:\/\//i.test(h)) return h;
  if (!origin) return h.startsWith('/') ? h : `/${h}`;
  return `${origin}${h.startsWith('/') ? '' : '/'}${h}`;
}

const pathOfUrl = (url, origin) => {
  const u = String(url || '');
  const rest = origin && u.startsWith(origin) ? u.slice(origin.length) : u.replace(/^https?:\/\/[^/]+/i, '');
  return rest.split('#')[0].split('?')[0] || '/';
};

const isGeneric = (label) => GENERIC_RE.test(String(label || '').trim().replace(/[.!]+$/, ''));

/** The words of a name that carry meaning ("Website design and SEO" -> website, design, seo). */
const nameWords = (s) => String(s || '').toLowerCase().replace(/&/g, ' ').split(/[^a-z0-9]+/).filter((w) => w.length >= 2 && !['and', 'the', 'for', 'of', 'our', 'your'].includes(w));

/**
 * A service's own page when its menu link is only its group's anchor: a page under the
 * offerings address whose name holds every word of the service's name. PURE.
 */
function ownPage(label, pages) {
  const want = nameWords(label);
  if (!want.length) return null;
  const hit = pages.find((p) => OFFER_PATH_RE.test(p.item_key) && want.every((w) => nameWords(`${p.menuTitle || ''} ${p.title || ''}`).includes(w)));
  return hit ? hit.item_key : null;
}

/** The topics, in order (see the file header). PURE. */
export function topicsOf(design, pages, origin) {
  const menu = menusOf(design);
  const seen = new Set();
  const out = [];
  const add = (label, href, group = null) => {
    const url = absolute(href, origin);
    const words = String(label || '').trim();
    if (!url || !words || isGeneric(words) || out.length >= MAX_TOPICS) return;
    const key = words.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ label: words.slice(0, 120), url, group });
  };
  const isAnchorOnly = (href) => /#/.test(String(href || ''));
  // 1. the menu's offerings: a mega menu's groups, or a drop-down's links
  for (const it of menu) {
    if (!OFFER_RE.test(it.label)) continue;
    for (const g of it.groups) {
      const group = { title: g.name.slice(0, 200), url: absolute(g.href, origin) };
      for (const l of g.links) {
        // The group's own anchor is a fallback: a page that names the service wins.
        const href = (l.href === g.href || isAnchorOnly(l.href)) ? (ownPage(l.label, pages) || l.href) : l.href;
        add(l.label, href, group);
      }
    }
    for (const c of it.children) add(c.label, c.href);
  }
  // 2. the offerings page itself: its cards, else its section headings
  if (!out.length) {
    const link = menu.find((it) => OFFER_RE.test(it.label) && !it.children.length && !it.groups.length && it.href);
    const want = link ? pathOfUrl(absolute(link.href, origin) || '', origin).replace(/\/?$/, '/') : null;
    const page = pages.find((p) => (want && p.item_key === want) || /^\/(services?|products?|solutions?|what-we-do)\/$/i.test(p.item_key));
    const cards = page ? (page.cards || []).filter((c) => !isGeneric(c.title)) : [];
    if (cards.length >= 2) {
      for (const c of cards) add(c.title, c.link || (c.anchor ? `${page.item_key}#${c.anchor}` : page.item_key));
    } else {
      for (const sct of page ? page.sections || [] : []) {
        if (NOT_OFFERING_RE.test(sct.heading)) continue;
        add(sct.heading, sct.anchor ? `${page.item_key}#${sct.anchor}` : page.item_key);
      }
    }
  }
  // 2b. a section named like Services / What we do with a list in it: the list's items, linked to
  //     the services page when there is one, else to that section
  if (!out.length) {
    const svc = pages.find((p) => /^\/(services?|products?|solutions?|what-we-do)\/$/i.test(p.item_key));
    for (const p of pages) for (const sct of p.sections || []) {
      if (!OFFER_RE.test(sct.heading) || !Array.isArray(sct.items)) continue;
      const target = svc ? svc.item_key : sct.anchor ? `${p.item_key}#${sct.anchor}` : p.item_key;
      for (const it of sct.items) add(it, target);
    }
  }
  // 3. pages under /services/, /products/, /solutions/
  if (!out.length) for (const p of pages) if (OFFER_PATH_RE.test(p.item_key)) add(p.menuTitle || p.title, p.item_key);
  // Nothing else: About, Pricing, For agencies, How-to, Blog, Contact and legal pages are never
  // topics (Brandon's walk, 15 Nov 2026).
  // The key the owner's hide and rename are kept under: the link, and the words when two topics
  // share one link (a services page with no anchors).
  const used = new Set();
  return out.map((t, i) => {
    let key = `topic:${pathOfUrl(t.url, origin)}${t.url.includes('#') ? `#${t.url.split('#')[1]}` : ''}`;
    if (used.has(key)) key = `${key}~${t.label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
    used.add(key);
    return {
      kind: 'topic', item_key: key.slice(0, 450), url: t.url, page_url: t.url.split('#')[0], title: t.label, rank: i + 1,
      group_title: t.group ? t.group.title : null, group_url: t.group ? t.group.url : null,
    };
  });
}

/**
 * @param {object} design  a Website Studio design (schema 'ia-design-site')
 * @param {{ origin?: string, posts?: Array<{title, slug, landing_slug, excerpt, seo_description, body_html}> }} opts
 */
export function buildIndex(design, { origin = '', posts = [] } = {}) {
  if (!design || !Array.isArray(design.pages)) return [];
  const base = String(origin || design.origin || '').replace(/\/+$/, '');
  const rows = [];
  const pages = [];
  const videos = [];
  design.pages.forEach((doc, i) => {
    if (doc?.meta?.noindex) return;
    const path = pagePathOf(doc, i);
    const { headings, sections, cards } = readSections(doc.sections);
    const title = oneLine(doc.meta?.title || doc.title) || headings[0] || path;
    const row = {
      kind: 'page', item_key: path, url: absolute(path, base), page_url: null, title: title.slice(0, 300), menuTitle: oneLine(doc.title).slice(0, 300) || null,
      description: oneLine(doc.meta?.description).slice(0, 1000) || null, headings, sections, cards, rank: i + 1,
    };
    pages.push(row);
    eachWidget(doc.sections, (w) => {
      if (w.type !== 'video') return;
      const src = String((w.content?.source === 'self' ? w.content?.file : w.content?.url) || '').trim();
      if (!src) return;
      videos.push({ kind: 'video', item_key: src.slice(0, 450), url: absolute(src, base), page_url: row.url, title: (oneLine(w.content?.title) && oneLine(w.content.title) !== 'Video' ? oneLine(w.content.title) : title).slice(0, 300), rank: videos.length + 1 });
    });
  });
  rows.push(...pages);
  (Array.isArray(posts) ? posts : []).forEach((p, i) => {
    const landing = String(p.landing_slug || '').replace(/^\/+|\/+$/g, '');
    const slug = String(p.slug || '').replace(/^\/+|\/+$/g, '');
    if (!slug) return;
    const path = landing ? `/${landing}/${slug}/` : `/${slug}/`;
    const { headings, sections } = readPostBody(p.body_html);
    rows.push({ kind: 'post', item_key: path.slice(0, 450), url: absolute(path, base), page_url: null, title: oneLine(p.title).slice(0, 300), description: oneLine(p.seo_description || p.excerpt).slice(0, 1000) || null, headings, sections, rank: i + 1 });
  });
  rows.push(...videos);
  rows.push(...topicsOf(design, pages, base));
  // One row per key and kind (the table's unique index): the first wins.
  const seen = new Set();
  return rows.filter((r) => { const k = `${r.kind}|${r.item_key}`; if (seen.has(k)) return false; seen.add(k); return true; })
    // Cards are read for the topics; a page keeps them in its sections words already.
    .map(({ menuTitle, cards: _cards, ...r }) => r);
}

export const LIMITS = Object.freeze({ MAX_TOPICS, MAX_HEADINGS, MAX_SECTION_TEXT });
export default { buildIndex, topicsOf, menusOf, anchorOf, pagePathOf, absolute, plain, LIMITS };
