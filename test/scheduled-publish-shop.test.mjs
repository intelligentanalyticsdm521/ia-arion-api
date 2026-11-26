// test/scheduled-publish-shop.test.mjs - a scheduled publish keeps the business's shop on the page
// (D-SCHEDULED-PUBLISH-HAS-NO-SHOP, found 26 Nov 2026 reading the publish path).
//
// The Shop, Product, Cart button and Donate widgets learn WHICH shop they sell from only from a module value
// the Studio sets in the browser (Portal design/shopContext). The server compile (serverCompile.js + the
// vendored Portal compiler) never set it, so a site republished on a schedule would have drawn "Our shop is
// opening soon" where the owner's shop was. lib/sitePublish/shopContext.js reads the business's shop and
// serverCompile sets it around the compile (and clears it after, so one business's shop never reaches the
// next compile).
//
// Explicit file under test/ only: never a bare `node --test` here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { compileSnapshot, compileForSchedule } from '../lib/sitePublish/serverCompile.js';
import { shopFor } from '../lib/sitePublish/shopContext.js';

const fixture = JSON.parse(fs.readFileSync(new URL('../vendor/portal-site-publish/parity-fixture.json', import.meta.url), 'utf8'));
const KEY = 'shp_fedcba9876543210fedc'; // not the sample Pay button's own key in the parity fixture (review line)
const API = 'https://oliver.example.org';
const SHOP = { shopKey: KEY, apiBase: API, orgName: 'Summit Lawn', products: [{ id: 'p1', name: 'Mulch bag', slug: 'mulch-bag', variants: [{ price_id: 'x', price_cents: 899, currency: 'USD', in_stock: true }] }] };

/** The fixture's site with a Shop, a Product, a Cart button and a Donate widget on its home page. */
function shopSite() {
  const site = JSON.parse(JSON.stringify(fixture.input.site));
  const w = (id, type, content = {}) => ({ id, type, content });
  site.pages[0].sections.push({ id: 'shop-s', columns: [{ id: 'shop-c', widgets: [
    w('w-grid', 'shop-grid', { heading: 'Our shop' }), w('w-prod', 'shop-product'), w('w-cart', 'shop-cart'), w('w-gift', 'donate'),
  ] }] });
  return site;
}
const snapshot = () => ({ v: 1, site: shopSite(), kit: fixture.input.kit, brandIcon: fixture.input.brandIcon, origin: fixture.input.origin, formAction: fixture.input.formAction });
const home = (files) => { const f = files['index.html']; return typeof f === 'string' ? f : Buffer.from(f.base64, 'base64').toString('utf8'); };
const run = (shop) => compileSnapshot({ snapshot: snapshot(), posts: fixture.input.posts, now: new Date(fixture.input.now), env: {}, fetchImpl: async () => ({ ok: false }), shop });

test('with the business shop handed to the compile, Shop / Product / Donate draw the shop, not "opening soon"', async () => {
  const html = home(await run(SHOP));
  assert.ok(!/opening soon/i.test(html), 'no "opening soon" line');
  assert.ok(!/Online giving opens soon/i.test(html), 'no giving placeholder');
  assert.ok(html.includes(`data-shop="${KEY}"`), 'the shop key is in the page');
  assert.ok(html.includes(`data-api="${API}"`), 'the shop address is in the page');
  assert.ok(/class="[^"]*ds-donate[^"]*"[^>]*data-shop=/.test(html), 'the Donate widget is a giving form for this shop');
  assert.ok(/<div[^>]*ds-product[^>]*data-shop=/.test(html) || html.includes('ds-product'), 'the Product widget is drawn');
  assert.ok(html.includes('ds-cart-btn'), 'the Cart button is drawn (it draws nothing without a shop)');
  assert.ok(html.includes('Mulch bag'), 'the products the shop had are on the page for visitors without scripts');
});

test('no shop for the business: the "opening soon" words stay (the control), and nothing leaks from a compile before it', async () => {
  await run(SHOP);                       // a business with a shop compiled first...
  const html = home(await run(null));    // ...must not lend its shop to the next business
  assert.ok(/Our shop is opening soon/.test(html));
  assert.ok(!html.includes(KEY), "another business's shop key never appears");
});

test('compileForSchedule reads the shop of the site\'s business and compiles with it', async () => {
  const asked = [];
  const out = await compileForSchedule({
    pool: {}, site: { site_id: 'S1', tenant_id: 'T1' }, now: new Date(fixture.input.now), env: {},
    deps: {
      store: { lastLive: async () => ({ snapshot_sha256: 'a'.repeat(64), started_at: new Date().toISOString() }), loadSnapshot: async () => snapshot() },
      forPublish: async () => fixture.input.posts,
      shopFor: async (_pool, tenantId) => { asked.push(tenantId); return SHOP; },
      fetchImpl: async () => ({ ok: false }),
    },
  });
  assert.deepEqual(asked, ['T1']);
  assert.ok(home(Object.fromEntries([...out.files].map(([k, v]) => [k, v.toString('utf8')]))).includes(`data-shop="${KEY}"`));
});

test('a shop that cannot be read refuses the publish (never "opening soon" over a working shop); no shop at all publishes as before', async () => {
  const deps = (shopFor) => ({
    store: { lastLive: async () => ({ snapshot_sha256: 'a'.repeat(64), started_at: new Date().toISOString() }), loadSnapshot: async () => snapshot() },
    forPublish: async () => fixture.input.posts, shopFor, fetchImpl: async () => ({ ok: false }),
  });
  const args = (shopFor) => ({ pool: {}, site: { site_id: 'S1', tenant_id: 'T1' }, now: new Date(fixture.input.now), env: {}, deps: deps(shopFor) });
  await assert.rejects(compileForSchedule(args(async () => { throw new Error('db down'); })), (e) => e.code === 'SHOP_UNREADABLE' && /tried again shortly/.test(e.message));
  const none = await compileForSchedule(args(async () => null));
  assert.ok(/Our shop is opening soon/.test(none.files.get('index.html').toString('utf8')));
});

function poolWith(rows) {
  const seen = [];
  return { seen, request() { const p = {}; const r = { input(n, _t, v) { p[n] = v; return r; }, async query(text) { seen.push({ text, p }); return { recordset: rows }; } }; return r; } };
}

test('shopFor: the business\'s shop key and name from OLIVER, the public address from the environment, products read from the public shop', async () => {
  const pool = poolWith([{ shop_key: KEY, donation_org_name: null, business_name: 'Summit Lawn' }]);
  const asked = [];
  const s = await shopFor(pool, 'T1', { env: { OLIVER_PUBLIC_API_URL: `${API}/` }, fetchImpl: async (u) => { asked.push(u); return { ok: true, json: async () => ({ data: { products: SHOP.products } }) }; } });
  assert.deepEqual(s, { shopKey: KEY, apiBase: API, orgName: 'Summit Lawn', products: SHOP.products });
  assert.deepEqual(asked, [`${API}/public/shop/${KEY}`]);
  assert.match(pool.seen[0].text, /oliver\.shop_settings/);
});

test('shopFor: no shop row, no key, or no public address = null (never a half shop); a products read that fails keeps the shop', async () => {
  assert.equal(await shopFor(poolWith([]), 'T1', { env: { OLIVER_PUBLIC_API_URL: API } }), null);
  assert.equal(await shopFor(poolWith([{ shop_key: null }]), 'T1', { env: { OLIVER_PUBLIC_API_URL: API } }), null);
  assert.equal(await shopFor(poolWith([{ shop_key: KEY }]), 'T1', { env: {} }), null);
  const s = await shopFor(poolWith([{ shop_key: KEY, donation_org_name: 'Friends' }]), 'T1', { env: { OLIVER_PUBLIC_API_URL: API }, fetchImpl: async () => { throw new Error('timeout'); } });
  assert.equal(s.shopKey, KEY); assert.equal(s.orgName, 'Friends'); assert.equal(s.products, null);
});
