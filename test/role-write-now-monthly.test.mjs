// test/role-write-now-monthly.test.mjs - Write now on a role whose Schedule
// writes a month plans AND writes the full next month into Needs you, the same
// as the scheduled monthly run (Brandon 31 Oct 2026: "if it's full month plan
// the full month"; SCOPE_ARGUS_NAVIGATION_2026-10-31, his answers, 3).
//
// POST /arion/agents/run { job_key } (routes/arion/agents.js makeRunHandler)
// reads the role's schedule from its setting (lib/team/jobState.js
// scheduleRepeat, the Schedule window's schedule_repeat). Monthly: the
// month-plan path (lib/roles/contentRoles.js planNextMonth: proposePlan, then
// writeItems; a month the owner already planned keeps its rows). Weekly, every
// other week and "only when I ask": the week's tick, exactly as before.
//
// MUTATIONS RUN (edit -> this file -> restore):
//   W1 agents.js writesAMonth: always false -> "MUTATION guard (W1)" RED
//   W2 jobState.js rowToJobState: scheduleRepeat always null -> "MUTATION guard (W2)" RED
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { makeRunHandler, writesAMonth } from '../routes/arion/agents.js';
import { planNextMonth, PLAN_RUN_WORDS } from '../lib/roles/contentRoles.js';
import { jobsOn as readJobsOn } from '../lib/team/jobState.js';
import { fakeJobsOn } from './helpers/team-job-fakes.mjs';

const T = 'a0000001-0000-4000-8000-000000000001';
const I1 = 'c0000001-0000-4000-8000-000000000001';
const I2 = 'c0000002-0000-4000-8000-000000000002';
const I3 = 'c0000003-0000-4000-8000-000000000003';

function fakeRes() {
  const res = { statusCode: 200, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
}

/** The services pool: the halted read answers "not halted". */
const servicesPool = () => ({ request() { const r = { input() { return r; }, async query() { return { recordset: [] }; } }; return r; } });

/** The planner, the writer and the plan list, recorded (the monthly run's own seams). */
function planSeams({ existing = [] } = {}) {
  const calls = { proposed: [], written: [], listed: [] };
  return {
    calls,
    over: {
      briefFor: async () => ({ ok: true, brief: {} }),
      timeZoneFor: async () => 'America/Chicago',
      nextMonth: () => '2026-12',
      listPlan: async (_p, q) => { calls.listed.push(q); return existing.filter((i) => i.role_key === q.roleKey); },
      proposePlan: async (a) => { calls.proposed.push(a); return { items: [{ item_id: I1, status: 'proposed' }, { item_id: I2, status: 'proposed' }, { item_id: I3, status: 'proposed' }] }; },
      writeItems: async (a) => { calls.written.push(a); return { accepted: a.itemIds, refused: [], done: Promise.resolve([]) }; },
    },
  };
}

function handlerFor(repeat, seams, { role = 'arion.blog' } = {}) {
  const ticks = [];
  const handler = makeRunHandler({
    getPool: async () => servicesPool(),
    jobsOn: fakeJobsOn({ [T]: [[role, repeat === undefined ? {} : { scheduleRepeat: repeat }]] }),
    tick: async (a) => { ticks.push(a); return { ran: 1, results: [{ tenantId: T, drafted: 2 }] }; },
    planMonth: (ctx) => planNextMonth(ctx, seams.over),
  });
  return { handler, ticks };
}

test('writesAMonth: only a monthly schedule writes a month', () => {
  assert.equal(writesAMonth({ scheduleRepeat: 'monthly_weekday' }), true);
  assert.equal(writesAMonth({ scheduleRepeat: 'monthly_day' }), true);
  for (const r of ['weekly', 'biweekly', 'ask', null, undefined, 'MONTHLY_DAY']) assert.equal(writesAMonth({ scheduleRepeat: r }), false, String(r));
  assert.equal(writesAMonth(null), false);
});

test("MUTATION guard (W1): Write now on a monthly role plans the full next month and writes every row into Needs you, not the week's posts", async () => {
  for (const repeat of ['monthly_weekday', 'monthly_day']) {
    const s = planSeams();
    const { handler, ticks } = handlerFor(repeat, s);
    const res = fakeRes();
    await handler({ tenant: { tenantId: T }, body: { job_key: 'arion.blog' } }, res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(ticks.length, 0, `${repeat}: the week's cycle does not run`);
    assert.equal(s.calls.proposed.length, 1, `${repeat}: the month is planned`);
    assert.equal(s.calls.proposed[0].roleKey, 'arion.blog');
    assert.equal(s.calls.proposed[0].month, '2026-12', "next month, on the business's clock");
    assert.deepEqual(s.calls.written[0].itemIds, [I1, I2, I3], 'every planned row is written');
    assert.equal(res.body.data.words, PLAN_RUN_WORDS.planned(3, 'December 2026'));
  }
});

test('Write now on a monthly social role plans that role only', async () => {
  const s = planSeams();
  const { handler } = handlerFor('monthly_day', s, { role: 'arion.social' });
  const res = fakeRes();
  await handler({ tenant: { tenantId: T }, body: { job_key: 'arion.social' } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(s.calls.proposed.map((c) => c.roleKey), ['arion.social']);
});

test('Write now on a monthly role keeps the rows of a month the owner already planned (the monthly run\'s rule)', async () => {
  const s = planSeams({ existing: [
    { item_id: I1, role_key: 'arion.blog', status: 'proposed' },
    { item_id: I2, role_key: 'arion.blog', status: 'drafted' },
  ] });
  const { handler } = handlerFor('monthly_weekday', s);
  const res = fakeRes();
  await handler({ tenant: { tenantId: T }, body: { job_key: 'arion.blog' } }, res);
  assert.equal(s.calls.proposed.length, 0, 'not planned again');
  assert.deepEqual(s.calls.written[0].itemIds, [I1], 'only the row not written yet');
  assert.equal(res.body.data.words, PLAN_RUN_WORDS.planned(1, 'December 2026'));

  const done = planSeams({ existing: [{ item_id: I2, role_key: 'arion.blog', status: 'drafted' }] });
  const again = handlerFor('monthly_weekday', done);
  const r2 = fakeRes();
  await again.handler({ tenant: { tenantId: T }, body: { job_key: 'arion.blog' } }, r2);
  assert.equal(done.calls.written.length, 0);
  assert.equal(r2.body.data.words, PLAN_RUN_WORDS.alreadyWritten('December 2026'));
});

test("a weekly role's Write now is unchanged: the week's tick for this business and this job, no plan", async () => {
  for (const repeat of [undefined, 'weekly', 'biweekly', 'ask']) {
    const s = planSeams();
    const { handler, ticks } = handlerFor(repeat, s);
    const res = fakeRes();
    await handler({ tenant: { tenantId: T }, body: { job_key: 'arion.blog' } }, res);
    assert.equal(res.statusCode, 200, String(repeat));
    assert.equal(ticks.length, 1, `${repeat}: the tick ran`);
    assert.deepEqual(ticks[0].jobKeys, ['arion.blog']);
    assert.equal(ticks[0].tenantFilter, T);
    assert.equal(ticks[0].triggerSource, 'manual');
    assert.equal(s.calls.proposed.length + s.calls.written.length + s.calls.listed.length, 0, `${repeat}: no month plan`);
    assert.ok(Array.isArray(res.body.data.results), 'the tick summary, as before');
  }
});

test("a month that can't be planned says the planner's own sentence; a broken one says ours and logs the rest", async () => {
  const s = planSeams();
  s.over.proposePlan = async () => { throw Object.assign(new Error('Write the Playbook first.'), { code: 'no_playbook', status: 409 }); };
  const { handler } = handlerFor('monthly_day', s);
  const res = fakeRes();
  await handler({ tenant: { tenantId: T }, body: { job_key: 'arion.blog' } }, res);
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.error.message, 'Write the Playbook first.');

  const b = planSeams();
  b.over.proposePlan = async () => { throw new Error('Invalid column name plan_month'); };
  const broken = handlerFor('monthly_day', b);
  const r2 = fakeRes();
  const errors = [];
  const was = console.error;
  console.error = (...a) => errors.push(a.join(' '));
  try { await broken.handler({ tenant: { tenantId: T }, body: { job_key: 'arion.blog' } }, r2); } finally { console.error = was; }
  assert.equal(r2.statusCode, 500);
  assert.doesNotMatch(r2.body.error.message, /column/i, 'the exception is never sent');
  assert.ok(errors.some((e) => /Invalid column/.test(e)), 'it is logged');
});

/* The role's schedule, read with its switch (lib/team/jobState.js). */
const CONTRACT = JSON.parse(fs.readFileSync(new URL('./fixtures/agent-jobs-contract.json', import.meta.url), 'utf8'));
const BLOG_DEF = CONTRACT.definitions.find((x) => x.job_key === 'arion.blog').def;
const row = (vars) => ({
  tenant_id: T, job_key: 'arion.blog', mode: 'review', mode_set_by: null, mode_set_at: null, vars_json: vars === null ? null : JSON.stringify(vars),
  playbook_id: 'pb-1', playbook_version: 1, state: 'live', setting_home: 'team', mode_rule: 'either', hire_required: true,
  employee_key: 'arion', definition_json: JSON.stringify(BLOG_DEF), tenant_kind: 'direct', hired: 1,
});
const onePool = (r) => ({ request() { const q = { input() { return q; }, async query() { return { recordset: [r] }; } }; return q; } });

test("MUTATION guard (W2): the role's switch carries its Schedule's repeat (not a job-description setting, so not in vars)", async () => {
  const read = await readJobsOn(['arion.blog'], { pool: onePool(row({ posts_per_week: 2, schedule_repeat: 'monthly_weekday', schedule_nth: 'last' })) });
  const s = read.on.get(T.toUpperCase()).get('arion.blog');
  assert.equal(s.scheduleRepeat, 'monthly_weekday');
  assert.equal(writesAMonth(s), true);
  assert.equal(s.vars.posts_per_week, 2, 'the settings are read as before');
  assert.equal('schedule_repeat' in s.vars, false);
  for (const vars of [null, { posts_per_week: 2 }, { schedule_repeat: 7 }]) {
    const r = await readJobsOn(['arion.blog'], { pool: onePool(row(vars)) });
    assert.equal(r.on.get(T.toUpperCase()).get('arion.blog').scheduleRepeat, null, JSON.stringify(vars));
  }
});
