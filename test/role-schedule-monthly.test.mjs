// test/role-schedule-monthly.test.mjs - a role on a monthly Schedule writes
// next month's plan into Needs you (SCOPE_ARGUS_NAVIGATION_2026-10-31 v2;
// Brandon 31 Oct 2026: "Like create weekly on Monday's or monthly the last x
// day of the month." Approved: "yes, build it").
//
// platform-api fires the role flow on the schedule's day (lib/team/roleSchedule.js)
// and sends the role's settings (config.vars). A run whose schedule_repeat is
// monthly proposes next month (lib/contentPlan/planner.js proposePlan, the
// "Plan next month" planner) and writes it (lib/contentPlan/writer.js
// writeItems, "Write these drafts"); weekly runs write as before.
//
// MUTATIONS RUN (edit -> this file -> restore):
//   M1 contentRoles.js isMonthlyRun: always false -> "a monthly run plans next month" RED
//   M2 planNextMonth: propose even when the month has rows -> "a month the owner already planned keeps its rows" RED
import test from 'node:test';
import assert from 'node:assert/strict';

import { makeFlowActionHandlers } from '../lib/flowActions.js';
import { makeContentRunner, isMonthlyRun, planNextMonth, PLAN_RUN_WORDS, monthName } from '../lib/roles/contentRoles.js';
import { fakeJobsOn } from './helpers/team-job-fakes.mjs';
import { backgroundSeams, engineAsks } from './helpers/engine-asks.mjs';

const T = 'a0000001-0000-4000-8000-000000000001';
const RUN = 'b0000001-0000-4000-8000-000000000001';
const FLOW = 'f0000001-0000-4000-8000-000000000001';
const I1 = 'c0000001-0000-4000-8000-000000000001';
const I2 = 'c0000002-0000-4000-8000-000000000002';

/** The holds table, in memory (the run's place), the rest answered empty. */
function pool() {
  const holds = [];
  let next = 1;
  return {
    holds,
    request() {
      const i = {};
      const r = {
        input(k, _t, v) { i[k] = v; return r; },
        async query(text) {
          const none = { recordset: [], rowsAffected: [0] };
          if (/OBJECT_ID\(/.test(text)) return { recordset: [{ id: 1 }] };
          if (/INSERT INTO arion\.flow_role_hold/.test(text)) {
            holds.push({ hold_id: next++, flow_run_id: i.run, node_id: i.node, tenant_id: i.t, role_key: i.role, status: 'drafting', created_at: new Date().toISOString() });
            return none;
          }
          if (/FROM arion\.flow_role_hold WHERE flow_run_id = @run AND node_id = @node/.test(text)) {
            const h = holds.find((x) => x.flow_run_id === i.run && x.node_id === i.node);
            return { recordset: h ? [{ ...h, db_now: new Date().toISOString() }] : [] };
          }
          if (/UPDATE arion\.flow_role_hold SET status = N'done'/.test(text)) { Object.assign(holds.find((h) => h.hold_id === i.id), { status: 'done', answer_json: i.answer }); return none; }
          if (/FROM argus\.credit_use u/.test(text)) return { recordset: [{ credits: 0 }] };
          return none;
        },
      };
      return r;
    },
  };
}

const plan = () => ({ decided: true, agents: { arion: { bought: true, roles: { 'arion.blog': { allowed: true, automatic_allowed: true }, 'arion.social': { allowed: true, automatic_allowed: true } } } }, usage_plan: { decided: true, credits_left: 300 } });

/** The planner, the writer and the plan list, recorded. */
function planSeams({ existing = [] } = {}) {
  const calls = { proposed: [], written: [], listed: [] };
  return {
    calls,
    over: {
      briefFor: async () => ({ ok: true, brief: {} }),
      timeZoneFor: async () => 'America/Chicago',
      nextMonth: () => '2026-11',
      listPlan: async (_p, q) => { calls.listed.push(q); return existing.filter((i) => i.role_key === q.roleKey); },
      proposePlan: async (a) => { calls.proposed.push(a); return { items: [{ item_id: I1, status: 'proposed' }, { item_id: I2, status: 'proposed' }] }; },
      writeItems: async (a) => { calls.written.push(a); return { accepted: a.itemIds, refused: [], done: Promise.resolve([]) }; },
    },
  };
}

function handlers(contentOver) {
  const seams = backgroundSeams();
  const ticks = [];
  const content = makeContentRunner({
    runTick: async (args) => { ticks.push(args); return { results: [], productOff: { skipped: [] }, alerts: [] }; },
    ...contentOver,
  });
  const raw = makeFlowActionHandlers({
    env: seams.env, defer: seams.defer, fetchImpl: seams.fetchImpl, getPool: async () => p,
    getEntitlements: async () => plan(), jobsOn: fakeJobsOn({ [T]: ['arion.blog', 'arion.social'] }),
    checkMargin: async () => ({ verdict: 'ok' }), MARGIN: { BREACH: 'x' },
    roleRunners: { 'arion.blog': content, 'arion.social': content },
  });
  const p = pool();
  return { ...engineAsks(raw, seams), ticks, pool: p };
}
const body = (vars, extra = {}) => ({ tenant_id: T, flow_id: FLOW, flow_run_id: RUN, node_id: 'n1', role_key: 'arion.blog', config: { role: 'arion.blog', vars }, ...extra });

test('a run is monthly only on a monthly schedule, never for a chat ask', () => {
  assert.equal(isMonthlyRun({ vars: { schedule_repeat: 'monthly_weekday' } }), true);
  assert.equal(isMonthlyRun({ vars: { schedule_repeat: 'monthly_day' } }), true);
  for (const r of ['weekly', 'biweekly', 'ask', undefined]) assert.equal(isMonthlyRun({ vars: { schedule_repeat: r } }), false, String(r));
  assert.equal(isMonthlyRun({ chat: true, vars: { schedule_repeat: 'monthly_day' } }), false, "the chat's step");
  assert.equal(isMonthlyRun({ vars: { schedule_repeat: 'monthly_day', brief: 'Spring clean-ups' } }), false, 'a one-line ask is one piece');
  assert.equal(monthName('2026-12'), 'December 2026');
});

test("MUTATION guard (M1): a monthly run plans next month and writes it into Needs you, instead of the week's posts", async () => {
  const s = planSeams();
  const { h, ticks } = handlers(s.over);
  const out = await h['run-role'](body({ schedule_repeat: 'monthly_weekday', schedule_nth: 'last', run_day: 'fri', run_time: '09:30' }));
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.equal(ticks.length, 0, "the week's cycle does not run");
  assert.equal(s.calls.proposed.length, 1);
  assert.equal(s.calls.proposed[0].roleKey, 'arion.blog');
  assert.equal(s.calls.proposed[0].month, '2026-11', "next month, on the business's clock");
  assert.deepEqual(s.calls.written[0].itemIds, [I1, I2], 'every planned row is written');
  assert.equal(out.body.outcome, 'nothing', 'the drafts wait in Needs you through the plan, not this run');
  assert.equal(out.body.message, PLAN_RUN_WORDS.planned(2, 'November 2026'));
});

test('a weekly run writes the week as before (the tick), with no plan', async () => {
  const s = planSeams();
  const { h, ticks } = handlers(s.over);
  await h['run-role'](body({ run_day: 'mon', run_time: '06:00' }));
  assert.equal(ticks.length, 1);
  assert.equal(s.calls.proposed.length, 0);
  assert.equal(s.calls.written.length, 0);
});

test("MUTATION guard (M2): a month the owner already planned keeps its rows: only the rows not written yet are written", async () => {
  const s = planSeams({ existing: [
    { item_id: I1, role_key: 'arion.blog', status: 'proposed' },
    { item_id: I2, role_key: 'arion.blog', status: 'drafted' },
  ] });
  const out = await planNextMonth({ pool: {}, tenantId: T, job: { on: ['arion.blog'] }, vars: { schedule_repeat: 'monthly_day' } }, s.over);
  assert.equal(s.calls.proposed.length, 0, 'not planned again');
  assert.deepEqual(s.calls.written[0].itemIds, [I1]);
  assert.equal(out.nothing, PLAN_RUN_WORDS.planned(1, 'November 2026'));
  const done = planSeams({ existing: [{ item_id: I2, role_key: 'arion.blog', status: 'drafted' }] });
  const again = await planNextMonth({ pool: {}, tenantId: T, job: { on: ['arion.blog'] }, vars: { schedule_repeat: 'monthly_day' } }, done.over);
  assert.equal(again.nothing, PLAN_RUN_WORDS.alreadyWritten('November 2026'));
  assert.equal(done.calls.written.length, 0);
});

test("a plan that can't be made says why and spends nothing more (no Playbook yet: not tried again)", async () => {
  const s = planSeams();
  s.over.proposePlan = async () => { throw Object.assign(new Error('Write the Playbook first.'), { code: 'no_playbook', status: 409 }); };
  const out = await planNextMonth({ pool: {}, tenantId: T, job: { on: ['arion.social'] }, vars: { schedule_repeat: 'monthly_day' } }, s.over);
  assert.deepEqual(out.fail, { error: 'no_playbook', message: 'Write the Playbook first.', retry: false });
});

test("D-EARLY-MONTH-RUN: the scheduled run leaves a month the owner already planned alone (proposed, written or approved rows)", async () => {
  for (const status of ['proposed', 'drafted', 'approved']) {
    const s = planSeams({ existing: [{ item_id: I1, role_key: 'arion.blog', status }, { item_id: I2, role_key: 'arion.blog', status: 'proposed' }] });
    const { h, ticks } = handlers(s.over);
    const out = await h['run-role'](body({ schedule_repeat: 'monthly_weekday', schedule_nth: 'last', run_day: 'mon', run_time: '08:00' }));
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.equal(ticks.length, 0);
    assert.equal(s.calls.proposed.length, 0, `${status}: not planned again`);
    assert.equal(s.calls.written.length, 0, `${status}: not written`);
    assert.equal(out.body.message, PLAN_RUN_WORDS.alreadyPlanned('November 2026'));
  }
  // Only removed rows (listPlan leaves them out) = an empty month: planned and written as before.
  const empty = planSeams();
  const { h } = handlers(empty.over);
  await h['run-role'](body({ schedule_repeat: 'monthly_day' }));
  assert.equal(empty.calls.proposed.length, 1);
  assert.equal(empty.calls.written.length, 1);
});
