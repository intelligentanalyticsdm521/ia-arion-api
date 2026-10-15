// test/credit-attribution.test.mjs — every ARION credit spend carries the agent
// and the role it was for, and a spend with no credits left is refused with the
// one sentence and spends nothing (SCOPE_PLATFORM_AGENTS_2026-10-15 §2.4, §2.7;
// LUMEN migration 198 adds argus.credit_use.agent_key / role_key).
//
// Mutations run (edit, run, restore), each turns this file red:
//   M1 drop the balance check in meterAndAudit       -> "no credits left"
//   M2 write the debit without agent_key / role_key  -> "a role names its agent"
//   M3 the review-reply job stops passing its role   -> "the review-reply job spends as ARION's Reviews role"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { meterAndAudit, spendAttribution, clearAttributionProbe, OUT_OF_CREDITS } from '../lib/argus/callWrapper.js';
import { _resetArgusTablesProbe } from '../lib/argus/tables.js';

const TID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const SENTENCE = 'Out of credits. Add credits under Settings -> Usage plan.';

function mockPool({ balance = 100, credits = 4, hasColumns = true } = {}) {
  const ops = { uses: [], useSql: [], audits: [] };
  return {
    ops,
    request() {
      const inputs = {};
      return {
        input(name, _type, value) { inputs[name] = value; return this; },
        async execute() { return { recordset: [{ balance, lifetime_granted: balance, lifetime_spent: 0, lifetime_refunded: 0 }] }; },
        async query(q) {
          if (q.includes("OBJECT_ID('argus.credit_grant'")) return { recordset: [{ id: 1 }] };
          if (q.includes('COL_LENGTH(@t')) return { recordset: [{ r: hasColumns ? 160 : null, a: hasColumns ? 40 : null }] };
          if (q.includes('platform_config')) return { recordset: [{ value: 'true' }] };
          if (q.includes('action_pricing')) return { recordset: [{ credits_per_call: credits, outlier_cap_usd: 5, is_active: true }] };
          if (q.includes('INSERT INTO') && q.includes('ai_call_audit')) { ops.audits.push({ ...inputs }); return { recordset: [] }; }
          if (q.includes('INSERT INTO') && q.includes('credit_use')) { ops.uses.push({ ...inputs }); ops.useSql.push(q); return { recordset: [] }; }
          throw new Error('unexpected query: ' + q.slice(0, 60));
        },
      };
    },
  };
}
const call = async () => ({ inputTokens: 100, outputTokens: 100, data: 'draft' });
const fresh = () => { _resetArgusTablesProbe(); clearAttributionProbe(); };

test('a role names its agent: the debit carries agent_key and role_key, and the audit says so', async () => {
  fresh();
  const pool = mockPool();
  const r = await meterAndAudit({ pool, tenantId: TID, actionType: 'arion.blog_post_draft', provider: 'anthropic', model: 'claude-haiku-4-5', roleKey: 'arion.blog', runCall: call });
  assert.equal(r.ok, true);
  assert.equal(pool.ops.uses[0].agentKey, 'arion');
  assert.equal(pool.ops.uses[0].roleKey, 'arion.blog');
  assert.match(pool.ops.useSql[0], /agent_key, role_key/);
  const meta = JSON.parse(pool.ops.audits[0].meta_json);
  assert.deepEqual([meta.agent_key, meta.role_key], ['arion', 'arion.blog']);
});

test('the owner\'s own AI tool spends with both columns null; an unknown role is null', async () => {
  fresh();
  const pool = mockPool();
  await meterAndAudit({ pool, tenantId: TID, actionType: 'my_brand.review_reply', provider: 'anthropic', model: 'claude-haiku-4-5', runCall: call });
  assert.equal(pool.ops.uses[0].agentKey, null);
  assert.equal(pool.ops.uses[0].roleKey, null);
  assert.deepEqual(spendAttribution({ agentKey: 'web', roleKey: 'arion.nope' }), { agentKey: null, roleKey: null });
});

test('a ledger migration 198 has not reached still takes the debit, without the two columns', async () => {
  fresh();
  const pool = mockPool({ hasColumns: false });
  const r = await meterAndAudit({ pool, tenantId: TID, actionType: 'x', provider: 'anthropic', model: 'claude-haiku-4-5', roleKey: 'arion.social', runCall: call });
  assert.equal(r.ok, true);
  assert.equal(pool.ops.uses.length, 1);
  assert.doesNotMatch(pool.ops.useSql[0], /agent_key/);
});

test('no credits left: refused with the sentence, the model is never called, nothing is spent', async () => {
  for (const balance of [0, 3, -2]) {
    fresh();
    let called = false;
    const pool = mockPool({ balance, credits: 4 });
    const r = await meterAndAudit({ pool, tenantId: TID, actionType: 'x', provider: 'anthropic', model: 'claude-haiku-4-5', roleKey: 'arion.reviews', runCall: async () => { called = true; return call(); } });
    assert.equal(r.ok, false, `balance ${balance}`);
    assert.equal(r.error.code, 'insufficient_credits');
    assert.equal(r.error.message, SENTENCE);
    assert.equal(called, false);
    assert.equal(pool.ops.uses.length, 0);
  }
  assert.equal(OUT_OF_CREDITS, SENTENCE);
});

test('the review-reply job spends as ARION\'s Reviews role; the content agent as Blog Posts or Social Media', () => {
  const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.match(read('lib/gbpReplyRunner.js'), /actionType: REVIEW_REPLY_ACTION, roleKey: JOB_KEY,/);
  assert.match(read('lib/gbpAiReply.js'), /\n {4}roleKey,\n/);
  assert.match(read('lib/contentAgent/drafting.js'), /agentKey: 'arion', roleKey: jobForContentType\(contentType\)/);
});
