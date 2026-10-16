// test/arion-phaseb-fixround3.test.mjs - agents phase B fix round 3 (16 Oct
// 2026, the skeptic's verdict on fix round 2, the ARION minors):
//
//   - the re-ring also rings a 'new' review whose flow run ended without
//     answering it (failed, done or exited): only a LIVE run (active, waiting,
//     held) is left alone (lib/team/roleFlow.js recordsWithLiveRuns);
//   - while a business's Reviews role flow is off, the intake writes one log
//     line, not a 'blocked' run row (a flow that cannot be read still does).
//
// Fake pools and stubbed platform answers only.
//
// MUTATIONS (each made once, this file run RED, restored byte for byte, GREEN):
//   see the "MUTATION guard" tests; the list is in the fix round's report.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SQL_SERVER = '';
process.env.SERVICES_SQL_SERVER = '';

const { runReviewReplyTick, reRingWaiting, REVIEW_RUN_WORDS } = await import('../lib/gbpReplyRunner.js');
const { recordsWithLiveRuns, LIVE_RUN_STATUSES } = await import('../lib/team/roleFlow.js');
const { fakeJobsOn } = await import('./helpers/team-job-fakes.mjs');
const { ALLOW_ALL } = await import('./helpers/feature-fakes.mjs');

const T = 'a0000019-0000-4000-8000-000000000019';
const D1 = 'd0000019-0000-4000-8000-000000000001';
const D2 = 'd0000019-0000-4000-8000-000000000002';
const D3 = 'd0000019-0000-4000-8000-000000000003';
const D4 = 'd0000019-0000-4000-8000-000000000004';
const ALL_ON = async (product, ids) => ({ product, owned: [...ids], off: [], unknown: [], undecided: false, error: null });

/** A platform pool holding flow runs; it applies the statement's own status filter. */
function runsPool(runs) {
  const seen = [];
  return {
    seen,
    request() {
      const i = {};
      const r = {
        input(k, _t, v) { i[k] = v; return r; },
        async query(text) {
          seen.push({ text, inputs: { ...i } });
          const asked = new Set(Object.keys(i).filter((k) => /^r\d+$/.test(k)).map((k) => i[k]));
          const m = /status IN \(([^)]*)\)/.exec(text);
          const statuses = m ? [...m[1].matchAll(/N'(\w+)'/g)].map((x) => x[1]) : null;
          const rows = runs.filter((x) => x.tenant_id === i.t && x.record_type === i.rtype && asked.has(x.record_id)
            && (!statuses || statuses.includes(x.status)));
          return { recordset: [...new Set(rows.map((x) => x.record_id))].map((id) => ({ record_id: id })) };
        },
      };
      return r;
    },
  };
}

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
          if (/FROM arion\.site\s+WHERE tenant_id IN/.test(text)) return { recordset: [{ tenant_id: T, site_id: 's1', gbp_location_name: 'locations/1', gbp_oauth_token_ref: 'ref' }] };
          if (/OUTPUT INSERTED\.run_id/.test(text)) return { recordset: [{ run_id: 'run-1' }] };
          if (/FROM arion\.gbp_reply_draft\s+WHERE tenant_id = @t AND status = N'new' AND created_at </.test(text)) return { recordset: stale };
          return { recordset: [] };
        },
      };
      return r;
    },
  };
}

const STALE = [D1, D2, D3, D4].map((id, n) => ({ draft_id: id, site_id: 's1', gbp_review_id: `g-${n + 1}`, star_rating: 5 }));
const RUNS = [
  { tenant_id: T, record_type: 'review', record_id: D1, status: 'failed' },
  { tenant_id: T, record_type: 'review', record_id: D2, status: 'held' },
  { tenant_id: T, record_type: 'review', record_id: D3, status: 'done' },
  { tenant_id: T, record_type: 'review', record_id: D3, status: 'exited' },
];

test('MUTATION guard: the re-ring rings a waiting review whose run ended without an answer (failed, done, exited) and one with no run; never one with a live run', async () => {
  const platform = runsPool(RUNS);
  const events = [];
  const n = await reRingWaiting(servicesPool(STALE), {
    tenantId: T,
    fireEvent: async (_p, e) => { events.push(e); return 'ev'; },
    runsFor: (t, type, ids) => recordsWithLiveRuns(t, type, ids, { getPool: async () => platform }),
  });
  assert.deepEqual(events.map((e) => e.payload.record_id), [D1, D3, D4]);
  assert.equal(n, 3);
});

test('MUTATION guard: recordsWithLiveRuns counts only active, waiting and held runs', async () => {
  assert.deepEqual([...LIVE_RUN_STATUSES], ['active', 'waiting', 'held']);
  const platform = runsPool([...RUNS, { tenant_id: T, record_type: 'review', record_id: D4, status: 'waiting' }, { tenant_id: T, record_type: 'review', record_id: D1, status: 'active' }]);
  const r = await recordsWithLiveRuns(T, 'review', [D1, D2, D3, D4], { getPool: async () => platform });
  assert.deepEqual([...r.live].sort(), [D1, D2, D4].sort(), 'D1 has a live run besides its failed one');
  assert.match(platform.seen[0].text, /status IN \(N'active', N'waiting', N'held'\)/);
});

const tickDeps = (over = {}) => ({
  ownership: ALL_ON, getEntitlements: ALLOW_ALL,
  jobsOn: fakeJobsOn({ [T]: ['arion.reviews'] }),
  api: { fetchReviews: async () => ({ reviews: [{ reviewId: 'g-9', reviewerName: 'Lee', starRating: 5, comment: 'Great.' }] }), replyToReview: async () => ({}) },
  runsFor: async () => ({ ok: true, live: new Set() }),
  ...over,
});

test('MUTATION guard: while the Reviews flow is off the intake writes a log line and no run row', async () => {
  const pool = servicesPool([]);
  const lines = [];
  const s = await runReviewReplyTick(pool, (m) => lines.push(m), tickDeps({ flowOn: async () => ({ ok: true, on: false, flow_id: null }) }));
  assert.equal(pool.statements.some((x) => /arion\.gbp_reply_run/.test(x.text)), false, 'no run row: History is not filled with a blocked row per tick');
  assert.deepEqual(s.runs, []);
  assert.equal(s.flowOff.length, 1);
  assert.equal(lines.filter((m) => m.includes(REVIEW_RUN_WORDS.FLOW_OFF)).length, 1, 'one log line for the business');
});

test('a Reviews flow that cannot be read still writes a blocked run row that says so', async () => {
  const pool = servicesPool([]);
  const s = await runReviewReplyTick(pool, () => {}, tickDeps({ flowOn: async () => ({ ok: false, error: 'platform down' }) }));
  assert.ok(pool.statements.some((x) => /arion\.gbp_reply_run/.test(x.text)));
  assert.equal(s.runs[0].reason, 'flow_unreadable');
  assert.equal(s.flowOff.length, 0);
});
