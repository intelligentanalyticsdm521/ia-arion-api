// test/role-reviews-intake-learn.test.mjs - agents phase B fix round (16 Oct
// 2026, the skeptic's verdict M3 and M5) for ARION:
//
//   - the Google review tick (arion-func gbpAutoReply -> POST
//     /internal/gbp-auto-reply-tick, lib/gbpReplyRunner.js runReviewReplyTick)
//     ONLY fetches the new reviews and puts each on the bus ("A Google review
//     comes in"): a 'new' row, no reply, no model call, nothing posted;
//   - the reply is written and decided by ARION's Reviews role for the flow's
//     one review (answerReview), claimed from 'new' once;
//   - run-role answers detail.decision "approved" with decided_by (automatic
//     in the first ask, owner after Needs you);
//   - Blog Posts and Social Media answer detail.learn with at most ONE
//     proposal, only when the business's own numbers support it.
//
// Fake pools and stubbed platform answers only.
//
// MUTATIONS (run 2026-10-16; each RED, restored byte for byte, GREEN):
//   - lib/gbpReplyRunner.js insertIntake: `N'', N'new')` -> `N'', N'held')`
//       -> "MUTATION guard: the intake writes the review as new ..." RED
//   - lib/gbpReplyRunner.js claimAnswer: ` AND status = N'new'` removed
//       -> "MUTATION guard: a second answer to one review writes nothing" RED
//   - lib/roles/runRole.js standing: `decision: 'approved', ` removed
//       -> "MUTATION guard: a post that went out in the first ask ..." RED
//   - lib/roles/contentRoles.js: `skipped >= SKIP_MIN && ` removed
//       -> "MUTATION guard: three skips of six is not enough ..." RED
//   - lib/roles/contentRoles.js: ` || !(volume > 0)` removed
//       -> "MUTATION guard: a search term nobody searches ..." RED
//   - lib/roles/contentRoles.js learn: `results: await postResults(ctx, roleKey, over),` removed
//       -> "MUTATION guard: a post that went out, on a role whose Thursday posts ..." RED (run 2026-10-31)
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SQL_SERVER = '';
process.env.SERVICES_SQL_SERVER = '';

const { runReviewReplyTick, answerReview, REVIEW_RECEIVED_EVENT } = await import('../lib/gbpReplyRunner.js');
const { makeFlowActionHandlers } = await import('../lib/flowActions.js');
const { makeContentRunner, proposeContentLearning, SKIP_WINDOW } = await import('../lib/roles/contentRoles.js');
const { fakeJobsOn, fakeBriefFor, brief, jobState } = await import('./helpers/team-job-fakes.mjs');
const { ALLOW_ALL } = await import('./helpers/feature-fakes.mjs');
const { FLOW_ON } = await import('./helpers/review-intake.mjs');
const { backgroundSeams, engineAsks } = await import('./helpers/engine-asks.mjs');

const T = 'a0000007-0000-4000-8000-000000000007';
const RUN = 'b0000007-0000-4000-8000-000000000007';
const D1 = 'd0000007-0000-4000-8000-000000000007';
const O1 = 'e0000007-0000-4000-8000-000000000007';
const ALL_ON = async (product, ids) => ({ product, owned: [...ids], off: [], unknown: [], undecided: false, error: null });

/* ── the intake ─────────────────────────────────────────────────────────── */

function intakeWorld() {
  const statements = [];
  const pool = {
    request() {
      const i = {};
      const r = {
        input(k, _t, v) { i[k] = v; return r; },
        async query(text) {
          statements.push({ text, inputs: { ...i } });
          if (/FROM arion\.site\s+WHERE tenant_id IN/.test(text)) return { recordset: [{ tenant_id: T, site_id: 's1', gbp_location_name: 'locations/1', gbp_oauth_token_ref: 'ref' }] };
          if (/INSERT INTO arion\.gbp_reply_draft/.test(text)) return { recordset: [{ draft_id: D1 }] };
          if (/OUTPUT INSERTED\.run_id/.test(text)) return { recordset: [{ run_id: 'run-1' }] };
          return { recordset: [] };
        },
      };
      return r;
    },
  };
  return { pool, statements };
}

test('MUTATION guard: the intake writes the review as new, puts it on the bus, and writes no reply, calls no model, posts nothing', async () => {
  const w = intakeWorld();
  const events = [];
  const counts = { drafted: 0, posted: 0 };
  const s = await runReviewReplyTick(w.pool, () => {}, {
    ownership: ALL_ON, getEntitlements: ALLOW_ALL,
    jobsOn: fakeJobsOn({ [T]: [['arion.reviews', { mode: 'automatic', modeSetBy: 'Dana', modeSetAt: '2026-10-08T12:00:00Z' }]] }),
    api: { fetchReviews: async () => ({ reviews: [{ reviewId: 'r5', reviewerName: 'Lee', starRating: 5, comment: 'Great.' }] }), replyToReview: async () => { counts.posted += 1; return {}; } },
    draft: async () => { counts.drafted += 1; return { ok: true, draft: 'x' }; },
    fireEvent: async (_p, e) => { events.push(e); return { ok: true }; },
    ...FLOW_ON,
  });
  const ins = w.statements.find((x) => /INSERT INTO arion\.gbp_reply_draft/.test(x.text));
  assert.match(ins.text, /VALUES \(@run, @t, @s, @rid, @who, @stars, @rtext, N'', N'new'\)/);
  assert.deepEqual(counts, { drafted: 0, posted: 0 }, 'no model call, nothing posted, even in Automatic');
  assert.equal(events.length, 1);
  assert.equal(events[0].eventType, REVIEW_RECEIVED_EVENT);
  assert.equal(events[0].payload.record_id, D1);
  assert.equal(s.taken, 1);
  assert.equal(s.runs[0].outcome, 'worked');
  assert.equal(w.statements.some((x) => /UPDATE arion\.gbp_reply_draft/.test(x.text)), false, 'no reply is written');
});

/* ── the answer: one review, claimed once ──────────────────────────────── */

function answerWorld(status = 'new') {
  const row = { draft_id: D1, tenant_id: T, site_id: 's1', gbp_review_id: 'r5', reviewer_name: 'Lee', star_rating: 5, review_text: 'Great.', status, gbp_location_name: 'locations/1', gbp_oauth_token_ref: 'ref' };
  const claims = [];
  const pool = {
    request() {
      const i = {};
      const r = {
        input(k, _t, v) { i[k] = v; return r; },
        async query(text) {
          if (/FROM arion\.gbp_reply_draft d\s+JOIN arion\.site s/.test(text)) return { recordset: i.id === D1 && i.t === T ? [{ ...row }] : [] };
          if (/UPDATE arion\.gbp_reply_draft\s+SET run_id = @run/.test(text)) {
            // The real guard: only a row still 'new' moves (when the statement asks for it).
            const guarded = /AND status = N'new'/.test(text);
            if (guarded && row.status !== 'new') return { recordset: [{ affected: 0 }] };
            row.status = i.status;
            claims.push({ ...i });
            return { recordset: [{ affected: 1 }] };
          }
          if (/OUTPUT INSERTED\.run_id/.test(text)) return { recordset: [{ run_id: 'run-2' }] };
          return { recordset: [] };
        },
      };
      return r;
    },
  };
  const deps = {
    getEntitlements: ALLOW_ALL, ceiling: async () => ({ allowed: true }), briefFor: fakeBriefFor(brief({ brandVoice: 'Warm.' })),
    api: { fetchReviews: async () => ({ reviews: [] }), replyToReview: async () => ({ reply: {} }) },
    draft: async () => ({ ok: true, draft: 'Thank you, Lee.' }),
  };
  return { pool, row, claims, deps };
}
const JS = jobState(T, 'arion.reviews', { mode: 'review' });

test('answerReview reads the flow\'s review row and holds the reply for the owner (Ask me first)', async () => {
  const w = answerWorld();
  const out = await answerReview(w.pool, { tenantId: T, draftId: D1, js: JS }, w.deps);
  assert.equal(out.ok, true);
  assert.equal(out.status, 'held');
  assert.equal(w.claims[0].status, 'held');
  assert.equal(w.claims[0].reason, 'send_me_first');
  assert.equal(w.claims[0].reply, 'Thank you, Lee.');
});

test('MUTATION guard: a second answer to one review writes nothing', async () => {
  const w = answerWorld();
  const first = await answerReview(w.pool, { tenantId: T, row: { ...w.row }, js: JS }, w.deps);
  assert.equal(first.status, 'held');
  // The row moved under the second answer, which read it while it was still new.
  const second = await answerReview(w.pool, { tenantId: T, row: { ...w.row, status: 'new' }, js: JS }, w.deps);
  assert.equal(second.ok, true);
  assert.equal(second.status, 'taken');
  assert.equal(w.claims.length, 1);
});

test('a review already answered, another business\'s row, or a row that is gone: nothing is drafted', async () => {
  let drafted = 0;
  const w = answerWorld('held');
  const deps = { ...w.deps, draft: async () => { drafted += 1; return { ok: true, draft: 'x' }; } };
  assert.equal((await answerReview(w.pool, { tenantId: T, draftId: D1, js: JS }, deps)).status, 'taken');
  const other = await answerReview(w.pool, { tenantId: 'a0000008-0000-4000-8000-000000000008', draftId: D1, js: JS }, deps);
  assert.equal(other.ok, false);
  assert.equal(other.code, 'review_gone');
  assert.equal(drafted, 0);
});

/* ── decision approved, decided by (run-role) ──────────────────────────── */

function contentWorld({ decided = [], candidates = [] } = {}) {
  const db = { holds: [], outputs: new Map(), next: 1 };
  const pool = {
    request() {
      const i = {};
      const r = {
        input(k, _t, v) { i[k] = v; return r; },
        async query(text) {
          const none = { recordset: [], rowsAffected: [0] };
          if (/OBJECT_ID\(/.test(text)) return { recordset: [{ id: 1 }] };
          if (/INSERT INTO arion\.flow_role_hold/.test(text)) { db.holds.push({ hold_id: db.next++, flow_run_id: i.run, node_id: i.node, tenant_id: i.t, role_key: i.role, status: 'drafting', created_at: new Date().toISOString() }); return none; }
          if (/FROM arion\.flow_role_hold WHERE flow_run_id = @run AND node_id = @node/.test(text)) { const h = db.holds.find((x) => x.flow_run_id === i.run && x.node_id === i.node); return { recordset: h ? [{ ...h }] : [] }; }
          if (/DELETE FROM arion\.flow_role_hold/.test(text)) { db.holds = db.holds.filter((h) => h.hold_id !== i.id); return none; }
          if (/UPDATE arion\.flow_role_hold SET status = N'pending'/.test(text)) { Object.assign(db.holds.find((h) => h.hold_id === i.id), { status: 'pending', draft_refs_json: i.refs, credits: i.credits }); return none; }
          if (/UPDATE arion\.flow_role_hold SET status = N'done'/.test(text)) { Object.assign(db.holds.find((h) => h.hold_id === i.id), { status: 'done', answer_json: i.answer }); return none; }
          if (/FROM argus\.credit_use u|FROM oliver\.argus_credit_use u/.test(text)) return { recordset: [{ credits: 4 }] };
          if (/SELECT output_id FROM arion\.content_agent_output\s+WHERE tenant_id = @t AND run_id IN/.test(text)) return { recordset: [...db.outputs.values()] };
          if (/FROM arion\.content_agent_output\s+WHERE tenant_id = @t AND output_id IN/.test(text)) return { recordset: [...db.outputs.values()] };
          if (/SELECT TOP \(@n\) review_status, created_at FROM arion\.content_agent_output/.test(text)) return { recordset: decided.map((s, n) => ({ review_status: s, created_at: new Date(Date.now() - (n + 1) * 86400e3) })) };
          if (/FROM arion\.content_keyword_candidate/.test(text)) return { recordset: candidates };
          return none;
        },
      };
      return r;
    },
  };
  return { db, pool };
}
const plan = { decided: true, agents: { arion: { bought: true, roles: { 'arion.blog': { allowed: true, automatic_allowed: true } } } }, usage_plan: { decided: true, credits_left: 50 } };
function contentHandlers(w, { automatic = false, vars = {}, extra = {} } = {}) {
  const content = makeContentRunner({
    ...extra,
    runTick: async () => {
      w.db.outputs.set(O1, { output_id: O1, content_type: 'blog_post', review_status: automatic ? 'approved' : 'pending', published_at: automatic ? new Date().toISOString() : null });
      return { results: [{ tenantId: T.toUpperCase(), jobKey: 'arion.blog', runId: 'run-blog', status: 'completed', drafted: 1 }], productOff: { skipped: [] }, alerts: [] };
    },
    checkMargin: async () => ({ verdict: 'ok' }), MARGIN: { BREACH: 'x' },
    // posts_per_week never changed (core.team_job_setting_event has no row).
    getPlatformPool: async () => ({ request() { const r = { input() { return r; }, async query() { return { recordset: [] }; } }; return r; } }),
  });
  // The engine's asks: held "drafting", the background draft, the wake-up, asked again.
  const seams = backgroundSeams();
  return engineAsks(makeFlowActionHandlers({
    env: seams.env, defer: seams.defer, fetchImpl: seams.fetchImpl,
    getPool: async () => w.pool, getEntitlements: async () => plan,
    jobsOn: fakeJobsOn({ [T]: [['arion.blog', { vars }]] }),
    roleRunners: { 'arion.blog': content, 'arion.social': content },
  }), seams).h;
}
const body = { tenant_id: T, flow_run_id: RUN, node_id: 'n2', role_key: 'arion.blog' };

test('MUTATION guard: a post that went out in the first ask answers decision approved, decided by Automatic', async () => {
  const w = contentWorld();
  const out = (await contentHandlers(w, { automatic: true })['run-role'](body)).body;
  assert.equal(out.outcome, 'published');
  assert.equal(out.detail.decision, 'approved');
  assert.equal(out.detail.decided_by, 'automatic');
});

test('a post the owner approved on Needs you answers decision approved, decided by the owner, with a topics proposal from the keyword list', async () => {
  const w = contentWorld({ candidates: [{ keyword: 'spring lawn aeration', search_volume: 1300 }, { keyword: 'grub control', search_volume: 880 }] });
  const h = contentHandlers(w, { vars: { seed_topics: ['mulch'] } });
  const held = (await h['run-role'](body)).body;
  assert.equal(held.held, true);
  Object.assign(w.db.outputs.get(O1), { review_status: 'approved', published_at: new Date().toISOString() });
  const out = (await h['run-role'](body)).body;
  assert.equal(out.outcome, 'published');
  assert.equal(out.detail.decision, 'approved');
  assert.equal(out.detail.decided_by, 'owner');
  assert.equal(out.detail.learn.length, 1);
  assert.equal(out.detail.learn[0].var, 'seed_topics');
  assert.deepEqual(out.detail.learn[0].value, ['spring lawn aeration', 'grub control', 'mulch']);
  assert.equal(out.detail.learn[0].reason, 'The keyword list ARION researches from has search terms the topics do not cover yet: "spring lawn aeration" (1,300 searches a month), "grub control" (880), so the next posts lean towards them.');
});

test('MUTATION guard: a post that went out, on a role whose Thursday posts clearly beat its Monday posts: the run answers a Post day suggestion with the numbers (Brandon 31 Oct 2026: "suggest new days/times for posts")', async () => {
  const posts = [];
  for (let k = 0; k < 6; k += 1) {
    posts.push({ at: new Date(Date.UTC(2026, 8, 3 + k * 7, 11, 0)).toISOString(), value: 8 }); // Thursdays, 6 AM Chicago
    posts.push({ at: new Date(Date.UTC(2026, 8, 7 + k * 7, 11, 0)).toISOString(), value: 2 }); // Mondays, 6 AM Chicago
  }
  const w = contentWorld();
  const extra = {
    readResults: async (_pool, tenantId, roleKey) => { assert.deepEqual([tenantId, roleKey], [T, 'arion.blog']); return { ok: true, posts }; },
    timeZoneFor: async () => 'America/Chicago', briefFor: async () => ({ ok: true, brief: {} }),
    now: () => new Date('2026-10-31T12:00:00Z'),
  };
  const out = (await contentHandlers(w, { automatic: true, vars: { run_day: 'mon', run_time: '06:00' }, extra })['run-role'](body)).body;
  assert.equal(out.outcome, 'published');
  assert.deepEqual(out.detail.learn.map((p) => [p.var, p.value]), [['run_day', 'thu']]);
  assert.equal(out.detail.learn[0].reason, 'Thursday posts got 4x the search clicks of Monday posts over the last 9 weeks (6 posts each).');
  assert.deepEqual(out.detail.learn[0].evidence, ['Thursday: 6 posts, 8 search clicks each on average', 'Monday: 6 posts, 2 search clicks each on average']);
});

test('results that cannot be read: no day or time is suggested, and the run still answers', async () => {
  const w = contentWorld();
  const extra = { readResults: async () => { throw new Error('gsc down'); } };
  const out = (await contentHandlers(w, { automatic: true, extra })['run-role'](body)).body;
  assert.equal(out.outcome, 'published');
  assert.equal('learn' in out.detail, false);
});

test('no keyword list and no skips: no proposal at all', async () => {
  const w = contentWorld();
  const out = (await contentHandlers(w, { automatic: true })['run-role'](body)).body;
  assert.equal('learn' in out.detail, false);
});

/* ── the proposal (PURE) ────────────────────────────────────────────────── */

test('the owner skipped 4 of the last 6 blog posts: one fewer a week, the counts in the reason (and it wins over topics)', () => {
  const out = proposeContentLearning({
    roleKey: 'arion.blog', decided: ['rejected', 'approved', 'rejected', 'rejected', 'edited', 'rejected'],
    candidates: [{ keyword: 'grub control', search_volume: 880 }], vars: { posts_per_week: 2 },
  });
  assert.deepEqual(out, [{ var: 'posts_per_week', value: 1, reason: "You skipped 4 of ARION's last 6 blog posts, so it writes 1 a week instead of 2 until more of them are worth keeping." }]);
  assert.equal(SKIP_WINDOW, 6);
});

test('MUTATION guard: three skips of six is not enough to slow down', () => {
  const out = proposeContentLearning({ roleKey: 'arion.social', decided: ['rejected', 'rejected', 'rejected', 'approved', 'approved', 'approved'], vars: { posts_per_week: 3 } });
  assert.deepEqual(out, []);
});

test('fewer than six decided drafts, or already at one a week: no slower cadence', () => {
  assert.deepEqual(proposeContentLearning({ roleKey: 'arion.blog', decided: ['rejected', 'rejected', 'rejected', 'rejected'], vars: { posts_per_week: 3 } }), []);
  assert.deepEqual(proposeContentLearning({ roleKey: 'arion.blog', decided: Array(6).fill('rejected'), vars: { posts_per_week: 1 } }), []);
});

test('MUTATION guard: a search term nobody searches, or one the topics already cover, is not proposed', () => {
  assert.deepEqual(proposeContentLearning({ roleKey: 'arion.blog', candidates: [{ keyword: 'zero term', search_volume: 0 }, { keyword: 'Mulch', search_volume: 500 }], vars: { seed_topics: ['mulch'] } }), []);
});

test('at most three new topics lead, the list stays within ten', () => {
  const candidates = ['a', 'b', 'c', 'd'].map((k, i) => ({ keyword: `term ${k}`, search_volume: 100 - i }));
  const seeds = Array.from({ length: 9 }, (_, i) => `old ${i}`);
  const [p] = proposeContentLearning({ roleKey: 'arion.social', candidates, vars: { seed_topics: seeds } });
  assert.deepEqual(p.value.slice(0, 3), ['term a', 'term b', 'term c']);
  assert.equal(p.value.length, 10);
});
