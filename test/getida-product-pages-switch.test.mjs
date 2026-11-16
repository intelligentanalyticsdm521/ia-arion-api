// test/getida-product-pages-switch.test.mjs: the product pages' build switch (15 Nov 2026: getida.ai goes live tonight,
// Brandon reviews the product pages tomorrow, so the live build leaves them off). design.mjs buildSite(images,
// { productPages }); left out, GETIDA_PRODUCT_PAGES=on turns it on, else OFF. OFF = the site exactly as before the
// product pages (the How-to series anchors and the site's own name for search engines stay). The dev seed passes on;
// the live launch script and the private preview follow the environment.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSite, productPagesFromEnv } from '../scripts/dev/getida-site/design.mjs';
import { siteIdentity } from '../lib/sitePublish/structuredData.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IMG = { mark: { src: 'data:image/webp;base64,MARK', alt: 'IDA AI' }, hero: { src: 'data:x' }, icon: { src: 'data:x' }, cta: { src: 'data:x', alt: 'IDA AI' } };
const KEYS = ['arion', 'spark', 'oliver', 'stella', 'argus', 'forge'];
const walk = (list, out = []) => { (list ?? []).forEach((x) => { out.push(x); walk(x.children, out); }); return out; };
const widgetsOf = (sections) => sections.flatMap((s) => s.columns.flatMap((c) => walk(c.widgets)));
const words = (x) => JSON.stringify(x).replace(/data:[^"]+/g, '');
const PAGE_LINK = /\/products\/(arion|spark|oliver|stella|argus|forge)\//;
const navOf = (site) => walk(site.header[0].columns.flatMap((c) => c.widgets)).find((x) => x.type === 'nav-menu');
const cards = (site, id) => site.pages.find((p) => p.id === id).sections.filter((s) => s.label === 'Product cards').flatMap((s) => s.columns);
const withEnv = (v, f) => { const was = process.env.GETIDA_PRODUCT_PAGES; if (v == null) delete process.env.GETIDA_PRODUCT_PAGES; else process.env.GETIDA_PRODUCT_PAGES = v; try { return f(); } finally { if (was == null) delete process.env.GETIDA_PRODUCT_PAGES; else process.env.GETIDA_PRODUCT_PAGES = was; } };

test('the switch: GETIDA_PRODUCT_PAGES=on turns the pages on; anything else, or nothing, leaves them off', () => {
  assert.equal(productPagesFromEnv({ GETIDA_PRODUCT_PAGES: 'on' }), true);
  assert.equal(productPagesFromEnv({ GETIDA_PRODUCT_PAGES: 'ON' }), true);
  for (const v of [undefined, '', 'off', '1', 'true', 'yes']) assert.equal(productPagesFromEnv({ GETIDA_PRODUCT_PAGES: v }), false, String(v));
  assert.equal(withEnv(null, () => buildSite(IMG)).pages.some((p) => p.id.startsWith('product-')), false, 'no environment: OFF');
  assert.equal(withEnv('on', () => buildSite(IMG)).pages.filter((p) => p.id.startsWith('product-')).length, 6, 'GETIDA_PRODUCT_PAGES=on: ON');
  assert.equal(withEnv('on', () => buildSite(IMG, { productPages: false })).pages.some((p) => p.id.startsWith('product-')), false, 'the caller\'s choice wins');
});

test('OFF: the site as before the product pages: no product page and no link to one anywhere', () => {
  const site = buildSite(IMG, { productPages: false });
  assert.deepEqual(site.pages.map((p) => p.id), ['home', 'products', 'pricing', 'agencies', 'about', 'how-to', 'terms', 'privacy']);
  for (const part of [site.header, site.footer, ...site.pages]) assert.doesNotMatch(words(part), PAGE_LINK, part.id ?? 'header/footer');
  // Header: Products is one link.
  const prod = navOf(site).content.items.find((i) => i.label === 'Products');
  assert.deepEqual(prod, { label: 'Products', link: { href: '/products/' } });
  // Home cards: no link, as before.
  for (const c of cards(site, 'home')) assert.equal(walk(c.widgets).some((x) => x.type === 'button'), false);
  // Products cards: "See X" to the Pricing tab, as before.
  const labels = cards(site, 'products').map((c) => walk(c.widgets).filter((x) => x.type === 'button' && /^See /.test(x.content.label)).map((b) => [b.content.label, b.content.link.href]));
  assert.deepEqual(labels, [[['See ARION', '/pricing/#arion']], [['See SPARK', '/pricing/#spark']], [['See OLIVER', '/pricing/#oliver']], [['See STELLA', '/pricing/#stella']], [['See ARGUS pricing', '/pricing/#argus']], [['See FORGE pricing', '/pricing/#forge']]]);
  assert.doesNotMatch(words(site.pages.find((p) => p.id === 'products')), /See plans and pricing/);
  // Footer Products column: every product to /products/.
  const foot = site.footer[1].columns[1].widgets[1].content.body;
  for (const k of KEYS) assert.match(foot, new RegExp(`<a href="/products/">${k.toUpperCase()}</a>`));
  // Stays in both: the How-to series anchors and IDA AI as the site's name for search engines.
  assert.ok(widgetsOf(site.pages.find((p) => p.id === 'how-to').sections).some((x) => x.type === 'anchor' && x.content.name === 'marketing'));
  assert.deepEqual(siteIdentity(site), { name: 'IDA AI', logo: null });
  assert.equal(words(site).includes('#ask='), false, 'no Ask IDA about X button without the pages');
});

test('ON: the six pages, the header list, and every card and footer link to its page', () => {
  const site = buildSite(IMG, { productPages: true });
  assert.deepEqual(site.pages.filter((p) => p.id.startsWith('product-')).map((p) => p.meta.slug), KEYS.map((k) => `products/${k}`));
  const prod = navOf(site).content.items.find((i) => i.label === 'Products');
  assert.equal(prod.opens, 'list');
  assert.equal(prod.children.length, 7);
  for (const id of ['home', 'products']) cards(site, id).forEach((c, i) => assert.ok(walk(c.widgets).some((x) => x.type === 'button' && x.content.link.href === `/products/${KEYS[i]}/`), `${id} ${KEYS[i]}`));
  assert.match(site.footer[1].columns[1].widgets[1].content.body, /<a href="\/products\/spark\/">SPARK<\/a>/);
  assert.deepEqual(siteIdentity(site), { name: 'IDA AI', logo: null });
});

test('the live launch and the private preview build with the switch from the environment; only the dev seed passes on', () => {
  const launch = fs.readFileSync(path.join(ROOT, 'scripts/getida-site/launch-getida-site.mjs'), 'utf8');
  assert.match(launch, /const productPages = productPagesFromEnv\(\);\n\s+const design = buildSite\(loadImages\(o\.brand\), \{ productPages \}\);/);
  assert.match(launch, /product pages: \$\{productPages \? 'ON/, 'the launch says which it builds');
  const preview = fs.readFileSync(path.join(ROOT, 'scripts/getida-site/preview-getida-site.mjs'), 'utf8');
  assert.match(preview, /buildSite\(loadImages\(DEFAULT_BRAND_DIR\), \{ productPages: productPagesFromEnv\(\) \}\)/);
  for (const [name, src] of [['launch', launch], ['preview', preview]]) assert.doesNotMatch(src, /productPages: true|process\.env\.GETIDA_PRODUCT_PAGES\s*=[^=]/, name);
  const seed = fs.readFileSync(path.join(ROOT, 'scripts/dev/getida-site/seed-getida-site.mjs'), 'utf8');
  assert.match(seed, /buildSite\(loadImages\(BRAND_DIR\), \{ prices, source, productPages: true \}\)/);
  // Every other script that builds getida.ai takes the default (OFF unless the environment says on).
  for (const f of fs.readdirSync(path.join(ROOT, 'scripts/getida-site'))) {
    const src = fs.readFileSync(path.join(ROOT, 'scripts/getida-site', f), 'utf8');
    assert.doesNotMatch(src, /productPages: true/, f);
  }
});
