// HH2 ARION paid ads: the service layer under the (unapproved) screens and ARGUS kinds.
// Link, consent, won-job action, cap; campaigns created PAUSED under the cap; Start/Pause
// only on this business's own campaign rows. Recorded Google responses; nothing leaves the box.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as act from '../lib/ads/adsActions.js';
import { googleAdsConfig, NOT_CONNECTED } from '../lib/ads/googleAds.js';

const ENV = { GOOGLE_ADS_CLIENT_ID: 'cid', GOOGLE_ADS_CLIENT_SECRET: 'sec', GOOGLE_ADS_REFRESH_TOKEN: 'rt', GOOGLE_ADS_MANAGER_CUSTOMER_ID: '111-222-3333' };
const cfg = googleAdsConfig(ENV);
const A = 'aaaaaaaa-1111-4111-8111-111111111111';
const B = 'bbbbbbbb-2222-4222-8222-222222222222';

/** An in-memory store keyed by business, recording which business every call named. */
function memStore() {
  const conns = new Map();
  const camps = new Map();
  const seen = [];
  return {
    seen, conns, camps,
    async getConnection(t, p, a) { seen.push(t); return conns.get(`${t}|${p}|${a}`) || null; },
    async upsertConnection(t, p, a, f) { seen.push(t); const k = `${t}|${p}|${a}`; conns.set(k, { ...(conns.get(k) || { daily_cap_cents: null }), external_account_id: a, link_status: f.linkStatus }); },
    async updateConnection(t, p, a, set) { seen.push(t); const k = `${t}|${p}|${a}`; if (!conns.has(k)) return 0; Object.assign(conns.get(k), set); return 1; },
    async insertCampaign(t, row) { seen.push(t); const id = `c${camps.size + 1}`; camps.set(id, { ...row, tenant: t, id, platform: row.platform, external_account_id: row.account, external_campaign_id: row.externalCampaignId }); return id; },
    async getCampaign(t, id) { seen.push(t); const c = camps.get(id); return c && c.tenant === t ? c : null; },
    async setCampaignStatus(t, id, s) { seen.push(t); camps.get(id).status = s; },
  };
}

function google(answers = {}) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url: String(url), body: init.body ? JSON.parse(init.body) : null });
    const hit = Object.entries(answers).find(([k]) => String(url).includes(k));
    const a = hit ? hit[1] : { status: 200, body: {} };
    return { ok: (a.status || 200) < 300, status: a.status || 200, json: async () => a.body };
  };
  return { calls, deps: { fetch, token: 'AT' } };
}

test('no IA manager settings: every action says "not connected" and calls nothing', async () => {
  const off = googleAdsConfig({});
  const g = google();
  const s = memStore();
  assert.equal((await act.linkGoogleAccount(off, s, { tenantId: A, customerId: '444-555-6666' }, g.deps)).reason, NOT_CONNECTED);
  assert.equal((await act.createSearchCampaign(off, s, { tenantId: A, customerId: '4445556666', name: 'x', dailyBudgetCents: 500 }, g.deps)).reason, NOT_CONNECTED);
  assert.equal((await act.setCampaignRunning(off, s, { tenantId: A, campaignRowId: 'c1', running: true }, g.deps)).reason, NOT_CONNECTED);
  assert.equal(g.calls.length, 0);
});

test('link: invitation from IA\'s manager, stored pending; the owner accepts; status refreshed to active', async () => {
  const s = memStore();
  const g = google({
    'customerClientLinks:mutate': { body: { result: { resourceName: 'customers/1112223333/customerClientLinks/4445556666~99' } } },
    'googleAds:searchStream': { body: [{ results: [{ customerClientLink: { status: 'ACTIVE' } }] }] },
  });
  const r = await act.linkGoogleAccount(cfg, s, { tenantId: A, customerId: '444-555-6666', by: 'owner@a.com' }, g.deps);
  assert.equal(r.status, 'pending');
  assert.equal(g.calls[0].url, 'https://googleads.googleapis.com/v26/customers/1112223333/customerClientLinks:mutate');
  assert.equal(s.conns.get(`${A}|google|4445556666`).link_status, 'pending');
  const f = await act.refreshLink(cfg, s, { tenantId: A, customerId: '4445556666' }, g.deps);
  assert.equal(f.status, 'active');
  assert.equal((await act.refreshLink(cfg, s, { tenantId: B, customerId: '4445556666' }, g.deps)).ok, false, 'another business cannot read this link');
});

test('consent and the won-job action: only clear answers are stored; another business\'s account is not touched', async () => {
  const s = memStore();
  await s.upsertConnection(A, 'google', '4445556666', { linkStatus: 'active' });
  assert.equal((await act.stateConsent(s, { tenantId: A, customerId: '4445556666', adUserData: 'yes', adPersonalization: 'CONSENT_DENIED' })).ok, false);
  assert.equal((await act.stateConsent(s, { tenantId: A, customerId: '4445556666', adUserData: 'CONSENT_GRANTED', adPersonalization: 'CONSENT_DENIED', by: 'owner@a.com' })).ok, true);
  assert.equal(s.conns.get(`${A}|google|4445556666`).ad_user_data_consent, 'CONSENT_GRANTED');
  assert.equal((await act.stateConsent(s, { tenantId: B, customerId: '4445556666', adUserData: 'CONSENT_GRANTED', adPersonalization: 'CONSENT_GRANTED' })).ok, false);
  assert.equal((await act.setWonJobAction(s, { tenantId: A, customerId: '4445556666', conversionActionId: 'abc' })).ok, false);
  assert.equal((await act.setWonJobAction(s, { tenantId: A, customerId: '4445556666', conversionActionId: '777' })).ok, true);
  assert.equal((await act.setDailyCap(s, { tenantId: A, account: '4445556666', capCents: 50 })).ok, false, 'a cap under $1 is refused');
});

test('MUTATION guard (cap): no cap, no campaign; over the cap, refused before Google; under it, created PAUSED and recorded', async () => {
  const s = memStore();
  const g = google({ 'googleAds:mutate': { body: { mutateOperationResponses: [{ campaignBudgetResult: { resourceName: 'customers/4445556666/campaignBudgets/5' } }, { campaignResult: { resourceName: 'customers/4445556666/campaigns/321' } }] } } });
  await s.upsertConnection(A, 'google', '4445556666', { linkStatus: 'active' });
  const none = await act.createSearchCampaign(cfg, s, { tenantId: A, customerId: '4445556666', name: 'Snow removal', dailyBudgetCents: 2000 }, g.deps);
  assert.match(none.reason, /Set a daily cap first/);
  await act.setDailyCap(s, { tenantId: A, account: '4445556666', capCents: 2000 });
  s.conns.get(`${A}|google|4445556666`).daily_cap_cents = 2000;
  const over = await act.createSearchCampaign(cfg, s, { tenantId: A, customerId: '4445556666', name: 'Snow removal', dailyBudgetCents: 2500 }, g.deps);
  assert.match(over.reason, /more than your daily cap/);
  assert.equal(g.calls.length, 0, 'nothing reached Google');
  const ok = await act.createSearchCampaign(cfg, s, { tenantId: A, customerId: '4445556666', name: 'Snow removal', dailyBudgetCents: 1500, allowedBy: 'owner@a.com' }, g.deps);
  assert.equal(ok.status, 'paused');
  assert.equal(ok.externalCampaignId, '321');
  assert.equal(g.calls[0].body.mutateOperations[1].campaignOperation.create.status, 'PAUSED');
  assert.equal(s.camps.get(ok.id).status, 'paused');
  assert.equal(s.camps.get(ok.id).capCents, 2000);
});

test('Start and Pause only touch this business\'s own campaign rows', async () => {
  const s = memStore();
  const g = google({ 'campaigns:mutate': { body: { results: [{}] } } });
  const id = await s.insertCampaign(A, { platform: 'google', kind: 'search', account: '4445556666', externalCampaignId: '321', name: 'x', dailyBudgetCents: 1500, capCents: 2000, status: 'paused' });
  const asB = await act.setCampaignRunning(cfg, s, { tenantId: B, campaignRowId: id, running: true }, g.deps);
  assert.equal(asB.ok, false);
  assert.equal(g.calls.length, 0, 'B never reaches Google with A\'s campaign');
  const start = await act.setCampaignRunning(cfg, s, { tenantId: A, campaignRowId: id, running: true }, g.deps);
  assert.equal(start.status, 'running');
  assert.equal(g.calls[0].body.operations[0].update.status, 'ENABLED');
  assert.equal(g.calls[0].body.operations[0].update.resourceName, 'customers/4445556666/campaigns/321');
  const pause = await act.setCampaignRunning(cfg, s, { tenantId: A, campaignRowId: id, running: false }, g.deps);
  assert.equal(pause.status, 'paused');
});

test('the SQL store names the business in every statement', async () => {
  const sent = [];
  const pool = { request() { const inputs = {}; const r = { input(n, t, v) { inputs[n] = v; return r; }, async query(q) { sent.push({ q, inputs: { ...inputs } }); return { recordset: [], rowsAffected: [1] }; } }; return r; } };
  const st = act.sqlAdsStore(pool);
  await st.getConnection(A, 'google', '4445556666');
  await st.upsertConnection(A, 'google', '4445556666', { linkStatus: 'pending' });
  await st.updateConnection(A, 'google', '4445556666', { daily_cap_cents: 2000, not_a_column: 'x' });
  await st.insertCampaign(A, { platform: 'google', kind: 'search', account: '4445556666', name: 'x', dailyBudgetCents: 1, capCents: 1, status: 'paused' });
  await st.getCampaign(A, '00000000-0000-4000-8000-000000000001');
  await st.setCampaignStatus(A, '00000000-0000-4000-8000-000000000001', 'paused');
  for (const s of sent) {
    assert.equal(s.inputs.tenantId, A);
    assert.match(s.q, /tenant_id = @tenantId|VALUES \(@tenantId/, s.q.slice(0, 60));
  }
  assert.doesNotMatch(sent[2].q, /not_a_column/, 'only known columns are updated');
});
