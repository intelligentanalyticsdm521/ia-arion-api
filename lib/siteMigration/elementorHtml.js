// lib/siteMigration/elementorHtml.js — an Elementor page read from what it
// PUBLISHES, for a WordPress site without the IA plugin (no access to its
// Elementor data). Elementor marks every element of the page it draws:
// data-element_type (container, section, column, widget), data-id and, for a
// widget, data-widget_type ("heading.default"). This reads those marks back
// into the same tree shape as Elementor's data, with the settings each mapped
// widget needs read off its HTML, so ONE converter (elementorJson.js) turns
// either into Website Studio sections. A widget whose settings are not read
// here is kept as its HTML (DOM_MAPPED there).
//
// Pure: the page's tree in, Elementor-shaped nodes out.

import { findOuter, findAll, find, hasClass, classes, textOf, innerHtml, elements, attr } from './htmlTree.js';
import { atomicTypeOfDom, plainFromDom } from './elementorAtomic.js';

// Elementor 3 marks every element with data-element_type; Elementor 4's atomic widgets carry only
// data-e-type="widget" (its containers carry both), so either mark makes an element.
const ET = (e) => e?.attrs?.['data-element_type'] || e?.attrs?.['data-e-type'] || null;

const settingsJson = (el) => { try { return JSON.parse(attr(el, 'data-settings') || '{}') || {}; } catch { return {}; } };

/** The widget's own content element (Elementor 3's .elementor-widget-container; Elementor 4 draws without it). */
const body = (el) => elements(el).length === 1 && hasClass(elements(el)[0], 'elementor-widget-container') ? elements(el)[0] : el;

const one = (el, cls) => find(el, (e) => hasClass(e, cls));
const imgIn = (el) => find(el, (e) => e.tag === 'img');
const realSrc = (img) => {
  if (!img) return null;
  const set = img.attrs.srcset || img.attrs['data-srcset'] || '';
  const best = set.split(',').map((p) => p.trim().split(/\s+/)).filter((x) => x[0]).sort((a, b) => parseInt(b[1] || '0', 10) - parseInt(a[1] || '0', 10))[0];
  // EWWW's lazy load keeps the real address in data-src-img (a 1 px placeholder in src).
  const src = img.attrs['data-src'] || img.attrs['data-lazy-src'] || img.attrs['data-src-img'] || img.attrs.src;
  // The full picture (the largest in its srcset) beats a small size WordPress picked for the page.
  return best && /\d+w$/.test(best[1] || '') && parseInt(best[1], 10) > Number(img.attrs.width || 0) ? best[0] : src;
};

/** The settings a mapped widget needs, read from its published HTML. */
export function settingsFromDom(type, el) {
  const b = body(el);
  const ds = settingsJson(el);
  switch (type) {
    case 'heading': case 'theme-page-title': {
      const h = one(b, 'elementor-heading-title') || find(b, (e) => /^h[1-6]$/.test(e.tag)) || b;
      const a = h.tag === 'a' ? h : find(h, (e) => e.tag === 'a');
      return { title: innerHtml(a || h), header_size: /^(h[1-6]|p|div|span)$/.test(h.tag) ? h.tag : 'h2', ...(a ? { link: { url: a.attrs.href, is_external: a.attrs.target === '_blank' } } : {}) };
    }
    case 'text-editor': return { editor: innerHtml(b) };
    case 'html': return { html: innerHtml(b) };
    case 'button': {
      const a = find(b, (e) => hasClass(e, 'elementor-button')) || find(b, (e) => e.tag === 'a');
      const size = /elementor-size-(xs|sm|md|lg|xl)/.exec(a?.attrs.class || '')?.[1];
      return { text: textOf(one(a || b, 'elementor-button-text') || a || b), ...(a?.attrs.href ? { link: { url: a.attrs.href, is_external: a.attrs.target === '_blank', nofollow: /nofollow/.test(a.attrs.rel || '') } } : {}), ...(size ? { size } : {}) };
    }
    case 'image': case 'theme-site-logo': case 'site-logo': {
      const img = imgIn(b);
      const a = find(b, (e) => e.tag === 'a');
      const cap = find(b, (e) => e.tag === 'figcaption');
      return {
        image: img ? { url: realSrc(img), alt: img.attrs.alt || '' } : null,
        ...(a ? { link_to: /\.(jpe?g|png|gif|webp|avif)(\?|$)/i.test(a.attrs.href || '') ? 'file' : 'custom', link: { url: a.attrs.href, is_external: a.attrs.target === '_blank' } } : {}),
        ...(cap ? { caption_source: 'custom', caption: textOf(cap) } : {}),
      };
    }
    case 'spacer': return {};
    case 'divider': return {};
    case 'video': return { video_type: ds.video_type || 'youtube', youtube_url: ds.youtube_url, vimeo_url: ds.vimeo_url, hosted_url: ds.hosted_url };
    case 'google_maps': {
      const f = find(b, (e) => e.tag === 'iframe');
      let address = '';
      try { address = new URL(f?.attrs.src || '', 'https://maps.google.com').searchParams.get('q') || f?.attrs.title || f?.attrs['aria-label'] || ''; } catch { address = ''; }
      return { address, height: { size: Number(f?.attrs.height) || 320 } };
    }
    case 'icon-list': {
      const ul = find(b, (e) => e.tag === 'ul');
      return {
        view: hasClass(ul, 'elementor-inline-items') ? 'inline' : 'traditional',
        icon_list: findAll(b, (e) => e.tag === 'li').map((li) => {
          const a = find(li, (e) => e.tag === 'a');
          return { text: innerHtml(one(li, 'elementor-icon-list-text') || li), ...(a ? { link: { url: a.attrs.href, is_external: a.attrs.target === '_blank' } } : {}) };
        }),
      };
    }
    case 'icon-box': case 'image-box': {
      const pre = type === 'icon-box' ? 'elementor-icon-box' : 'elementor-image-box';
      const title = one(b, `${pre}-title`);
      const a = find(title || b, (e) => e.tag === 'a') || find(b, (e) => e.tag === 'a');
      const img = imgIn(b);
      return { title_text: title ? textOf(title) : '', description_text: innerHtml(one(b, `${pre}-description`) || { children: [] }), ...(a ? { link: { url: a.attrs.href, is_external: a.attrs.target === '_blank' } } : {}), ...(img && type === 'image-box' ? { image: { url: realSrc(img), alt: img.attrs.alt || '' } } : {}) };
    }
    case 'testimonial': {
      const img = imgIn(b);
      return { testimonial_content: textOf(one(b, 'elementor-testimonial-content') || { children: [] }), testimonial_name: textOf(one(b, 'elementor-testimonial-name') || { children: [] }), testimonial_job: textOf(one(b, 'elementor-testimonial-job') || { children: [] }), ...(img ? { testimonial_image: { url: realSrc(img), alt: img.attrs.alt || '' } } : {}) };
    }
    case 'counter': {
      const n = one(b, 'elementor-counter-number');
      return { ending_number: n?.attrs['data-to-value'] ?? textOf(n || { children: [] }), prefix: textOf(one(b, 'elementor-counter-number-prefix') || { children: [] }), suffix: textOf(one(b, 'elementor-counter-number-suffix') || { children: [] }), title: textOf(one(b, 'elementor-counter-title') || { children: [] }) };
    }
    case 'star-rating': {
      const r = one(b, 'elementor-star-rating');
      const v = /([\d.]+)\s*\/\s*\d+/.exec(r?.attrs.title || '')?.[1] || find(b, (e) => e.attrs.itemprop === 'ratingValue')?.attrs.content;
      return { rating: Number(v) || 5, title: textOf(one(b, 'elementor-star-rating__title') || { children: [] }) };
    }
    case 'progress': {
      const bar = one(b, 'elementor-progress-bar');
      return { title: textOf(one(b, 'elementor-title') || { children: [] }), percent: { size: Number(bar?.attrs['data-max']) || 0 } };
    }
    case 'alert': {
      const box = one(b, 'elementor-alert');
      const kind = /elementor-alert-(info|success|warning|danger)/.exec(box?.attrs.class || '')?.[1] || 'info';
      return { alert_type: kind, alert_title: textOf(one(b, 'elementor-alert-title') || { children: [] }), alert_description: innerHtml(one(b, 'elementor-alert-description') || { children: [] }) };
    }
    case 'accordion': case 'toggle': case 'tabs': {
      const titles = findAll(b, (e) => hasClass(e, 'elementor-tab-title') && !hasClass(e, 'elementor-tab-mobile-title'));
      const contents = findAll(b, (e) => hasClass(e, 'elementor-tab-content'));
      return { tabs: titles.map((t, i) => ({ tab_title: textOf(t), tab_content: contents[i] ? innerHtml(contents[i]) : '' })), faq_schema: find(b, (e) => e.tag === 'script' && /FAQPage/.test(innerHtml(e))) ? 'yes' : '' };
    }
    case 'nested-accordion': return { items: findAll(b, (e) => e.tag === 'summary' || hasClass(e, 'e-n-accordion-item-title-text')).filter((e) => e.tag !== 'summary' || !find(e, (x) => hasClass(x, 'e-n-accordion-item-title-text'))).map((t) => ({ item_title: textOf(t) })) };
    case 'nested-tabs': return { tabs: findAll(b, (e) => hasClass(e, 'e-n-tab-title-text')).map((t) => ({ tab_title: textOf(t) })) };
    case 'image-gallery': case 'gallery': {
      const cols = Number(/gallery-columns-(\d+)/.exec(innerHtml(b))?.[1]) || Number(ds.columns) || 3;
      return { wp_gallery: findAll(b, (e) => e.tag === 'img').map((i) => ({ url: realSrc(i), alt: i.attrs.alt || '' })), gallery_columns: cols };
    }
    case 'image-carousel': return { carousel: findAll(b, (e) => hasClass(e, 'swiper-slide') && !hasClass(e, 'swiper-slide-duplicate')).map((s) => imgIn(s)).filter(Boolean).map((i) => ({ url: realSrc(i), alt: i.attrs.alt || '' })) };
    case 'social-icons': return { social_icon_list: findAll(b, (e) => e.tag === 'a').map((a) => ({ social_icon: { value: classes(a).join(' ') }, link: { url: a.attrs.href, is_external: a.attrs.target === '_blank' } })) };
    case 'menu-anchor': return { anchor: find(b, (e) => e.attrs.id)?.attrs.id || '' };
    case 'posts': case 'ia_posts': case 'loop-grid': case 'archive-posts':
      return { columns: { size: Number(/(?:elementor-grid|columns)-(\d)/.exec(innerHtml(b).slice(0, 2000))?.[1]) || Number(ds.columns) || 3 }, posts_per_page: findAll(b, (e) => e.tag === 'article').length || 6 };
    case 'search-form': return { placeholder: find(b, (e) => e.tag === 'input' && e.attrs.type !== 'hidden')?.attrs.placeholder || 'Search' };
    // Elementor Pro's Menu: its links, and which have dropdown content (nodeFromDom reads the containers).
    // Its data-settings name the links; the published link (a dynamic one is only resolved there) wins.
    case 'mega-menu': return {
      content_width: hasClass(el, 'e-fit_to_content') ? 'fit_to_content' : 'full_width',
      menu_items: megaMenuLis(b).map((li, i) => {
        const a = find(li, (e) => e.tag === 'a' && hasClass(e, 'e-n-menu-title-container'));
        const t = one(li, 'e-n-menu-title-text');
        const own = Array.isArray(ds.menu_items) ? ds.menu_items[i] || {} : {};
        const url = a?.attrs.href || own.item_link?.url || '';
        return { item_title: textOf(t || a || li) || String(own.item_title || ''), ...(url ? { item_link: { url, is_external: a ? a.attrs.target === '_blank' : !!own.item_link?.is_external } } : {}), item_dropdown_content: megaMenuBox(li) ? 'yes' : '' };
      }),
    };
    default: return {};
  }
}

/** The Elementor elements directly under el (not crossing a nested element). */
const childElements = (el) => findOuter(el, (e) => !!ET(e));

/** Elementor Pro's Menu: its top-level links (the heading list's items). */
const megaMenuLis = (b) => { const ul = one(b, 'e-n-menu-heading'); return ul ? elements(ul).filter((e) => e.tag === 'li' && hasClass(e, 'e-n-menu-item')) : []; };
/** A Menu link's dropdown container, when it has one. */
const megaMenuBox = (li) => { const c = one(li, 'e-n-menu-content'); return c ? childElements(c)[0] || null : null; };

/** One published element as an Elementor-shaped node. */
export function nodeFromDom(el) {
  const elType = ET(el);
  const id = el.attrs['data-id'] || '';
  if (elType === 'widget' && !el.attrs['data-widget_type'] && !hasClass(el, 'elementor-widget')) {
    // An Elementor 4 atomic widget (D-IMPORTER-ATOMIC-EMPTY): its type from its base class, its words from its tag.
    const widgetType = atomicTypeOfDom(el) || 'e-widget';
    return { id, elType, widgetType, settings: {}, elements: [], _dom: true, _plain: plainFromDom(widgetType, el) };
  }
  if (elType === 'widget') {
    const widgetType = String(el.attrs['data-widget_type'] || '').split('.')[0] || (classes(el).find((c) => c.startsWith('elementor-widget-') && c !== 'elementor-widget-container') || '').replace('elementor-widget-', '');
    const node = { id, elType, widgetType, settings: settingsFromDom(widgetType, el), elements: [], _dom: true };
    // A nested widget (nested accordion, tabs, carousel) holds containers of its own.
    if (widgetType.startsWith('nested-')) node.elements = childElements(body(el)).map(nodeFromDom);
    // A Saved template that holds an Elementor Pro Menu (briarwoodsmiles.com's header): its elements are read
    // like the page's, so the Menu comes in as a Menu; any other template is kept as its HTML, as before.
    if (widgetType === 'template' && find(el, (e) => /^mega-menu\./.test(e.attrs['data-widget_type'] || ''))) {
      node.elements = findOuter(body(el), (e) => !!e.attrs['data-elementor-type']).flatMap((d) => childElements(d).map(nodeFromDom));
    }
    // Elementor Pro's Menu: one container per link (an empty one for a link without a dropdown), as in its data.
    if (widgetType === 'mega-menu') node.elements = megaMenuLis(body(el)).map((li) => { const box = megaMenuBox(li); return box ? nodeFromDom(box) : { id: '', elType: 'container', settings: {}, elements: [], _dom: true }; });
    return node;
  }
  const settings = { ...settingsJson(el) };
  if (elType === 'container') settings.content_width = hasClass(el, 'e-con-full') ? 'full' : 'boxed';
  if (elType === 'section') settings.layout = hasClass(el, 'elementor-section-full_width') || hasClass(el, 'elementor-section-stretched') ? 'full_width' : 'boxed';
  if (elType === 'column') { const m = /elementor-col-(\d+)/.exec(el.attrs.class || ''); if (m) settings._column_size = Number(m[1]); }
  if (el.attrs.id && !/^elementor/.test(el.attrs.id)) settings._element_id = el.attrs.id;
  return { id, elType, settings, elements: childElements(el).map(nodeFromDom), _dom: true };
}

/** A published Elementor document (a page, a header, a footer, a popup) as Elementor-shaped nodes. */
export function treeFromDom(docEl) {
  return childElements(docEl).map(nodeFromDom);
}

/** The Elementor documents a published page holds, by kind: { page, header, footer, popups: [] }. */
export function elementorDocs(dom) {
  const docs = findOuter(dom, (e) => !!e.attrs['data-elementor-type']);
  const all = findAll(dom, (e) => !!e.attrs['data-elementor-type']);
  const kind = (e) => e.attrs['data-elementor-type'];
  return {
    page: docs.find((e) => ['wp-page', 'wp-post', 'page', 'post', 'single-page', 'single-post', 'single'].includes(kind(e)))
      || all.find((e) => ['wp-page', 'wp-post'].includes(kind(e))) || null,
    header: docs.find((e) => kind(e) === 'header') || null,
    footer: docs.find((e) => kind(e) === 'footer') || null,
    popups: all.filter((e) => kind(e) === 'popup'),
  };
}

export default { treeFromDom, nodeFromDom, settingsFromDom, elementorDocs };
