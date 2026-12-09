// ask-ida-pass6-1209 (9 Dec 2026, Codex r10 write-this-months-posts): the month plan door says NOW that ARION isn't set up
// (a refusal that names what is missing and links the setup), never "ARION is planning ... now" and a failure afterwards.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { planMonth, planMonthDeps, forgetPlanRuns } from '../lib/contentPlan/planMonthDoor.js';

const T = '11111111-1111-1111-1111-111111111111';
const real = { ...planMonthDeps };
beforeEach(() => { forgetPlanRuns(); Object.assign(planMonthDeps, real); });
const body = (input) => ({ tenantId: T, actor: { ownerUserId: null }, key: 'k', input });

function stub(calls, missing) {
  Object.assign(planMonthDeps, {
    getServicesPool: async () => ({}), briefFor: async () => ({ ok: true, brief: {} }), timeZoneFor: async () => 'America/Chicago',
    planSchemaReady: async () => true, now: () => new Date('2026-12-09T15:00:00Z'),
    rolesWithoutPlaybook: async ({ roles }) => roles.filter((r) => missing.includes(r)),
    proposePlan: async (a) => { calls.push(a.roleKey); return { items: [{}], dropped: [] }; },
  });
}

test('ask-ida-pass6-1209 not set up: refused at once, names what is missing, links the setup, nothing started', async () => {
  const calls = [];
  stub(calls, ['arion.social']);
  const out = await planMonth(body({ month: '2026-12', roles: ['arion.social'], direction: 'Plan it' }));
  assert.equal(out.ok, false);
  assert.equal(out.error, 'arion_not_set_up');
  assert.match(out.summary, /isn't set up for Social Media/);
  assert.match(out.summary, /Playbook/);
  assert.match(out.summary, /Nothing was planned or saved/);
  assert.ok(!/is planning/.test(out.summary));
  assert.equal(out.links[0].href, '/app/services/argus_agent_arion?role=arion.social');
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(calls, [], 'no plan was started');
});

test('ask-ida-pass6-1209 set up: the plan starts as before', async () => {
  const calls = [];
  stub(calls, []);
  const out = await planMonth(body({ month: '2026-12', roles: ['arion.social'], direction: 'Plan it' }));
  assert.equal(out.ok, true);
  assert.match(out.summary, /ARION is planning December 2026/);
});

import { heldOf } from '../lib/contentPlan/store.js';
test('ask-ida-pass6-1209 held: a held draft carries the words the check quoted and its own instruction', () => {
  const flags = JSON.stringify([
    { rule: 'check:no_invented_proof', evidence: 'NDSU', where: 'the post', detail: 'Held before it went out. In the post, "NDSU says": it states a fact the business cannot back. Write it as general advice that names no institution.' },
    { rule: 'check:no_invented_proof', evidence: 'ndsu', detail: 'same words again. Fix it.' },
  ]);
  assert.deepEqual(heldOf(flags), [{ words: 'NDSU', where: 'the post', fix: 'Write it as general advice that names no institution.' }]);
  assert.deepEqual(heldOf('not json'), []);
});
