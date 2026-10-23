// test/location-coords.test.mjs - a business location's coordinates from its
// place id (lib/seoOwn/locationCoords.js), against a stateful fake database
// and the data feed's RECORDED answer (test/fixtures/dataforseo-business-info/
// sandbox-live.json: DataForSEO's sandbox, POST
// /v3/business_data/google/my_business_info/live, recorded 23 Oct 2026; the
// sandbox answers its sample listing whatever is asked). Pinned:
//   - the body: keyword "place_id:<id>", the country's location code, English
//   - only an item with the place id asked about counts
//   - a dry run claims, buys and writes nothing
//   - the cost row (purpose location_coords, $0.0054) is written before the
//     answer is used; a failed cost write means nothing is written
//   - coordinates a person set are never overwritten, even mid-lookup
//   - once per place id: a re-run buys nothing; a lookup with no answer is not
//     bought again unless --retry; a changed place id on the feed's own row is
//     looked up again
//   - the month cap; no SEO checks, no website, no place id: nothing bought
//   - the background hook does nothing without the feed account
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  coordsDecision, lookupBody, coordsFromAnswer, fillLocationCoords, queueLocationCoords, parseArgs, formatReport,
  COORDS_ENDPOINT, COORDS_PURPOSE,
} from '../lib/seoOwn/locationCoords.js';

const RECORDED = JSON.parse(readFileSync(new URL('./fixtures/dataforseo-business-info/sandbox-live.json', import.meta.url), 'utf8'));
const RECORDED_PLACE = RECORDED.tasks[0].result[0].items[0].place_id;
const FEED_ENV = Object.freeze({ DATAFORSEO_LOGIN: 'login', DATAFORSEO_PASSWORD: 'pw', DATAFORSEO_BASE: 'https://sandbox.dataforseo.com' });
const TENANT = '11111111-1111-4111-8111-111111111111';
const SITE = '22222222-2222-4222-8222-222222222222';
const LOC = '33333333-3333-4333-8333-333333333333';

function loc(over = {}) {
  return {
    location_id: LOC, tenant_id: TENANT, site_id: SITE, display_name: 'Example Plumbing', city: 'Springfield', country: 'US',
    place_id: RECORDED_PLACE, latitude: null, longitude: null, coords_source: null, coords_place_id: null,
    domain: 'exampleplumbing.com', seo_addon_tier: 'growth', seo_feed_on: 1, seo_feed_month_cap_usd: null, ...over,
  };
}

/** The recorded answer, its listing's place id changed to `placeId` when given. */
function answer(placeId = null) {
  const j = structuredClone(RECORDED);
  if (placeId) j.tasks[0].result[0].items[0].place_id = placeId;
  return j;
}

/** A database holding location rows; it runs the claim and write rules as the SQL says them. */
function fakeDb(rows, { installed = true } = {}) {
  const db = { rows: rows.map((r) => ({ ...r })), statements: [], writes: [] };
  const pool = {
    db,
    request() {
      const inputs = {};
      return {
        input(name, _type, value) { inputs[name] = value; return this; },
        async query(text) {
          db.statements.push(text);
          if (text.includes('coords:installed')) return { recordset: [{ ok: installed ? 1 : 0 }] };
          if (text.includes('coords:candidates')) {
            return { recordset: db.rows.filter((r) => r.place_id && (!inputs.tenantId || r.tenant_id === inputs.tenantId) && (!inputs.locationId || r.location_id === inputs.locationId)).map((r) => ({ ...r })) };
          }
          const r = db.rows.find((x) => x.location_id === inputs.id);
          const free = r && ((r.latitude == null && r.longitude == null) || r.coords_source === 'feed');
          if (text.includes('coords:claim')) {
            const ok = r && r.place_id === inputs.placeId && free
              && (r.coords_place_id == null || r.coords_place_id !== inputs.placeId || (inputs.retry === 1 && r.latitude == null && r.longitude == null));
            if (ok) { r.coords_place_id = inputs.placeId; db.writes.push('claim'); }
            return { rowsAffected: [ok ? 1 : 0] };
          }
          if (text.includes('coords:write')) {
            const ok = r && r.place_id === inputs.placeId && free;
            if (ok) Object.assign(r, { latitude: inputs.lat, longitude: inputs.lng, coords_source: 'feed', coords_place_id: inputs.placeId });
            if (ok) db.writes.push('write');
            return { rowsAffected: [ok ? 1 : 0] };
          }
          throw new Error(`unexpected query: ${text.slice(0, 80)}`);
        },
      };
    },
  };
  return pool;
}

function fakeFeed(reply = () => answer()) {
  const calls = [];
  return {
    calls,
    fetchImpl: async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) });
      const j = reply(calls.length);
      return { ok: true, status: 200, json: async () => j };
    },
  };
}

function deps(feed, over = {}) {
  const costs = [];
  const d = {
    env: FEED_ENV, fetchImpl: feed.fetchImpl, log: () => {}, monthCostUsd: async () => 0,
    recordCost: async (row) => { costs.push(row); return costs.length; }, ...over,
  };
  return { d, costs };
}

test('the body names the listing by its place id, with the country\'s location code and English', () => {
  assert.deepEqual(lookupBody(loc({ place_id: ' ChIJabc ' })), { keyword: 'place_id:ChIJabc', location_code: 2840, language_code: 'en' });
  assert.equal(lookupBody(loc({ country: null })).location_code, 2840, 'none recorded = US');
  assert.equal(lookupBody(loc({ country: 'ca' })).location_code, 2124);
});

test('the recorded answer gives the listing\'s coordinates for its own place id, and nothing for another', () => {
  const result = RECORDED.tasks[0].result[0];
  assert.deepEqual(coordsFromAnswer(result, RECORDED_PLACE), { lat: 41.097343, lng: -73.9934641 });
  assert.equal(coordsFromAnswer(result, 'ChIJsomewhereElse'), null);
  assert.equal(coordsFromAnswer({ items: [{ place_id: 'p', latitude: 0, longitude: 0 }] }, 'p'), null, 'zero, zero is no answer');
  assert.equal(coordsFromAnswer({ items: [{ place_id: 'p', latitude: 91, longitude: 1 }] }, 'p'), null);
  assert.equal(coordsFromAnswer(null, 'p'), null);
});

test('who is looked up: a person\'s coordinates never; the feed\'s again only when the place id changed', () => {
  const a = (over, o) => coordsDecision(loc(over), o).action;
  assert.equal(a({}), 'look_up');
  assert.equal(a({ place_id: null }), 'no_place_id');
  assert.equal(a({ latitude: 41.5, longitude: -93.6 }), 'set_by_hand', 'present before the source was kept');
  assert.equal(a({ latitude: 41.5, longitude: null, coords_source: null }), 'set_by_hand', 'even one of the two');
  assert.equal(a({ latitude: 41.5, longitude: -93.6, coords_source: 'by_hand', coords_place_id: 'old' }), 'set_by_hand');
  assert.equal(a({ latitude: 41.5, longitude: -93.6, coords_source: 'google' }), 'set_by_hand');
  assert.equal(a({ latitude: 41.5, longitude: -93.6, coords_source: 'feed', coords_place_id: RECORDED_PLACE }), 'already_filled');
  assert.equal(a({ latitude: 41.5, longitude: -93.6, coords_source: 'feed', coords_place_id: 'ChIJold' }), 'look_up', 'the place id changed');
  assert.equal(a({ coords_place_id: RECORDED_PLACE }), 'tried');
  assert.equal(a({ coords_place_id: RECORDED_PLACE }, { retry: true }), 'look_up');
  assert.equal(a({ site_id: null }), 'no_website');
  assert.equal(a({ seo_addon_tier: null }), 'no_seo');
  assert.equal(a({ seo_feed_on: 0 }), 'no_seo');
  assert.equal(a({ country: 'FR' }), 'country');
});

test('a dry run claims, buys and writes nothing, and says what it would spend', async () => {
  const pool = fakeDb([loc(), loc({ location_id: 'L2', latitude: 1, longitude: 2 })]);
  const feed = fakeFeed();
  const { d, costs } = deps(feed);
  const r = await fillLocationCoords(pool, { apply: false, deps: d });
  assert.equal(feed.calls.length, 0);
  assert.equal(costs.length, 0);
  assert.deepEqual(pool.db.writes, []);
  assert.deepEqual(r.rows.map((x) => x.action), ['would_look_up', 'set_by_hand']);
  assert.match(formatReport(r), /DRY RUN[\s\S]*would spend \$0\.0054/);
});

test('apply: one live lookup, its cost row first, then the coordinates; a re-run buys nothing', async () => {
  const pool = fakeDb([loc()]);
  const order = [];
  const feed = fakeFeed();
  const { d, costs } = deps(feed);
  d.recordCost = async (row) => { order.push('cost'); costs.push(row); return 1; };
  const wrapped = d.fetchImpl;
  d.fetchImpl = async (...args) => { order.push('fetch'); return wrapped(...args); };
  const r = await fillLocationCoords(pool, { apply: true, deps: d });
  assert.equal(feed.calls.length, 1);
  assert.equal(feed.calls[0].url, `https://sandbox.dataforseo.com${COORDS_ENDPOINT}`);
  assert.deepEqual(feed.calls[0].body, [{ keyword: `place_id:${RECORDED_PLACE}`, location_code: 2840, language_code: 'en' }]);
  assert.deepEqual(costs.map((c) => [c.purpose, c.usd, c.units, c.provider, c.siteId, c.tenantId]), [[COORDS_PURPOSE, 0.0054, 1, 'dataforseo', SITE, TENANT]], 'our price, never less than the provider\'s ($0 in the sandbox)');
  assert.deepEqual(order, ['fetch', 'cost']);
  assert.deepEqual(pool.db.writes, ['claim', 'write']);
  const row = pool.db.rows[0];
  assert.deepEqual([row.latitude, row.longitude, row.coords_source, row.coords_place_id], [41.097343, -73.9934641, 'feed', RECORDED_PLACE]);
  assert.equal(r.totals.filled, 1);
  assert.equal(r.totals.usd, 0.0054);
  // The database repeats the rule (a hand edit between the read and the write wins).
  const guard = /\(latitude IS NULL AND longitude IS NULL\) OR coords_source = N'feed'/;
  for (const tag of ['coords:claim', 'coords:write']) {
    const q = pool.db.statements.find((x) => x.includes(tag));
    assert.match(q, guard, `${tag} keeps a person's coordinates`);
    assert.match(q, /place_id = @placeId/, `${tag} is for the place id looked up`);
  }

  const again = await fillLocationCoords(pool, { apply: true, deps: d });
  assert.equal(feed.calls.length, 1, 'nothing bought twice');
  assert.equal(again.rows[0].action, 'already_filled');
});

test('a person who sets coordinates while the lookup is in flight keeps them', async () => {
  const pool = fakeDb([loc()]);
  const feed = fakeFeed(() => {
    Object.assign(pool.db.rows[0], { latitude: 41.6, longitude: -93.7, coords_source: 'by_hand' });
    return answer();
  });
  const { d } = deps(feed);
  const r = await fillLocationCoords(pool, { apply: true, deps: d });
  assert.equal(r.rows[0].action, 'kept');
  assert.deepEqual([pool.db.rows[0].latitude, pool.db.rows[0].coords_source], [41.6, 'by_hand']);
});

test('an answer for another place writes nothing, is not bought again, and --retry asks again', async () => {
  const pool = fakeDb([loc({ place_id: 'ChIJours' })]);
  const feed = fakeFeed();
  const { d, costs } = deps(feed);
  const r = await fillLocationCoords(pool, { apply: true, deps: d });
  assert.equal(r.rows[0].action, 'no_answer');
  assert.equal(costs.length, 1, 'it was bought, so it is recorded');
  assert.equal(pool.db.rows[0].latitude, null);
  const again = await fillLocationCoords(pool, { apply: true, deps: d });
  assert.equal(again.rows[0].action, 'tried');
  assert.equal(feed.calls.length, 1);
  const retry = await fillLocationCoords(pool, { apply: true, retry: true, deps: d });
  assert.equal(feed.calls.length, 2);
  assert.equal(retry.rows[0].action, 'no_answer');
});

test('the feed\'s own coordinates are looked up again when the place id changes', async () => {
  const pool = fakeDb([loc({ latitude: 40, longitude: -90, coords_source: 'feed', coords_place_id: 'ChIJold' })]);
  const feed = fakeFeed();
  const { d } = deps(feed);
  const r = await fillLocationCoords(pool, { apply: true, deps: d });
  assert.equal(r.rows[0].action, 'filled');
  assert.deepEqual([pool.db.rows[0].latitude, pool.db.rows[0].coords_place_id], [41.097343, RECORDED_PLACE]);
});

test('the month cap: a lookup that would pass it is not bought', async () => {
  const pool = fakeDb([loc({ seo_addon_tier: 'starter' })]);
  const feed = fakeFeed();
  const { d, costs } = deps(feed, { monthCostUsd: async () => 0.248 });
  const r = await fillLocationCoords(pool, { apply: true, deps: d });
  assert.equal(r.rows[0].action, 'cap');
  assert.equal(feed.calls.length, 0);
  assert.equal(costs.length, 0);
  assert.deepEqual(pool.db.writes, []);
});

test('a cost row that cannot be written means the answer is not used', async () => {
  const pool = fakeDb([loc()]);
  const feed = fakeFeed();
  const { d } = deps(feed, { recordCost: async () => { throw new Error('the database is busy'); } });
  const r = await fillLocationCoords(pool, { apply: true, deps: d });
  assert.equal(r.rows[0].action, 'failed');
  assert.match(r.rows[0].reason, /could not be recorded/);
  assert.equal(pool.db.rows[0].latitude, null);
});

test('a refused request records nothing; without the feed account nothing is bought', async () => {
  const pool = fakeDb([loc()]);
  const feed = fakeFeed(() => ({ status_code: 40200, status_message: 'Payment Required.' }));
  const { d, costs } = deps(feed);
  const r = await fillLocationCoords(pool, { apply: true, deps: d });
  assert.equal(r.rows[0].action, 'failed');
  assert.equal(costs.length, 0);

  const pool2 = fakeDb([loc()]);
  const feed2 = fakeFeed();
  const { d: d2 } = deps(feed2, { env: {} });
  const r2 = await fillLocationCoords(pool2, { apply: true, deps: d2 });
  assert.equal(r2.rows[0].action, 'not_configured');
  assert.equal(feed2.calls.length, 0);
  assert.deepEqual(pool2.db.writes, [], 'not even claimed');
});

test('without migration 098 nothing is done, and it says so', async () => {
  const pool = fakeDb([loc()], { installed: false });
  const r = await fillLocationCoords(pool, { apply: true, deps: deps(fakeFeed()).d });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'not_installed');
  assert.equal(pool.db.statements.length, 1);
});

test('the background hook: nothing at all without the feed account; with it, the business\'s locations are filled', async () => {
  const pool = fakeDb([loc()]);
  assert.equal(await queueLocationCoords(pool, TENANT, { env: {} }), null);
  assert.equal(pool.db.statements.length, 0, 'the database is not even read');
  const feed = fakeFeed();
  const { d } = deps(feed);
  const r = await queueLocationCoords(pool, TENANT, d);
  assert.equal(r.totals.filled, 1);
  assert.ok(pool.db.statements.some((q) => q.includes('coords:candidates')));
  assert.equal(await queueLocationCoords(pool, null, d), null);
});

test('the command line', () => {
  assert.deepEqual(parseArgs([]), { apply: false, retry: false, tenantId: null, locationId: null, help: false });
  assert.equal(parseArgs(['--apply', '--retry', '--tenant', TENANT]).tenantId, TENANT);
  assert.throws(() => parseArgs(['--location', 'x']), /needs an id/);
  assert.throws(() => parseArgs(['--force']), /unknown argument/);
});
