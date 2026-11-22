// Ask ARGUS hands a work request to ARION's role (D-CHAT-NO-WORK,
// MASTER_DEFECT_REGISTER 2026-10-16 09:27Z). LUMEN's chat (services/argus/
// chatWork.js) asks run-role the way platform-api's engine does, with node_id
// "argus-chat", config.source "chat", config.mode "review" and vars.brief =
// the chat's words. arion-api's side (lib/roles/runRole.js, contentRoles.js,
// holds.js, contentAgent/tick.js and drafting.js):
//   - the chat's words reach the writer as the owner's own words (one piece),
//   - the chat's first ask is always Ask me first, whatever the role's mode,
//   - no wake-up is sent for the chat's run (it is not a flow run),
//   - the drafted answer carries the draft's own words (detail.preview),
//   - the owner's yes (config.chat_yes) IS the owner's approval (verdict S1,
//     16 Oct), acted on only with the chat's signed action id, the signed-in
//     person and a pending hold: Ask me first (or Automatic the plan does not
//     allow) approves through Needs you's own writer as "<name> in Ask ARGUS"
//     and hands a social post to the scheduler (Social Content); a blog post
//     stays approved for "Put it on your website"; Automatic that the plan
//     allows sends it through the tick's Automatic door (sendInAdvance).
// The database, the tick, the doors and platform-api are stubbed.
//
// Mutations (each made once, the named test red, restored byte for byte):
//   lib/roles/runRole.js: `if (!ctx.chat) await holds.wakeFlow(` -> `await holds.wakeFlow(`
//     -> "MUTATION guard: the chat's step ..." RED
//   lib/roles/contentRoles.js: the `ownerAsk: briefOf(ctx.vars)` spread removed
//     -> "MUTATION guard: the chat's step ..." RED
//   lib/roles/runRole.js: `chatYes: chat && config.chat_yes === true` -> `chatYes: chat`
//     -> "MUTATION guard: the yes with the role Automatic ..." RED
//   lib/roles/contentRoles.js yes(): the approval as the person (`await approve(ctx.pool, {...})`
//     and the hand-off) replaced by `continue;` (the yes leaves an Ask me first draft unapproved)
//     -> "MUTATION guard: the yes with the role set to Ask me first ..." RED
//   lib/roles/runRole.js chatYesRefusal(): the readChatAction check removed (the yes acts
//     without the signed action id) -> "MUTATION guard: the yes without this run's signed action id ..." RED
//   lib/roles/runRole.js chatYesRefusal(): `if (!approvedByWords(p.person)) return fail(...)` removed
//     (the approval without the person) -> "MUTATION guard: the yes that names nobody ..." RED
//   lib/roles/runRole.js: `if (p.chatYes && hold?.status !== 'pending') return fail('nothing_waiting', ...)` removed
//     -> "MUTATION guard: a yes with no draft waiting ..." RED
//   lib/roles/runRole.js standing(): `ctx.chat ? [] : states.filter(...)` -> `states.filter(...)` (a chat
//     run puts an approved blog post on the website) -> "the yes on a blog post set to Ask me first ..." RED
//   lib/roles/holds.js: `if (row.node_id === CHAT_NODE) continue;` removed
//     -> "MUTATION guard: the owner's decision on Needs you never wakes a chat run" RED
import "./helpers/closePools.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import { makeFlowActionHandlers } from '../lib/flowActions.js';
import { makeContentRunner } from '../lib/roles/contentRoles.js';
import { CHAT_NODE, tellWaitingFlows } from '../lib/roles/holds.js';
import { parseRoleBody } from '../lib/roles/runRole.js';
import { buildUserTurn } from '../lib/contentAgent/drafting.js';
import { runTick } from '../lib/contentAgent/tick.js';
import { fakeJobsOn, fakeBriefFor } from './helpers/team-job-fakes.mjs';
import { backgroundSeams } from './helpers/engine-asks.mjs';

const T = 'a0000077-0000-4000-8000-000000000077';
const RUN = 'c0000077-0000-4000-8000-000000000077';
const O1 = 'e0000077-0000-4000-8000-000000000077';
const BRIEF = 'Write a social post about our most popular service for this week.\nIrrigation tune-ups. Write the post.';
const TOKEN = 'platform-token';
const DANA = { user_id: 'oid-dana', email: 'dana@example.com', name: 'Dana Ruiz' };

/** LUMEN's signed action id (services/argus/chatWork.js makeActionId), made here the same way. */
function actionId({ tenant = T, role = 'arion.social', run = RUN, exp = Date.now() + 86400000, secret = `argus-chat-work:${TOKEN}` } = {}) {
  const payload = Buffer.from(JSON.stringify({ t: tenant.toLowerCase(), r: role, run, w: 'social_post', exp })).toString('base64url');
  return `wa1.${payload}.${crypto.createHmac('sha256', secret).update(payload).digest('base64url')}`;
}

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
            db.holds.push({ hold_id: db.next++, flow_run_id: i.run, node_id: i.node, tenant_id: i.t, flow_id: i.flow, role_key: i.role, status: 'drafting', created_at: new Date().toISOString() });
            return none;
          }
          if (/FROM arion\.flow_role_hold WHERE flow_run_id = @run AND node_id = @node/.test(text)) {
            const h = db.holds.find((x) => x.flow_run_id === i.run && x.node_id === i.node);
            return { recordset: h ? [{ ...h, db_now: new Date().toISOString() }] : [] };
          }
          if (/UPDATE arion\.flow_role_hold SET status = N'pending'/.test(text)) { Object.assign(byId(), { status: 'pending', draft_refs_json: i.refs, credits: i.credits }); return none; }
          if (/UPDATE arion\.flow_role_hold SET status = N'done'/.test(text)) { Object.assign(byId(), { status: 'done', answer_json: i.answer }); return none; }
          if (/UPDATE arion\.flow_role_hold SET resume_sent_at/.test(text)) { Object.assign(byId(), { resume_sent_at: i.sent, resume_error: i.err }); return none; }
          if (/FROM argus\.credit_use u|FROM oliver\.argus_credit_use u/.test(text)) return { recordset: [{ credits: 7 }] };
          if (/SELECT output_id FROM arion\.content_agent_output\s+WHERE tenant_id = @t AND run_id IN/.test(text)) return { recordset: [...db.outputs.values()] };
          if (/SELECT content_type FROM arion\.content_agent_output WHERE tenant_id = @t AND output_id = @o/.test(text)) {
            const o = db.outputs.get(i.o);
            return { recordset: o ? [{ content_type: o.content_type }] : [] };
          }
          if (/FROM arion\.content_agent_output\s+WHERE tenant_id = @t AND output_id IN/.test(text)) return { recordset: [...db.outputs.values()] };
          return none;
        },
      };
      return r;
    },
  };
  return { db, pool };
}

const plan = { decided: true, agents: { arion: { bought: true, roles: { 'arion.social': { allowed: true, automatic_allowed: true }, 'arion.blog': { allowed: true, automatic_allowed: true } } } }, usage_plan: { decided: true, credits_left: 50 } };

function setup(w, { mode = 'review', review = 'pending', gate = { ok: true }, contentType = 'social_post', over = {} } = {}) {
  const seams = backgroundSeams();
  const ticks = [];
  const sent = [];
  const approvals = [];
  const handoffs = [];
  const published = [];
  const content = makeContentRunner({
    runTick: async (args) => {
      ticks.push({ ...args, states: (await args.jobsOn())?.on });
      w.db.outputs.set(O1, { output_id: O1, content_type: contentType, review_status: review, published_at: null, scheduled_social_post_id: null, title: 'Irrigation tune-ups', body_markdown: 'Spring is here: book your irrigation tune-up.' });
      return { results: [{ tenantId: T.toUpperCase(), jobKey: contentType === 'blog_post' ? 'arion.blog' : 'arion.social', runId: 'run-social', status: 'completed', drafted: 1 }], productOff: { skipped: [] }, alerts: [] };
    },
    autoGate: async () => gate,
    sendInAdvance: async (_pool, a) => {
      sent.push(a);
      const o = w.db.outputs.get(a.outputId);
      Object.assign(o, { review_status: 'approved', scheduled_social_post_id: 'sched-1' });
      return { approved: true, alerts: [], flags: [] };
    },
    // Needs you's own writer (lib/contentAgent/decisions.js approveOutput), stood in for.
    approveOutput: async (_pool, a) => {
      approvals.push(a);
      const o = w.db.outputs.get(a.outputId);
      if (o.review_status === 'escalated') throw Object.assign(new Error('Change the words first: it promises a price the Brief does not allow.'), { name: 'DecisionRefused', status: 409, code: 'ESCALATED' });
      Object.assign(o, { review_status: 'approved', reviewed_by: a.actor });
      return { review_status: 'approved' };
    },
    handoffSocial: over.handoffSocial || (async (_pool, a) => {
      handoffs.push(a);
      Object.assign(w.db.outputs.get(a.outputId), { scheduled_social_post_id: 'post-9' });
      return { ok: true, post_id: 'post-9', words: 'Scheduled for Fri 17 Oct, 10:00.' };
    }),
    // The website door (lib/contentAgent/publisher.js publishApproved), stood in for.
    publishApproved: async (a) => { published.push(a); Object.assign(w.db.outputs.get(a.outputId), { published_at: '2026-10-16T12:00:00Z' }); return { ok: true }; },
    businessTimeZone: async () => 'America/Chicago',
    nextDayAt: () => '2026-10-17T15:00:00.000Z',
    briefFor: fakeBriefFor(),
    checkMargin: async () => ({ verdict: 'ok' }), MARGIN: { BREACH: 'x' },
  });
  const role = contentType === 'blog_post' ? 'arion.blog' : 'arion.social';
  const jobs = mode === 'automatic'
    ? [[role, { mode: 'automatic', modeSetBy: 'Dana Ruiz', modeSetAt: '2026-10-08T10:00:00Z' }]]
    : [role];
  const h = makeFlowActionHandlers({
    env: seams.env, defer: seams.defer, fetchImpl: seams.fetchImpl,
    getPool: async () => w.pool, getEntitlements: async () => plan,
    jobsOn: fakeJobsOn({ [T]: jobs }),
    roleRunners: { 'arion.blog': content, 'arion.social': content },
  });
  return { h, ticks, sent, approvals, handoffs, published, seams };
}

const ask = { tenant_id: T, flow_id: null, flow_run_id: RUN, node_id: CHAT_NODE, idempotency_key: `chat:${RUN}`, role_key: 'arion.social', config: { role: 'arion.social', mode: 'review', source: 'chat' }, vars: { brief: BRIEF } };
const yes = { ...ask, config: { role: 'arion.social', source: 'chat', chat_yes: true }, action_id: actionId(), person: DANA };
const blogAsk = { ...ask, role_key: 'arion.blog', config: { role: 'arion.blog', mode: 'review', source: 'chat' } };
const blogYes = { ...blogAsk, config: { role: 'arion.blog', source: 'chat', chat_yes: true }, action_id: actionId({ role: 'arion.blog' }), person: DANA };

async function drafted(w, opts) {
  const s = setup(w, opts);
  const first = await s.h['run-role'](opts?.contentType === 'blog_post' ? blogAsk : ask);
  assert.equal(first.body.outcome, 'drafting');
  await s.seams.drain();
  return s;
}

test('MUTATION guard: the chat\'s step: the chat\'s words reach the writer as the owner\'s own words, Ask me first whatever the role says, no wake-up, and the drafted answer carries the draft\'s words', async () => {
  const w = world();
  const { h, ticks, seams, sent } = await drafted(w, { mode: 'automatic' });
  assert.equal(ticks.length, 1);
  assert.equal(ticks[0].ownerAsk, BRIEF, 'the chat\'s words are the owner\'s words in the writer');
  assert.deepEqual(ticks[0].jobKeys, ['arion.social']);
  assert.equal(ticks[0].states.get(T.toUpperCase()).get('arion.social').mode, 'review', 'the chat\'s first ask is Ask me first');
  assert.equal(seams.wakes.length, 0, 'no wake-up for the chat\'s run: it is not a flow run');
  assert.equal(sent.length, 0, 'nothing went out');
  const next = await h['run-role'](ask);
  assert.equal(next.body.held, true);
  assert.equal(next.body.outcome, 'drafted');
  assert.deepEqual(next.body.detail.draft_refs, [O1]);
  assert.equal(next.body.detail.credits, 7, 'the role\'s own credits');
  assert.deepEqual(next.body.detail.preview, [{ ref: O1, kind: 'social_post', title: 'Irrigation tune-ups', text: 'Spring is here: book your irrigation tune-up.', questions: [], publish_at: null, publish_at_words: null }]);
});

test('a flow step (not the chat\'s) carries no preview, and the chat\'s node alone is not the chat', async () => {
  assert.equal(parseRoleBody({ ...ask, config: { role: 'arion.social', mode: 'review' } }).chat, false);
  assert.equal(parseRoleBody({ ...ask, node_id: 'n1' }).chat, false);
  assert.equal(parseRoleBody(ask).chat, true);
  assert.equal(parseRoleBody(ask).chatYes, false);
  assert.equal(parseRoleBody(yes).chatYes, true);
});

test('MUTATION guard: the yes with the role set to Ask me first approves the post as the person through Needs you\'s own writer and puts it in Social Content', async () => {
  const w = world();
  const { h, sent, approvals, handoffs } = await drafted(w, { mode: 'review' });
  const out = await h['run-role'](yes);
  assert.equal(sent.length, 0, 'not the Automatic door');
  assert.equal(approvals.length, 1, 'Needs you\'s Approve writer');
  assert.equal(approvals[0].outputId, O1);
  assert.equal(approvals[0].actor, 'Dana Ruiz in Ask ARGUS', 'the approval says who gave it, and where');
  assert.equal(typeof approvals[0].loadCheckCtx, 'function', 'the checks Approve runs on changed words are there');
  assert.equal(w.db.outputs.get(O1).review_status, 'approved');
  assert.equal(handoffs.length, 1, 'handed to the scheduler as Approve does');
  assert.equal(handoffs[0].approvedBy, 'Dana Ruiz in Ask ARGUS');
  assert.equal(handoffs[0].scheduledFor, '2026-10-17T15:00:00.000Z', 'the role\'s next post time');
  assert.equal(out.body.ok, true);
  assert.equal(out.body.outcome, 'published');
  assert.deepEqual(out.body.detail.yes, { ok: true, outcome: 'scheduled', words: 'Saved to Social Content. Scheduled for Fri 17 Oct, 10:00.', approved_by: 'Dana Ruiz in Ask ARGUS' });
  assert.equal(out.body.detail.decision, 'approved');
});

test('the yes on a blog post set to Ask me first approves it and keeps "Put it on your website" for the owner: nothing goes on the website', async () => {
  const w = world();
  const { h, approvals, handoffs, sent, published } = await drafted(w, { mode: 'review', contentType: 'blog_post' });
  const out = await h['run-role'](blogYes);
  assert.equal(published.length, 0, 'the website door was not used');
  assert.equal(approvals.length, 1);
  assert.equal(approvals[0].actor, 'Dana Ruiz in Ask ARGUS');
  assert.equal(handoffs.length, 0);
  assert.equal(sent.length, 0);
  assert.equal(w.db.outputs.get(O1).review_status, 'approved');
  assert.equal(w.db.outputs.get(O1).published_at, null, 'not on the website');
  assert.equal(out.body.detail.yes.ok, true);
  assert.equal(out.body.detail.yes.outcome, 'approved');
  assert.equal(out.body.detail.yes.words, 'Approved. It goes on your website when you press "Put it on your website".');
});

test('MUTATION guard: the yes without this run\'s signed action id is refused and approves nothing (none, forged, another business, another run, lapsed)', async () => {
  const bad = [
    { ...yes, action_id: undefined },
    { ...yes, action_id: actionId({ secret: 'argus-chat-work:someone-else' }) },
    { ...yes, action_id: actionId({ tenant: 'a0000088-0000-4000-8000-000000000088' }) },
    { ...yes, action_id: actionId({ run: 'c0000088-0000-4000-8000-000000000088' }) },
    { ...yes, action_id: actionId({ role: 'arion.blog' }) },
    { ...yes, action_id: actionId({ exp: Date.now() - 1000 }) },
  ];
  for (const body of bad) {
    const w = world();
    const { h, approvals, sent } = await drafted(w, { mode: 'review' });
    const out = await h['run-role'](body);
    assert.equal(out.body.ok, false);
    assert.equal(out.body.error, 'action_unknown');
    assert.equal(approvals.length + sent.length, 0);
    assert.equal(w.db.outputs.get(O1).review_status, 'pending');
  }
});

test('MUTATION guard: the yes that names nobody is refused: an approval always says who gave it', async () => {
  for (const person of [undefined, null, {}, { name: '  ' }]) {
    const w = world();
    const { h, approvals } = await drafted(w, { mode: 'review' });
    const out = await h['run-role']({ ...yes, person });
    assert.equal(out.body.ok, false);
    assert.equal(out.body.error, 'who_unknown');
    assert.equal(approvals.length, 0);
    assert.equal(w.db.outputs.get(O1).review_status, 'pending');
  }
});

test('MUTATION guard: a yes with no draft waiting is refused, never a fresh draft', async () => {
  const w = world();
  const { h, ticks, approvals, sent } = setup(w, { mode: 'automatic' });
  const out = await h['run-role'](yes);
  assert.equal(out.body.ok, false);
  assert.equal(out.body.error, 'nothing_waiting');
  assert.equal(ticks.length, 0, 'nothing was written');
  assert.equal(approvals.length + sent.length, 0);
  assert.equal(w.db.holds.length, 0, 'no hold was claimed');
});

test('MUTATION guard: the yes with the role Automatic and the plan allowing it sends the draft through the Automatic door; an ask without the yes sends nothing', async () => {
  const w = world();
  const { h, sent } = await drafted(w, { mode: 'automatic' });
  const again = await h['run-role'](ask);
  assert.equal(again.body.outcome, 'drafted');
  assert.equal(sent.length, 0, 'no yes, nothing out');
  const out = await h['run-role'](yes);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].outputId, O1);
  assert.equal(sent[0].contentType, 'social_post');
  assert.equal(sent[0].automaticBy, 'Approved in advance by Dana Ruiz on 8 Oct 2026');
  assert.equal(out.body.ok, true);
  assert.equal(out.body.outcome, 'published');
  assert.equal(out.body.detail.decision, 'approved');
});

test('the yes with the role Automatic that the plan does not allow is still the owner\'s approval; a draft a check escalated is never approved as written, and why is said', async () => {
  const w = world();
  const { h, sent, approvals } = await drafted(w, { mode: 'automatic', gate: { ok: false, reason: 'automatic_not_allowed', words: 'Automatic needs the Business plan.' } });
  const out = await h['run-role'](yes);
  assert.equal(sent.length, 0, 'not the Automatic door');
  assert.equal(approvals.length, 1);
  assert.equal(approvals[0].actor, 'Dana Ruiz in Ask ARGUS');
  assert.equal(out.body.detail.yes.ok, true);

  const w2 = world();
  const s2 = await drafted(w2, { mode: 'automatic', review: 'escalated' });
  const out2 = await s2.h['run-role'](yes);
  assert.equal(s2.sent.length, 0, 'an escalated draft never goes by itself');
  assert.equal(s2.handoffs.length, 0);
  assert.equal(out2.body.outcome, 'drafted');
  assert.equal(out2.body.held, true);
  assert.equal(out2.body.detail.yes.ok, false);
  assert.equal(out2.body.detail.yes.words, 'Change the words first: it promises a price the Brief does not allow.');
  assert.equal(w2.db.outputs.get(O1).review_status, 'escalated');
});

test('MUTATION guard: the owner\'s decision on Needs you never wakes a chat run (it has no flow run)', async () => {
  const wakes = [];
  const pool = {
    request() {
      const r = {
        input() { return r; },
        async query(text) {
          if (/SELECT hold_id, flow_run_id, node_id FROM arion\.flow_role_hold/.test(text)) {
            return { recordset: [{ hold_id: 1, flow_run_id: RUN, node_id: CHAT_NODE }, { hold_id: 2, flow_run_id: 'd0000077-0000-4000-8000-000000000077', node_id: 'n1' }] };
          }
          return { recordset: [], rowsAffected: [1] };
        },
      };
      return r;
    },
  };
  const out = await tellWaitingFlows(pool, { tenantId: T, ref: O1 }, {
    env: { PLATFORM_API_URL: 'https://platform.test', PLATFORM_INTERNAL_TOKEN: 'tok' },
    fetchImpl: async (url, init) => { wakes.push(JSON.parse(init.body)); return { status: 200 }; },
  });
  assert.deepEqual(wakes.map((x) => x.node_id), ['n1']);
  assert.equal(out.told, 1);
});

test('the owner\'s words lead the drafting prompt; the tick writes ONE piece with them, the weekly run as many as the role says', async () => {
  const turn = buildUserTurn({ topic: { keyword: 'irrigation tune up' }, styleContext: null, ownerAsk: BRIEF });
  assert.match(turn, /THE OWNER ASKED FOR THIS PIECE, in their own words/);
  assert.ok(turn.includes(BRIEF));
  assert.equal(buildUserTurn({ topic: { keyword: 'x' }, styleContext: null }).includes('THE OWNER ASKED'), false);
  const recording = () => ({ request() { const r = { input() { return r; }, async query(text) { if (/OUTPUT INSERTED\.run_id/.test(text)) return { recordset: [{ run_id: 'r1' }] }; return { recordset: [] }; } }; return r; } });
  const ALL_ON = async (product, ids) => ({ product, owned: [...ids], off: [], unknown: [], undecided: false, error: null });
  const research = async () => ({ provider: 'none', capabilities: { provider: 'none' }, rows: [{ keyword: 'lawn care tips' }], detail: 'test' });
  for (const [ownerAsk, slots] of [[BRIEF, 1], [null, 3]]) {
    const calls = [];
    await runTick({
      pool: recording(), env: {}, ownership: ALL_ON, notify: async () => [], doResearch: research,
      jobsOn: fakeJobsOn({ [T]: [['arion.social', { vars: { posts_per_week: 3 } }]] }), briefFor: fakeBriefFor(),
      cycle: async (args) => { calls.push(args); return { runId: 'r', status: 'completed', outcome: 'selected', drafted: 1, escalated: 0, costUsd: 0, alerts: [] }; },
      ...(ownerAsk ? { ownerAsk } : {}),
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].slots, slots);
    assert.equal(calls[0].ownerAsk, ownerAsk ?? undefined);
  }
});

// Round 4 (minors M1 and M2, 16 Oct; each mutation made once, the named test red, restored):
//   lib/roles/contentRoles.js yes(): the `if (s.state !== 'pending') { ...alreadyOf(s)... continue; }` branch -> `if (s.state !== 'pending') continue;`
//     -> "a yes on a draft decided earlier ..." RED
//   lib/roles/contentRoles.js yes(): the hand-off failure pushed as done -> `hold(YES_WORDS.socialNotScheduled(sent?.words), ...)` again
//     -> "approved but not handed to Social Content ..." RED
test('a yes on a draft decided earlier approves nothing again and answers what already happened: in Social Content, approved for the website click, or said no to', async () => {
  const w = world();
  const { h, approvals, handoffs } = await drafted(w, { mode: 'review' });
  Object.assign(w.db.outputs.get(O1), { review_status: 'approved', scheduled_social_post_id: 'post-3' });
  const out = await h['run-role'](yes);
  assert.equal(approvals.length, 0, 'not approved a second time');
  assert.equal(handoffs.length, 0);
  assert.deepEqual(out.body.detail.yes, { ok: true, outcome: 'already_scheduled', words: 'Already in Social Content.', approved_by: 'Dana Ruiz in Ask ARGUS' });

  const w2 = world();
  const b = await drafted(w2, { mode: 'review', contentType: 'blog_post' });
  Object.assign(w2.db.outputs.get(O1), { review_status: 'approved' });
  const out2 = await b.h['run-role'](blogYes);
  assert.equal(b.approvals.length, 0);
  assert.equal(out2.body.detail.yes.outcome, 'already_approved');
  assert.equal(out2.body.detail.yes.words, 'Already approved. It goes on your website when you press "Put it on your website".');

  const w3 = world();
  const r = await drafted(w3, { mode: 'review' });
  Object.assign(w3.db.outputs.get(O1), { review_status: 'rejected' });
  const out3 = await r.h['run-role'](yes);
  assert.equal(r.approvals.length, 0);
  assert.equal(out3.body.detail.yes.outcome, 'already_rejected');
  assert.equal(out3.body.detail.yes.words, 'You said no to this draft in Needs you, so it stays there and nothing more was done.');

  const w4 = world();
  const a = await drafted(w4, { mode: 'review' });
  Object.assign(w4.db.outputs.get(O1), { review_status: 'approved' });
  const out4 = await a.h['run-role'](yes);
  assert.equal(a.approvals.length, 0);
  assert.equal(out4.body.detail.yes.outcome, 'already_approved');
  assert.equal(out4.body.detail.yes.words, 'Already approved, but it is not in Social Content yet. Try again from Needs you.');
});

test('approved but not handed to Social Content: the approval stands and the words say so in one piece, never "not approved" in front of "Approved, but"', async () => {
  const w = world();
  const { h, approvals } = await drafted(w, { mode: 'review', over: { handoffSocial: async () => ({ ok: false, words: 'The scheduler could not be reached.' }) } });
  const out = await h['run-role'](yes);
  assert.equal(approvals.length, 1, 'approved as the person');
  assert.equal(w.db.outputs.get(O1).review_status, 'approved');
  assert.equal(out.body.detail.yes.ok, true);
  assert.equal(out.body.detail.yes.outcome, 'approved');
  assert.equal(out.body.detail.yes.words, 'Approved, but it is not in Social Content yet: The scheduler could not be reached. Try again from Needs you.');
});
