// test/getida-product-pages.test.mjs: the six getida.ai product pages (knowledge-base/projects/
// SCOPE_GETIDA_PRODUCT_PAGES_2026-11-15.md and its AMENDMENT: "the pricing can be separte from the product pages ...
// we just need actual product pages describing what each platform intelligence does for the customers in detail").
// The design JSON (scripts/dev/getida-site/design.mjs + product-pages.mjs) is what a person sets in Website Studio;
// the Portal's compiler draws it (its own tests). No database, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../scripts/dev/getida-site/design.mjs';
import { PRODUCT_PAGES, IA_BOOKING, itemText, productJsonLd, askHref } from '../scripts/dev/getida-site/product-pages.mjs';
import { VIDEO_SERIES, ALL_SERIES } from '../scripts/dev/getida-site/videos.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IMG = { mark: { src: 'data:image/webp;base64,MARK', alt: 'IDA AI' }, hero: { src: 'data:image/webp;base64,HERO' }, icon: { src: 'data:image/webp;base64,ICON' }, cta: { src: 'data:image/webp;base64,CTA', alt: 'IDA AI' } };
// The product pages are switched on here (the dev seed's build); test/getida-product-pages-switch.test.mjs covers OFF.
const site = buildSite(IMG, { productPages: true });
const KEYS = ['arion', 'spark', 'oliver', 'stella', 'argus', 'forge'];
const pageOf = (id) => site.pages.find((p) => p.id === id);
const productPage = (key) => pageOf(`product-${key}`);
const walk = (list, out = []) => { (list ?? []).forEach((x) => { out.push(x); walk(x.children, out); }); return out; };
const widgetsOf = (sections) => sections.flatMap((s) => s.columns.flatMap((c) => walk(c.widgets)));
/** Everything a visitor or a search engine reads on a page: its JSON without pictures. */
const words = (x) => JSON.stringify(x).replace(/data:[^"]+/g, '');
/** Every item in a product's data lists (does, the IL jobs, the levels). */
const itemsOf = (p) => [
  ...p.does.groups.flatMap(([, items]) => items),
  ...p.il.jobs.flatMap((j) => [j.reads, j.answers, j.does, j.asks].flatMap((v) => [].concat(v ?? []))),
  ...(p.il.levels ?? []).flat(),
];

test('six product pages at /products/<name>/, under Products, right after it', () => {
  const ids = site.pages.map((p) => p.id);
  assert.deepEqual(PRODUCT_PAGES.map((p) => p.key), KEYS);
  assert.deepEqual(ids.slice(1, 8), ['products', ...KEYS.map((k) => `product-${k}`)]);
  for (const k of KEYS) {
    const pg = productPage(k);
    assert.equal(pg.meta.slug, `products/${k}`, k);
    assert.equal(pg.meta.parent, 'products', `${k}: New page > Parent page = Products`);
    assert.equal(pg.title, k.toUpperCase());
  }
});

test('each page: one H1 (the hero), a search title of 60 or fewer and a description of 155 or fewer', () => {
  for (const k of KEYS) {
    const pg = productPage(k);
    const h1s = widgetsOf(pg.sections).filter((x) => x.type === 'heading' && x.options?.level === 'h1');
    assert.equal(h1s.length, 1, `${k}: exactly one H1`);
    assert.equal(pg.sections[0].label, 'Hero');
    assert.ok(widgetsOf([pg.sections[0]]).includes(h1s[0]), `${k}: the H1 is in the hero`);
    assert.ok(pg.meta.title.length <= 60, `${k}: title ${pg.meta.title.length}`);
    assert.ok(pg.meta.description.length >= 70 && pg.meta.description.length <= 155, `${k}: description ${pg.meta.description.length}`);
    assert.match(pg.meta.title, /\| IDA AI$/);
  }
  // Titles and descriptions are each the page's own.
  assert.equal(new Set(KEYS.map((k) => productPage(k).meta.title)).size, 6);
  assert.equal(new Set(KEYS.map((k) => productPage(k).meta.description)).size, 6);
});

test('structured data: one Raw HTML block per page with SoftwareApplication + BreadcrumbList that parses; Free $0 offer on five, none on FORGE', () => {
  for (const k of KEYS) {
    const html = widgetsOf(productPage(k).sections).filter((x) => x.type === 'html');
    assert.equal(html.length, 1, `${k}: one Raw HTML block`);
    const m = /^<script type="application\/ld\+json">([^<]*)<\/script>$/.exec(html[0].content.code);
    assert.ok(m, `${k}: one script block and nothing else`);
    const ld = JSON.parse(m[1]);
    assert.equal(ld['@context'], 'https://schema.org');
    const [app, crumbs] = ld['@graph'];
    assert.equal(app['@type'], 'SoftwareApplication');
    assert.equal(app.name, k.toUpperCase());
    assert.equal(app.url, `https://getida.ai/products/${k}/`);
    assert.equal(app.publisher.name, 'IDA AI', 'IDA AI, never Intelligent Analytics');
    assert.equal(app.description, productPage(k).meta.description);
    assert.equal(crumbs['@type'], 'BreadcrumbList');
    assert.deepEqual(crumbs.itemListElement.map((x) => [x.position, x.name, x.item]), [[1, 'Home', 'https://getida.ai/'], [2, 'Products', 'https://getida.ai/products/'], [3, k.toUpperCase(), `https://getida.ai/products/${k}/`]]);
    if (k === 'forge') assert.equal(app.offers, undefined, 'FORGE has no free plan: no offer (question 8)');
    else assert.deepEqual(app.offers, { '@type': 'Offer', name: `${k.toUpperCase()} Free`, price: '0', priceCurrency: 'USD', url: `https://getida.ai/pricing/#${k}` });
    assert.doesNotMatch(JSON.stringify(ld), /"(aggregateRating|review|reviews)":/, 'no rating or review is ever added');
  }
});

test('no price, no plan card and no plan tag on a product page (the amendment); each links See plans and pricing to its Pricing tab', () => {
  const PLAN_TAG = /\b(?:Free|Standard|Pro|Business|Premium|Starter)\s+(?:and up|and Business|or Business|only|plans?)\b|\b(?:on|with|included on|included with|add to)\s+(?:Free|Standard|Pro|Business)\b|\bup to \d+ pages\b|\ba month\b|\/mo\b|\bper month\b/;
  for (const k of KEYS) {
    const pg = productPage(k);
    const t = words(pg);
    assert.doesNotMatch(t, /\$/, `${k}: no dollar sign anywhere`);
    assert.doesNotMatch(t, PLAN_TAG, `${k}: ${(t.match(PLAN_TAG) || [])[0]}`);
    const ws = widgetsOf(pg.sections);
    assert.equal(ws.filter((x) => x.type === 'price-table' || x.type === 'plan-calculator').length, 0, `${k}: no plan cards`);
    assert.ok(t.includes(`href=\\"/pricing/#${k}\\"`), `${k}: See plans and pricing -> /pricing/#${k}`);
    assert.match(t, /See plans and pricing/);
  }
});

test('Questions: an Accordion with the FAQ option on, real questions, no price answer; the Intelligence Layer question first', () => {
  for (const k of KEYS) {
    const acc = widgetsOf(productPage(k).sections).filter((x) => x.type === 'accordion');
    assert.equal(acc.length, 1, k);
    assert.equal(acc[0].options.faq, true, `${k}: "Mark these as questions and answers for search engines (FAQ)" on`);
    const items = acc[0].content.items;
    assert.ok(items.length >= 5, `${k}: ${items.length} questions`);
    for (const it of items) {
      assert.match(it.title, /\?$/, it.title);
      assert.match(it.body, /^<p>[^<]+<\/p>$/, it.title);
      assert.doesNotMatch(it.title, /\b(cost|price|how much)\b/i, `${k}: no price question`);
    }
    if (k !== 'forge') assert.equal(items[0].title, `What does ${k.toUpperCase()}'s Intelligence Layer do?`);
  }
});

test('the Intelligence Layer is the biggest part: job by job what IDA reads, answers, does and asks first, with example questions; levels without prices', () => {
  for (const p of PRODUCT_PAGES) {
    const pg = productPage(p.key);
    const il = pg.sections.filter((s) => /^(Intelligence Layer|IDA AI levels)/.test(s.label));
    const sizeOf = (secs) => words(secs).length;
    const others = pg.sections.filter((s) => !il.includes(s) && s.label !== 'Questions');
    assert.ok(il.length >= 2, p.key);
    if (p.key !== 'forge') {
      // Bigger than any other part of the page.
      const parts = { does: others.filter((s) => /^What it does/.test(s.label)), watch: others.filter((s) => /^(Watch it work|Videos)$/.test(s.label)), hero: [pg.sections[0]] };
      for (const [name, secs] of Object.entries(parts)) assert.ok(sizeOf(il) > sizeOf(secs), `${p.key}: IL ${sizeOf(il)} vs ${name} ${sizeOf(secs)}`);
      assert.ok(p.il.jobs.length >= 4, `${p.key}: ${p.il.jobs.length} jobs`);
      for (const j of p.il.jobs) {
        for (const part of ['reads', 'answers', 'does', 'asks']) assert.ok(j[part], `${p.key} ${j.title}: ${part}`);
        assert.ok(j.q && j.q.length > 8, `${p.key} ${j.title}: an example question`);
      }
      assert.equal(p.il.levels.length, 3, 'IDA Basic, Advanced and Ultra');
      const lv = words(pg.sections.filter((s) => /^IDA AI levels/.test(s.label)));
      for (const name of ['IDA Basic', 'IDA Advanced', 'IDA Ultra']) assert.ok(lv.includes(name), `${p.key}: ${name}`);
      assert.match(lv, /Coming soon/, `${p.key}: IDA Ultra is coming soon`);
    }
    const jobs = widgetsOf(il).filter((x) => x.type === 'text' && /<strong>(Reads|Answers|Does|Asks first):<\/strong>/.test(x.content.body));
    assert.ok(jobs.length >= 6, `${p.key}: ${jobs.length} job lines`);
    assert.equal(pg.sections.find((s) => s.label === 'Intelligence Layer').anchor, 'intelligence-layer');
  }
});

test('every coming-soon catalog row named on a page carries the Coming soon mark (catalog read)', () => {
  const file = path.resolve(ROOT, '../rv-platform/db/seed/feature_catalog.json');
  const soonWords = {
    my_brand_ai_reels: 'AI reels', my_brand_social_inbox: 'Comments and messages', arion_online_store: 'IDA Shop', arion_seo: 'SEO role',
    arion_paid_social: 'Social Marketing role', arion_sem: 'Search Engine Marketing role', spark_promotions: 'Promotions role',
    oliver_ai_phone: 'AI phone answering', agent_stella: 'AI bookkeeper agent', argus_research: 'Research role', argus_agent_stella: 'STELLA agent',
    forge_hestia_donations: 'Donations', forge_hestia_acknowledgements: 'acknowledgements', forge_hestia_setup: 'Organization setup',
  };
  if (fs.existsSync(file)) {
    const cat = new Map(JSON.parse(fs.readFileSync(file, 'utf8')).features.map((r) => [r.key, r.availability]));
    for (const key of Object.keys(soonWords)) assert.equal(cat.get(key), 'coming_soon', `catalog ${key} is coming soon`);
  }
  for (const p of PRODUCT_PAGES) {
    for (const x of itemsOf(p)) {
      const t = itemText(x);
      const hit = Object.values(soonWords).find((sw) => t.includes(sw));
      if (hit && typeof x === 'string') assert.fail(`${p.key}: "${t}" names ${hit}, which is coming soon, without the mark`);
    }
  }
  // The marks are drawn: "(Coming soon)" on the page for each.
  for (const p of PRODUCT_PAGES) {
    const n = itemsOf(p).filter((x) => typeof x !== 'string').length;
    const drawn = (words(productPage(p.key)).match(/\(Coming soon\)/g) || []).length;
    assert.ok(drawn >= n, `${p.key}: ${drawn} marks for ${n} coming-soon lines`);
  }
  assert.match(words(productPage('forge')), /IDA Visual Analytics/);
});

test('links: header Products opens a list of the six and All products; Home, Products and footer cards open each page', () => {
  const nav = walk(site.header[0].columns.flatMap((c) => c.widgets)).find((x) => x.type === 'nav-menu');
  const prod = nav.content.items.find((i) => i.label === 'Products');
  assert.equal(prod.opens, 'list', 'Menu item "Opens: A list of links"');
  assert.deepEqual(prod.children.map((c) => [c.label, c.link.href]), [...KEYS.map((k) => [k.toUpperCase(), `/products/${k}/`]), ['All products', '/products/']]);
  const cardsOn = (id, label) => site.pages.find((p) => p.id === id).sections.filter((s) => s.label === label).flatMap((s) => s.columns);
  for (const [id, label] of [['home', 'Product cards'], ['products', 'Product cards']]) {
    const cards = cardsOn(id, label);
    assert.equal(cards.length, 6, id);
    cards.forEach((c, i) => {
      const k = KEYS[i];
      const buttons = walk(c.widgets).filter((x) => x.type === 'button' && /^See /.test(x.content.label));
      assert.equal(buttons.length, 1, `${id} ${k}`);
      assert.equal(buttons[0].content.label, `See ${k.toUpperCase()}`);
      assert.equal(buttons[0].content.link.href, `/products/${k}/`, `${id} ${k} opens its page`);
    });
  }
  const foot = site.footer[1].columns[1].widgets[1].content.body;
  for (const k of KEYS) assert.match(foot, new RegExp(`<a href="/products/${k}/">${k.toUpperCase()}</a>`), `footer ${k}`);
  assert.match(foot, /<a href="\/products\/"><strong>View all products/);
});

test('How-to: a Menu anchor per video series, and each product page links its own series', () => {
  const how = widgetsOf(pageOf('how-to').sections).filter((x) => x.type === 'anchor').map((x) => x.content.name);
  for (const s of ALL_SERIES) assert.ok(how.includes(s.key), s.key);
  for (const p of PRODUCT_PAGES) {
    const pg = productPage(p.key);
    const vids = widgetsOf(pg.sections).filter((x) => x.type === 'video');
    if (!p.series) { assert.equal(vids.length, 0); continue; }
    if (p.videos) continue; // FORGE: its HESTIA videos (their own test)
    const s = VIDEO_SERIES.find((x) => x.key === p.series);
    assert.deepEqual(vids.map((v) => v.content.file), s.episodes.map((e) => `/videos/${s.key}/${e.file}.mp4`), p.key);
    assert.ok(words(pg).includes(`href=\\"/how-to/#${s.key}\\"`), `${p.key}: Every video -> /how-to/#${s.key}`);
    for (const g of p.guides) assert.ok(words(pg).includes(g), `${p.key}: guide ${g}`);
  }
});

// Brandon 17 Nov 2026: the HESTIA demo videos "can go on FORGE's product page with the demos"; later 17 Nov,
// "Forge hestia video is approved": Starting Out 1 beside it.
test('FORGE Watch it work: the approved HESTIA demo and Starting Out 1, two across, each with its title and one plain line, See every IDA video; no Start free, no made-up line', () => {
  const f = productPage('forge');
  const watch = f.sections.find((s) => s.label === 'Videos');
  const ws = widgetsOf([watch]);
  const vids = ws.filter((x) => x.type === 'video');
  assert.equal(vids.length, 2);
  assert.deepEqual(vids[0].content, { source: 'self', file: '/videos/custom-software/04_HESTIA_demo.mp4', poster: { src: '/videos/custom-software/04_HESTIA_demo.jpg', alt: 'HESTIA: a day at Lantern Hill: video' }, title: 'HESTIA: a day at Lantern Hill', preload: 'metadata' });
  assert.deepEqual(vids[1].content, { source: 'self', file: '/videos/nonprofit-starting-out/01_Getting_to_know_HESTIA.mp4', poster: { src: '/videos/nonprofit-starting-out/01_Getting_to_know_HESTIA.jpg', alt: 'Starting Out 1: Getting to know HESTIA: video' }, title: 'Starting Out 1: Getting to know HESTIA', preload: 'metadata' });
  const grid = ws.find((x) => x.type === 'group' && x.options?.direction === 'grid');
  assert.equal(grid.options.columns, 2, 'two across (one column on a phone, the grid rule)');
  assert.equal(grid.children.length, 2);
  for (const c of grid.children) assert.deepEqual(c.children.map((x) => x.type), ['video', 'text', 'text'], 'video, its name, its line');
  const t = words(watch);
  assert.ok(t.includes('<p>HESTIA: a day at Lantern Hill</p>'), 'the card names it');
  assert.ok(t.includes('<p>Starting Out 1: Getting to know HESTIA</p>'), 'the card names it');
  assert.ok(t.includes('A day in HESTIA, FORGE'), 'one plain line of what it shows');
  assert.ok(t.includes('A first look at HESTIA'), 'one plain line of what it shows');
  assert.ok(t.includes('href=\\"/how-to/#videos\\"') && t.includes('See every IDA video'), 'See every IDA video');
  assert.doesNotMatch(t, /coming soon|Start free|made[- ]up|not a real|fictional|\$\d|—/i);
  // What a visitor reads on FORGE (the closing band's section is only named "Start free" inside Website Studio).
  const seen = widgetsOf(f.sections).map((x) => [x.content?.body, x.content?.text, x.content?.label, x.content?.title].filter(Boolean).join(' ')).join(' ');
  assert.doesNotMatch(seen, /Start free|made[- ]up|not a real/i, 'nothing on FORGE says Start free or made up');
  // Untouched until Brandon passes Thursday's HESTIA release.
  assert.ok(words(f).includes('funders and grant applications, fundraising and reports.'));
  assert.ok(!/Fundraising and reports are coming soon/.test(words(f)), 'fundraising is live (19 Nov 2026)');
});

test('Ask IDA about <product>: the hero and the closing band ask the page\'s question in the bubble (#ask=...)', () => {
  for (const p of PRODUCT_PAGES) {
    const bs = widgetsOf(productPage(p.key).sections).filter((x) => x.type === 'button' && x.content.label === `Ask IDA about ${p.k}`);
    assert.equal(bs.length, 2, p.key);
    for (const b of bs) {
      assert.equal(b.content.link.href, askHref(p));
      assert.equal(decodeURIComponent(b.content.link.href.slice('#ask='.length)), p.ask);
    }
  }
});

test('FORGE: HESTIA, Custom Data Solutions and IDA Visual Analytics (coming soon), with Intelligent Analytics; Book a discovery call; no IT Solutions', () => {
  const f = productPage('forge');
  const t = words(f);
  for (const w of ['HESTIA for Nonprofits', 'Custom Data Solutions', 'IDA Visual Analytics', 'Intelligent Analytics']) assert.ok(t.includes(w), w);
  assert.doesNotMatch(t, /IT Solutions/);
  const book = widgetsOf(f.sections).filter((x) => x.type === 'button' && x.content.label === 'Book a discovery call');
  assert.equal(book.length, 2, 'the hero and the closing band');
  for (const b of book) assert.equal(b.content.link.href, IA_BOOKING);
  assert.equal(IA_BOOKING, 'https://book.getida.ai/intelligent-analytics/');
  assert.equal(widgetsOf(f.sections).some((x) => x.type === 'button' && x.content.label === 'Start free'), false);
  // The other five close with Start free.
  for (const k of KEYS.slice(0, 5)) assert.ok(widgetsOf(productPage(k).sections).some((x) => x.type === 'button' && x.content.label === 'Start free'), k);
});

test('brand words: no em dash, never "tenant", "credits" or "free call" on any page, the header or the footer', () => {
  const BAD = /\u2014|&mdash;|\btenants?\b|\bcredits?\b|free call/i;
  for (const part of [site.header, site.footer, ...site.pages]) {
    const t = words(part);
    assert.doesNotMatch(t, BAD, `${part.id ?? 'header/footer'}: ${(t.match(BAD) || [])[0]}`);
  }
  for (const p of PRODUCT_PAGES) assert.doesNotMatch(JSON.stringify(p), BAD, p.key);
});

test('each page is in its product\'s color: the hero dot and the cards\' top lines', () => {
  const colors = { arion: '#2D9CDB', spark: '#E64A28', oliver: '#FEC82C', stella: '#C2367F', argus: '#97CC04', forge: '#27AE7A' };
  for (const k of KEYS) {
    const ws = widgetsOf(productPage(k).sections);
    const dot = ws.find((x) => x.type === 'icon-box' && x.content.title === k.toUpperCase());
    assert.equal(dot.style.parts.icon.color, colors[k], k);
    const cards = productPage(k).sections.filter((s) => s.label === 'What it does cards').flatMap((s) => s.columns);
    assert.ok(cards.length >= 4, k);
    for (const c of cards) assert.equal(c.style.base.boxShadow.color, colors[k], `${k} card top line`);
  }
});

test('the JSON-LD helper is the page data\'s own (the same object the block carries)', () => {
  for (const p of PRODUCT_PAGES) {
    const code = widgetsOf(productPage(p.key).sections).find((x) => x.type === 'html').content.code;
    assert.deepEqual(JSON.parse(code.replace(/^<script[^>]*>|<\/script>$/g, '')), productJsonLd(p));
  }
});
