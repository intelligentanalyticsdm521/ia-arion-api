// HH2 ARION paid ads: Google Ads client, nightly sync, Data Manager won-job conversions,
// Meta boost plan. Every call is answered by a recorded/mocked response; nothing leaves the box.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as g from '../lib/ads/googleAds.js';
import * as dm from '../lib/ads/dataManager.js';
import * as meta from '../lib/ads/metaAds.js';
import { runNightlyAdsSync } from '../lib/ads/adsSync.js';
import { createAdsTickRouter } from '../routes/internal/adsTick.js';

const ENV = { GOOGLE_ADS_CLIENT_ID: 'cid', GOOGLE_ADS_CLIENT_SECRET: 'sec', GOOGLE_ADS_REFRESH_TOKEN: 'rt', GOOGLE_ADS_MANAGER_CUSTOMER_ID: '111-222-3333' };

function recorder(answers) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const a = answers.find((x) => String(url).includes(x.match)) || { status: 404, body: { error: { message: 'no recording' } } };
    return { ok: (a.status || 200) < 300, status: a.status || 200, json: async () => a.body };
  };
  return { fetch, calls };
}

const SEARCH_STREAM = [{ results: [
  { segments: { date: '2026-11-08' }, campaign: { id: '987', name: 'Snow removal', status: 'ENABLED', advertisingChannelType: 'SEARCH' },
    metrics: { impressions: '1200', clicks: '48', costMicros: '61230000', conversions: 3, conversionsValue: 450.5 } },
  { segments: { date: 'bad' }, campaign: { id: '1' }, metrics: {} },
] }];

test('no config: every Google call fails closed with "not connected" and nothing is sent', async () => {
  const cfg = g.googleAdsConfig({});
  assert.equal(cfg.connected, false);
  assert.deepEqual(cfg.missing, ['GOOGLE_ADS_CLIENT_ID', 'GOOGLE_ADS_CLIENT_SECRET', 'GOOGLE_ADS_REFRESH_TOKEN', 'GOOGLE_ADS_MANAGER_CUSTOMER_ID']);
  const rec = recorder([]);
  const r = await g.search(cfg, '1234567890', 'SELECT', { fetch: rec.fetch });
  assert.equal(r.ok, false);
  assert.equal(r.reason, g.NOT_CONNECTED);
  const s = await runNightlyAdsSync({}, { env: {}, fetch: rec.fetch, accounts: async () => { throw new Error('must not read accounts'); } });
  assert.equal(s.connected, false);
  assert.equal(rec.calls.length, 0);
  const c = await dm.sendWonJobs(cfg, { customerId: '1234567890', conversionActionId: '5', jobs: [] }, { fetch: rec.fetch });
  assert.equal(c.reason, g.NOT_CONNECTED);
});

test('calls carry login-customer-id (the manager) and never a developer token', async () => {
  const cfg = g.googleAdsConfig(ENV);
  assert.equal(cfg.managerId, '1112223333');
  assert.equal(cfg.version, 'v26');
  const rec = recorder([{ match: 'oauth2.googleapis.com/token', body: { access_token: 'AT' } }, { match: 'googleAds:searchStream', body: SEARCH_STREAM }]);
  const r = await g.search(cfg, '444-555-6666', g.resultsQuery('2026-11-07', '2026-11-09'), { fetch: rec.fetch });
  assert.equal(r.ok, true);
  const call = rec.calls[1];
  assert.equal(call.url, 'https://googleads.googleapis.com/v26/customers/4445556666/googleAds:searchStream');
  assert.equal(call.init.headers['login-customer-id'], '1112223333');
  assert.equal(call.init.headers.authorization, 'Bearer AT');
  assert.equal(Object.keys(call.init.headers).some((h) => /developer-token/i.test(h)), false, 'tokens were sunset 9 Sep 2026');
  assert.match(JSON.parse(call.init.body).query, /segments\.date BETWEEN '2026-11-07' AND '2026-11-09'/);
});

test('results rows: micros become cents, bad rows are dropped', () => {
  const rows = g.resultRows(SEARCH_STREAM[0].results, { tenantId: 't', siteId: null, customerId: '4445556666' });
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], { tenantId: 't', siteId: null, customerId: '4445556666', reportDate: '2026-11-08', campaignId: '987', campaignName: 'Snow removal', campaignStatus: 'ENABLED', channelType: 'SEARCH', impressions: 1200, clicks: 48, costCents: 6123, conversions: 3, conversionValueCents: 45050 });
  assert.deepEqual(g.nightlyWindow(new Date('2026-11-10T08:00:00Z')), { from: '2026-11-07', to: '2026-11-09' });
  assert.throws(() => g.resultsQuery("2026-11-01' OR 1=1 --", '2026-11-02'));
});

test('nightly sync writes each business with its own tenant and survives one failure', async () => {
  const saved = [];
  const marks = [];
  const fetch = async (url, init) => {
    if (String(url).includes('token')) return { ok: true, status: 200, json: async () => ({ access_token: 'AT' }) };
    const q = JSON.parse(init.body).query;
    if (String(url).includes('/customers/9999999999/')) return { ok: false, status: 403, json: async () => ({ error: { message: 'USER_PERMISSION_DENIED' } }) };
    if (q.includes('local_services_lead')) return { ok: true, status: 200, json: async () => [{ results: [{ localServicesLead: { leadType: 'PHONE_CALL', creationDateTime: '2026-11-08 10:01:00', leadCharged: true } }] }] };
    return { ok: true, status: 200, json: async () => SEARCH_STREAM };
  };
  const out = await runNightlyAdsSync({}, {
    env: ENV, fetch, now: () => Date.parse('2026-11-10T08:00:00Z'),
    accounts: async () => [{ tenantId: 'aaaa', siteId: null, customerId: '4445556666' }, { tenantId: 'bbbb', siteId: null, customerId: '9999999999' }],
    saveResults: async (_p, rows) => { saved.push(...rows); return rows.length; },
    saveLocalServices: async (_p, a, rows) => rows.length,
    markSync: async (_p, a, err) => { marks.push([a.tenantId, err]); },
  });
  assert.equal(out.rows, 1);
  assert.equal(out.lsaRows, 1);
  assert.deepEqual(saved.map((r) => r.tenantId), ['aaaa']);
  assert.equal(out.failed.length, 1);
  assert.equal(out.failed[0].tenantId, 'bbbb');
  assert.deepEqual(marks, [['aaaa', null], ['bbbb', 'USER_PERMISSION_DENIED']]);
  assert.deepEqual(out.wonJobs, { sent: 0, held: 0, stayedHome: 0 }, 'no conversion action on these accounts: no won jobs read');
});

test('Local Services rows are counts only, no consumer details', () => {
  const rows = g.localServicesRows([
    { localServicesLead: { leadType: 'PHONE_CALL', creationDateTime: '2026-11-08 10:00:00', leadCharged: true, contactDetails: { phoneNumber: '+15555550100' } } },
    { localServicesLead: { leadType: 'PHONE_CALL', creationDateTime: '2026-11-08 11:00:00', leadCharged: false } },
    { localServicesLead: { leadType: 'MESSAGE', creationDateTime: '2026-11-09 09:00:00' } },
  ]);
  assert.deepEqual(rows, [{ reportDate: '2026-11-08', leadType: 'PHONE_CALL', leads: 2, charged: 1 }, { reportDate: '2026-11-09', leadType: 'MESSAGE', leads: 1, charged: 0 }]);
  assert.doesNotMatch(JSON.stringify(rows), /5555550100/);
});

test('linking: the manager invites with status PENDING', async () => {
  assert.deepEqual(g.linkInvitation('444-555-6666'), { operation: { create: { clientCustomer: 'customers/4445556666', status: 'PENDING' } } });
  assert.match(g.linkInvitation('12').error, /10 digits/);
  const rec = recorder([{ match: 'token', body: { access_token: 'AT' } }, { match: 'customerClientLinks:mutate', body: { result: { resourceName: 'customers/1112223333/customerClientLinks/4445556666~77' } } }]);
  const r = await g.inviteClient(g.googleAdsConfig(ENV), '4445556666', { fetch: rec.fetch });
  assert.deepEqual(r, { ok: true, resourceName: 'customers/1112223333/customerClientLinks/4445556666~77', managerLinkId: '77' });
});

test('Search campaign: created PAUSED, budget in micros, never above the cap, no cap no campaign', () => {
  const ops = g.searchCampaignOps('4445556666', { name: 'Snow removal', dailyBudgetCents: 2700, maxDailyBudgetCents: 3000 });
  assert.equal(ops.mutateOperations[0].campaignBudgetOperation.create.amountMicros, '27000000');
  assert.equal(ops.mutateOperations[1].campaignOperation.create.status, 'PAUSED');
  assert.equal(ops.mutateOperations[1].campaignOperation.create.advertisingChannelType, 'SEARCH');
  assert.match(g.searchCampaignOps('4445556666', { name: 'x', dailyBudgetCents: 3100, maxDailyBudgetCents: 3000 }).error, /more than your daily cap/);
  assert.match(g.searchCampaignOps('4445556666', { name: 'x', dailyBudgetCents: 3100 }).error, /no daily budget cap/);
  assert.deepEqual(g.campaignStatusOps('4445556666', '987', 'PAUSED'), { operations: [{ update: { resourceName: 'customers/4445556666/campaigns/987', status: 'PAUSED' }, updateMask: 'status' }] });
  assert.match(g.campaignStatusOps('4445556666', '987', 'REMOVED').error, /paused or started/);
  assert.match(g.budgetOps('4445556666', '5', 5000, 3000).error, /between \$1 and your cap/);
});

test('won jobs: hashed identifiers, consent required, sent once per invoice, Data Manager endpoint', async () => {
  const jobs = [
    { transactionId: 'inv-1', valueCents: 125000, currency: 'USD', wonAt: '2026-11-08T15:00:00Z', email: ' Ann@Example.com ', phone: '(555) 555-0100', consent: { adUserData: 'CONSENT_GRANTED', adPersonalization: 'CONSENT_DENIED' } },
    { transactionId: 'inv-1', valueCents: 1, wonAt: '2026-11-08T15:00:00Z', gclid: 'abcdefghijkl', consent: { adUserData: 'CONSENT_GRANTED', adPersonalization: 'CONSENT_GRANTED' } },
    { transactionId: 'inv-2', valueCents: 5000, wonAt: '2026-11-08T15:00:00Z', email: 'b@example.com' },
    { transactionId: 'inv-3', valueCents: 5000, wonAt: '2026-11-08T15:00:00Z', consent: { adUserData: 'CONSENT_GRANTED', adPersonalization: 'CONSENT_GRANTED' } },
    { transactionId: 'inv-4', valueCents: 7000, wonAt: '2026-11-08T15:00:00Z', gclid: 'Cj0KCQabc-123', email: 'c@example.com', consent: { adUserData: 'CONSENT_DENIED', adPersonalization: 'CONSENT_DENIED' } },
  ];
  const { events, held } = dm.wonJobEvents(jobs);
  assert.deepEqual(events.map((e) => e.transactionId), ['inv-1', 'inv-4']);
  assert.equal(events[0].userData.userIdentifiers[0].emailAddress, dm.hashEmail('ann@example.com'));
  assert.equal(events[0].userData.userIdentifiers[1].phoneNumber, dm.hashPhone('+15555550100'));
  assert.doesNotMatch(JSON.stringify(events), /ann@example|555-0100/i, 'no clear-text identifiers leave');
  assert.equal(events[1].userData, undefined, 'denied consent: the email is not sent, only the click id');
  assert.deepEqual(held, [{ transactionId: 'inv-2', reason: 'no consent on record' }, { transactionId: 'inv-3', reason: 'no click id and no email or phone' }]);
  const rec = recorder([{ match: 'token', body: { access_token: 'AT' } }, { match: 'datamanager.googleapis.com/v1/events:ingest', body: {} }]);
  const r = await dm.sendWonJobs(g.googleAdsConfig(ENV), { customerId: '4445556666', conversionActionId: '123', jobs, validateOnly: true }, { fetch: rec.fetch });
  assert.equal(r.ok, true);
  assert.equal(r.sent, 2);
  const body = JSON.parse(rec.calls[1].init.body);
  assert.deepEqual(body.destinations[0], { operatingAccount: { accountType: 'GOOGLE_ADS', accountId: '4445556666' }, loginAccount: { accountType: 'GOOGLE_ADS', accountId: '1112223333' }, productDestinationId: '123' });
  assert.equal(body.encoding, 'HEX');
  assert.equal(body.validateOnly, true);
  assert.match(dm.ingestBodies({ customerId: '4445556666', managerId: '1112223333', conversionActionId: '', events }).error, /no conversion action/);
});

test('Meta: boost plan is four PAUSED steps from the post, capped; token in a header, never the URL', async () => {
  const plan = meta.boostPlan('act_123456', { pageId: '111', postId: '111_222', dailyBudgetCents: 1000, maxDailyBudgetCents: 2000, days: 7, name: 'Fall cleanup' });
  assert.deepEqual(plan.steps.map((s) => s.key), ['campaign', 'adset', 'creative', 'ad']);
  assert.equal(plan.steps[2].params.object_story_id, '111_222');
  assert.ok(plan.steps.filter((s) => s.params.status).every((s) => s.params.status === 'PAUSED'));
  assert.match(meta.boostPlan('act_123456', { pageId: '111', postId: '222', dailyBudgetCents: 3000, maxDailyBudgetCents: 2000, days: 7 }).error, /cap/);
  assert.match(meta.boostPlan('act_123456', { pageId: '111', postId: '222', dailyBudgetCents: 1000, days: 7 }).error, /no daily budget cap/);
  const calls = [];
  let n = 0;
  const fetch = async (url, init) => { calls.push({ url, init }); n += 1; return { ok: true, status: 200, json: async () => ({ id: String(900 + n) }) }; };
  const r = await meta.boostPost(meta.metaAdsConfig({}), { adAccountId: '123456', token: 'SECRET', pageId: '111', postId: '222', dailyBudgetCents: 1000, maxDailyBudgetCents: 2000, days: 7 }, { fetch, now: () => 0 });
  assert.deepEqual(r, { ok: true, created: { campaign: '901', adset: '902', creative: '903', ad: '904' }, status: 'PAUSED' });
  assert.ok(calls.every((c) => !c.url.includes('SECRET') && c.init.headers.authorization === 'Bearer SECRET'));
  assert.match(calls[0].url, /graph\.facebook\.com\/v27\.0\/act_123456\/campaigns/);
  assert.match(new URLSearchParams(calls[3].init.body).get('adset_id'), /^902$/);
  const none = await meta.insights(meta.metaAdsConfig({}), { adAccountId: '123456', token: '' }, { fetch });
  assert.equal(none.reason, meta.NOT_CONNECTED);
});

test('the tick route refuses without the ingest key', async () => {
  const router = createAdsTickRouter({ getPool: async () => ({}), run: async () => ({ connected: false }) });
  const layer = router.stack.find((l) => l.route?.path === '/tick');
  assert.ok(layer, 'POST /tick is mounted');
  const prev = process.env.ARION_INGEST_KEY;
  delete process.env.ARION_INGEST_KEY;
  let status = 0;
  const res = { status(s) { status = s; return this; }, json() { return this; } };
  layer.route.stack[0].handle({ headers: {}, method: 'POST', originalUrl: '/internal/ads/tick' }, res, () => { status = 200; });
  assert.equal(status, 503);
  if (prev !== undefined) process.env.ARION_INGEST_KEY = prev;
});
