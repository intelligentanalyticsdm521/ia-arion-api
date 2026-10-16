// Phase B fix round 5, arion-api (D-WAKE-BEFORE-HELD, the skeptic's round-4
// minor): a draft that finishes fast can send its wake-up while platform-api's
// engine is still saving the held step. platform-api then answers 409 busy
// (reason "busy"; until both sides land together, a 409 whose run is still
// "active"). wakeFlow sends the drafted wake-up again after 2, 4 and 8
// seconds through a stubbed timer and writes resume_error only after the last
// try. A 409 not_held for a run that is done is not retried. HTTP, the
// database and the timer are stubbed.
//
// Mutations (each made once, this file red, restored):
//   lib/roles/holds.js: the retry loop removed (`for (const ms of WAKE_RETRY_MS)` -> `for (const ms of [])`)
//     -> "MUTATION guard: a busy 409 is tried again ..." RED
//   lib/roles/holds.js: isBusyAnswer answers true for every 409 (not_held retried)
//     -> "MUTATION guard: a 409 not_held for a run that is done is not tried again" RED
//   lib/roles/holds.js: the not_held code check removed (an active run with reason not_held read as busy)
//     -> "MUTATION guard: platform-api's reason not_held is not tried again, even while the run is active" RED
import test from 'node:test';
import assert from 'node:assert/strict';
import { wakeFlow, isBusyAnswer, WAKE_RETRY_MS } from '../lib/roles/holds.js';

const RUN = 'b0000051-0000-4000-8000-000000000051';
const env = { PLATFORM_API_URL: 'https://platform.test', PLATFORM_INTERNAL_TOKEN: 'platform-token' };

function seams(answers) {
  const calls = [];
  const sleeps = [];
  const notes = [];
  const pool = {
    request() {
      const i = {};
      const r = {
        input(k, _t, v) { i[k] = v; return r; },
        async query(text) {
          if (/SET resume_sent_at/.test(text)) notes.push({ id: i.id, sent: i.sent, err: i.err });
          return { recordset: [], rowsAffected: [1] };
        },
      };
      return r;
    },
  };
  const fetchImpl = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    const a = answers[Math.min(calls.length - 1, answers.length - 1)];
    return { status: a.status, json: async () => a.body || {} };
  };
  const sleep = async (ms) => { sleeps.push(ms); };
  return { calls, sleeps, notes, pool, opts: { env, fetchImpl, sleep } };
}

const busyActive = { status: 409, body: { error: 'not_held', resumed: false, status: 'active', reason: 'This run is not held (it is active).' } };
const busyReason = { status: 409, body: { error: 'not_held', resumed: false, status: 'active', reason: 'busy', message: 'The engine is on this step right now and has not saved its answer yet. Send this again in a moment.', next_check_ms: 2000 } };
const notHeldActive = { status: 409, body: { error: 'not_held', resumed: false, status: 'active', reason: 'not_held', message: 'The run has moved past that step.' } };
const done = { status: 409, body: { error: 'not_held', resumed: false, status: 'done', reason: 'This run is not held (it is done).', message: 'This run is not held (it is done).' } };
const ok = { status: 200, body: { resumed: true, drafted: true } };

test('MUTATION guard: a busy 409 is tried again after 2 and 4 seconds and the run is woken; no resume_error is written', async () => {
  const s = seams([busyActive, busyActive, ok]);
  const out = await wakeFlow(s.pool, { holdId: 7, flowRunId: RUN, nodeId: 'n1', drafted: true }, s.opts);
  assert.equal(out.resumed, true);
  assert.equal(s.calls.length, 3);
  assert.deepEqual(s.sleeps, [2000, 4000]);
  assert.ok(s.calls.every((c) => c.body.drafted === true && c.body.flow_run_id === RUN && c.body.node_id === 'n1'));
  assert.equal(s.notes.length, 1, 'the hold is written once, after the tries');
  assert.equal(s.notes[0].err, null);
  assert.ok(s.notes[0].sent instanceof Date);
});

test('MUTATION guard: a busy 409 is tried again up to 3 more times (2, 4, 8 seconds), then resume_error is written once', async () => {
  const s = seams([busyReason]);
  const out = await wakeFlow(s.pool, { holdId: 7, flowRunId: RUN, nodeId: 'n1', drafted: true }, s.opts);
  assert.equal(out.resumed, false);
  assert.equal(s.calls.length, 4);
  assert.deepEqual(s.sleeps, [2000, 4000, 8000]);
  assert.equal(s.notes.length, 1);
  assert.match(s.notes[0].err, /409/);
  assert.equal(s.notes[0].sent, null);
});

test('MUTATION guard: a 409 not_held for a run that is done is not tried again', async () => {
  const s = seams([done, ok]);
  const out = await wakeFlow(s.pool, { holdId: 7, flowRunId: RUN, nodeId: 'n1', drafted: true }, s.opts);
  assert.equal(out.resumed, false);
  assert.equal(s.calls.length, 1);
  assert.deepEqual(s.sleeps, []);
  assert.equal(s.notes.length, 1);
  assert.match(s.notes[0].err, /409.*done/);
});

test("MUTATION guard: platform-api's reason not_held is not tried again, even while the run is active", async () => {
  const s = seams([notHeldActive, ok]);
  const out = await wakeFlow(s.pool, { holdId: 7, flowRunId: RUN, nodeId: 'n1', drafted: true }, s.opts);
  assert.equal(out.resumed, false);
  assert.equal(s.calls.length, 1);
  assert.deepEqual(s.sleeps, []);
});

test('isBusyAnswer: reason busy, or a 409 whose run is active; never a 2xx, a 404 or a run that is done', () => {
  assert.equal(isBusyAnswer(409, busyReason.body), true);
  assert.equal(isBusyAnswer(409, busyActive.body), true);
  assert.equal(isBusyAnswer(409, { error: 'busy' }), true);
  assert.equal(isBusyAnswer(409, done.body), false);
  assert.equal(isBusyAnswer(409, notHeldActive.body), false, "platform-api's not_held code wins over an active run");
  assert.equal(isBusyAnswer(404, { error: 'not_found', status: null }), false);
  assert.equal(isBusyAnswer(200, { status: 'active' }), false);
  assert.equal(isBusyAnswer(409, null), false);
});

test("the owner's decision (no drafted flag) is sent once; the engine's next ask reads the decision", async () => {
  const s = seams([busyActive, ok]);
  const out = await wakeFlow(s.pool, { holdId: 7, flowRunId: RUN, nodeId: 'n1' }, s.opts);
  assert.equal(out.resumed, false);
  assert.equal(s.calls.length, 1);
  assert.deepEqual(s.sleeps, []);
});

test('the further tries are the 2, 4 and 8 seconds the brief names', () => {
  assert.deepEqual(WAKE_RETRY_MS, [2000, 4000, 8000]);
});
