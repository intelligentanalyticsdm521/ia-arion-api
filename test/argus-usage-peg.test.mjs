// test/argus-usage-peg.test.mjs — THE AI usage model in arion-api (Brandon
// approved, 21 Oct 2026; SCOPE_USAGE_POOL_AGENTS_SALES_ADDON_2026-10-21 s.2).
//
//   * 1 credit = $0.004 of REAL cost, held in lib/argus/usageModel.js only,
//     the same number as LUMEN-API and oliver-api;
//   * meterAndAudit charges the real cost, never the price row;
//   * the Intelligence Layer and calls to no outside model are free;
//   * before a big job the share of the month comes from past real costs
//     (null with no history), never a credit count.
//
// Mutations run (edit, run, restore), each turns this file red:
//   M1 USD_PER_CREDIT 0.004 -> 0.01                       -> "the peg"
//   M2 charge pricing.credits_per_call again               -> "the row is never the charge"
//   M3 IL not free                                         -> "IL is free"
//   M4 shareOfMonth rounds a small share to 0              -> "at least 1%"
//   M5 typicalCredits counts calls that cost nothing       -> "only calls that cost something"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as um from '../lib/argus/usageModel.js';
import { meterAndAudit, shareOfMonth, typicalCredits, clearRefinementProbe, clearAttributionProbe } from '../lib/argus/callWrapper.js';
import { _resetArgusTablesProbe } from '../lib/argus/tables.js';

const TID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

function mockPool({ balance = 100, refinement = true, typical = [] } = {}) {
  const ops = { sql: [], uses: [], audits: [], inputs: [] };
  return {
    ops,
    request() {
      const inputs = {};
      return {
        input(name, _type, value) { inputs[name] = value; return this; },
        async execute(proc) { ops.sql.push('EXEC ' + proc); return { recordset: [{ balance, plan_credits: 1000, carry_credits: 0 }] }; },
        async query(q) {
          ops.sql.push(q); ops.inputs.push({ ...inputs });
          if (q.includes("OBJECT_ID('argus.credit_grant'")) return { recordset: [{ id: 1 }] };
          if (q.includes("COL_LENGTH(@t, 'job_category')")) return { recordset: [{ c: refinement ? 80 : null, i: refinement ? 1 : null }] };
          if (q.includes('COL_LENGTH(@t')) return { recordset: [{ r: 160, a: 40 }] };
          if (q.includes('platform_config')) return { recordset: [{ value: 'true' }] };
          if (q.includes('action_pricing')) return { recordset: [{ credits_per_call: 50, outlier_cap_usd: 5, is_active: true }] };
          if (q.includes('INSERT INTO') && q.includes('ai_call_audit')) { ops.audits.push({ ...inputs, _sql: q }); return { recordset: [] }; }
          if (q.includes('INSERT INTO') && q.includes('credit_use')) { ops.uses.push({ ...inputs }); return { recordset: [] }; }
          if (q.includes('AVG(CAST(cost_basis_usd')) return { recordset: typical };
          throw new Error('unexpected query: ' + q.slice(0, 80));
        },
      };
    },
  };
}
const fresh = () => { _resetArgusTablesProbe(); clearRefinementProbe(); clearAttributionProbe(); };

test('the peg: 1 credit = $0.004 of real cost, here and in LUMEN and oliver-api', () => {
  assert.equal(um.USD_PER_CREDIT, 0.004);
  assert.equal(um.creditsForCost(0.012), 3);
  assert.equal(um.creditsForCost(0.0121), 4);
  assert.equal(um.creditsForCall({ actionType: 'x', provider: 'anthropic', costUsd: 0 }), 1, 'at least 1 for an outside model');
  for (const f of ['lib/argus/callWrapper.js', 'lib/websiteBuilder/builderMeter.js', 'routes/argus.js', 'routes/arion/pages.js']) {
    assert.doesNotMatch(read(f), /0\.004\b/, `${f} states the peg itself`);
  }
});

test('meterAndAudit charges the real cost; the row is never the charge', async () => {
  fresh();
  const pool = mockPool();
  // Sonnet 5: 2,000 in x $3/M + 2,000 out x $15/M = $0.036 -> 9 credits (the row says 50).
  const r = await meterAndAudit({ pool, tenantId: TID, actionType: 'arion.content_draft', provider: 'anthropic', model: 'claude-sonnet-5', runCall: async () => ({ inputTokens: 2000, outputTokens: 2000, data: 'x' }) });
  assert.equal(r.ok, true);
  assert.equal(r.audit.credits_charged, 9);
  assert.equal(pool.ops.uses[0].credits, 9);
  assert.equal(pool.ops.audits[0].job_category, 'blog_post');
  assert.equal(pool.ops.audits[0].il_could_answer, null);
  assert.equal(pool.ops.audits[0].call_id, r.audit.call_id);
});

test('IL is free: never refused at an empty pool, nothing debited, still logged', async () => {
  fresh();
  const pool = mockPool({ balance: 0 });
  const r = await meterAndAudit({ pool, tenantId: TID, actionType: 'il.judge', provider: 'anthropic', model: 'claude-haiku-4-5', runCall: async () => ({ inputTokens: 5000, outputTokens: 500, data: 'x' }) });
  assert.equal(r.ok, true);
  assert.equal(r.audit.credits_charged, 0);
  assert.equal(pool.ops.uses.length, 0);
  assert.equal(pool.ops.audits.length, 1);
});

test('the share of the month: at least 1%, null with no history or no pool', () => {
  assert.deepEqual(shareOfMonth({ credits: 250 }, 1000), { percent: 25, basis: 'history' });
  assert.deepEqual(shareOfMonth({ credits: 1 }, 15000), { percent: 1, basis: 'history' }, 'a little is still said');
  assert.deepEqual(shareOfMonth(null, 1000), { percent: null, basis: 'no_history' });
  assert.deepEqual(shareOfMonth({ credits: 0 }, 1000), { percent: null, basis: 'no_history' });
  assert.deepEqual(shareOfMonth({ credits: 10 }, 0), { percent: null, basis: 'no_pool' });
});

test('typical use reads only calls that cost something, through the peg', async () => {
  fresh();
  const pool = mockPool({ typical: [{ action_type: 'arion.content_draft', calls: 20, avg_usd: 0.0092 }, { action_type: 'il.judge', calls: 9, avg_usd: 0.0005 }] });
  const t = await typicalCredits(pool, ['arion.content_draft', 'il.judge']);
  assert.deepEqual(t.get('arion.content_draft'), { calls: 20, avg_usd: 0.0092, credits: 3 });
  assert.equal(t.get('il.judge').credits, 0, 'the IL is free');
  const q = pool.ops.sql.find((s) => s.includes('AVG(CAST(cost_basis_usd'));
  assert.match(q, /cost_basis_usd > 0/);
});

test('the routes: /argus/pricing carries typical use, /argus/expected-share the share; no credit words to a customer', () => {
  const routes = read('routes/argus.js');
  assert.match(routes, /typical_credits: typical\.get\(row\.action_type\)\?\.credits \?\? null/);
  assert.match(routes, /router\.get\("\/expected-share"/);
  const meter = read('lib/websiteBuilder/builderMeter.js');
  assert.doesNotMatch(meter, /message: [`'"][^`'"]*credit/i);
  assert.doesNotMatch(read('lib/websiteBuilder/aiEdit.js'), /ARGUS credits and you have/);
  const pages = read('routes/arion/pages.js');
  assert.match(pages, /share_percent: p\.share_percent/);
  assert.doesNotMatch(pages, /Number\(row\.credits_per_call\)/);
});

test('an outside-model call at an empty pool is refused before the model', async () => {
  fresh();
  const pool = mockPool({ balance: 0 });
  let called = false;
  const r = await meterAndAudit({ pool, tenantId: TID, actionType: 'arion.content_draft', provider: 'anthropic', model: 'claude-sonnet-5', runCall: async () => { called = true; return { data: 'x' }; } });
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'insufficient_credits');
  assert.equal(called, false);
});
