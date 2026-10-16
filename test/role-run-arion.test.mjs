// Platform agents phase B, arion-api's part: ARION's roles as ONE flow action
// each (POST /internal/flow-actions/run-role, lib/roles/runRole.js), and the
// guardrail library inside every ARION publish door. The database, Google,
// WordPress, LUMEN and platform-api are stubbed.
// Tests named "MUTATION guard" go red when the guard they name is removed.
import test from 'node:test';
import assert from 'node:assert/strict';

import { makeFlowActionHandlers } from '../lib/flowActions.js';
import * as roles from '../lib/roles/runRole.js';
import * as holdsMod from '../lib/roles/holds.js';
import { makeContentRunner, draftedFrom } from '../lib/roles/contentRoles.js';
import { makeReviewsRunner } from '../lib/roles/reviewsRole.js';
import { makeSeoRunner } from '../lib/roles/seoRole.js';
import { OUT_OF_CREDITS } from '../lib/argus/callWrapper.js';
import { approveOutput, DecisionRefused } from '../lib/contentAgent/decisions.js';
import { sendInAdvance } from '../lib/contentAgent/runner.js';
import { publishApproved, PublishRefused } from '../lib/contentAgent/publisher.js';
import { handoffSocial } from '../lib/contentAgent/socialHandoff.js';
import { answerReviewRow } from '../lib/gbpReplyRunner.js';
import { fakeJobsOn, brief } from './helpers/team-job-fakes.mjs';
import { backgroundSeams, engineAsks } from './helpers/engine-asks.mjs';

const T = 'a0000001-0000-4000-8000-000000000001';
const RUN = 'b0000001-0000-4000-8000-000000000001';
const FLOW = 'f0000001-0000-4000-8000-000000000001';
const O1 = 'e0000001-0000-4000-8000-000000000001';
const O2 = 'e0000002-0000-4000-8000-000000000002';
const D1 = 'd0000001-0000-4000-8000-000000000001';

/* ── an in-memory iadm_services: the holds, the drafts, the ledger ────── */

function world() {
  const db = { holds: [], outputs: new Map(), replies: new Map(), credits: 9, next: 1 };
  const statements = [];
  const pool = {
    request() {
      const i = {};
      const r = {
        input(k, _t, v) { i[k] = v; return r; },
        async query(text) {
          statements.push({ text, inputs: { ...i } });
          return answer(db, text, i);
        },
      };
      return r;
    },
  };
  return { db, pool, statements };
}

function answer(db, text, i) {
  const none = { recordset: [], rowsAffected: [0] };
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
  if (/UPDATE arion\.flow_role_hold SET status = N'pending'/.test(text)) { Object.assign(db.holds.find((h) => h.hold_id === i.id), { status: 'pending', draft_refs_json: i.refs, credits: i.credits }); return none; }
  if (/UPDATE arion\.flow_role_hold SET status = N'done'/.test(text)) {
    Object.assign(db.holds.find((h) => h.hold_id === i.id), { status: 'done', answer_json: i.answer, ...(i.refs !== undefined ? { draft_refs_json: i.refs } : {}), ...(i.credits !== undefined ? { credits: i.credits } : {}) });
    return none;
  }
  if (/SELECT hold_id, flow_run_id, node_id FROM arion\.flow_role_hold/.test(text)) {
    return { recordset: db.holds.filter((h) => h.status === 'pending' && String(h.draft_refs_json || '').includes(i.refJson.replace(/%/g, ''))) };
  }
  if (/FROM argus\.credit_use u|FROM oliver\.argus_credit_use u/.test(text)) return { recordset: [{ credits: db.credits }] };
  if (/SELECT output_id FROM arion\.content_agent_output\s+WHERE tenant_id = @t AND run_id IN/.test(text)) {
    return { recordset: [...db.outputs.values()].filter((o) => Object.keys(i).some((k) => /^r\d+$/.test(k) && i[k] === o.run_id)) };
  }
  if (/FROM arion\.content_agent_output\s+WHERE tenant_id = @t AND output_id IN/.test(text)) {
    return { recordset: Object.keys(i).filter((k) => /^o\d+$/.test(k)).map((k) => db.outputs.get(i[k])).filter(Boolean) };
  }
  if (/SELECT draft_id FROM arion\.gbp_reply_draft WHERE tenant_id = @t AND run_id = @run/.test(text)) {
    return { recordset: [...db.replies.values()].filter((d) => d.run_id === i.run) };
  }
  if (/FROM arion\.gbp_reply_draft\s+WHERE tenant_id = @t AND draft_id IN/.test(text)) {
    return { recordset: Object.keys(i).filter((k) => /^d\d+$/.test(k)).map((k) => db.replies.get(i[k])).filter(Boolean) };
  }
  return none;
}

function plan({ bought = true, roles: r = { 'arion.blog': true, 'arion.social': true, 'arion.reviews': true, 'arion.seo': false }, credits = 300, decided = true } = {}) {
  return {
    decided: true,
    agents: { arion: { bought, roles: Object.fromEntries(Object.entries(r).map(([k, allowed]) => [k, { allowed, automatic_allowed: true, needs: allowed === false ? 'ARION Pro' : null }])) } },
    usage_plan: { decided, credits_left: credits },
  };
}

function handlers(w, over = {}) {
  const ticks = [];
  const published = [];
  const seams = backgroundSeams();
  const deps = {
    env: seams.env, defer: seams.defer, fetchImpl: seams.fetchImpl, getPool: async () => w.pool,
    getEntitlements: async () => plan(),
    jobsOn: fakeJobsOn({ [T]: ['arion.blog', 'arion.social', 'arion.reviews'] }),
    checkMargin: async () => ({ verdict: 'ok' }), MARGIN: { BREACH: 'x' },
    roleRunners: undefined,
    ...over,
  };
  const content = makeContentRunner({
    runTick: async (args) => {
      ticks.push(args);
      for (const k of args.jobKeys) {
        const id = k === 'arion.blog' ? O1 : O2;
        w.db.outputs.set(id, { output_id: id, run_id: `run-${k}`, content_type: k === 'arion.blog' ? 'blog_post' : 'social_post', review_status: 'pending', published_at: null, scheduled_social_post_id: null, held_reason: 'send_me_first' });
      }
      return over.summary || { results: args.jobKeys.map((k) => ({ tenantId: T.toUpperCase(), jobKey: k, runId: `run-${k}`, status: 'completed', drafted: 1 })), productOff: { skipped: [] }, alerts: [] };
    },
    publishApproved: async (a) => { published.push(a); w.db.outputs.get(a.outputId).published_at = new Date().toISOString(); return { ok: true }; },
    handoffSocial: async (_p, a) => { published.push(a); w.db.outputs.get(a.outputId).scheduled_social_post_id = 'sp-1'; return { ok: true }; },
    businessTimeZone: async () => 'America/Chicago', nextDayAt: () => '2026-10-17T15:00:00Z',
    ...(over.contentOver || {}),
  });
  const runners = over.runners || { 'arion.blog': content, 'arion.social': content, 'arion.reviews': makeReviewsRunner(over.reviewsOver || {}), 'arion.seo': makeSeoRunner() };
  // The engine's asks: held "drafting", the background draft, the wake-up, asked again.
  const raw = makeFlowActionHandlers({ ...deps, roleRunners: runners });
  const { h, drafting } = engineAsks(raw, seams);
  return { ticks, published, h, raw, seams, drafting };
}
const body = (extra = {}) => ({ tenant_id: T, flow_id: FLOW, flow_run_id: RUN, node_id: 'n2', role_key: 'arion.blog', vars: {}, ...extra });

/* ══ Blog Posts / Social Media ══════════════════════════════════════════ */

test('arion.blog, Ask me first: the tick runs for this business and this role, and the run is held with the draft and its credits', async () => {
  const w = world();
  const { h, ticks } = handlers(w);
  const out = await h['run-role'](body());
  assert.equal(out.status, 200);
  assert.equal(out.body.held, true);
  assert.equal(out.body.outcome, 'drafted');
  assert.equal(out.body.message, "Waiting for you to approve ARION's draft (Needs you).");
  assert.equal(out.body.detail.draft_ref, O1);
  assert.equal(out.body.detail.credits, 9);
  assert.equal(ticks.length, 1);
  assert.equal(ticks[0].tenantFilter, T);
  assert.deepEqual(ticks[0].jobKeys, ['arion.blog']);
  assert.equal(ticks[0].triggerSource, 'flow');
  assert.equal(w.db.holds[0].status, 'pending');
});

test('arion.blog: the owner approved on Needs you -> the post goes on the website through the publisher, and the run says published', async () => {
  const w = world();
  const { h, published } = handlers(w);
  await h['run-role'](body());
  w.db.outputs.get(O1).review_status = 'approved';
  const out = await h['run-role'](body());
  assert.equal(published.length, 1);
  assert.equal(published[0].outputId, O1);
  assert.equal(published[0].status, 'publish');
  assert.equal(out.body.outcome, 'published');
  assert.equal(out.body.message, 'ARION put the post out.');
  assert.equal(out.body.detail.decision, 'approved');
  assert.equal(w.db.holds[0].status, 'done');
  assert.equal((await h['run-role'](body())).body.detail.duplicate, true);
  assert.equal(published.length, 1, 'never published twice');
});

test('arion.social: approved -> handed to the social scheduler at the role post time; already handed off counts as out', async () => {
  const w = world();
  const { h, published } = handlers(w);
  await h['run-role'](body({ role_key: 'arion.social' }));
  w.db.outputs.get(O2).review_status = 'approved';
  const out = await h['run-role'](body({ role_key: 'arion.social' }));
  assert.equal(published[0].scheduledFor, '2026-10-17T15:00:00Z');
  assert.equal(out.body.outcome, 'published');
  assert.equal(out.body.detail.result.items[0].scheduled_social_post_id, 'sp-1');
});

test('the owner skipped every draft -> nothing, and the flow ends', async () => {
  const w = world();
  const { h } = handlers(w);
  await h['run-role'](body());
  w.db.outputs.get(O1).review_status = 'rejected';
  const out = await h['run-role'](body());
  assert.equal(out.body.outcome, 'nothing');
  assert.equal(out.body.end, true);
});

test('Automatic: the tick put the post out itself -> published at once', async () => {
  const w = world();
  const { h } = handlers(w, {
    contentOver: {
      runTick: async () => {
        w.db.outputs.set(O1, { output_id: O1, run_id: 'run-a', content_type: 'blog_post', review_status: 'approved', published_at: '2026-10-16T10:00:00Z' });
        return { results: [{ tenantId: T, jobKey: 'arion.blog', runId: 'run-a', status: 'completed', drafted: 1, approvedInAdvance: 1 }], productOff: { skipped: [] } };
      },
    },
  });
  const out = await h['run-role'](body());
  assert.equal(out.body.outcome, 'published');
});

test("MUTATION guard: the flow's own Ask me first reads the role as Ask me first for the tick, whatever its own mode", async () => {
  const w = world();
  const { h, ticks } = handlers(w, { jobsOn: fakeJobsOn({ [T]: [['arion.blog', { mode: 'automatic', modeSetBy: 'Dana' }]] }) });
  await h['run-role'](body({ role_key: undefined, config: { role: 'arion.blog', mode: 'review' } }));
  const seen = await ticks[0].jobsOn();
  assert.equal(seen.on.get(T.toUpperCase()).get('arion.blog').mode, 'review');
});

test('deploy window: ask-web-writer is the same role run (job both = Blog Posts and Social Media in one step; config.role wins)', async () => {
  const w = world();
  const { h, ticks } = handlers(w);
  const both = await h['ask-web-writer']({ tenant_id: T, flow_run_id: RUN, node_id: 'n7', config: { job: 'both' } });
  assert.equal(both.body.held, true);
  assert.deepEqual(ticks[0].jobKeys, ['arion.blog', 'arion.social']);
  assert.deepEqual(both.body.detail.draft_refs.sort(), [O1, O2].sort());
  const one = await h['ask-web-writer']({ tenant_id: T, flow_run_id: RUN, node_id: 'n8', config: { job: 'both', role: 'arion.social' } });
  assert.deepEqual(ticks[1].jobKeys, ['arion.social']);
  assert.equal(one.body.held, true);
  assert.equal((await h['ask-web-writer']({ tenant_id: T, flow_run_id: RUN, node_id: 'n9', config: { job: 'novels' } })).status, 400);
});

/* ══ the plan, before anything is read or spent ═════════════════════════ */

test('MUTATION guard: ARION not switched on, no credits, an unconfirmed plan: held, and the tick never runs', async () => {
  for (const [payload, reason] of [
    [plan({ bought: false }), 'agent_not_switched_on'],
    [plan({ credits: 0 }), 'out_of_credits'],
    [plan({ decided: false }), 'credits_unconfirmed'],
    [null, 'plan_unconfirmed'],
  ]) {
    const w = world();
    const { h, ticks } = handlers(w, { getEntitlements: async () => payload });
    const out = await h['run-role'](body());
    assert.equal(out.body.held, true, reason);
    assert.equal(out.body.detail.reason, reason);
    assert.equal(ticks.length, 0);
    assert.equal(w.db.holds.length, 0);
  }
  const w = world();
  const out = await handlers(w, { getEntitlements: async () => plan({ credits: 0 }) }).h['run-role'](body());
  assert.equal(out.body.message, OUT_OF_CREDITS);
});

test('a role the plan leaves out is refused; of two roles, only the one in the plan runs', async () => {
  const w = world();
  const { h, ticks } = handlers(w, { getEntitlements: async () => plan({ roles: { 'arion.blog': false, 'arion.social': true } }) });
  const refused = await h['run-role'](body());
  assert.deepEqual(refused.body, { ok: false, error: 'not_in_plan', message: 'This role is not in your plan (it needs ARION Pro), so nothing was done.', retry: false });
  await h['ask-web-writer']({ tenant_id: T, flow_run_id: RUN, node_id: 'n5', config: { job: 'both' } });
  assert.deepEqual(ticks[0].jobKeys, ['arion.social']);
});

test('out of credits inside the run (the meter refused the drafting) -> held with the usage-plan sentence, the claim let go', async () => {
  const w = world();
  const { h } = handlers(w, { summary: { results: [{ tenantId: T, jobKey: 'arion.blog', runId: 'run-x', status: 'failed', drafted: 0 }], alerts: [{ tenantId: T, code: 'insufficient_credits' }], productOff: { skipped: [] } } });
  const out = await h['run-role'](body());
  assert.equal(out.body.held, true);
  assert.equal(out.body.message, OUT_OF_CREDITS);
  assert.equal(w.db.holds.length, 0);
});

test('the content kill switch answers paused before the plan is read', async () => {
  const w = world();
  let asked = false;
  const { h } = handlers(w, { env: { CONTENT_AGENT_DISABLED: '1' }, getEntitlements: async () => { asked = true; return plan(); } });
  const out = await h['run-role'](body());
  assert.equal(out.body.outcome, 'nothing');
  assert.equal(out.body.skipped, true);
  assert.equal(asked, false);
});

test("the tick's own answers: switched off, stopped, broken, blocked by the Brief", () => {
  assert.equal(draftedFrom({ results: [] }, T).nothing.includes('switched on'), true);
  assert.equal(draftedFrom({ results: [{ tenantId: T, status: 'skipped_halted', reason: 'cost ceiling' }] }, T).fail.retry, false);
  assert.equal(draftedFrom({ results: [{ tenantId: T, status: 'tick_error' }] }, T).fail.retry, true);
  assert.equal(draftedFrom({ jobStateUnreadable: true }, T).fail.retry, true);
  assert.equal(draftedFrom({ results: [{ tenantId: T, status: 'completed', drafted: 0, words: 'Add your services first.' }] }, T).nothing, 'Add your services first.');
});

/* ══ Reviews, SEO ═══════════════════════════════════════════════════════ */

test('arion.reviews: the flow\'s one review is answered; a held reply holds the run with its own words; posted -> published, decision approved by the owner', async () => {
  const w = world();
  const answers = [];
  const { h } = handlers(w, {
    reviewsOver: {
      answerReview: async (_p, args) => {
        answers.push(args);
        w.db.replies.set(D1, { draft_id: D1, status: 'held', held_reason: 'low_star', held_words: 'A review of 3 stars or fewer always waits for you.' });
        return { ok: true, status: 'held', draftId: D1 };
      },
    },
  });
  const held = await h['run-role']({ tenant_id: T, flow_run_id: RUN, node_id: 'n3', role_key: 'arion.reviews', record: { type: 'review', id: D1 } });
  assert.equal(held.body.held, true);
  assert.equal(held.body.message, 'A review of 3 stars or fewer always waits for you.');
  assert.equal(held.body.detail.reason, 'low_star');
  assert.equal(answers.length, 1);
  assert.equal(answers[0].draftId, D1, 'the flow\'s record is the review answered');
  assert.equal(answers[0].tenantId, T);
  w.db.replies.get(D1).status = 'posted';
  const out = await h['run-role']({ tenant_id: T, flow_run_id: RUN, node_id: 'n3', role_key: 'arion.reviews', record: { type: 'review', id: D1 } });
  assert.equal(out.body.outcome, 'published');
  assert.equal(out.body.message, 'ARION posted the reply on Google.');
  assert.equal(out.body.detail.decision, 'approved');
  assert.equal(out.body.detail.decided_by, 'owner');
  assert.equal(answers.length, 1, 'the review is answered once');
});

test('arion.reviews: the flow says Ask me first -> the answer is asked as Ask me first even when the role is Automatic; no review on the run -> nothing written', async () => {
  const w = world();
  const answers = [];
  const { h } = handlers(w, {
    jobsOn: fakeJobsOn({ [T]: [['arion.reviews', { mode: 'automatic', modeSetBy: 'Dana', modeSetAt: '2026-10-08T12:00:00Z' }]] }),
    reviewsOver: { answerReview: async (_p, args) => { answers.push(args); w.db.replies.set(D1, { draft_id: D1, status: 'held', held_reason: 'send_me_first' }); return { ok: true, status: 'held', draftId: D1 }; } },
  });
  await h['run-role']({ tenant_id: T, flow_run_id: RUN, node_id: 'n3', role_key: 'arion.reviews', config: { mode: 'review' }, record: { type: 'review', id: D1 } });
  assert.equal(answers[0].js.mode, 'review');
  const none = await h['run-role']({ tenant_id: T, flow_run_id: 'b0000009-0000-4000-8000-000000000009', node_id: 'n3', role_key: 'arion.reviews' });
  assert.equal(none.body.outcome, 'nothing');
  assert.match(none.body.message, /did not start from one/);
  assert.equal(answers.length, 1);
});

test('arion.seo: coming soon in the plan -> refused; switched on in a plan that allows it -> nothing done, no page changed', async () => {
  const w = world();
  const { h } = handlers(w);
  const refused = await h['run-role']({ tenant_id: T, flow_run_id: RUN, node_id: 'n4', role_key: 'arion.seo' });
  assert.equal(refused.body.error, 'not_in_plan');
  const allowed = handlers(world(), { getEntitlements: async () => plan({ roles: { 'arion.seo': true } }) });
  const out = await allowed.h['run-role'](body({ role_key: 'arion.seo' }));
  assert.equal(out.body.outcome, 'nothing');
  assert.match(out.body.message, /coming soon/);
});

test('refusals before anything is read: an unknown role, no run, a bad business, a person who is not a contact', async () => {
  const w = world();
  const { h, ticks } = handlers(w);
  assert.equal((await h['run-role'](body({ role_key: 'spark.bulk' }))).body.error, 'unknown_role');
  assert.equal((await h['run-role'](body({ flow_run_id: 'x' }))).body.error, 'bad_request');
  assert.equal((await h['run-role'](body({ tenant_id: 'x' }))).status, 400);
  assert.equal((await h['run-role'](body({ person_key: 'lead:2' }))).status, 400);
  assert.equal(ticks.length, 0);
});

test('tellWaitingFlows: a pending hold carrying the draft is resumed with the platform token', async () => {
  const w = world();
  w.db.holds.push({ hold_id: 5, flow_run_id: RUN, node_id: 'n2', tenant_id: T, status: 'pending', draft_refs_json: JSON.stringify([O1]) });
  const calls = [];
  const r = await holdsMod.tellWaitingFlows(w.pool, { tenantId: T, ref: O1 }, { env: { PLATFORM_API_URL: 'https://platform.test', PLATFORM_INTERNAL_TOKEN: 'tok' }, fetchImpl: async (url, init) => { calls.push({ url, init }); return { status: 200 }; } });
  assert.deepEqual(r, { held: true, told: 1, errors: [] });
  assert.equal(calls[0].url, 'https://platform.test/internal/flows/resume');
  assert.equal(calls[0].init.headers['x-internal-token'], 'tok');
});

/* ══ the guardrail library in ARION's doors ═════════════════════════════ */

const contentRow = (body) => ({
  output_id: O1, content_type: 'blog_post', title: 'Spring lawn care', meta_description: 'Tips', body_markdown: body,
  body_markdown_final: null, review_status: 'pending', decision_rule_flags_json: '[]', checks_json: null, job_key: 'arion.blog',
});
function rowPool(row) {
  const statements = [];
  return {
    statements,
    request() {
      const i = {};
      const r = {
        input(k, _t, v) { i[k] = v; return r; },
        async query(text) {
          statements.push({ text, inputs: { ...i } });
          if (/FROM arion\.content_agent_output/.test(text) && /SELECT/.test(text)) return { recordset: [row] };
          if (/@@ROWCOUNT AS affected/.test(text)) return { recordset: [{ affected: 1 }] };
          return { recordset: [] };
        },
      };
      return r;
    },
  };
}
const briefWith = (fields) => async () => ({ ok: true, brief: brief(fields) });

test('MUTATION guard: approving a post that names a competitor is refused by the library (GUARDRAIL); nothing is approved', async () => {
  const pool = rowPool(contentRow('Why we beat GreenCo Lawn every spring.'));
  await assert.rejects(
    approveOutput(pool, { tenantId: T, outputId: O1, actor: 'Dana', signal: async () => null, briefFor: briefWith({ competitors: ['GreenCo Lawn'] }) }),
    (err) => err instanceof DecisionRefused && err.code === 'GUARDRAIL' && err.status === 409 && /names a competitor/.test(err.message),
  );
  assert.equal(pool.statements.some((s) => /SET body_markdown_final/.test(s.text)), false);
});

test('approving clean words goes through; approved in advance with an unreadable Brief is refused', async () => {
  const ok = await approveOutput(rowPool(contentRow('Spring is here.')), { tenantId: T, outputId: O1, actor: 'Dana', signal: async () => null, briefFor: briefWith({}) });
  assert.equal(ok.review_status, 'approved');
  await assert.rejects(
    approveOutput(rowPool(contentRow('Spring is here.')), { tenantId: T, outputId: O1, actor: 'Approved in advance by Dana', inAdvance: true, briefFor: async () => ({ ok: false }) }),
    (err) => err.code === 'BRIEF_UNREADABLE',
  );
});

test('MUTATION guard: Automatic, the library refuses the approval in advance -> the draft waits with held_reason guardrail; nothing goes out', async () => {
  const held = [];
  const doors = {
    approve: async () => { throw Object.assign(new DecisionRefused(409, 'GUARDRAIL', 'Held before it went out: This uses negative wording ("crooks").'), {}); },
    publish: async () => { throw new Error('must not publish'); },
    handoff: async () => { throw new Error('must not hand off'); },
    markHeld: async (_p, a) => held.push(a),
    timeZone: async () => 'UTC', nextDayAt: () => 'x',
  };
  const out = await sendInAdvance({}, { tenantId: T, outputId: O1, contentType: 'blog_post', automaticBy: 'Approved in advance', doors });
  assert.equal(out.approved, false);
  assert.deepEqual(held, [{ tenantId: T, outputId: O1, reason: 'guardrail' }]);
  assert.equal(out.alerts.length, 0, 'not a failure of the run');
  assert.equal(out.flags[0].rule, 'guardrail_held');
});

test('MUTATION guard: the publisher refuses a post the library holds, before WordPress is called', async () => {
  const row = { ...contentRow('Our client Dana Ruiz loved her patio.'), review_status: 'approved', approved_at: '2026-10-16', published_at: null, site_id: null };
  let composed = false;
  await assert.rejects(
    publishApproved({ pool: rowPool(row), tenantId: T, outputId: O1, status: 'publish', compose: async () => { composed = true; return { ok: true }; }, briefFor: briefWith({}) }),
    (err) => err instanceof PublishRefused && err.code === 'guardrail' && /client's or customer's details/.test(err.message),
  );
  assert.equal(composed, false);
});

test('MUTATION guard: the social hand-off refuses a post the library holds; the scheduler is never called', async () => {
  const row = { output_id: O2, content_type: 'social_post', review_status: 'approved', body_markdown: 'FREE ROOF CHECK TODAY!!!', body_markdown_final: null, scheduled_social_post_id: null };
  let called = false;
  const out = await handoffSocial(rowPool(row), {
    tenantId: T, outputId: O2, scheduledFor: '2026-10-17T15:00:00Z', approvedBy: 'Dana',
    env: { LUMEN_API_BASE_URL: 'https://lumen.test', LUMEN_INTERNAL_SERVICE_TOKEN: 't' },
    fetchImpl: async () => { called = true; return { ok: true, json: async () => ({ post_id: 'x' }) }; },
    briefFor: briefWith({}),
  });
  assert.equal(out.ok, false);
  assert.equal(out.guardrail, true);
  assert.match(out.words, /off brand/);
  assert.equal(called, false);
});

test('MUTATION guard: an Automatic review reply the library holds is never posted; it waits with its sentence', async () => {
  const claims = [];
  const posted = [];
  const pool = {
    request() {
      const i = {};
      const r = {
        input(k, _t, v) { i[k] = v; return r; },
        async query(text) {
          if (/UPDATE arion\.gbp_reply_draft\s+SET run_id = @run/.test(text)) { claims.push({ ...i }); return { recordset: [{ affected: 1 }] }; }
          if (/OUTPUT INSERTED\.run_id/.test(text)) return { recordset: [{ run_id: 'run-1' }] };
          return { recordset: [] };
        },
      };
      return r;
    },
  };
  const row = { draft_id: D1, tenant_id: T, site_id: 's1', gbp_review_id: 'r5', reviewer_name: 'Lee Park', star_rating: 5, review_text: 'Great.', status: 'new', gbp_location_name: 'locations/1', gbp_oauth_token_ref: 'ref' };
  const out = await answerReviewRow(pool, { tenantId: T, row, js: { mode: 'automatic', modeSetBy: 'Dana', modeSetAt: '2026-10-08T12:00:00Z', playbook: (await import('./helpers/team-job-fakes.mjs')).jobState(T, 'arion.reviews').playbook } }, {
    getEntitlements: async () => ({ decided: true, features: { arion_business_reviews: { allowed: true, decided: true } }, agents: { arion: { bought: true, roles: { 'arion.reviews': { allowed: true, automatic_allowed: true } } } } }),
    ceiling: async () => ({ allowed: true }),
    api: { fetchReviews: async () => ({ reviews: [] }), replyToReview: async (...a) => { posted.push(a); return {}; } },
    briefFor: briefWith({}),
    draft: async () => ({ ok: true, draft: 'Thank you, Lee! Unlike other contractors, we always call back.' }),
  });
  assert.equal(posted.length, 0);
  assert.equal(out.status, 'held');
  assert.equal(claims[0].status, 'held');
  assert.equal(claims[0].reason, 'guardrail');
  assert.match(claims[0].words, /^Held before it went out: This uses negative wording/);
});

test('parseRoleBody: config.role from platform-api role flows, an old key read as its role', () => {
  const p = roles.parseRoleBody({ tenant_id: T, config: { role: 'arion.blog_posts', mode: 'review' } });
  assert.deepEqual(p.roleKeys, ['arion.blog']);
  assert.equal(p.flowMode, 'review');
});

test("MUTATION guard: the review replies' Post this reply is refused by the library; nothing is claimed or posted", async () => {
  const { makeReviewRepliesRouter } = await import('../routes/arion/reviewReplies.js');
  const posted = [];
  const statements = [];
  const pool = {
    request() {
      const i = {};
      const r = {
        input(k, _t, v) { i[k] = v; return r; },
        async query(text) {
          statements.push(text);
          if (/FROM arion\.gbp_reply_draft d\s+JOIN arion\.site/.test(text)) {
            return { recordset: [{ draft_id: D1, site_id: 's1', gbp_review_id: 'r1', reply_text: 'Thank you, Lee! Unlike other contractors, we always call back.', star_rating: 5, review_text: 'Great.', reviewer_name: 'Lee Park', status: 'held', gbp_oauth_token_ref: 'ref', gbp_location_name: 'loc' }] };
          }
          return { recordset: [{ affected: 1 }] };
        },
      };
      return r;
    },
  };
  const router = makeReviewRepliesRouter({
    getPool: async () => pool,
    api: () => ({ fetchReviews: async () => ({ reviews: [{ reviewId: 'r1', replyComment: null }] }), replyToReview: async (...a) => { posted.push(a); return { reply: {} }; } }),
    briefFor: briefWith({}), tell: async () => ({}),
  });
  const layer = router.stack.find((l) => l.route && l.route.path === '/:id/approve');
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await layer.route.stack[0].handle({ tenant: { tenantId: T }, params: { id: D1 }, body: {}, auth: { name: 'Dana Ruiz' } }, res);
  assert.equal(res.statusCode, 409, JSON.stringify(res.body));
  assert.equal(res.body.error.code, 'GUARDRAIL');
  assert.match(res.body.error.message, /negative wording/);
  assert.equal(posted.length, 0);
  assert.equal(statements.some((t) => /SET status = 'posting'/.test(t)), false, 'nothing was claimed');
});
