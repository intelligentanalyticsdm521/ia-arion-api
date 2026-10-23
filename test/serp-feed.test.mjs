/**
 * lib/serpFeed.js, the data feed adapter, against recorded DataForSEO answer
 * shapes (test/fixtures/dataforseo, written from the provider's public
 * documentation) behind a stubbed fetch. No network, no database.
 *
 *  - no account settings: feed_not_configured with the plain sentence and NO
 *    network call;
 *  - a check is bought with basic auth at the configured base, and its cost row
 *    is written BEFORE the task id is handed back (a cost row that cannot be
 *    written means the check is not used);
 *  - a refused task, an HTTP error or no answer: a plain error, nothing recorded;
 *  - reading back: in the queue -> pending; no results -> done with nothing;
 *    a finished Google, Bing and map check parse to position, landing page,
 *    results-page features and competitors;
 *  - prices from scope section 4.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  postSerpTask, getSerpTask, parseSerpResult, feedConfig, priceUsd, checkPriceUsd, unitsFor, locationFields,
  buildTaskBody, FEED_NOT_CONFIGURED_MESSAGE, FEED_PRICES_USD, sameSite, bareHost,
} from '../lib/serpFeed.js';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'dataforseo');
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(FIX, name), 'utf8'));
const ENV = { DATAFORSEO_LOGIN: 'login@example.test', DATAFORSEO_PASSWORD: 'pw-not-real', DATAFORSEO_BASE: 'https://sandbox.dataforseo.com' };
const TENANT = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const SITE = '11111111-2222-4333-8444-555555555555';
const SPEC = { engine: 'google_desktop', keyword: 'mobile detailing des moines', place: { name: 'Des Moines, Iowa, United States' }, depth: 30, tenantId: TENANT, siteId: SITE, tag: 'kw41' };

/** A fetch that answers from a list and records every call (and the order of events). */
function stubFetch(answers, events = []) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    events.push('fetch');
    const a = answers.shift();
    if (!a) throw new Error('no more answers');
    if (a.throws) throw a.throws;
    return { ok: (a.status || 200) < 400, status: a.status || 200, json: async () => a.body };
  };
  fn.calls = calls;
  return fn;
}

test('no account settings: feed_not_configured with the plain sentence, and no network call at all', async () => {
  for (const env of [{}, { DATAFORSEO_LOGIN: 'x' }, { DATAFORSEO_LOGIN: 'x', DATAFORSEO_PASSWORD: 'y' }, { DATAFORSEO_PASSWORD: 'y', DATAFORSEO_BASE: ENV.DATAFORSEO_BASE }]) {
    const fetchImpl = stubFetch([]);
    let recorded = 0;
    const r = await postSerpTask(SPEC, { env, fetchImpl, recordCost: async () => { recorded += 1; return 1; } });
    assert.deepEqual(r, { ok: false, code: 'feed_not_configured', message: 'Rank checks are not switched on yet: the data feed account is not set up.' });
    assert.equal(fetchImpl.calls.length, 0, 'nothing was sent');
    assert.equal(recorded, 0);
    const g = await getSerpTask('google_desktop', '10161413-1535-0066-0000-5c6a0d8b2f11', { env, fetchImpl });
    assert.equal(g.code, 'feed_not_configured');
    assert.equal(fetchImpl.calls.length, 0);
  }
  assert.equal(FEED_NOT_CONFIGURED_MESSAGE, 'Rank checks are not switched on yet: the data feed account is not set up.');
});

test('the base comes only from the settings: no address is written in the adapter, and a non-https base is refused', () => {
  const src = fs.readFileSync(path.join(FIX, '..', '..', '..', 'lib', 'serpFeed.js'), 'utf8');
  assert.doesNotMatch(src.replace(/^\s*\/\/.*$/gm, ''), /dataforseo\.com/i, 'no provider address in the code (comments aside)');
  assert.equal(feedConfig({ ...ENV, DATAFORSEO_BASE: 'http://sandbox.dataforseo.com' }).ok, false);
  assert.equal(feedConfig({ ...ENV, DATAFORSEO_BASE: 'https://sandbox.dataforseo.com/v3' }).ok, false);
  assert.equal(feedConfig(ENV).ok, true);
  assert.doesNotMatch(JSON.stringify(feedConfig({ ...ENV, DATAFORSEO_BASE: 'ftp://x' })), /pw-not-real/, 'the password is never in a message');
});

test('a check is bought at the configured base with basic auth, and the cost row is written BEFORE the task id is handed back', async () => {
  const events = [];
  const fetchImpl = stubFetch([{ body: fixture('task_post_created.json') }], events);
  const rows = [];
  const r = await postSerpTask(SPEC, {
    env: ENV, fetchImpl,
    recordCost: async (row) => { events.push('cost'); await new Promise((ok) => setTimeout(ok, 5)); rows.push(row); events.push('cost-written'); return 77; },
  });
  events.push('answer-used');
  assert.equal(r.ok, true);
  assert.equal(r.taskId, '10161413-1535-0066-0000-5c6a0d8b2f11');
  assert.equal(r.costId, 77);
  assert.deepEqual(events, ['fetch', 'cost', 'cost-written', 'answer-used']);
  const call = fetchImpl.calls[0];
  assert.equal(call.url, 'https://sandbox.dataforseo.com/v3/serp/google/organic/task_post');
  assert.equal(call.init.method, 'POST');
  assert.equal(call.init.headers.Authorization, `Basic ${Buffer.from('login@example.test:pw-not-real').toString('base64')}`);
  const body = JSON.parse(call.init.body);
  assert.deepEqual(body, [{ keyword: 'mobile detailing des moines', language_code: 'en', device: 'desktop', depth: 30, location_name: 'Des Moines,Iowa,United States', tag: 'kw41' }]);
  assert.deepEqual(rows, [{
    provider: 'dataforseo', endpoint: '/v3/serp/google/organic/task_post', purpose: 'rank', units: 3, usd: 0.0018,
    requestRef: '10161413-1535-0066-0000-5c6a0d8b2f11', tenantId: TENANT, siteId: SITE,
  }]);
});

test('a cost row that cannot be written: the bought check is not handed back (MUTATION: hand the task id back before recording -> red)', async () => {
  const fetchImpl = stubFetch([{ body: fixture('task_post_created.json') }]);
  const r = await postSerpTask(SPEC, { env: ENV, fetchImpl, recordCost: async () => { throw new Error('database unavailable'); } });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'cost_not_recorded');
  assert.equal(r.taskId, null);
  assert.match(r.message, /could not be recorded, so it will not be used/);
  await assert.rejects(postSerpTask(SPEC, { env: ENV, fetchImpl: stubFetch([]) }), /recordCost/, 'a caller without a cost writer cannot buy');
});

test('a refused task, an HTTP error, a refused request and no answer each answer a plain error and record nothing', async () => {
  const cases = [
    [{ body: fixture('task_post_refused.json') }, 'feed_task_refused', /did not take the check: Invalid Field: 'location_name'/],
    [{ status: 401, body: fixture('auth_failed.json') }, 'feed_http_error', /HTTP 401: You are not authorized/],
    [{ body: { ...fixture('auth_failed.json'), status_code: 40200, status_message: 'Payment Required.' } }, 'feed_refused', /refused the request: Payment Required/],
    [{ throws: new Error('ECONNRESET') }, 'feed_unreachable', /could not be reached \(ECONNRESET\)/],
  ];
  for (const [answer, code, words] of cases) {
    let recorded = 0;
    const r = await postSerpTask(SPEC, { env: ENV, fetchImpl: stubFetch([answer]), recordCost: async () => { recorded += 1; return 1; } });
    assert.equal(r.ok, false);
    assert.equal(r.code, code);
    assert.match(r.message, words);
    assert.equal(recorded, 0, `${code}: nothing recorded`);
  }
  const bad = await postSerpTask({ ...SPEC, depth: 100 }, { env: ENV, fetchImpl: stubFetch([]), recordCost: async () => 1 });
  assert.equal(bad.code, 'bad_request');
  assert.match(bad.message, /depth must be one of 10, 30/);
});

test('reading back: in the queue is pending, no results is done with nothing, a finished check carries its result; the read is a free GET', async () => {
  const f1 = stubFetch([{ body: fixture('task_get_in_queue.json') }]);
  assert.deepEqual(await getSerpTask('google_desktop', '10161413-1535-0066-0000-5c6a0d8b2f11', { env: ENV, fetchImpl: f1 }), { ok: true, state: 'pending' });
  assert.equal(f1.calls[0].url, 'https://sandbox.dataforseo.com/v3/serp/google/organic/task_get/advanced/10161413-1535-0066-0000-5c6a0d8b2f11');
  assert.equal(f1.calls[0].init.method, 'GET');
  assert.equal(f1.calls[0].init.body, undefined);
  const f2 = stubFetch([{ body: fixture('task_get_no_results.json') }]);
  assert.deepEqual(await getSerpTask('bing_desktop', '10161413-1535-0066-0000-5c6a0d8b2f19', { env: ENV, fetchImpl: f2 }), { ok: true, state: 'done', result: null });
  const f3 = stubFetch([{ body: fixture('task_get_google_maps.json') }]);
  const g = await getSerpTask('google_local', '10161413-1535-0066-0000-5c6a0d8b2f14', { env: ENV, fetchImpl: f3 });
  assert.equal(g.state, 'done');
  assert.equal(f3.calls[0].url, 'https://sandbox.dataforseo.com/v3/serp/google/maps/task_get/advanced/10161413-1535-0066-0000-5c6a0d8b2f14');
  assert.equal(g.result.items.length, 3);
  const f4 = stubFetch([]);
  assert.equal((await getSerpTask('google_desktop', '../../v3/user_data', { env: ENV, fetchImpl: f4 })).code, 'bad_request');
  assert.equal(f4.calls.length, 0);
});

test('a finished Google check: the site position is its place among the ordinary results, with the landing page, the page features and the competitors', () => {
  const result = fixture('task_get_google_organic.json').tasks[0].result[0];
  const p = parseSerpResult('google_desktop', result, { domain: 'rolling-shine.test', competitors: ['competitor-one.example', 'https://competitor-two.example/', 'not-there.example'] });
  assert.equal(p.position, 3);
  assert.equal(p.landingUrl, 'https://www.rolling-shine.test/services/mobile-detailing/');
  assert.deepEqual(p.serpFeatures.sort(), ['ai_overview', 'featured_snippet', 'local_pack', 'people_also_ask', 'related_searches']);
  assert.deepEqual(p.competitors, {
    'competitor-one.example': { position: 1, landingUrl: 'https://www.competitor-one.example/des-moines/' },
    'competitor-two.example': { position: 5, landingUrl: 'https://competitor-two.example/' },
    'not-there.example': { position: null, landingUrl: null },
  });
  assert.equal(p.itemsRead, 5);
});

test('a finished Bing check without the site: position null (not found within the depth read)', () => {
  const result = fixture('task_get_bing_organic.json').tasks[0].result[0];
  const p = parseSerpResult('bing_desktop', result, { domain: 'www.rolling-shine.test', competitors: ['competitor-two.example'] });
  assert.equal(p.position, null);
  assert.equal(p.landingUrl, null);
  assert.deepEqual(p.serpFeatures, ['video']);
  assert.equal(p.competitors['competitor-two.example'].position, 1);
  assert.equal(parseSerpResult('bing_desktop', null, { domain: 'a.test' }).position, null, 'no results at all');
});

test('a finished map check: the listing is matched by its Google place id, else by its website', () => {
  const result = fixture('task_get_google_maps.json').tasks[0].result[0];
  const byPlace = parseSerpResult('google_local', result, { domain: 'rolling-shine.test', placeId: 'ChIJrollingshine00000000', competitors: ['competitor-one.example'] });
  assert.equal(byPlace.position, 2);
  assert.equal(byPlace.landingUrl, null);
  assert.equal(byPlace.competitors['competitor-one.example'].position, 3);
  assert.equal(parseSerpResult('google_local', result, { domain: 'shineon.example' }).position, 1);
  assert.equal(parseSerpResult('google_local', result, { domain: 'rolling-shine.test' }).position, null, 'no website and no place id: not found');
});

test('prices are scope section 4: $0.0006 a page of ten, three pages for top 30, one map page; the AI page $0.0012', () => {
  assert.deepEqual({ ...FEED_PRICES_USD }, { serp_page: 0.0006, ai_page: 0.0012, maps_page: 0.0006, backlinks_request: 0.024, keyword_volume_task: 0.06, web_search_request: 0.024, business_info_live: 0.0054 });
  assert.equal(checkPriceUsd('google_desktop', 10), 0.0006);
  assert.equal(checkPriceUsd('bing_mobile', 30), 0.0018);
  assert.equal(checkPriceUsd('google_local', 30), 0.0006);
  assert.equal(unitsFor('google_mobile', 30), 3);
  assert.equal(priceUsd('ai_page', 5), 0.006);
  assert.throws(() => priceUsd('nothing', 1), /no price/);
});

test('places: the map takes coordinates, ordinary results take the place name or the country', () => {
  assert.deepEqual(locationFields('google_local', { coordinates: { lat: 41.5868, lng: -93.625 }, name: 'Des Moines, Iowa, United States' }), { location_coordinate: '41.5868,-93.625,15z' });
  assert.deepEqual(locationFields('google_desktop', { coordinates: { lat: 41.5868, lng: -93.625 }, name: 'Des Moines, Iowa, United States' }), { location_name: 'Des Moines,Iowa,United States' });
  assert.deepEqual(locationFields('bing_desktop', { code: 2840 }), { location_code: 2840 });
  assert.equal(locationFields('google_desktop', { coordinates: { lat: 41.5, lng: -93.6 } }), null, 'ordinary results never guess from coordinates alone');
  const local = buildTaskBody({ engine: 'google_local', keyword: 'mobile detailing', place: { coordinates: { lat: 41.5868, lng: -93.625 } }, depth: 30 });
  assert.equal(local.depth, 20);
  assert.equal(buildTaskBody({ ...SPEC, engine: 'google_mobile' }).os, 'android');
  assert.equal(bareHost('https://WWW.Example.com:443/x?y'), 'example.com');
  assert.equal(sameSite('blog.example.com', 'www.example.com'), true);
  assert.equal(sameSite('notexample.com', 'example.com'), false);
});
