// test/arion-plan-setup-pointer-1210.test.mjs - D-ARION-SOCIAL-PLAN-SETUP-POINTER (DEV click test, 10 Dec 2026).
//
// Settings > IDA > Agents > Social > Plan > Plan next month said "Set ARION up first (Set up ARION at the top of this
// page)" and the page had no control by that name (Summit Lawn DEV has no Social Playbook: no core.agent_document row,
// so the check is right). The words now name the controls the page really has (How it learns your business: Answer a
// few questions); the Portal's Plan tab puts a Set up ARION button under the message (Portal test argus-plan-setup-1210).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { PLAN_WORDS } from '../lib/contentPlan/planner.js';
import { planMonth, planMonthDeps, forgetPlanRuns } from '../lib/contentPlan/planMonthDoor.js';

const real = { ...planMonthDeps };
beforeEach(() => { forgetPlanRuns(); Object.assign(planMonthDeps, real); });

test('P1 Plan next month refused for no Playbook names the real control, never "at the top of this page" alone', () => {
  assert.doesNotMatch(PLAN_WORDS.noPlaybook, /Set up ARION at the top/);
  assert.match(PLAN_WORDS.noPlaybook, /How it learns your business/);
  assert.match(PLAN_WORDS.noPlaybook, /Answer a few questions/);
  assert.match(PLAN_WORDS.noPlaybook, /Nothing was planned/);
});

test('P2 IDA\'s month plan refusal names the same control and keeps its link', async () => {
  Object.assign(planMonthDeps, {
    getServicesPool: async () => ({}), briefFor: async () => ({ ok: true, brief: {} }), timeZoneFor: async () => 'America/Chicago',
    planSchemaReady: async () => true, now: () => new Date('2026-12-10T15:00:00Z'),
    rolesWithoutPlaybook: async ({ roles }) => roles, proposePlan: async () => ({ items: [], dropped: [] }),
  });
  const out = await planMonth({ tenantId: '11111111-1111-1111-1111-111111111111', actor: { ownerUserId: null }, key: 'p2', input: { month: '2027-01', roles: ['arion.social'], direction: 'Plan it' } });
  assert.equal(out.error, 'arion_not_set_up');
  assert.doesNotMatch(out.summary, /at the top of its page/);
  assert.match(out.summary, /Answer a few questions/);
  assert.equal(out.links[0].href, '/app/services/argus_agent_arion?role=arion.social');
});
