// test/arion-plan-notes-kept-1214.test.mjs - D-ARION-PLAN-NOTES-HIDDEN (voice phase 2 pass, 10 Dec 2026; fixed 14 Dec).
//
// The ARION Plan tab never showed the plan's notes, so "Planned from the standard set (version 1) ..." was never seen by
// the owner: the notes were in the Plan answer only (shown just after a Plan press on that tab), never for a plan made
// from Ask IDA (planMonthDoor runs proposePlan in the background) or on any later visit. The planner now keeps the
// month's notes (arion.content_plan_notes, migration 191) and GET /arion/content-plan answers them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { proposePlan } from '../lib/contentPlan/planner.js';
import { STANDARD_SET_NOTE } from '../lib/contentPlan/standardPlaybook.js';
import { saveMonthNotes, readMonthNotes, cleanPlanNotes, _setPlanNotesReady, MAX_PLAN_NOTES } from '../lib/contentPlan/store.js';
import { makeContentPlanRouter } from '../routes/arion/contentPlan.js';
import { STARTERS } from './helpers/team-job-fakes.mjs';

const T = '11111111-1111-1111-1111-111111111111';
const TZ = 'America/Chicago';
const NOW = new Date('2026-12-10T21:00:00Z');
const STARTER = { vars: {}, playbook: { version: 1, def: STARTERS['arion.social'] } };
const jobsOnWith = (job) => async () => ({ ok: true, on: new Map(job ? [[T.toUpperCase(), new Map([['arion.social', job]])]] : []) });
const noOwnPlaybook = () => ({ timeZone: TZ, covered: [], unread: [], knowledge: { ok: true, playbookMd: null, playbookSettings: {}, learningsMd: null, version: null } });

test('N1 a plan made from the standard set keeps its notes with the month (the run from Ask IDA plans through here too)', async () => {
  const kept = [];
  const deps = {
    briefFor: async () => ({ ok: true, brief: {} }),
    loadLayers: async () => noOwnPlaybook(),
    connectedChannels: async () => ['facebook'],
    list: async () => [],
    readStyle: async () => null,
    reels: false,
    askForJson: async () => ({ json: { items: [{ date: '2027-01-05', label: 'Tip', topic: 'Clear the walk before it freezes', keyword: 'sidewalk ice', brief: 'b', channels: ['facebook'] }], notes: ['Two posts a week, as the standard set says.'] } }),
    save: async (_p, { items }) => items.map((i, n) => ({ ...i, id: `s${n}`, status: 'proposed' })),
    jobsOn: jobsOnWith(STARTER),
    saveNotes: async (_pool, args) => { kept.push(args); return true; },
  };
  const out = await proposePlan({ pool: {}, tenantId: T, roleKey: 'arion.social', month: '2027-01', now: NOW, deps });
  assert.equal(kept.length, 1, 'the notes are kept once per plan');
  assert.deepEqual(kept[0], { tenantId: T, roleKey: 'arion.social', month: '2027-01', notes: out.notes });
  assert.equal(kept[0].notes[0], STANDARD_SET_NOTE(1));
  assert.match(kept[0].notes[0], /Planned from the standard set \(version 1\)/);
  // Keeping them can fail without losing the plan the owner just paid for.
  const failing = await proposePlan({ pool: {}, tenantId: T, roleKey: 'arion.social', month: '2027-01', now: NOW, deps: { ...deps, saveNotes: async () => { throw new Error('down'); } } });
  assert.equal(failing.items.length, 1);
});

function planTab(deps) {
  const r = makeContentPlanRouter({ getPool: async () => ({}), briefFor: async () => ({ ok: true, brief: {} }), deps: { planSchemaReady: async () => true, timeZoneFor: async () => TZ, jobStateFor: async () => ({ ok: true, state: null }), ...deps } });
  return async (query) => {
    const layer = r.stack.find((l) => l.route?.path === '/content-plan' && l.route.methods.get);
    const res = { code: 200, body: null, status(c) { res.code = c; return res; }, json(b) { res.body = b; return res; } };
    await layer.route.stack[0].handle({ params: {}, body: {}, query, tenant: { tenantId: T } }, res);
    return res.body.data;
  };
}

test('N2 GET /arion/content-plan answers the month\'s notes for the role, on every visit', async () => {
  const asked = [];
  const get = planTab({ listPlan: async () => [{ item_id: 'x', status: 'proposed' }], readMonthNotes: async (_p, a) => { asked.push(a); return [STANDARD_SET_NOTE(1)]; } });
  const d = await get({ month: '2027-01', roleKey: 'arion.social' });
  assert.deepEqual(d.notes, [STANDARD_SET_NOTE(1)]);
  assert.deepEqual(asked, [{ tenantId: T, roleKey: 'arion.social', month: '2027-01' }]);
  // No rows (nothing planned, or every row removed): no notes for a plan that is not there. No role: no notes.
  const empty = planTab({ listPlan: async () => [], readMonthNotes: async () => { throw new Error('not read'); } });
  assert.deepEqual((await empty({ month: '2027-01', roleKey: 'arion.social' })).notes, []);
  const all = planTab({ listPlan: async () => [{ item_id: 'x', status: 'proposed' }], readMonthNotes: async () => { throw new Error('not read'); } });
  assert.deepEqual((await all({ month: '2027-01' })).notes, []);
  // A failed read shows the plan without them.
  const down = planTab({ listPlan: async () => [{ item_id: 'x', status: 'proposed' }], readMonthNotes: async () => { throw new Error('down'); } });
  const dd = await down({ month: '2027-01', roleKey: 'arion.social' });
  assert.deepEqual(dd.notes, []);
  assert.equal(dd.items.length, 1);
});

function fakePool(rows = []) {
  const runs = [];
  return {
    runs,
    request() {
      const inputs = {};
      const req = {
        input(name, _type, value) { inputs[name] = value; return req; },
        async query(text) { runs.push({ text, inputs: { ...inputs } }); return { recordset: rows, rowsAffected: [0] }; },
      };
      return req;
    },
  };
}

test('N3 the store keeps plain sentences per business, role and month, and reads them back; nothing before migration 191', async () => {
  assert.deepEqual(cleanPlanNotes([' a ', '', null, 'b']), ['a', 'b']);
  assert.equal(cleanPlanNotes(Array.from({ length: 20 }, (_, i) => `n${i}`)).length, MAX_PLAN_NOTES);
  _setPlanNotesReady(true);
  try {
    const p = fakePool();
    assert.equal(await saveMonthNotes(p, { tenantId: T, roleKey: 'arion.blog', month: '2027-01', notes: [STANDARD_SET_NOTE(1)] }), true);
    assert.match(p.runs[0].text, /UPDATE arion\.content_plan_notes SET notes_json = @notes[\s\S]*WHERE tenant_id = @t AND role_key = @role AND plan_month = @month[\s\S]*IF @@ROWCOUNT = 0\s+INSERT INTO arion\.content_plan_notes/);
    assert.deepEqual(JSON.parse(p.runs[0].inputs.notes), [STANDARD_SET_NOTE(1)]);
    assert.deepEqual([p.runs[0].inputs.t, p.runs[0].inputs.role, p.runs[0].inputs.month], [T, 'arion.blog', '2027-01']);
    // A plan with no notes clears the last plan's, so an old note never shows on a new plan.
    const c = fakePool();
    await saveMonthNotes(c, { tenantId: T, roleKey: 'arion.blog', month: '2027-01', notes: [] });
    assert.match(c.runs[0].text, /DELETE FROM arion\.content_plan_notes WHERE tenant_id = @t AND role_key = @role AND plan_month = @month/);
    const r = fakePool([{ notes_json: JSON.stringify([STANDARD_SET_NOTE(1), '']) }]);
    assert.deepEqual(await readMonthNotes(r, { tenantId: T, roleKey: 'arion.blog', month: '2027-01' }), [STANDARD_SET_NOTE(1)]);
    assert.deepEqual(await readMonthNotes(fakePool([]), { tenantId: T, roleKey: 'arion.blog', month: '2027-01' }), []);
    assert.deepEqual(await readMonthNotes(fakePool([{ notes_json: 'not json' }]), { tenantId: T, roleKey: 'arion.blog', month: '2027-01' }), []);
  } finally { _setPlanNotesReady(false); }
  // Before the migration: the check fails closed, nothing is written and nothing is read.
  const none = { request() { return { input() { return this; }, async query() { return { recordset: [{ ready: 0 }] }; } }; } };
  assert.equal(await saveMonthNotes(none, { tenantId: T, roleKey: 'arion.blog', month: '2027-01', notes: ['x'] }), false);
  assert.deepEqual(await readMonthNotes(none, { tenantId: T, roleKey: 'arion.blog', month: '2027-01' }), []);
});

test('N4 migration 191 makes the table the store reads, additive and re-run safe', () => {
  const m = readFileSync(new URL('../db/migrations/191_content_plan_notes.sql', import.meta.url), 'utf8');
  assert.match(m, /IF OBJECT_ID\('arion\.content_plan_notes', 'U'\) IS NULL/);
  assert.match(m, /CONSTRAINT PK_content_plan_notes PRIMARY KEY \(tenant_id, role_key, plan_month\)/);
  assert.doesNotMatch(m, /\b(DROP|ALTER)\b/i);
});
