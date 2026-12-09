// D-IDA-PLAN-REQUEST-GOT-DRAFT-PICKER (20 Nov 2026): "We need to plan my December posts ..." in Ask IDA
// reaches ARION's month planner (social.month_plan) with the owner's words as the month's direction:
// the direction reaches the model and is saved on every row's brief; Blog plans before Social; nothing
// is written, scheduled or published; the same key plans once.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { proposePlan, planUserTurn, briefWithDirection, DIRECTION_LEAD } from '../lib/contentPlan/planner.js';
import { planMonth, planMonthDeps, forgetPlanRuns, runningPlan, readPlanInput, monthWords } from '../lib/contentPlan/planMonthDoor.js';
import { SOCIAL_ACTIONS, runSocialAction } from '../lib/socialPlan/argusSocial.js';

const T = '11111111-1111-1111-1111-111111111111';
const TZ = 'America/Chicago';
const NOW = new Date('2026-11-20T15:00:00Z');
// Brandon's own words, 20 Nov 2026 (the request IDA answered with a draft picker).
const HIS = "We need to plan my December posts. This should cover How - to videos and now that you're up and running with Ask IDA real video content on getida.ai we should be shaping our SEO & GEO series our website help, our CRM help, etc. around videos on getida.ai. Then we need to still provide the huge value in the articles themselves with the format we are still doing on the intelligentanalyticsdm.com articles pages but now saying check out these demo videos of how our clients do this with our in-house IDA AI. Then the social media posts I would like more styled infographic style posts and even short form videos still infographic style think like TLDR social media posts, other tech and AI area posts where it's a very sleek infographic card with like a slide show almost or cool animations.";

const realDeps = { ...planMonthDeps };
beforeEach(() => { forgetPlanRuns(); Object.assign(planMonthDeps, realDeps); });

const doorBody = (input, key = 'k1') => ({ tenantId: T, actor: { ownerUserId: null, ownerEmail: 'owner@example.com', allowedBy: 'owner@example.com', actionId: 'a1' }, key, input });

function stubDeps(calls, { fail = null, gate = null } = {}) {
  Object.assign(planMonthDeps, {
    getServicesPool: async () => ({}),
    briefFor: async () => ({ ok: true, brief: {} }),
    timeZoneFor: async () => TZ,
    planSchemaReady: async () => true,
    rolesWithoutPlaybook: async () => [], // 9 Dec 2026: hermetic; the real check reads the database named in .env
    now: () => NOW,
    proposePlan: async (a) => {
      calls.push(a);
      if (gate) await gate;
      if (fail === a.roleKey) throw Object.assign(new Error('no playbook'), { code: 'no_playbook' });
      return { items: [{ id: 'x' }], dropped: [] };
    },
  });
}

test('the planner model reads the direction and the project instructions; each saved row keeps the direction', async () => {
  const asked = [];
  const saved = [];
  const out = await proposePlan({
    pool: {}, tenantId: T, roleKey: 'arion.blog', month: '2026-12', direction: HIS, projectInstructions: "Brandon's Take series: 3-5 topics, pick 2-3.", now: NOW,
    deps: {
      briefFor: async () => ({ ok: true, brief: {} }),
      loadLayers: async () => ({ timeZone: TZ, covered: [], unread: [], knowledge: { ok: true, playbookMd: '## Blog', playbookSettings: {} } }),
      list: async () => [],
      askForJson: async (a) => { asked.push(a); return { json: { items: [{ date: '2026-12-08', time: '09:00', label: 'How-To', topic: 'SEO basics video walk-through', keyword: 'seo basics video', brief: 'Embed the getida.ai demo video.' }], notes: [] } }; },
      save: async (_p, { items }) => { saved.push(...items); return items; },
    },
  });
  assert.match(asked[0].userTurn, /THE OWNER'S DIRECTION FOR THIS MONTH/);
  assert.ok(asked[0].userTurn.includes('infographic style'), 'his words reach the model');
  assert.match(asked[0].userTurn, /PROJECT INSTRUCTIONS[\s\S]*Brandon's Take series/);
  assert.match(asked[0].systemPrefix, /DIRECTION for this month/);
  assert.equal(saved.length, 1);
  assert.ok(saved[0].brief.startsWith('Embed the getida.ai demo video.'));
  assert.ok(saved[0].brief.includes(`${DIRECTION_LEAD} We need to plan my December posts.`), 'the direction is saved on the row');
  assert.ok(saved[0].brief.length <= 4000);
  assert.match(out.notes[0], /direction from Ask IDA/);
});

test('no direction: the plan and its user turn are as before', () => {
  const turn = planUserTurn({ month: '2026-12', timeZone: TZ, now: NOW, settings: {}, covered: [], planned: [] });
  assert.doesNotMatch(turn, /DIRECTION|PROJECT INSTRUCTIONS/);
  assert.equal(briefWithDirection('Keep it', null), 'Keep it');
  assert.equal(briefWithDirection('x'.repeat(3950), HIS), 'x'.repeat(3950), 'no room: the brief is not cut and stays under 4,000');
});

test('social.month_plan is an ARION door that needs a key', async () => {
  assert.ok(SOCIAL_ACTIONS['social.month_plan']?.write);
  const out = await runSocialAction('social.month_plan', { ...doorBody({ direction: HIS }), key: null });
  assert.equal(out.ok, false);
  assert.equal(out.error, 'idempotency_key_required');
});

test("his request: December, Blog Posts THEN Social Media, his words as the direction, answered at once, nothing written", async () => {
  const calls = [];
  stubDeps(calls);
  const out = await planMonth(doorBody({ month: '2026-12', direction: HIS, project_instructions: 'Never invent his words.' }));
  assert.equal(out.ok, true);
  assert.match(out.summary, /planning December 2026 for Blog Posts and Social Media/);
  assert.match(out.summary, /Nothing is written, scheduled or published until you do/);
  assert.match(out.summary, /Each part shows here as it is done/);
  assert.deepEqual(out.links.map((l) => l.href), ['/app/services/argus_agent_arion?role=arion.blog&tab=plan&month=2026-12', '/app/services/argus_agent_arion?role=arion.social&tab=plan&month=2026-12']); // 9 Dec 2026: the link opens the month it says
  await runningPlan(T, '2026-12');
  assert.deepEqual(calls.map((c) => c.roleKey), ['arion.blog', 'arion.social']);
  for (const c of calls) {
    assert.equal(c.month, '2026-12');
    assert.equal(c.direction, HIS);
    assert.equal(c.projectInstructions, 'Never invent his words.');
  }
});

test('the same key plans once; a second ask while planning joins it (D-IDA-CONTENT-PLAN-NOT-IN-CHAT); a past month is refused', async () => {
  const calls = [];
  let open;
  stubDeps(calls, { gate: new Promise((r) => { open = r; }) });
  const first = await planMonth(doorBody({ direction: HIS }));
  const again = await planMonth(doorBody({ direction: HIS }));
  assert.deepEqual(again, first, 'the repeat answers the first answer');
  const other = await planMonth(doorBody({ direction: HIS }, 'k2'));
  assert.equal(other.ok, true);
  assert.equal(other.data.joined, true, 'joined, never planned twice');
  open();
  await runningPlan(T, '2026-12');
  assert.equal(calls.length, 2, 'blog and social, once');
  const past = await planMonth(doorBody({ month: '2026-10', direction: HIS }, 'k3'));
  assert.equal(past.error, 'past_month');
  assert.equal(first.data.month, '2026-12', 'no month: next month on the business clock');
});

test('one role failing does not stop the other; no direction is refused; bad roles are refused', async () => {
  const calls = [];
  stubDeps(calls, { fail: 'arion.blog' });
  await planMonth(doorBody({ direction: HIS, roles: ['arion.social', 'arion.blog'] }));
  await runningPlan(T, '2026-12');
  assert.deepEqual(calls.map((c) => c.roleKey), ['arion.blog', 'arion.social']);
  assert.equal((await planMonth(doorBody({ direction: '  ' }, 'k9'))).error, 'no_direction');
  assert.ok(readPlanInput({ roles: ['spark.bulk'] }).problem);
  assert.deepEqual(readPlanInput({ roles: ['arion.social'] }).roles, ['arion.social']);
  assert.equal(monthWords('2027-01'), 'January 2027');
});
