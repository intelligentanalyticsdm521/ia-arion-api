// HH2 ARION paid ads: won jobs back to Google Ads. Only paid invoices of customers who
// came from a Google ad go; consent is the business's stated one, never assumed; a job
// is sent once; every table in the read is tied to the one business.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as won from '../lib/ads/wonJobs.js';
import { googleAdsConfig } from '../lib/ads/googleAds.js';
import { runNightlyAdsSync } from '../lib/ads/adsSync.js';

const ENV = { GOOGLE_ADS_CLIENT_ID: 'cid', GOOGLE_ADS_CLIENT_SECRET: 'sec', GOOGLE_ADS_REFRESH_TOKEN: 'rt', GOOGLE_ADS_MANAGER_CUSTOMER_ID: '111-222-3333' };
const A = 'aaaaaaaa-1111-4111-8111-111111111111';
const GRANTED = { adUserData: 'CONSENT_GRANTED', adPersonalization: 'CONSENT_DENIED' };
const GCLID = 'Cj0KCQiA-abc_123XYZ';

const rows = [
  { invoice_id: 'INV-1', paid_at: new Date('2026-11-01T15:00:00Z'), amount: 450.5, email: 'Ann@Example.com', phone: '(555) 555-0100', lead_source: 'google_ads_leadform', intake_fields_json: JSON.stringify([{ label: 'Campaign', value: '9' }, { label: 'Google click id', value: GCLID }]) },
  { invoice_id: 'inv-2', paid_at: '2026-11-02T15:00:00Z', amount: 120, email: 'bo@example.com', phone: null, lead_source: 'website_form', utm_source: 'google', utm_medium: 'cpc' },
  { invoice_id: 'inv-3', paid_at: '2026-11-03T15:00:00Z', amount: 900, email: 'cy@example.com', phone: null, lead_source: 'referral', utm_source: 'google', utm_medium: 'organic' },
  { invoice_id: 'inv-4', paid_at: '2026-11-04T15:00:00Z', amount: 75, email: 'di@example.com', phone: null, lead_source: null },
];

test('only customers who came from a Google ad go back; everyone else stays home', () => {
  assert.equal(won.adOrigin(rows[0]), 'lead_form');
  assert.equal(won.adOrigin(rows[1]), 'paid_click');
  assert.equal(won.adOrigin(rows[2]), null, 'organic Google is not an ad');
  assert.equal(won.adOrigin(rows[3]), null);
  assert.equal(won.adOrigin({ utm_source: 'facebook', utm_medium: 'cpc' }), null, 'a paid click from another network is not a Google ad');
  const { jobs, stayHome } = won.toWonJobs(rows, GRANTED);
  assert.deepEqual(jobs.map((j) => [j.transactionId, j.origin, j.gclid, j.valueCents]), [['inv-1', 'lead_form', GCLID, 45050], ['inv-2', 'paid_click', null, 12000]]);
  assert.deepEqual(stayHome.map((s) => [s.transactionId, s.reason]), [['inv-3', 'not from a Google ad'], ['inv-4', 'not from a Google ad']]);
  assert.equal(jobs[0].wonAt, '2026-11-01T15:00:00.000Z');
});

test('the click id is read only from the lead form\'s own "Google click id" answer', () => {
  assert.equal(won.clickIdFromFields(JSON.stringify([{ label: 'Google click id', value: GCLID }])), GCLID);
  assert.equal(won.clickIdFromFields('not json'), null);
  assert.equal(won.clickIdFromFields(JSON.stringify([{ label: 'Google click id', value: 'x y <script>' }])), null);
  assert.equal(won.clickIdFromFields(JSON.stringify({ label: 'Google click id', value: GCLID })), null);
});

test('MUTATION guard (consent never assumed): with no consent stated every ad job is held, nothing is sent', async () => {
  const { jobs } = won.toWonJobs(rows, {});
  assert.ok(jobs.every((j) => j.consent.adUserData === null));
  const calls = [];
  const recorded = [];
  const out = await won.sendWonJobsFor({}, googleAdsConfig(ENV), { tenantId: A, customerId: '4445556666', conversionActionId: '77', consent: {} }, {
    readRows: async () => rows, record: async (_p, t, e) => recorded.push(...e), token: 'AT',
    fetch: async (url) => { calls.push(url); return { ok: true, status: 200, json: async () => ({}) }; },
  });
  assert.equal(calls.length, 0, 'nothing went to Google');
  assert.equal(out.sent, 0);
  assert.equal(out.held, 2);
  assert.equal(out.stayedHome, 2);
  assert.deepEqual(recorded.filter((e) => e.status === 'held' && e.reason === 'no consent on record').map((e) => e.transactionId), ['inv-1', 'inv-2']);
});

test('with consent stated: the two ad jobs go in one Data Manager call, recorded sent; the rest recorded as stayed home', async () => {
  const bodies = [];
  const recorded = [];
  const out = await won.sendWonJobsFor({}, googleAdsConfig(ENV), { tenantId: A, customerId: '4445556666', conversionActionId: '77', consent: GRANTED }, {
    readRows: async (_p, t, o) => { assert.equal(t, A); assert.ok(o.since instanceof Date); return rows; },
    record: async (_p, t, e) => { assert.equal(t, A); recorded.push(...e); }, token: 'AT',
    fetch: async (url, init) => { bodies.push({ url, body: JSON.parse(init.body) }); return { ok: true, status: 200, json: async () => ({}) }; },
  });
  assert.equal(bodies.length, 1);
  assert.equal(bodies[0].url, 'https://datamanager.googleapis.com/v1/events:ingest');
  const ev = bodies[0].body.events;
  assert.deepEqual(ev.map((e) => e.transactionId), ['inv-1', 'inv-2']);
  assert.equal(ev[0].adIdentifiers.gclid, GCLID);
  assert.equal(ev[1].adIdentifiers, undefined);
  assert.match(ev[1].userData.userIdentifiers[0].emailAddress, /^[0-9a-f]{64}$/, 'email hashed, never clear');
  assert.doesNotMatch(JSON.stringify(bodies[0].body), /example\.com/);
  assert.deepEqual(ev[0].consent, GRANTED);
  assert.equal(bodies[0].body.destinations[0].productDestinationId, '77');
  assert.deepEqual(out, { sent: 2, held: 0, stayedHome: 2, failed: null });
  assert.deepEqual(recorded.map((e) => [e.transactionId, e.status]).sort(), [['inv-1', 'sent'], ['inv-2', 'sent'], ['inv-3', 'held'], ['inv-4', 'held']]);
});

test('Google refuses: the ad jobs are recorded failed (sent again next night, de-duplicated by invoice id); no conversion action: nothing is read', async () => {
  const recorded = [];
  const out = await won.sendWonJobsFor({}, googleAdsConfig(ENV), { tenantId: A, customerId: '4445556666', conversionActionId: '77', consent: GRANTED }, {
    readRows: async () => rows, record: async (_p, t, e) => recorded.push(...e), token: 'AT',
    fetch: async () => ({ ok: false, status: 403, json: async () => ({ error: { message: 'PERMISSION_DENIED' } }) }),
  });
  assert.equal(out.failed, 'PERMISSION_DENIED');
  assert.deepEqual(recorded.filter((e) => e.status === 'failed').map((e) => e.transactionId), ['inv-1', 'inv-2']);
  const none = await won.sendWonJobsFor({}, googleAdsConfig(ENV), { tenantId: A, customerId: '4445556666', conversionActionId: null, consent: GRANTED }, {
    readRows: async () => { throw new Error('must not read'); },
  });
  assert.equal(none.skipped, 'no conversion action for won jobs yet');
});

/** A pool that records statements and bound values. */
function recordingPool(answer = []) {
  const sent = [];
  return {
    sent,
    request() {
      const inputs = {};
      const r = {
        input(n, t, v) { inputs[n] = arguments.length >= 3 ? v : t; return r; },
        async query(q) { sent.push({ q, inputs: { ...inputs } }); return { recordset: answer }; },
      };
      return r;
    },
  };
}

test('ONE BUSINESS: the won-job read ties every table to the business, and only sent rows are final', async () => {
  const db = recordingPool();
  await won.readWonJobRows(db, A.toUpperCase(), { since: '2026-09-01' });
  const { q, inputs } = db.sent[0];
  assert.equal(inputs.tenantId, A, 'bound to the business, lower-cased');
  for (const t of ['oliver.invoice i', 'lumen.contact c', 'lumen.lead l', 'lumen.form_submission fs', 'arion.ads_conversion_upload u']) assert.ok(q.includes(t), t);
  for (const pin of ['i.tenant_id = TRY_CAST(@tenantId', 'c.tenant_id = @tenantId', 'l.tenant_id = @tenantId', 'fs.tenant_id = @tenantId', 'u.tenant_id = TRY_CAST(@tenantId']) {
    assert.ok(q.includes(pin), `pinned: ${pin}`);
  }
  assert.match(q, /i\.status = N'paid'/);
  assert.match(q, /u\.status = N'sent'/, 'held and failed jobs are looked at again; sent ones never');
  const w = recordingPool();
  await won.recordUploads(w, A, [{ transactionId: 'inv-1', valueCents: 100, status: 'sent' }]);
  assert.match(w.sent[0].q, /WHEN MATCHED AND t\.status <> N'sent'/, 'a sent row is never overwritten');
  assert.match(w.sent[0].q, /t\.tenant_id = @tenantId/);
});

test('the nightly run sends won jobs per account and a won-job failure is noted on that account only', async () => {
  const marks = [];
  const out = await runNightlyAdsSync({}, {
    env: ENV, now: () => Date.parse('2026-11-10T08:00:00Z'),
    fetch: async (url) => (String(url).includes('oauth2') ? { ok: true, status: 200, json: async () => ({ access_token: 'AT' }) } : { ok: true, status: 200, json: async () => [{ results: [] }] }),
    accounts: async () => [{ tenantId: 'aaaa', customerId: '4445556666', conversionActionId: '77', consent: GRANTED }, { tenantId: 'bbbb', customerId: '9999999999', conversionActionId: '78', consent: GRANTED }],
    saveResults: async () => 0,
    saveLocalServices: async () => 0,
    sendWonJobsFor: async (_p, _c, a) => (a.tenantId === 'aaaa' ? { sent: 2, held: 1, stayedHome: 3, failed: null } : { sent: 0, held: 0, stayedHome: 0, failed: 'PERMISSION_DENIED' }),
    markSync: async (_p, a, err) => marks.push([a.tenantId, err]),
  });
  assert.deepEqual(out.wonJobs, { sent: 2, held: 1, stayedHome: 3 });
  assert.deepEqual(marks, [['aaaa', null], ['bbbb', 'won jobs: PERMISSION_DENIED']]);
  assert.equal(out.failed.length, 0, 'the results copy itself did not fail');
});

// ── Meta (phase 2): nightly Facebook / Instagram ads results ────────────────
import { runNightlyMetaSync } from '../lib/ads/adsSync.js';

test('Meta nightly: only a sealed token is used (in a header), one account\'s failure never stops another', async () => {
  const calls = [];
  const saved = [];
  const marks = [];
  const out = await runNightlyMetaSync({}, {
    env: {}, now: () => Date.parse('2026-11-10T08:00:00Z'),
    accounts: async () => [
      { tenantId: 'aaaa', adAccountId: '1234567', tokenRef: 'enc:v1:sealed-a' },
      { tenantId: 'bbbb', adAccountId: '7654321', tokenRef: 'EAAclear-token' },
      { tenantId: 'cccc', adAccountId: '5555555', tokenRef: 'enc:v1:sealed-c' },
    ],
    openToken: (v) => `opened(${v.slice(7)})`,
    fetch: async (url, init) => {
      calls.push({ url: String(url), auth: init.headers.authorization });
      if (String(url).includes('act_5555555')) return { ok: false, status: 400, json: async () => ({ error: { message: 'Ad account disabled' } }) };
      return { ok: true, status: 200, json: async () => ({ data: [{ date_start: '2026-11-08', campaign_id: '42', campaign_name: 'Boost: snow special', impressions: '900', clicks: '31', spend: '12.34' }] }) };
    },
    save: async (_p, a, rows) => { saved.push([a.tenantId, ...rows.map((r) => r.costCents)]); return rows.length; },
    mark: async (_p, a, err) => marks.push([a.tenantId, err ? err.slice(0, 20) : null]),
  });
  assert.equal(out.rows, 1);
  assert.deepEqual(saved, [['aaaa', 1234]]);
  assert.equal(calls.length, 2, 'the clear token was never used');
  assert.ok(calls.every((c) => !/access_token|sealed|opened/.test(c.url)), 'no token in any address');
  assert.equal(calls[0].auth, 'Bearer opened(sealed-a)');
  assert.match(calls[0].url, /graph\.facebook\.com\/v27\.0\/act_1234567\/insights/);
  assert.deepEqual(out.failed.map((f) => f.tenantId), ['bbbb', 'cccc']);
  assert.match(out.failed[0].reason, /not sealed/);
  assert.deepEqual(marks.map((m) => m[0]), ['aaaa', 'bbbb', 'cccc']);
});

test('the tick runs Google then Meta; a Meta failure never hides the Google summary', async () => {
  const { createAdsTickRouter } = await import('../routes/internal/adsTick.js');
  const router = createAdsTickRouter({ getPool: async () => ({}), run: async () => ({ connected: false }), runMeta: async () => { throw new Error('meta down'); } });
  const layer = router.stack.find((l) => l.route?.path === '/tick');
  const prev = process.env.ARION_INGEST_KEY;
  process.env.ARION_INGEST_KEY = 'k';
  let body = null;
  const res = { status() { return this; }, json(b) { body = b; return this; } };
  const handlers = layer.route.stack.map((s) => s.handle);
  await new Promise((resolve) => handlers[0]({ headers: { 'x-ingest-key': 'k', 'x-arion-ingest-key': 'k' }, header: (n) => ({ 'x-ingest-key': 'k', 'x-arion-ingest-key': 'k' })[n.toLowerCase()], get: () => 'k', method: 'POST', originalUrl: '/internal/ads/tick' }, res, resolve));
  await handlers[1]({}, res);
  if (prev === undefined) delete process.env.ARION_INGEST_KEY; else process.env.ARION_INGEST_KEY = prev;
  assert.equal(body.summary.connected, false);
  assert.deepEqual(body.summary.meta, { error: 'meta down' });
});
