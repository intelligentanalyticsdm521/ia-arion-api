// Ask your business, Phase 1 (SCOPE_ASK_YOUR_BUSINESS_2026-11-15): what a published website says,
// for its chat (lib/siteIndex, arion.site_index migration 172), and the website chat bubble added
// to a Website Studio static site on publish (lib/sitePublish/transforms.js withChatBubble).
// Pure functions and the publisher on a fake store: nothing here opens a database or a network.
//
// MUTATION-CHECKED (15 Nov 2026, each broken by hand, the test failed, then restored):
//   M1 build.js: OFFER_RE no longer matches "Services"     -> "the menu's Services list is the topics"
//   M2 transforms.js: the ida-demo skip removed           -> "never a second bubble beside Ask IDA"
//   M3 publisher.js: the bubble on staging too             -> "the bubble goes on the live site only"

import test from 'node:test';
import assert from 'node:assert/strict';
import { buildIndex, topicsOf, menusOf, anchorOf, pagePathOf, absolute } from '../lib/siteIndex/build.js';
import { rebuildSiteIndex, originOf } from '../lib/siteIndex/store.js';
import * as T from '../lib/sitePublish/transforms.js';
import { publishSite } from '../lib/sitePublish/publisher.js';

const H = (text, level = 'h2') => ({ type: 'heading', content: { text }, options: { level } });
const P = (body) => ({ type: 'text', content: { body } });
const sec = (widgets, extra = {}) => ({ id: `s${Math.random()}`, columns: [{ widgets }], ...extra });
const menu = (items) => [sec([{ type: 'nav-menu', content: { items } }])];

const DESIGN = {
  schema: 'ia-design-site', name: 'Rolling In It', origin: 'https://rollinginit.example',
  header: menu([
    { label: 'Home', link: { href: '/' } },
    { label: 'Services', link: { href: '/services/' }, opens: 'list', children: [
      { label: 'Commercial Snow Removal', link: { href: '/services/snow/' } },
      { label: 'Salting and De-icing', link: { href: '/services/salting/' } },
      { label: 'Seasonal Contracts', link: { href: '/services/seasonal/' } },
    ] },
    { label: 'About', link: { href: '/about/' } },
    { label: 'Contact', link: { href: '/contact/' } },
  ]),
  footer: [],
  pages: [
    { id: 'home', title: 'Home', sections: [sec([H('Lots cleared before you open.', 'h1'), P('<p>Salting built in.</p>')])] },
    { id: 'snow', title: 'Commercial Snow Removal', meta: { slug: 'services/snow', description: 'Lots, sidewalks and ADA routes.' }, sections: [
      sec([H('Standard plowing'), P('<p>Every lot cleared by 6 AM.</p>')], { anchor: 'Standard Plowing' }),
      sec([{ type: 'anchor', content: { name: 'ada' } }, H('ADA routes', 'h3'), P('<p>Ramps and walks first.</p>')]),
      sec([H('No anchor here'), P('<p>Words.</p>'), { type: 'video', content: { url: 'https://www.youtube.com/watch?v=abc', title: 'How we plow' } }], { style: { cssId: '9bad' } }),
    ] },
    { id: 'salting', title: 'Salting', meta: { slug: 'services/salting' }, sections: [] },
    { id: 'hidden', title: 'Secret', meta: { slug: 'secret', noindex: true }, sections: [] },
  ],
};

test('the menu\'s Services list is the topics, in order, with full links (M1)', () => {
  const rows = buildIndex(DESIGN, {});
  const topics = rows.filter((r) => r.kind === 'topic');
  assert.deepEqual(topics.map((t) => t.title), ['Commercial Snow Removal', 'Salting and De-icing', 'Seasonal Contracts']);
  assert.deepEqual(topics.map((t) => t.rank), [1, 2, 3]);
  assert.equal(topics[0].url, 'https://rollinginit.example/services/snow/');
  assert.equal(topics[0].item_key, 'topic:/services/snow/');
});

test('pages carry headings, description and SECTIONS with their anchors (section anchor, Menu anchor, none)', () => {
  const page = buildIndex(DESIGN, {}).find((r) => r.kind === 'page' && r.item_key === '/services/snow/');
  assert.equal(page.url, 'https://rollinginit.example/services/snow/');
  assert.equal(page.description, 'Lots, sidewalks and ADA routes.');
  assert.deepEqual(page.headings, ['Standard plowing', 'ADA routes', 'No anchor here']);
  assert.deepEqual(page.sections, [
    { heading: 'Standard plowing', text: 'Every lot cleared by 6 AM.', anchor: 'standard-plowing' },
    { heading: 'ADA routes', text: 'Ramps and walks first.', anchor: 'ada' },
    { heading: 'No anchor here', text: 'Words.', anchor: null },
  ]);
  assert.equal(buildIndex(DESIGN, {}).some((r) => r.item_key === '/secret/'), false, 'a page kept out of search is kept out of the chat');
});

test('videos and posts are rows of their own', () => {
  const rows = buildIndex(DESIGN, { posts: [{ title: 'Winter prep', slug: 'winter-prep', landing_slug: 'blog', excerpt: 'Get ready.', body_html: '<h2 id="salt">Salt early</h2><p>Before the storm.</p><h2>Plow lines</h2><p>Mark them.</p>' }] });
  const video = rows.find((r) => r.kind === 'video');
  assert.equal(video.url, 'https://www.youtube.com/watch?v=abc');
  assert.equal(video.page_url, 'https://rollinginit.example/services/snow/');
  assert.equal(video.title, 'How we plow');
  const post = rows.find((r) => r.kind === 'post');
  assert.equal(post.item_key, '/blog/winter-prep/');
  assert.deepEqual(post.sections, [{ heading: 'Salt early', text: 'Before the storm.', anchor: 'salt' }, { heading: 'Plow lines', text: 'Mark them.', anchor: null }]);
});

test('no Services list: pages under /services/; a menu of ordinary pages gives no topics (never About, Pricing, Blog...)', () => {
  const noList = { ...DESIGN, header: menu([{ label: 'Home', link: { href: '/' } }, { label: 'Contact', link: { href: '/contact/' } }]) };
  assert.deepEqual(topicsOf(noList, buildIndex(noList, {}).filter((r) => r.kind === 'page').map((p) => ({ ...p, menuTitle: p.title })), 'https://x.example').map((t) => t.title).sort(), ['Commercial Snow Removal', 'Salting']);
  const flat = { schema: 'ia-design-site', header: menu([{ label: 'Home', link: { href: '/' } }, { label: 'Pricing', link: { href: '/pricing/' } }, { label: 'For agencies', link: { href: '/agencies/' } }, { label: 'How-to library', link: { href: '/how-to/' } }, { label: 'Blog', link: { href: '/blog/' } }]), pages: [{ id: 'home', title: 'Home', sections: [] }, { id: 'a', title: 'For agencies', meta: { slug: 'agencies' }, sections: [] }] };
  assert.deepEqual(buildIndex(flat, {}).filter((r) => r.kind === 'topic'), []);
});

test('a Services link with nothing under it: the Services page\'s own sections are the topics, linked to their anchors', () => {
  const d = {
    schema: 'ia-design-site', origin: 'https://gym.example',
    header: menu([{ label: 'Home', link: { href: '/' } }, { label: 'Services', link: { href: '/services' } }, { label: 'Contact', link: { href: '/contact/' } }]),
    pages: [
      { id: 'home', title: 'Home', sections: [] },
      { id: 'svc', title: 'Services', meta: { slug: 'services' }, sections: [
        sec([H('Our services')]),
        sec([H('Personal Training', 'h3'), P('<p>One on one.</p>')], { anchor: 'training' }),
        sec([H('Group Classes', 'h3'), P('<p>Twenty a week.</p>')]),
        sec([H('Ready to start?')]),
      ] },
    ],
  };
  const topics = buildIndex(d, {}).filter((r) => r.kind === 'topic');
  assert.deepEqual(topics.map((t) => [t.title, t.url]), [['Personal Training', 'https://gym.example/services/#training'], ['Group Classes', 'https://gym.example/services/']]);
});

test('headings inside a text block are sections; a What we do list is the topics when nothing else names them', () => {
  const textPage = {
    schema: 'ia-design-site', origin: 'https://riverbend.example', header: menu([{ label: 'Home', link: { href: '/' } }, { label: 'Services', link: { href: '/services' } }]),
    pages: [
      { id: 'home', title: 'Home', sections: [sec([H('What we do'), { type: 'icon-list', content: { items: [{ text: 'Drain Cleaning' }, { text: 'Water Heater Install' }] } }])] },
      { id: 'svc', title: 'Services', meta: { slug: 'services' }, sections: [sec([H('Services', 'h1'), P('<h3>Drain Cleaning</h3><p>Ask us for a price.</p>'), P('<h3>Water Heater Install</h3><p>Same day.</p>')])] },
    ],
  };
  const rows = buildIndex(textPage, {});
  const svc = rows.find((r) => r.item_key === '/services/');
  assert.deepEqual(svc.sections.map((s) => [s.heading, s.text]), [['Drain Cleaning', 'Ask us for a price.'], ['Water Heater Install', 'Same day.']]);
  const topics = rows.filter((r) => r.kind === 'topic');
  assert.deepEqual(topics.map((t) => [t.title, t.item_key]), [['Drain Cleaning', 'topic:/services/'], ['Water Heater Install', 'topic:/services/~water-heater-install']], 'two topics on one page keep their own keys');
  const home = rows.find((r) => r.item_key === '/');
  assert.deepEqual(home.sections[0].items, ['Drain Cleaning', 'Water Heater Install']);
  const listOnly = { ...textPage, pages: [textPage.pages[0]] };
  assert.deepEqual(buildIndex(listOnly, {}).filter((r) => r.kind === 'topic').map((t) => t.title), ['Drain Cleaning', 'Water Heater Install']);
});

// Brandon's walk, 15 Nov 2026 (defects 1, 2, 3, 5): the IA site's mega menu and getida.ai's products page.
const MEGA = {
  schema: 'ia-design-site', origin: 'https://intelligentanalyticsdm.com',
  header: menu([
    { label: 'Services', link: { href: '/services/' }, opens: 'two', groups: [
      { name: 'Digital Presence', link: { href: '/services/#digital-presence' }, links: [
        { label: 'Web Design', link: { href: '/services/website-design/' } },
        { label: 'SEO', link: { href: '/services/#digital-presence' } },
        { label: 'Google Business Profile', link: { href: '/services/#digital-presence' } },
      ] },
      { name: 'Digital Marketing', link: { href: '/services/#digital-marketing' }, links: [
        { label: 'CRM Setup', link: { href: '/services/#digital-marketing' } },
        { label: 'Email & SMS Campaigns', link: { href: '/services/#digital-marketing' } },
      ] },
      ...Array.from({ length: 4 }, (_, g) => ({ name: `Group ${g + 3}`, link: { href: `/services/#g${g}` }, links: Array.from({ length: 5 }, (__, k) => ({ label: `Service ${g}-${k}`, link: { href: `/services/#g${g}` } })) })),
    ] },
    { label: 'Pricing', link: { href: '/pricing/' } },
    { label: 'About', link: { href: '/about/' }, children: [{ label: 'How we work', link: { href: '/how-we-work/' } }] },
  ]),
  pages: [
    { id: 'home', title: 'Home', sections: [] },
    { id: 's', title: 'Services', meta: { slug: 'services' }, sections: [] },
    { id: 'w', title: 'Website design and SEO', meta: { slug: 'services/website-design' }, sections: [] },
  ],
};

test('a mega menu: every service in every group, the group named, the site\'s casing kept (defects 2, 3)', () => {
  const topics = buildIndex(MEGA, {}).filter((r) => r.kind === 'topic');
  assert.equal(topics.length, 25, 'no cap at 8');
  assert.deepEqual(topics.slice(0, 5).map((t) => [t.title, t.group_title]), [['Web Design', 'Digital Presence'], ['SEO', 'Digital Presence'], ['Google Business Profile', 'Digital Presence'], ['CRM Setup', 'Digital Marketing'], ['Email & SMS Campaigns', 'Digital Marketing']]);
  assert.equal(topics[0].group_url, 'https://intelligentanalyticsdm.com/services/#digital-presence');
  assert.equal(topics.some((t) => /Pricing|How we work/.test(t.title)), false, 'never Pricing or About pages');
});

test('a service whose menu link is only its group anchor gets the page that names it; the anchor is the fallback (defect 5)', () => {
  const t = Object.fromEntries(buildIndex(MEGA, {}).filter((r) => r.kind === 'topic').map((r) => [r.title, r.url]));
  assert.equal(t['Web Design'], 'https://intelligentanalyticsdm.com/services/website-design/');
  assert.equal(t.SEO, 'https://intelligentanalyticsdm.com/services/website-design/', '"Website design and SEO" names SEO');
  assert.equal(t['Google Business Profile'], 'https://intelligentanalyticsdm.com/services/#digital-presence', 'no page names it: the group anchor');
});

test('a Products link with nothing under it: the products page\'s cards are the topics, each with its own button\'s link (defect 1)', () => {
  const card = (title, href, extra = []) => [{ type: 'icon-box', content: { title, body: '<p>x</p>' } }, P('<p>words</p>'), ...extra, { type: 'button', content: { label: `See ${title}`, link: { href } } }];
  const getida = {
    schema: 'ia-design-site', origin: 'https://getida.ai',
    header: menu([{ label: 'Home', link: { href: '/' } }, { label: 'Products', link: { href: '/products/' } }, { label: 'Pricing', link: { href: '/pricing/' } }, { label: 'For agencies', link: { href: '/agencies/' } }, { label: 'How-to library', link: { href: '/how-to/' } }, { label: 'Blog', link: { href: '/how-to/#blog' } }, { label: 'About', link: { href: '/about/' } }]),
    pages: [
      { id: 'home', title: 'Home', sections: [] },
      { id: 'p', title: 'Products', meta: { slug: 'products' }, sections: [
        sec([H('Six products. One place.')]),
        sec([...card('ARION', '/pricing/#arion'), ...card('SPARK', '/pricing/#spark'), ...card('OLIVER', '/pricing/#oliver'), ...card('STELLA', '/pricing/#stella'), ...card('ARGUS', '/pricing/#argus-forge'),
          { type: 'icon-box', content: { title: 'FORGE' } }, { type: 'button', content: { label: 'Built with our sister company', link: { href: 'https://intelligentanalyticsdm.com/' } } }, { type: 'button', content: { label: 'Talk to us about FORGE', link: { href: '/about/#contact' } } }]),
      ] },
      { id: 'a', title: 'For agencies', meta: { slug: 'agencies' }, sections: [sec([H('For agencies')])] },
    ],
  };
  const topics = buildIndex(getida, {}).filter((r) => r.kind === 'topic');
  assert.deepEqual(topics.map((t) => t.title), ['ARION', 'SPARK', 'OLIVER', 'STELLA', 'ARGUS', 'FORGE']);
  assert.equal(topics[0].url, 'https://getida.ai/pricing/#arion');
  assert.equal(topics[5].url, 'https://getida.ai/about/#contact', 'a link on the site wins over one to another site');
});

test('helpers: anchors, page paths, links', () => {
  assert.equal(anchorOf({ anchor: 'Our Work!' }), 'our-work-');
  assert.equal(anchorOf({ style: { cssId: 'pricing' } }), 'pricing');
  assert.equal(anchorOf({ style: { cssId: '1x' } }), null);
  assert.equal(pagePathOf({ id: 'a' }, 0), '/');
  assert.equal(pagePathOf({ id: 'a', meta: { slug: 'About Us' } }, 1), '/about-us/');
  assert.equal(absolute('tel:123', 'https://a.b'), null);
  assert.equal(absolute('/x/', 'https://a.b'), 'https://a.b/x/');
  assert.equal(menusOf({ header: [] }).length, 0);
  assert.equal(originOf({ domain: 'shop.example' }, {}), 'https://shop.example');
  assert.equal(originOf({ domain: 'shop.example' }, { origin: 'https://www.shop.example/' }), 'https://www.shop.example');
});

test('rebuildSiteIndex never throws; it writes every row with the design\'s hash', async () => {
  const saved = [];
  const ok = await rebuildSiteIndex({}, { site_id: 'S1', tenant_id: 'T1', domain: 'rollinginit.example' }, {
    loadIndexInputs: async () => ({ design: DESIGN, hash: 'h1', posts: [] }),
    saveIndex: async (pool, a) => { saved.push(a); },
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.topics, 3);
  assert.equal(saved[0].hash, 'h1');
  assert.equal(saved[0].rows.length, ok.count);
  const bad = await rebuildSiteIndex({}, { site_id: 'S1' }, { loadIndexInputs: async () => { throw new Error('Invalid object name arion.site_index'); } });
  assert.deepEqual(bad, { ok: false, error: 'Invalid object name arion.site_index' });
});

/* ── the bubble on publish ───────────────────────────────────────────────── */

const PAGE = '<!doctype html><html><head><title>x</title></head><body><main>Hi</main></body></html>';
const files = (o) => new Map(Object.entries(o).map(([k, v]) => [k, Buffer.from(v)]));
const SITE_ID = '5b7c1f00-0000-4000-8000-00000000d0d0';

test('the same one line the Lead sources page offers, before </body> on every page', () => {
  const out = T.withChatBubble(files({ 'index.html': PAGE, 'contact/index.html': PAGE, 'a.css': 'x' }), { siteId: SITE_ID, base: 'https://lumen.example/' });
  const html = out.get('index.html').toString();
  assert.match(html, new RegExp(`<script async src="https://lumen\\.example/api/v1/chat-widget\\.js" data-api="https://lumen\\.example" data-site="${SITE_ID}" data-fallback="/contact/"></script></body>`));
  assert.equal(out.get('a.css').toString(), 'x');
  assert.equal(T.withChatBubble(files({ 'index.html': PAGE }), { siteId: SITE_ID, base: 'https://l.example' }).get('index.html').toString().includes('data-fallback'), false, 'no contact page, no fallback link');
});

test('never a second bubble: not where the line is pasted already, never beside Ask IDA (M2)', () => {
  const pasted = PAGE.replace('</body>', '<script src="https://l.example/api/v1/chat-widget.js"></script></body>');
  const askIda = PAGE.replace('</body>', '<script>/* api: https://l.example/api/v1/ida-demo */</script></body>');
  const out = T.withChatBubble(files({ 'index.html': pasted, 'b/index.html': askIda }), { siteId: SITE_ID, base: 'https://l.example' });
  assert.equal(out.get('index.html').toString(), pasted);
  assert.equal(out.get('b/index.html').toString(), askIda);
  assert.equal(T.withChatBubble(files({ 'index.html': PAGE }), { siteId: SITE_ID, base: '' }).get('index.html').toString(), PAGE, 'no chat address, nothing added');
});

function fakeStore(target) {
  const releases = [];
  return {
    releases,
    getTarget: async (pool, siteId, env) => target[env] || null,
    runningRelease: async () => null,
    lastLive: async () => null,
    startRelease: async (pool, a) => { releases.push(a); return { releaseId: `R${releases.length}`, version: releases.length }; },
    finishRelease: async () => {},
    saveBlobs: async () => {},
    saveStorage: async () => {},
  };
}

async function publish(env, kind, seam) {
  const seen = [];
  const store = fakeStore({ production: { kind, secret_ref: 'env:PW' }, staging: { kind, secret_ref: 'env:PW' } });
  const run = async (p) => { seen.push(p); return { uploaded: p.files.size, removed: 0, skipped: 0 }; };
  await publishSite({ pool: {}, site: { site_id: SITE_ID, tenant_id: 'T1', publish_mode: kind === 'wordpress' ? 'wordpress' : 'static' }, env, files: files({ 'index.html': PAGE }) }, {
    store, siteIndex: seam, env: { LUMEN_API_BASE_URL: 'https://lumen.example', NODE_ENV: 'development', PW: 'p' },
    resolveSecret: async () => ({ password: 'p' }), freeContext: async () => null,
    targets: { sftp: run, folder: run, wordpress: run },
  });
  return seen[0].files.get('index.html').toString();
}

test('the bubble goes on the live static site only, when the chat switch is on (M3); the index is built after', async () => {
  const calls = [];
  const seam = (on) => ({ chatBubbleOn: async () => on, rebuildSiteIndex: async (pool, site) => { calls.push(site.site_id); return { ok: true, count: 1 }; } });
  assert.match(await publish('production', 'sftp', seam(true)), /chat-widget\.js/);
  assert.match(await publish('production', 'folder', seam(true)), /chat-widget\.js/);
  assert.doesNotMatch(await publish('production', 'sftp', seam(false)), /chat-widget\.js/, 'switch off');
  assert.doesNotMatch(await publish('staging', 'sftp', seam(true)), /chat-widget\.js/, 'staging is a preview');
  assert.doesNotMatch(await publish('production', 'wordpress', seam(true)), /chat-widget\.js/, 'WordPress gets it from the plugin');
  assert.equal(calls.length, 4, 'the index is built on every live publish, not on staging');
});

test('a failed index never fails the publish', async () => {
  const html = await publish('production', 'sftp', { chatBubbleOn: async () => { throw new Error('db down'); }, rebuildSiteIndex: async () => { throw new Error('db down'); } });
  assert.doesNotMatch(html, /chat-widget\.js/);
});
