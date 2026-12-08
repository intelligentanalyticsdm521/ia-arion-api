/**
 * lib/websiteBuilder/studioAdapter.js — the AI builder's block JSON as
 * Website Studio sections (Brandon's approved mockup "AI website in minutes",
 * 6 Nov 2026: "The AI builder that already writes each section with Claude
 * now builds Website Studio pages on a Studio theme, instead of Elementor
 * pages on WordPress").
 *
 * The emitters (lib/websiteBuilder/emitters/*) and their Claude prompts are
 * unchanged. Where elementorAdapter.js turns a block into an Elementor
 * section, this turns the same block into the Design Builder's own JSON
 * (Portal src/design/schema.ts: site -> pages -> sections -> columns ->
 * widgets, content apart from look, colors as tokens). The site it builds is
 * what Website Studio saves (arion.site_design, schema 'ia-design-site'), so
 * the owner opens it and edits it like any page they made themselves.
 *
 * Widget types and slots are the Portal's (src/design/widgets/*): heading,
 * text, button, buttons, image, icon-box, icon-list, testimonial, accordion,
 * gallery, form, cta, site-logo, site-title, nav-menu, phone-hours,
 * social-icons, posts. A header and a footer are made as the site's parts
 * ("Main header" / "Main footer", Portal src/design/siteParts.ts) shown on
 * the entire site.
 *
 * PURE: no I/O, no Date, no random. Ids come from a counter per page, so the
 * same blocks always make the same site (test/websiteBuilder-studioAdapter.test.js).
 */

import { lookFor, contrast, normHex, globalColorsFor } from './looks.js';
// The button words never offer anything free the business did not offer (DEFECT 11 Nov 2026, ctaWords.js).
import { DEFAULT_CTA_LABEL } from './ctaWords.js';

export const SITE_SCHEMA = 'ia-design-site';
export const DOC_SCHEMA = 'ia-design';
export const MAIN_HEADER_ID = 'main-header';
export const MAIN_FOOTER_ID = 'main-footer';

/** Emitter icon names (servicesEmitter ICON_ALLOWLIST) -> the Studio's built-in icons (Portal src/design/icons.ts). */
export const ICON_MAP = Object.freeze({
  briefcase: 'chart', rocket: 'bolt', cog: 'gear', 'chart-line': 'chart', handshake: 'users', lightbulb: 'bolt',
  shield: 'shield', star: 'star', 'thumbs-up': 'check', clock: 'clock', 'check-circle': 'check', phone: 'phone',
  envelope: 'mail', 'map-marker': 'pin', globe: 'globe', wrench: 'gear', tools: 'gear', home: 'pin',
  building: 'globe', truck: 'truck', tag: 'star', gift: 'heart', heart: 'heart', leaf: 'leaf',
});

const STUDIO_ICONS = new Set(['check', 'x', 'star', 'heart', 'dot', 'arrow-right', 'phone', 'mail', 'pin', 'clock', 'info', 'warning', 'shield', 'truck', 'snowflake', 'leaf', 'calendar', 'chart', 'gear', 'users', 'globe', 'bolt', 'menu', 'search', 'quote', 'play', 'facebook', 'instagram', 'linkedin', 'x-social', 'youtube', 'tiktok', 'google', 'website']);

export function studioIcon(name) {
  const n = String(name || '').trim().toLowerCase();
  if (STUDIO_ICONS.has(n)) return n;
  return ICON_MAP[n] || 'check';
}

/* ── small helpers ──────────────────────────────────────────────────────── */

export function escHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Plain sentences as the text widget's rich text. */
export function paragraphs(...parts) {
  const list = parts.flat().map((p) => String(p ?? '').trim()).filter(Boolean);
  return list.map((p) => `<p>${escHtml(p)}</p>`).join('');
}

export function slugify(s) {
  return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'page';
}

/** A counter of class-safe ids, one per page. */
export function idMaker(prefix) {
  let n = 0;
  const p = slugify(prefix).replace(/-/g, '_').slice(0, 24) || 'p';
  return (t) => `${p}-${t}-${++n}`;
}

const w = (id, type, content = {}, options, style) => ({ id, type, content, ...(options ? { options } : {}), ...(style ? { style } : {}) });

function section(n, columns, extra = {}) {
  const id = n('s');
  return { id, ...extra, columns: columns.map((widgets, i) => ({ id: `${id}-c${i + 1}`, ...(widgets.span ? { span: widgets.span } : {}), widgets: Array.isArray(widgets) ? widgets : widgets.widgets })) };
}

/** Words on a band filled with the main color: white when it reads (3:1), else the brand's text color. */
export function inkTokenFor(primary) {
  const p = normHex(primary);
  if (!p) return '@white';
  return contrast(p, '#FFFFFF') >= 3 ? '@white' : '@brand-text';
}

/**
 * How each look lays out its bands. Colors are tokens only (Portal
 * src/design/tokens.ts COLOR_TOKENS), so the brand kit and the site's global
 * colors (@g1.. = main, second, accent, then the look's accents) drive them.
 */
export function bandsFor(lookId, ink) {
  const pad = (t, b = t) => ({ top: t, bottom: b });
  switch (lookId) {
    case 'bold':
      return {
        hero: { base: { gradient: { from: '@primary', to: '@g4', angle: 135 }, color: '@white', padding: pad(112) } },
        heroShort: { base: { gradient: { from: '@primary', to: '@g4', angle: 135 }, color: '@white', padding: pad(64) } },
        alt: { invert: true, style: { base: { padding: pad(80) } } },
        plain: { base: { padding: pad(80) } },
        cta: { base: { gradient: { from: '@g4', to: '@g5', angle: 90 }, color: '@white', padding: pad(80) } },
        headingSize: 52,
      };
    case 'modern':
      return {
        hero: { base: { padding: pad(128, 96) } },
        heroShort: { base: { padding: pad(72, 40) } },
        alt: { style: { base: { background: '@surface', padding: pad(88) } } },
        plain: { base: { padding: pad(88) } },
        cta: { base: { background: '@surface', padding: pad(88) } },
        headingSize: 48,
      };
    case 'minimal':
      return {
        hero: { base: { padding: pad(120, 96) } },
        heroShort: { base: { padding: pad(72, 40) } },
        alt: { style: { base: { background: '@surface', padding: pad(80) } } },
        plain: { base: { padding: pad(80) } },
        cta: { base: { background: '@primary', color: ink, padding: pad(72) } },
        headingSize: 46,
      };
    case 'classic':
    default:
      return {
        hero: { base: { background: '@primary', color: ink, padding: pad(104) } },
        heroShort: { base: { background: '@primary', color: ink, padding: pad(56) } },
        alt: { style: { base: { background: '@surface', padding: pad(72) } } },
        plain: { base: { padding: pad(72) } },
        cta: { base: { background: '@primary', color: ink, padding: pad(72) } },
        headingSize: 44,
      };
  }
}

/* ── Stand-in pictures ─────────────────────────────────────────────────── */

/**
 * A picture marked as a stand-in until the owner replaces it (mockup step B:
 * "Let AI make stand-ins (marked as stand-ins until you replace them)"): a
 * drawing in the site's colors that says what the real photo should show.
 * The image carries origin "ai" and its widget ext.standIn = true, so the
 * Studio and Website > Pages can list what still needs a real photo.
 */
export function standInImage(alt, { primary = '#1D4ED8', secondary = '#F59E0B', width = 1200, height = 800 } = {}) {
  const a = String(alt || 'A photo of your work').slice(0, 120);
  const p = normHex(primary) || '#1D4ED8';
  const s = normHex(secondary) || '#F59E0B';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`
    + `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${p}"/><stop offset="1" stop-color="${s}"/></linearGradient></defs>`
    + `<rect width="100%" height="100%" fill="url(#g)"/>`
    + `<g fill="none" stroke="#fff" stroke-width="10" opacity=".85" transform="translate(${width / 2 - 70} ${height / 2 - 110})"><rect x="0" y="0" width="140" height="100" rx="12"/><circle cx="45" cy="35" r="14"/><path d="M10 90 50 55 80 80 105 60 130 90"/></g>`
    + `<text x="50%" y="${height / 2 + 40}" text-anchor="middle" font-family="Arial, sans-serif" font-size="34" font-weight="700" fill="#fff">Stand-in picture</text>`
    + `<text x="50%" y="${height / 2 + 86}" text-anchor="middle" font-family="Arial, sans-serif" font-size="24" fill="#fff">${escHtml(a)}</text>`
    + '</svg>';
  return { src: `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`, alt: a, width, height, origin: 'ai' };
}

/** The picture for a place: the owner's own (in order), else a marked stand-in. */
function pictureFor(ctx, slot, alt) {
  const own = ctx.pictures?.[slot];
  // The owner's own photo wins; an AI-made one (origin "ai", the Media library's Generate with AI) is a stand-in until replaced.
  if (own && own.src) {
    const origin = own.origin || 'upload';
    return { image: { src: own.src, alt: own.alt || alt || '', ...(own.assetId ? { assetId: own.assetId } : {}), origin }, standIn: origin === 'ai' };
  }
  return { image: standInImage(alt, ctx.colors), standIn: true };
}

/** A picture behind a band (the Home page's top): only a real or AI-made picture, never a drawing behind words. */
function bandPicture(ctx, slot) {
  const own = ctx.pictures?.[slot];
  if (!own || !own.src) return null;
  return { image: { src: own.src, alt: own.alt || '', ...(own.assetId ? { assetId: own.assetId } : {}), origin: own.origin || 'upload' }, standIn: (own.origin || 'upload') === 'ai' };
}

const imageWidget = (n, pic) => ({ ...w(n('img'), 'image', { image: pic.image }), ...(pic.standIn ? { ext: { standIn: true } } : {}) });

/* ── One block -> sections ─────────────────────────────────────────────── */

function headingStyle(bands, big) {
  return big ? { base: { fontSize: bands.headingSize } } : undefined;
}

/**
 * A band's intro above its cards (Services, Why choose us, How it works): centred, in a narrow column, the same
 * on every band (Brandon on IA Game Lab, 8 Dec 2026: "the text for one section is left aligned and others appear
 * to be like centered"; Services was left and 1200px wide, Why us and the banner centred).
 */
export function introWidgets(n, block) {
  const intro = [w(n('h'), 'heading', { text: block.headline }, { level: 'h2' }, { base: { align: 'center' } })];
  if (block.subheadline) intro.push(w(n('t'), 'text', { body: paragraphs(block.subheadline) }, undefined, { base: { align: 'center' } }));
  return intro;
}

function adaptHero(block, ctx) {
  const n = ctx.n;
  const bands = ctx.bands;
  const isHome = ctx.pageKind === 'home';
  const widgets = [
    w(n('h'), 'heading', { text: block.headline }, { level: 'h1' }, headingStyle(bands, isHome)),
  ];
  if (block.subheadline) widgets.push(w(n('t'), 'text', { body: paragraphs(block.subheadline) }, undefined, { base: { fontSize: isHome ? 20 : 18 } }));
  if (block.cta_text) widgets.push(w(n('b'), 'button', { label: block.cta_text, link: { href: ctx.ctaHref || '/contact/' } }));
  const style = isHome ? bands.hero : bands.heroShort;
  const pic = isHome ? bandPicture(ctx, 'hero') : null;
  const base = { ...style.base, align: 'left', ...(pic ? { backgroundImage: pic.image, overlay: { color: '@primary', opacity: 0.72 }, color: '@white' } : {}) };
  return [section(n, [widgets], { label: 'Top of the page', width: 'contained', style: { ...style, base }, ...(pic?.standIn ? { ext: { standIn: true } } : {}) })];
}

function adaptServices(block, ctx) {
  const n = ctx.n;
  const items = Array.isArray(block.services) ? block.services : [];
  const intro = introWidgets(n, block);
  const expanded = ctx.pageKind === 'services';
  const cards = items.map((s) => {
    const page = (ctx.servicePages || []).find((p) => p.title.toLowerCase() === String(s.title || '').toLowerCase());
    return [w(n('ib'), 'icon-box', {
      icon: studioIcon(s.icon_name), title: s.title, body: paragraphs(s.description),
      ...(page ? { link: { href: page.href } } : {}),
    }, { layout: expanded ? 'left' : 'top' })];
  });
  return [
    section(n, [intro], { label: 'Services', anchor: 'services', width: 'narrow', style: { base: { ...(ctx.bands.alt.style?.base || {}), padding: { top: ctx.bands.alt.style?.base?.padding?.top ?? 72, bottom: 16 } } }, ...(ctx.bands.alt.invert ? { invert: true } : {}) }),
    section(n, cards.length ? cards : [[w(n('t'), 'text', { body: paragraphs('Your services go here.') })]], {
      label: 'Service cards', perRow: expanded ? 2 : Math.min(3, Math.max(1, cards.length)), perRowPhone: 1,
      style: { base: { ...(ctx.bands.alt.style?.base || {}), padding: { top: 16, bottom: ctx.bands.alt.style?.base?.padding?.bottom ?? 72 } } },
      ...(ctx.bands.alt.invert ? { invert: true } : {}),
    }),
  ];
}

function adaptAbout(block, ctx) {
  const n = ctx.n;
  const pic = pictureFor(ctx, ctx.aboutSlot || 'about', block.image_alt);
  const words = [w(n('h'), 'heading', { text: block.headline }, { level: 'h2' })];
  if (block.subheadline) words.push(w(n('t'), 'text', { body: paragraphs(block.subheadline) }, undefined, { base: { fontSize: 18, color: '@muted' } }));
  words.push(w(n('t'), 'text', { body: paragraphs(block.story_paragraphs || []) }));
  const out = [section(n, [words, [imageWidget(n, pic)]], { label: ctx.aboutSlot ? 'The service' : 'Our story', anchor: ctx.aboutSlot ? 'service' : 'about', style: ctx.bands.plain })];
  const values = Array.isArray(block.values) ? block.values : [];
  if (values.length) {
    out.push(section(n, values.map((v) => [w(n('ib'), 'icon-box', { icon: 'check', title: v.title, body: paragraphs(v.description) }, { layout: 'top' })]), {
      label: 'What we stand for', perRow: Math.min(3, values.length), perRowPhone: 1,
      ...(ctx.bands.alt.invert ? { invert: true } : {}), style: ctx.bands.alt.style,
    }));
  }
  return out;
}

function adaptTestimonials(block, ctx) {
  const n = ctx.n;
  const list = Array.isArray(block.testimonials) ? block.testimonials : [];
  const intro = [w(n('h'), 'heading', { text: block.headline }, { level: 'h2' }, { base: { align: 'center' } })];
  if (block.subheadline) intro.push(w(n('t'), 'text', { body: paragraphs(block.subheadline) }, undefined, { base: { align: 'center' } }));
  return [
    section(n, [intro], { label: 'What customers say', style: { base: { ...(ctx.bands.plain.base || {}), padding: { top: ctx.bands.plain.base?.padding?.top ?? 72, bottom: 8 } } } }),
    section(n, list.map((t) => [{
      ...w(n('q'), 'testimonial', { quote: t.quote, name: t.attribution, role: t.role || '', stars: Math.max(0, Math.min(5, Number(t.rating) || 5)) }),
      // The emitter writes sample reviews; they are marked until the owner puts real ones in.
      ext: { standIn: true, standInWhat: 'review' },
    }]), { label: 'Reviews', perRow: Math.min(3, Math.max(1, list.length)), perRowPhone: 1, style: { base: { padding: { top: 8, bottom: ctx.bands.plain.base?.padding?.bottom ?? 72 } } } }),
  ];
}

function adaptFaq(block, ctx) {
  const n = ctx.n;
  const items = (Array.isArray(block.faqs) ? block.faqs : []).map((f) => ({ title: f.question, body: paragraphs(f.answer) }));
  const col = [w(n('h'), 'heading', { text: block.headline }, { level: 'h2' })];
  if (block.subheadline) col.push(w(n('t'), 'text', { body: paragraphs(block.subheadline) }));
  col.push(w(n('acc'), 'accordion', { items }, { oneOpen: true, openFirst: true, faq: true }));
  return [section(n, [col], { label: 'Questions', anchor: 'faq', width: 'narrow', ...(ctx.bands.alt.invert ? { invert: true } : {}), style: ctx.bands.alt.style })];
}

function adaptGallery(block, ctx) {
  const n = ctx.n;
  const own = Array.isArray(ctx.pictures?.gallery) ? ctx.pictures.gallery.filter((p) => p && p.src) : [];
  const list = Array.isArray(block.images) ? block.images : [];
  const images = list.map((img, i) => {
    const mine = own[i];
    // The emitter's addresses are stock search links (source.unsplash.com is gone): never published. Own picture or a marked stand-in.
    const image = mine ? { src: mine.src, alt: mine.alt || img.alt, origin: mine.origin || 'upload', ...(mine.assetId ? { assetId: mine.assetId } : {}) } : standInImage(img.alt, ctx.colors);
    return { image, caption: img.caption || '' };
  });
  const standIns = list.length - Math.min(list.length, own.length);
  const col = [w(n('h'), 'heading', { text: block.headline }, { level: 'h2' })];
  if (block.subheadline) col.push(w(n('t'), 'text', { body: paragraphs(block.subheadline) }));
  col.push({ ...w(n('gal'), 'gallery', { images }, { columns: 3 }), ...(standIns ? { ext: { standIn: true, standIns } } : {}) });
  return [section(n, [col], { label: 'Our work', anchor: 'gallery', style: ctx.bands.plain })];
}

/** A form field from the emitter's label ("Phone", "Best Time to Call"). */
export function formFieldOf(label, i) {
  const l = String(label || '').trim() || `Field ${i + 1}`;
  const low = l.toLowerCase();
  const kind = /e-?mail/.test(low) ? 'email'
    : /phone|mobile|cell/.test(low) ? 'tel'
      : /message|notes|details|tell us|describe|comments|how can we help/.test(low) ? 'textarea'
        : /date/.test(low) && !/update/.test(low) ? 'date'
          : 'text';
  const name = kind === 'email' ? 'email' : kind === 'tel' ? 'phone' : /^(full )?name$/.test(low) ? 'name' : slugify(l).replace(/-/g, '_').slice(0, 40);
  return { label: l, name, kind, required: kind === 'email' || name === 'name' };
}

function contactLines(methods, contact) {
  const lines = [];
  const seen = new Set();
  const add = (text, icon, href) => {
    const t = String(text || '').trim();
    if (!t || seen.has(t.toLowerCase())) return;
    seen.add(t.toLowerCase());
    lines.push({ text: t, icon, ...(href ? { link: { href } } : {}) });
  };
  // The business's own details first (they are true); then what the emitter wrote that is not social.
  if (contact?.phone) add(contact.phone, 'phone', `tel:${String(contact.phone).replace(/[^0-9+]/g, '')}`);
  if (contact?.email) add(contact.email, 'mail', `mailto:${contact.email}`);
  if (contact?.address) add(contact.address, 'pin', null);
  if (!contact?.phone && !contact?.email) {
    for (const m of methods || []) {
      if (m.kind === 'social') continue;
      if (m.kind === 'phone' && contact?.showPhone === false) continue;
      if (m.kind === 'email' && contact?.showEmail === false) continue;
      add(m.value, m.kind === 'phone' ? 'phone' : m.kind === 'email' ? 'mail' : 'pin', m.href || null);
    }
  }
  if (contact?.hours) add(contact.hours, 'clock', null);
  return lines;
}

function adaptContact(block, ctx) {
  const n = ctx.n;
  const fields = (block.form_config?.fields || ['Name', 'Email', 'Phone', 'How can we help?']).slice(0, 8).map(formFieldOf);
  if (!fields.some((f) => f.kind === 'email')) fields.splice(1, 0, { label: 'Email', name: 'email', kind: 'email', required: true });
  const left = [w(n('h'), 'heading', { text: block.headline }, { level: 'h2' })];
  if (block.subheadline) left.push(w(n('t'), 'text', { body: paragraphs(block.subheadline) }));
  const lines = contactLines(block.contact_methods, ctx.contact);
  if (lines.length) left.push(w(n('il'), 'icon-list', { items: lines }));
  const form = w(n('form'), 'form', {
    fields,
    submit: block.form_config?.submit_text || 'Send',
    thanks: 'Thanks! We will be in touch shortly.',
    purpose: 'contact',
  });
  const out = [section(n, [left, [form]], { label: 'Contact', anchor: 'contact', style: ctx.bands.plain })];
  if (ctx.contact?.address) out.push(section(n, [[w(n('m'), 'map', { address: ctx.contact.address, title: `Map to ${ctx.businessName || 'us'}` })]], { label: 'Map' }));
  return out;
}

/**
 * The writers never decide a tel: or mailto: target (D-FREESITE-CTA-CALL-WRONG-NUMBER, 8 Dec 2026: the model mistyped a digit).
 * A tel:/mailto: href is rewritten to the business's own phone/email, or null (the button is dropped) when the business has
 * none (unticking "Show my phone / email" only stops it being printed as text). Any other href comes back as it was. PURE.
 * @param {string} href
 * @param {{phone?:string,email?:string,showPhone?:boolean,showEmail?:boolean}} contact
 */
export function ownContactHref(href, contact = {}) {
  const h = String(href || '').trim();
  if (/^tel:/i.test(h)) {
    const d = String(contact?.phoneRaw ?? contact?.phone ?? '').replace(/\D/g, '');
    if (d.length < 7) return null;
    return `tel:${d.length === 10 ? '+1' : '+'}${d}`;
  }
  if (/^mailto:/i.test(h)) {
    const e = String(contact?.emailRaw ?? contact?.email ?? '').trim();
    return e ? `mailto:${e}` : null;
  }
  return href;
}

function adaptCta(block, ctx) {
  const n = ctx.n;
  const col = [w(n('h'), 'heading', { text: block.headline }, { level: 'h2' }, { base: { align: 'center' } })];
  if (block.subheadline) col.push(w(n('t'), 'text', { body: paragraphs(block.subheadline) }, undefined, { base: { align: 'center' } }));
  const buttons = [{ label: block.primary_cta_text, link: { href: ownContactHref(block.primary_cta_href, ctx.contact) === null ? '/contact/' : hrefOrContact(ownContactHref(block.primary_cta_href, ctx.contact)) }, variant: 'primary' }];
  if (block.secondary_cta_text && block.secondary_cta_href && ownContactHref(block.secondary_cta_href, ctx.contact) !== null) buttons.push({ label: block.secondary_cta_text, link: { href: ownContactHref(block.secondary_cta_href, ctx.contact) }, variant: 'outline' });
  col.push(buttons.length > 1
    ? w(n('bg'), 'buttons', { items: buttons }, { align: 'center' })
    : w(n('b'), 'button', { label: buttons[0].label, link: buttons[0].link }, undefined, { base: { align: 'center' } }));
  return [section(n, [col], { label: 'Call to action', width: 'narrow', style: { ...ctx.bands.cta, base: { ...ctx.bands.cta.base, align: 'center' } } })];
}

/** The emitter writes "#contact" for a one-page site; a Studio site has a Contact page. */
export function hrefOrContact(href) {
  const h = String(href || '').trim();
  if (!h || h === '#contact' || h === '#') return '/contact/';
  return h;
}

/*
 * The template library's own sections (lib/templateLibrary, SCOPE_ARION_TEMPLATE_CONTENT_LIBRARY
 * 2026-11-11). No emitter writes these: the library's variants fill them from the business's own
 * answers. Each is drawn with widgets Website Studio already has (heading, text, icon-box, icon-list).
 */

/** "Why choose us": a heading and a row of reasons. { headline, subheadline, points: [{ title, description }] } */
function adaptWhyUs(block, ctx) {
  const n = ctx.n;
  const points = (Array.isArray(block.points) ? block.points : []).filter((p) => p && p.title);
  const intro = introWidgets(n, block);
  return [
    section(n, [intro], { label: 'Why choose us', anchor: 'why-us', width: 'narrow', style: { base: { ...(ctx.bands.plain.base || {}), padding: { top: ctx.bands.plain.base?.padding?.top ?? 72, bottom: 8 } } } }),
    section(n, points.map((p) => [w(n('ib'), 'icon-box', { icon: 'check', title: p.title, body: paragraphs(p.description) }, { layout: 'top' })]), {
      label: 'Reasons', perRow: Math.min(4, Math.max(1, points.length)), perRowPhone: 1,
      style: { base: { padding: { top: 8, bottom: ctx.bands.plain.base?.padding?.bottom ?? 72 } } },
    }),
  ];
}

/** "How it works": numbered steps. { headline, subheadline, steps: [{ title, description }] } */
function adaptProcess(block, ctx) {
  const n = ctx.n;
  const steps = (Array.isArray(block.steps) ? block.steps : []).filter((s) => s && s.title);
  const intro = introWidgets(n, block);
  return [
    section(n, [intro], { label: 'How it works', anchor: 'how-it-works', width: 'narrow', style: { base: { ...(ctx.bands.alt.style?.base || {}), padding: { top: ctx.bands.alt.style?.base?.padding?.top ?? 72, bottom: 8 } } }, ...(ctx.bands.alt.invert ? { invert: true } : {}) }),
    section(n, steps.map((s, i) => [w(n('ib'), 'icon-box', { icon: 'arrow-right', title: `${i + 1}. ${s.title}`, body: paragraphs(s.description) }, { layout: 'top' })]), {
      label: 'Steps', perRow: Math.min(4, Math.max(1, steps.length)), perRowPhone: 1,
      style: { base: { ...(ctx.bands.alt.style?.base || {}), padding: { top: 8, bottom: ctx.bands.alt.style?.base?.padding?.bottom ?? 72 } } },
      ...(ctx.bands.alt.invert ? { invert: true } : {}),
    }),
  ];
}

/** "Where we work": words and the places as a list. { headline, body, places: [string] } */
function adaptServiceAreas(block, ctx) {
  const n = ctx.n;
  const places = (Array.isArray(block.places) ? block.places : []).map((p) => String(p || '').trim()).filter(Boolean);
  const col = [w(n('h'), 'heading', { text: block.headline }, { level: 'h2' })];
  if (block.body) col.push(w(n('t'), 'text', { body: paragraphs(block.body) }));
  if (places.length) col.push(w(n('il'), 'icon-list', { items: places.map((p) => ({ text: p, icon: 'pin' })) }, { inline: true }));
  return [section(n, [col], { label: 'Service area', anchor: 'service-area', width: 'narrow', style: ctx.bands.plain })];
}

export const ADAPTERS = Object.freeze({
  hero: adaptHero, services: adaptServices, about: adaptAbout, testimonials: adaptTestimonials,
  faq: adaptFaq, gallery: adaptGallery, contact: adaptContact, cta: adaptCta,
  why_us: adaptWhyUs, process: adaptProcess, service_areas: adaptServiceAreas,
});

/**
 * One emitter block as Studio sections.
 * @param {string} kind     hero | services | about | testimonials | faq | gallery | contact | cta
 * @param {object} block    the emitter's validated JSON
 * @param {object} ctx      { n (id maker), pageKind, bands, colors, contact, pictures, servicePages, ctaHref }
 */
export function blockToStudioSections(kind, block, ctx) {
  const fn = ADAPTERS[kind];
  if (!fn) throw Object.assign(new Error(`No Website Studio layout for a ${kind} section.`), { code: 'UNKNOWN_KIND' });
  if (!block || typeof block !== 'object') throw Object.assign(new Error(`The ${kind} section has no words.`), { code: 'EMPTY_BLOCK' });
  return fn(block, ctx);
}

/* ── Header and footer ─────────────────────────────────────────────────── */

export function menuItems(pages) {
  const top = pages.filter((p) => !p.parent && p.inMenu !== false);
  return top.map((p) => {
    const kids = pages.filter((c) => c.parent === p.id && c.inMenu !== false);
    return { label: p.title, link: { href: p.href }, ...(kids.length ? { children: kids.map((c) => ({ label: c.title, link: { href: c.href } })) } : {}) };
  });
}

export function headerSections({ menu, contact, ctaLabel = DEFAULT_CTA_LABEL, cart = false }) {
  const n = idMaker('hdr');
  const out = [];
  if (contact?.phone || contact?.hours) {
    out.push(section(n, [[w(n('ph'), 'phone-hours', { phone: contact.phone || '', hours: contact.hours || '', email: contact.email || '' })]], {
      tag: 'header', invert: true, label: 'Top bar', style: { base: { padding: { top: 6, bottom: 6 } } },
    }));
  }
  out.push(section(n, [
    [w(n('logo'), 'site-logo', { link: { href: '/' } })],
    // On a phone the Menu makes the header one 56px row (logo, Call, Menu) with a full-screen menu that carries the
    // button, the phone and the hours (Brandon approved the mockup 6 Nov 2026; Portal design/widgets/site.ts phoneMenu).
    [w(n('menu'), 'nav-menu', { items: menu, label: 'Main' }, { align: 'end', phoneMenu: 'screen' })],
    [w(n('b'), 'button', { label: ctaLabel, link: { href: '/contact/' } })],
    // A site with a Shop has the cart in its header (the shop widget's "shop-cart").
    ...(cart ? [[w(n('cart'), 'shop-cart', { label: 'Cart', shop: '' })]] : []),
  ], { tag: 'header', label: cart ? 'Logo, menu, button and cart' : 'Logo, menu and button', flex: { direction: 'row', align: 'center', justify: 'between', gap: 24 }, style: { base: { alignItems: 'center', padding: { top: 14, bottom: 14 } } } }));
  return out;
}

export function footerSections({ name, menu, contact, social = [], blurb = '' }) {
  const n = idMaker('ftr');
  const links = (social || []).filter((s) => s && s.network && s.href).map((s) => ({ network: s.network, link: { href: s.href } }));
  const reach = [w(n('h'), 'heading', { text: 'Get in touch' }, { level: 'h4' })];
  if (contact?.phone || contact?.email || contact?.hours) reach.push(w(n('ph'), 'phone-hours', { phone: contact.phone || '', hours: contact.hours || '', email: contact.email || '' }));
  if (contact?.address) reach.push(w(n('t'), 'text', { body: paragraphs(contact.address) }));
  if (links.length) reach.push(w(n('so'), 'social-icons', { links }));
  return [
    section(n, [
      [w(n('logo'), 'site-logo', { link: { href: '/' } }), w(n('t'), 'text', { body: paragraphs(blurb || name) })],
      [w(n('h'), 'heading', { text: 'Pages' }, { level: 'h4' }), w(n('menu'), 'nav-menu', { items: menu, label: 'Footer' }, { align: 'start', breakpoint: 'never' })],
      reach,
    ], { tag: 'footer', invert: true, label: 'Footer' }),
    section(n, [[w(n('t'), 'text', { body: `<p><small>&copy; ${escHtml(name)}. All rights reserved.</small></p>` })]], { tag: 'footer', invert: true, label: 'Small print', style: { base: { padding: { top: 8, bottom: 16 } } } }),
  ];
}

/* ── The page plan (mockup step D) ─────────────────────────────────────── */

/** The ARION plans, lowest first (lib/purchaseTierSync.js BASE_TIER_LADDER). */
export const TIER_LADDER = Object.freeze(['lite', 'standard', 'pro', 'business', 'enterprise']);

/**
 * Is an online shop in this plan? Included from ARION Pro; on Free and Standard with the Online Store
 * add-on (SCOPE_ARION_CATALOG_2026-11-10; catalog arion_website_shop: addon online_store,
 * addon_included_tier pro). `onlineStore` is whether the business bought the add-on. Pure.
 */
export function shopAllowed(tier, { onlineStore = false } = {}) {
  if (onlineStore === true) return true;
  return TIER_LADDER.indexOf(String(tier || '').toLowerCase()) >= TIER_LADDER.indexOf('pro');
}

/** The Pages step's words on a Shop the plan does not have (no em dashes). */
export const SHOP_LOCKED = Object.freeze({ plan: 'pro', text: 'Comes with ARION Pro. Move up to Pro to sell your products on your website (the IDA Shop add-on for Free and Standard, $9.99 a month, is coming soon).' });

/** The pages step D offers, ticked or not, and what each is built from. */
export const PAGE_CHOICES = Object.freeze([
  { id: 'home', title: 'Home', ticked: true, required: true },
  { id: 'services', title: 'Services', ticked: true, perService: true },
  { id: 'about', title: 'About', ticked: true },
  { id: 'contact', title: 'Contact', ticked: true, required: true },
  { id: 'reviews', title: 'Reviews', ticked: false },
  { id: 'service-area', title: 'Service area', ticked: false },
  { id: 'blog', title: 'Blog', ticked: false },
  // The online shop (SCOPE_AI_WEBSITE_INTERVIEW 6 Nov 2026): ARION Pro and up; its products are sold through OLIVER.
  { id: 'shop', title: 'Shop', ticked: false, minTier: 'pro' },
]);

/** Step D's pages for a plan: a page the plan does not have is locked, with the upgrade words. Pure. */
export function pagesFor(tier) {
  return PAGE_CHOICES.map((p) => (p.id === 'shop' && !shopAllowed(tier) ? { ...p, locked: true, upgrade: { ...SHOP_LOCKED } } : { ...p, locked: false, upgrade: null }));
}

/** The emitter blocks each page is written from (onboardingDriver PAGE_BLUEPRINTS, plus the extra pages). */
// NO MADE-UP REVIEWS, EVER (Brandon, 6 Nov 2026: "Hard rule, we are not going
// to make up fake reviews"). No page is written with the testimonials emitter;
// the Reviews page is only built when the business has a real reviews address,
// and it sends people there.
export const PAGE_BLOCKS = Object.freeze({
  home: ['hero', 'services', 'cta'],
  services: ['hero', 'services', 'faq', 'cta'],
  about: ['hero', 'about', 'cta'],
  contact: ['hero', 'contact'],
  reviews: ['hero', 'cta'],
  'service-area': ['hero', 'cta'],
  blog: ['hero'],
  // The Shop page: its top, then the Website Studio shop widget (the products come from OLIVER, never written).
  shop: ['hero'],
  // The one product page the shop's cards open (/product/?p=<slug>): the shop widget only, nothing written.
  product: [],
  // Each service gets its own written page (Brandon, production walk 6 Nov 2026:
  // the pages built from the Services page's cards came out as the template's
  // filler; "If it produces a shit site then I can't sell it").
  service: ['hero', 'about', 'faq', 'cta'],
});

/**
 * Which pages get built, in menu order, with their addresses. Home is always
 * built and Contact always (the form that goes to SPARK); Services adds one
 * page per service under it.
 * @param {{ picked?: string[], services?: string[] }} a
 */
export function pagePlan({ picked, services = [], reviewsUrl = '', tier } = {}) {
  const want = new Set(Array.isArray(picked) && picked.length ? picked : PAGE_CHOICES.filter((p) => p.ticked).map((p) => p.id));
  // A Reviews page only with real reviews to send people to (no made-up reviews, 6 Nov 2026).
  if (!/^https?:\/\//i.test(String(reviewsUrl || '').trim())) want.delete('reviews');
  // A Shop only on a plan that has one (Pro and up); a plan that is not named has none.
  if (!shopAllowed(tier)) want.delete('shop');
  for (const p of PAGE_CHOICES) if (p.required) want.add(p.id);
  const out = [];
  for (const p of PAGE_CHOICES) {
    if (!want.has(p.id)) continue;
    const slug = p.id === 'home' ? '' : p.id;
    out.push({ id: p.id, kind: p.id, title: p.title, slug, href: slug ? `/${slug}/` : '/' });
    if (p.id === 'shop') out.push({ id: 'product', kind: 'product', title: 'Product', slug: 'product', href: '/product/', inMenu: false });
    if (p.id === 'services') {
      const used = new Set();
      for (const s of services.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 12)) {
        let sl = slugify(s);
        while (used.has(sl)) sl = `${sl}-2`;
        used.add(sl);
        out.push({ id: `service-${sl}`.slice(0, 64), kind: 'service', title: serviceTitle(s), slug: `services/${sl}`, href: `/services/${sl}/`, parent: 'services' });
      }
    }
  }
  // Contact last in the menu, as every website has it.
  const ci = out.findIndex((p) => p.id === 'contact');
  if (ci >= 0 && ci !== out.length - 1) out.push(out.splice(ci, 1)[0]);
  return out;
}

/** One service's own page, from the services block's card for it (no extra writing call). */
/** The Website Studio page template each page is built on (Portal src/design/samples/siteStarts.ts PAGE_STARTS, the set + New page offers). */
export const TEMPLATE_OF = Object.freeze({
  home: 'page-home', services: 'page-services', service: 'page-services', about: 'page-about', contact: 'page-contact', reviews: 'page-home', 'service-area': 'page-about', blog: 'page-blog',
  shop: 'page-home', product: null,
});

/** The Shop page's products: the Website Studio shop widget (Portal src/design/widgets/shop.ts "shop-grid"); the shop is the business's own (empty slot). */
export function shopSections(ctx) {
  const n = ctx.n;
  return [section(n, [[w(n('shop'), 'shop-grid', { heading: 'Shop', category: '', product_page: { href: '/product/' }, empty: 'Nothing here yet. Check back soon.', shop: '' }, { columns: 3 })]], { label: 'Products', anchor: 'shop', style: ctx.bands.plain })];
}

/** The product page: the shop widget's product ("shop-product"), the product from the page address. */
export function productSections(ctx) {
  const n = ctx.n;
  return [section(n, [[w(n('prod'), 'shop-product', { product: '', shop: '' })]], { label: 'Product', style: ctx.bands.plain })];
}

/** The "About us" template's team and area band, from the Business Profile. */
export function teamAndAreaSections(team, area, ctx) {
  const n = ctx.n;
  const people = (team || []).filter((t) => t && t.name).slice(0, 6);
  const places = [...(area?.cities || []), ...(area?.states || [])].filter(Boolean);
  const cols = [];
  if (people.length) cols.push([w(n('ib'), 'icon-box', { icon: 'users', title: 'Our team', body: paragraphs(people.map((t) => (t.role ? `${t.name}, ${t.role}` : t.name)).join('. ')) })]);
  if (places.length) cols.push([w(n('ib'), 'icon-box', { icon: 'pin', title: 'Where we work', body: paragraphs(places.join(', ')) })]);
  if (!cols.length) return [];
  return [section(n, cols, { label: 'Team and area', perRow: cols.length, perRowPhone: 1, style: ctx.bands.plain })];
}

/** Cut words to a length at a word, never in the middle of one ("...you love pla", 6 Nov 2026). Pure. */
export function clipWords(text, max) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max + 1);
  const at = cut.lastIndexOf(' ');
  return (at > max * 0.6 ? cut.slice(0, at) : t.slice(0, max)).replace(/[\s,;:|.-]+$/, '');
}

/** A US number as people write it, (712) 249-7509; anything else as given. Pure. */
export function phoneShown(phone) {
  const raw = String(phone || '').trim();
  const d = raw.replace(/\D/g, '');
  const ten = d.length === 11 && d.startsWith('1') ? d.slice(1) : d;
  return ten.length === 10 && !/^\+(?!1)/.test(raw) ? `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}` : raw;
}

/** A service's name as a title: each word's first letter capitalized; a word the owner already capitalized stays as typed ("iPhone repair" -> "iPhone Repair"). Pure. */
export function serviceTitle(name) {
  return String(name || '').trim().replace(/\s+/g, ' ').split(' ').map((word) => (/[A-Z]/.test(word) ? word : word.charAt(0).toUpperCase() + word.slice(1))).join(' ');
}

/** The services block's card for a service, by name; the model may reword the card's title ("board game retail" -> "Browse Board Game Retail"). */
export function cardFor(cards, title) {
  const want = String(title || '').toLowerCase().trim();
  const list = Array.isArray(cards) ? cards : [];
  return list.find((c) => String(c?.title || '').toLowerCase().trim() === want)
    || list.find((c) => String(c?.title || '').toLowerCase().includes(want))
    || null;
}

export function servicePageSections(service, ctx) {
  const n = ctx.n;
  const title = service.title;
  const desc = service.description || '';
  return [
    section(n, [[
      w(n('h'), 'heading', { text: title }, { level: 'h1' }),
      ...(desc ? [w(n('t'), 'text', { body: paragraphs(desc) }, undefined, { base: { fontSize: 18 } })] : []),
      w(n('b'), 'button', { label: ctx.ctaLabel || DEFAULT_CTA_LABEL, link: { href: '/contact/' } }),
    ]], { label: 'Top of the page', style: ctx.bands.heroShort }),
    section(n, [[
      w(n('h'), 'heading', { text: `About our ${title.toLowerCase()}` }, { level: 'h2' }),
      w(n('t'), 'text', { body: paragraphs(desc || `Ask us about ${title.toLowerCase()}: call or send us a message and we will tell you what is included and what it costs.`) }),
    ], [imageWidget(n, pictureFor(ctx, `service:${title.toLowerCase()}`, `${title} by ${ctx.businessName || 'our team'}`))]], { label: 'The service', style: ctx.bands.plain }),
  ];
}

/** Service area page words from the Business Profile's service area. */
export function serviceAreaSections(area, ctx) {
  const n = ctx.n;
  const places = [...(area?.cities || []), ...(area?.states || [])].filter(Boolean);
  const words = area?.kind === 'anywhere' ? 'We serve customers anywhere, online.' : area?.kind === 'radius' && area.miles && area.center_postal_code
    ? `We work within ${area.miles} miles of ${area.center_postal_code}.`
    : places.length ? `We work in ${places.join(', ')}.` : 'Tell your customers where you work.';
  return [section(n, [[
    w(n('h'), 'heading', { text: 'Where we work' }, { level: 'h2' }),
    w(n('t'), 'text', { body: paragraphs(words, area?.note || '') }),
    ...(places.length ? [w(n('il'), 'icon-list', { items: places.map((p) => ({ text: p, icon: 'pin' })) }, { inline: true })] : []),
  ]], { label: 'Service area', width: 'narrow', style: ctx.bands.plain })];
}

function blogSections(ctx) {
  const n = ctx.n;
  return [section(n, [[w(n('posts'), 'posts', { posts: [], source: 'latest' }, { count: 6, columns: 3 })]], { label: 'Latest posts', style: ctx.bands.plain })];
}

/* ── The whole site ────────────────────────────────────────────────────── */

/**
 * The site Website Studio opens. `blocksByPage` is what the emitters wrote:
 * { [pageId]: [{ kind, block }] } in display order; a block that failed is
 * simply missing (the page keeps the rest).
 *
 * @param {object} a
 * @param {string} a.name            the business name
 * @param {string} a.lookId          classic | bold | modern | minimal
 * @param {object} a.colors          { primary, secondary, accent }
 * @param {string[]} [a.accents]     the look's accents (Bold), as the owner kept them
 * @param {Array} a.plan             pagePlan()
 * @param {object} a.blocksByPage
 * @param {object} [a.contact]       { phone, email, address, hours }
 * @param {Array}  [a.social]        [{ network, href }]
 * @param {object} [a.pictures]      { about, gallery[] } the owner's own pictures
 * @param {object} [a.serviceArea]   Business Profile service area
 * @param {string} [a.siteId]
 * @param {string} [a.tagline]
 */
export function buildStudioSite({ name, lookId, colors = {}, accents = [], plan, blocksByPage = {}, contact: contactIn = {}, social = [], pictures = {}, serviceArea = null, siteId = 'site', tagline = '', ctaLabel = DEFAULT_CTA_LABEL, team = [], reviewsUrl = '' }) {
  // The business's own "Show my phone / email on my website" ticks (step A): an unticked one is nowhere on the site. The
  // contact form still sends to the business email (the form's recipient is the account's, not a page's text).
  const contact = { ...contactIn, ...(contactIn?.phone ? { phone: phoneShown(contactIn.phone) } : {}) };
  // Unticked = never PRINTED (top bar, footer, contact lines); a button may still use the business's own number/email
  // (ownContactHref reads phoneRaw / emailRaw), the writers never decide a target.
  contact.phoneRaw = contactIn?.phone || '';
  contact.emailRaw = contactIn?.email || '';
  if (contactIn?.showPhone === false) contact.phone = '';
  if (contactIn?.showEmail === false) contact.email = '';
  const look = lookFor(lookId);
  const ink = inkTokenFor(colors.primary);
  const bands = bandsFor(look.id, ink);
  const theme = { ...look.theme };
  const servicePages = plan.filter((p) => p.kind === 'service');
  // The services block on the Services page (or Home) carries a card per service: the service pages are written from it.
  const servicesBlock = (blocksByPage.services || blocksByPage.home || []).find((b) => b.kind === 'services')?.block || null;
  const pages = plan.map((p) => {
    const n = idMaker(p.id);
    const ctx = { n, pageKind: p.kind, bands, colors, contact, pictures, servicePages, ctaHref: '/contact/', ctaLabel, businessName: name };
    let sections = [];
    if (p.kind === 'service' && (blocksByPage[p.id] || []).length) {
      const sctx = { ...ctx, aboutSlot: `service:${p.title.toLowerCase()}` };
      for (const b of blocksByPage[p.id]) sections.push(...blockToStudioSections(b.kind, b.block, sctx));
    } else if (p.kind === 'service') {
      const card = cardFor(servicesBlock?.services || [], p.title) || { title: p.title, description: '' };
      sections = servicePageSections({ ...card, title: p.title }, ctx);
    } else {
      for (const b of blocksByPage[p.id] || []) {
        sections.push(...blockToStudioSections(b.kind, b.block, ctx));
      }
      if (p.kind === 'service-area') sections.splice(Math.min(1, sections.length), 0, ...serviceAreaSections(serviceArea, ctx));
      if (p.kind === 'about') { const at = sections.findIndex((x) => x.label === 'Our story'); sections.splice(at >= 0 ? at + 1 : sections.length, 0, ...teamAndAreaSections(team, serviceArea, ctx)); }
      if (p.kind === 'blog') sections.push(...blogSections(ctx));
      if (p.kind === 'shop') {
        // The page's one main heading when its top could not be written.
        if (!sections.length) sections.push(section(n, [[w(n('h'), 'heading', { text: 'Shop' }, { level: 'h1' })]], { label: 'Top of the page', style: ctx.bands.heroShort }));
        sections.push(...shopSections(ctx));
      }
      if (p.kind === 'product') sections.push(...productSections(ctx));
      if (p.kind === 'reviews' && /^https?:\/\//i.test(String(reviewsUrl || ''))) {
        sections.splice(Math.min(1, sections.length), 0, section(n, [[
          w(n('h'), 'heading', { text: 'Read what our customers say' }, { level: 'h2' }, { base: { align: 'center' } }),
          w(n('b'), 'button', { label: 'Read our reviews', link: { href: String(reviewsUrl).trim(), external: true } }, undefined, { base: { align: 'center' } }),
        ]], { label: 'Our reviews', width: 'narrow', style: ctx.bands.plain }));
      }
    }
    const meta = {
      slug: p.slug,
      title: p.kind === 'home' ? clipWords(`${name}${tagline ? ` | ${tagline}` : ''}`, 60) : clipWords(`${p.title} | ${name}`, 60),
      ...(p.parent ? { parent: p.parent } : {}),
    };
    const hero = sections[0]?.columns?.[0]?.widgets?.find((x) => x.type === 'text');
    const firstWords = String(hero?.content?.body || '').replace(/<[^>]+>/g, '').trim();
    if (firstWords) meta.description = clipWords(firstWords, 160);
    else if (p.kind === 'product') meta.description = clipWords(`Products from ${name}.`, 160);
    return { schema: DOC_SCHEMA, version: 1, mode: 'website', id: p.id, title: p.title, meta, theme, sections, ext: { builtBy: 'ai-website-builder', template: TEMPLATE_OF[p.kind] || null } };
  });
  const menu = menuItems(plan);
  return {
    schema: SITE_SCHEMA,
    version: 1,
    id: String(siteId).replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 64) || 'site',
    name,
    lang: 'en',
    theme,
    header: [],
    footer: [],
    pages,
    settings: { colors: globalColorsFor(colors, look.accents ? accents : []) },
    parts: [
      { id: MAIN_HEADER_ID, kind: 'header', name: 'Main header', rules: [{ show: true, place: 'site' }], sections: headerSections({ menu, contact, ctaLabel, cart: plan.some((p) => p.kind === 'shop') }), settings: { sticky: true } },
      { id: MAIN_FOOTER_ID, kind: 'footer', name: 'Main footer', rules: [{ show: true, place: 'site' }], sections: footerSections({ name, menu, contact, social, blurb: tagline }) },
    ],
  };
}

/** Every widget marked as a stand-in (a picture or a sample review), page by page: what the owner still has to replace. */
export function standInsOf(site) {
  const out = [];
  for (const page of site.pages || []) {
    for (const s of page.sections || []) {
      if (s.ext?.standIn) out.push({ page: page.title, widget: s.id, what: 'picture' });
      for (const c of s.columns || []) for (const wd of c.widgets || []) {
        if (wd.ext?.standIn) out.push({ page: page.title, widget: wd.id, what: wd.ext.standInWhat || 'picture' });
      }
    }
  }
  return out;
}

export default { blockToStudioSections, buildStudioSite, pagePlan, pagesFor, shopAllowed, PAGE_CHOICES, PAGE_BLOCKS, standInImage, standInsOf, studioIcon, formFieldOf, inkTokenFor, bandsFor, headerSections, footerSections, menuItems };
