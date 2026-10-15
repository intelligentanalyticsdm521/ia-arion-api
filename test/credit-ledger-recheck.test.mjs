// test/credit-ledger-recheck.test.mjs - the ledger's "are agent_key and
// role_key there?" probe (lib/argus/callWrapper.js) is not remembered after a
// failure, and "not there yet" is re-asked after ATTRIBUTION_RECHECK_MS, so a
// process that started before LUMEN migration 198 (or hit one bad moment) does
// not write every spend without its agent and role until the next restart.
// The same rule as oliver-api lib/argus/creditLedger.js. Stubbed pool only.
//
// Mutation run (edit, run, restore): the catch keeps its false answer
// (_hasAttribution.set(table, { has: false, at: now() }) instead of delete)
// -> "a failed probe is asked again" goes red.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ledgerHasAttribution, clearAttributionProbe, ATTRIBUTION_RECHECK_MS } from '../lib/argus/callWrapper.js';

function probePool(answers) {
  const seen = { calls: 0 };
  return {
    seen,
    request() {
      return {
        input() { return this; },
        async query() {
          const a = answers[Math.min(seen.calls, answers.length - 1)];
          seen.calls += 1;
          if (a === 'throw') throw new Error('database did not answer');
          return { recordset: [{ r: a ? 160 : null, a: a ? 40 : null }] };
        },
      };
    },
  };
}

test('a failed probe is asked again on the next spend, and its true answer is used', async () => {
  clearAttributionProbe();
  const pool = probePool(['throw', true]);
  assert.equal(await ledgerHasAttribution(pool, 'argus.credit_use'), false, 'a failure writes without the labels this once');
  assert.equal(await ledgerHasAttribution(pool, 'argus.credit_use'), true, 'the next spend asks again and gets the columns');
  assert.equal(pool.seen.calls, 2);
});

test("'the columns are there' is remembered: no second probe", async () => {
  clearAttributionProbe();
  const pool = probePool([true]);
  assert.equal(await ledgerHasAttribution(pool, 'argus.credit_use'), true);
  assert.equal(await ledgerHasAttribution(pool, 'argus.credit_use', { now: () => Date.now() + 10 * ATTRIBUTION_RECHECK_MS }), true);
  assert.equal(pool.seen.calls, 1);
});

test("'not there yet' is kept for a few minutes, then asked again (migration 198 applied under running code)", async () => {
  clearAttributionProbe();
  const pool = probePool([false, true]);
  const t0 = 1_000_000;
  assert.equal(await ledgerHasAttribution(pool, 'argus.credit_use', { now: () => t0 }), false);
  assert.equal(await ledgerHasAttribution(pool, 'argus.credit_use', { now: () => t0 + 1000 }), false, 'inside the window: remembered');
  assert.equal(pool.seen.calls, 1);
  assert.equal(await ledgerHasAttribution(pool, 'argus.credit_use', { now: () => t0 + ATTRIBUTION_RECHECK_MS + 1 }), true, 'after the window: asked again');
  assert.equal(pool.seen.calls, 2);
});
