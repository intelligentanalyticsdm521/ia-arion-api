// test/arion-phaseb-fixround2.test.mjs - agents phase B fix round 2 (16 Oct
// 2026, the skeptic's verdict on the fix round) for ARION:
//
//   M2  the Google review intake takes a review in ONLY while the business's
//       Reviews role flow is on (lib/team/roleFlow.js roleFlowOn, copied from
//       LUMEN); otherwise it leaves the review on Google for a later intake
//       (no 'new' row, nothing hidden). Every intake re-rings the bus for the
//       'new' rows older than 10 minutes that have no live flow run; a bus
//       write that fails is logged with the review's ids and left for the
//       re-ring. (Fix round 3 changed two things here, tested in
//       test/arion-phaseb-fixround3.test.mjs: a flow that is off writes a log
//       line instead of a run row, and a review whose run ended without an
//       answer is re-rung; recordsWithRuns became recordsWithLiveRuns.)
//       The activity list shows a 'new' row as "Waiting for ARION's Reviews
//       role" instead of hiding it.
//   minor  Blog Posts / Social Media: the skipped-drafts window starts over
//       after a posts_per_week change, so the same six drafts never lower the
//       cadence twice.
//
// Fake pools and stubbed platform answers only.
//
// MUTATIONS (each made once, this file run RED, restored byte for byte, GREEN):
//   see the "MUTATION guard" tests; the list is in the fix round's report.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SQL_SERVER = '';
process.env.SERVICES_SQL_SERVER = '';

const { runReviewReplyTick, reRingWaiting, reviewReceived, REVIEW_RUN_WORDS, REVIEW_RECEIVED_EVENT, RERING_AFTER_MINUTES, REVIEWS_ROLE } = await import('../lib/gbpReplyRunner.js');
const { roleFlowOn, recordsWithLiveRuns, ROLE_FLOW_STARTS } = await import('../lib/team/roleFlow.js');
const { normaliseReviewReplyRow, fetchReviewReplies, loadArionActivity, WAITING_FOR_ROLE_WORDS } = await import('../lib/agents/activity.js');
const { makeContentRunner, draftsSinceChange } = await import('../lib/roles/contentRoles.js');
const { fakeJobsOn } = await import('./helpers/team-job-fakes.mjs');
const { ALLOW_ALL } = await import('./helpers/feature-fakes.mjs');

const T = 'a0000009-0000-4000-8000-000000000009';
const D1 = 'd0000009-0000-4000-8000-000000000001';
const D2 = 'd0000009-0000-4000-8000-000000000002';
const D3 = 'd0000009-0000-4000-8000-000000000003';
const ALL_ON = async (product, ids) => ({ product, owned: [...ids], off: [], unknown: [], undecided: false, error: null });
const quiet = () => {};

/* ── roleFlowOn (the reader copied from LUMEN) ─────────────────────────── */

function platformPool(answer) {
  const seen = [];
  return {
    seen,
    request() {
      const i = {};
      const r = {
        input(k, _t, v) { i[k] = v; return r; },
        async query(text) { seen.push({ text, inputs: { ...i } }); const v = typeof answer === 'function' ? answer(text, i) : answer; if (v instanceof Error) throw v; return v; },
      };
      return r;
    },
  };
}

test('MUTATION guard: roleFlowOn reads the Reviews flow by its setting, its start and the start being switched on; a flow that cannot be read is not "on"', async () => {
  assert.equal(ROLE_FLOW_STARTS[REVIEWS_ROLE], 'arion.start_review_received');
  const on = platformPool({ recordset: [{ flow_id: 'F1' }] });
  assert.deepEqual(await roleFlowOn(T, REVIEWS_ROLE, { getPool: async () => on }), { ok: true, on: true, flow_id: 'F1' });
  assert.equal(on.seen[0].inputs.src, 'setting:role:arion.reviews');
  assert.equal(on.seen[0].inputs.start, 'arion.start_review_received');
  assert.match(on.seen[0].text, /f\.status = N'active'/);
  assert.match(on.seen[0].text, /st\.active = 1/);
  assert.deepEqual(await roleFlowOn(T, REVIEWS_ROLE, { getPool: async () => platformPool({ recordset: [] }) }), { ok: true, on: false, flow_id: null });
  assert.equal((await roleFlowOn(T, REVIEWS_ROLE, { getPool: async () => platformPool(new Error('down')) })).ok, false);
  assert.equal((await roleFlowOn('not-a-guid', REVIEWS_ROLE, { getPool: async () => on })).ok, false);
  assert.equal((await roleFlowOn(T, 'arion.blog', { getPool: async () => on })).ok, false);
});

test('recordsWithLiveRuns: the reviews that have a live flow run, lower-cased; a read that fails says so', async () => {
  const pool = platformPool({ recordset: [{ record_id: D1.toUpperCase() }] });
  const r = await recordsWithLiveRuns(T, 'review', [D1, D2], { getPool: async () => pool });
  assert.equal(r.ok, true);
  assert.deepEqual([...r.live], [D1]);
  assert.match(pool.seen[0].text, /FROM core\.flow_run/);
  assert.equal(pool.seen[0].inputs.rtype, 'review');
  assert.equal((await recordsWithLiveRuns(T, 'review', [D1], { getPool: async () => platformPool(new Error('down')) })).ok, false);
  assert.deepEqual([...(await recordsWithLiveRuns(T, 'review', [], {})).live], [], 'nothing to ask, nothing read');
});

/* ── the intake: only while the flow is on ─────────────────────────────── */

function intakeWorld({ stale = [] } = {}) {
  const statements = [];
  const pool = {
    request() {
      const i = {};
      const r = {
        input(k, _t, v) { i[k] = v; return r; },
        async query(text) {
          statements.push({ text, inputs: { ...i } });
          if (/FROM arion\.site\s+WHERE tenant_id IN/.test(text)) return { recordset: [{ tenant_id: T, site_id: 's1', gbp_location_name: 'locations/1', gbp_oauth_token_ref: 'ref' }] };
          if (/INSERT INTO arion\.gbp_reply_draft/.test(text)) return { recordset: [{ draft_id: D3 }] };
          if (/OUTPUT INSERTED\.run_id/.test(text)) return { recordset: [{ run_id: 'run-1' }] };
          if (/FROM arion\.gbp_reply_draft\s+WHERE tenant_id = @t AND status = N'new' AND created_at </.test(text)) return { recordset: stale };
          return { recordset: [] };
        },
      };
      return r;
    },
  };
  return { pool, statements };
}
const REVIEW = { reviewId: 'g-77', reviewerName: 'Lee', starRating: 5, comment: 'Great.' };
const tickDeps = (over = {}) => ({
  ownership: ALL_ON, getEntitlements: ALLOW_ALL,
  jobsOn: fakeJobsOn({ [T]: ['arion.reviews'] }),
  api: { fetchReviews: async () => ({ reviews: [REVIEW] }), replyToReview: async () => ({}) },
  runsFor: async () => ({ ok: true, live: new Set() }),
  ...over,
});

test('MUTATION guard: the Reviews role flow is off -> the review stays on Google: no new row, nothing on the bus, a log line says why', async () => {
  const w = intakeWorld();
  const events = [];
  const lines = [];
  const s = await runReviewReplyTick(w.pool, (m) => lines.push(m), tickDeps({
    flowOn: async () => ({ ok: true, on: false, flow_id: null }),
    fireEvent: async (_p, e) => { events.push(e); return 'ev'; },
  }));
  assert.equal(w.statements.some((x) => /INSERT INTO arion\.gbp_reply_draft/.test(x.text)), false, 'no new row nobody would answer');
  assert.equal(events.length, 0);
  assert.equal(s.taken, 0);
  assert.deepEqual(s.flowOff, [{ tenantId: T, words: REVIEW_RUN_WORDS.FLOW_OFF }]);
  assert.ok(lines.some((m) => m.includes(T) && m.includes(REVIEW_RUN_WORDS.FLOW_OFF)), lines.join(' | '));
});

test('MUTATION guard: a Reviews role flow that cannot be read is not "on": nothing is taken in, and the run says so', async () => {
  const w = intakeWorld();
  const s = await runReviewReplyTick(w.pool, quiet, tickDeps({ flowOn: async () => ({ ok: false, error: 'platform down' }) }));
  assert.equal(w.statements.some((x) => /INSERT INTO arion\.gbp_reply_draft/.test(x.text)), false);
  assert.equal(s.runs[0].reason, 'flow_unreadable');
  assert.equal(s.runs[0].words, REVIEW_RUN_WORDS.FLOW_UNREADABLE);
});

test('the flow is on -> the review is taken in as new and put on the bus with its row as the record', async () => {
  const w = intakeWorld();
  const events = [];
  const asked = [];
  const s = await runReviewReplyTick(w.pool, quiet, tickDeps({
    flowOn: async (tid, role) => { asked.push([tid, role]); return { ok: true, on: true, flow_id: 'F1' }; },
    fireEvent: async (_p, e) => { events.push(e); return 'ev'; },
  }));
  assert.deepEqual(asked, [[T, 'arion.reviews']]);
  assert.equal(s.taken, 1);
  assert.equal(events.length, 1);
  assert.equal(events[0].eventType, REVIEW_RECEIVED_EVENT);
  assert.equal(events[0].payload.record_id, D3);
});

/* ── the re-ring ───────────────────────────────────────────────────────── */

test('MUTATION guard: every intake re-rings the new rows older than 10 minutes that have no live flow run, once each, with the review as the record', async () => {
  const stale = [
    { draft_id: D1, site_id: 's1', gbp_review_id: 'g-1', star_rating: 5 },
    { draft_id: D2, site_id: 's1', gbp_review_id: 'g-2', star_rating: 4 },
  ];
  const w = intakeWorld({ stale });
  const events = [];
  const s = await runReviewReplyTick(w.pool, quiet, tickDeps({
    api: { fetchReviews: async () => ({ reviews: [] }), replyToReview: async () => ({}) },
    flowOn: async () => ({ ok: true, on: true, flow_id: 'F1' }),
    runsFor: async (_t, type, ids) => { assert.equal(type, 'review'); assert.deepEqual(ids, [D1, D2]); return { ok: true, live: new Set([D1]) }; },
    fireEvent: async (_p, e) => { events.push(e); return 'ev'; },
  }));
  assert.equal(RERING_AFTER_MINUTES, 10);
  const q = w.statements.find((x) => /status = N'new' AND created_at </.test(x.text));
  assert.equal(q.inputs.mins, 10);
  assert.deepEqual(events.map((e) => e.payload.record_id), [D2], 'the review with a live run is left to its run');
  assert.equal(events[0].eventType, REVIEW_RECEIVED_EVENT);
  assert.equal(events[0].payload.review_id, 'g-2');
  assert.equal(s.rerung, 1);
  assert.equal(s.runs[0].rerung, 1);
  const close = w.statements.find((x) => /UPDATE arion\.gbp_reply_run/.test(x.text));
  assert.match(close.inputs.notes, /put back on the bus/);
});

test('MUTATION guard: flow runs that cannot be read ring nothing this time (never a blind ring), and say so', async () => {
  const w = intakeWorld({ stale: [{ draft_id: D1, site_id: 's1', gbp_review_id: 'g-1', star_rating: 5 }] });
  const events = [];
  const errors = [];
  const n = await reRingWaiting(w.pool, { tenantId: T, fireEvent: async (_p, e) => { events.push(e); return 'ev'; }, runsFor: async () => ({ ok: false, error: 'platform down' }), errors });
  assert.equal(n, 0);
  assert.equal(events.length, 0);
  assert.match(errors[0], /re-ring .*platform down/);
});

test('MUTATION guard: a bus write that fails is logged with the row id and the Google review id, and left for the re-ring (never thrown)', async () => {
  const warned = [];
  const orig = console.warn;
  console.warn = (m) => warned.push(String(m));
  try {
    const id = await reviewReceived(async () => { throw new Error('bus down'); }, {}, { tenantId: T, siteId: 's1', draftId: D1, review: { reviewId: 'g-1' }, stars: 5 });
    assert.equal(id, null);
    const w = intakeWorld({ stale: [{ draft_id: D1, site_id: 's1', gbp_review_id: 'g-1', star_rating: 5 }] });
    const n = await reRingWaiting(w.pool, { tenantId: T, fireEvent: async () => { throw new Error('bus down'); }, runsFor: async () => ({ ok: true, live: new Set() }) });
    assert.equal(n, 0, 'a ring that failed is not counted');
  } finally {
    console.warn = orig;
  }
  assert.ok(warned.some((m) => m.includes(D1) && m.includes('g-1') && /rings it again/.test(m)), warned.join(' | '));
});

/* ── the activity list shows a waiting review ──────────────────────────── */

test('MUTATION guard: a new row shows as "Waiting for ARION\'s Reviews role", a note with nothing to decide', () => {
  const row = normaliseReviewReplyRow({ draft_id: D1, status: 'new', star_rating: 5, reviewer_name: 'Lee', review_text: 'Great.', reply_text: '', created_at: '2026-10-16T10:00:00Z' });
  assert.equal(row.status_label, "Waiting for ARION's Reviews role");
  assert.equal(row.kind, 'note');
  assert.equal(row.can_decide, false);
  assert.deepEqual(row.decide, {});
  assert.equal(row.hold_note, WAITING_FOR_ROLE_WORDS);
  assert.match(row.summary, /5-star review from Lee, waiting for ARION's Reviews role/);
});

test('MUTATION guard: the activity list reads the new rows (no status filter); Needs you still lists only rows with a button', async () => {
  const seen = [];
  const pool = { request() { const r = { input() { return r; }, async query(text) { seen.push(text); return { recordset: [] }; } }; return r; } };
  await fetchReviewReplies(pool, T, {});
  assert.doesNotMatch(seen[0], /status <> 'new'/);
  assert.doesNotMatch(seen[0], /status IN \('held','failed'\)/);
  await fetchReviewReplies(pool, T, { waiting: true });
  assert.match(seen[1], /status IN \('held','failed'\)/);
});

test('a waiting review is in the list but not counted as waiting for the owner', async () => {
  const rows = [{ draft_id: D1, status: 'new', star_rating: 5, created_at: '2026-10-16T10:00:00Z' }, { draft_id: D2, status: 'held', star_rating: 4, reply_text: 'Thanks', created_at: '2026-10-16T09:00:00Z' }];
  const pool = {
    request() {
      const r = {
        input() { return r; },
        async query(text) {
          if (/OBJECT_ID/.test(text)) return { recordset: [{ id: 1 }] };
          if (/FROM arion\.gbp_reply_draft/.test(text)) return { recordset: rows };
          return { recordset: [] };
        },
      };
      return r;
    },
  };
  const out = await loadArionActivity(pool, T, {});
  assert.equal(out.rows.length, 2);
  assert.equal(out.meta.waiting, 1, 'only the held reply waits for the owner');
});

/* ── Blog Posts / Social Media: the window starts over after a change ──── */

const DAY = 86400e3;
const NOW = Date.now();
const ago = (d) => new Date(NOW - d * DAY);

test('draftsSinceChange: only drafts written after the change count; never changed counts all; a bad date counts none', () => {
  const rows = [{ review_status: 'rejected', created_at: ago(1) }, { review_status: 'approved', created_at: ago(3) }, { review_status: 'rejected', created_at: ago(5) }];
  assert.deepEqual(draftsSinceChange(rows, ago(2)), ['rejected']);
  assert.deepEqual(draftsSinceChange(rows, null), ['rejected', 'approved', 'rejected']);
  assert.deepEqual(draftsSinceChange(rows, 'not a date'), []);
});

function learnWorld({ decided, changedAt = null, eventsFail = false }) {
  const asked = [];
  const pool = {
    request() {
      const i = {};
      const r = {
        input(k, _t, v) { i[k] = v; return r; },
        async query(text) {
          if (/FROM arion\.content_agent_output/.test(text)) return { recordset: decided };
          if (/FROM arion\.content_keyword_candidate/.test(text)) return { recordset: [] };
          return { recordset: [] };
        },
      };
      return r;
    },
  };
  const platform = platformPool((text, i) => {
    asked.push({ text, inputs: i });
    if (eventsFail) return new Error('platform down');
    return { recordset: changedAt ? [{ at: changedAt }] : [] };
  });
  const runner = makeContentRunner({ getPlatformPool: async () => platform });
  const ctx = { roleKeys: ['arion.blog'], tenantId: T, pool, deps: {}, job: { states: new Map([['arion.blog', { vars: { posts_per_week: 2 } }]]) } };
  return { runner, ctx, asked };
}
const SIX_SKIPPED = [1, 2, 3, 4, 5, 6].map((d) => ({ review_status: 'rejected', created_at: ago(d) }));

test('six skipped drafts with no change since: one fewer a week (the window as before)', async () => {
  const w = learnWorld({ decided: SIX_SKIPPED });
  const out = await w.runner.learn(w.ctx);
  assert.deepEqual(out.map((p) => [p.var, p.value]), [['posts_per_week', 1]]);
  assert.equal(w.asked[0].inputs.k, 'arion.blog');
  assert.match(w.asked[0].text, /core\.team_job_setting_event/);
  assert.match(w.asked[0].text, /posts_per_week/);
});

test('MUTATION guard: the same six skipped drafts never lower the cadence twice (posts_per_week changed after them: the window starts over)', async () => {
  const w = learnWorld({ decided: SIX_SKIPPED, changedAt: ago(0.5) });
  assert.deepEqual(await w.runner.learn(w.ctx), []);
  const partly = learnWorld({ decided: SIX_SKIPPED, changedAt: ago(3.5) });
  assert.deepEqual(await partly.runner.learn(partly.ctx), [], 'three drafts since the change are not a window yet');
});

test('MUTATION guard: a change that cannot be read proposes no cadence change', async () => {
  const w = learnWorld({ decided: SIX_SKIPPED, eventsFail: true });
  const orig = console.warn;
  console.warn = () => {};
  try {
    assert.deepEqual(await w.runner.learn(w.ctx), []);
  } finally {
    console.warn = orig;
  }
});
