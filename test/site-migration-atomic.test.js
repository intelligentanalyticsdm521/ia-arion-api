// test/site-migration-atomic.test.js — Bring your current site over: pages built
// with Elementor 4's atomic elements (D-IMPORTER-ATOMIC-EMPTY, 16 Nov 2026).
// Before the fix the importer read rollinginitllc.com's 8 atomic pages as EMPTY
// (home: 0 widgets, header "none") and still reported "8 of 8 imported".
//   - the published page (no plugin): e-flexbox containers, e-heading,
//     e-paragraph, e-button, e-image, e-svg read off the page; words kept;
//     looks from the style classes; the header and footer too. Fixtures are
//     RII's PUBLIC pages saved 16 Nov (test/fixtures/siteMigration/rii).
//   - Elementor's data through the plugin: the typed values of Elementor 4
//     ({ $$type, value }; shape from Elementor's source,
//     modules/atomic-widgets/elements/*), made up here with RII's words.
//   - a page or header that comes to 0 widgets is never "imported": it is
//     "Not imported" with the reason, and it is not put into Staging.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseHtml, textOf } from '../lib/siteMigration/htmlTree.js';
import { convertPage, convertChrome } from '../lib/siteMigration/convert.js';
import { elementorDocs } from '../lib/siteMigration/elementorHtml.js';
import { widgetCount } from '../lib/siteMigration/build.js';
import { unwrap, textProp, linkProp, colorAndAlpha, paddingOf } from '../lib/siteMigration/elementorAtomic.js';
import { runMigration, EMPTY_PAGE_WHY } from '../lib/siteMigration/runner.js';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'siteMigration', 'rii');
const read = (f) => fs.readFileSync(path.join(DIR, f), 'utf8');
const ORIGIN = 'https://rollinginitllc.com';
const SHEETS = [{ text: read('atomic.css'), base: `${ORIGIN}/wp-content/litespeed/css/x.css` }];
const PATHS = new Map([['/', '/'], ['/contact', '/contact/'], ['/services', '/services/'], ['/commercial-pressure-washing', '/commercial-pressure-washing/'], ['/commercial-snow-removal', '/commercial-snow-removal/'], ['/residential-pressure-washing', '/residential-pressure-washing/'], ['/residential-snow-removal', '/residential-snow-removal/']]);

const all = (sections) => {
  const out = [];
  const walk = (list) => (list || []).forEach((w) => { out.push(w); walk(w.children); });
  for (const s of sections || []) for (const c of s.columns || []) walk(c.widgets);
  return out;
};
const words = (s) => (String(s).match(/[A-Za-z0-9][A-Za-z0-9'’&-]*/g) || []).length;
const strip = (h) => String(h || '').replace(/<[^>]+>/g, ' ');
const textIn = (sections) => all(sections).map((w) => [w.content?.text, w.content?.label, strip(w.content?.body), strip(w.content?.code)].filter(Boolean).join(' ')).join(' ');
const page = (file, key) => convertPage({ origin: ORIGIN, key, url: `${ORIGIN}${key}`, html: read(file), sheets: SHEETS, pathMap: PATHS, siteName: 'Rolling In It', pageId: key === '/' ? 'home' : 'p1' });

/* ── the published page, no plugin (RII's own pages) ───────────────────── */

test('RII home (Elementor 4, published page): every word comes over as widgets, none as HTML', () => {
  const out = page('home.html', '/');
  assert.equal(out.builder, 'elementor');
  const ws = all(out.doc.sections);
  assert.ok(widgetCount(out.doc.sections) >= 40, `widgets: ${widgetCount(out.doc.sections)}`);
  const live = textOf(elementorDocs(parseHtml(read('home.html'))).page);
  assert.equal(words(textIn(out.doc.sections)), words(live), 'the same words as the live page');
  assert.equal(out.ctx.htmlParts.length, 0, 'nothing kept as HTML');
  assert.deepEqual(out.ctx.lost, []);
  const h1 = ws.find((w) => w.type === 'heading' && w.options.level === 'h1');
  assert.equal(h1.content.text, 'Pressure Washing & Snow Removal, Every Season');
  const quote = ws.find((w) => w.type === 'button' && w.content.label === 'GET A FREE QUOTE');
  assert.deepEqual(quote.content.link, { href: '/contact/' });
  assert.deepEqual(ws.find((w) => w.type === 'button' && w.content.label === 'CALL NOW').content.link, { href: 'tel:6414304320' });
  const pic = ws.find((w) => w.type === 'image');
  assert.equal(pic.content.image.src, `${ORIGIN}/wp-content/uploads/2026/09/same_driveway_image.png`, 'the real picture, not the lazy-load placeholder');
  assert.match(pic.content.image.alt, /Before and after pressure washing/);
  // "LEARN MORE" paragraphs linked as a whole keep the link (a service page by its new address).
  assert.ok(ws.some((w) => w.type === 'text' && /href="\/commercial-pressure-washing\/"/.test(w.content.body) && /LEARN MORE/.test(w.content.body)));
});

test('RII home: the look comes from the style classes (colors, sizes, the hero picture and its overlay, rows)', () => {
  const out = page('home.html', '/');
  const hero = out.doc.sections[0];
  assert.equal(hero.style.base.backgroundImage.src, `${ORIGIN}/wp-content/uploads/2026/09/home_hero_image_v2.png`);
  assert.deepEqual(hero.style.base.overlay, { color: 'rgb(26, 26, 20)', opacity: 0.85 });
  const ws = all(out.doc.sections);
  const h1 = ws.find((w) => w.type === 'heading' && w.options.level === 'h1');
  assert.equal(h1.style.base.color, '#FFF');
  assert.equal(h1.style.base.fontSize, 52);
  const metro = ws.find((w) => w.type === 'text' && /DES MOINES METRO/.test(w.content.body));
  assert.equal(metro.style.base.color, '#6BBE23');
  // The two hero buttons sit side by side (an e-flexbox is a row unless its class says column).
  const buttons = ws.find((w) => w.type === 'group' && w.children.length === 2 && w.children.every((c) => c.type === 'button'));
  assert.equal(buttons.options.direction, 'row');
  // Elementor's own classes are not carried as the author's.
  assert.ok(!JSON.stringify(out.doc).includes('e-heading-base'));
  assert.ok(!/"className":"[^"]*e-[0-9a-f]{7}/.test(JSON.stringify(out.doc)));
});

test('RII services and a service page: widgets and the same words; icons from the inline SVGs', () => {
  for (const [file, key] of [['services.html', '/services'], ['commercial-pressure-washing.html', '/commercial-pressure-washing']]) {
    const out = page(file, key);
    const live = textOf(elementorDocs(parseHtml(read(file))).page);
    assert.ok(widgetCount(out.doc.sections) >= 40, `${key}: ${widgetCount(out.doc.sections)}`);
    assert.ok(Math.abs(words(textIn(out.doc.sections)) - words(live)) <= 2, `${key}: ${words(textIn(out.doc.sections))} vs ${words(live)}`);
    assert.ok(all(out.doc.sections).some((w) => w.type === 'icon' && /<path/.test(w.content.icon.svg)), `${key}: icons`);
    assert.equal(out.ctx.htmlParts.length, 0);
  }
});

test('RII header and footer (Elementor 4 boxes holding classic widgets): logo, menu, phone, quote button', () => {
  const dom = parseHtml(read('home.html'));
  const chrome = convertChrome({ dom, docs: elementorDocs(dom), origin: ORIGIN, sheets: SHEETS, pathMap: PATHS, menus: [], siteName: 'Rolling In It' });
  assert.ok(chrome.header, 'a header (was "none")');
  const hs = all(chrome.header);
  assert.ok(hs.some((w) => w.type === 'site-logo' && /rolling-in-it-landscape\.png$/.test(w.content.image.src)));
  const nav = hs.find((w) => w.type === 'nav-menu');
  assert.deepEqual(nav.content.items.map((i) => i.label), ['Home', 'Services', 'Contact']);
  assert.equal(nav.content.items[1].children.length, 4);
  assert.ok(hs.some((w) => w.type === 'heading' && w.content.text === '641-430-4320' && w.content.link.href === 'tel:6414304320'));
  assert.ok(hs.some((w) => w.type === 'button' && w.content.label === 'GET A FREE QUOTE'));
  assert.ok(chrome.footer && widgetCount(chrome.footer) >= 10, 'a footer with its words');
  assert.ok(!chrome.headerEmpty && !chrome.footerEmpty);
});

/* ── Elementor's data through the plugin (Elementor 4's typed values) ──── */

const T = (type, value) => ({ $$type: type, value });
const S = (v) => T('string', v);
const LINK = (url, blank = false) => T('link', { destination: T('url', url), isTargetBlank: T('boolean', blank) });
const AW = (id, widgetType, settings) => ({ id, elType: 'widget', widgetType, settings, elements: [] });
const AC = (id, elType, elements, classes = []) => ({ id, elType, settings: { classes: T('classes', classes) }, elements, styles: {} });

const PLUGIN_DATA = [
  AC('23c4028', 'e-flexbox', [
    AC('4b783f7', 'e-flexbox', [
      AW('a16dc32', 'e-heading', { classes: T('classes', ['e-a16dc32-aeef210']), tag: S('h1'), title: T('html', 'Pressure Washing &amp; Snow Removal, Every Season') }),
      AW('8322271', 'e-paragraph', { paragraph: T('html-v2', { content: S('Your year-round property care partner.'), children: [] }) }),
      AC('db40dde', 'e-flexbox', [
        AW('1f1e73c', 'e-button', { text: S('GET A FREE QUOTE'), link: LINK(`${ORIGIN}/contact/`) }),
        AW('adafb44', 'e-button', { text: S('CALL NOW'), link: LINK('tel:6414304320') }),
      ]),
    ], ['e-4b783f7-1b88f22']),
  ], ['e-354b842']),
  AC('a17e994', 'e-div-block', [
    AW('887f36b', 'e-heading', { title: S('Built for Every Season'), tag: S('h2'), link: LINK(`${ORIGIN}/services/`, true) }),
    // A Media Library picture by its id only: the address comes from the published page.
    AW('691131f', 'e-image', { image: T('image', { src: T('image-src', { id: T('image-attachment-id', 126), url: null }), size: S('full') }) }),
    AW('ext1', 'e-image', { image: T('image', { src: T('image-src', { url: T('url', 'https://cdn.example/truck.jpg'), alt: S('Our truck') }) }) }),
    AW('dv1', 'e-divider', {}),
    AW('yt1', 'e-youtube', { source: S('https://www.youtube.com/watch?v=abc123') }),
    AW('tb1', 'e-tabs', { default_active_tab: T('number', 0) }),
  ]),
];
const PUBLISHED_FOR_DATA = `<html><body><div data-elementor-type="wp-page" data-elementor-id="12">
<div data-id="tb1" data-e-type="widget" class="e-tabs-base"><div>Residential</div><div>Commercial</div></div>
<img class="e-image-base e-default-img" data-e-type="widget" data-id="691131f" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" data-src="${ORIGIN}/wp-content/uploads/2026/09/same_driveway_image.png" alt="Same driveway, one visit" width="1282" height="719">
</div></body></html>`;

test('typed values: unwrapped all the way down; text props of every kind; links by address only', () => {
  assert.deepEqual(unwrap(T('image', { src: T('image-src', { id: T('image-attachment-id', 5) }) })), { src: { id: 5 } });
  assert.equal(textProp(S('a')), 'a');
  assert.equal(textProp(T('html-v3', { content: S('<b>b</b>'), children: [] })), '<b>b</b>');
  assert.equal(textProp('plain'), 'plain');
  assert.deepEqual(linkProp(LINK('https://x.example/', true)), { url: 'https://x.example/', is_external: true });
  assert.equal(linkProp(T('link', { destination: T('query', { id: T('number', 9), label: S('About') }) })), null, 'a link to a post by its id has no address to carry');
  assert.deepEqual(colorAndAlpha('rgb(26 26 20 / .85)'), { color: 'rgb(26, 26, 20)', opacity: 0.85 });
  assert.deepEqual(colorAndAlpha('#FFF'), { color: '#FFF', opacity: 1 });
  assert.deepEqual(paddingOf({ padding: '24px', 'padding-inline-start': '60px' }), { top: 24, right: 24, bottom: 24, left: 60 });
});

test('the plugin\'s Elementor 4 data: containers, heading, paragraph, buttons, pictures, divider, video; an unknown type kept as its HTML', () => {
  const out = convertPage({ origin: ORIGIN, key: '/', url: `${ORIGIN}/`, html: PUBLISHED_FOR_DATA, elementorData: PLUGIN_DATA, sheets: SHEETS, pathMap: PATHS, siteName: 'Rolling In It', pageId: 'home' });
  assert.equal(out.doc.sections.length, 2, 'each top container is a section');
  const ws = all(out.doc.sections);
  const h1 = ws.find((w) => w.type === 'heading' && w.options.level === 'h1');
  assert.equal(h1.content.text, 'Pressure Washing & Snow Removal, Every Season');
  assert.equal(h1.style.base.fontSize, 52, 'its look from its class in the stylesheet');
  assert.ok(ws.some((w) => w.type === 'text' && w.content.body === '<p>Your year-round property care partner.</p>'));
  assert.deepEqual(ws.filter((w) => w.type === 'button').map((b) => [b.content.label, b.content.link.href]), [['GET A FREE QUOTE', '/contact/'], ['CALL NOW', 'tel:6414304320']]);
  assert.equal(ws.find((w) => w.type === 'group' && w.children.every((c) => c.type === 'button')).options.direction, 'row');
  const h2 = ws.find((w) => w.type === 'heading' && w.options.level === 'h2');
  assert.deepEqual(h2.content.link, { href: '/services/', newTab: true });
  const pics = ws.filter((w) => w.type === 'image').map((w) => [w.content.image.src, w.content.image.alt]);
  assert.deepEqual(pics, [[`${ORIGIN}/wp-content/uploads/2026/09/same_driveway_image.png`, 'Same driveway, one visit'], ['https://cdn.example/truck.jpg', 'Our truck']]);
  assert.ok(ws.some((w) => w.type === 'divider'));
  assert.ok(ws.some((w) => w.type === 'video' && /abc123/.test(JSON.stringify(w.content))));
  assert.deepEqual(out.ctx.htmlParts.map((p) => p.name), ['Elementor 4 tabs'], 'a type we have no widget for is kept as HTML, by name');
  // The div-block section stacks its widgets (a column), the flexbox's inner box is a column by its class.
  assert.equal(out.doc.sections[1].columns.length, 1);
});

/* ── a page that comes over empty is never "imported" ──────────────────── */

const EMPTY_PAGE = `<html><head><title>Gallery</title></head><body><div data-elementor-type="wp-page" data-elementor-id="40">
<div class="elementor-element e-con e-atomic-element e-flexbox-base" data-id="aa" data-element_type="e-flexbox"><div class="elementor-element e-con e-atomic-element e-div-block-base" data-id="bb" data-element_type="e-div-block"></div></div>
</div></body></html>`;

function fakeDeps(state, files) {
  return {
    read: async (u) => (files[u] !== undefined ? { status: 200, url: u, type: 'text/html', text: files[u], headers: {} } : { status: 404, url: u }),
    pluginGet: null,
    fetchPicture: async () => ({ bytes: Buffer.from('p'), type: 'image/png' }),
    upload: async ({ filename }) => ({ assetId: `a-${filename}`, url: `https://lib.example/${filename}` }),
    store: {
      setProgress: async () => {}, trackedPages: async () => new Map(state.track), trackPages: async (rows) => { for (const r of rows) state.track.set(r.key, r); },
      knownMedia: async () => new Map(state.media), rememberMedia: async (u, row) => state.media.set(u, row),
    },
    design: {
      get: async (env) => state.design[env] || null,
      put: async (text) => { state.design.staging = { design_json: text, updated_at: 'now' }; },
      markStaging: async () => {},
      check: (d) => JSON.stringify(d),
    },
    redirect: async () => true,
    now: () => '2026-11-16T00:00:00Z',
    pauseMs: 0,
  };
}

test('a whole run on RII\'s home + an empty page: home imported with its widgets; the empty one "Not imported" with the reason, never put into Staging', async () => {
  const home = read('home.html');
  const files = {
    [`${ORIGIN}/robots.txt`]: '',
    [`${ORIGIN}/sitemap.xml`]: `<urlset><url><loc>${ORIGIN}/</loc></url><url><loc>${ORIGIN}/gallery/</loc></url></urlset>`,
    [`${ORIGIN}/`]: home,
    [`${ORIGIN}/gallery/`]: EMPTY_PAGE,
  };
  const state = { design: { production: null, staging: null }, track: new Map(), media: new Map() };
  const report = await runMigration({ site: { site_id: 's1', name: 'Rolling In It' }, origin: ORIGIN, overwrite: [] }, fakeDeps(state, files));
  const byKey = Object.fromEntries(report.pages.map((p) => [p.key, p]));
  assert.equal(byKey['/'].status, 'imported');
  assert.ok(byKey['/'].widgets >= 40, `home widgets ${byKey['/'].widgets}`);
  assert.equal(byKey['/gallery'].status, 'not_imported');
  assert.equal(byKey['/gallery'].why, EMPTY_PAGE_WHY);
  assert.equal(byKey['/gallery'].widgets, 0);
  assert.equal(report.summary.imported, 1);
  assert.equal(report.summary.notImported, 1);
  assert.equal(report.summary.empty, 1);
  const design = JSON.parse(state.design.staging.design_json);
  assert.deepEqual(design.pages.map((p) => p.id), ['home'], 'the empty page was not put into Staging');
  assert.ok(![...state.track.keys()].includes('/gallery'), 'nor remembered as imported');
  assert.equal(report.header.status, 'imported');
  assert.ok(report.header.widgets >= 5);
});

test('an old header that comes to 0 widgets: "Not imported" with the reason, not "none found" and not "imported"', async () => {
  const page = `<html><body><header data-elementor-type="header" data-elementor-id="9"><div class="elementor-element e-con e-atomic-element e-flexbox-base" data-id="h0" data-element_type="e-flexbox"></div></header>
<div data-elementor-type="wp-page" data-elementor-id="1"><div class="elementor-element e-con" data-id="c1" data-element_type="e-flexbox"><h2 class="e-heading-base e-default-h2" data-e-type="widget" data-id="w1">Hello</h2></div></div></body></html>`;
  const files = { [`${ORIGIN}/robots.txt`]: '', [`${ORIGIN}/sitemap.xml`]: `<urlset><url><loc>${ORIGIN}/</loc></url></urlset>`, [`${ORIGIN}/`]: page };
  const state = { design: { production: null, staging: null }, track: new Map(), media: new Map() };
  const report = await runMigration({ site: { site_id: 's1' }, origin: ORIGIN, overwrite: [] }, fakeDeps(state, files));
  assert.equal(report.pages[0].status, 'imported');
  assert.equal(report.header.status, 'not_imported');
  assert.match(report.header.why, /has a header, but nothing in it could be read/);
  assert.equal(report.footer.status, 'none', 'no footer on the old site: none found, as before');
});

test('the plugin data in a shape this does not read (a newer Elementor): the words come from the published element, not lost', () => {
  const data = [AC('c1', 'e-flexbox', [AW('a16dc32', 'e-heading', { title: T('html-v9', { words: S('unknown') }) })])];
  const html = '<html><body><div data-elementor-type="wp-page" data-elementor-id="12"><h1 class="e-heading-base e-default-h1" data-e-type="widget" data-id="a16dc32">Pressure Washing &amp; Snow Removal, Every Season</h1></div></body></html>';
  const out = convertPage({ origin: ORIGIN, key: '/', url: `${ORIGIN}/`, html, elementorData: data, sheets: [], pathMap: PATHS, siteName: 'Rolling In It', pageId: 'home' });
  const h = all(out.doc.sections).find((w) => w.type === 'heading');
  assert.equal(h.content.text, 'Pressure Washing & Snow Removal, Every Season');
  assert.equal(h.options.level, 'h1');
  assert.equal(out.ctx.htmlParts.length, 0);
});
