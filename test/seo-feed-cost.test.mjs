/**
 * lib/seoFeedCost.js, the data bill: the cost row's columns, the purposes it
 * accepts, the month's sum, the monthly cap (the site's own, else the rung's
 * default from scope section 4) and the cap test. Database stubbed.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recordFeedCost, monthCostUsd, monthCapFor, wouldPassCap, monthBoundsUtc, TIER_MONTH_CAP_USD } from '../lib/seoFeedCost.js';

const TENANT = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const SITE = '11111111-2222-4333-8444-555555555555';

function fakePool(answer) {
  const calls = [];
  return {
    calls,
    request() {
      const inputs = {};
      const req = {
        input(name, _type, value) { inputs[name] = value; return req; },
        async query(text) { calls.push({ text, inputs: { ...inputs } }); return answer(text, inputs); },
      };
      return req;
    },
  };
}

test('a cost row names the provider, endpoint, purpose, units, dollars and the task id, and answers its id', async () => {
  const pool = fakePool(() => ({ recordset: [{ cost_id: 501 }] }));
  const id = await recordFeedCost(pool, { tenantId: TENANT, siteId: SITE, provider: 'dataforseo', endpoint: '/v3/serp/google/organic/task_post', purpose: 'rank', units: 3, usd: 0.0018, requestRef: 'task-1' });
  assert.equal(id, 501);
  assert.match(pool.calls[0].text, /INSERT INTO arion\.seo_feed_cost \(tenant_id, site_id, provider, endpoint, purpose, units, usd, request_ref\)/);
  assert.deepEqual(pool.calls[0].inputs, { tenantId: TENANT, siteId: SITE, provider: 'dataforseo', endpoint: '/v3/serp/google/organic/task_post', purpose: 'rank', units: 3, usd: 0.0018, requestRef: 'task-1' });
});

test('a cost row that is not right, or not written, throws (so what it paid for is not used)', async () => {
  const pool = fakePool(() => ({ recordset: [{ cost_id: 1 }] }));
  for (const purpose of ['local_rank', 'ai', 'backlinks', 'keyword_data', 'rank']) {
    assert.equal(await recordFeedCost(pool, { tenantId: TENANT, siteId: SITE, purpose, units: 1, usd: 0 }), 1);
  }
  await assert.rejects(recordFeedCost(pool, { tenantId: TENANT, siteId: SITE, purpose: 'rank_check', units: 1, usd: 1 }), /unknown purpose/);
  await assert.rejects(recordFeedCost(pool, { tenantId: TENANT, siteId: SITE, purpose: 'rank', units: 1, usd: -1 }), /usd/);
  await assert.rejects(recordFeedCost(pool, { tenantId: TENANT, siteId: SITE, purpose: 'rank', units: 1.5, usd: 1 }), /units/);
  await assert.rejects(recordFeedCost(pool, { siteId: SITE, purpose: 'rank', units: 1, usd: 1 }), /business and the site/);
  await assert.rejects(recordFeedCost(fakePool(() => ({ recordset: [] })), { tenantId: TENANT, siteId: SITE, purpose: 'rank', units: 1, usd: 1 }), /not written/);
});

test('the month\'s bill is summed over the UTC calendar month the moment falls in', async () => {
  const pool = fakePool(() => ({ recordset: [{ usd: 1.234567 }] }));
  assert.equal(await monthCostUsd(pool, SITE, new Date('2026-10-31T23:59:00Z')), 1.234567);
  assert.match(pool.calls[0].text, /SUM\(usd\)[\s\S]*site_id = @siteId AND checked_at >= @start AND checked_at < @end/);
  assert.equal(pool.calls[0].inputs.start.toISOString(), '2026-10-01T00:00:00.000Z');
  assert.equal(pool.calls[0].inputs.end.toISOString(), '2026-11-01T00:00:00.000Z');
  assert.equal(monthBoundsUtc(new Date('2026-12-15T00:00:00Z')).end.toISOString(), '2027-01-01T00:00:00.000Z');
});

test('the cap: the site\'s own, else the rung\'s default (scope section 4 per client per year, over twelve, rounded up)', () => {
  assert.deepEqual({ ...TIER_MONTH_CAP_USD }, { starter: 0.25, essentials: 0.67, growth: 10.75, authority: 29.42 });
  assert.deepEqual(monthCapFor({ seo_addon_tier: 'growth', seo_feed_month_cap_usd: null }), { capUsd: 10.75, source: 'tier' });
  assert.deepEqual(monthCapFor({ seo_addon_tier: 'growth', seo_feed_month_cap_usd: 2.5 }), { capUsd: 2.5, source: 'site' });
  assert.deepEqual(monthCapFor({ seo_addon_tier: 'growth', seo_feed_month_cap_usd: 0 }), { capUsd: 0, source: 'site' }, 'a cap of zero buys nothing');
  assert.deepEqual(monthCapFor({ seo_addon_tier: 'platinum' }), { capUsd: 0, source: 'none' }, 'an unknown rung buys nothing');
  assert.equal(wouldPassCap(10.70, 0.05, 10.75), false, 'exactly at the cap is allowed');
  assert.equal(wouldPassCap(10.70, 0.0501, 10.75), true);
  assert.equal(wouldPassCap(0, 0.0006, 0), true);
});

test("Starter's cap holds its normal month (Brandon, 23 Oct 2026): about $0.10 of keyword data fits under $0.25", () => {
  assert.equal(TIER_MONTH_CAP_USD.starter, 0.25);
  assert.equal(wouldPassCap(0, 0.10, monthCapFor({ seo_addon_tier: 'starter' }).capUsd), false);
  assert.equal(wouldPassCap(0.2, 0.10, monthCapFor({ seo_addon_tier: 'starter' }).capUsd), true, 'and still stops a pull that would pass it');
});
