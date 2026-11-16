// lib/siteMigration/elementorJson.js — a page's Elementor data (_elementor_data,
// read through the IA plugin's GET /pages/<id>/sections) as Website Studio
// sections. The widgets Elementor and we both have are mapped one to one with
// their words, links, pictures and the simple looks (alignment, colors, the
// container's direction, width and background); everything else is kept as
// the HTML the published page shows for that element (found by its data-id on
// the live page), named on the report. Nothing on the page is dropped.
//
// Pure: the tree and the page context in, sections out.

import { iconFromSvg, W, keepAsHtml, column, section, spanOf, colorOf, sidesOf, linkValue, imageValue, plain, fieldKind, fieldName, MAX_BOX_DEPTH } from './build.js';
import { findAll, attr, textOf, innerHtml, parseHtml } from './htmlTree.js';
import { elementDecls } from './cssPick.js';
import { flowFragment, formFromDom } from './flowHtml.js';
import { isAtomicContainer, isAtomicWidget, plainFromData, plainFromDom, atomicTypeOfDom, classicOf, styleClasses, atomicDecls, widgetLook, boxDecls, atomicIsRow } from './elementorAtomic.js';

/** Elementor's names for its widgets, for the report ("Flip box", not "flip-box"). */
export const WIDGET_NAMES = {
  'flip-box': 'Flip box', 'call-to-action': 'Call to action', 'price-table': 'Price table', 'price-list': 'Price list', countdown: 'Countdown',
  lottie: 'Lottie animation', hotspot: 'Hotspots', 'video-playlist': 'Video playlist', 'media-carousel': 'Media carousel',
  'testimonial-carousel': 'Testimonial carousel', reviews: 'Reviews carousel', 'animated-headline': 'Animated headline',
  'table-of-contents': 'Table of contents', 'share-buttons': 'Share buttons', 'post-info': 'Post info', 'post-navigation': 'Post navigation',
  'author-box': 'Author box', 'post-comments': 'Comments', template: 'Saved template', global: 'Global widget', shortcode: 'Shortcode',
  'loop-carousel': 'Loop carousel', 'nested-carousel': 'Carousel', 'text-path': 'Text path', 'code-highlight': 'Code highlight',
  sitemap: 'Sitemap', blockquote: 'Blockquote', 'paypal-button': 'PayPal button', 'stripe-button': 'Payment button', login: 'Login form',
  'mega-menu': 'Mega menu', 'off-canvas': 'Off-canvas', 'progress-tracker': 'Progress tracker', 'theme-post-custom-field': 'Custom field',
  'wp-widget-': 'WordPress widget',
};

export const widgetName = (type) => WIDGET_NAMES[type]
  || (/^e-/.test(String(type || '')) ? `Elementor 4 ${String(type).slice(2).replace(/[-_]+/g, ' ')}` : null)
  || String(type || 'widget').replace(/[-_]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

const S = (n) => n?.settings || {};
const num = (v) => { const x = Number(typeof v === 'object' && v ? v.size : v); return Number.isFinite(x) ? x : null; };

/** The live page's element for an Elementor id (its data-id), from an index made once per page. */
export function domIndex(dom) {
  const map = new Map();
  if (dom) for (const e of findAll(dom, (x) => !!x.attrs['data-id'])) if (!map.has(e.attrs['data-id'])) map.set(e.attrs['data-id'], e);
  return map;
}

function rendered(ctx, node) {
  return ctx.domById ? ctx.domById.get(node.id) || null : null;
}

/** Keep one element as the HTML the live page shows for it. */
function asHtml(ctx, node, why) {
  const el = rendered(ctx, node);
  const name = node.elType === 'widget' ? widgetName(node.widgetType) : 'Layout block';
  if (!el) {
    ctx.lost.push({ name, why: 'it is not on the published page (hidden, or empty)' });
    return null;
  }
  return keepAsHtml(ctx, el, { name, why });
}

function linkOf(ctx, l) {
  if (!l || typeof l !== 'object' || !l.url) return null;
  return linkValue(l.url, ctx, { newTab: !!l.is_external, nofollow: !!l.nofollow });
}

function imgOf(ctx, v, alt = '') {
  if (!v || typeof v !== 'object' || !v.url) return null;
  return imageValue(v.url, v.alt || alt, ctx);
}

/** A widget's simple look: alignment and color. */
function looks(s, colorKey) {
  const base = {};
  const al = s.align || s.text_align;
  if (['left', 'center', 'right', 'justify'].includes(al)) base.align = al;
  const c = colorOf(s[colorKey]);
  if (c) base.color = c;
  const fs = s.typography_font_size;
  if (fs && typeof fs === 'object' && (!fs.unit || fs.unit === 'px') && num(fs) > 0) base.fontSize = num(fs);
  return Object.keys(base).length ? { base } : null;
}

const SIZE = { xs: 'xs', sm: 's', md: 'm', lg: 'l', xl: 'xl' };

/** The text-editor's HTML: one Text widget, or several widgets when it holds pictures, tables or embeds. */
export function richWidgets(ctx, html) {
  if (/<(img|table|iframe|figure|video|audio|form|pre|svg|canvas|object)\b/i.test(String(html || ''))) return flowFragment(ctx, String(html || ''));
  const w = W.text(ctx, html);
  return w.content.body ? [w] : [];
}

/**
 * The widgets read from the PUBLISHED page (no plugin, so no Elementor data):
 * the ones elementorHtml.js reads the settings of. Any other widget read from
 * the page is kept as its HTML.
 */
export const DOM_MAPPED = new Set(['icon', 'heading', 'theme-page-title', 'text-editor', 'button', 'image', 'spacer', 'divider', 'html', 'video', 'google_maps',
  'icon-list', 'icon-box', 'image-box', 'testimonial', 'counter', 'star-rating', 'progress', 'alert', 'accordion', 'toggle', 'tabs',
  'nested-accordion', 'nested-tabs', 'image-gallery', 'gallery', 'image-carousel', 'social-icons', 'menu-anchor', 'theme-site-logo', 'site-logo',
  'nav-menu', 'ia_mega_menu', 'ia_mobile_menu', 'mega-menu', 'form', 'posts', 'ia_posts', 'loop-grid', 'archive-posts', 'search-form', 'shortcode']);

/**
 * One Elementor widget as ours, never losing it: when the mapping gives
 * nothing but the published page shows words or a picture for it, that is
 * kept as HTML instead.
 */
export function convertWidget(ctx, node) {
  // Elementor 4's atomic widgets (D-IMPORTER-ATOMIC-EMPTY): read as the Elementor 3 widget they are, their look from their classes.
  if (isAtomicWidget(node)) return convertAtomic(ctx, node);
  // A Saved template read from the page with an Elementor Pro Menu in it (elementorHtml.js): its widgets, not its HTML.
  // Its Hide on (Briarwood's desktop menu is hidden on tablets and phones) goes on what it became.
  if (node._dom && node.widgetType === 'template' && node.elements?.length) {
    const out = convertChildren(ctx, node.elements, 1);
    const look = ownLook(ctx, node);
    if (out.length && Object.keys(look).length && out[0].type !== 'html') out[0].style = { ...(out[0].style || {}), ...look };
    return out;
  }
  if (node._dom && !DOM_MAPPED.has(node.widgetType)) return asHtmlList(ctx, node, 'Website Studio has no widget like it yet');
  const out = mapWidget(ctx, node);
  if (out.length) {
    const look = ownLook(ctx, node);
    if (Object.keys(look).length && out[0].type !== 'html') out[0].style = { ...(out[0].style || {}), ...look };
    return out;
  }
  const el = rendered(ctx, node);
  if (el && (textOf(el) || findAll(el, (e) => ['img', 'iframe', 'svg', 'i', 'video', 'canvas'].includes(e.tag)).length)) return asHtmlList(ctx, node, 'its content could not be read into a widget');
  return out;
}

/**
 * One Elementor 4 widget: its plain shape (from the plugin's data, or read off
 * the published page) as the Elementor 3 widget mapWidget knows, with its
 * color, size and alignment from its style classes. A type with no widget of
 * ours, or one that gives nothing, is kept as the HTML the page shows.
 */
function convertAtomic(ctx, node) {
  const el = rendered(ctx, node);
  const plainShape = node._plain || plainFromData(node);
  let classic = classicOf(node, plainShape, el);
  // The plugin's data in a shape not read here (a newer Elementor): the published element says the same.
  if (!classic && !node._plain && el && atomicTypeOfDom(el) === node.widgetType) classic = classicOf(node, plainFromDom(node.widgetType, el), el);
  const out = classic ? mapWidget(ctx, classic) : [];
  if (out.length) {
    const look = widgetLook(atomicDecls(ctx.sheets, styleClasses(node, el)));
    if (look && out[0].type !== 'html') out[0].style = { ...(out[0].style || {}), base: { ...(out[0].style?.base || {}), ...look.base } };
    const own = ownLook(ctx, node);
    if (own.hideOn && out[0].type !== 'html') out[0].style = { ...(out[0].style || {}), hideOn: own.hideOn };
    return out;
  }
  if (el && (textOf(el) || findAll(el, (e) => ['img', 'iframe', 'svg', 'video', 'canvas'].includes(e.tag)).length || ['img', 'iframe', 'video', 'hr'].includes(el.tag))) {
    return asHtmlList(ctx, node, classic ? 'its content could not be read into a widget' : 'Website Studio has no widget like it yet');
  }
  if (!el) ctx.lost.push({ name: widgetName(node.widgetType), why: 'it is not on the published page (hidden, or empty)' });
  return [];
}

function mapWidget(ctx, node) {
  const s = S(node);
  const t = node.widgetType;
  switch (t) {
    case 'heading': case 'theme-page-title': case 'animated-headline': {
      const text = t === 'animated-headline' ? [s.before_text, s.highlighted_text || s.rotating_text?.split('\n')[0], s.after_text].filter(Boolean).join(' ') : plain(s.title);
      if (!text && t === 'theme-page-title') return [W.heading(ctx, ctx.pageTitle || '', 'h1')];
      return text ? [W.heading(ctx, text, s.header_size || 'h2', linkOf(ctx, s.link), looks(s, 'title_color'))] : [];
    }
    case 'text-editor': return richWidgets(ctx, s.editor).map((w) => (w.type === 'text' && looks(s, 'text_color') ? { ...w, style: looks(s, 'text_color') } : w));
    case 'button': return [W.button(ctx, s.text, linkOf(ctx, s.link), { size: SIZE[s.size] || 'm' }, looks(s, 'button_text_color'))];
    case 'image': {
      const img = imgOf(ctx, s.image);
      if (!img) return [];
      const link = s.link_to === 'custom' ? linkOf(ctx, s.link) : null;
      return [W.image(ctx, img, { caption: s.caption_source === 'custom' ? plain(s.caption) : '', link, lightbox: s.link_to === 'file' || s.open_lightbox === 'yes' }, looks(s))];
    }
    case 'spacer': return [W.spacer(ctx, num(s.space) ?? 50)];
    case 'divider': return [W.divider(ctx)];
    case 'html': return [keepAsHtml(ctx, String(s.html || ''), { name: 'Custom HTML', why: 'it was your own code on the old site', kind: 'source-html' })];
    case 'video': {
      const url = s.video_type === 'vimeo' ? s.vimeo_url : s.video_type === 'hosted' ? (s.hosted_url?.url || s.external_url?.url) : s.youtube_url;
      return url ? [W.video(ctx, url)] : asHtmlList(ctx, node, 'its video address could not be read');
    }
    case 'audio': return s.link?.url ? [W.audio(ctx, s.link.url)] : [];
    case 'google_maps': return s.address ? [W.map(ctx, plain(s.address), num(s.height) || 320)] : [];
    case 'icon-list': {
      const items = (s.icon_list || []).map((x) => ({ text: plain(x.text), ...(linkOf(ctx, x.link) ? { link: linkOf(ctx, x.link) } : {}) })).filter((x) => x.text);
      return items.length ? [W.iconList(ctx, items, s.view === 'inline')] : [];
    }
    case 'icon': {
      const svg = rendered(ctx, node) && findAll(rendered(ctx, node), (e) => e.tag === 'svg')[0];
      const icon = svg ? iconFromSvg(svg, String(s.selected_icon?.value || 'icon').split(' ').pop()) : null;
      return icon ? [W.icon(ctx, icon, linkOf(ctx, s.link))] : [];
    }
    case 'icon-box': {
      const w = W.iconBox(ctx, plain(s.title_text), s.description_text, linkOf(ctx, s.link));
      const svg = rendered(ctx, node) && findAll(rendered(ctx, node), (e) => e.tag === 'svg')[0];
      const icon = svg ? iconFromSvg(svg, String(s.selected_icon?.value || 'icon').split(' ').pop()) : null;
      if (icon) w.content.icon = icon;
      return [w];
    }
    case 'image-box': return [W.imageBox(ctx, imgOf(ctx, s.image), plain(s.title_text), s.description_text, linkOf(ctx, s.link))];
    case 'testimonial': return [W.testimonial(ctx, plain(s.testimonial_content), plain(s.testimonial_name), plain(s.testimonial_job), imgOf(ctx, s.testimonial_image))];
    case 'counter': return [W.counter(ctx, s.ending_number ?? '', plain(s.title), s.prefix || '', s.suffix || '')];
    case 'star-rating': case 'rating': return [W.rating(ctx, num(s.rating) ?? 5, plain(s.title))];
    case 'progress': return [W.progress(ctx, plain(s.title), num(s.percent) ?? 0)];
    case 'alert': return [W.alert(ctx, plain(s.alert_title), s.alert_description, s.alert_type)];
    case 'accordion': case 'toggle': {
      const items = (s.tabs || []).map((x) => ({ title: plain(x.tab_title), body: x.tab_content || '' }));
      return items.length ? [W.accordion(ctx, items, s.faq_schema === 'yes', t)] : [];
    }
    case 'tabs': {
      const items = (s.tabs || []).map((x) => ({ title: plain(x.tab_title), body: x.tab_content || '' }));
      return items.length ? [W.tabs(ctx, items)] : [];
    }
    case 'nested-accordion': case 'nested-tabs': {
      // Each item's content is a container of widgets: its words, from the live page when it has them.
      const titles = (s.items || s.tabs || []).map((x) => plain(x.item_title || x.tab_title));
      const kids = node.elements || [];
      if (kids.some((k) => (k.elements || []).some((w) => !['text-editor', 'heading'].includes(w.widgetType)))) return asHtmlList(ctx, node, 'its items hold more than words');
      const items = titles.map((title, i) => ({ title, body: (kids[i]?.elements || []).map((w) => (w.widgetType === 'heading' ? `<h3>${plain(S(w).title)}</h3>` : S(w).editor || '')).join('') }));
      return [t === 'nested-tabs' ? W.tabs(ctx, items) : W.accordion(ctx, items, s.faq_schema === 'yes')];
    }
    case 'image-gallery': case 'gallery': case 'basic-gallery': {
      const list = (s.wp_gallery || s.gallery || []).map((g) => imageValue(g.url, g.alt || '', ctx)).filter(Boolean);
      return list.length ? [W.gallery(ctx, list, num(s.gallery_columns) || num(s.columns) || 3)] : [];
    }
    case 'image-carousel': {
      const slides = (s.carousel || []).map((g) => ({ image: imageValue(g.url, g.alt || '', ctx) })).filter((x) => x.image);
      return slides.length ? [W.carousel(ctx, slides)] : [];
    }
    case 'slides': {
      const slides = (s.slides || []).map((x) => ({ ...(imgOf(ctx, x.background_image) ? { image: imgOf(ctx, x.background_image) } : {}), title: plain(x.heading), body: plain(x.description) }));
      return slides.length ? [W.carousel(ctx, slides)] : [];
    }
    case 'social-icons': {
      const links = (s.social_icon_list || []).map((x) => {
        const net = networkOf(x.social_icon?.value || x.social || '', x.link?.url || '');
        const link = linkOf(ctx, x.link);
        return net && link ? { network: net, link } : null;
      }).filter(Boolean);
      return links.length ? [W.socialIcons(ctx, links)] : [];
    }
    case 'call-to-action': return [W.ctaBox(ctx, imgOf(ctx, s.bg_image), plain(s.title), s.description || '', plain(s.button), linkOf(ctx, s.link))];
    case 'flip-box': return [W.flipBox(ctx, plain(s.title_text_a), plain(s.description_text_a), plain(s.title_text_b), plain(s.description_text_b), linkOf(ctx, s.link))];
    case 'menu-anchor': return s.anchor ? [W.anchor(ctx, String(s.anchor))] : [];
    case 'theme-site-logo': case 'site-logo': {
      const el = rendered(ctx, node);
      const img = el ? findAll(el, (e) => e.tag === 'img')[0] : null;
      return [W.siteLogo(ctx, img ? imageValue(img.attrs['data-src'] || img.attrs.src, img.attrs.alt || 'Logo', ctx, { width: img.attrs.width, height: img.attrs.height }) : null, { href: '/' })];
    }
    case 'theme-site-title': return [W.siteTitle(ctx, ctx.siteName || '')];
    case 'mega-menu': {
      // Elementor Pro's Menu (briarwoodsmiles.com): each link's dropdown container becomes columns (15 Nov 2026).
      const items = elementorMegaItems(ctx, node);
      return items.length ? [W.navMenu(ctx, items)] : asHtmlList(ctx, node, 'its menu could not be read');
    }
    case 'nav-menu': case 'ia_mega_menu': case 'ia_mobile_menu': {
      // The IA plugin's Mega Menu with Split Panel: its groups become two panels (15 Nov 2026).
      const mega = t === 'ia_mega_menu' ? iaMegaItems(ctx, s, rendered(ctx, node)) : [];
      if (mega.length) return [W.navMenu(ctx, mega)];
      const items = menuItemsFor(ctx, s.menu, rendered(ctx, node));
      return items.length ? [W.navMenu(ctx, items)] : asHtmlList(ctx, node, 'its menu could not be read');
    }
    case 'form': case 'ia_form': {
      if (Array.isArray(s.form_fields)) return [formWidget(ctx, s)];
      const f = rendered(ctx, node) && findAll(rendered(ctx, node), (e) => e.tag === 'form')[0];
      const w = f ? formFromDom(ctx, f) : null;
      return w ? [w] : asHtmlList(ctx, node, 'its fields could not be read');
    }
    case 'posts': case 'ia_posts': case 'loop-grid': case 'archive-posts': {
      ctx.usesPosts = true;
      return [W.posts(ctx, num(s.columns) || num(s.posts_per_row) || 3, num(s.posts_per_page) || 6)];
    }
    case 'search-form': case 'search': return [W.search(ctx, s.placeholder || 'Search')];
    case 'shortcode': return asHtmlList(ctx, node, 'a WordPress shortcode does nothing outside WordPress, so what it showed is kept');
    default: return asHtmlList(ctx, node, 'Website Studio has no widget like it yet');
  }
}

function asHtmlList(ctx, node, why) {
  const w = asHtml(ctx, node, why);
  return w ? [w] : [];
}

/** A Font Awesome brand name or a link's host as a social network we draw. */
export function networkOf(icon, url) {
  const s = `${icon} ${url}`.toLowerCase();
  for (const [net, re] of [['facebook', /facebook/], ['instagram', /instagram/], ['linkedin', /linkedin/], ['youtube', /youtube|youtu\.be/], ['x', /twitter|x-twitter|\bx\.com/],
    ['tiktok', /tiktok/], ['pinterest', /pinterest/], ['yelp', /yelp/], ['google', /google|g\.page/], ['nextdoor', /nextdoor/], ['threads', /threads/], ['whatsapp', /whatsapp/], ['email', /envelope|mailto:/], ['phone', /phone|tel:/]]) {
    if (re.test(s)) return net;
  }
  return null;
}

/** An Elementor form as our Form, its fields kept; it posts to the business's contacts. */
export function formWidget(ctx, s) {
  const fields = [];
  for (const f of s.form_fields || []) {
    const kind = fieldKind(f.field_type);
    if (!kind || f.field_type === 'hidden' || f.field_type === 'html' || f.field_type === 'step') continue;
    const label = plain(f.field_label) || plain(f.placeholder) || kind;
    const field = { label, name: fieldName(f.custom_id || label, `field_${fields.length + 1}`), kind, required: f.required === 'true' || f.required === true || f.required === 'yes' };
    if (f.placeholder) field.placeholder = plain(f.placeholder);
    if (['select', 'radio', 'checkbox'].includes(kind) && f.field_options) field.choices = String(f.field_options).split(/\r?\n/).map((x) => x.split('|')[0].trim()).filter(Boolean).join(', ');
    if (num(f.width) && num(f.width) <= 50) field.width = 'half';
    fields.push(field);
  }
  const form = {
    fields: fields.length ? fields : [{ label: 'Name', name: 'name', kind: 'text', required: true }, { label: 'Email', name: 'email', kind: 'email', required: true }],
    submit: plain(s.button_text) || 'Send',
    thanks: plain(s.success_message) || 'Thank you. We will be in touch soon.',
    purpose: String(s._ia_form_purpose || 'contact'),
  };
  if ((s.submit_actions || []).includes?.('redirect') && s.redirect_to) {
    const l = linkValue(s.redirect_to, ctx);
    if (l) form.redirect = l;
  }
  ctx.forms.push({ name: plain(s.form_name) || 'Form', fields: form.fields.length, purpose: form.purpose });
  return W.form(ctx, form);
}

/** A menu's items: the plugin's menu by its slug, else the links of the live menu. */
export function menuItemsFor(ctx, slug, el) {
  const m = slug && (ctx.menus || []).find((x) => x.slug === slug || String(x.menu_id) === String(slug));
  if (m && m.items?.length) {
    ctx.menusUsed.push({ name: m.name, items: m.items.length });
    return menuTree(ctx, m.items);
  }
  if (el) {
    const items = navFromDom(ctx, el);
    if (items.length) ctx.menusUsed.push({ name: 'Menu', items: countItems(items) });
    return items;
  }
  return [];
}

const countItems = (items) => items.reduce((n, x) => n + 1 + countItems(x.children || []), 0);

/** The plugin's flat menu items as our nested ones. */
export function menuTree(ctx, flat) {
  const sorted = [...flat].sort((a, b) => (a.position || 0) - (b.position || 0));
  const byId = new Map(sorted.map((x) => [String(x.item_id), { label: plain(x.title).replace(/\s*[▾▼⌄]\s*$/, ''), link: { href: ctx.link(x.url || '#'), ...(x.target === '_blank' ? { newTab: true } : {}) }, children: [] }]));
  const top = [];
  for (const x of sorted) {
    const node = byId.get(String(x.item_id));
    const parent = x.parent_item_id ? byId.get(String(x.parent_item_id)) : null;
    (parent || { children: top }).children.push(node);
  }
  const trim = (list) => list.map((n) => (n.children.length ? { ...n, children: trim(n.children) } : { label: n.label, link: n.link }));
  return trim(top);
}

/** A menu read from the page: the first list of links, nested lists as children. */
export function navFromDom(ctx, el) {
  const ul = findAll(el, (e) => e.tag === 'ul')[0];
  if (!ul) return [];
  const walk = (list) => list.children.filter((c) => c.type === 'el' && c.tag === 'li').map((li) => {
    const a = li.children.find((c) => c.type === 'el' && c.tag === 'a') || findAll(li, (e) => e.tag === 'a')[0];
    const sub = findAll(li, (e) => e.tag === 'ul')[0];
    const label = a ? textOf(a).replace(/\s*[▾▼⌄]\s*$/, '') : '';
    const item = { label, link: { href: ctx.link(a?.attrs.href || '#'), ...(a?.attrs.target === '_blank' ? { newTab: true } : {}) } };
    const kids = sub ? walk(sub) : [];
    return kids.length ? { ...item, children: kids } : item;
  }).filter((x) => x.label);
  return walk(ul);
}

/* ── mega menus (Website Studio's Menu, approved 15 Nov 2026) ────────────── */

/** A link and its words as a Menu link, or null (no words). */
const menuLink = (label, link) => (label ? { label, link: link || { href: '#' } } : null);

/** Every link in a Menu link list, its children folded in after it (one level). */
const flatLinks = (items) => items.flatMap((x) => [{ label: x.label, link: x.link }, ...flatLinks(x.children || [])]);

/** The widgets inside an element, nested containers opened, in order. */
const widgetsIn = (el) => (el?.elements || []).flatMap((c) => (c.elType === 'widget' ? [c] : widgetsIn(c)));

/**
 * The containers that hold widgets directly: the columns of a dropdown
 * (Briarwood: a picture, a heading, a vertical Nav Menu in each).
 */
function columnsIn(el) {
  const kids = el?.elements || [];
  if (kids.some((k) => k.elType === 'widget')) return [el];
  return kids.flatMap(columnsIn);
}

/** The links a column's widgets show: a Nav Menu, an Icon list, Buttons and the links in a Text editor. */
function linksOfWidgets(ctx, list) {
  const out = [];
  for (const w of list) {
    const s = S(w);
    if (w.widgetType === 'nav-menu') out.push(...flatLinks(menuItemsFor(ctx, s.menu, rendered(ctx, w))));
    else if (w.widgetType === 'icon-list') for (const x of s.icon_list || []) { const l = menuLink(plain(x.text), linkOf(ctx, x.link)); if (l) out.push(l); }
    else if (w.widgetType === 'button') { const l = menuLink(plain(s.text), linkOf(ctx, s.link)); if (l) out.push(l); }
    else if (w.widgetType === 'text-editor') for (const a of findAll(parseHtml(String(s.editor || '')), (e) => e.tag === 'a' && e.attrs.href)) { const l = menuLink(textOf(a), { href: ctx.link(a.attrs.href) }); if (l) out.push(l); }
  }
  return out;
}

/** One dropdown column as a mega menu section: its picture or icon, its heading (and link), its links. */
function sectionOf(ctx, col) {
  const list = widgetsIn(col);
  const head = list.find((w) => w.widgetType === 'heading');
  const pic = list.find((w) => w.widgetType === 'image');
  const ic = list.find((w) => w.widgetType === 'icon');
  const image = pic ? imgOf(ctx, S(pic).image) : null;
  const svg = !image && ic && rendered(ctx, ic) ? findAll(rendered(ctx, ic), (e) => e.tag === 'svg')[0] : null;
  const icon = svg ? iconFromSvg(svg, String(S(ic).selected_icon?.value || 'icon').split(' ').pop()) : null;
  const heading = head ? plain(S(head).title) : '';
  const link = head ? linkOf(ctx, S(head).link) : null;
  const links = linksOfWidgets(ctx, list);
  if (!heading && !links.length) return null;
  return {
    heading, media: image ? 'picture' : icon ? 'icon' : 'none',
    ...(image ? { image } : {}), ...(icon ? { icon } : {}), ...(link ? { link } : {}), links,
  };
}

/**
 * Elementor Pro's Menu (widget "mega-menu"): its links (settings.menu_items)
 * and, for each link with dropdown content, the container that holds it (the
 * widget's elements, one per link). A dropdown made of columns comes in as
 * "Mega menu: columns"; a link without one, or one whose dropdown holds no
 * heading or links, comes in as a plain link (its links under it, if any).
 */
export function elementorMegaItems(ctx, node) {
  const s = S(node);
  const rows = Array.isArray(s.menu_items) ? s.menu_items : [];
  const kids = node.elements || [];
  const width = s.content_width === 'fit_to_content' ? 'content' : 'page';
  const items = rows.map((r, i) => {
    const label = plain(r.item_title).replace(/\s*[▾▼⌄]\s*$/, '');
    const link = linkOf(ctx, r.item_link) || { href: '#' };
    if (!label) return null;
    const box = r.item_dropdown_content === 'yes' || r.item_dropdown_content === true ? kids[i] : null;
    if (!box) return { label, link };
    const sections = columnsIn(box).map((c) => sectionOf(ctx, c)).filter(Boolean);
    if (!sections.some((x) => x.heading)) {
      const children = sections.flatMap((x) => x.links);
      return children.length ? { label, link, children } : { label, link };
    }
    return { label, link, opens: 'cols', sections, perRow: String(Math.max(2, Math.min(5, sections.length))), width };
  }).filter(Boolean);
  if (items.length) ctx.menusUsed.push({ name: 'Menu', items: items.length });
  return items;
}

/** The IA plugin's "Label | URL | Description" lines. */
export function iaSubItems(ctx, text) {
  return String(text || '').split(/\r?\n/).map((line) => {
    const [label, url, desc] = line.split('|').map((x) => String(x || '').trim());
    return label ? { label, link: { href: ctx.link(url || '#') }, ...(desc ? { line: desc } : {}) } : null;
  }).filter(Boolean);
}

/**
 * The IA plugin's Mega Menu (widget "ia_mega_menu"). Split Panel draws the
 * same groups (menu_groups) under every Mega Menu Trigger: those links come in
 * as "Mega menu: two panels", each group with its name, its icon (from the
 * published page, when shown) and its links with their descriptions. Column
 * Dropdown and Full Width Banner hold a flat list of links (no groups), so
 * their triggers come in as the plain list with those links under them.
 * Without the plugin's data the published page is read the same way.
 */
export function iaMegaItems(ctx, s, el) {
  const rows = Array.isArray(s.menu_items) ? s.menu_items : [];
  if (rows.length) {
    const split = (s.menu_style || 'split-panel') === 'split-panel';
    const icons = el ? findAll(el, (e) => (e.attrs.class || '').split(/\s+/).includes('ia-mega-group-icon')).map((x) => findAll(x, (e) => e.tag === 'svg')[0] || null) : [];
    const groups = (Array.isArray(s.menu_groups) ? s.menu_groups : []).map((g, gi) => {
      const icon = icons[gi] ? iconFromSvg(icons[gi], String(g.group_icon?.value || 'icon').split(' ').pop()) : null;
      return { ...(icon ? { icon } : {}), name: plain(g.group_label), links: iaSubItems(ctx, g.group_items) };
    }).filter((g) => g.name);
    const items = rows.map((r) => {
      const label = plain(r.item_label);
      const link = linkOf(ctx, r.item_link) || { href: '#' };
      if (!label) return null;
      if (r.item_type !== 'mega_trigger') return { label, link };
      if (split && groups.length) return { label, link, opens: 'two', groups: structuredClone(groups), width: s.dropdown_width === 'full-width' || !s.dropdown_width ? 'page' : 'content' };
      const children = iaSubItems(ctx, r.sub_items).map((x) => ({ label: x.label, link: x.link }));
      return children.length ? { label, link, children } : { label, link };
    }).filter(Boolean);
    if (items.length) ctx.menusUsed.push({ name: 'Mega menu', items: items.length });
    return items;
  }
  return el ? iaMegaFromDom(ctx, el) : [];
}

/** The IA plugin's Mega Menu read from its published HTML (no plugin data). */
function iaMegaFromDom(ctx, el) {
  const cls = (e, c) => (e.attrs?.class || '').split(/\s+/).includes(c);
  const lis = findAll(el, (e) => e.tag === 'li' && cls(e, 'ia-mega-item'));
  const linksIn = (box) => findAll(box, (e) => e.tag === 'a' && cls(e, 'ia-mega-link')).map((a) => {
    const t = findAll(a, (e) => cls(e, 'ia-mega-link-title'))[0];
    const d = findAll(a, (e) => cls(e, 'ia-mega-link-desc'))[0];
    const label = textOf(t || a);
    return label ? { label, link: { href: ctx.link(a.attrs.href || '#') }, ...(d && textOf(d) ? { line: textOf(d) } : {}) } : null;
  }).filter(Boolean);
  const items = lis.map((li) => {
    const a = li.children.find((c) => c.type === 'el' && c.tag === 'a');
    const label = a ? textOf(a).replace(/\s*[▾▼⌄]\s*$/, '') : '';
    if (!label) return null;
    const link = { href: ctx.link(a.attrs.href || '#'), ...(a.attrs.target === '_blank' ? { newTab: true } : {}) };
    const panel = findAll(li, (e) => cls(e, 'ia-mega-panel'))[0];
    if (panel) {
      const heads = findAll(panel, (e) => cls(e, 'ia-mega-group'));
      const bodies = findAll(panel, (e) => cls(e, 'ia-mega-group-content'));
      const groups = heads.map((h, gi) => {
        const name = textOf(findAll(h, (e) => cls(e, 'ia-mega-group-label'))[0] || h);
        const svg = findAll(h, (e) => e.tag === 'svg')[0];
        const icon = svg ? iconFromSvg(svg, 'icon') : null;
        return name ? { ...(icon ? { icon } : {}), name, links: bodies[gi] ? linksIn(bodies[gi]) : [] } : null;
      }).filter(Boolean);
      if (groups.length) return { label, link, opens: 'two', groups, width: 'page' };
    }
    const drop = findAll(li, (e) => cls(e, 'ia-mega-dropdown'))[0];
    const children = drop ? linksIn(drop).map((x) => ({ label: x.label, link: x.link })) : [];
    return children.length ? { label, link, children } : { label, link };
  }).filter(Boolean);
  if (items.length) ctx.menusUsed.push({ name: 'Mega menu', items: items.length });
  return items;
}

/* ── layout ──────────────────────────────────────────────────────────────── */

/** An Elementor 4 container's look: background color or picture (and its overlay), padding, height; from its style classes. */
function atomicBoxLook(ctx, node) {
  const { base, url, overlay } = boxDecls(atomicDecls(ctx.sheets, styleClasses(node, rendered(ctx, node))));
  if (url) {
    const img = imageValue(url, '', ctx);
    if (img) base.backgroundImage = img;
    if (img && overlay) base.overlay = overlay;
  }
  const out = Object.keys(base).length ? { base } : {};
  Object.assign(out, ownLook(ctx, node));
  return Object.keys(out).length ? out : null;
}

function boxLook(ctx, node) {
  if (isAtomicContainer(node)) return atomicBoxLook(ctx, node);
  const s = S(node);
  const base = {};
  const bg = s.background_background === 'classic' ? colorOf(s.background_color) : null;
  if (bg) base.background = bg;
  if (s.background_background === 'classic' && s.background_image?.url) {
    const img = imageValue(s.background_image.url, '', ctx);
    if (img) base.backgroundImage = img;
  }
  const pad = sidesOf(s.padding);
  if (pad) base.padding = pad;
  const decl = ctx.sheets ? elementDecls(ctx.sheets, node.id) : {};
  if (!base.background && colorOf(decl['background-color'])) base.background = colorOf(decl['background-color']);
  const out = Object.keys(base).length ? { base } : {};
  Object.assign(out, ownLook(ctx, node));
  return Object.keys(out).length ? out : null;
}

/**
 * What an element carries for the author's own CSS and per-screen hiding:
 * its own class names (Advanced > CSS classes; Elementor's own classes left
 * out) and Hide on desktop / tablet / mobile. The classes join the page's
 * names, so the old stylesheets' rules for them come over with the page.
 */
export function ownLook(ctx, node) {
  const s = S(node);
  const el = rendered(ctx, node);
  const fromDom = el ? String(el.attrs.class || '').split(/\s+/) : [];
  const fromData = String(s.css_classes || s._css_classes || '').split(/\s+/);
  // Elementor 4's own classes (base, default tag, its style classes) are Elementor's, not the author's.
  const own = [...new Set([...fromData, ...fromDom])].filter((c) => /^[A-Za-z_][\w-]*$/.test(c) && !/^(elementor|e-con|e-flex|e-grid|e-parent|e-child|e-lazyloaded|animated|e-n-|e-atomic-element$|e-default-|e-[a-z-]+-base$|e-[0-9a-f]{6,8}(-[0-9a-f]{6,8})?$)/.test(c));
  const hidden = (k, setting) => fromDom.includes(`elementor-hidden-${k}`) || s[setting] === `hidden-${k}`;
  const hideOn = {};
  if (hidden('desktop', 'hide_desktop')) hideOn.desktop = true;
  if (hidden('tablet', 'hide_tablet')) hideOn.tablet = true;
  if (hidden('mobile', 'hide_mobile')) hideOn.phone = true;
  const out = {};
  if (own.length) { out.className = own.join(' ').slice(0, 200); for (const c of own) ctx.cssUsed.classes.add(c); }
  if (Object.keys(hideOn).length) out.hideOn = hideOn;
  return out;
}

function isRow(ctx, node) {
  if (isAtomicContainer(node)) return atomicIsRow(node, atomicDecls(ctx.sheets, styleClasses(node, rendered(ctx, node))));
  const s = S(node);
  if (s.flex_direction) return s.flex_direction === 'row' || s.flex_direction === 'row-reverse';
  const decl = ctx.sheets ? elementDecls(ctx.sheets, node.id) : {};
  if (decl['--flex-direction']) return /^row/.test(decl['--flex-direction']);
  return false; // Elementor's container default is a column
}

function widthShare(ctx, node) {
  const s = S(node);
  if (num(s._column_size)) return num(s._column_size);
  if (s.width && typeof s.width === 'object' && (s.width.unit === '%' || !s.width.unit) && num(s.width)) return num(s.width);
  const decl = ctx.sheets ? elementDecls(ctx.sheets, node.id) : {};
  const m = /^([\d.]+)%$/.exec(decl['--width'] || '');
  return m ? Number(m[1]) : null;
}

/** The widgets inside an element, nested layout kept as Boxes (group). */
export function convertChildren(ctx, elements, depth = 0) {
  const out = [];
  for (const el of elements || []) {
    if (el.elType === 'widget') { out.push(...convertWidget(ctx, el)); continue; }
    if (depth >= MAX_BOX_DEPTH - 1) { const w = asHtml(ctx, el, 'it is nested deeper than Website Studio boxes go'); if (w) out.push(w); continue; }
    if (el.elType === 'section') { // an inner section: its columns side by side
      const cols = (el.elements || []).map((c) => W.group(ctx, convertChildren(ctx, c.elements, depth + 2), { direction: 'column' }));
      out.push(W.group(ctx, cols, { direction: 'row' }, boxLook(ctx, el)));
      continue;
    }
    if (el.elType === 'column') { out.push(...convertChildren(ctx, el.elements, depth)); continue; }
    // A container inside a container: a Box with its direction.
    out.push(W.group(ctx, convertChildren(ctx, el.elements, depth + 1), { direction: isRow(ctx, el) ? 'row' : 'column' }, boxLook(ctx, el)));
  }
  return out;
}

/** A page's Elementor tree as our sections. */
export function convertTree(ctx, tree) {
  const out = [];
  for (const node of tree || []) {
    const s = S(node);
    if (node.elType === 'section') {
      const cols = (node.elements || []).filter((c) => c.elType === 'column');
      const columns = cols.map((c) => column(ctx, convertChildren(ctx, c.elements), spanOf(widthShare(ctx, c))));
      out.push(section(ctx, columns, { width: s.layout === 'full_width' || s.stretch_section === 'section-stretched' ? 'full' : undefined, style: boxLook(ctx, node), anchor: s._element_id }));
      continue;
    }
    if (node.elType === 'container' || isAtomicContainer(node)) {
      const kids = node.elements || [];
      const row = isRow(ctx, node) && kids.length > 1 && kids.every((k) => k.elType === 'container' || isAtomicContainer(k));
      const columns = row
        ? kids.map((k) => column(ctx, convertChildren(ctx, k.elements, 1), spanOf(widthShare(ctx, k))))
        : [column(ctx, convertChildren(ctx, kids, 1))];
      out.push(section(ctx, columns, { width: s.content_width === 'full' ? 'full' : undefined, style: boxLook(ctx, node), anchor: s._element_id }));
      continue;
    }
    if (node.elType === 'widget') out.push(section(ctx, [column(ctx, convertWidget(ctx, node))]));
  }
  return out;
}

/** The words of a page's HTML as the live page shows them (a nested element's text for a summary). */
export const renderedText = (el) => (el ? textOf(el) : '');
export const renderedInner = (el) => (el ? innerHtml(el) : '');
export const dataSettings = (el) => { try { return JSON.parse(attr(el, 'data-settings') || '{}'); } catch { return {}; } };

export default { convertTree, convertChildren, convertWidget, formWidget, menuItemsFor, menuTree, navFromDom, networkOf, widgetName, domIndex, richWidgets };
