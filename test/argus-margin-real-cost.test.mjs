/**
 * The founder margin page under the real-cost peg (SCOPE_ARION_REDESIGN step 1
 * defect, 22 Oct 2026). It priced every credit at $0.10 and offered a
 * "Credits/call" editor that nothing reads. Now: the real cost per call type,
 * and the margin by plan (a plan's price / its monthly credits against the real
 * cost per credit), with the peg ($0.004) as the worst case.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import express from 'express';

import { marginReport, planRows, callTypeRows, realCostPerCredit, USAGE_PLANS } from '../lib/argus/marginModel.js';
import { USD_PER_CREDIT } from '../lib/argus/usageModel.js';

const ROWS = [
  { action_type: 'arion.site_edit_page', call_count: 10, credits_charged: 40, cost_basis_total: 0.14, unbilled_cost: 0.02, outlier_count: 0 },
  { action_type: 'il.judge', call_count: 50, credits_charged: 0, cost_basis_total: 0, unbilled_cost: 0, outlier_count: 0 },
  { action_type: 'content_draft', call_count: 4, credits_charged: 60, cost_basis_total: 0.22, unbilled_cost: 0, outlier_count: 1 },
];

test('per call type: average real cost per call, real cost per credit, and the cost we ate', () => {
  const rows = callTypeRows(ROWS);
  const edit = rows.find((r) => r.action_type === 'arion.site_edit_page');
  assert.equal(edit.avg_cost_per_call, 0.014);
  assert.equal(edit.cost_per_credit, 0.0035);
  assert.equal(edit.unbilled_cost, 0.02);
  assert.equal(rows.find((r) => r.action_type === 'il.judge').cost_per_credit, null, 'free work has no cost per credit');
  assert.equal(rows[0].action_type, 'content_draft', 'most expensive first');
});

test('the window\'s real cost per credit leaves out cost nobody was charged for', () => {
  // (0.14 - 0.02 + 0.22) / (40 + 60) = 0.0034
  assert.equal(realCostPerCredit(callTypeRows(ROWS)), 0.0034);
});

test('margin by plan: Standard $29 for 3,000 credits at the peg is 58.6%; Max $149 / 15,000 is 59.7%', () => {
  const plans = planRows(USD_PER_CREDIT);
  const std = plans.find((p) => p.plan === 'standard');
  assert.equal(std.revenue_per_credit, 0.009667);
  assert.equal(std.margin_at_peg, 0.5862);
  assert.equal(plans.find((p) => p.plan === 'max').margin_at_peg, 0.5973);
  assert.equal(plans.find((p) => p.plan === 'free').margin_at_peg, null, 'Free comes with Pro: no price of its own');
  assert.equal(plans.find((p) => p.plan === 'free').cost_if_fully_used_at_peg, 4, '1,000 credits cost us at most $4');
  assert.deepEqual(USAGE_PLANS.map((p) => p.credits), [1000, 1500, 3000, 6000, 15000]);
});

test('the report carries the peg, the floor and both margins; nothing is priced at $0.10', () => {
  const r = marginReport(ROWS, 30);
  assert.equal(r.peg_usd_per_credit, 0.004);
  assert.equal(r.margin_floor, 0.5);
  assert.equal(r.totals.call_count, 64);
  assert.equal(r.by_plan.find((p) => p.plan === 'standard').margin_at_real_cost, 0.6483);
  const src = fs.readFileSync(new URL('../routes/argus.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\* 0\.10/, 'no $0.10 credit price left in the margin route');
});

test('PATCH /argus/pricing refuses credits_per_call (nothing reads it); the margin route answers the report', async () => {
  const mod = await import('../routes/argus.js');
  const router = mod.default;
  const { marginDeps } = mod;
  const agency = await import('../lib/agency.js');
  const saved = marginDeps.getServicesPool;
  const fake = {
    request() {
      const r = { input() { return r; }, async query(text) {
        if (/sys\.tables|OBJECT_ID|INFORMATION_SCHEMA/i.test(text)) return { recordset: [{ consolidated: 1, ok: 1 }] };
        return { recordset: ROWS };
      } };
      return r;
    },
  };
  marginDeps.getServicesPool = async () => fake;
  // Owner split: the margin report is a founder screen — the PERSON's role.
  const savedFounder = mod.argusFounderDeps.resolveFounderFacts;
  mod.argusFounderDeps.resolveFounderFacts = async () => ({ is_founder: true });
  const founder = agency.founderTenantId();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.tenant = { tenantId: founder }; next(); });
  app.use('/argus', router);
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const g = await fetch(`${base}/argus/margin?days=30`);
    assert.equal(g.status, 200);
    const body = (await g.json()).data;
    assert.equal(body.days, 30);
    assert.equal(body.peg_usd_per_credit, 0.004);
    assert.ok(body.by_plan.length === 5 && body.by_action.length === 3);
    const p = await fetch(`${base}/argus/pricing/arion.site_edit_page`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ credits_per_call: 9 }) });
    assert.equal(p.status, 400);
    assert.equal((await p.json()).error.code, 'credits_per_call_retired');
  } finally {
    server.close();
    marginDeps.getServicesPool = saved;
    mod.argusFounderDeps.resolveFounderFacts = savedFounder;
  }
});
