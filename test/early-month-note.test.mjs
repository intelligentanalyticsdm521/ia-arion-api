// D-EARLY-MONTH-RUN (20 Nov 2026): the one line when the owner plans a month before the role's automatic run.
// MUTATIONS RUN: earlyMonthNote ignoring hasRows -> "no rows, no line" RED; monthPlannedBy returning the same month -> "only the month the run plans" RED.
import test from 'node:test';
import assert from 'node:assert/strict';
import { nextMonthlyRun, earlyMonthNote, runDateWords, monthPlannedBy } from '../lib/contentPlan/earlyMonth.js';

const TZ = 'America/Chicago';
const lastMon = { repeat: 'monthly_weekday', nth: 'last', runDay: 'mon', runTime: '08:00' };
const NOV20 = new Date('2026-11-20T18:00:00Z');

test('the last Monday of November 2026 is Mon, Nov 30', () => {
  const n = nextMonthlyRun(lastMon, TZ, NOV20);
  assert.deepEqual(n, { date: '2026-11-30', weekday: 'mon' });
  assert.equal(runDateWords(n.date), 'Mon, Nov 30');
  assert.equal(monthPlannedBy(n.date), '2026-12');
});

test('after the run has passed, the next one is next month (and plans the month after)', () => {
  const n = nextMonthlyRun(lastMon, TZ, new Date('2026-11-30T20:00:00Z'));
  assert.equal(n.date, '2026-12-28');
  assert.equal(monthPlannedBy(n.date), '2027-01');
});

test('the line, with the real date, only when the month has rows and is the month that run plans', () => {
  assert.equal(earlyMonthNote({ month: '2026-12', hasRows: true, schedule: lastMon, tz: TZ, now: NOV20 }), "You're doing December early. The automatic run on Mon, Nov 30 will skip December.");
  assert.equal(earlyMonthNote({ month: '2026-12', hasRows: false, schedule: lastMon, tz: TZ, now: NOV20 }), null, 'no rows, no line');
  assert.equal(earlyMonthNote({ month: '2027-01', hasRows: true, schedule: lastMon, tz: TZ, now: NOV20 }), null, 'only the month the run plans');
  assert.equal(earlyMonthNote({ month: '2026-12', hasRows: true, schedule: { repeat: 'weekly', runDay: 'mon' }, tz: TZ, now: NOV20 }), null, 'a weekly role has no month run');
});

test('monthly on a day of the month, and first Tuesday', () => {
  assert.equal(nextMonthlyRun({ repeat: 'monthly_day', monthDay: 15, runTime: '07:00' }, TZ, NOV20).date, '2026-12-15');
  assert.equal(nextMonthlyRun({ repeat: 'monthly_weekday', nth: '1', runDay: 'tue', runTime: '07:00' }, TZ, NOV20).date, '2026-12-01');
});

import { makeContentPlanRouter } from '../routes/arion/contentPlan.js';
const T = 'a0000001-0000-4000-8000-000000000001';
function tab(deps) {
  const r = makeContentPlanRouter({ getPool: async () => ({}), briefFor: async () => ({ ok: true, brief: {} }), deps: { planSchemaReady: async () => true, timeZoneFor: async () => TZ, now: () => NOV20, ...deps } });
  return async (query) => {
    const layer = r.stack.find((l) => l.route?.path === '/content-plan' && l.route.methods.get);
    const res = { code: 200, body: null, status(c) { res.code = c; return res; }, json(b) { res.body = b; return res; } };
    await layer.route.stack[0].handle({ params: {}, body: {}, query, tenant: { tenantId: T } }, res);
    return res.body.data;
  };
}
const state = { scheduleRepeat: 'monthly_weekday', scheduleNth: 'last', scheduleRunDay: 'mon', scheduleRunTime: '08:00', vars: {} };

test('GET /arion/content-plan says it on December when December has rows and the role is on a monthly schedule', async () => {
  const get = tab({ listPlan: async () => [{ item_id: 'x', status: 'proposed' }], jobStateFor: async () => ({ ok: true, state }) });
  assert.equal((await get({ month: '2026-12', roleKey: 'arion.blog' })).early_note, "You're doing December early. The automatic run on Mon, Nov 30 will skip December.");
  assert.equal((await get({ month: '2027-01', roleKey: 'arion.blog' })).early_note, null);
  const empty = tab({ listPlan: async () => [], jobStateFor: async () => ({ ok: true, state }) });
  assert.equal((await empty({ month: '2026-12', roleKey: 'arion.blog' })).early_note, null);
  const off = tab({ listPlan: async () => [{ item_id: 'x', status: 'proposed' }], jobStateFor: async () => ({ ok: true, state: null }) });
  assert.equal((await off({ month: '2026-12', roleKey: 'arion.blog' })).early_note, null);
});
