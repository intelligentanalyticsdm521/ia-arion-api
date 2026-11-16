/**
 * lib/websiteBuilder/studioWords.js - the words on a Website Studio site that
 * IDA may change, and the code that puts new words in (PLAN_IDA_WORK 7.6,
 * walks/MOCKUP_WEBSITE_CHANGES_BY_ARGUS_2026-11-10.html, built 16 Nov 2026).
 *
 * THE RULE (memory feedback_ai_writes_content_code_converts): the model writes
 * WORDS only. It never sees or returns the design JSON. This file reads the
 * site's words into numbered slots, and after the model answers it puts the new
 * words into a copy of the design, the same shape Website Studio saves. A slot
 * is a (widget, field) pair from a short allowlist of plain words; anything
 * else on the page (pictures, links, forms, code, reviews, the shop, posts) is
 * never offered and can never be changed this way.
 *
 *   readSlots(site, pageId)       the words of one page, plus the header and footer ("Every page")
 *   applyWords(site, slots, map)  a copy of the site with the new words in, and the diff rows
 *   newPageDoc(...)               a new page built by code from words the model wrote and real prices
 *   addMenuItem(site, item)       the new page at the end of the main menu (header nav-menu)
 *   pagesOf(site)                 the pages for IDA's page list
 *
 * PURE: no I/O, no Date, no random. Ids come from the inputs.
 */

/** The fields IDA may change, per widget type. rich = the Text widget's paragraphs (simple ones only). */
export const SLOT_FIELDS = Object.freeze({
  heading: [['text', 'text', 'Heading']],
  text: [['body', 'rich', 'Text']],
  button: [['label', 'text', 'Button']],
  'icon-box': [['title', 'text', 'Box title'], ['body', 'rich', 'Box text']],
  cta: [['title', 'text', 'Title'], ['body', 'rich', 'Words'], ['button', 'text', 'Button words']],
  'phone-hours': [['hours', 'text', 'Opening hours'], ['phone', 'text', 'Phone number'], ['email', 'text', 'Email']],
});

/**
 * Widgets IDA never writes into, whatever is asked (memory feedback_ai_website_quality_rules:
 * "we are not going to make up fake reviews"). Listed so a test can prove none is ever a slot.
 */
export const NEVER_WIDGETS = Object.freeze(['testimonial', 'testimonials', 'reviews', 'review', 'rating', 'star-rating', 'html', 'form', 'shop', 'shop-cart', 'posts', 'code', 'video', 'map']);

export const MAX_SLOTS = 120;
export const MAX_SLOT_CHARS = 2000;

const SIMPLE_RICH = /^(?:\s|<\/?(?:p|br|strong|em|b|i)\s*\/?>|[^<>])*$/i;

/** The Text widget's HTML as plain paragraphs, or null when it holds more than simple words (links, lists, code). PURE. */
export function richToPlain(html) {
  const s = String(html ?? '');
  if (!SIMPLE_RICH.test(s)) return null;
  return s
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p>/gi, '\n\n')
    .replace(/<\/?(?:p|strong|em|b|i)>/gi, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .split('\n').map((l) => l.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function escHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Plain paragraphs as the Text widget's HTML (code, never a model). PURE. */
export function plainToRich(text) {
  const paras = String(text ?? '').replace(/\r/g, '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  return paras.map((p) => `<p>${p.split('\n').map((l) => escHtml(l.trim())).join('<br>')}</p>`).join('');
}

const str = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));

function* widgetsOf(sections) {
  for (const s of Array.isArray(sections) ? sections : []) {
    for (const c of Array.isArray(s?.columns) ? s.columns : []) {
      const stack = [...(Array.isArray(c?.widgets) ? c.widgets : [])];
      while (stack.length) {
        const w = stack.shift();
        if (!w || typeof w !== 'object') continue;
        yield { section: s, widget: w };
        if (Array.isArray(w.children)) stack.unshift(...w.children);
      }
    }
  }
}

/** The page: by id, or by its title or address when the owner named it that way. PURE. */
export function findPage(site, pageRef) {
  const pages = Array.isArray(site?.pages) ? site.pages : [];
  const ref = str(pageRef).trim();
  if (!ref) return null;
  const low = ref.toLowerCase().replace(/^\/+|\/+$/g, '');
  return pages.find((p) => str(p?.id) === ref)
    || pages.find((p) => str(p?.title).trim().toLowerCase() === low)
    || pages.find((p) => str(p?.meta?.slug).toLowerCase().replace(/^\/+|\/+$/g, '') === low)
    || null;
}

/** The pages, for IDA's list. PURE. */
export function pagesOf(site) {
  return (Array.isArray(site?.pages) ? site.pages : []).map((p, i) => ({
    pageId: str(p.id), title: str(p.title).trim() || '(no title)', status: 'publish',
    slug: i === 0 && !p.meta?.slug ? '' : str(p.meta?.slug ?? p.id),
  }));
}

/** The header and footer sections every page shows (the site's own and the parts built in Brand & Layout). */
function everyPageSections(site) {
  const out = [];
  for (const s of Array.isArray(site?.header) ? site.header : []) out.push({ where: 'Every page (header)', section: s });
  for (const s of Array.isArray(site?.footer) ? site.footer : []) out.push({ where: 'Every page (footer)', section: s });
  for (const part of Array.isArray(site?.parts) ? site.parts : []) {
    const where = part?.kind === 'footer' ? 'Every page (footer)' : 'Every page (header)';
    for (const s of Array.isArray(part?.sections) ? part.sections : []) out.push({ where, section: s, partId: str(part.id) });
  }
  return out;
}

function slotsIn(sections, where, scope) {
  const out = [];
  for (const { section, widget } of widgetsOf(sections)) {
    const type = str(widget.type);
    if (NEVER_WIDGETS.includes(type)) continue;
    const fields = SLOT_FIELDS[type];
    if (!fields) continue;
    for (const [key, shape, label] of fields) {
      const raw = widget.content ? widget.content[key] : undefined;
      if (raw === undefined || raw === null) continue;
      if (typeof raw !== 'string') continue;
      const words = shape === 'rich' ? richToPlain(raw) : raw.trim();
      if (words === null) continue; // more than simple words: left alone
      if (!words && shape !== 'text') continue;
      out.push({
        id: `${scope}|${str(section?.id)}|${str(widget.id)}|${key}`,
        where, label, shape, widgetType: type, words,
      });
    }
  }
  return out;
}

/**
 * The words IDA may change on one page: the page's own, then the header and footer ("Every page").
 * Each slot: { id, where, label, shape, widgetType, words }. PURE.
 */
export function readSlots(site, pageId) {
  const page = findPage(site, pageId);
  if (!page) return { page: null, slots: [] };
  const title = str(page.title).trim() || 'this page';
  const own = slotsIn(page.sections, `${title} page`, `page:${str(page.id)}`);
  const every = [];
  for (const e of everyPageSections(site)) every.push(...slotsIn([e.section], e.where, e.partId ? `part:${e.partId}` : e.where.includes('footer') ? 'footer' : 'header'));
  return { page, slots: [...own, ...every].slice(0, MAX_SLOTS) };
}

/** All the words on the site, as one text (what the fact guard checks new words against). PURE. */
export function siteText(site) {
  const out = [str(site?.name)];
  for (const p of Array.isArray(site?.pages) ? site.pages : []) {
    out.push(str(p.title), str(p.meta?.title), str(p.meta?.description));
    for (const { widget } of widgetsOf(p.sections)) {
      for (const v of Object.values(widget.content || {})) collectStrings(v, out);
    }
  }
  for (const e of everyPageSections(site)) {
    for (const { widget } of widgetsOf([e.section])) for (const v of Object.values(widget.content || {})) collectStrings(v, out);
  }
  return out.filter(Boolean).join('\n');
}

function collectStrings(v, out, depth = 0) {
  if (depth > 6) return;
  if (typeof v === 'string') { out.push(v.replace(/<[^>]+>/g, ' ')); return; }
  if (Array.isArray(v)) { for (const x of v) collectStrings(x, out, depth + 1); return; }
  if (v && typeof v === 'object') for (const x of Object.values(v)) collectStrings(x, out, depth + 1);
}

/** Where a slot id points, in a (copied) site: the widget and the field, or null. */
function locate(site, slotId) {
  const [scope, sectionId, widgetId, key] = String(slotId).split('|');
  if (!scope || !widgetId || !key) return null;
  let sections = [];
  if (scope.startsWith('page:')) {
    const page = (site.pages || []).find((p) => str(p.id) === scope.slice(5));
    sections = page ? page.sections : [];
  } else if (scope.startsWith('part:')) {
    const part = (site.parts || []).find((p) => str(p.id) === scope.slice(5));
    sections = part ? part.sections : [];
  } else if (scope === 'header') sections = site.header || [];
  else if (scope === 'footer') sections = site.footer || [];
  for (const { section, widget } of widgetsOf(sections)) {
    if (str(section?.id) === sectionId && str(widget.id) === widgetId) {
      const fields = SLOT_FIELDS[str(widget.type)];
      const f = fields && fields.find(([k]) => k === key);
      if (!f || NEVER_WIDGETS.includes(str(widget.type))) return null;
      return { widget, key, shape: f[1] };
    }
  }
  return null;
}

/** A slot's words as the site has them now, or null when the slot is gone or no longer plain words. PURE. */
export function currentWords(site, slotId) {
  const at = locate(site, slotId);
  if (!at) return null;
  const raw = at.widget.content?.[at.key];
  if (typeof raw !== 'string') return null;
  return at.shape === 'rich' ? richToPlain(raw) : raw.trim();
}

/**
 * The site with new words in. changes: [{ slot, before, after }]. A slot whose words are no
 * longer `before` (the owner changed them since) is a conflict, and nothing is changed.
 * -> { ok: true, site } | { ok: false, conflicts: [slot] }. PURE (the input is not touched).
 */
export function applyWords(siteIn, changes) {
  const site = JSON.parse(JSON.stringify(siteIn));
  const conflicts = [];
  for (const c of Array.isArray(changes) ? changes : []) {
    const at = locate(site, c.slot);
    const now = at ? (at.shape === 'rich' ? richToPlain(at.widget.content?.[at.key]) : str(at.widget.content?.[at.key]).trim()) : null;
    if (!at || now === null || now !== str(c.before).trim()) { conflicts.push(c.slot); continue; }
    at.widget.content = { ...(at.widget.content || {}), [at.key]: at.shape === 'rich' ? plainToRich(c.after) : str(c.after).trim() };
  }
  return conflicts.length ? { ok: false, conflicts } : { ok: true, site };
}

/** The diff rows the card shows: where, what, the words before and after. PURE. */
export function diffRows(slots, changes) {
  const byId = new Map((slots || []).map((s) => [s.id, s]));
  return (changes || []).map((c) => {
    const s = byId.get(c.slot) || {};
    return { where: s.where || '', label: s.label || 'Words', before: str(c.before), after: str(c.after) };
  });
}

/* ── a new page ─────────────────────────────────────────────────────────── */

export function slugify(s) {
  return str(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}

/** An address no page has yet ("gutter-cleaning", "gutter-cleaning-2"). PURE. */
export function freeSlug(site, title) {
  const base = slugify(title) || 'new-page';
  const taken = new Set((site?.pages || []).flatMap((p) => [str(p.id).toLowerCase(), str(p.meta?.slug).toLowerCase().replace(/^\/+|\/+$/g, '')]));
  let slug = base; let n = 2;
  while (taken.has(slug)) { slug = `${base}-${n}`; n += 1; }
  return slug;
}

/** The address of the site's contact page, or null when it has none. PURE. */
export function contactHref(site) {
  const p = (site?.pages || []).find((x) => /contact/i.test(str(x.meta?.slug)) || /^contact/i.test(str(x.title)));
  if (!p) return null;
  const slug = str(p.meta?.slug ?? p.id).replace(/^\/+|\/+$/g, '');
  return slug ? `/${slug}/` : '/';
}

/** The site's own enquiry form (the first form widget it has), to copy onto a new page; null when it has none. PURE. */
export function siteForm(site) {
  for (const p of Array.isArray(site?.pages) ? site.pages : []) {
    for (const { widget } of widgetsOf(p.sections)) if (str(widget.type) === 'form') return JSON.parse(JSON.stringify(widget));
  }
  return null;
}

const w = (id, type, content, options) => ({ id, type, content, ...(options ? { options } : {}) });

/**
 * A new page, built by code (the mockup: "Three sections: what we do, prices from your OLIVER
 * services, and a quote form"). words = { intro, whatWeDo } written by the model; prices come
 * only from the business's own price list (servicePricing.js), never from the model; the form is
 * the site's own form, copied. PURE.
 */
export function newPageDoc({ site, title, slug, words = {}, prices = [] }) {
  const id = `ida-${slug}`.slice(0, 64);
  const theme = site?.theme || { skin: 'signal', scheme: 'light', preset: 'simple', useBrandColors: true };
  const contact = contactHref(site);
  const form = siteForm(site);
  const sections = [];
  const intro = [w(`${id}-h`, 'heading', { text: str(title) }, { level: 'h1' })];
  if (str(words.intro).trim()) intro.push(w(`${id}-t`, 'text', { body: plainToRich(words.intro) }));
  if (contact || form) intro.push(w(`${id}-b`, 'button', { label: 'Request a quote', link: { href: form ? '#quote' : contact } }));
  sections.push({ id: `${id}-s1`, label: 'Intro', columns: [{ id: `${id}-s1-c1`, widgets: intro }] });
  if (str(words.whatWeDo).trim()) {
    sections.push({ id: `${id}-s2`, label: 'What we do', columns: [{ id: `${id}-s2-c1`, widgets: [
      w(`${id}-wh`, 'heading', { text: 'What we do' }, { level: 'h2' }),
      w(`${id}-wt`, 'text', { body: plainToRich(words.whatWeDo) }),
    ] }] });
  }
  const priced = (prices || []).filter((p) => p && str(p.name).trim() && str(p.price).trim()).slice(0, 12);
  if (priced.length) {
    const lines = priced.map((p) => `<p><strong>${escHtml(p.name)}</strong>: ${escHtml(p.price)}${p.period ? ` ${escHtml(p.period)}` : ''}</p>`).join('');
    sections.push({ id: `${id}-s3`, label: 'Prices', columns: [{ id: `${id}-s3-c1`, widgets: [
      w(`${id}-ph`, 'heading', { text: 'Prices' }, { level: 'h2' }),
      w(`${id}-pt`, 'text', { body: lines }),
    ] }] });
  }
  if (form) {
    sections.push({ id: `${id}-s4`, label: 'Quote form', anchor: 'quote', columns: [{ id: `${id}-s4-c1`, widgets: [
      w(`${id}-fh`, 'heading', { text: 'Ask for a quote' }, { level: 'h2' }),
      { ...form, id: `${id}-form` },
    ] }] });
  } else if (contact) {
    sections.push({ id: `${id}-s4`, label: 'Ask for a quote', columns: [{ id: `${id}-s4-c1`, widgets: [
      w(`${id}-fh`, 'heading', { text: 'Ask for a quote' }, { level: 'h2' }),
      w(`${id}-fb`, 'button', { label: 'Request a quote', link: { href: contact } }),
    ] }] });
  }
  return {
    schema: 'ia-design', version: 1, mode: 'website', id, title: str(title).trim().slice(0, 120),
    meta: { slug, ...(str(words.intro).trim() ? { description: str(words.intro).replace(/\s+/g, ' ').trim().slice(0, 160) } : {}) },
    theme, sections, ext: { builtBy: 'ida-website-changes' },
  };
}

/** What the new page holds, in the card's words. PURE. */
export function pageParts(doc) {
  return (doc?.sections || []).map((s) => str(s.label)).filter(Boolean);
}

/**
 * The new page at the end of the site's main menu (the first nav-menu in the header, its own
 * or a header part). -> { site, added, menu } ; added false when the site has no menu. PURE.
 */
export function addMenuItem(siteIn, { label, href }) {
  const site = JSON.parse(JSON.stringify(siteIn));
  const headerSets = [site.header || [], ...(site.parts || []).filter((p) => p?.kind !== 'footer').map((p) => p.sections || [])];
  for (const sections of headerSets) {
    for (const { widget } of widgetsOf(sections)) {
      if (str(widget.type) !== 'nav-menu') continue;
      const items = Array.isArray(widget.content?.items) ? widget.content.items : [];
      if (items.some((i) => str(i?.link?.href) === href)) return { site, added: false, menu: str(widget.content?.label) || 'Main' };
      widget.content = { ...(widget.content || {}), items: [...items, { label, link: { href } }] };
      return { site, added: true, menu: str(widget.content?.label) || 'Main' };
    }
  }
  return { site, added: false, menu: null };
}

/** The new page out of the site again (the Undo of an approved new page), and its menu item. PURE. */
export function removePage(siteIn, pageId, href) {
  const site = JSON.parse(JSON.stringify(siteIn));
  const before = (site.pages || []).length;
  site.pages = (site.pages || []).filter((p) => str(p.id) !== str(pageId));
  const headerSets = [site.header || [], site.footer || [], ...(site.parts || []).map((p) => p.sections || [])];
  for (const sections of headerSets) {
    for (const { widget } of widgetsOf(sections)) {
      if (str(widget.type) !== 'nav-menu' || !Array.isArray(widget.content?.items)) continue;
      widget.content = { ...widget.content, items: widget.content.items.filter((i) => str(i?.link?.href) !== href) };
    }
  }
  return { site, removed: site.pages.length < before };
}

export default { readSlots, applyWords, diffRows, newPageDoc, addMenuItem, removePage, pagesOf, findPage, siteText, currentWords, richToPlain, plainToRich, freeSlug, SLOT_FIELDS, NEVER_WIDGETS };
