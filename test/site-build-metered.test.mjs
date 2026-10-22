/**
 * A full site build is metered at its real cost like every other AI call
 * (SCOPE_ARION_REDESIGN step 1 defect, 22 Oct 2026: no code path metered
 * site_initial_build, so "A full site build uses about N% of your monthly AI
 * usage" never had a history).
 *
 *   - lib/websiteBuilder/siteBuildMeter.js adds up the build's own calls
 *     (lumen.ai_usage, surface arion.website_builder, since the build began)
 *     and records ONE call through meterAndAudit;
 *   - meterAndAudit takes a stated real cost (costUsd) and charges it through
 *     the peg (1 credit = $0.004, rounded up);
 *   - work already done is recorded even when the balance is empty
 *     (alreadySpent); an ordinary call is still refused at an empty balance;
 *   - routes/onboarding/submit.js meters the build before it finishes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { meterAndAudit } from '../lib/argus/callWrapper.js';
import { meterSiteBuild, siteBuildMeterDeps, ACTION_SITE_BUILD } from '../lib/websiteBuilder/siteBuildMeter.js';

const TENANT = 'a0000001-0000-0000-0000-000000000001';

function pool({ balance = 1000, usage = null } = {}) {
  const ops = [];
  return {
    ops,
    request() {
      const inputs = {};
      const b = {
        input(name, _t, value) { inputs[name] = value; return b; },
        async query(text) {
          ops.push({ text, inputs });
          if (/argus_action_pricing|argus\.action_pricing/i.test(text)) return { recordset: [{ credits_per_call: 0, outlier_cap_usd: 3, is_active: 1 }] };
          if (/FROM lumen\.ai_usage/i.test(text)) return { recordset: [usage || { calls: 0 }] };
          return { recordset: [] };
        },
        async execute() { return { recordset: [{ balance, lifetime_granted: balance, lifetime_spent: 0, lifetime_refunded: 0 }] }; },
      };
      return b;
    },
  };
}
const auditOf = (p) => p.ops.find((o) => /INSERT INTO .*ai_call_audit/i.test(o.text));
const val = (o, ...names) => { for (const n of names) if (o.inputs[n] !== undefined) return o.inputs[n]; return undefined; };

test('a stated real cost is the cost basis and is charged through the peg', async () => {
  const p = pool();
  const res = await meterAndAudit({
    pool: p, tenantId: TENANT, userId: null, actionType: ACTION_SITE_BUILD, provider: 'anthropic', model: 'site_build', meta: {},
    runCall: async () => ({ inputTokens: 20000, outputTokens: 9000, imageCount: 4, costUsd: 0.4321, data: null }),
  });
  assert.equal(res.ok, true);
  const a = auditOf(p);
  assert.ok(Math.abs(Number(val(a, 'cost_basis_usd', 'costBasisUsd')) - 0.4321) < 1e-6);
  assert.equal(Number(val(a, 'credits_charged', 'creditsCharged')), 109, '0.4321 / 0.004 = 108.03 -> 109');
});

test('work already done is recorded at an empty balance; an ordinary call is still refused', async () => {
  const empty = pool({ balance: 0 });
  const done = await meterAndAudit({
    pool: empty, tenantId: TENANT, userId: null, actionType: ACTION_SITE_BUILD, provider: 'anthropic', model: 'site_build', meta: {},
    alreadySpent: true, runCall: async () => ({ costUsd: 0.2, data: null }),
  });
  assert.equal(done.ok, true);
  assert.ok(auditOf(empty));
  const empty2 = pool({ balance: 0 });
  const refused = await meterAndAudit({
    pool: empty2, tenantId: TENANT, userId: null, actionType: ACTION_SITE_BUILD, provider: 'anthropic', model: 'site_build', meta: {},
    runCall: async () => ({ costUsd: 0.2, data: null }),
  });
  assert.equal(refused.ok, false);
  assert.equal(refused.error.code, 'insufficient_credits');
});

test('meterSiteBuild adds up the build\'s own calls since it began and records one site_initial_build call', async () => {
  const since = new Date('2026-10-22T10:00:00Z');
  const p = pool({ usage: { calls: 23, ok_calls: 22, cost_usd: 0.5123, input_tokens: 21000, output_tokens: 15000, images: 4 } });
  const seen = [];
  const saved = siteBuildMeterDeps.meterAndAudit;
  siteBuildMeterDeps.meterAndAudit = async (args) => { seen.push(args); return { ok: true, audit: { credits_charged: 129 } }; };
  try {
    const out = await meterSiteBuild({ pool: p, tenantId: TENANT, siteId: 's-1', since });
    assert.deepEqual(out, { ok: true, costUsd: 0.5123, calls: 23, credits: 129 });
    const q = p.ops.find((o) => /FROM lumen\.ai_usage/.test(o.text));
    assert.match(q.text, /surface = @surface AND occurred_at >= @since/);
    assert.equal(q.inputs.surface, 'arion.website_builder');
    assert.equal(q.inputs.since, since);
    assert.equal(seen[0].actionType, 'site_initial_build');
    assert.equal(seen[0].alreadySpent, true);
    const r = await seen[0].runCall();
    assert.equal(r.costUsd, 0.5123);
    assert.equal(r.imageCount, 4);
  } finally { siteBuildMeterDeps.meterAndAudit = saved; }
});

test('a build that made no model calls records nothing; a broken read never fails the build', async () => {
  assert.deepEqual(await meterSiteBuild({ pool: pool(), tenantId: TENANT, since: new Date() }), { ok: true, skipped: 'no_model_calls', calls: 0 });
  const broken = { request() { return { input() { return this; }, async query() { throw new Error('db down'); } }; } };
  assert.deepEqual(await meterSiteBuild({ pool: broken, tenantId: TENANT, since: new Date() }), { ok: false });
});

test('the onboarding build meters itself from the start of the copy step, before it finishes', () => {
  const src = fs.readFileSync(new URL('../routes/onboarding/submit.js', import.meta.url), 'utf8');
  const start = src.indexOf('const buildStartedAt = new Date();');
  const copy = src.indexOf('const copyBundle = await generateSiteCopy(');
  const meter = src.indexOf('await meterSiteBuild({ pool, tenantId: session.tenant_id, siteId: session.site_id, since: buildStartedAt });');
  const publish = src.indexOf("await updatePhase(pool, session.site_id, 'publishing_pages');");
  assert.ok(start > 0 && start < copy, 'the clock starts before the copy call');
  assert.ok(meter > publish, 'metered after the pages are published');
});
