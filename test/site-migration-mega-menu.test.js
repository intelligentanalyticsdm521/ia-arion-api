// test/site-migration-mega-menu.test.js — Bring your current site over: mega
// menus come in as Website Studio's mega menus (approved mockups
// MOCKUP_STUDIO_MEGA_MENU_2026-11-15, 15 Nov 2026), not a plain list.
//   - Elementor Pro's Menu (widget "mega-menu", as on briarwoodsmiles.com):
//     each link's dropdown columns become "Mega menu: columns" (a picture or
//     icon, the heading and its link, then the links), from the plugin's data
//     and from the published page (a Saved template holding it is opened).
//   - The IA plugin's Mega Menu (widget "ia_mega_menu") with Split Panel:
//     its groups become "Mega menu: two panels"; Column Dropdown and Full Width
//     Banner carry only a flat list, so they stay the plain list.
// Every fixture is made up here (no client site is read).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseHtml } from '../lib/siteMigration/htmlTree.js';
import { convertChrome } from '../lib/siteMigration/convert.js';
import { elementorDocs } from '../lib/siteMigration/elementorHtml.js';
import { iaSubItems } from '../lib/siteMigration/elementorJson.js';
import { makeContext } from '../lib/siteMigration/build.js';

const ORIGIN = 'https://dental.example';
const widgets = (sections) => {
  const out = [];
  const walk = (list) => list.forEach((w) => { out.push(w); if (w.children) walk(w.children); });
  for (const s of sections) for (const c of s.columns) walk(c.widgets);
  return out;
};
const W = (id, widgetType, settings = {}) => ({ id, elType: 'widget', widgetType, settings, elements: [] });
const C = (id, elements, settings = {}) => ({ id, elType: 'container', settings, elements });
const header = (elementor_data, menus = []) => {
  const dom = parseHtml('<html><body></body></html>');
  const library = [{ id: 1, kind: 'header', title: 'Main header', conditions: ['include/general'], elementor_data }];
  return convertChrome({ dom, docs: elementorDocs(dom), origin: ORIGIN, sheets: [], pathMap: new Map(), menus, library });
};
const navIn = (chrome) => widgets(chrome.header).find((w) => w.type === 'nav-menu');

/* ── Elementor Pro's Menu, from the plugin's data ───────────────────── */

const GENERAL = [
  { item_id: 1, title: 'Crowns, Bridges, Veneers', url: `${ORIGIN}/crowns/`, parent_item_id: 0, position: 1 },
  { item_id: 2, title: 'Composite Restorations', url: `${ORIGIN}/composite/`, parent_item_id: 0, position: 2 },
];

const PRO_MENU = W('m1', 'mega-menu', {
  menu_items: [
    { item_title: 'Services', item_link: { url: `${ORIGIN}/services/` }, item_dropdown_content: 'yes' },
    { item_title: 'Our Team', item_link: { url: `${ORIGIN}/our-team/` }, item_dropdown_content: '' },
    { item_title: 'Visit', item_link: { url: '' }, item_dropdown_content: 'yes' },
  ],
});
PRO_MENU.elements = [
  C('d1', [C('d1in', [
    C('c1', [W('i1', 'image', { image: { url: `${ORIGIN}/wp-content/uploads/general.png`, alt: 'General dentistry' } }), W('h1', 'heading', { title: 'General Services', link: { url: `${ORIGIN}/general-dentistry/` } }), W('n1', 'nav-menu', { menu: 'general' })]),
    C('c2', [W('h2', 'heading', { title: 'Enhanced Services' }), W('l2', 'icon-list', { icon_list: [{ text: 'Teeth Whitening', link: { url: `${ORIGIN}/whitening/` } }, { text: 'Aligner Therapy', link: { url: `${ORIGIN}/aligners/` } }] })]),
    C('c3', [W('h3', 'heading', { title: 'Emergency' }), W('t3', 'text-editor', { editor: '<p><a href="https://dental.example/emergency/">Same-day visits</a></p>' }), W('b3', 'button', { text: 'Call us', link: { url: 'tel:5155550100' } })]),
  ], { flex_direction: 'row' })]),
  C('d2', []),
  C('d3', [W('l3', 'icon-list', { icon_list: [{ text: 'Hours', link: { url: `${ORIGIN}/hours/` } }, { text: 'Directions', link: { url: `${ORIGIN}/directions/` } }] })]),
];

test('Elementor Pro Menu (plugin data): a dropdown of columns comes in as "Mega menu: columns"', () => {
  const chrome = header([C('top', [PRO_MENU])], [{ slug: 'general', name: 'General', items: GENERAL }]);
  const nav = navIn(chrome);
  assert.ok(nav, 'one Menu');
  const [services, team, visit] = nav.content.items;
  assert.deepEqual(Object.keys(services), ['label', 'link', 'opens', 'sections', 'perRow', 'width']);
  assert.equal(services.label, 'Services');
  assert.deepEqual(services.link, { href: '/services/' });
  assert.equal(services.opens, 'cols');
  assert.equal(services.perRow, '3', 'as many in a row as it has (2 to 5)');
  assert.equal(services.width, 'page');
  assert.deepEqual(services.sections.map((s) => [s.heading, s.media, s.links.map((l) => l.label)]), [
    ['General Services', 'picture', ['Crowns, Bridges, Veneers', 'Composite Restorations']],
    ['Enhanced Services', 'none', ['Teeth Whitening', 'Aligner Therapy']],
    ['Emergency', 'none', ['Same-day visits', 'Call us']],
  ]);
  assert.equal(services.sections[0].image.src, `${ORIGIN}/wp-content/uploads/general.png`);
  assert.equal(services.sections[0].image.alt, 'General dentistry');
  assert.deepEqual(services.sections[0].link, { href: '/general-dentistry/' }, 'the heading keeps its link');
  assert.equal(services.sections[1].link, undefined);
  assert.deepEqual(services.sections[0].links[0].link, { href: '/crowns/' }, 'own-site links made local');
  assert.deepEqual(services.sections[2].links[1].link, { href: 'tel:5155550100' });
  assert.ok([...chrome.headerCtx.pictures].includes(`${ORIGIN}/wp-content/uploads/general.png`), 'the picture is copied to the Media Library');
  assert.deepEqual(team, { label: 'Our Team', link: { href: '/our-team/' } }, 'a link without a dropdown stays a link');
  assert.deepEqual(visit, { label: 'Visit', link: { href: '#' }, children: [{ label: 'Hours', link: { href: '/hours/' } }, { label: 'Directions', link: { href: '/directions/' } }] }, 'a dropdown with links and no headings is the plain list');
  assert.equal(chrome.headerCtx.htmlParts.length, 0, 'nothing kept as HTML');
});

test('Elementor Pro Menu: content width when the Menu fits its content; with no links, no Menu is made', () => {
  const fit = structuredClone(PRO_MENU);
  fit.settings.content_width = 'fit_to_content';
  assert.equal(navIn(header([C('top', [fit])], [{ slug: 'general', name: 'General', items: GENERAL }])).content.items[0].width, 'content');
  const empty = W('m2', 'mega-menu', { menu_items: [] });
  const chrome = header([C('top', [empty])]);
  // Nothing else in it: the header came to 0 widgets, so none is made and the report says so (D-IMPORTER-ATOMIC-EMPTY).
  assert.equal(chrome.header, null);
  assert.equal(chrome.headerEmpty, true);
});

/* ── Elementor Pro's Menu, from the published page ─────────────────── */

const PUBLISHED = `<html><body><div data-elementor-type="header" data-elementor-id="9"><div class="elementor-element e-con" data-id="top" data-element_type="container">
<div class="elementor-element elementor-hidden-mobile elementor-widget elementor-widget-template" data-id="tp" data-element_type="widget" data-widget_type="template.default"><div class="elementor-widget-container"><div class="elementor-template">
<div data-elementor-type="container" data-elementor-id="27"><div class="elementor-element e-con" data-id="wrap" data-element_type="container">
<div class="elementor-element e-full_width elementor-widget elementor-widget-n-menu" data-id="mm" data-element_type="widget" data-widget_type="mega-menu.default" data-settings="{&quot;menu_items&quot;:[{&quot;item_title&quot;:&quot;Services&quot;,&quot;item_dropdown_content&quot;:&quot;yes&quot;},{&quot;item_title&quot;:&quot;Our Team&quot;}]}">
<nav class="e-n-menu"><div class="e-n-menu-wrapper"><ul class="e-n-menu-heading">
<li class="e-n-menu-item"><div class="e-n-menu-title"><div class="e-n-menu-title-container"><span class="e-n-menu-title-text">Services</span></div><button class="e-n-menu-dropdown-icon">v</button></div>
<div class="e-n-menu-content"><div id="e-n-menu-content-1" class="elementor-element e-con" data-id="box" data-element_type="container"><div class="e-con-inner">
<div class="elementor-element e-con" data-id="col1" data-element_type="container">
<div class="elementor-element elementor-widget elementor-widget-image" data-id="im1" data-element_type="widget" data-widget_type="image.default"><img width="150" height="150" src="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==" data-src-img="https://dental.example/wp-content/uploads/general-150x150.png" alt="General dentistry"></div>
<div class="elementor-element elementor-widget elementor-widget-heading" data-id="hd1" data-element_type="widget" data-widget_type="heading.default"><h2 class="elementor-heading-title">General Services</h2></div>
<div class="elementor-element elementor-widget elementor-widget-nav-menu" data-id="nv1" data-element_type="widget" data-widget_type="nav-menu.default"><nav><ul class="elementor-nav-menu"><li><a href="https://dental.example/crowns/">Crowns, Bridges, Veneers</a></li><li><a href="https://dental.example/composite/">Composite Restorations</a></li></ul></nav></div>
</div>
<div class="elementor-element e-con" data-id="col2" data-element_type="container">
<div class="elementor-element elementor-widget elementor-widget-heading" data-id="hd2" data-element_type="widget" data-widget_type="heading.default"><h2 class="elementor-heading-title"><a href="https://dental.example/enhanced/">Enhanced Services</a></h2></div>
<div class="elementor-element elementor-widget elementor-widget-nav-menu" data-id="nv2" data-element_type="widget" data-widget_type="nav-menu.default"><nav><ul class="elementor-nav-menu"><li><a href="https://dental.example/whitening/">Teeth Whitening</a></li></ul></nav></div>
</div>
</div></div></div></li>
<li class="e-n-menu-item"><div class="e-n-menu-title"><a class="e-n-menu-title-container e-link" href="https://dental.example/our-team/"><span class="e-n-menu-title-text">Our Team</span></a></div></li>
</ul></div></nav></div>
</div></div>
</div></div></div>
</div></div></body></html>`;

test('Elementor Pro Menu (published page, inside a Saved template): the same columns, the real picture behind a lazy-load placeholder', () => {
  const dom = parseHtml(PUBLISHED);
  const chrome = convertChrome({ dom, docs: elementorDocs(dom), origin: ORIGIN, sheets: [], pathMap: new Map(), menus: [] });
  const ws = widgets(chrome.header);
  assert.ok(!ws.some((w) => w.type === 'html'), 'the template is opened, not kept as HTML');
  const nav = ws.find((w) => w.type === 'nav-menu');
  const [services, team] = nav.content.items;
  assert.equal(services.opens, 'cols');
  assert.equal(services.perRow, '2');
  assert.deepEqual(services.sections.map((s) => [s.heading, s.media, s.link?.href ?? null, s.links.map((l) => `${l.label} ${l.link.href}`)]), [
    ['General Services', 'picture', null, ['Crowns, Bridges, Veneers /crowns/', 'Composite Restorations /composite/']],
    ['Enhanced Services', 'none', '/enhanced/', ['Teeth Whitening /whitening/']],
  ]);
  assert.equal(services.sections[0].image.src, 'https://dental.example/wp-content/uploads/general-150x150.png');
  assert.deepEqual(team, { label: 'Our Team', link: { href: '/our-team/' } });
  // The template's Hide on mobile comes along on what it became.
  assert.ok(ws.some((w) => w.style?.hideOn?.phone), 'hidden on phones, as it was');
});

/* ── the IA plugin's Mega Menu ─────────────────────────────────────── */

const IA_MEGA = (style) => W('ia1', 'ia_mega_menu', {
  menu_style: style,
  menu_items: [
    { item_label: 'Home', item_link: { url: `${ORIGIN}/` }, item_type: 'link' },
    { item_label: 'Services', item_link: { url: `${ORIGIN}/services/` }, item_type: 'mega_trigger', sub_items: 'Web Design | /services/web-design/ | Fast, clear sites\nSEO | /services/seo/' },
  ],
  menu_groups: [
    { group_label: 'Digital Presence', group_icon: { value: 'fas fa-globe', library: 'fa-solid' }, group_items: 'Web Design | https://dental.example/services/web-design/ | Fast, clear sites built to bring in calls.\nSEO | /services/seo/ | Local search' },
    { group_label: 'Digital Marketing', group_items: 'CRM Setup | /services/crm/' },
  ],
});

test('IA Mega Menu, Split Panel (plugin data): its groups come in as "Mega menu: two panels"', () => {
  const nav = navIn(header([C('top', [IA_MEGA('split-panel')])]));
  const [home, services] = nav.content.items;
  assert.deepEqual(home, { label: 'Home', link: { href: '/' } });
  assert.equal(services.opens, 'two');
  assert.equal(services.width, 'page');
  assert.deepEqual(services.groups, [
    { name: 'Digital Presence', links: [{ label: 'Web Design', link: { href: '/services/web-design/' }, line: 'Fast, clear sites built to bring in calls.' }, { label: 'SEO', link: { href: '/services/seo/' }, line: 'Local search' }] },
    { name: 'Digital Marketing', links: [{ label: 'CRM Setup', link: { href: '/services/crm/' } }] },
  ]);
});

test('IA Mega Menu, Column Dropdown or Full Width Banner: no groups in its data, so the plain list with its links under it', () => {
  for (const style of ['column-dropdown', 'full-width-banner']) {
    const [, services] = navIn(header([C('top', [IA_MEGA(style)])])).content.items;
    assert.deepEqual(services, { label: 'Services', link: { href: '/services/' }, children: [{ label: 'Web Design', link: { href: '/services/web-design/' } }, { label: 'SEO', link: { href: '/services/seo/' } }] }, style);
  }
});

test('IA Mega Menu (published page, no plugin): the split panel read from its HTML, the group icons kept', () => {
  const html = `<html><body><div data-elementor-type="header" data-elementor-id="9"><div class="elementor-element e-con" data-id="top" data-element_type="container">
<div class="elementor-element elementor-widget" data-id="iam" data-element_type="widget" data-widget_type="ia_mega_menu.default"><nav class="ia-mega-nav"><ul class="ia-mega-bar">
<li class="ia-mega-item"><a href="https://dental.example/">Home</a></li>
<li class="ia-mega-item ia-mega-trigger"><a href="https://dental.example/services/">Services &#9662;</a><div class="ia-mega-panel"><div class="ia-mega-panel-left">
<div class="ia-mega-group active" data-group="0"><span class="ia-mega-group-icon"><svg viewBox="0 0 512 512"><path d="M1 1h2"/></svg></span><span class="ia-mega-group-label">Digital Presence</span></div>
<div class="ia-mega-group" data-group="1"><span class="ia-mega-group-label">Digital Marketing</span></div></div>
<div class="ia-mega-panel-right"><div class="ia-mega-group-content active" data-group="0"><a href="https://dental.example/services/web-design/" class="ia-mega-link"><span class="ia-mega-link-title">Web Design</span><span class="ia-mega-link-desc">Fast, clear sites</span></a></div>
<div class="ia-mega-group-content" data-group="1"><a href="/services/crm/" class="ia-mega-link"><span class="ia-mega-link-title">CRM Setup</span></a></div></div></div></li>
</ul></nav></div></div></div></body></html>`;
  const dom = parseHtml(html);
  const chrome = convertChrome({ dom, docs: elementorDocs(dom), origin: ORIGIN, sheets: [], pathMap: new Map(), menus: [] });
  const [home, services] = navIn(chrome).content.items;
  assert.deepEqual(home, { label: 'Home', link: { href: '/' } });
  assert.equal(services.label, 'Services');
  assert.equal(services.opens, 'two');
  assert.deepEqual(services.groups.map((g) => [g.name, !!g.icon, g.links.map((l) => [l.label, l.link.href, l.line ?? null])]), [
    ['Digital Presence', true, [['Web Design', '/services/web-design/', 'Fast, clear sites']]],
    ['Digital Marketing', false, [['CRM Setup', '/services/crm/', null]]],
  ]);
  assert.equal(services.groups[0].icon.svg, '<path d="M1 1h2"></path>');
});

test("the plugin's Label | URL | Description lines", () => {
  const ctx = makeContext({ origin: ORIGIN, pageKey: '#header', pathMap: new Map() });
  assert.deepEqual(iaSubItems(ctx, 'A | https://dental.example/a/ | One\r\n\n B |  \nC'), [
    { label: 'A', link: { href: '/a/' }, line: 'One' }, { label: 'B', link: { href: '#' } }, { label: 'C', link: { href: '#' } },
  ]);
  assert.deepEqual(iaSubItems(ctx, ''), []);
});
