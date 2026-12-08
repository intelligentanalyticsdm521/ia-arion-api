// test/ai-website-build-routes.test.mjs — AI website in minutes (approved
// mockup 6 Nov 2026), steps 2-4 on the server: prefill and save-back, the
// build started from steps A-E, the preview, the free address, and the domain
// plan rule (Brandon 6 Nov: Standard, Pro and Business included up to $19.99
// a year; Lite and anything above pay the domain's yearly price + $5 upkeep as
// ONE total; the vendor's price is never shown). Fakes only: no database, no
// Hostinger, no Stripe, no model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';

import { createWebsiteBuildRouter, buildDeps, cleanInputs, domainRuleWords } from '../routes/websiteBuild.js';
import { domainOffer, renewalOffer, settingsFrom, DEFAULT_DOMAIN_SETTINGS } from '../lib/websiteBuilder/domainPlan.js';
import * as Domains from '../lib/websiteBuilder/domainBuy.js';
import { freeLabelFor, labelProblem, freeTargetFor } from '../lib/websiteBuilder/staticHost.js';
import { hostingerStubActive, realPurchaseRefusal } from '../lib/hostingerStub.js';
import { splitBusiness, brandPatch, businessFromProfile, brandFromKit, hoursLine } from '../lib/websiteBuilder/buildPrefill.js';

const TENANT = 'a0000001-0000-0000-0000-000000000001';
const SITE_ID = '11111111-1111-1111-1111-111111111111';

/* ── The domain plan rule ─────────────────────────────────────────────── */

test('included on Standard, Pro and Business up to $19.99 a year', () => {
  for (const tier of ['standard', 'pro', 'business']) {
    const o = domainOffer({ tier, available: true, vendorYearlyCents: 1999 });
    assert.deepEqual([o.canBuy, o.included, o.clientYearlyCents, o.price], [true, true, 0, 'Included with your plan'], tier);
  }
});

test('Lite pays the domain\'s yearly price plus $5 upkeep, as one total', () => {
  const o = domainOffer({ tier: 'lite', available: true, vendorYearlyCents: 1299 });
  assert.deepEqual([o.canBuy, o.included, o.clientYearlyCents, o.price], [true, false, 1799, '$17.99 a year']);
  assert.doesNotMatch(o.price, /12\.99|5\.00|\+/, 'never the split, never the vendor price');
});

test('a premium domain above $19.99 is an upcharge on any plan (price + upkeep); unknown price or a restriction is "ask us"', () => {
  const o = domainOffer({ tier: 'pro', available: true, vendorYearlyCents: 2000 });
  assert.deepEqual([o.included, o.clientYearlyCents, o.reason], [false, 2500, 'over_included_price']);
  const ask = domainOffer({ tier: 'pro', available: true, vendorYearlyCents: null });
  assert.deepEqual([ask.canBuy, ask.price], [false, 'Premium domain: ask us']);
  assert.equal(domainOffer({ tier: 'pro', available: true, vendorYearlyCents: 1599, restriction: 'needs local presence' }).canBuy, false);
  assert.equal(domainOffer({ tier: 'pro', available: false, vendorYearlyCents: 1599 }).canBuy, false);
});

test('the rule at renewal follows the price it renews at', () => {
  assert.equal(renewalOffer({ tier: 'standard', vendorYearlyCents: 1899 }).included, true);
  assert.equal(renewalOffer({ tier: 'standard', vendorYearlyCents: 2299 }).clientYearlyCents, 2799);
});

test('the rule is settings: tiers, the included price and the upkeep', () => {
  assert.deepEqual(settingsFrom({}), { includedTiers: [...DEFAULT_DOMAIN_SETTINGS.includedTiers], includedMaxYearlyCents: 1999, upkeepYearlyCents: 500 });
  const s = settingsFrom({ ARION_DOMAIN_INCLUDED_TIERS: 'pro,business', ARION_DOMAIN_INCLUDED_MAX_CENTS: '1499', ARION_DOMAIN_UPKEEP_CENTS: '700' });
  assert.equal(domainOffer({ tier: 'standard', available: true, vendorYearlyCents: 1000, settings: s }).clientYearlyCents, 1700);
  assert.equal(domainOffer({ tier: 'pro', available: true, vendorYearlyCents: 1600, settings: s }).included, false);
  assert.match(domainRuleWords('lite'), /\$5\.00 a year upkeep/);
  assert.match(domainRuleWords('pro'), /Included with your plan/);
});

/* ── Domain search and purchase (fake vendor, fake billing) ────────────── */

function fakeVendor(prices = { 'summitlawn.com': 1299, 'summitlawn.net': 1799, 'summitlawn.co': 2999, 'summitlawn.org': 1499 }) {
  const bought = [];
  return {
    bought,
    async availability(label, tlds) { return tlds.map((t) => ({ domain: `${label}.${t}`, is_available: !`${label}.${t}`.includes('taken'), restriction: null })); },
    async yearlyCents(domain) { return { cents: prices[domain] ?? 1599, itemId: `item-${domain}` }; },
    async purchase(domain, itemId, _env, whoisId) { bought.push([domain, itemId, whoisId]); return { ok: true, stubbed: true, vendorRef: `ref-${domain}` }; },
    async connect(domain) { return { ok: true, stubbed: true, dns: { records: [] }, cert: { status: 'issued' } }; },
  };
}

function orderPool() {
  const orders = [];
  const pool = {
    orders,
    request() {
      const inputs = {};
      const r = {
        input(n, _t, v) { inputs[n] = v; return r; },
        async query(q) {
          if (/INSERT INTO arion\.site_domain_order/.test(q)) {
            if (orders.some((x) => x.domain === inputs.d && ['awaiting_payment', 'pending', 'bought', 'set_up'].includes(x.status))) throw new Error(`Cannot insert duplicate key row in object 'arion.site_domain_order' with unique index 'UX_site_domain_order_domain'. The duplicate key value is (${inputs.d}).`);
            const o = { order_id: `0000000${orders.length + 1}-0000-0000-0000-000000000000`, site_id: inputs.sid, tenant_id: inputs.tid, domain: inputs.d, plan_tier: inputs.tier, included: inputs.inc, vendor_yearly_cents: inputs.vendor, client_yearly_cents: inputs.client, status: inputs.status, stubbed: 0 };
            orders.push(o);
            return { recordset: [o] };
          }
          if (/SET whois_profile_id/.test(q)) { const o = orders.find((x) => x.order_id === inputs.id); Object.assign(o, { whois_profile_id: inputs.w, whois_tld: inputs.t }); return { recordset: [o] }; }
          if (/SET site_id = @sid/.test(q)) { const o = orders.find((x) => x.order_id === inputs.id); o.site_id = inputs.sid; return { recordset: [o] }; }
          if (/SELECT TOP 1 whois_profile_id/.test(q)) return { recordset: orders.filter((o) => o.tenant_id === inputs.tid && o.whois_tld === inputs.tld && o.whois_profile_id).slice(-1) };
          if (/WHERE domain = @d AND status IN/.test(q)) return { recordset: orders.filter((o) => o.domain === inputs.d && ['awaiting_payment', 'pending', 'bought', 'set_up'].includes(o.status)).slice(-1) };
          if (/UPDATE arion\.site_domain_order/.test(q)) {
            const o = orders.find((x) => x.order_id === inputs.id);
            Object.assign(o, { status: inputs.status, vendor_ref: inputs.ref || o.vendor_ref, billing_ref: inputs.bill || o.billing_ref, stubbed: inputs.stubbed || o.stubbed, error: inputs.error });
            return { recordset: [o] };
          }
          if (/FROM arion\.site_domain_order WHERE site_id/.test(q)) return { recordset: orders.filter((o) => o.site_id === inputs.sid && o.domain === inputs.d && ['bought', 'set_up', 'pending'].includes(o.status)) };
          if (/FROM arion\.site_domain_order WHERE order_id/.test(q)) return { recordset: orders.filter((o) => o.order_id === inputs.id) };
          return { recordset: [] };
        },
      };
      return r;
    },
  };
  return pool;
}

const SITE = (tier) => ({ site_id: SITE_ID, tenant_id: TENANT, arion_tier: tier });
const REG = { businessName: 'Summit Lawn LLC', firstName: 'Pat', lastName: 'Rivers', email: 'pat@summitlawn.com', phone: '+1.5155550142', address1: '1 Main St', city: 'Ankeny', state: 'IA', zip: '50023', country: 'US' };
const whoisCalls = [];
const createWhois = async (p) => { whoisCalls.push(p); return { ok: true, data: { id: 4242 } }; };

test('the search shows each domain with what THIS client pays, never the vendor price', async () => {
  const lite = await Domains.checkDomains({ query: 'Summit Lawn', tier: 'lite', env: {}, v: fakeVendor() });
  assert.deepEqual(lite.results.map((r) => [r.domain, r.price]), [['summitlawn.com', '$17.99 a year'], ['summitlawn.net', '$22.99 a year'], ['summitlawn.co', '$34.99 a year'], ['summitlawn.org', '$19.99 a year']]);
  assert.ok(lite.results.every((r) => !('vendorYearlyCents' in r) && !('vendor' in r)));
  const pro = await Domains.checkDomains({ query: 'summitlawn', tier: 'pro', env: {}, v: fakeVendor() });
  assert.deepEqual(pro.results.map((r) => r.price), ['Included with your plan', 'Included with your plan', '$34.99 a year', 'Included with your plan']);
  const one = await Domains.checkDomains({ query: 'summittaken.com', tier: 'pro', env: {}, v: fakeVendor() });
  assert.deepEqual([one.results.length, one.results[0].available, one.results[0].canBuy], [1, false, false]);
  assert.match((await Domains.checkDomains({ query: '', tier: 'pro', env: {}, v: fakeVendor() })).problem, /Type a name/);
});

test('an included domain is bought at once; the price is worked out on the server', async () => {
  const pool = orderPool();
  const v = fakeVendor();
  const out = await Domains.buyDomain(pool, { site: SITE('pro'), domain: 'summitlawn.com', env: {}, v, registrant: REG, createWhois, bill: { checkout: async () => assert.fail('an included domain is never billed') } });
  assert.equal(out.order.status, 'bought');
  assert.equal(out.order.included, true);
  assert.equal(out.order.clientYearlyCents, 0);
  assert.equal('vendorYearlyCents' in out.order, false);
  assert.deepEqual(v.bought, [['summitlawn.com', 'item-summitlawn.com', 4242]], 'bought for the business\'s own WHOIS profile');
});

test('a client-paid domain waits for its payment through OLIVER; nothing is bought before the money is in', async () => {
  const pool = orderPool();
  const v = fakeVendor();
  const checkouts = [];
  const bill = { checkout: async (x) => { checkouts.push(x); return { ok: true, checkoutUrl: 'https://checkout.example/x' }; } };
  const wrong = await Domains.buyDomain(pool, { site: SITE('lite'), domain: 'summitlawn.com', confirmTotal: 1299, env: {}, v, bill, registrant: REG, createWhois });
  assert.equal(wrong.code, 'PRICE_CHANGED', 'the total the client was shown must match');
  assert.equal(wrong.price, '$17.99 a year');
  const out = await Domains.buyDomain(pool, { site: SITE('lite'), domain: 'summitlawn.com', confirmTotal: 1799, env: {}, v, bill, registrant: REG, createWhois });
  assert.equal(out.order.status, 'awaiting_payment');
  assert.equal(out.checkoutUrl, 'https://checkout.example/x');
  assert.equal(checkouts[0].yearlyCents, 1799);
  assert.deepEqual(v.bought, []);
  const paid = await Domains.markPaid(pool, { orderId: out.order.orderId, billingRef: 'sub_123', env: {}, v });
  assert.equal(paid.order.status, 'bought');
  assert.deepEqual(v.bought.map((b) => b[0]), ['summitlawn.com']);
  const again = await Domains.markPaid(pool, { orderId: out.order.orderId, env: {}, v });
  assert.equal(again.already, true, 'paid twice buys once');
  assert.equal(v.bought.length, 1);
});

test('on a local database a real purchase is refused; the stand-in needs all three marks', () => {
  assert.match(realPurchaseRefusal({ SQL_SERVER: 'localhost,1433' }), /never bought here/);
  assert.equal(realPurchaseRefusal({ SQL_SERVER: 'sql-iadm-prod.database.windows.net' }), null);
  assert.equal(hostingerStubActive({ ARION_HOSTINGER_DEV_STUB: '1', SQL_SERVER: 'localhost,1433' }), true);
  assert.equal(hostingerStubActive({ ARION_HOSTINGER_DEV_STUB: '1', SQL_SERVER: 'prod.database.windows.net' }), false);
  assert.equal(hostingerStubActive({ ARION_HOSTINGER_DEV_STUB: '1', NODE_ENV: 'production', SQL_SERVER: 'localhost' }), false);
  assert.equal(hostingerStubActive({ SQL_SERVER: 'localhost' }), false);
});

/* ── The free address ─────────────────────────────────────────────────── */

test('the free address: a label from the name, IA\'s own labels kept, dev publishes to the folder target, production needs its settings', () => {
  assert.equal(freeLabelFor('Summit Lawn & Landscape'), 'summitlawnandlandscape');
  assert.equal(freeLabelFor('IA'), 'siteia');
  assert.equal(freeLabelFor('Book'), 'booksite');
  assert.match(labelProblem('ab'), /3 to 40/);
  assert.match(labelProblem('admin'), /not available/);
  assert.equal(labelProblem('summitlawn'), null);
  const dev = freeTargetFor('summitlawn', { SQL_SERVER: 'localhost,1433' });
  assert.deepEqual([dev.kind, dev.rootPath, dev.publicUrl, dev.address], ['folder', 'ai-summitlawn', 'http://127.0.0.1:5190/__site/ai-summitlawn', 'summitlawn.idasites.com']);
  const prod0 = freeTargetFor('summitlawn', { NODE_ENV: 'production', SQL_SERVER: 'prod.database.windows.net' });
  assert.match(prod0.problem, /not set up on this server/);
  const prod = freeTargetFor('summitlawn', { NODE_ENV: 'production', SQL_SERVER: 'prod', ARION_FREE_SITE_SFTP_HOST: 'h', ARION_FREE_SITE_SFTP_USER: 'u', ARION_FREE_SITE_SFTP_SECRET: 'kv:KEY', ARION_FREE_SITE_ROOT: '/home/u/domains/idasites.com/public_html/sites/{label}' });
  assert.deepEqual([prod.kind, prod.rootPath, prod.publicUrl], ['sftp', '/home/u/domains/idasites.com/public_html/sites/summitlawn', 'https://summitlawn.idasites.com/']);
  assert.match(freeTargetFor('x', { NODE_ENV: 'production', SQL_SERVER: 'p', ARION_FREE_SITE_SFTP_HOST: 'h', ARION_FREE_SITE_SFTP_USER: 'u', ARION_FREE_SITE_SFTP_SECRET: 'the-key-itself', ARION_FREE_SITE_ROOT: '/r' }).problem, /reference/);
});

/* ── Prefill and save-back (pure halves) ──────────────────────────────── */

test('step A is filled from the Business Profile and its basics; saving splits answers from basics and never wipes a list with an empty one', () => {
  const view = { profile: { industry: 'Lawn care', description: 'Family owned', services: [{ name: 'Mowing' }], licenses: 'Insured', socialLinks: [{ network: 'facebook', href: 'https://f.com/x' }] }, borrowed: { basics: { value: { businessName: 'Summit Lawn', primaryContactPhone: '515-555-0142', city: 'Des Moines' } }, businessHours: { value: { mon: { open: '08:00', close: '17:00', closed: false } } } } };
  const b = businessFromProfile(view);
  assert.deepEqual([b.name, b.industry, b.services, b.phone, b.address.city, b.licenses, b.social.length], ['Summit Lawn', 'Lawn care', ['Mowing'], '515-555-0142', 'Des Moines', 'Insured', 1]);
  const { fields, basics } = splitBusiness({ ...b, team: [], services: ['Mowing', 'Snow removal'] });
  assert.deepEqual(fields.services, [{ name: 'Mowing' }, { name: 'Snow removal' }]);
  assert.equal('team' in fields, false, 'an empty list is not an answer');
  assert.equal('phone' in fields, false, 'the phone lives in the basics');
  assert.equal(basics.primaryContactPhone, '515-555-0142');
  assert.deepEqual(basics.businessHours, view.borrowed.businessHours.value);
  assert.equal(hoursLine({ mon: { open: '08:00', close: '17:00' }, tue: { open: '08:00', close: '17:00' }, sat: { closed: true } }), 'Mon to Tue, 8am to 5pm');
});

test('step B: the Brand kit when it has a brand, suggested colors and fonts when not; saved back as a kit patch', () => {
  const kit = { colours: { primary: '#14532d', secondary: '#f59e0b', accent: '#f8faf5' }, fonts: { heading: 'Oswald', body: 'Inter', catalog: [] }, sources: { primary: 'tenant', heading_font: 'tenant' } };
  const b = brandFromKit(kit, {});
  assert.deepEqual([b.hasBrand, b.colors.primary, b.fonts.heading], [true, '#14532D', 'Oswald']);
  const none = brandFromKit({ colours: { primary: '#0F172A', secondary: '#475569', accent: '#334155' }, fonts: { heading: 'Inter', body: 'Inter' }, sources: { primary: 'default', heading_font: 'default' } }, { industry: 'Lawn care' });
  assert.deepEqual([none.hasBrand, none.colors.primary, none.suggested.because], [false, '#14532D', 'outdoor work']);
  assert.deepEqual(brandPatch({ colors: { primary: '#14532d', secondary: 'nope' }, fonts: { heading: 'Oswald' }, logoUrl: 'https://x/logo.png' }), { colours: { primary: '#14532D' }, fonts: { heading: 'Oswald' }, logo_url: 'https://x/logo.png' });
});

test('steps A-E: the build needs a name, a main color and a look; the type is static unless WordPress was picked', () => {
  const site = { arion_tier: 'pro' };
  assert.match(cleanInputs({}, site).problem, /business name/);
  assert.match(cleanInputs({ business: { name: 'Summit' } }, site).problem, /main color/);
  assert.match(cleanInputs({ business: { name: 'Summit' }, brand: { colors: { primary: '#14532d' } }, look: 'fancy' }, site).problem, /look/);
  const ok = cleanInputs({ business: { name: 'Summit', hours: { mon: { open: '08:00', close: '17:00' } }, address: { line1: '1 Main', city: 'Ankeny', state: 'IA' } }, brand: { colors: { primary: '#14532d' } }, look: 'bold', siteType: 'nonsense', pages: ['about', 'hack'] }, site).inputs;
  assert.deepEqual([ok.siteType, ok.look, ok.pages, ok.business.hoursLine, ok.business.address, ok.tier], ['static', 'bold', ['about'], 'Mon, 8am to 5pm', '1 Main, Ankeny, IA', 'pro']);
  assert.equal(cleanInputs({ business: { name: 'Summit' }, brand: { colors: { primary: '#14532d' } }, look: 'classic', siteType: 'wordpress' }, site).inputs.siteType, 'wordpress');
});

/* ── The routes (signup-session door), on fakes ───────────────────────── */

function routePool(state) {
  return {
    request() {
      const inputs = {};
      const r = {
        input(n, _t, v) { inputs[n] = v; return r; },
        async query(q) {
          state.queries.push({ q, inputs });
          if (/FROM arion\.signup_session/.test(q)) return { recordset: inputs.s === 'cs_test_ok' ? [{ tenant_id: TENANT, site_id: SITE_ID, email: 'owner@summitlawn.com' }] : [] };
          if (/SELECT \* FROM arion\.site WHERE tenant_id/.test(q)) return { recordset: [state.site] };
          if (/UPDATE arion\.site SET publish_mode/.test(q)) { state.site.publish_mode = inputs.m; return { recordset: [] }; }
          return { recordset: [] };
        },
      };
      return r;
    },
  };
}

async function withApp(fn) {
  const state = { queries: [], site: { site_id: SITE_ID, tenant_id: TENANT, arion_tier: 'pro', publish_mode: 'static', domain: '' }, builds: [], runs: [], published: [] };
  const saved = { ...buildDeps };
  const row = (x) => ({ build_id: '22222222-2222-2222-2222-222222222222', site_id: SITE_ID, tenant_id: TENANT, status: 'queued', path: 'self_serve', site_type: 'static', look: 'classic', steps_json: '[]', created_at: 'now', ...x });
  Object.assign(buildDeps, {
    getPool: async () => routePool(state),
    prefill: {
      readPrefill: async () => ({ business: { name: 'Summit Lawn', industry: 'Lawn care', kind: '' }, brand: { colors: { primary: '#14532D', secondary: '#F59E0B', accent: '#F8FAF5' } }, readProblems: [] }),
      saveBusiness: async () => {}, saveBrand: async () => {},
    },
    store: {
      latestBuild: async () => state.builds.at(-1) || null,
      getBuild: async () => state.builds.at(-1) || null,
      createBuild: async (_p, x) => { const b = row({ steps_json: JSON.stringify(x.steps), site_type: x.siteType, look: x.look, path: x.path }); state.builds.push(b); return b; },
      saveProgress: async (_p, _id, x) => { Object.assign(state.builds.at(-1), { status: x.status || state.builds.at(-1).status, steps_json: x.steps ? JSON.stringify(x.steps) : state.builds.at(-1).steps_json, preview_url: x.previewUrl || state.builds.at(-1).preview_url }); },
      stamp: async (_p, _id, _t, which) => { Object.assign(state.builds.at(-1), which === 'preview' ? { preview_published_at: 'now' } : which === 'tour' ? { tour_seen_at: 'now' } : { sent_to_client_at: 'now' }); return state.builds.at(-1); },
      viewOf: saved.store.viewOf,
    },
    runBuild: async (args) => { state.runs.push(args); return { ok: true }; },
    background: (fn) => fn(),
    publishSite: async (a) => { state.published.push(a); return { url: 'http://127.0.0.1:5190/__site/ai-summitlawn', files: a.files.size }; },
    domains: { ...Domains, orderFor: async () => null },
    // No plan answer on fakes (undecided): step B shows "make one here" locked.
    entitlements: async () => null,
    givenBusinessName: async () => state.givenName ?? 'Summit Lawn',
  });
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use('/onboarding/build', createWebsiteBuildRouter({ mode: 'session' }));
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}/onboarding/build`;
  try { await fn({ base, state }); } finally { Object.assign(buildDeps, saved); server.close(); }
}

const json = (r) => r.json();
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

const STEPS_AE = { session_id: 'cs_test_ok', business: { name: 'Summit Lawn', services: ['Weekly mowing', 'Snow removal'] }, brand: { colors: { primary: '#14532D' } }, look: 'classic', pages: ['home', 'services', 'about', 'contact'], siteType: 'static', address: { kind: 'free', label: 'summitlawn' } };

test('the signup session is the key: no session, no prefill', async () => {
  await withApp(async ({ base }) => {
    assert.equal((await fetch(`${base}/prefill`)).status, 400);
    assert.equal((await fetch(`${base}/prefill?session_id=cs_wrong`)).status, 404);
    const r = await fetch(`${base}/prefill?session_id=cs_test_ok`).then(json);
    assert.equal(r.data.business.name, 'Summit Lawn');
    assert.deepEqual(r.data.looks.map((l) => l.name), ['Classic', 'Bold', 'Modern', 'Minimal']);
    assert.equal(r.data.suggestedLook, 'classic');
    assert.equal(r.data.address.label, 'summitlawn');
    assert.match(r.data.address.domainRule, /Included/);
  });
});

test('start: the type is saved on the site at once, the build runs, a second start while one runs reuses it', async () => {
  await withApp(async ({ base, state }) => {
    state.site.publish_mode = 'static';
    const r = await post(`${base}/start`, { ...STEPS_AE, siteType: 'wordpress' });
    assert.equal(r.status, 202);
    const b = (await r.json()).data.build;
    assert.equal(state.site.publish_mode, 'wordpress');
    assert.equal(state.runs.length, 1);
    assert.equal(state.runs[0].inputs.siteType, 'wordpress');
    assert.ok(b.steps.some((s) => s.id === 'wordpress'));
    const again = await post(`${base}/start`, STEPS_AE).then(json);
    assert.equal(again.data.reused, true);
    assert.equal(state.runs.length, 1);
  });
});

test('start refuses a bought-domain address that was not bought, and a missing look', async () => {
  await withApp(async ({ base }) => {
    const r1 = await post(`${base}/start`, { ...STEPS_AE, address: { kind: 'buy', domain: 'summitlawn.com' } });
    assert.equal(r1.status, 409);
    const r2 = await post(`${base}/start`, { ...STEPS_AE, look: undefined });
    assert.equal(r2.status, 400);
  });
});

test('the preview: only a ready build publishes; then the last step is done and the preview stamped', async () => {
  await withApp(async ({ base, state }) => {
    await post(`${base}/start`, STEPS_AE);
    const files = { 'index.html': '<!doctype html><title>x</title>' };
    const early = await post(`${base}/publish-preview`, { session_id: 'cs_test_ok', buildId: state.builds[0].build_id, files });
    assert.equal(early.status, 409);
    state.builds[0].status = 'ready';
    const r = await post(`${base}/publish-preview`, { session_id: 'cs_test_ok', buildId: state.builds[0].build_id, files }).then(json);
    assert.equal(r.data.publish.url, 'http://127.0.0.1:5190/__site/ai-summitlawn');
    assert.equal(state.published[0].env, 'production');
    assert.equal(r.data.build.previewPublishedAt, 'now');
    const status = await fetch(`${base}/status?session_id=cs_test_ok`).then(json);
    assert.equal(status.data.build.steps.find((s) => s.id === 'publish').state, 'done');
  });
});

test('the preview refuses server code and host settings files before anything is published (hotfix 10 Nov 2026)', async () => {
  await withApp(async ({ base, state }) => {
    await post(`${base}/start`, STEPS_AE);
    state.builds[0].status = 'ready';
    for (const bad of ['x.php', 'blog/.htaccess', '.user.ini', 'web.config', 'shell.php.jpg']) {
      const r = await post(`${base}/publish-preview`, { session_id: 'cs_test_ok', buildId: state.builds[0].build_id, files: { 'index.html': '<!doctype html><title>x</title>', [bad]: 'x' } });
      assert.equal(r.status, 400, bad);
      assert.equal((await r.json()).error.code, 'FILE_NOT_ALLOWED', bad);
    }
    assert.equal(state.published.length, 0, 'nothing reached the publisher');
  });
});

test('ARION Free on the signup door: nothing is built or goes live until the email is verified; then a static site on the free address, up to 5 pages', async () => {
  await withApp(async ({ base, state }) => {
    Object.assign(state.site, { free_site: true, arion_tier: 'lite', free_address: 'summitlawn' });
    let verified = false;
    buildDeps.ownerSignInMade = async () => verified;
    const r1 = await post(`${base}/start`, { ...STEPS_AE, siteType: 'wordpress', pages: ['home', 'services', 'about', 'contact', 'reviews', 'service-area', 'blog'] });
    assert.equal(r1.status, 403);
    assert.equal((await r1.json()).error.code, 'EMAIL_NOT_VERIFIED');
    assert.equal(state.runs.length, 0);
    verified = true;
    const r2 = await post(`${base}/start`, { ...STEPS_AE, siteType: 'wordpress', pages: ['home', 'services', 'about', 'contact', 'service-area', 'blog'] });
    assert.equal(r2.status, 202);
    const inputs = state.runs[0].inputs;
    assert.deepEqual([inputs.siteType, inputs.address.kind, inputs.pageLimit], ['static', 'free', 5]);
    const b = (await r2.json()).data.build;
    assert.ok(b.steps.filter((s) => /^page:|^pages?:|Writing your/.test(s.id + ' ' + (s.label || ''))).length <= 5);
    state.builds[0].status = 'ready';
    verified = false;
    const p = await post(`${base}/publish-preview`, { session_id: 'cs_test_ok', buildId: state.builds[0].build_id, files: { 'index.html': '<!doctype html><title>x</title>' } });
    assert.equal(p.status, 403);
    assert.equal(state.published.length, 0);
  });
});

/* ── Ready (self-serve): the way into the portal and the ready email ─── */

test('a self-serve build that is ready: activation stored as a hash, the owner invited, ARION on, the ready email with the preview and no WordPress admin', async () => {
  const { finishSelfServe } = await import('../lib/websiteBuilder/buildReady.js');
  const queries = [];
  const pool = { request() { const inputs = {}; const r = { input(n, _t, v) { inputs[n] = v; return r; }, async query(q) { queries.push({ q, inputs }); return { recordset: [] }; } }; return r; } };
  const calls = [];
  const deps = {
    generateSetupToken: async () => 'raw-token-123',
    buildActivationUrl: async (a) => `https://portal.example/welcome?t=${a.setupToken}`,
    sendEmail: async (a) => { calls.push(['email', a]); return { ok: true }; },
    invite: async (a) => calls.push(['invite', a]),
    enableArion: async (t) => calls.push(['arion', t]),
  };
  const out = await finishSelfServe(pool, { site: { site_id: SITE_ID, tenant_id: TENANT }, email: 'owner@summitlawn.com', businessName: 'Summit Lawn', previewUrl: 'https://summitlawn.ia-dm.com/' }, deps);
  assert.deepEqual(out.problems, []);
  const upd = queries.find((x) => /UPDATE arion\.site SET/.test(x.q));
  assert.notEqual(upd.inputs.hash, 'raw-token-123', 'the token is kept as its hash');
  assert.equal(upd.inputs.hash.length, 64);
  assert.deepEqual(calls.map((c) => c[0]), ['invite', 'arion', 'email']);
  const mail = calls[2][1];
  assert.equal(mail.wpAdminUrl, null);
  assert.equal(mail.extraContext.preview_link, 'https://summitlawn.ia-dm.com/');
  assert.equal(mail.setupToken, 'raw-token-123');
  assert.equal(mail.templateKey, 'website_ready', 'the website-ready email');
  assert.equal(mail.extraContext.vars.welcome_link, 'https://portal.example/welcome?t=raw-token-123', 'Open my portal is the sign-in link');
});

test('a LUMEN without the website-ready template yet: the welcome email still goes, with the sign-in link', async () => {
  const { finishSelfServe } = await import('../lib/websiteBuilder/buildReady.js');
  const pool = { request() { const r = { input() { return r; }, async query() { return { recordset: [] }; } }; return r; } };
  const sent = [];
  const deps = {
    generateSetupToken: async () => 't', buildActivationUrl: async () => 'https://portal/welcome', invite: async () => {}, enableArion: async () => {},
    sendEmail: async (a) => { sent.push(a.templateKey || 'welcome'); return a.templateKey ? { ok: false, error: 'LUMEN-API 404: template not found' } : { ok: true }; },
  };
  const out = await finishSelfServe(pool, { site: { site_id: SITE_ID, tenant_id: TENANT }, email: 'o@x.com', businessName: 'S', previewUrl: 'https://x/' }, deps);
  assert.deepEqual(sent, ['website_ready', 'welcome']);
  assert.deepEqual(out.problems, []);
});

/* ── Tonight's walk: a bought domain is the website's host (Brandon 6 Nov) ── */

test('the registrant is IA\'s own WHOIS profile: per TLD, then the one setting, then the account\'s profile for the TLD', async () => {
  const { whoisFor } = await import('../lib/websiteBuilder/domainBuy.js');
  assert.equal(await whoisFor('com', { HOSTINGER_WHOIS_PROFILE_ID_COM: '11', HOSTINGER_WHOIS_PROFILE_ID: '22' }), 11);
  assert.equal(await whoisFor('com', { HOSTINGER_WHOIS_PROFILE_ID: '22' }), 22);
  assert.equal(await whoisFor('net', {}, async () => [{ id: 5, tld: 'com' }, { id: 7, tld: '.net' }]), 7);
  assert.equal(await whoisFor('io', {}, async () => ({ data: [{ id: 5, tld: 'com' }] })), 0);
});

test('a bought domain: a Hostinger website on IA\'s hosting order, the files in its folder over SFTP, https://<domain>/', async () => {
  const { setUpDomainHost, domainRoot } = await import('../lib/websiteBuilder/staticHost.js');
  const calls = [];
  const deps = {
    createWebsite: async (a) => { calls.push(['website', a]); return { ok: true, data: { username: 'u123' } }; },
    iaStaticHost: async () => ({ host: 'ssh.hostinger.example', port: 65002, username: 'u999', secretRef: 'kv:ARION-HOSTINGER-SSH-PRIVATE-KEY-PEM' }),
    upsertTarget: async (_p, t) => calls.push(['target', t]),
    setPublishMode: async (_p, _s, m) => calls.push(['mode', m]),
    ensureFormToken: async () => calls.push(['token']),
  };
  const env = { NODE_ENV: 'production', SQL_SERVER: 'prod.database.windows.net', HOSTINGER_DEFAULT_ORDER_ID: '42' };
  const out = await setUpDomainHost({}, { site_id: SITE_ID }, 'SummitLawn.com', { env }, deps);
  assert.deepEqual(out, { url: 'https://summitlawn.com/', address: 'summitlawn.com', note: 'summitlawn.com' });
  assert.deepEqual(calls[0], ['website', { domain: 'summitlawn.com', orderId: 42, datacenterCode: undefined }]);
  const t = calls.find((c) => c[0] === 'target')[1];
  assert.deepEqual([t.kind, t.host, t.port, t.username, t.secretRef, t.rootPath, t.publicUrl], ['sftp', 'ssh.hostinger.example', 65002, 'u123', 'kv:ARION-HOSTINGER-SSH-PRIVATE-KEY-PEM', domainRoot('u123', 'summitlawn.com'), 'https://summitlawn.com/']);
  assert.ok(calls.some((c) => c[0] === 'mode' && c[1] === 'static'));
  await assert.rejects(() => setUpDomainHost({}, { site_id: SITE_ID }, 'x.com', { env: { SQL_SERVER: 'localhost,1433', HOSTINGER_DEFAULT_ORDER_ID: '42' } }, deps), /development copy/);
  await assert.rejects(() => setUpDomainHost({}, { site_id: SITE_ID }, 'x.com', { env: { ...env, HOSTINGER_DEFAULT_ORDER_ID: '' } }, deps), /HOSTINGER_DEFAULT_ORDER_ID/);
});

test('connecting a bought domain makes it the host; an unpaid one waits', async () => {
  const pool = orderPool();
  const v = fakeVendor();
  await Domains.buyDomain(pool, { site: SITE('pro'), domain: 'summitlawn.com', env: {}, v, registrant: REG, createWhois, bill: { checkout: async () => ({ ok: true }) } });
  let hosted = null;
  const out = await Domains.connectDomain(pool, { site: SITE('pro'), domain: 'summitlawn.com', siteType: 'static', env: { ARION_STATIC_HOST_IP: '1.2.3.4' }, v, hostSetUp: async (_p, _s, d) => { hosted = d; return { url: `https://${d}/` }; } });
  assert.equal(hosted, 'summitlawn.com');
  assert.equal(out.url, 'https://summitlawn.com/');
  assert.equal(pool.orders[0].status, 'set_up');
  const wait = await Domains.connectDomain(orderPool(), { site: SITE('pro'), domain: 'other.com', siteType: 'static', env: {}, v });
  assert.match(wait.note, /waiting for its payment/);
});

/* ── The registrant is the client (Brandon 6 Nov 2026), and a domain picked again (found in the pane, 6 Nov) ── */

test('a client domain is registered to the business: an organization profile with the business name and address and the admin contact, made once per TLD', async () => {
  const pool = orderPool();
  whoisCalls.length = 0;
  const v = fakeVendor();
  const out = await Domains.buyDomain(pool, { site: SITE('pro'), domain: 'summitlawn.com', env: {}, v, registrant: REG, createWhois });
  assert.equal(out.order.status, 'bought');
  assert.equal(whoisCalls.length, 1);
  assert.deepEqual(whoisCalls[0], { tld: 'com', country: 'US', entity_type: 'organization', whois_details: { first_name: 'Pat', last_name: 'Rivers', email: 'pat@summitlawn.com', company_name: 'Summit Lawn LLC', address: '1 Main St', city: 'Ankeny', country_code: 'US', phone_cc: '1', phone_number: '5155550142', state_us: 'IA', zip_us: '50023' } });
  assert.equal(pool.orders[0].whois_profile_id, 4242);
  // The business's next .com reuses its profile.
  await Domains.buyDomain(pool, { site: SITE('pro'), domain: 'summitlawnpro.com', env: {}, v, registrant: REG, createWhois });
  assert.equal(whoisCalls.length, 1);
  assert.equal(v.bought.at(-1)[2], 4242);
});

test('a registration needs the address and phone: said in plain words, pointing at step 1, nothing bought', async () => {
  const pool = orderPool();
  const v = fakeVendor();
  const out = await Domains.buyDomain(pool, { site: SITE('pro'), domain: 'summitlawn.com', env: {}, v, registrant: { ...REG, address1: '', phone: '' }, createWhois });
  assert.equal(out.code, 'REGISTRANT_INCOMPLETE');
  assert.match(out.problem, /registered to your business, so the registry needs a phone number, a street address\. Add them in step 1/);
  assert.deepEqual(v.bought, []);
  assert.deepEqual(pool.orders, []);
});

test('the same domain picked again: the same business continues its order (even from another of its websites); another business is told it is taken; a failed order does not block a new try', async () => {
  const pool = orderPool();
  const v = fakeVendor();
  const first = await Domains.buyDomain(pool, { site: SITE('pro'), domain: 'summitlawnwalk.com', env: {}, v, registrant: REG, createWhois });
  const again = await Domains.buyDomain(pool, { site: { ...SITE('pro'), site_id: '33333333-3333-3333-3333-333333333333' }, domain: 'summitlawnwalk.com', env: {}, v, registrant: REG, createWhois });
  assert.equal(again.already, true);
  assert.equal(again.order.orderId, first.order.orderId);
  assert.equal(pool.orders[0].site_id, '33333333-3333-3333-3333-333333333333', 'the order follows the website it was picked on');
  assert.equal(v.bought.length, 1, 'bought once');
  const other = await Domains.buyDomain(pool, { site: { ...SITE('pro'), tenant_id: 'b0000002-0000-0000-0000-000000000002' }, domain: 'summitlawnwalk.com', env: {}, v, registrant: REG, createWhois });
  assert.deepEqual([other.code, other.problem], ['TAKEN', 'That domain is already taken. Try another.']);
  pool.orders[0].status = 'failed';
  const retry = await Domains.buyDomain(pool, { site: SITE('pro'), domain: 'summitlawnwalk.com', env: {}, v, registrant: REG, createWhois });
  assert.equal(retry.order.status, 'bought');
  assert.equal(pool.orders.length, 2);
});

test('the database never speaks on screen: a duplicate key from a race is "taken"; anything else is a plain sentence', async () => {
  const { plainError } = await import('../routes/websiteBuild.js');
  assert.match(plainError(new Error("Cannot insert duplicate key row in object 'arion.site_domain_order' with unique index 'UX_site_domain_order_domain'.")), /Something went wrong on our side/);
  assert.match(plainError(new Error('Invalid column name free_address.')), /Something went wrong/);
  assert.match(plainError(new Error('The duplicate key value is (summitlawnwalk.com).')), /Something went wrong/);
  assert.equal(plainError(new Error('Your website is not set up yet. Wait a moment and try again.')), 'Your website is not set up yet. Wait a moment and try again.');
  // A race past the live-order check: the index answers, the business hears "taken".
  const pool = orderPool();
  const racing = { ...pool, request: pool.request };
  pool.orders.push({ order_id: 'x', site_id: 'other', tenant_id: 'b0000002-0000-0000-0000-000000000002', domain: 'raced.com', status: 'pending' });
  const realLive = Domains.liveOrder;
  const out = await Domains.buyDomain({ request() { const r = racing.request(); const q = r.query.bind(r); r.query = async (sqlText) => (/WHERE domain = @d AND status IN/.test(sqlText) ? { recordset: [] } : q(sqlText)); return r; } }, { site: SITE('pro'), domain: 'raced.com', env: {}, v: fakeVendor(), registrant: REG, createWhois });
  assert.deepEqual([out.code, out.problem], ['TAKEN', 'That domain is already taken. Try another.']);
  assert.ok(realLive);
});

/* ── The ARION signup reaches arion (6 Nov 2026: only OLIVER's webhook is on IA's Stripe account) ── */

test('only an ARION signup sets up a website: a cart with ARION, a single ARION checkout; never another product, an add-on or usage purchase', async () => {
  const { isArionSignup, arionPlanFromMeta, arionMeta } = await import('../lib/arionSignup.js');
  assert.equal(isArionSignup({ ia_signup: '1', cart_products: 'oliver,arion', cart_tiers: 'arion:pro,oliver:lite' }), true);
  assert.equal(isArionSignup({ ia_signup: '1', signup_product: 'arion' }), true);
  assert.equal(isArionSignup({ product: 'arion' }), true);
  assert.equal(isArionSignup({ ia_signup: '1', ia_signup_cart: '1', cart_products: 'oliver,spark,stella' }), false);
  assert.equal(isArionSignup({ ia_usage_purchase: '1' }), false);
  assert.equal(isArionSignup({}), false, 'no product named is not ARION any more');
  assert.equal(arionPlanFromMeta({ cart_products: 'oliver,arion', cart_tiers: 'oliver:lite,arion:business' }), 'business');
  assert.equal(arionPlanFromMeta({ signup_product: 'arion', plan: 'Pro' }), 'pro');
  assert.equal(arionPlanFromMeta({ signup_product: 'oliver', plan: 'pro' }), null);
  assert.deepEqual([arionMeta({ cart_tiers: 'arion:pro' }).arion_plan, arionMeta({ cart_tiers: 'arion:pro' }).product], ['pro', 'arion']);
});

test('the arion webhook ignores a checkout without ARION (it used to treat any session without a product as ARION)', async () => {
  const { handleCheckoutCompleted } = await import('../routes/onboarding/webhook.js');
  const queries = [];
  const pool = { request() { const r = { input() { return r; }, async query(q) { queries.push(q); return { recordset: [] }; } }; return r; } };
  const out = await handleCheckoutCompleted(pool, { id: 'cs_test_x', metadata: { ia_signup: '1', cart_products: 'oliver,stella' }, customer_details: { email: 'a@b.com' } });
  assert.deepEqual(out, { ignored: true });
  assert.equal(queries.length, 0, 'nothing written');
});

test('POST /internal/website-build/signup: the platform token; a checkout without ARION is ignored; an ARION one runs the ARION path once with its plan', async () => {
  const { createWebsiteBuildInternalRouter, signupDeps } = await import('../routes/websiteBuild.js');
  process.env.PLATFORM_INTERNAL_TOKEN = 'internal-test-token';
  const runs = [];
  const savedHandle = signupDeps.handleCheckoutCompleted;
  const savedPool = buildDeps.getPool;
  signupDeps.handleCheckoutCompleted = async (_pool, s) => { runs.push(s); };
  buildDeps.getPool = async () => ({ request() { const r = { input() { return r; }, async query() { return { recordset: [{ tenant_id: TENANT, site_id: SITE_ID }] }; } }; return r; } });
  const app = express();
  app.use(express.json());
  app.use('/internal/website-build', createWebsiteBuildInternalRouter());
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  const url = `http://127.0.0.1:${server.address().port}/internal/website-build/signup`;
  const send = (body, token = 'internal-test-token') => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { 'x-internal-token': token } : {}) }, body: JSON.stringify(body) });
  try {
    assert.equal((await send({ session: { id: 'cs_live_1', metadata: { cart_products: 'arion' } } }, null)).status, 401);
    const other = await send({ session: { id: 'cs_live_2', metadata: { cart_products: 'oliver' } } }).then((r) => r.json());
    assert.deepEqual(other.data, { ignored: true });
    assert.equal(runs.length, 0);
    const ok = await send({ session: { id: 'cs_live_3', metadata: { ia_signup: '1', cart_products: 'arion', cart_tiers: 'arion:pro' }, customer: 'cus_1', subscription: 'sub_1', customer_details: { email: 'owner@summitlawn.com' } } }).then((r) => r.json());
    assert.deepEqual(ok.data, { ok: true, tenantId: TENANT, siteId: SITE_ID });
    assert.equal(runs.length, 1);
    assert.equal(runs[0].id, 'cs_live_3');
    assert.equal(runs[0].customer_details.email, 'owner@summitlawn.com');
    assert.equal((await send({ session: { id: 'not-a-session' } })).status, 400);
  } finally {
    signupDeps.handleCheckoutCompleted = savedHandle;
    buildDeps.getPool = savedPool;
    server.close();
  }
});

test('the welcome sender takes the template it is asked for (website_ready), else the path\'s', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../lib/welcomeEmail.js', import.meta.url), 'utf8');
  assert.match(src, /const templateKey = templateKeyOverride \|\| \(path === 'self_onboard'/);
  const { TEMPLATE_KEY_WEBSITE_READY } = await import('../lib/welcomeEmail.js');
  assert.equal(TEMPLATE_KEY_WEBSITE_READY, 'website_ready');
});

test("step A never shows the checkout person's own name as the business name (Brandon's walk, 6 Nov 2026)", async () => {
  await withApp(async ({ base, state }) => {
    state.givenName = ''; // payment seeded core.tenants with the person's name; no business name was ever given
    const r = await fetch(`${base}/prefill?session_id=cs_test_ok`).then(json);
    assert.equal(r.data.business.name, '', 'blank for the owner to type');
    state.givenName = 'Summit Lawn';
    const r2 = await fetch(`${base}/prefill?session_id=cs_test_ok`).then(json);
    assert.equal(r2.data.business.name, 'Summit Lawn', 'a real business name still fills in');
  });
});
