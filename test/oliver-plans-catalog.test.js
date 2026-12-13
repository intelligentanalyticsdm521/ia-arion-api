// test/oliver-plans-catalog.test.js - OLIVER_PLANS (the signup and pricing copy) carries the
// approved OLIVER catalog (SCOPE_OLIVER_CATALOG_2026-11-10, Brandon 10 Nov 2026: "This looks
// good. Lock it in and get it going."). The same numbers are oliver-api lib/tierFeatures.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { getCatalog, getPlan } from '../lib/pricing.js';

const plans = Object.fromEntries(getCatalog('oliver').map((p) => [p.key, p]));
const copy = (p) => [p.name, p.description, ...(p.features || [])].join(' | ');

test('OLIVER prices: Free / $49.99 / $99.99 / $279.99 (Business since pricing v12.75, 18 Nov 2026); the free plan keeps its key and name', () => {
  assert.deepEqual(['lite', 'standard', 'pro', 'business'].map((k) => getPlan('oliver', k).monthly_usd), [0, 49.99, 99.99, 279.99]);
  assert.equal(getPlan('oliver', 'business').annual_usd, 3023.89, 'annual = monthly x 12 x 0.90, half-up');
  assert.doesNotMatch(JSON.stringify(getCatalog('oliver')), /bank payment/i, 'card payments only (D-GETIDA-BANK-PAYMENTS-CLAIM)');
  assert.equal(getPlan('oliver', 'lite').name, 'Payments');
  assert.equal(getPlan('oliver', 'pro').annual_usd, 1079.89, 'annual = monthly x 12 x 0.90');
});

test('OLIVER users 1 / 1 / 5 / 10, $15 each extra on Standard, Pro and Business; none extra on Free', () => {
  assert.equal(plans.lite.features[1], '1 user');
  assert.doesNotMatch(copy(plans.lite), /extra user/);
  assert.equal(plans.standard.features[0], '1 user ($15 each extra user, $4.99 each crew-only member)');
  assert.equal(plans.pro.features[0], '5 users ($15 each extra user, $4.99 each crew-only member)');
  assert.equal(plans.business.features[0], '10 users ($15 each extra user, $4.99 each crew-only member)');
});

test('OLIVER caps in the copy: price book, document designs, storage, booking pages', () => {
  assert.match(copy(plans.lite), /25 price book items, 1 document design/);
  assert.match(copy(plans.standard), /100 price book items, 3 document designs/);
  assert.match(copy(plans.pro), /500 price book items, 10 document designs/);
  assert.match(copy(plans.business), /Unlimited price book items and document designs/);
  assert.deepEqual(['lite', 'standard', 'pro', 'business'].map((k) => plans[k].features.find((f) => / GB storage$/.test(f))), ['1 GB storage', '10 GB storage', '50 GB storage', '200 GB storage']);
  // Property Maps measurements (10 / 50 / 50 / 50) are in the catalog and the API; the copy names them
  // once OLIVER has its own way into Property Maps in the Portal (open question, 10 Nov 2026).
  assert.doesNotMatch(copy(plans.lite), /Property Maps/);
  assert.match(copy(plans.lite), /Booking pages add-on available/);
  assert.match(copy(plans.standard), /Booking pages add-on available/);
  assert.match(copy(plans.pro), /Booking pages included/);
  assert.match(copy(plans.lite), /e-signature/);
  assert.match(copy(plans.standard), /Recurring invoices \(fixed amount\)/);
  assert.match(copy(plans.pro), /Service plans/);
});

test('OLIVER copy: no fee numbers, no em dashes, no "tenant" or "credits"', () => {
  for (const p of Object.values(plans)) {
    assert.doesNotMatch(copy(p), /\d+(\.\d+)?%/, `${p.key}: no fee numbers`);
    assert.doesNotMatch(copy(p), /\u2014/, `${p.key}: no em dash`);
    assert.doesNotMatch(copy(p), /tenant|credits/i, p.key);
  }
});
