// test/flow-actions.test.mjs — ARION's steps in the one flow builder (flow phase 3).
//
// platform-api's engine POSTs /internal/flow-actions/<step> with
// PLATFORM_INTERNAL_TOKEN. Every handler here runs against a stubbed pool (the
// claim table arion.flow_action_log is held in memory with the same rules) and
// stubbed runners; nothing reaches a database, Google, WordPress or LUMEN.
//
// MUTATIONS (each turned this file red, then was restored):
//   1. the guard's compare removed (any token passes)            -> "a wrong token is 401"
//   2. the guard's "unset -> 503" removed                         -> "no token configured is 503"
//   3. send-inquiry-to-spark without the form-set-up question     -> "a form not set up is never sent"
//   4. send-inquiry-to-spark sending on an undecided subscription -> "an undecided subscription holds"
//   5. once() not checking the claim (a second call runs again)   -> "a second call for the same run and step"
//   6. a retryable failure keeping the claim                      -> "a failure the engine retries lets go"
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  makeFlowActionHandlers, writerAnswer, reviewsAnswer, leadFromInquiry, formAnswer, answerEquals, parseBody, WORDS,
} from '../lib/flowActions.js';
import { flowActionGuard } from '../routes/internal/flowActions.js';
import { postWebsiteLead } from '../lib/sparkIntake.js';
import { reviewReceived, REVIEW_RECEIVED_EVENT } from '../lib/gbpReplyRunner.js';

const T = 'a0000001-0000-4000-8000-000000000001';
const RUN = 'b0000001-0000-4000-8000-000000000001';
const SUB = 'c0000001-0000-4000-8000-000000000001';
const SITE = 'd0000001-0000-4000-8000-000000000001';
const body = (extra = {}) => ({ tenant_id: T, flow_run_id: RUN, node_id: 'n1', config: {}, ...extra });

/** A pool with arion.flow_action_log in memory, and the other reads answered by `answers`. */
function fakePool(answers = {}) {
  const log = new Map();
  const statements = [];
  const pool = {
    log, statements,
    request() {
      const inputs = {};
      return {
        input(name, _type, value) { inputs[name] = value; return this; },
        async query(text) {
          statements.push({ text, inputs: { ...inputs } });
          const key = `${inputs.r}|${inputs.n}`;
          if (/INSERT INTO arion\.flow_action_log/.test(text)) {
            const row = log.get(key);
            if (!row) { log.set(key, { status: 'working', stale: false, result_json: null }); return { recordset: [{ state: 'claimed' }] }; }
            if (row.status === 'working' && row.stale) { row.stale = false; return { recordset: [{ state: 'claimed' }] }; }
            return { recordset: [{ state: row.status === 'done' ? 'done' : 'in_flight', result_json: row.result_json }] };
          }
          if (/SET status = N'done'/.test(text)) { const row = log.get(key); row.status = 'done'; row.result_json = inputs.res; return { rowsAffected: [1] }; }
          if (/SET created_at = DATEADD\(MINUTE, -@stale/.test(text)) { const row = log.get(key); if (row && row.status === 'working') row.stale = true; return { rowsAffected: [1] }; }
          for (const [re, fn] of Object.entries(answers)) {
            if (new RegExp(re).test(text)) return { recordset: typeof fn === 'function' ? fn(inputs, text) : fn, rowsAffected: [1] };
          }
          return { recordset: [], rowsAffected: [0] };
        },
      };
    },
  };
  return pool;
}

/* ── the door ─────────────────────────────────────────────────────────── */

function runGuard(env, headers) {
  let status = null; let sent = null; let passed = false;
  const res = { status(s) { status = s; return this; }, json(b) { sent = b; return this; } };
  flowActionGuard(env)({ headers }, res, () => { passed = true; });
  return { status, sent, passed };
}

test('the door: no token configured is 503 (fail closed), a wrong or missing token is 401, the platform token passes', () => {
  const unset = runGuard({}, { 'x-internal-token': 'anything' });
  assert.equal(unset.status, 503);
  assert.equal(unset.passed, false);
  const wrong = runGuard({ PLATFORM_INTERNAL_TOKEN: 'right-token' }, { 'x-internal-token': 'wrong-token' });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.passed, false);
  const missing = runGuard({ PLATFORM_INTERNAL_TOKEN: 'right-token' }, {});
  assert.equal(missing.status, 401);
  const ingest = runGuard({ PLATFORM_INTERNAL_TOKEN: 'right-token', ARION_INGEST_KEY: 'ingest' }, { 'x-internal-token': 'ingest' });
  assert.equal(ingest.status, 401, "arion's own ingest key does not open the flow door");
  const ok = runGuard({ PLATFORM_INTERNAL_TOKEN: 'right-token' }, { 'x-internal-token': 'right-token' });
  assert.equal(ok.passed, true);
});

test('a body without the business GUID is a 400 with the sentence', () => {
  const p = parseBody({ tenant_id: 'nope' });
  assert.equal(p.answer.status, 400);
  assert.equal(p.answer.body.retry, false);
  assert.equal(p.answer.body.message, WORDS.badBusiness);
});

/* ── ask-web-writer ───────────────────────────────────────────────────── */

test('ask-web-writer runs the content tick for THIS business and the asked jobs, through the team run path', async () => {
  const pool = fakePool({ content_agent_run_log: [{ cost_usd: 0, price_usd_monthly: null }] });
  const calls = [];
  const h = makeFlowActionHandlers({
    env: {}, getPool: async () => pool,
    runTick: async (args) => { calls.push(args); return { results: [{ tenantId: T.toUpperCase(), jobKey: 'arion.blog_posts', status: 'completed', drafted: 2 }], productOff: { skipped: [] } }; },
    checkMargin: async () => ({ verdict: 'ok' }), MARGIN: { BREACH: 'cost_exceeds_60pct_of_price' },
  });
  const out = await h['ask-web-writer'](body({ config: { job: 'blog_posts' } }));
  assert.equal(out.status, 200);
  assert.equal(out.body.ok, true);
  assert.equal(out.body.outcome, 'drafted');
  assert.equal(out.body.message, WORDS.drafted(2));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].tenantFilter, T, 'one business, never the fleet');
  assert.deepEqual(calls[0].jobKeys, ['arion.blog_posts']);
  assert.equal(calls[0].triggerSource, 'flow');
});

test('a second call for the same run and step answers what the first did and runs nothing (MUTATION 5)', async () => {
  const pool = fakePool();
  let ticks = 0;
  const h = makeFlowActionHandlers({
    env: {}, getPool: async () => pool,
    runTick: async () => { ticks++; return { results: [{ tenantId: T, jobKey: 'arion.blog_posts', status: 'completed', drafted: 1 }] }; },
    checkMargin: async () => ({ verdict: 'ok' }), MARGIN: { BREACH: 'x' },
  });
  await h['ask-web-writer'](body({ config: { job: 'both' } }));
  const again = await h['ask-web-writer'](body({ config: { job: 'both' } }));
  assert.equal(ticks, 1, 'the posts are drafted once');
  assert.equal(again.body.ok, true);
  assert.equal(again.body.detail.duplicate, true);
});

test('a step still working for this run answers in_flight (retry) and runs nothing', async () => {
  const pool = fakePool();
  pool.log.set(`${RUN}|n1`, { status: 'working', stale: false });
  let ticks = 0;
  const h = makeFlowActionHandlers({ env: {}, getPool: async () => pool, runTick: async () => { ticks++; return {}; } });
  const out = await h['ask-web-writer'](body({ config: { job: 'both' } }));
  assert.equal(out.body.ok, false);
  assert.equal(out.body.error, 'in_flight');
  assert.equal(out.body.retry, true);
  assert.equal(ticks, 0);
});

test('unreadable job switches: retry, nothing written, and a failure the engine retries lets go of the claim (MUTATION 6)', async () => {
  const pool = fakePool();
  let ticks = 0;
  const h = makeFlowActionHandlers({ env: {}, getPool: async () => pool, runTick: async () => { ticks++; return { jobStateUnreadable: true }; } });
  const first = await h['ask-web-writer'](body({ config: { job: 'both' } }));
  assert.equal(first.body.ok, false);
  assert.equal(first.body.retry, true);
  assert.equal(pool.log.get(`${RUN}|n1`).stale, true, 'the claim is let go');
  const second = await h['ask-web-writer'](body({ config: { job: 'both' } }));
  assert.equal(ticks, 2, 'the retry runs again');
  assert.equal(second.body.retry, true);
});

test('the web writer paused for everyone (CONTENT_AGENT_DISABLED) answers paused and reads nothing', async () => {
  let asked = false;
  const h = makeFlowActionHandlers({ env: { CONTENT_AGENT_DISABLED: '1' }, getPool: async () => { asked = true; return fakePool(); } });
  const out = await h['ask-web-writer'](body({ config: { job: 'both' } }));
  assert.equal(out.body.outcome, 'paused');
  assert.equal(out.body.skipped, true);
  assert.equal(asked, false);
});

test('an unknown job is a 400; jobs off and a stopped writer are skips with the sentence', async () => {
  const h = makeFlowActionHandlers({ env: {}, getPool: async () => fakePool() });
  assert.equal((await h['ask-web-writer'](body({ config: { job: 'novels' } }))).status, 400);
  assert.deepEqual(writerAnswer({ results: [] }, T), { ok: true, skipped: true, outcome: 'jobs_off', message: WORDS.writerJobsOff });
  const stopped = writerAnswer({ results: [{ tenantId: T, status: 'skipped_halted', reason: 'cost ceiling' }] }, T);
  assert.equal(stopped.outcome, 'stopped');
  assert.match(stopped.message, /cost ceiling/);
  const off = writerAnswer({ results: [], productOff: { skipped: [{ tenantId: T, note: 'ARION is not in your plan, so the web person did not write anything.' }] } }, T);
  assert.equal(off.outcome, 'product_off');
  assert.equal(writerAnswer({ results: [{ tenantId: T, status: 'tick_error' }] }, T).retry, true);
  const blocked = writerAnswer({ results: [{ tenantId: T, jobKey: 'arion.blog_posts', status: 'completed', outcome: 'blocked', words: 'Add your services first.', drafted: 0 }] }, T);
  assert.equal(blocked.outcome, 'nothing_drafted');
  assert.equal(blocked.message, 'Add your services first.');
});

test("a run past the 60% margin line tells the founder through the one alert gate, as the fleet report did", async () => {
  const pool = fakePool();
  const sent = [];
  const h = makeFlowActionHandlers({
    env: {}, getPool: async () => pool,
    runTick: async () => ({ results: [{ tenantId: T, jobKey: 'arion.blog_posts', status: 'completed', drafted: 1 }] }),
    checkMargin: async () => ({ verdict: 'cost_exceeds_60pct_of_price', message: 'MARGIN BREACH: 71%' }),
    MARGIN: { BREACH: 'cost_exceeds_60pct_of_price' },
    notify: async ({ alerts }) => { sent.push(...alerts); return []; },
  });
  const out = await h['ask-web-writer'](body({ config: { job: 'both' } }));
  assert.equal(out.body.ok, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].failure_mode, 'MARGIN');
  assert.equal(sent[0].tenantId, T);
});

/* ── ask-review-replies ──────────────────────────────────────────────── */

test('ask-review-replies runs the review job for this business; job off is a skip; a failed run retries', async () => {
  const pool = fakePool();
  const seen = [];
  const h = makeFlowActionHandlers({
    env: {}, getPool: async () => pool,
    runReviewReplyTick: async (_pool, _log, deps) => { seen.push(deps); return { runs: [{ tenantId: T, outcome: 'completed', drafted: 3, held: 2, posted: 1 }] }; },
  });
  const out = await h['ask-review-replies'](body());
  assert.equal(out.body.outcome, 'answered');
  assert.equal(out.body.message, WORDS.reviewsAnswered(3, 2));
  assert.equal(seen[0].tenantFilter, T);
  assert.equal(seen[0].triggerSource, 'flow');
  assert.equal(reviewsAnswer({ runs: [] }, T).outcome, 'job_off');
  assert.equal(reviewsAnswer({ runs: [{ tenantId: T, outcome: 'failed' }] }, T).retry, true);
  assert.equal(reviewsAnswer({ jobStateUnreadable: true }, T).retry, true);
  assert.equal(reviewsAnswer({ runs: [{ tenantId: T, outcome: 'nothing_due', drafted: 0 }] }, T).outcome, 'nothing_new');
});

/* ── publish-post ────────────────────────────────────────────────────── */

test('publish-post: nothing approved is a skip; the oldest approved post goes through the approval gate; a refusal names itself', async () => {
  const none = makeFlowActionHandlers({ env: {}, getPool: async () => fakePool({ 'FROM arion\\.content_agent_output': [] }) });
  const skipped = await none['publish-post'](body());
  assert.equal(skipped.body.outcome, 'nothing_approved');

  const published = [];
  const yes = makeFlowActionHandlers({
    env: {}, getPool: async () => fakePool({ 'FROM arion\\.content_agent_output': [{ output_id: 'e0000001-0000-4000-8000-000000000001' }] }),
    publishApproved: async (args) => { published.push(args); return { ok: true, postUrl: 'https://example.test/post', wordpressPostId: 7 }; },
  });
  const ok = await yes['publish-post'](body());
  assert.equal(ok.body.outcome, 'published');
  assert.equal(ok.body.detail.post_url, 'https://example.test/post');
  assert.equal(published[0].tenantId, T);

  const notLive = makeFlowActionHandlers({
    env: {}, getPool: async () => fakePool({ 'FROM arion\\.content_agent_output': [{ output_id: 'e0000001-0000-4000-8000-000000000001' }] }),
    publishApproved: async () => ({ ok: false, alert: { code: 'not_live', message: 'Posts go on a website only from the live service.' } }),
  });
  const nl = await notLive['publish-post'](body());
  assert.equal(nl.body.ok, false);
  assert.equal(nl.body.retry, false);

  const broke = makeFlowActionHandlers({
    env: {}, getPool: async () => fakePool({ 'FROM arion\\.content_agent_output': [{ output_id: 'e0000001-0000-4000-8000-000000000001' }] }),
    publishApproved: async () => ({ ok: false, alert: { code: 'plugin_call_failed', message: 'The website refused it.' } }),
  });
  assert.equal((await broke['publish-post'](body())).body.retry, true);
});

/* ── send-inquiry-to-spark: the capture wall, never around it ─────────── */

const INQUIRY = { id: SUB, site_id: SITE, form_id: 'contact', form_type: 'contact', first_name: 'Dana', last_name: 'Ruiz', email: 'dana@example.com', phone: null, message: 'Need a quote', raw_fields: '{"service":"Roof repair"}', utm_source: null, utm_medium: null, utm_campaign: null };

function inquiryHandlers({ spark = 'owned', formSetUp = true, post = null } = {}) {
  const pool = fakePool({ 'FROM arion\\.site_form_submission': [INQUIRY] });
  const posted = [];
  const gate = {
    CAPTURE_WORDS: { SPARK_OFF: 'SPARK is not in the plan.', SPARK_HELD: 'Could not confirm SPARK.', FORM_OFF: 'This form is not set up to send to the SPARK inbox.' },
    entitlementsFor: async () => ({}),
    productState: () => spark,
    loadFormConfig: async () => (formSetUp ? { form_type: 'contact' } : null),
  };
  const h = makeFlowActionHandlers({
    env: {}, getPool: async () => pool, captureGate: gate,
    postWebsiteLead: post || (async (lead) => { posted.push(lead); return { ok: true, body: { result: 'created', lead_id: 41 } }; }),
  });
  return { h, pool, posted };
}
const inquiry = (extra = {}) => body({ record: { type: 'form_submission', id: SUB }, ...extra });

test('send-inquiry-to-spark: SPARK in the plan and the form set up -> the lead goes to the intake, the row is marked processed', async () => {
  const { h, pool, posted } = inquiryHandlers();
  const out = await h['send-inquiry-to-spark'](inquiry());
  assert.equal(out.body.ok, true);
  assert.equal(out.body.outcome, 'sent');
  assert.equal(out.body.detail.lead_id, 41);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].external_ref, SUB, 'idempotent at the far end on the website row id');
  assert.equal(posted[0].kind, 'form');
  assert.equal(posted[0].email, 'dana@example.com');
  assert.ok(pool.statements.some((s) => /UPDATE arion\.site_form_submission SET processed = 1/.test(s.text)));
});

test('a form not set up is never sent to SPARK (MUTATION 3)', async () => {
  const { h, posted } = inquiryHandlers({ formSetUp: false });
  const out = await h['send-inquiry-to-spark'](inquiry());
  assert.equal(out.body.skipped, true);
  assert.equal(out.body.outcome, 'form_not_set_up');
  assert.equal(posted.length, 0);
});

test('SPARK not in the plan: kept on the website record, nothing sent', async () => {
  const { h, posted } = inquiryHandlers({ spark: 'not_owned' });
  const out = await h['send-inquiry-to-spark'](inquiry());
  assert.equal(out.body.outcome, 'spark_not_owned');
  assert.equal(posted.length, 0);
});

test('an undecided subscription holds: retry, nothing sent (MUTATION 4)', async () => {
  const { h, posted } = inquiryHandlers({ spark: 'undecided' });
  const out = await h['send-inquiry-to-spark'](inquiry());
  assert.equal(out.body.ok, false);
  assert.equal(out.body.retry, true);
  assert.equal(posted.length, 0);
});

test("SPARK's own wall says not captured -> a skip; SPARK unavailable -> retry and the row stays unprocessed", async () => {
  const nc = inquiryHandlers({ post: async () => ({ ok: true, body: { result: 'not_captured', reason: 'SPARK ended.' } }) });
  const a = await nc.h['send-inquiry-to-spark'](inquiry());
  assert.equal(a.body.skipped, true);
  assert.equal(a.body.message, 'SPARK ended.');
  const down = inquiryHandlers({ post: async () => ({ ok: false, error: 'intake_refused', retry: true, message: 'SPARK could not take the inquiry just now (503).' }) });
  const b = await down.h['send-inquiry-to-spark'](inquiry());
  assert.equal(b.body.retry, true);
  assert.ok(!down.pool.statements.some((s) => /SET processed = 1/.test(s.text)));
});

test('send-inquiry-to-spark without the inquiry the flow started from is refused, not guessed', async () => {
  const { h, posted } = inquiryHandlers();
  const out = await h['send-inquiry-to-spark'](body());
  assert.equal(out.body.ok, false);
  assert.equal(out.body.retry, false);
  assert.equal(posted.length, 0);
});

test('leadFromInquiry: a booking request carries its date and notes; a form carries its answers', () => {
  const form = leadFromInquiry(T, { type: 'form_submission', id: SUB }, INQUIRY);
  assert.equal(form.service_type, 'Roof repair');
  assert.deepEqual(form.fields_json, { service: 'Roof repair' });
  const booking = leadFromInquiry(T, { type: 'booking_request', id: SUB }, { ...INQUIRY, preferred_date: '2026-11-02', preferred_time: 'morning', service_type: 'Cleaning' });
  assert.equal(booking.kind, 'booking');
  assert.equal(booking.preferred_date, '2026-11-02');
  assert.equal(booking.notes, 'Need a quote');
});

/* ── the splits ──────────────────────────────────────────────────────── */

test('Form answer is: field names and words compare without caring about capitals; a list matches any item', async () => {
  assert.equal(formAnswer(INQUIRY, 'Service'), 'Roof repair');
  assert.equal(formAnswer(INQUIRY, 'email'), 'dana@example.com');
  assert.equal(answerEquals('Roof Repair ', 'roof repair'), true);
  assert.equal(answerEquals(['Gutters', 'Roof repair'], 'roof repair'), true);
  assert.equal(answerEquals(undefined, 'x'), false);
  const { h } = inquiryHandlers();
  const yes = await h['read-form-field'](inquiry({ config: { field: 'service', equals: 'ROOF REPAIR' } }));
  assert.equal(yes.body.outcome, 'yes');
  const no = await h['read-form-field'](inquiry({ config: { field: 'service', equals: 'gutters' } }));
  assert.equal(no.body.outcome, 'no');
  const bad = await h['read-form-field'](inquiry({ config: { equals: 'x' } }));
  assert.equal(bad.body.retry, false);
});

test('Review has at least: yes at or above the stars, no below; a missing review is refused', async () => {
  const pool = fakePool({ 'FROM arion\\.gbp_reply_draft': (inputs) => (inputs.id === SUB ? [{ star_rating: 4 }] : []) });
  const h = makeFlowActionHandlers({ env: {}, getPool: async () => pool });
  const rec = { record: { type: 'review', id: SUB } };
  assert.equal((await h['read-review-stars'](body({ ...rec, config: { gte: 4 } }))).body.outcome, 'yes');
  assert.equal((await h['read-review-stars'](body({ ...rec, config: { gte: 5 } }))).body.outcome, 'no');
  const gone = await h['read-review-stars'](body({ record: { type: 'review', id: RUN }, config: { gte: 3 } }));
  assert.equal(gone.body.ok, false);
});

/* ── the bus events that start ARION flows ───────────────────────────── */

test('a new review is put on the bus once, with the reply row as its record and no words or name; a bus failure costs the review nothing', async () => {
  const events = [];
  await reviewReceived(async (_pool, e) => { events.push(e); return 'evt'; }, {}, { tenantId: T, siteId: SITE, draftId: SUB, review: { reviewId: 'g-1', reviewerName: 'Pat', comment: 'Great' }, stars: 5 });
  assert.equal(events.length, 1);
  assert.equal(events[0].eventType, REVIEW_RECEIVED_EVENT);
  assert.equal(events[0].eventRefId, SUB);
  assert.deepEqual(events[0].payload, { record_type: 'review', record_id: SUB, site_id: SITE, review_id: 'g-1', stars: 5 });
  assert.equal(await reviewReceived(async () => { throw new Error('bus down'); }, {}, { tenantId: T, draftId: SUB, review: {}, stars: 3 }), null);
  const none = [];
  await reviewReceived(async (_p, e) => { none.push(e); }, {}, { tenantId: T, draftId: 'd1', review: {}, stars: 3 });
  assert.equal(none.length, 0, 'only a real row id is a record');
});

/* ── SPARK's intake client ───────────────────────────────────────────── */

test("postWebsiteLead: not configured, 503 and no answer retry; a 400 does not; a 200 is the body; never throws", async () => {
  const lead = { tenant_id: T, external_ref: SUB };
  assert.equal((await postWebsiteLead(lead, { env: {} })).retry, true);
  const env = { LUMEN_API_BASE_URL: 'http://lumen.test/', LUMEN_INTERNAL_SERVICE_TOKEN: 'tok' };
  const calls = [];
  const fetchImpl = (status, json) => async (url, init) => { calls.push({ url, init }); return { ok: status < 300, status, json: async () => json }; };
  const ok = await postWebsiteLead(lead, { env, fetchImpl: fetchImpl(200, { result: 'created', lead_id: 9 }) });
  assert.deepEqual(ok, { ok: true, status: 200, body: { result: 'created', lead_id: 9 } });
  assert.equal(calls[0].url, 'http://lumen.test/api/v1/internal/intake/website');
  assert.equal(calls[0].init.headers['x-internal-token'], 'tok');
  assert.equal((await postWebsiteLead(lead, { env, fetchImpl: fetchImpl(503, {}) })).retry, true);
  assert.equal((await postWebsiteLead(lead, { env, fetchImpl: fetchImpl(400, { error: 'bad' }) })).retry, false);
  assert.equal((await postWebsiteLead(lead, { env, fetchImpl: async () => { throw new Error('ECONNREFUSED'); } })).retry, true);
});
