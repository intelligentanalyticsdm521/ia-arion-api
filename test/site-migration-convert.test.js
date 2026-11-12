// test/site-migration-convert.test.js — Bring your current site over (12 Nov 2026):
// the converters, from fixtures captured ONCE, read-only:
//   ia-plugin-*.json     IA's own site (intelligentanalyticsdm.com) through the IA
//                        plugin's GET /pages/<id>/sections and GET /menus
//   ia-home.html         IA's published home page (public)
//   ia-wp-rest-*.json    IA's public WordPress pages list (/wp-json/wp/v2/pages/<id>)
//   dev-plugin-*.json    the dev WordPress container (localhost:8084) through the plugin
//   plain-site-about.html  a hand-made plain HTML page (no client site is ever read)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseHtml, textOf, findAll, outerHtml, decodeEntities, headFacts } from '../lib/siteMigration/htmlTree.js';
import { pickCss, selectorFits, elementDecls, parseCss } from '../lib/siteMigration/cssPick.js';
import { convertPage, convertChrome, pageTitle } from '../lib/siteMigration/convert.js';
import { convertTree, menuTree, networkOf, formWidget } from '../lib/siteMigration/elementorJson.js';
import { elementorDocs, treeFromDom } from '../lib/siteMigration/elementorHtml.js';
import { makeContext, richOf, iconFromSvg } from '../lib/siteMigration/build.js';
import { sheetsFor } from '../lib/siteMigration/runner.js';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'siteMigration');
const json = (f) => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
const text = (f) => fs.readFileSync(path.join(DIR, f), 'utf8');
const IA = 'https://intelligentanalyticsdm.com';

/** Every widget of some sections, boxes opened. */
const widgets = (sections) => {
  const out = [];
  const walk = (list) => list.forEach((w) => { out.push(w); if (w.children) walk(w.children); });
  for (const s of sections) for (const c of s.columns) walk(c.widgets);
  return out;
};
/** The Portal's id rule (src/design/schema.ts ID_OK) and its rule that ids are unique in a page. */
const ID_OK = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
function assertValidIds(sections) {
  const seen = new Set();
  const check = (id) => { assert.match(id, ID_OK, `bad id ${id}`); assert.ok(!seen.has(id), `id used twice: ${id}`); seen.add(id); };
  const walk = (list) => list.forEach((w) => { check(w.id); assert.equal(typeof w.type, 'string'); assert.ok(w.content && typeof w.content === 'object'); if (w.children) { assert.equal(w.type, 'group', 'only a Box holds widgets'); walk(w.children); } });
  for (const s of sections) { check(s.id); assert.ok(s.columns.length >= 1); for (const c of s.columns) { check(c.id); walk(c.widgets); } }
}

/* ── the HTML reader ─────────────────────────────────────────────────── */

test('htmlTree: implied closes, void elements, raw script text and entities', () => {
  const d = parseHtml('<ul><li>One<li>Two &amp; <b>three</b></ul><p>a<p>b<img src="x.png" alt="A &quot;q&quot;"><script>if (a < b) {}</script><br/>c');
  assert.deepEqual(findAll(d, (e) => e.tag === 'li').map(textOf), ['One', 'Two & three']);
  assert.equal(findAll(d, (e) => e.tag === 'p').length, 2);
  assert.equal(findAll(d, (e) => e.tag === 'img')[0].attrs.alt, 'A "q"');
  assert.equal(textOf(d).includes('if (a'), false, 'script says nothing');
  assert.equal(decodeEntities('&#8217;&rsquo;&#x2014;&nbsp;'), '’’— ');
  assert.match(outerHtml(findAll(d, (e) => e.tag === 'img')[0]), /alt="A &quot;q&quot;"/);
});

test('headFacts: title, description, social picture, stylesheets in cascade order', () => {
  const f = headFacts(parseHtml(text('plain-site-about.html')));
  assert.equal(f.title, 'About Us | Prairie Lawn Care');
  assert.equal(f.description, 'Family-run lawn care in Ankeny since 2009.');
  assert.equal(f.ogSiteName, 'Prairie Lawn Care');
  assert.deepEqual(f.styles.map((s) => s.href || 'inline'), ['/css/site.css', 'inline']);
  assert.equal(pageTitle(f.title, 'Prairie Lawn Care'), 'About Us');
});

/* ── the old look for parts kept as HTML ─────────────────────────────── */

test('cssPick keeps only rules every class of which is used; never a tag-only rule', () => {
  const used = { classes: new Set(['ia-hero', 'ia-wrap']), ids: new Set(['top']) };
  assert.equal(selectorFits('.ia-hero .ia-wrap', used), true);
  assert.equal(selectorFits('#top', used), true);
  assert.equal(selectorFits('h1', used), false, 'a tag-only rule would restyle the whole new page');
  assert.equal(selectorFits('body', used), false);
  assert.equal(selectorFits('.ia-hero .other', used), false);
  const css = pickCss([{ text: ':root{--ink:#0B1C24;--x:1px}h1{color:red}.ia-hero{color:var(--ink);animation:glow 2s;background:url(img/bg.png)}.nope{x:1}@media (max-width:980px){.ia-wrap{padding:0}.nope{y:2}}@keyframes glow{to{opacity:1}}@keyframes unused{}', base: 'https://site.example/css/a.css' }], used);
  assert.match(css, /:root\{--ink:#0B1C24\}/, 'only the custom property it reads');
  assert.doesNotMatch(css, /--x|h1\{|\.nope|unused/);
  assert.match(css, /@media \(max-width:980px\)\{\.ia-wrap\{padding:0\}\}/);
  assert.match(css, /@keyframes glow/);
  assert.match(css, /url\("https:\/\/site\.example\/css\/img\/bg\.png"\)/, 'url() made absolute so the picture can be copied');
});

test('elementDecls reads one element\'s own rule (direction, width) and not a child\'s', () => {
  const sheets = [{ text: '.elementor-1 .elementor-element.elementor-element-abc1234{--flex-direction:row;--width:50%}.elementor-element-abc1234 .x{color:red}' }];
  const d = elementDecls(sheets, 'abc1234');
  assert.equal(d['--flex-direction'], 'row');
  assert.equal(d['--width'], '50%');
  assert.equal(d.color, undefined);
  assert.equal(parseCss('a{b:c}@import url(x);').length, 2);
});

/* ── Elementor data through the plugin (IA's own pages) ──────────────── */

test('IA home (plugin): its custom code is kept whole as one HTML block, named on the report', () => {
  const j = json('ia-plugin-home.json');
  const ctx = makeContext({ origin: IA, pageKey: '/', pathMap: new Map(), sheets: [] });
  const sections = convertTree(ctx, j.elementor_data);
  assertValidIds(sections);
  assert.equal(sections.length, 1);
  assert.equal(sections[0].width, 'full', 'content_width full');
  const [w] = widgets(sections);
  assert.equal(w.type, 'html');
  const source = j.elementor_data[0].elements[0].settings.html;
  assert.equal(textOf(parseHtml(w.content.code)), textOf(parseHtml(source)), 'every word of the old page is there');
  assert.deepEqual(ctx.htmlParts, [{ name: 'Custom HTML', why: 'it was your own code on the old site', kind: 'source-html' }]);
});

test('IA Intelligence Brief (plugin): HTML, words and the IA Posts widget become Raw HTML, Text and Posts', () => {
  const j = json('ia-plugin-intelligence-brief.json');
  const ctx = makeContext({ origin: IA, pageKey: '/intelligence-brief', pathMap: new Map(), sheets: [] });
  const sections = convertTree(ctx, j.elementor_data);
  assertValidIds(sections);
  assert.deepEqual(widgets(sections).map((w) => w.type), ['html', 'text', 'posts']);
  const posts = widgets(sections).find((w) => w.type === 'posts');
  assert.equal(posts.content.source, 'latest', 'filled from the posts on the platform');
});

test('IA terms (plugin, a legacy section and column): one section, one column, its words as Text', () => {
  const j = json('ia-plugin-terms.json');
  const ctx = makeContext({ origin: IA, pageKey: '/terms-and-conditions', pathMap: new Map(), sheets: [] });
  const sections = convertTree(ctx, j.elementor_data);
  assertValidIds(sections);
  const ws = widgets(sections);
  assert.ok(ws.length >= 1 && ws.every((w) => w.type === 'text'), ws.map((w) => w.type).join());
  assert.equal(ctx.htmlParts.length, 0, 'nothing kept as HTML: it is clean');
  assert.doesNotMatch(ws[0].content.body, /<(div|h1|style|script)/);
});

test('IA menus (plugin): the Main Navigation tree with its children, links made local', () => {
  const m = json('ia-plugin-menus.json').menus.find((x) => x.slug === 'main-navigation');
  const ctx = makeContext({ origin: IA, pageKey: '#header', pathMap: new Map([['/about', '/about/']]) });
  const items = menuTree(ctx, m.items);
  assert.ok(items.length >= 3);
  const about = items.find((i) => i.label === 'About');
  assert.equal(about.link.href, '/about/');
  assert.ok(about.children.some((c) => c.label === 'Our Commitment to Non-Profits'), 'children kept under their parent');
  assert.ok(!items.some((i) => /▾/.test(i.label)), 'the arrow characters are not words');
});

test('dev page (plugin): the twelve kinds map one to one, nothing kept as HTML', () => {
  const j = json('dev-plugin-kinds.json');
  const ctx = makeContext({ origin: 'http://localhost:8084', pageKey: '/k', pathMap: new Map(), sheets: [] });
  const sections = convertTree(ctx, j.elementor_data);
  assertValidIds(sections);
  const types = new Set(widgets(sections).map((w) => w.type));
  for (const t of ['heading', 'text', 'image', 'image-box', 'button', 'icon-box', 'accordion', 'counter', 'testimonial', 'map', 'alert', 'rating']) assert.ok(types.has(t), t);
  assert.equal(ctx.htmlParts.length, 0);
  const counter = widgets(sections).find((w) => w.type === 'counter');
  assert.deepEqual({ value: counter.content.value, suffix: counter.content.suffix }, { value: '240', suffix: '+' });
});

test('dev form (plugin): a form keeps its fields and posts to the contacts; video and icon list map', () => {
  const j = json('dev-plugin-form.json');
  const ctx = makeContext({ origin: 'http://localhost:8084', pageKey: '/f', pathMap: new Map(), sheets: [] });
  const sections = convertTree(ctx, j.elementor_data);
  const form = widgets(sections).find((w) => w.type === 'form');
  assert.ok(form, 'a form');
  const src = [];
  const walk = (n) => { if (n.widgetType === 'form') src.push(n); (n.elements || []).forEach(walk); };
  j.elementor_data.forEach(walk);
  const kept = src[0].settings.form_fields.filter((f) => !['hidden', 'html', 'step'].includes(f.field_type));
  assert.equal(form.content.fields.length, kept.length, 'every field kept');
  assert.ok(form.content.fields.every((f) => f.label && f.name && f.kind));
  assert.ok(ctx.forms.length === 1);
  const types = widgets(sections).map((w) => w.type);
  assert.ok(types.includes('video') && types.includes('icon-list'));
});

test('nothing lost: a widget we have no equivalent for is kept as the HTML the live page shows, named', () => {
  const j = json('dev-plugin-unknown.json');
  const lottie = [];
  const walk = (n) => { if (['lottie', 'hotspot'].includes(n.widgetType)) lottie.push(n); (n.elements || []).forEach(walk); };
  j.elementor_data.forEach(walk);
  assert.ok(lottie.length >= 1);
  // The live page shows something for the Lottie widget: it is kept, named "Lottie animation".
  const dom = parseHtml(`<div data-elementor-type="wp-page">${lottie.map((n) => `<div data-id="${n.id}" class="elementor-widget-${n.widgetType}"><div class="lottie-box">Animated logo</div></div>`).join('')}</div>`);
  const ctx = makeContext({ origin: 'http://localhost:8084', pageKey: '/u', pathMap: new Map(), sheets: [{ text: '.lottie-box{width:200px}h1{color:red}' }] });
  ctx.domById = new Map(findAll(dom, (e) => !!e.attrs['data-id']).map((e) => [e.attrs['data-id'], e]));
  const sections = convertTree(ctx, j.elementor_data);
  const html = widgets(sections).filter((w) => w.type === 'html');
  assert.ok(html.some((w) => /Animated logo/.test(w.content.code)));
  assert.ok(ctx.htmlParts.some((p) => p.name === 'Lottie animation' && /no widget like it/.test(p.why)));
  // Not on the published page at all: on the report as left out, with why.
  assert.ok(ctx.lost.some((l) => l.name === 'Video playlist'));
});

test('forms: the Elementor form purpose is kept; a form without fields gets name and email', () => {
  const ctx = makeContext({ origin: IA, pageKey: '/c', pathMap: new Map() });
  const w = formWidget(ctx, { form_fields: [{ field_type: 'email', field_label: 'Email', required: 'true', custom_id: 'email' }, { field_type: 'select', field_label: 'Service', field_options: 'Mowing\nSnow|snow' }], button_text: 'Go', _ia_form_purpose: 'quote' });
  assert.equal(w.content.purpose, 'quote');
  assert.deepEqual(w.content.fields[1], { label: 'Service', name: 'service', kind: 'select', required: false, choices: 'Mowing, Snow' });
  assert.equal(formWidget(ctx, {}).content.fields.length, 2);
});

/* ── Elementor's published page (no plugin) ──────────────────────────── */

test('IA home as published: page, header and footer read from Elementor\'s marks', () => {
  const dom = parseHtml(text('ia-home.html'));
  const docs = elementorDocs(dom);
  assert.ok(docs.page && docs.header && docs.footer);
  const page = convertPage({ origin: IA, key: '/', url: `${IA}/`, dom, pathMap: new Map(), pageId: 'home', sheets: [] });
  assert.equal(page.builder, 'elementor');
  assertValidIds(page.doc.sections);
  assert.equal(widgets(page.doc.sections)[0].type, 'html');
  assert.equal(page.doc.meta.slug, undefined, 'home is at /');
  assert.ok(page.doc.meta.description);
  const chrome = convertChrome({ dom, docs, origin: IA, sheets: [], pathMap: new Map([['/about', '/about/']]), menus: [] });
  assertValidIds(chrome.header);
  const hw = widgets(chrome.header);
  const nav = hw.find((w) => w.type === 'nav-menu');
  assert.ok(nav && nav.content.items.length >= 4, 'the menu with its links');
  assert.ok(hw.some((w) => w.type === 'site-logo'));
  const buttons = hw.filter((w) => w.type === 'button').map((w) => w.content.label);
  assert.ok(buttons.includes('Book a Call'), buttons.join());
  // The header's own classes and Hide on tablet / mobile come along (the mega menus stay hidden until opened).
  assert.ok(chrome.header.some((s) => s.style?.className === 'iadm-mega-wrap' && s.style.hideOn?.phone));
  assert.ok(chrome.footer.length >= 1);
  for (const s of [...chrome.header, ...chrome.footer]) assert.ok(['header', 'footer'].includes(s.tag));
});

test('treeFromDom: widgets, containers and their ids as Elementor data', () => {
  const dom = parseHtml('<div data-elementor-type="wp-page"><div class="elementor-element e-con-full e-con" data-id="c1" data-element_type="container"><div class="elementor-element" data-id="w1" data-element_type="widget" data-widget_type="heading.default"><h3 class="elementor-heading-title"><a href="/x/">Hi</a></h3></div><div class="elementor-element" data-id="w2" data-element_type="widget" data-widget_type="button.default"><a class="elementor-button elementor-size-lg" href="/q" target="_blank"><span class="elementor-button-text">Quote</span></a></div></div></div>');
  const [c] = treeFromDom(elementorDocs(dom).page);
  assert.equal(c.elType, 'container');
  assert.equal(c.settings.content_width, 'full');
  assert.deepEqual(c.elements.map((e) => [e.widgetType, e.id]), [['heading', 'w1'], ['button', 'w2']]);
  assert.equal(c.elements[0].settings.header_size, 'h3');
  assert.deepEqual(c.elements[1].settings.link, { url: '/q', is_external: true, nofollow: false });
  assert.equal(c.elements[1].settings.size, 'lg');
});

/* ── a WordPress page that is not Elementor, and a plain HTML page ───── */

test('WordPress page (REST, block editor): headings and words become Heading and Text', () => {
  const j = json('ia-wp-rest-data-deletion.json');
  const page = convertPage({ origin: IA, key: '/data-deletion', url: j.link, html: `<html><body><main>${j.content.rendered}</main></body></html>`, pathMap: new Map(), pageId: 'p-dd', slug: 'data-deletion', title: 'Data Deletion Instructions' });
  assert.equal(page.builder, 'html');
  assertValidIds(page.doc.sections);
  const ws = widgets(page.doc.sections);
  assert.ok(ws.some((w) => w.type === 'heading' && /request deletion/i.test(w.content.text)));
  assert.ok(ws.some((w) => w.type === 'text' && /mailto:info@intelligentanalyticsdm\.com/.test(w.content.body)), 'mail links kept');
  assert.equal(page.ctx.htmlParts.length, 0);
  assert.equal(page.doc.meta.slug, 'data-deletion');
});

test('plain HTML page: words, pictures, button, video, map, form; the table kept as HTML; links made local', async () => {
  const html = text('plain-site-about.html');
  const asked = [];
  const sheets = await sheetsFor(headFacts(parseHtml(html)), 'https://prairielawn.example/about.html', 'https://prairielawn.example', { read: async (u) => { asked.push(u); return { status: 404 }; } }, new Map());
  assert.deepEqual(asked, ['https://prairielawn.example/css/site.css'], 'its own stylesheet is read');
  const pathMap = new Map([['/about.html', '/about/'], ['/index.html', '/'], ['/services/mowing.html', '/services/mowing/'], ['/quote.html', '/quote/']]);
  const page = convertPage({ origin: 'https://prairielawn.example', key: '/about.html', url: 'https://prairielawn.example/about.html', html, sheets, pathMap, pageId: 'p-about', slug: 'about' });
  assertValidIds(page.doc.sections);
  const ws = widgets(page.doc.sections);
  const types = ws.map((w) => w.type);
  for (const t of ['heading', 'text', 'button', 'image', 'video', 'map', 'form', 'html']) assert.ok(types.includes(t), t);
  assert.equal(ws.find((w) => w.type === 'heading').content.options, undefined);
  assert.equal(ws.find((w) => w.type === 'button').content.link.href, '/quote/');
  assert.match(ws.find((w) => w.type === 'text').content.body, /href="\/services\/mowing\/"/);
  assert.equal(ws.find((w) => w.type === 'video').content.url, 'https://www.youtube.com/watch?v=abc123XYZ00');
  assert.equal(ws.find((w) => w.type === 'map').content.address, 'Ankeny, Iowa');
  const form = ws.find((w) => w.type === 'form').content;
  assert.deepEqual(form.fields.map((f) => [f.name, f.kind, f.required]), [['name', 'text', true], ['email', 'email', true], ['phone', 'tel', false], ['service', 'select', false], ['message', 'textarea', false]], 'the trap field and the hidden field are not fields');
  assert.equal(form.submit, 'Send it');
  assert.equal(page.ctx.forms[0].wasSentTo, 'forms.example.net', 'the report says where it used to go');
  assert.deepEqual(page.ctx.htmlParts.map((p) => p.name), ['Table']);
  // The page's own <style> styles the table that is kept as HTML.
  assert.match(ws.find((w) => w.type === 'html').content.code, /<style data-old-site-look>[^<]*\.price-table td\{padding:6px\}/);
  assert.ok([...page.ctx.pictures].includes('https://prairielawn.example/img/crew.jpg'), 'pictures noted for the Media Library');
  const chrome = convertChrome({ dom: page.dom, docs: page.docs, origin: 'https://prairielawn.example', sheets: [], pathMap, menus: [] });
  const hw = widgets(chrome.header);
  assert.deepEqual(hw.map((w) => w.type), ['site-logo', 'nav-menu', 'button']);
  const nav = hw[1].content.items;
  assert.deepEqual(nav.map((i) => i.link.href), ['/', '/about/', '/services/mowing/', '/contact.html'], 'own-site links local (an absolute one too)');
  assert.equal(nav[2].children.length, 2);
});

test('rich text keeps the Text widget\'s allow-list only (h1 becomes h2, no scripts, links local)', () => {
  const ctx = makeContext({ origin: IA, pageKey: '/', pathMap: new Map([['/about', '/about/']]) });
  assert.equal(richOf('<div><h1>T</h1><p onclick="x">a <a href="https://intelligentanalyticsdm.com/about/" target="_blank">b</a></p><script>bad()</script></div>', ctx),
    '<h2>T</h2><p>a <a href="/about/" target="_blank" rel="noopener">b</a></p>');
});

test('icons drawn as SVG keep their drawing, cleaned; social links know their network', () => {
  const svg = findAll(parseHtml('<svg viewBox="0 0 512 512"><path d="M1 1h2" onclick="x()"/><script>bad()</script><image href="x"/></svg>'), (e) => e.tag === 'svg')[0];
  const icon = iconFromSvg(svg, 'fa-star');
  assert.equal(icon.viewBox, '0 0 512 512');
  assert.equal(icon.svg, '<path d="M1 1h2"></path>');
  assert.equal(networkOf('fab fa-linkedin', ''), 'linkedin');
  assert.equal(networkOf('', 'https://www.facebook.com/x'), 'facebook');
});

test('through the plugin, the site-wide header and footer come from the library exactly as built; pop-ups are listed', async () => {
  const { siteWide, popupOf } = await import('../lib/siteMigration/convert.js');
  const kinds = json('dev-plugin-kinds.json').elementor_data;
  const library = [
    { id: 11, kind: 'header', title: 'Landing header', conditions: ['include/singular/page/9'], elementor_data: [{ id: 'x1', elType: 'container', settings: {}, elements: [] }] },
    { id: 12, kind: 'header', title: 'Main header', conditions: ['include/general'], elementor_data: kinds },
    { id: 13, kind: 'popup', title: 'Spring offer', conditions: ['include/general'], popup: { triggers: { page_load: 'yes' } }, elementor_data: [{ id: 'p1', elType: 'container', elements: [{ id: 'p2', elType: 'widget', widgetType: 'heading', settings: { title: '10% off <b>spring</b> clean-ups' } }] }] },
  ];
  assert.equal(siteWide(library, 'header').title, 'Main header', 'the one on the entire site');
  const dom = parseHtml('<html><body><header data-elementor-type="header"></header></body></html>');
  const chrome = convertChrome({ dom, docs: elementorDocs(dom), origin: 'http://localhost:8084', sheets: [], pathMap: new Map(), menus: [], library });
  assert.ok(widgets(chrome.header).some((w) => w.type === 'counter'), 'converted from the library data');
  assert.deepEqual(popupOf(library[2]), { id: '13', title: 'Spring offer', words: '10% off spring clean-ups', conditions: ['include/general'], triggers: { page_load: 'yes' } });
});
