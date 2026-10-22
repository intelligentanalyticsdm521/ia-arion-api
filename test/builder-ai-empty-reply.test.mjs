/**
 * The website builder's "change this page" (Ask ARGUS in the builder) failed
 * every time on dev with "ARGUS AI could not answer just now" (SCOPE_ARION_
 * REDESIGN step 1 defect, 22 Oct 2026). The audit said "JSON parse failed:
 * Unexpected end of JSON input. Head: " after 11-21 s, while a short plain call
 * with the same model and key answered.
 *
 * CAUSE: claude-sonnet-5 thinks by default (omitting `thinking` runs adaptive
 * thinking) and puts a "thinking" block FIRST, with empty text (its display
 * default is "omitted"). lib/websiteBuilder/anthropicClient.js read
 * body.content[0].text, so whenever the model chose to think the answer read
 * as ''. A short prompt did not make it think, which is why a plain call
 * worked.
 *
 * FIX: the answer is every text block; the page edit sends thinking off; an
 * answer cut off at max_tokens says so; and a failed call's audit row carries
 * its REAL token cost (it said $0), with nothing charged to the business.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { callAnthropic, answerText, parseJsonAnswer } from '../lib/websiteBuilder/anthropicClient.js';
import { meterAndAudit, computeCostBasis } from '../lib/argus/callWrapper.js';

process.env.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || 'test-key';

function withFetch(answer, fn) {
  const real = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push(JSON.parse(init.body));
    return { ok: true, status: 200, json: async () => answer };
  };
  return fn(seen).finally(() => { globalThis.fetch = real; });
}

const THINKING_FIRST = {
  model: 'claude-sonnet-5',
  stop_reason: 'end_turn',
  usage: { input_tokens: 3189, output_tokens: 900, output_tokens_details: { thinking_tokens: 780 } },
  content: [
    { type: 'thinking', thinking: '', signature: 'sig' },
    { type: 'text', text: '{"edits":[{"index":0,' },
    { type: 'text', text: '"fields":{"headline":"Hi"}}],"summary":"Friendlier"}' },
  ],
};

test('a thinking block first: the answer is the text blocks, joined (content[0] was empty)', async () => {
  assert.equal(answerText(THINKING_FIRST), '{"edits":[{"index":0,"fields":{"headline":"Hi"}}],"summary":"Friendlier"}');
  await withFetch(THINKING_FIRST, async () => {
    const out = await callAnthropic({ model: 'claude-sonnet-5', system: 's', user: 'u', responseFormat: 'json' });
    assert.equal(out.ok, true);
    assert.deepEqual(out.data.edits[0].fields, { headline: 'Hi' });
    assert.equal(out.outputTokens, 900);
  });
});

test("thinking 'off' sends thinking: { type: 'disabled' }; the default sends no thinking field", async () => {
  await withFetch(THINKING_FIRST, async (seen) => {
    await callAnthropic({ model: 'claude-sonnet-5', system: 's', user: 'u', thinking: 'off' });
    await callAnthropic({ model: 'claude-haiku-4-5', system: 's', user: 'u' });
    assert.deepEqual(seen[0].thinking, { type: 'disabled' });
    assert.equal('thinking' in seen[1], false);
  });
});

test('all tokens spent thinking, no text: a plain "ran out of room" error that still carries the tokens', async () => {
  const cut = { model: 'claude-sonnet-5', stop_reason: 'max_tokens', usage: { input_tokens: 3000, output_tokens: 4000 }, content: [{ type: 'thinking', thinking: '' }] };
  await withFetch(cut, async () => {
    const out = await callAnthropic({ model: 'claude-sonnet-5', system: 's', user: 'u', responseFormat: 'json' });
    assert.equal(out.ok, false);
    assert.equal(out.error.code, 'truncated');
    assert.equal(out.inputTokens, 3000);
    assert.equal(out.outputTokens, 4000);
  });
});

test('the page edit asks for thinking off; both builder edits put the tokens of a failed answer on the error', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../lib/websiteBuilder/aiEdit.js', import.meta.url), 'utf8');
  assert.match(src, /model: MODEL_PAGE_EDIT, system, user, maxTokens: 4000, responseFormat: 'json', thinking: 'off'/);
  assert.equal((src.match(/err\.usage = \{ inputTokens: out\?\.inputTokens \|\| 0, outputTokens: out\?\.outputTokens \|\| 0 \}/g) || []).length, 2);
});

/* ── a failed call logs its real cost, and charges nothing ─────────────── */

function makePool() {
  const ops = [];
  return {
    ops,
    request() {
      const inputs = {};
      const b = {
        input(name, _t, value) { inputs[name] = value; return b; },
        async query(text) {
          ops.push({ text, inputs });
          if (/argus_action_pricing/i.test(text)) return { recordset: [{ credits_per_call: 6, outlier_cap_usd: 3, is_active: 1 }] };
          return { recordset: [] };
        },
        async execute() { return { recordset: [{ balance: 1000, lifetime_granted: 1000, lifetime_spent: 0, lifetime_refunded: 0 }] }; },
      };
      return b;
    },
  };
}

test('a call that reached the model and failed afterwards: the audit row has its real tokens and cost, and 0 credits', async () => {
  const pool = makePool();
  const res = await meterAndAudit({
    pool, tenantId: 'a0000001-0000-0000-0000-000000000001', userId: null,
    actionType: 'arion.site_edit_page', provider: 'anthropic', model: 'claude-sonnet-5', meta: {},
    runCall: async () => {
      const err = new Error('JSON parse failed');
      err.code = 'invalid_json';
      err.usage = { inputTokens: 3189, outputTokens: 900 };
      throw err;
    },
  });
  assert.equal(res.ok, false);
  const audit = pool.ops.find((o) => /INSERT INTO .*ai_call_audit/i.test(o.text));
  assert.ok(audit, 'the failed call is audited');
  const vals = audit.inputs;
  const cost = Number(vals.cost_basis_usd ?? vals.costBasisUsd ?? vals.cost);
  // The same price table every successful call is costed with (PROVIDER_COSTS).
  const want = computeCostBasis({ model: 'claude-sonnet-5', inputTokens: 3189, outputTokens: 900, imageCount: 0 });
  assert.ok(want > 0);
  assert.ok(Math.abs(cost - want) < 0.0001, `real cost recorded: want ${want}, got ${cost}`);
  assert.equal(Number(vals.credits_charged ?? vals.creditsCharged ?? 0), 0, 'nothing charged for an answer never delivered');
  assert.equal(Number(vals.input_tokens ?? vals.inputTokens), 3189);
});

test('a call that never reached the model still records $0 (nothing was spent)', async () => {
  const pool = makePool();
  await meterAndAudit({
    pool, tenantId: 'a0000001-0000-0000-0000-000000000001', userId: null,
    actionType: 'arion.site_edit_page', provider: 'anthropic', model: 'claude-sonnet-5', meta: {},
    runCall: async () => { throw new Error('network down'); },
  });
  const audit = pool.ops.find((o) => /INSERT INTO .*ai_call_audit/i.test(o.text));
  assert.equal(Number(audit.inputs.cost_basis_usd ?? audit.inputs.costBasisUsd ?? 0), 0);
});

test('a sentence before the JSON (seen on dev with thinking off) is read past; a broken answer still fails', async () => {
  const said = 'All sections on the page are locked, so I will add a new section.\n\n{"edits":[],"add_sections":[{"kind":"cta"}],"summary":"Added"}';
  assert.deepEqual(parseJsonAnswer(said).add_sections, [{ kind: 'cta' }]);
  assert.throws(() => parseJsonAnswer('no json here'));
  assert.throws(() => parseJsonAnswer('{"edits": [ broken'));
  await withFetch({ model: 'claude-sonnet-5', stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 20 }, content: [{ type: 'text', text: said }] }, async () => {
    const out = await callAnthropic({ model: 'claude-sonnet-5', system: 's', user: 'u', responseFormat: 'json' });
    assert.equal(out.ok, true);
    assert.equal(out.data.summary, 'Added');
  });
});
