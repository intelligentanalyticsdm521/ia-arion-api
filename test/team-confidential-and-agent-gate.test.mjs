// test/team-confidential-and-agent-gate.test.mjs - two rules ARION's roles
// must keep after platform-api migration 060 (phase A verdict M1 and M5).
//
// 1. customers_are_confidential (the Brief's hard rule, SCOPE_BUSINESS_BRIEF_
//    REWORK 1.4) is a check this repo RUNS for Blog Posts, Social Media and
//    Reviews: the starters 060 seeds name it, and a run whose playbook names a
//    check this repo cannot run closes failed (unknown_check). It holds a
//    customer's name, address or amount in public words; the names you may
//    mention, the business's own name and towns, and the reviewer being
//    answered are never held. The old name no_names_from_never_name runs as
//    it for one deploy window. The never-mention list is not needed.
// 2. Before a role goes out by itself (lib/team/agentGate.js), the plan answer
//    must say ARION is switched on (true during a trial) and the role may go
//    out by itself (Business). Otherwise the draft waits on Needs you with
//    the reason; an answer that cannot be read waits too.
//
// Stubbed pools and stand-in readers only. Mutations run for this file (edit,
// run, restore), each turns it red:
//   M-A remove customers_are_confidential from CHECKS (lib/jobChecks.js)
//       -> "every ARION starter in the shared contract passes the gate"
//   M-B tick.js ignores the gate (automatic = setAutomatic)
//       -> "the content tick: Automatic on Pro waits"
//   M-C decideReply skips the gate line
//       -> "review replies: Automatic on Pro waits"
import "./helpers/closePools.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  runChecks, CHECKS, HELD_WORDS, PLATFORM_CHECKS, RUNNABLE_CHECKS, JOB, unknownChecksFor, confidentialHit,
  checkContext, canonicalCheck,
} from '../lib/jobChecks.js';
import { gateJob, runTick } from '../lib/contentAgent/tick.js';
import { pendingReason } from '../lib/contentAgent/runner.js';
import { checksToRerun, heldWordsFromFlags } from '../lib/contentAgent/decisions.js';
import { decideReply } from '../lib/gbpReplyRunner.js';
import { takeInAndAnswer } from './helpers/review-intake.mjs';
import { goesOutByItself, autoGate, GATE_WORDS } from '../lib/team/agentGate.js';
import { normaliseContentRow } from '../lib/agents/activity.js';
import { planSaying, agentsAnswer, UNREACHABLE } from './helpers/feature-fakes.mjs';
import { fakeJobsOn, fakeBriefFor, brief, BRIEF_WITH_SERVICES, STARTERS } from './helpers/team-job-fakes.mjs';

const C = JSON.parse(fs.readFileSync(new URL('./fixtures/agent-jobs-contract.json', import.meta.url), 'utf8'));
const T1 = 'a1111111-1111-4111-8111-111111111111';
const ALL_ON = async (product, ids) => ({ product, owned: [...ids], off: [], unknown: [], undecided: false, error: null });
const AUTO = { mode: 'automatic', modeSetBy: 'Dana Ruiz', modeSetAt: '2026-10-08T12:00:00Z' };

function recordingPool(answer = () => null) {
  const statements = [];
  return {
    statements,
    request() {
      const inputs = {};
      const req = {
        input(name, _t, v) { inputs[name] = v; return req; },
        async query(text) {
          statements.push({ text, inputs: { ...inputs } });
          const got = answer(text, inputs);
          if (got) return { recordset: got };
          if (/OUTPUT INSERTED\.run_id/.test(text)) return { recordset: [{ run_id: `run-${statements.length}` }] };
          if (/@@ROWCOUNT AS affected/.test(text)) return { recordset: [{ affected: 1 }] };
          if (/OBJECT_ID\(@n/.test(text)) return { recordset: [{ id: 1 }] };
          return { recordset: [] };
        },
      };
      return req;
    },
  };
}

/* ══ 1. the confidentiality rule ═══════════════════════════════════════ */

test('every ARION starter in the shared contract passes the gate (no unknown_check after migration 060)', () => {
  for (const d of C.definitions.filter((x) => x.job_key.startsWith('arion.'))) {
    const def = d.def;
    assert.ok(def.steps.some((s) => Array.isArray(s.checks) && s.checks.includes('customers_are_confidential')), `${d.job_key} names the rule`);
    assert.deepEqual(unknownChecksFor(d.job_key, def.steps.find((s) => s.checks).checks), [], d.job_key);
    const g = gateJob(d.job_key, { playbook: { def } }, BRIEF_WITH_SERVICES);
    if (d.job_key !== JOB.REVIEWS) assert.equal(g.ok, true, `${d.job_key}: ${g.words}`);
  }
  for (const j of C.jobs.filter((x) => String(x.runner_ref || '').startsWith('arion:'))) {
    for (const c of j.platform_checks) assert.equal(typeof CHECKS[c], 'function', `${j.job_key}: ${c}`);
  }
});

test('the rule is a platform check of Blog Posts, Social Media and Reviews, and each runner runs it', () => {
  for (const k of [JOB.BLOG, JOB.SOCIAL, JOB.REVIEWS]) {
    assert.ok(PLATFORM_CHECKS[k].includes('customers_are_confidential'), k);
    assert.ok(RUNNABLE_CHECKS[k].includes('customers_are_confidential'), k);
    assert.equal(PLATFORM_CHECKS[k].includes('no_names_from_never_name'), false, `${k}: the old check is gone`);
  }
});

const fires = (text, ctx = {}) => runChecks(text, ['customers_are_confidential'], ctx).fired.map((f) => f.words);
const HELD = [HELD_WORDS.customers_are_confidential];

test("a customer's name, address or amount in public words is held, with no list saved", () => {
  assert.deepEqual(fires('We just finished a patio for our client Dana Ruiz.'), HELD);
  assert.deepEqual(fires('A customer named Jo loved the new beds.'), HELD);
  assert.deepEqual(fires('The Hartley family loves their new patio.'), HELD);
  assert.deepEqual(fires('Fresh sod went down at 1420 Oak Ridge Dr. this week.'), HELD);
  assert.deepEqual(fires('She paid $4,200 for the deck and loves it.'), HELD);
  assert.deepEqual(fires('Your invoice of $300 is ready.'), HELD);
});

test('ordinary words are not held: headings, towns, the business name, days and house styles', () => {
  const ctx = checkContext(brief({ serviceArea: { cities: ['Springfield'] } }, { businessName: 'Green Acres Lawn' }));
  for (const t of ['What Our Customers Say About Us', 'Our Customer Service Team is here for you.', 'the Springfield home show is back',
    'Green Acres Lawn mows all of Springfield.', '4 Signs Your Drive Needs Sealing', 'A customer called Monday to book.',
    'We restored the Tudor home on the corner.', 'We love our customers. Spring is here.']) {
    assert.deepEqual(fires(t, ctx), [], t);
  }
});

test('the names you may mention and the reviewer being answered are never held', () => {
  assert.deepEqual(fires('Thanks to our client Pat Moore for the kind words!', { namesYouMayMention: ['Pat Moore'] }), []);
  assert.deepEqual(fires('Thank you, Lee Park! We loved working on your yard.', { addressee: 'Lee Park', customerNames: ['Lee Park'] }), []);
  assert.deepEqual(fires('Thank you, Lee! Our client Sam Ortiz said the same.', { addressee: 'Lee Park' }), HELD, 'another customer is still held');
});

test('the retired never-mention list is extra protected names when present; empty or missing changes nothing', () => {
  assert.deepEqual(fires('We finished at Hartley Farms.', { namesNeverMention: ['Hartley Farms'] }), HELD);
  assert.deepEqual(fires('We finished the back field.', { namesNeverMention: [] }), []);
  assert.deepEqual(fires('We finished the back field.', {}), []);
  assert.equal(confidentialHit('We finished the back field.'), null);
});

test('DEPLOY WINDOW: the old name runs as the rule, in a playbook, in a stored draft and in Needs you', () => {
  assert.equal(canonicalCheck('no_names_from_never_name'), 'customers_are_confidential');
  const old = structuredClone(STARTERS['arion.blog']);
  old.steps[2].checks = old.steps[2].checks.map((c) => (c === 'customers_are_confidential' ? 'no_names_from_never_name' : c));
  assert.equal(gateJob(JOB.BLOG, { playbook: { def: old } }, BRIEF_WITH_SERVICES).ok, true);
  assert.deepEqual(runChecks('Our client Dana Ruiz.', ['no_names_from_never_name'], {}).fired.map((f) => f.check), ['customers_are_confidential']);
  assert.ok(checksToRerun(JOB.BLOG, JSON.stringify(['no_names_from_never_name'])).includes('customers_are_confidential'));
  assert.equal(checksToRerun(JOB.BLOG, JSON.stringify(['no_names_from_never_name'])).includes('no_names_from_never_name'), false);
  assert.equal(heldWordsFromFlags([{ rule: 'check:no_names_from_never_name' }]), HELD_WORDS.customers_are_confidential);
});

/* ══ 2. the agent gate ════════════════════════════════════════════════ */

const plan = (opts) => planSaying({}, { agents: agentsAnswer(opts) });

test('goesOutByItself: bought and Business go; not bought, below Business and undecided wait', () => {
  const p = (opts) => ({ agents: agentsAnswer(opts) });
  assert.deepEqual(goesOutByItself(p({}), 'arion.blog'), { ok: true });
  assert.deepEqual(goesOutByItself(p({ bought: false }), 'arion.blog'), { ok: false, reason: 'agent_not_bought', words: 'ARION is not switched on for this business.' });
  assert.deepEqual(goesOutByItself(p({ automatic: false }), 'arion.blog'), { ok: false, reason: 'automatic_needs_business', words: 'Automatic needs the Business plan.' });
  assert.equal(goesOutByItself(p({ bought: null }), 'arion.blog').reason, 'plan_unconfirmed');
  assert.equal(goesOutByItself(p({ automatic: null }), 'arion.blog').reason, 'plan_unconfirmed');
  assert.equal(goesOutByItself(null, 'arion.blog').reason, 'plan_unconfirmed');
  assert.equal(goesOutByItself({ features: {} }, 'arion.blog').reason, 'plan_unconfirmed', 'an older answer with no agents node waits');
  assert.equal(HELD_WORDS.agent_not_bought, GATE_WORDS.notBought('arion'));
  assert.equal(HELD_WORDS.automatic_needs_business, GATE_WORDS.needsBusiness);
  assert.equal(HELD_WORDS.plan_unconfirmed, GATE_WORDS.unconfirmed);
});

test('autoGate never throws: a read that throws waits', async () => {
  assert.equal((await autoGate(T1, 'arion.blog', { getEntitlements: async () => { throw new Error('down'); } })).reason, 'plan_unconfirmed');
  assert.equal((await autoGate(T1, 'arion.blog', { getEntitlements: UNREACHABLE })).reason, 'plan_unconfirmed');
});

const research = async () => ({ provider: 'none', capabilities: { provider: 'none' }, rows: [{ keyword: 'lawn care tips' }], detail: 'test' });
const okCycle = (calls) => async (args) => { calls.push(args); return { runId: 'r', status: 'completed', outcome: 'selected', drafted: 1, escalated: 0, costUsd: 0, alerts: [] }; };
async function tickWith(getEntitlements, state = AUTO) {
  const calls = [];
  await runTick({
    pool: recordingPool(), env: {}, ownership: ALL_ON, notify: async () => [], doResearch: research, log: () => {},
    jobsOn: fakeJobsOn({ [T1]: [['arion.blog', state]] }), briefFor: fakeBriefFor(), cycle: okCycle(calls), getEntitlements,
  });
  return calls[0];
}

test('the content tick: Automatic on Business goes out in advance; Automatic on Pro waits with the sentence', async () => {
  const biz = await tickWith(plan({}));
  assert.equal(biz.automaticBy, 'Approved in advance by Dana Ruiz on 8 Oct 2026');
  const pro = await tickWith(plan({ automatic: false }));
  assert.equal(pro.automaticBy, null);
  assert.equal(pro.holdReason, 'automatic_needs_business');
  const notBought = await tickWith(plan({ bought: false }));
  assert.equal(notBought.automaticBy, null);
  assert.equal(notBought.holdReason, 'agent_not_bought');
  const unknown = await tickWith(UNREACHABLE);
  assert.equal(unknown.automaticBy, null);
  assert.equal(unknown.holdReason, 'plan_unconfirmed');
  const review = await tickWith(UNREACHABLE, { mode: 'review' });
  assert.equal(review.holdReason, 'send_me_first', 'Send me first is not asked about the plan');
});

test('a draft held by the gate is stored with its reason, and Needs you says it', () => {
  const unit = { escalated: false, guardrails: { verdict: 'pass' } };
  assert.equal(pendingReason(unit, { automaticBy: null, holdReason: 'automatic_needs_business' }), 'automatic_needs_business');
  assert.equal(pendingReason(unit, { automaticBy: null, holdReason: 'agent_not_bought' }), 'agent_not_bought');
  assert.equal(pendingReason(unit, { automaticBy: null, holdReason: 'nonsense' }), 'send_me_first');
  const row = (held_reason) => normaliseContentRow({
    output_id: 'o1', content_type: 'blog_post', review_status: 'pending', held_reason, title: 't', body_markdown: 'b',
    created_at: '2026-10-08T12:00:00Z', job_key: 'arion.blog', decision_rule_flags_json: '[]',
  });
  assert.equal(row('automatic_needs_business').held_words, 'Automatic needs the Business plan.');
  assert.equal(row('agent_not_bought').held_words, 'ARION is not switched on for this business.');
});

function reviewWorld(getEntitlements, { reviews, mode = 'automatic' } = {}) {
  const posted = [];
  const drafts = [];
  const pool = recordingPool((text, inputs) => {
    if (/SELECT gbp_review_id FROM arion\.gbp_reply_draft/.test(text)) return [];
    if (/FROM arion\.site\s+WHERE tenant_id IN/.test(text)) return [{ tenant_id: T1, site_id: 's1', gbp_location_name: 'locations/1', gbp_oauth_token_ref: 'ref' }];
    if (/INSERT INTO arion\.gbp_reply_draft/.test(text)) { drafts.push({ ...inputs, id: `d${drafts.length + 1}` }); return [{ draft_id: `d${drafts.length}` }]; }
    // The Reviews role's answer writes the reply into the review's 'new' row.
    if (/UPDATE arion\.gbp_reply_draft\s+SET run_id = @run/.test(text)) { Object.assign(drafts.find((d) => d.id === inputs.id), inputs); return [{ affected: 1 }]; }
    return null;
  });
  const deps = {
    ownership: ALL_ON, getEntitlements,
    ceiling: async () => ({ allowed: true }),
    api: {
      fetchReviews: async () => ({ reviews }),
      replyToReview: async (_t, _l, id, text) => { posted.push({ id, text }); return { reply: {} }; },
    },
    jobsOn: fakeJobsOn({ [T1]: [['arion.reviews', mode === 'automatic' ? AUTO : { mode }]] }),
    briefFor: fakeBriefFor(brief({ brandVoice: 'Warm.' })),
    draft: async ({ review }) => ({ ok: true, draft: review.comment.includes('OTHER') ? `Thank you, ${review.reviewerName}! Our client Sam Ortiz said the same.` : `Thank you, ${review.reviewerName}.` }),
    fireEvent: async () => null,
  };
  return { pool, deps, posted, drafts };
}
const FIVE = { reviewId: 'r5', reviewerName: 'Lee Park', starRating: 5, comment: 'Great job.' };

test('review replies: Automatic on Business posts a 5-star reply that thanks the reviewer by name', async () => {
  const w = reviewWorld(plan({}), { reviews: [FIVE] });
  await takeInAndAnswer(w.pool, () => {}, w.deps);
  assert.deepEqual(w.posted.map((p) => p.id), ['r5']);
});

test('review replies: Automatic on Pro waits ("Automatic needs the Business plan."), nothing is posted', async () => {
  const w = reviewWorld(plan({ automatic: false }), { reviews: [FIVE] });
  await takeInAndAnswer(w.pool, () => {}, w.deps);
  assert.equal(w.posted.length, 0);
  assert.equal(w.drafts[0].reason, 'automatic_needs_business');
  assert.equal(w.drafts[0].words, 'Automatic needs the Business plan.');
  assert.equal(w.drafts[0].status, 'held');
});

test('review replies: ARION not switched on waits with its sentence; an unreadable plan waits too', async () => {
  const off = reviewWorld(plan({ bought: false }), { reviews: [FIVE] });
  await takeInAndAnswer(off.pool, () => {}, off.deps);
  assert.equal(off.posted.length, 0);
  assert.equal(off.drafts[0].words, 'ARION is not switched on for this business.');
  assert.equal(decideReply({ stars: 5, fired: [], mode: 'automatic', hold: 'by_mode', minStars: 4, gate: null }).reason, 'plan_unconfirmed');
});

test('review replies: naming another customer is held on Automatic, even on Business', async () => {
  const w = reviewWorld(plan({}), { reviews: [{ ...FIVE, comment: 'OTHER' }] });
  await takeInAndAnswer(w.pool, () => {}, w.deps);
  assert.equal(w.posted.length, 0);
  assert.equal(w.drafts[0].reason, 'check:customers_are_confidential');
  assert.equal(w.drafts[0].words, HELD_WORDS.customers_are_confidential);
});
