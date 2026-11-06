// test/ai-website-domain-renewals.test.mjs — the yearly renewal check of
// domains bought through IA (Brandon 6 Nov 2026: the rule is checked at
// purchase AND at each renewal; Lite pays the domain's price + $5 as one total).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renewalPlan, renewalValues, runDomainRenewals } from '../lib/websiteBuilder/domainRenewals.js';
import { DEFAULT_DOMAIN_SETTINGS as settings } from '../lib/websiteBuilder/domainPlan.js';

test('the plan at renewal: kept, a new total, now included, or the client\'s payment needed', () => {
  assert.equal(renewalPlan({ included: true, client_yearly_cents: 0 }, { vendorCents: 1599, tier: 'pro', settings }).action, 'keep');
  assert.equal(renewalPlan({ included: false, client_yearly_cents: 1799 }, { vendorCents: 1299, tier: 'lite', settings }).action, 'keep');
  const nt = renewalPlan({ included: false, client_yearly_cents: 1799 }, { vendorCents: 1499, tier: 'lite', settings });
  assert.deepEqual([nt.action, nt.offer.clientYearlyCents], ['new_total', 1999]);
  assert.equal(renewalPlan({ included: true, client_yearly_cents: 0 }, { vendorCents: 2499, tier: 'pro', settings }).action, 'needs_payment');
  assert.equal(renewalPlan({ included: false, client_yearly_cents: 1799 }, { vendorCents: 1299, tier: 'pro', settings }).action, 'now_included');
  assert.equal(renewalPlan({ included: true }, { vendorCents: null, tier: 'pro', settings }).action, 'ask_us');
  assert.deepEqual(renewalValues({ included: false, client_yearly_cents: 1799 }, nt), { included: false, clientYearlyCents: 1999, note: null });
  assert.match(renewalValues({ included: true, client_yearly_cents: 0 }, { action: 'needs_payment', note: 'x' }).note, /x/);
});

test('the daily check: a Lite domain\'s new total reaches its OLIVER subscription; the renewal date moves on once it passed; checked once per renewal', async () => {
  const rows = [{ order_id: 'o1', site_id: 's1', domain: 'summitlawn.com', status: 'set_up', included: false, client_yearly_cents: 1799, vendor_yearly_cents: 1299, billing_ref: 'sub_1', renews_at: new Date('2026-11-01T00:00:00Z'), arion_tier: 'lite', setup_json: null }];
  const updates = [];
  const pool = { request() { const inputs = {}; const r = { input(n, _t, v) { inputs[n] = v; return r; }, async query(q) { if (/^SELECT/.test(q.trim())) return { recordset: rows }; updates.push(inputs); return { recordset: [] }; } }; return r; } };
  const billed = [];
  const deps = { vendor: { yearlyCents: async () => ({ cents: 1499 }) }, updateBilling: async (a) => { billed.push(a); return { ok: true, updated: true }; } };
  const out = await runDomainRenewals(pool, { now: new Date('2026-11-06T00:00:00Z'), env: {}, deps });
  assert.deepEqual(out.results, [{ domain: 'summitlawn.com', action: 'new_total', billing: true }]);
  assert.deepEqual(billed, [{ subscriptionId: 'sub_1', yearlyCents: 1999, domain: 'summitlawn.com' }]);
  assert.deepEqual([updates[0].client, updates[0].inc, updates[0].move], [1999, 0, 1]);
  // Checked already for a renewal still ahead: left alone.
  rows[0].renews_at = new Date('2026-11-20T00:00:00Z');
  rows[0].setup_json = JSON.stringify({ renewal: { cycle: '2026-11-20' } });
  const again = await runDomainRenewals(pool, { now: new Date('2026-11-06T00:00:00Z'), env: {}, deps });
  assert.deepEqual(again.results, [{ domain: 'summitlawn.com', action: 'already_checked' }]);
  assert.equal(billed.length, 1);
});

test('a client-paid domain picked again while it waits for payment opens a fresh payment page for the same total', async () => {
  const Domains = await import('../lib/websiteBuilder/domainBuy.js');
  const live = { order_id: 'o1', site_id: 's1', tenant_id: 't1', domain: 'summitlawn.com', status: 'awaiting_payment', client_yearly_cents: 1799, included: 0 };
  const pool = { request() { const inputs = {}; const r = { input(n, _t, v) { inputs[n] = v; return r; }, async query(q) { if (/WHERE domain = @d AND status IN/.test(q)) return { recordset: [live] }; return { recordset: [] }; } }; return r; } };
  const checkouts = [];
  const REG = { businessName: 'S', firstName: 'P', lastName: 'R', email: 'p@s.com', phone: '1', address1: 'a', city: 'c', state: 'IA', zip: '5', country: 'US' };
  const out = await Domains.buyDomain(pool, { site: { site_id: 's1', tenant_id: 't1', arion_tier: 'lite' }, domain: 'summitlawn.com', registrant: REG, returnUrl: 'https://portal/x', env: {}, bill: { checkout: async (x) => { checkouts.push(x); return { ok: true, checkoutUrl: 'https://pay/again' }; } } });
  assert.equal(out.checkoutUrl, 'https://pay/again');
  assert.deepEqual([checkouts[0].yearlyCents, checkouts[0].orderId, checkouts[0].returnUrl], [1799, 'o1', 'https://portal/x']);
});
