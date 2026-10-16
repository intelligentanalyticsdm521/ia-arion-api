// test/arion-rering-standing-stops.test.mjs - the review re-ring waits for a
// standing stop to clear (the round-3 verdict's minor):
//
//   An answer that stops for the plan, the suite ceiling or a spend stop
//   leaves the review 'new' and writes a blocked run row. The re-ring used to
//   ring such a review on every daily intake: one new flow run and one blocked
//   row a day, up to 50 per business, until the cause cleared. Now the answer
//   notes the cause on the 'new' row (held_reason, held_words) and the re-ring
//   skips it while that cause still holds, with one log line for the
//   business. A review with no noted cause rings as before.
//
// Fake pools and stubbed checks only.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SQL_SERVER = '';
process.env.SERVICES_SQL_SERVER = '';

const { reRingWaiting, answerReviewRow, STANDING_STOP_CODES, REVIEW_RUN_WORDS, ANSWER_CODE } = await import('../lib/gbpReplyRunner.js');
const { spendCheck } = await import('../lib/argus/callWrapper.js');
const { ALLOW_ALL } = await import('./helpers/feature-fakes.mjs');
const { jobState } = await import('./helpers/team-job-fakes.mjs');

const T = 'a0000021-0000-4000-8000-000000000021';
const D1 = 'd0000021-0000-4000-8000-000000000001';
const D2 = 'd0000021-0000-4000-8000-000000000002';
const D3 = 'd0000021-0000-4000-8000-000000000003';
const D4 = 'd0000021-0000-4000-8000-000000000004';

function servicesPool(stale) {
  const statements = [];
  return {
    statements,
    request() {
      const i = {};
      const r = {
        input(k, _t, v) { i[k] = v; return r; },
        async query(text) {
          statements.push({ text, inputs: { ...i } });
          if (/FROM arion\.gbp_reply_draft\s+WHERE tenant_id = @t AND status = N'new' AND created_at </.test(text)) return { recordset: stale };
          if (/OUTPUT INSERTED\.run_id/.test(text)) return { recordset: [{ run_id: 'run-1' }] };
          return { recordset: [] };
        },
      };
      return r;
    },
  };
}

const row = (draft_id, held_reason = null) => ({ draft_id, site_id: 's1', gbp_review_id: `g-${draft_id.slice(-1)}`, star_rating: 5, held_reason });
const NO_LIVE = async () => ({ ok: true, live: new Set() });

async function ring(stale, { ceiling = async () => ({ allowed: true }), spend = async () => ({ ok: true }) } = {}) {
  const events = [];
  const lines = [];
  const asked = { ceiling: 0, spend: [] };
  const n = await reRingWaiting(servicesPool(stale), {
    tenantId: T,
    fireEvent: async (_p, e) => { events.push(e.payload.record_id); return 'ev'; },
    runsFor: NO_LIVE,
    ceiling: async (...a) => { asked.ceiling += 1; return ceiling(...a); },
    spend: async (_p, _t, action) => { asked.spend.push(action); return spend(); },
    log: (m) => lines.push(m),
  });
  return { n, events, lines, asked };
}

test('MUTATION guard: a review stopped by the ceiling is not rung again while the ceiling holds; one log line, no run', async () => {
  const r = await ring([row(D1, 'ceiling'), row(D2, 'ceiling'), row(D3)], { ceiling: async () => ({ allowed: false, message: 'over' }) });
  assert.deepEqual(r.events, [D3], 'only the review with no standing stop rings');
  assert.equal(r.n, 1);
  assert.equal(r.asked.ceiling, 1, 'the ceiling is asked once for the business');
  assert.deepEqual(r.lines, [`business ${T}: 2 reviews waiting for ARION's Reviews role were not put back on the bus: ${REVIEW_RUN_WORDS.CEILING}`]);
});

test('the ceiling clears: the same reviews ring again, and nothing is logged', async () => {
  const r = await ring([row(D1, 'ceiling'), row(D2, 'ceiling')]);
  assert.deepEqual(r.events, [D1, D2]);
  assert.deepEqual(r.lines, []);
});

test('MUTATION guard: a spend stop holds the review until the spend check passes, and the check is the review reply action', async () => {
  const stopped = await ring([row(D1, 'spend_stopped'), row(D2, 'insufficient_credits')], { spend: async () => ({ ok: false, code: 'insufficient_credits' }) });
  assert.deepEqual(stopped.events, []);
  assert.deepEqual(stopped.asked.spend, ['arion.review_reply'], 'asked once, for the action the answer spends on');
  assert.equal(stopped.lines.length, 1);
  assert.match(stopped.lines[0], new RegExp(`2 reviews .* not put back on the bus: ${REVIEW_RUN_WORDS.NO_CREDITS.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
  const cleared = await ring([row(D1, 'spend_stopped'), row(D2, 'insufficient_credits')]);
  assert.deepEqual(cleared.events, [D1, D2]);
});

test('a plan stop rings: the intake re-checked the plan for this business before the re-ring, so it has cleared', async () => {
  const r = await ring([row(D1, 'not_in_plan'), row(D2, 'plan_held')]);
  assert.deepEqual(r.events, [D1, D2]);
  assert.equal(r.asked.ceiling + r.asked.spend.length, 0, 'no check is asked for a plan stop');
});

test('no standing stop on any row: nothing extra is asked, every row rings as before', async () => {
  const r = await ring([row(D1), row(D2, 'low_star'), row(D4)]);
  assert.deepEqual(r.events, [D1, D2, D4]);
  assert.equal(r.asked.ceiling + r.asked.spend.length, 0);
});

test('a check that cannot be read rings as usual (the answer checks everything again)', async () => {
  const r = await ring([row(D1, 'ceiling'), row(D2, 'spend_stopped')], {
    ceiling: async () => { throw new Error('db down'); },
    spend: async () => { throw new Error('db down'); },
  });
  assert.deepEqual(r.events, [D1, D2]);
});

/* ── the answer notes the cause on the 'new' row ───────────────────────── */

function answerPool() {
  const statements = [];
  return {
    statements,
    request() {
      const i = {};
      const r = {
        input(k, _t, v) { i[k] = v; return r; },
        async query(text) {
          statements.push({ text, inputs: { ...i } });
          if (/OUTPUT INSERTED\.run_id/.test(text)) return { recordset: [{ run_id: 'run-2' }] };
          return { recordset: [] };
        },
      };
      return r;
    },
  };
}
const REVIEW_ROW = { draft_id: D1, tenant_id: T, site_id: 's1', gbp_review_id: 'g-1', reviewer_name: 'Lee', star_rating: 5, review_text: 'Great.', status: 'new' };
const JS = jobState(T, 'arion.reviews', { mode: 'review' });
const notes = (pool) => pool.statements.filter((x) => /UPDATE arion\.gbp_reply_draft SET held_reason = @reason, held_words = @words/.test(x.text));

test('MUTATION guard: an answer stopped by the ceiling notes the cause on the review, only while it is still new', async () => {
  const pool = answerPool();
  const out = await answerReviewRow(pool, { tenantId: T, row: REVIEW_ROW, js: JS }, {
    getEntitlements: ALLOW_ALL, ceiling: async () => ({ allowed: false, message: 'over' }), markBreached: async () => {},
  });
  assert.equal(out.code, ANSWER_CODE.CEILING);
  const n = notes(pool);
  assert.equal(n.length, 1);
  assert.deepEqual([n[0].inputs.id, n[0].inputs.t, n[0].inputs.reason, n[0].inputs.words], [D1, T, 'ceiling', REVIEW_RUN_WORDS.CEILING]);
  assert.match(n[0].text, /WHERE draft_id = @id AND tenant_id = @t AND status = N'new';/);
});

test('an answer stopped by a spend stop notes it too; a draft that failed for another reason notes nothing', async () => {
  const base = { getEntitlements: ALLOW_ALL, ceiling: async () => ({ allowed: true }), briefFor: async () => ({ ok: true, brief: { fields: {} } }) };
  const js = jobState(T, 'arion.reviews', { mode: 'review' });
  const spendPool = answerPool();
  const spent = await answerReviewRow(spendPool, { tenantId: T, row: REVIEW_ROW, js }, { ...base, draft: async () => ({ ok: false, code: 'argus_spend_disabled' }) });
  assert.equal(spent.code, ANSWER_CODE.SPEND);
  assert.deepEqual(notes(spendPool).map((x) => [x.inputs.reason, x.inputs.words]), [['spend_stopped', REVIEW_RUN_WORDS.SPEND_OFF]]);
  const failPool = answerPool();
  await answerReviewRow(failPool, { tenantId: T, row: REVIEW_ROW, js }, { ...base, draft: async () => ({ ok: false, code: 'provider_error' }) });
  assert.equal(notes(failPool).length, 0, 'a passing failure is not a standing stop');
});

test('the standing stops are the plan, the ceiling and the spend stops; spendCheck is the meter\'s own first checks', async () => {
  assert.deepEqual([...STANDING_STOP_CODES], ['not_in_plan', 'plan_held', 'ceiling', 'spend_stopped', 'insufficient_credits']);
  assert.equal(typeof spendCheck, 'function');
});
