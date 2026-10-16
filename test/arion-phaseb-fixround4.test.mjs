// Phase B fix round 4, arion-api (D-ROLE-STEP-TIMEOUT, MASTER_DEFECT_REGISTER
// 2026-10-16 04:29Z): run-role answers within platform-api's 15 seconds. A new
// draft is claimed (drafting), answered held "drafting" at once and written in
// the background (the defer seam); when it is done the hold moves and the run
// is woken (POST /internal/flows/resume). The database, the tick, the publisher
// and platform-api are stubbed; the defer seam queues the work so each test
// runs it when it wants.
//
// Mutations (each made, the named test red, restored):
//   lib/roles/runRole.js: the draft awaited inline instead of deferred
//     -> "MUTATION guard: run-role answers held drafting while the draft is still running" RED
//   lib/roles/runRole.js: `await holds.wakeFlow(...)` removed from draftInBackground
//     -> "MUTATION guard: the finished draft wakes the run ..." RED
//   lib/roles/runRole.js: `if (!holds.draftingStale(hold))` -> `if (true)`
//     -> "MUTATION guard: a stale drafting claim drafts again ..." RED
import test from 'node:test';
import assert from 'node:assert/strict';

import { makeFlowActionHandlers } from '../lib/flowActions.js';
import { makeContentRunner } from '../lib/roles/contentRoles.js';
import { DRAFTING_MINUTES, ONCE_FLAG } from '../lib/roles/holds.js';
import { fakeJobsOn } from './helpers/team-job-fakes.mjs';
import { backgroundSeams } from './helpers/engine-asks.mjs';

const T = 'a0000041-0000-4000-8000-000000000041';
const RUN = 'b0000041-0000-4000-8000-000000000041';
const FLOW = 'f0000041-0000-4000-8000-000000000041';
const O1 = 'e0000041-0000-4000-8000-000000000041';

function world() {
  const db = { holds: [], outputs: new Map(), next: 1 };
  const pool = {
    request() {
      const i = {};
      const r = {
        input(k, _t, v) { i[k] = v; return r; },
        async query(text) {
          const none = { recordset: [], rowsAffected: [0] };
          const byId = () => db.holds.find((h) => h.hold_id === i.id);
          if (/OBJECT_ID\(/.test(text)) return { recordset: [{ id: 1 }] };
          if (/INSERT INTO arion\.flow_role_hold/.test(text)) {
            if (db.holds.some((h) => h.flow_run_id === i.run && h.node_id === i.node)) throw Object.assign(new Error('dup'), { number: 2627 });
            db.holds.push({ hold_id: db.next++, flow_run_id: i.run, node_id: i.node, tenant_id: i.t, role_key: i.role, status: 'drafting', created_at: new Date().toISOString() });
            return none;
          }
          if (/FROM arion\.flow_role_hold WHERE flow_run_id = @run AND node_id = @node/.test(text)) {
            const h = db.holds.find((x) => x.flow_run_id === i.run && x.node_id === i.node);
            return { recordset: h ? [{ ...h, db_now: new Date().toISOString() }] : [] };
          }
          if (/DELETE FROM arion\.flow_role_hold/.test(text)) {
            const status = /status = N'done'/.test(text) ? 'done' : 'drafting';
            db.holds = db.holds.filter((h) => !(h.hold_id === i.id && h.status === status));
            return none;
          }
          if (/UPDATE arion\.flow_role_hold SET status = N'pending'/.test(text)) { Object.assign(byId(), { status: 'pending', draft_refs_json: i.refs, credits: i.credits }); return none; }
          if (/UPDATE arion\.flow_role_hold SET status = N'done'/.test(text)) {
            const h = byId();
            if (/AND status = N'drafting'/.test(text) && h?.status !== 'drafting') return none;
            Object.assign(h, { status: 'done', answer_json: i.answer });
            return none;
          }
          if (/UPDATE arion\.flow_role_hold SET resume_sent_at/.test(text)) { Object.assign(byId(), { resume_sent_at: i.sent, resume_error: i.err }); return none; }
          if (/FROM argus\.credit_use u|FROM oliver\.argus_credit_use u/.test(text)) return { recordset: [{ credits: 6 }] };
          if (/SELECT output_id FROM arion\.content_agent_output\s+WHERE tenant_id = @t AND run_id IN/.test(text)) return { recordset: [...db.outputs.values()] };
          if (/FROM arion\.content_agent_output\s+WHERE tenant_id = @t AND output_id IN/.test(text)) return { recordset: [...db.outputs.values()] };
          return none;
        },
      };
      return r;
    },
  };
  return { db, pool };
}

const plan = { decided: true, agents: { arion: { bought: true, roles: { 'arion.blog': { allowed: true, automatic_allowed: true } } } }, usage_plan: { decided: true, credits_left: 50 } };

function setup(w, { runTick, seams = backgroundSeams(), published = [] } = {}) {
  const ticks = [];
  const content = makeContentRunner({
    runTick: async (args) => {
      ticks.push(args);
      if (runTick) return runTick(args);
      w.db.outputs.set(O1, { output_id: O1, content_type: 'blog_post', review_status: 'pending', published_at: null });
      return { results: [{ tenantId: T.toUpperCase(), jobKey: 'arion.blog', runId: 'run-blog', status: 'completed', drafted: 1 }], productOff: { skipped: [] }, alerts: [] };
    },
    publishApproved: async (a) => { published.push(a); w.db.outputs.get(a.outputId).published_at = new Date().toISOString(); return { ok: true }; },
    checkMargin: async () => ({ verdict: 'ok' }), MARGIN: { BREACH: 'x' },
  });
  const h = makeFlowActionHandlers({
    env: seams.env, defer: seams.defer, fetchImpl: seams.fetchImpl,
    getPool: async () => w.pool, getEntitlements: async () => plan,
    jobsOn: fakeJobsOn({ [T]: ['arion.blog'] }),
    roleRunners: { 'arion.blog': content, 'arion.social': content },
  });
  return { h, ticks, seams, published };
}
const body = { tenant_id: T, flow_id: FLOW, flow_run_id: RUN, node_id: 'n1', role_key: 'arion.blog' };

test('MUTATION guard: run-role answers held drafting while the draft is still running', async () => {
  const w = world();
  let release;
  const gate = new Promise((res) => { release = res; });
  // A draft that does not finish until the test says so (a real one takes longer than 15 seconds).
  const seams = backgroundSeams();
  seams.defer = (fn) => { fn(); };
  const { h, ticks } = setup(w, {
    seams,
    runTick: async () => {
      await gate;
      w.db.outputs.set(O1, { output_id: O1, content_type: 'blog_post', review_status: 'pending', published_at: null });
      return { results: [{ tenantId: T.toUpperCase(), jobKey: 'arion.blog', runId: 'run-blog', status: 'completed', drafted: 1 }], productOff: { skipped: [] }, alerts: [] };
    },
  });
  const timer = new Promise((res) => setTimeout(() => res('still drafting inline'), 500));
  const out = await Promise.race([h['run-role'](body), timer]);
  assert.notEqual(out, 'still drafting inline', 'run-role waited for the draft');
  assert.equal(out.status, 200);
  assert.equal(out.body.ok, true);
  assert.equal(out.body.held, true);
  assert.equal(out.body.outcome, 'drafting');
  assert.equal(out.body.message, 'ARION is writing the draft. This step goes on as soon as it is ready.');
  assert.equal(out.body.detail.reason, 'drafting');
  assert.equal(ticks.length, 1, 'the draft was started');
  assert.equal(w.db.holds[0].status, 'drafting');
  release();
});

test('MUTATION guard: the finished draft wakes the run (POST /internal/flows/resume with the platform token), and the next ask answers held drafted with the refs', async () => {
  const w = world();
  const { h, ticks, seams } = setup(w);
  const first = await h['run-role'](body);
  assert.equal(first.body.outcome, 'drafting');
  assert.equal(ticks.length, 0, 'nothing is drafted inside the request');
  assert.equal(seams.deferred.length, 1);
  await seams.drain();
  assert.equal(ticks.length, 1);
  assert.equal(ticks[0].triggerSource, 'flow');
  assert.equal(w.db.holds[0].status, 'pending');
  assert.deepEqual(JSON.parse(w.db.holds[0].draft_refs_json), [O1]);
  assert.equal(w.db.holds[0].credits, 6, 'the meter: the credits the draft spent');
  assert.deepEqual(seams.wakes, [{ url: 'https://platform.test/internal/flows/resume', token: 'platform-token', body: { flow_run_id: RUN, node_id: 'n1', drafted: true } }]);
  assert.ok(w.db.holds[0].resume_sent_at instanceof Date);
  const next = await h['run-role'](body);
  assert.equal(next.body.held, true);
  assert.equal(next.body.outcome, 'drafted');
  assert.equal(next.body.detail.draft_ref, O1);
  assert.equal(next.body.detail.credits, 6);
  assert.equal(seams.deferred.length, 0, 'no second draft');
});

test('a later ask while the draft is written answers held drafting again (never the in_flight failure), and nothing is drafted twice', async () => {
  const w = world();
  const { h, ticks, seams } = setup(w);
  await h['run-role'](body);
  const again = await h['run-role'](body);
  assert.equal(again.body.ok, true);
  assert.equal(again.body.held, true);
  assert.equal(again.body.outcome, 'drafting');
  assert.notEqual(again.body.error, 'in_flight');
  assert.equal(seams.deferred.length, 1, 'only the first ask started a draft');
  await seams.drain();
  assert.equal(ticks.length, 1);
});

test('MUTATION guard: a stale drafting claim drafts again; a fresh one does not', async () => {
  const w = world();
  const { h, ticks, seams } = setup(w);
  w.db.holds.push({ hold_id: 99, flow_run_id: RUN, node_id: 'n1', tenant_id: T, role_key: 'arion.blog', status: 'drafting', created_at: new Date(Date.now() - (DRAFTING_MINUTES - 1) * 60e3).toISOString() });
  const fresh = await h['run-role'](body);
  assert.equal(fresh.body.outcome, 'drafting');
  assert.equal(seams.deferred.length, 0, 'a fresh claim is left to its own draft');
  w.db.holds[0].created_at = new Date(Date.now() - (DRAFTING_MINUTES + 1) * 60e3).toISOString();
  const stale = await h['run-role'](body);
  assert.equal(stale.body.outcome, 'drafting');
  assert.equal(seams.deferred.length, 1, 'the attempt that died is drafted again');
  assert.equal(w.db.holds.length, 1);
  assert.notEqual(w.db.holds[0].hold_id, 99, 'the stale claim was let go and claimed again');
  await seams.drain();
  assert.equal(ticks.length, 1);
  assert.equal(w.db.holds[0].status, 'pending');
});

test('a draft that stops in the background is answered once (the retry ladder), the hold let go, and the next ask drafts afresh', async () => {
  const w = world();
  let calls = 0;
  const { h, seams } = setup(w, {
    runTick: async () => {
      calls += 1;
      if (calls === 1) throw new Error('model timed out');
      w.db.outputs.set(O1, { output_id: O1, content_type: 'blog_post', review_status: 'pending', published_at: null });
      return { results: [{ tenantId: T.toUpperCase(), jobKey: 'arion.blog', runId: 'run-blog', status: 'completed', drafted: 1 }], productOff: { skipped: [] }, alerts: [] };
    },
  });
  await h['run-role'](body);
  await seams.drain();
  assert.equal(w.db.holds[0].status, 'done');
  assert.equal(JSON.parse(w.db.holds[0].answer_json)[ONCE_FLAG], true);
  assert.equal(seams.wakes.length, 1, 'the run is woken so the failure reaches the retry ladder now');
  const failed = await h['run-role'](body);
  assert.deepEqual(failed.body, { ok: false, error: 'draft_failed', message: 'ARION stopped part-way through the draft. It will be tried again.', retry: true });
  assert.equal(w.db.holds.length, 0, 'the hold is let go after its one answer');
  const retried = await h['run-role'](body);
  assert.equal(retried.body.outcome, 'drafting');
  await seams.drain();
  assert.equal(w.db.holds[0].status, 'pending');
});

test('the wake-up never throws: platform-api unreachable is written on the hold and logged; the hold still moves', async () => {
  const w = world();
  const seams = backgroundSeams();
  seams.fetchImpl = async () => { throw new Error('connect ECONNREFUSED'); };
  const { h } = setup(w, { seams });
  await h['run-role'](body);
  const warned = [];
  const warn = console.warn;
  console.warn = (m) => warned.push(String(m));
  try { await seams.drain(); } finally { console.warn = warn; }
  assert.equal(w.db.holds[0].status, 'pending');
  assert.equal(w.db.holds[0].resume_error, 'connect ECONNREFUSED');
  assert.ok(warned.some((m) => m.includes('was not told to ask again')));
});

test('an approved draft is answered at once, as before: the post goes out and the run says published, nothing deferred', async () => {
  const w = world();
  const { h, seams, published } = setup(w);
  await h['run-role'](body);
  await seams.drain();
  w.db.outputs.get(O1).review_status = 'approved';
  const out = await h['run-role'](body);
  assert.equal(out.body.outcome, 'published');
  assert.equal(out.body.detail.decision, 'approved');
  assert.equal(out.body.detail.decided_by, 'owner');
  assert.equal(published.length, 1);
  assert.equal(seams.deferred.length, 0);
});

test('Automatic in the background: the post the tick put out answers published, decided by Automatic, on the ask after the wake-up', async () => {
  const w = world();
  const { h, seams } = setup(w, {
    runTick: async () => {
      w.db.outputs.set(O1, { output_id: O1, content_type: 'blog_post', review_status: 'approved', published_at: new Date().toISOString() });
      return { results: [{ tenantId: T.toUpperCase(), jobKey: 'arion.blog', runId: 'run-blog', status: 'completed', drafted: 1 }], productOff: { skipped: [] }, alerts: [] };
    },
  });
  assert.equal((await h['run-role'](body)).body.outcome, 'drafting');
  await seams.drain();
  assert.equal(w.db.holds[0].status, 'done');
  assert.equal(seams.wakes.length, 1);
  const out = await h['run-role'](body);
  assert.equal(out.body.outcome, 'published');
  assert.equal(out.body.detail.decided_by, 'automatic');
});
