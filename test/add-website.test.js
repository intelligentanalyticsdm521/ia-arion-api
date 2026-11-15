// test/add-website.test.js - Add a website (MOCKUP_ADD_A_WEBSITE_2026-11-11, approved by Brandon 15 Nov 2026
// "Approve as shown"): the plan check and the money (lib/addWebsite/plan.js), "I already own one"
// (lib/addWebsite/ownedDomain.js), the route that makes a second Website Studio site (routes/arion/addWebsite.js),
// the build keeping the business's profile (routes/websiteBuild.js keepsProfile / connectedDomain), and IDA
// Basic's follow-up (lib/addWebsite/signupOutcome.js, followupCard). Real requests through the real /arion
// router, on a fake database; OLIVER, Hostinger and the profile are seams.
//
// Mutation-tested by hand on 15 Nov 2026 (each broke the named test, then was put back):
//   AW-M1 the Free refusal removed from addWebsiteOffer                     -> "the price per plan" + "Free: the card"
//   AW-M2 Business's included check `count < limit` made `count <= limit`   -> "Business: 3 included"
//   AW-M3 the exemption ignored (exempt treated as false)                   -> "Intelligent Analytics is never charged"
//   AW-M4 extraWebsiteCents reads Standard's price on every plan            -> "the price per plan"
//   AW-M5 unread units allowed past the plan's websites (heldUnits null -> 0) -> "fails closed"
//   AW-M6 the site row written with publish_mode N'wordpress'               -> "a second Website Studio site"
//   AW-M7 the charge skipped (buyExtraWebsite not called)                   -> "charges before it makes"
//   AW-M8 ownDomainPlan always 'set_up_now'                                 -> "I already own one: elsewhere"
//   AW-M9 OLIVER's price vs the catalog's check removed                     -> "a price OLIVER would charge that is not the catalog's"
//   AW-M10 keepsProfile always false                                        -> "an added website keeps the profile"
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import arionRouter from '../routes/arion.js';
import { addDeps, planTier, heldUnitsOf, isExempt, cleanAddBody, registrantFor, followupCard, cardShows } from '../routes/arion/addWebsite.js';
import { addWebsiteOffer, extraWebsitePrices, extraWebsiteCents, fromPriceLine, PLAN_WORDS } from '../lib/addWebsite/plan.js';
import { checkOwnedDomain, ownDomainPlan, portfolioHas, cleanDomain, nameserverSteps } from '../lib/addWebsite/ownedDomain.js';
import { withSiteOutcome, outcomeOf } from '../lib/addWebsite/signupOutcome.js';
import { forwardedHeaders, buyExtraWebsite, quoteExtraWebsite } from '../lib/addWebsite/billing.js';
import { connectedDomain, keepsProfile } from '../routes/websiteBuild.js';
import { HOUSE_AGENCY_TENANT_ID_DEFAULT } from '../lib/agency.js';

const T = '00000000-0000-0000-0000-0000000000a1';
const STUB_ENV = { ARION_HOSTINGER_DEV_STUB: '1', SERVICES_SQL_SERVER: 'localhost,1433', NODE_ENV: 'test', OLIVER_API_BASE_URL: 'http://oliver.test' };

/* ── the plan check and the money (pure) ─────────────────────────────────── */

test('the price per plan comes from the catalog: Standard $29.99, Pro $24.99, Business $19.99 (past its 3), Free never', () => {
  assert.deepEqual(extraWebsitePrices(), { standard: 2999, pro: 2499, business: 1999 });
  assert.deepEqual(['standard', 'pro', 'business', 'enterprise', 'lite'].map((t) => extraWebsiteCents(t)), [2999, 2499, 1999, 1999, null]);
  const at = (tier, n) => addWebsiteOffer({ tier, siteCount: n, heldUnits: 0 });
  assert.deepEqual([at('standard', 1).charge, at('standard', 1).monthlyCents, at('standard', 1).line], [true, 2999, '$29.99 a month']);
  assert.deepEqual([at('pro', 1).charge, at('pro', 1).monthlyCents, at('pro', 1).line], [true, 2499, '$24.99 a month']);
  assert.deepEqual([at('business', 3).charge, at('business', 3).monthlyCents, at('business', 3).line], [true, 1999, '$19.99 a month']);
  const free = at('lite', 1);
  assert.deepEqual([free.canAdd, free.code, free.charge], [false, 'FREE_PLAN', false]);
  assert.equal(fromPriceLine(), 'from $29.99 a month per extra site');
  // A plan without its own key pays price_cents (the catalog rule); a missing price is never guessed.
  assert.deepEqual(extraWebsitePrices({ limit_by_tier: { price_cents: 2999, units: 1 } }), { standard: 2999, pro: 2999, business: 2999 });
  assert.equal(addWebsiteOffer({ tier: 'pro', siteCount: 1, heldUnits: 0, prices: { standard: 2999, pro: null, business: 1999 } }).code, 'PRICE_UNREAD');
});

test('Business: 3 included ("Included (2 of 3)", "Included (3 of 3)"), the 4th is charged', () => {
  const b = (n) => addWebsiteOffer({ tier: 'business', siteCount: n, heldUnits: 0 });
  assert.deepEqual([b(1).charge, b(1).line, b(1).includedOf], [false, 'Included (2 of 3)', { n: 2, of: 3 }]);
  assert.deepEqual([b(2).charge, b(2).line], [false, 'Included (3 of 3)']);
  assert.deepEqual([b(3).charge, b(3).code], [true, 'CHARGE']);
  // A website already paid for and not used is used first.
  assert.deepEqual([addWebsiteOffer({ tier: 'business', siteCount: 3, heldUnits: 1 }).charge, addWebsiteOffer({ tier: 'business', siteCount: 3, heldUnits: 1 }).code], [false, 'ALREADY_PAID']);
  assert.equal(addWebsiteOffer({ tier: 'standard', siteCount: 0, heldUnits: 0 }).line, 'Included (1 of 1)');
});

test('Intelligent Analytics is never charged: Included, whatever its plan row says', () => {
  assert.equal(isExempt(HOUSE_AGENCY_TENANT_ID_DEFAULT, {}), true);
  assert.equal(isExempt(T, {}), false);
  for (const tier of ['standard', 'pro', 'business', null, 'lite']) {
    const o = addWebsiteOffer({ tier, siteCount: 5, exempt: true, heldUnits: null });
    assert.deepEqual([o.canAdd, o.charge, o.monthlyCents, o.line], [true, false, 0, 'Included'], `exempt on ${tier}`);
  }
});

test('fails closed on money: an unread plan, unread units past the plan, or no ARION refuses in plain words', () => {
  assert.deepEqual([addWebsiteOffer({ tier: null, siteCount: 1 }).code, addWebsiteOffer({ tier: null, siteCount: 1 }).words], ['PLAN_UNREAD', PLAN_WORDS.planUnread]);
  assert.equal(addWebsiteOffer({ tier: 'standard', siteCount: 1, heldUnits: null }).code, 'UNITS_UNREAD');
  // Units are not needed while the plan still includes one.
  assert.equal(addWebsiteOffer({ tier: 'business', siteCount: 1, heldUnits: null }).code, 'INCLUDED');
  assert.deepEqual(planTier({ ent: { products: { arion: { decided: true, owned: false } } }, tenantPlan: 'pro', siteTiers: [] }), { tier: null, owned: false });
  assert.deepEqual(planTier({ ent: { products: { arion: { decided: true, owned: true, tier: 'standard' } } }, tenantPlan: 'pro', siteTiers: ['business'] }), { tier: 'standard', owned: true }, 'the subscription wins');
  assert.deepEqual(planTier({ ent: null, tenantPlan: 'pro', siteTiers: ['lite'] }), { tier: 'pro', owned: null }, 'undecided: the plan rows, as /provision reads them');
  assert.deepEqual([heldUnitsOf(null), heldUnitsOf({ addon_units: { decided: true, units: {} } }), heldUnitsOf({ addon_units: { decided: true, units: { arion_extra_website: 2 } } })], [null, 0, 2]);
});

test('the steps answers are checked: who, the sister set-up, the brand name, the domain', () => {
  assert.match(cleanAddBody({}).problem, /step 1/);
  assert.match(cleanAddBody({ who: 'business' }).problem, /how the new business is set up/);
  assert.match(cleanAddBody({ who: 'brand', brand: { choice: 'new', name: '' } }).problem, /new name/);
  assert.match(cleanAddBody({ who: 'brand', brand: { choice: 'same' }, domain: { mode: 'own', domain: 'nope' } }).problem, /step 3/);
  const ok = cleanAddBody({ who: 'location', brand: { choice: 'same' }, domain: { mode: 'own', domain: 'https://www.GetIDA.ai/' }, about: { services: 'Consults, Repairs\nInstalls' } });
  assert.deepEqual([ok.clean.setup, ok.clean.domain.domain, ok.clean.about.services], ['here', 'getida.ai', ['Consults', 'Repairs', 'Installs']]);
  assert.deepEqual(registrantFor({ name: 'Briarwood', email: 'a@b.co', phone: '515', address: { line1: '1 Main', city: 'Ames', state: 'IA', postal: '50010' } }, { name: 'Dana Maple' }),
    { businessName: 'Briarwood', firstName: 'Dana', lastName: 'Maple', email: 'a@b.co', phone: '515', address1: '1 Main', city: 'Ames', state: 'IA', zip: '50010', country: 'US' });
});

/* ── "I already own one" ─────────────────────────────────────────────────── */

test('I already own one: in our account (getida.ai on the stand-in) is set up now, no steps', async () => {
  const r = await checkOwnedDomain('getida.ai', { env: STUB_ENV });
  assert.deepEqual([r.domain, r.inOurAccount, r.plan, r.steps.length, r.stubbed], ['getida.ai', true, 'set_up_now', 0, true]);
  assert.match(r.words, /already in your account with us/);
  // Real (not the stand-in): the portfolio answer decides first.
  const real = await checkOwnedDomain('mine.com', { env: {}, deps: { listDomains: async () => ({ data: [{ domain: 'mine.com' }] }), verifyNameservers: async () => { throw new Error('not asked'); } } });
  assert.deepEqual([real.inOurAccount, real.plan], [true, 'set_up_now']);
});

test('I already own one: elsewhere shows the nameserver steps; pointed to us already is set up now', async () => {
  const away = await checkOwnedDomain('briarwoodsleep.com', { env: STUB_ENV });
  assert.deepEqual([away.inOurAccount, away.pointsToUs, away.plan], [false, false, 'nameservers']);
  assert.deepEqual(away.steps, nameserverSteps('briarwoodsleep.com'));
  assert.match(away.steps[1], /ns1\.dns-parking\.com and ns2\.dns-parking\.com/);
  const pointed = await checkOwnedDomain('sleep-pointed.com', { env: STUB_ENV });
  assert.equal(pointed.plan, 'set_up_now');
  const real = await checkOwnedDomain('away.com', { env: {}, deps: { listDomains: async () => [], verifyNameservers: async () => ({ pointsToHostinger: false, nameservers: ['ns1.other.net'] }) } });
  assert.deepEqual([real.plan, real.current], ['nameservers', ['ns1.other.net']]);
  // A portfolio that cannot be read is not "ours": the nameservers decide.
  const unread = await checkOwnedDomain('x.com', { env: {}, deps: { listDomains: async () => null, verifyNameservers: async () => ({ pointsToHostinger: true }) } });
  assert.equal(unread.plan, 'set_up_now');
  assert.deepEqual([ownDomainPlan({ inOurAccount: true }), ownDomainPlan({ pointsToUs: true }), ownDomainPlan({ inOurAccount: false, pointsToUs: false })], ['set_up_now', 'set_up_now', 'nameservers']);
  assert.deepEqual([portfolioHas(null, 'a.com'), portfolioHas([{ domain: 'A.com' }], 'a.com')], [null, true]);
  assert.deepEqual([cleanDomain('http://WWW.Shop.co.uk/x'), cleanDomain('not a domain'), cleanDomain('')], ['shop.co.uk', null, null]);
  assert.match((await checkOwnedDomain('nope', { env: STUB_ENV })).problem, /not a domain name/);
});

/* ── the route: a second Website Studio site ─────────────────────────────── */

function fakePool({ plan = 'standard', sites = [{ site_id: 'S1', domain: 'first.com', arion_tier: 'standard' }], domainInUse = false, choice = null } = {}) {
  const log = [];
  const pool = {
    log,
    request() {
      const inputs = {};
      const rq = {
        input(n, _t, v) { inputs[n] = v === undefined ? _t : v; return rq; },
        async query(text) {
          log.push({ text, inputs: { ...inputs } });
          if (/FROM arion\.tenant/.test(text)) return { recordset: plan === null ? [] : [{ plan, primary_email: 'owner@x.co' }] };
          if (/SELECT site_id, domain, arion_tier/.test(text)) return { recordset: sites };
          if (/SELECT TOP 1 tenant_id FROM arion\.site WHERE LOWER\(domain\)/.test(text)) return { recordset: domainInUse ? [{ tenant_id: 'X' }] : [] };
          if (/SELECT TOP 1 \* FROM arion\.site_add_choice/.test(text)) return { recordset: choice ? [choice] : [] };
          return { recordset: [], rowsAffected: [1] };
        },
      };
      return rq;
    },
    transaction() { return { async begin() { log.push({ text: 'BEGIN' }); }, async commit() { log.push({ text: 'COMMIT' }); }, async rollback() { log.push({ text: 'ROLLBACK' }); } }; },
  };
  return pool;
}

const PROFILE = { business: { name: 'Briarwood Dental', industry: 'Dental', services: ['Cleanings'], targetAudience: 'Families', email: 'office@briarwood.test', phone: '5155550142', address: { line1: '1 Main St', city: 'Des Moines', state: 'IA', postal: '50309' } }, brand: { hasBrand: true, colors: { primary: '#123456' } } };
const QUOTE = (cents = 2999) => ({ price_cents: cents, due_now_cents: Math.round(cents * 0.6), monthly_after_cents: cents, proration_date: 1763200000, where: 'existing_subscription', mode: 'dry_run' });

function withDeps(o = {}) {
  const calls = { quote: 0, buy: [], host: [], bought: [], connected: [], events: [] };
  const pool = o.pool || fakePool(o);
  Object.assign(addDeps, {
    getPool: async () => pool,
    entitlements: async () => (o.ent === undefined ? { products: { arion: { decided: true, owned: true, tier: o.tier || 'standard' } }, addon_units: { decided: true, units: {} } } : o.ent),
    prefill: async () => PROFILE,
    billing: {
      quoteExtraWebsite: async () => { calls.quote += 1; return o.quote || { ok: true, quote: QUOTE(o.quoteCents) }; },
      buyExtraWebsite: async (_req, expected) => { calls.buy.push(expected); return o.buy || { ok: true, dryRun: true, subscriptionId: 'sub_a' }; },
    },
    domains: {
      checkDomains: async ({ query }) => ({ results: [{ domain: query, available: true, canBuy: true, included: !o.premium, price: o.premium ? '$34.99' : 'Included with your plan', clientYearlyCents: o.premium ? 3499 : 0 }] }),
      buyDomain: async (_p, a) => { calls.bought.push(a.domain); return { order: { domain: a.domain, status: 'bought' } }; },
      connectDomain: async (_p, a) => { calls.connected.push(a.domain); return { note: `${a.domain} connected (dev stand-in)`, url: 'http://127.0.0.1:5190/__site/x' }; },
    },
    checkOwnedDomain: (d, opts) => checkOwnedDomain(d, { ...opts, env: STUB_ENV }),
    setUpDomainHost: async (_p, site, d) => { calls.host.push({ site: site.site_id, d }); return { url: `http://127.0.0.1:5190/__site/ai-${d}`, note: `${d} (dev stand-in host)` }; },
    stubbed: () => true,
    firePlatformEvent: async (_tx, e) => { calls.events.push(e); },
    request: () => pool.request(),
    env: () => ({ ...STUB_ENV, ...(o.env || {}) }),
  });
  return { pool, calls };
}

function appFor(tenantId = T, role = 'admin') {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.tenant = { tenantId }; req.tenantRole = role; req.user = { name: 'Dana Maple', email: 'dana@briarwood.test' }; next(); });
  app.use('/arion', arionRouter);
  return app;
}

async function send(app, method, path, body) {
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  } finally { server.close(); }
}

const BODY = (o = {}) => ({ who: 'brand', brand: { choice: 'new', name: 'Briarwood Sleep', feel: 'Premium and calm' }, domain: { mode: 'new', domain: 'briarwoodsleep.com' }, about: { industry: 'Dental: sleep apnea care', area: 'Des Moines, Iowa', services: ['Sleep apnea consult'], audience: 'Adults who snore' }, expected: { proration_date: 1763200000, due_now_cents: 1799, monthly_after_cents: 2999 }, ...o });
const inserted = (pool) => pool.log.filter((q) => /INSERT INTO arion\.site\s*\(/.test(q.text));
const choiceRow = (pool) => pool.log.find((q) => /INSERT INTO arion\.site_add_choice/.test(q.text));

test('a second Website Studio site: publish_mode static (never wordpress), hosting static, its choice row, the domain bought and connected', async () => {
  const { pool, calls } = withDeps({ tier: 'standard' });
  const r = await send(appFor(), 'POST', '/arion/sites/add-website', BODY());
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const ins = inserted(pool);
  assert.equal(ins.length, 1);
  assert.match(ins[0].text, /N'static', SYSDATETIMEOFFSET\(\), SYSDATETIMEOFFSET\(\)\)/);
  assert.match(ins[0].text, /@raw,\s+SYSDATETIMEOFFSET\(\), N'active', 0, 0, 0, 0, N'static'/);
  assert.doesNotMatch(ins[0].text, /wordpress/i);
  assert.deepEqual([ins[0].inputs.domain, ins[0].inputs.mode, ins[0].inputs.tier], ['briarwoodsleep.com', 'purchase', 'standard']);
  const ch = choiceRow(pool);
  assert.deepEqual([ch.inputs.who, ch.inputs.setup, ch.inputs.brand, ch.inputs.name, ch.inputs.charged, ch.inputs.monthly, ch.inputs.ref], ['brand', 'here', 'new', 'Briarwood Sleep', 1, 2999, 'dry_run']);
  assert.deepEqual([calls.bought, calls.connected], [['briarwoodsleep.com'], ['briarwoodsleep.com']]);
  assert.deepEqual([r.body.data.domainState, r.body.data.charged, r.body.data.line], ['set_up', true, '$29.99 a month']);
  assert.equal(calls.events[0].payload.publish_mode, 'static');
  assert.ok(pool.log.some((q) => q.text === 'COMMIT'));
});

test('charges before it makes: a refused payment makes nothing; the numbers agreed to go to OLIVER', async () => {
  const { pool, calls } = withDeps({ tier: 'pro', quoteCents: 2499, buy: { ok: false, status: 402, code: 'payment_failed', message: 'Your card was not charged and nothing changed.' } });
  const r = await send(appFor(), 'POST', '/arion/sites/add-website', BODY({ expected: { proration_date: 1763200000, due_now_cents: 1499, monthly_after_cents: 2499 } }));
  assert.equal(r.status, 402);
  assert.equal(r.body.error.message, 'Your card was not charged and nothing changed.');
  assert.deepEqual(calls.buy, [{ proration_date: 1763200000, due_now_cents: 1499, monthly_after_cents: 2499 }]);
  assert.equal(inserted(pool).length, 0);
  assert.equal(choiceRow(pool), undefined);
});

test('Business with one website: included (2 of 3), OLIVER is never asked', async () => {
  const { pool, calls } = withDeps({ tier: 'business', sites: [{ site_id: 'S1', arion_tier: 'business' }] });
  const q = await send(appFor(), 'POST', '/arion/sites/add-website/quote', BODY());
  assert.equal(q.status, 200, JSON.stringify(q.body));
  assert.deepEqual(q.body.data.lines.map((l) => [l.label, l.amount]), [['Another website (Business)', 'Included (2 of 3)'], ['briarwoodsleep.com, first year', 'Included with your plan']]);
  assert.deepEqual([q.body.data.today.amount, q.body.data.note], ['$0.00', 'Charged to the card on file. The site build starts when payment clears.']);
  const r = await send(appFor(), 'POST', '/arion/sites/add-website', BODY({ expected: undefined }));
  assert.equal(r.status, 201);
  assert.deepEqual([calls.quote, calls.buy.length, choiceRow(pool).inputs.charged], [0, 0, 0]);
});

test('Intelligent Analytics is never charged: Included at Standard with sites over the limit, OLIVER never asked', async () => {
  const { pool, calls } = withDeps({ tier: 'standard', sites: [{ site_id: 'S1' }, { site_id: 'S2' }, { site_id: 'S3' }] });
  const r = await send(appFor(HOUSE_AGENCY_TENANT_ID_DEFAULT), 'POST', '/arion/sites/add-website', BODY({ domain: { mode: 'own', domain: 'getida.ai' }, expected: undefined }));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual([calls.quote, calls.buy.length, r.body.data.line, r.body.data.charged], [0, 0, 'Included', false]);
  assert.equal(inserted(pool).length, 1);
});

test('Free: the card, and nothing is made', async () => {
  const { pool } = withDeps({ tier: 'lite', ent: { products: { arion: { decided: true, owned: true, tier: 'lite' } }, addon_units: { decided: true, units: {} } } });
  const g = await send(appFor(), 'GET', '/arion/sites/add-website');
  assert.equal(g.status, 200);
  assert.deepEqual([g.body.data.offer.code, g.body.data.free.title, g.body.data.free.standardLine], ['FREE_PLAN', 'Another website is on paid plans', 'from $29.99 a month per extra site']);
  assert.equal(g.body.data.free.body, 'IDA Free includes one website on a free IDA address. Standard and up can add more websites, each with its own domain.');
  const r = await send(appFor(), 'POST', '/arion/sites/add-website', BODY());
  assert.equal(r.status, 402);
  assert.equal(inserted(pool).length, 0);
});

test('I already own one through the route: getida.ai in our account is set up at once; elsewhere waits for its nameservers', async () => {
  let w = withDeps({ tier: 'business', sites: [{ site_id: 'S1' }] });
  let r = await send(appFor(), 'POST', '/arion/sites/add-website', BODY({ domain: { mode: 'own', domain: 'getida.ai' } }));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual([w.calls.host.length, w.calls.host[0].d, r.body.data.domainState, w.calls.bought.length], [1, 'getida.ai', 'set_up', 0]);
  assert.equal(inserted(w.pool)[0].inputs.mode, 'byod');
  w = withDeps({ tier: 'business', sites: [{ site_id: 'S1' }] });
  r = await send(appFor(), 'POST', '/arion/sites/add-website', BODY({ domain: { mode: 'own', domain: 'briarwoodsleep.com' } }));
  assert.equal(r.status, 201);
  assert.deepEqual([w.calls.host.length, r.body.data.domainState], [0, 'waiting_nameservers']);
  assert.match(r.body.data.steps[1], /dns-parking\.com/);
  // The step 3 check says the same before anything is made.
  w = withDeps({ tier: 'business' });
  const d = await send(appFor(), 'POST', '/arion/sites/add-website/domain', { mode: 'own', domain: 'getida.ai' });
  assert.deepEqual([d.status, d.body.data.plan, d.body.data.inOurAccount], [200, 'set_up_now', true]);
  w = withDeps({ tier: 'business', domainInUse: true });
  const used = await send(appFor(), 'POST', '/arion/sites/add-website/domain', { mode: 'own', domain: 'getida.ai' });
  assert.deepEqual([used.status, used.body.error.code], [409, 'ALREADY_A_WEBSITE']);
});

test('the owned domain is finished once it points to us (check-domain)', async () => {
  const sid = '11111111-2222-4333-8444-555555555555';
  const w = withDeps({ choice: { site_id: sid, tenant_id: T, domain: 'sleep-pointed.com', domain_mode: 'own', domain_state: 'waiting_nameservers' } });
  const r = await send(appFor(), 'POST', `/arion/sites/add-website/${sid}/check-domain`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.data.domainState, w.calls.host[0].d], ['set_up', 'sleep-pointed.com']);
  const w2 = withDeps({ choice: { site_id: sid, tenant_id: T, domain: 'away.com', domain_mode: 'own', domain_state: 'waiting_nameservers' } });
  const r2 = await send(appFor(), 'POST', `/arion/sites/add-website/${sid}/check-domain`);
  assert.deepEqual([r2.body.data.domainState, w2.calls.host.length], ['waiting_nameservers', 0]);
  const other = withDeps({ choice: { site_id: sid, tenant_id: 'ffffffff-0000-0000-0000-000000000000', domain: 'x.com', domain_mode: 'own', domain_state: 'waiting_nameservers' } });
  assert.equal((await send(appFor(), 'POST', `/arion/sites/add-website/${sid}/check-domain`)).status, 404, 'another business\'s website');
  assert.equal(other.calls.host.length, 0);
});

test('a price OLIVER would charge that is not the catalog\'s is never sold; a premium domain is not offered; a user is not an admin', async () => {
  let w = withDeps({ tier: 'pro', quoteCents: 2999 });
  let r = await send(appFor(), 'POST', '/arion/sites/add-website/quote', BODY());
  assert.deepEqual([r.status, r.body.error.code], [503, 'PRICE_MISMATCH']);
  r = await send(appFor(), 'POST', '/arion/sites/add-website', BODY());
  assert.deepEqual([r.status, w.calls.buy.length, inserted(w.pool).length], [503, 0, 0]);
  w = withDeps({ tier: 'business', sites: [{ site_id: 'S1' }], premium: true });
  r = await send(appFor(), 'POST', '/arion/sites/add-website/quote', BODY());
  assert.deepEqual([r.status, r.body.error.code], [409, 'PREMIUM']);
  w = withDeps({ tier: 'business' });
  r = await send(appFor(T, 'user'), 'POST', '/arion/sites/add-website', BODY());
  assert.equal(r.status, 403);
  // OLIVER unreachable while a charge is due: refused, nothing made.
  w = withDeps({ tier: 'standard', quote: { ok: false, status: 503, code: 'billing_unreachable', message: 'We couldn\'t reach billing just now, so nothing was charged and nothing was made. Try again in a minute.' } });
  r = await send(appFor(), 'POST', '/arion/sites/add-website', BODY());
  assert.deepEqual([r.status, inserted(w.pool).length], [503, 0]);
});

test('"add-website" is never read as a site id', async () => {
  withDeps({ tier: 'business' });
  const r = await send(appFor(), 'GET', '/arion/sites/add-website');
  assert.equal(r.status, 200);
  assert.ok(r.body.data.offer, 'the plan answer, not a site lookup');
});

/* ── OLIVER's purchase: the person's own call ─────────────────────────────── */

test('billing: the sign-in and the business go with the call; a checkout answer (no card on file) is refused', async () => {
  assert.deepEqual(forwardedHeaders({ headers: { authorization: 'Bearer t', 'x-actas-mode': 'emergency', cookie: 'no' }, tenant: { tenantId: T } }), { 'content-type': 'application/json', authorization: 'Bearer t', 'x-tenant-key': T, 'x-actas-mode': 'emergency' });
  // The dev sign-in header passes through (OLIVER honors it only with DEV_AUTH on a dev host).
  assert.equal(forwardedHeaders({ headers: { 'x-dev-tenant': T }, tenant: { tenantId: T } })['x-dev-tenant'], T);
  const seen = [];
  const deps = (answer) => ({ base: () => 'http://oliver.test', fetch: async (url, init) => { seen.push({ url, body: JSON.parse(init.body) }); return { ok: true, status: 200, json: async () => answer }; } });
  const q = await quoteExtraWebsite({ headers: {} }, deps({ data: { quote: { ...QUOTE(), where: 'checkout' } } }));
  assert.deepEqual([q.ok, q.code], [false, 'no_subscription']);
  const missing = await buyExtraWebsite({ headers: {} }, {}, deps({}));
  assert.deepEqual([missing.ok, missing.code], [false, 'quote_missing']);
  const b = await buyExtraWebsite({ headers: {} }, { proration_date: 1, due_now_cents: 2, monthly_after_cents: 3 }, deps({ data: { action: 'update_subscription', dry_run: true, subscription_id: 'sub_a' } }));
  assert.deepEqual([b.ok, b.dryRun, b.subscriptionId], [true, true, 'sub_a']);
  assert.deepEqual(seen.at(-1), { url: 'http://oliver.test/addons/buy', body: { key: 'arion_extra_website', quantity: 1, proration_date: 1, expected: { due_now_cents: 2, monthly_after_cents: 3 } } });
  const down = await quoteExtraWebsite({ headers: {} }, { base: () => '', fetch: async () => { throw new Error('x'); } });
  assert.deepEqual([down.ok, down.code], [false, 'billing_unreachable']);
});

/* ── the build: an added website keeps the business's profile ─────────────── */

test('an added website keeps the profile (a location or brand of this business); a sister business\'s own first website writes its own', () => {
  assert.equal(keepsProfile({ setup: 'here' }), true);
  assert.equal(keepsProfile({ setup: 'sister' }), false);
  assert.equal(keepsProfile(null), false, 'a first website (no choice row) writes the profile as before');
  const site = { domain: 'getida.ai', publish_mode: 'static' };
  const target = { kind: 'folder', public_url: 'http://127.0.0.1:5190/__site/ai-getida-ai' };
  assert.equal(connectedDomain({ site, target, order: null }), null);
  assert.equal(connectedDomain({ site, target, order: null, choice: { domain_state: 'set_up', domain: 'getida.ai' } }).domain, 'getida.ai');
  assert.equal(connectedDomain({ site, target, order: null, choice: { domain_state: 'waiting_nameservers', domain: 'getida.ai' } }), null);
});

/* ── IDA Basic's follow-up ───────────────────────────────────────────────── */

test('IDA Basic: the card\'s words and buttons by setup; shown once live; Not now comes back after 30 days', () => {
  const here = followupCard({ site_id: 'S', site_name: 'Briarwood Sleep', setup: 'here', who: 'brand', followup_state: 'open' });
  assert.deepEqual(here.actions.map((a) => a.label), ['Create tag "Briarwood Sleep" and a list for it', 'Tag new website sign-ups automatically', 'Not now']);
  assert.equal(here.sentence, 'I saw you set up a second website for this business. Do you want to keep its contacts separate?');
  const sister = followupCard({ site_id: 'S', site_name: 'Briarwood Sleep', setup: 'sister', who: 'business', from_tenant_id: 'F', followup_state: 'open' });
  assert.deepEqual([sister.kind, sister.fromTenantId, sister.actions.map((a) => a.id)], ['sister', 'F', ['copy', 'empty', 'not_now']]);
  assert.equal(sister.sentence, 'I saw you set up a second website, Briarwood Sleep, as its own business. Do you want to keep its contacts separate?');
  const now = new Date('2026-12-20T00:00:00Z');
  assert.equal(cardShows({ build_status: 'running', followup_state: 'open' }, now), false, 'not before the site is live');
  assert.equal(cardShows({ build_status: 'ready', followup_state: 'open' }, now), true);
  assert.equal(cardShows({ build_status: 'ready', followup_state: 'not_now', followup_at: '2026-12-01T00:00:00Z' }, now), false);
  assert.equal(cardShows({ build_status: 'ready', followup_state: 'not_now', followup_at: '2026-11-01T00:00:00Z' }, now), true);
  assert.equal(cardShows({ build_status: 'ready', followup_state: 'done' }, now), false);
});

test('IDA Basic: the website\'s sign-up tag and list ride beside the form\'s own', () => {
  assert.equal(withSiteOutcome(null, null), null);
  assert.deepEqual(outcomeOf({ signup_tag: ' Briarwood Sleep ', signup_list_id: 12 }), { tags: ['Briarwood Sleep'], listId: 12 });
  assert.equal(outcomeOf({ signup_tag: null, signup_list_id: null }), null);
  const both = withSiteOutcome({ apply_tags: '["Lead"]', add_to_list_id: null, marketing_optin: 1, form_type: 'contact' }, { tags: ['Briarwood Sleep'], listId: 12 });
  assert.deepEqual([JSON.parse(both.apply_tags), both.add_to_list_id, both.marketing_optin, both.form_type], [['Lead', 'Briarwood Sleep'], 12, 1, 'contact']);
  const formList = withSiteOutcome({ apply_tags: '["Briarwood Sleep"]', add_to_list_id: 7 }, { tags: ['Briarwood Sleep'], listId: 12 });
  assert.deepEqual([JSON.parse(formList.apply_tags), formList.add_to_list_id], [['Briarwood Sleep'], 7], 'the tag once; the form\'s own list wins');
  assert.deepEqual(JSON.parse(withSiteOutcome({ unreadable: true }, { tags: ['T'], listId: null }).apply_tags), ['T']);
});

test('IDA Basic answers: only the card\'s own buttons; the tag is the website\'s name; a list must exist for "tag and list"', async () => {
  const sid = '11111111-2222-4333-8444-555555555555';
  const w = withDeps({ choice: { site_id: sid, tenant_id: T, site_name: 'Briarwood Sleep', setup: 'here' } });
  assert.equal((await send(appFor(), 'POST', `/arion/sites/add-website/followups/${sid}`, { answer: 'copy' })).status, 400);
  assert.equal((await send(appFor(), 'POST', `/arion/sites/add-website/followups/${sid}`, { answer: 'tag_and_list' })).status, 400);
  const ok = await send(appFor(), 'POST', `/arion/sites/add-website/followups/${sid}`, { answer: 'tag_and_list', listId: 42 });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const upd = w.pool.log.find((q) => /UPDATE arion\.site_add_choice\s+SET followup_state/.test(q.text));
  assert.deepEqual([upd.inputs.state, upd.inputs.answer, upd.inputs.tag, upd.inputs.list], ['done', 'tag_and_list', 'Briarwood Sleep', 42]);
});
