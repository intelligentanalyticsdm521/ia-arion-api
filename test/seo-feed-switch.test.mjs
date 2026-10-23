/**
 * The rank check switch (routes/arion/seoFeed.js), served for real over HTTP
 * behind the REAL SEO add-on gate (middleware/requireSeoAddon.js), with the
 * database, platform-api and the agency lookup stubbed:
 *   - GET /seo/feed/switch answers the switch, the next pull day and the plain
 *     sentence while the data feed account is not set up; the agency also sees
 *     this month's data bill and the cap, a client's own team does not;
 *   - PUT /seo/feed/switch flips it (the agency only) and records who flipped
 *     it, with the agency's name first when it acted for a client;
 *   - the gate names arion_seo_rankings for /feed and treats the PUT as a write;
 *   - routes/arion.js mounts the router after the gate.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createSeoFeedRouter, FEED_FEATURE, shapeSwitch } from '../routes/arion/seoFeed.js';
import { requireSeoAddon, seoFeatureFor } from '../middleware/requireSeoAddon.js';
import { entry, planSaying } from './helpers/feature-fakes.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TENANT = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const SITE = '11111111-2222-4333-8444-555555555555';
const USER = '99999999-8888-4777-8666-555555555555';
const NOW = new Date('2026-10-16T05:00:00Z');
const CONFIGURED = { DATAFORSEO_LOGIN: 'login@example.test', DATAFORSEO_PASSWORD: 'pw', DATAFORSEO_BASE: 'https://sandbox.dataforseo.com' };

function fakeRepo({ site = { site_id: SITE, tenant_id: TENANT, domain: 'rolling-shine.test', seo_addon_tier: 'growth', seo_feed_on: false, seo_feed_month_cap_usd: null, seo_feed_switched_at: null, seo_feed_switched_by: null }, monthUsd = 0.4321, lastPostedAt = null, history = [] } = {}) {
  const calls = [];
  const state = { site: { ...site } };
  return {
    calls,
    state,
    async site(t, s) { calls.push(['site', t, s]); return state.site; },
    async monthCost(s, now) { calls.push(['monthCost', s, now.toISOString()]); return monthUsd; },
    async lastPostedAt(t, s) { calls.push(['lastPostedAt', t, s]); return lastPostedAt; },
    async history(t, s, n) { calls.push(['history', t, s, n]); return history; },
    async setSwitch(t, s, on, by) {
      calls.push(['setSwitch', t, s, on, by]);
      const changed = !!state.site.seo_feed_on !== on;
      state.site = { ...state.site, seo_feed_on: on, seo_feed_switched_at: NOW, seo_feed_switched_by: by.byLabel };
      return { changed };
    },
  };
}

/** who: 'client' (the client's own team), 'agency' (the agency on its own site), 'agency_for_client'. */
async function serve(repo, { who = 'client', env = {}, rung = 'growth', plan = planSaying({ [FEED_FEATURE]: entry(true, { addon: 'seo', addon_min_tier: null, min_tier: null, needs: null }) }) } = {}) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.tenant = { tenantId: TENANT };
    req.platformUser = { userId: USER, email: 'pat@example.test', displayName: 'Pat Person' };
    req.isFounderActingOnClient = who === 'agency_for_client';
    next();
  });
  const agencyContext = (req, _res, next) => { req.agencyTenantId = who === 'agency' ? TENANT : 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'; req.isAgencyCaller = who === 'agency'; next(); };
  const seo = express.Router();
  seo.use('/seo', requireSeoAddon({ loadSite: async () => ({ seo_addon_tier: rung }), getEntitlements: plan }));
  seo.use('/seo/feed', createSeoFeedRouter({ repo, env, now: () => NOW, agencyContext, agencyName: async () => 'Bright Agency', log: { error: () => {} } }));
  app.use('/arion', seo);
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}/arion`;
  const call = async (method, p, body) => {
    const e = console.error; const w = console.warn; console.error = () => {}; console.warn = () => {};
    try {
      const r = await fetch(`${base}${p}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      return { status: r.status, json: await r.json() };
    } finally { console.error = e; console.warn = w; }
  };
  return { call, close: () => server.close() };
}

test('the gate names arion_seo_rankings for /feed; GET is a read and PUT a write', () => {
  assert.deepEqual(seoFeatureFor('/feed/switch', 'GET'), { key: 'arion_seo_rankings', intent: 'read' });
  assert.deepEqual(seoFeatureFor('/feed/switch', 'PUT'), { key: 'arion_seo_rankings', intent: 'write' });
});

test('GET while the data feed account is not set up: off, the plain sentence, no next pull day; a client\'s team sees no bill', async () => {
  const repo = fakeRepo();
  const s = await serve(repo, { who: 'client', env: {} });
  try {
    const r = await s.call('GET', `/seo/feed/switch?siteId=${SITE}`);
    assert.equal(r.status, 200);
    assert.equal(r.json.on, false);
    assert.equal(r.json.label, 'Checks are off for this website');
    assert.equal(r.json.paused, false);
    assert.equal(r.json.button, null, "a client's own team gets no button");
    assert.equal(r.json.configured, false);
    assert.equal(r.json.notConfiguredMessage, 'Rank checks are not switched on yet: the data feed account is not set up.');
    assert.equal(r.json.explained, 'Rank checks are not switched on yet: the data feed account is not set up.');
    assert.equal(r.json.nextPullDay, null);
    assert.equal(r.json.canSwitch, false);
    assert.equal(r.json.cadence, 'weekly');
    assert.equal('monthCostUsd' in r.json, false, 'the data bill is the agency\'s, never the client\'s');
    assert.equal('capUsd' in r.json, false);
    assert.ok(!repo.calls.some((c) => c[0] === 'monthCost'));
  } finally { s.close(); }
});

test('GET as the agency with the account set up and the switch on: this month\'s bill, the rung\'s cap, the next pull day', async () => {
  const repo = fakeRepo({ site: { site_id: SITE, tenant_id: TENANT, domain: 'rolling-shine.test', seo_addon_tier: 'growth', seo_feed_on: true, seo_feed_month_cap_usd: null, seo_feed_switched_at: new Date('2026-10-10T12:00:00Z'), seo_feed_switched_by: 'Pat Person' }, lastPostedAt: new Date('2026-10-12T04:13:20Z'), history: [{ kind: 'checks_bought', detail_plain: 'Bought 180 rank check(s) for rolling-shine.test (top 30) for $0.32.', checks: 180, usd: 0.324, by_label: null, happened_at: new Date('2026-10-12T04:14:00Z') }] });
  const s = await serve(repo, { who: 'agency', env: CONFIGURED });
  try {
    const r = await s.call('GET', `/seo/feed/switch?siteId=${SITE}`);
    assert.equal(r.status, 200);
    assert.equal(r.json.on, true);
    assert.equal(r.json.label, 'Checks are on with your plan');
    assert.equal(r.json.explained, "Rankings, AI mentions, the map grid, keyword data and backlinks are checked on your plan's schedule, inside its monthly limit.");
    assert.equal(r.json.button, 'Pause checks for this website');
    assert.equal(r.json.paused, false);
    assert.equal(r.json.configured, true);
    assert.equal(r.json.notConfiguredMessage, null);
    assert.equal(r.json.nextPullDay, '2026-10-19');
    assert.equal(r.json.monthCostUsd, 0.43);
    assert.equal(r.json.capUsd, 10.75);
    assert.equal(r.json.capSource, 'tier');
    assert.equal(r.json.canSwitch, true);
    assert.equal(r.json.switchedBy, 'Pat Person');
    assert.equal(r.json.history[0].kind, 'checks_bought');
    assert.equal(r.json.history[0].usd, 0.324);
    assert.doesNotMatch(JSON.stringify(r.json), /SE Ranking|DataForSEO|tenant/i, 'no vendor name and no "tenant" in what a screen reads');
  } finally { s.close(); }
});

test('PUT from a client\'s own team is refused and changes nothing', async () => {
  const repo = fakeRepo();
  const s = await serve(repo, { who: 'client', env: CONFIGURED });
  try {
    const r = await s.call('PUT', '/seo/feed/switch', { siteId: SITE, on: true });
    assert.equal(r.status, 403);
    assert.match(r.json.error.message, /Only your agency can pause or turn back on the checks/);
    assert.ok(!repo.calls.some((c) => c[0] === 'setSwitch'));
  } finally { s.close(); }
});

test('PUT by the agency acting for a client: switched on, recorded as "<agency> — <person>"', async () => {
  const repo = fakeRepo();
  const s = await serve(repo, { who: 'agency_for_client', env: CONFIGURED });
  try {
    const r = await s.call('PUT', '/seo/feed/switch', { siteId: SITE, on: true });
    assert.equal(r.status, 200);
    assert.equal(r.json.on, true);
    assert.equal(r.json.changed, true);
    const set = repo.calls.find((c) => c[0] === 'setSwitch');
    assert.equal(set[3], true);
    assert.equal(set[4].byUserId, USER);
    assert.equal(set[4].byLabel, 'Bright Agency — Pat Person');
    assert.equal(set[4].detail, 'Checks turned back on for rolling-shine.test by Bright Agency — Pat Person.');
    assert.equal(r.json.switchedBy, 'Bright Agency — Pat Person');
    const again = await s.call('PUT', '/seo/feed/switch', { siteId: SITE, on: true });
    assert.equal(again.json.changed, false, 'switching on what is on changes nothing');
    const off = await s.call('PUT', '/seo/feed/switch', { siteId: SITE, on: false });
    assert.equal(off.json.on, false);
    assert.match(repo.calls.filter((c) => c[0] === 'setSwitch').pop()[4].detail, /Checks paused for .* Nothing more is bought for it until they are turned back on\./);
  } finally { s.close(); }
});

test('PUT by the agency on its own site: the person\'s name alone; a bad body or a missing site is refused', async () => {
  const repo = fakeRepo();
  const s = await serve(repo, { who: 'agency', env: CONFIGURED });
  try {
    const r = await s.call('PUT', '/seo/feed/switch', { siteId: SITE, on: true });
    assert.equal(r.status, 200);
    assert.equal(repo.calls.find((c) => c[0] === 'setSwitch')[4].byLabel, 'Pat Person');
    assert.equal((await s.call('PUT', '/seo/feed/switch', { siteId: SITE, on: 'yes' })).status, 400);
    assert.equal((await s.call('PUT', '/seo/feed/switch', { on: true })).status, 400);
  } finally { s.close(); }
  const gone = fakeRepo();
  gone.site = async () => null;
  const s2 = await serve(gone, { who: 'agency', env: CONFIGURED });
  try {
    assert.equal((await s2.call('GET', `/seo/feed/switch?siteId=${SITE}`)).status, 404);
  } finally { s2.close(); }
});

test('a site without the SEO add-on never reaches the switch; a business whose plan leaves rankings out cannot flip it', async () => {
  const repo = fakeRepo();
  const s = await serve(repo, { who: 'agency', env: CONFIGURED, rung: null });
  try {
    const r = await s.call('PUT', '/seo/feed/switch', { siteId: SITE, on: true });
    assert.equal(r.status, 403);
    assert.equal(r.json.error.code, 'SEO_ADDON_REQUIRED');
    assert.equal(repo.calls.length, 0);
  } finally { s.close(); }
  const repo2 = fakeRepo();
  const s2 = await serve(repo2, { who: 'agency', env: CONFIGURED, plan: planSaying({ [FEED_FEATURE]: entry(false, { addon: 'seo', addon_min_tier: null, needs: 'the ARION SEO add-on' }) }) });
  try {
    const r = await s2.call('PUT', '/seo/feed/switch', { siteId: SITE, on: true });
    assert.equal(r.status, 403);
    assert.equal(r.json.error, 'feature_not_in_plan');
    assert.ok(!repo2.calls.some((c) => c[0] === 'setSwitch'));
  } finally { s2.close(); }
});

test('shapeSwitch: a site\'s own cap wins over the rung\'s default', () => {
  const body = shapeSwitch({ site: { site_id: SITE, seo_addon_tier: 'authority', seo_feed_on: 1, seo_feed_month_cap_usd: 3.5 }, configured: { ok: true }, lastPostedAt: null, history: [], canSeeBill: true, monthUsd: 1, now: NOW.getTime() });
  assert.equal(body.capUsd, 3.5);
  assert.equal(body.capSource, 'site');
  assert.equal(body.on, true);
});

test('routes/arion.js mounts the switch after the SEO gate', () => {
  const src = fs.readFileSync(path.join(ROOT, 'routes', 'arion.js'), 'utf8');
  const gate = src.indexOf("router.use('/seo', requireSeoAddon());");
  const mount = src.indexOf("router.use('/seo/feed', seoFeedRouter);");
  assert.ok(gate > 0 && mount > gate, 'mounted, and after the gate');
  assert.match(src, /import seoFeedRouter from '\.\/arion\/seoFeed\.js';/);
});

// ── On with the plan; the agency's switch is a stop switch (Brandon, 23 Oct 2026) ──

const onSite = (over = {}) => ({ site_id: SITE, tenant_id: TENANT, domain: 'rolling-shine.test', seo_addon_tier: 'growth', seo_feed_on: true, seo_feed_month_cap_usd: null, seo_feed_switched_at: null, seo_feed_switched_by: null, ...over });

test('on with the plan by default: no one switched it, the server says "Checks are on with your plan" and the agency\'s button pauses', async () => {
  const s = await serve(fakeRepo({ site: onSite() }), { who: 'agency', env: CONFIGURED });
  try {
    const r = await s.call('GET', `/seo/feed/switch?siteId=${SITE}`);
    assert.equal(r.json.on, true);
    assert.equal(r.json.paused, false);
    assert.equal(r.json.label, 'Checks are on with your plan');
    assert.equal(r.json.button, 'Pause checks for this website');
    assert.equal(r.json.switchedBy, null);
    assert.equal(typeof r.json.monthCostUsd, 'number', 'the agency still sees the bill line');
    assert.equal(r.json.capUsd, 10.75);
  } finally { s.close(); }
});

test('pause by hand, then turn back on: the pause is the server\'s words, and turning back on ends it', async () => {
  const repo = fakeRepo({ site: onSite() });
  const s = await serve(repo, { who: 'agency', env: CONFIGURED });
  try {
    const off = await s.call('PUT', '/seo/feed/switch', { siteId: SITE, on: false });
    assert.equal(off.json.on, false);
    assert.equal(off.json.paused, true);
    assert.equal(off.json.label, 'Checks are paused for this website');
    assert.equal(off.json.explained, 'Your agency paused the checks for this website. Nothing is checked or bought until they are turned back on.');
    assert.equal(off.json.button, 'Turn checks back on');
    assert.equal(off.json.nextPullDay, null);
    const back = await s.call('PUT', '/seo/feed/switch', { siteId: SITE, on: true });
    assert.equal(back.json.on, true);
    assert.equal(back.json.paused, false);
    assert.equal(back.json.button, 'Pause checks for this website');
  } finally { s.close(); }
});

test('shapeSwitch: a site with no SEO tier is never on, whatever the column says, and gets no button', () => {
  const body = shapeSwitch({ site: onSite({ seo_addon_tier: null, seo_feed_on: 1 }), configured: { ok: true }, lastPostedAt: null, history: [], canSeeBill: true, monthUsd: 0, now: NOW.getTime() });
  assert.equal(body.on, false);
  assert.equal(body.label, 'Checks come with an SEO plan');
  assert.equal(body.button, null);
  assert.equal(body.capUsd, 0, 'no tier, no cap: nothing can be bought');
});
