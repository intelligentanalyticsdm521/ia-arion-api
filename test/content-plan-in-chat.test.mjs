// test/content-plan-in-chat.test.mjs - D-IDA-CONTENT-PLAN-NOT-IN-CHAT (20 Nov 2026).
//
// Brandon: "I should just be able to tell IDA in the chat to do my posts and instead she sent a plan
// December and I had to hit approve there then it did nothing, I clicked on the plan link and it took me
// to agents and plan and now ARION is spinning." Production read (IA, 20 Nov): the door's blog plan
// (14 rows WITH his words, 15:43:10Z) was replaced 7 seconds later by a second plan WITHOUT his words
// (15 rows, 15:43:17Z, another 30 credits): the Plan tab showed "Nothing is planned for December yet"
// while the door was still planning, he pressed Plan next month, and both ran.
//
//   1. A second ask while a month is planning JOINS the run (door or Plan tab): one model run per role.
//   2. planStatus says what is planning, what is done (rows) and what failed (the words), for the chat.
//   3. The Plan tab never replaces proposed rows without replace: true (Plan again).
//   4. GET /arion/content-plan carries planning.
//   5. The owner's Take topics: 3 to 5 offered once (kept), 2 or 3 picked fill the Take rows, a Take row
//      waits for the pick before it is written.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { planMonth, planMonthDeps, forgetPlanRuns, runningPlan, planStatus, startRun } from '../lib/contentPlan/planMonthDoor.js';
import { makeContentPlanRouter, ROUTE_WORDS } from '../routes/arion/contentPlan.js';
import {
  cleanOptions, readPicks, extraTakeAt, takeSlots, offerTakeTopics, pickTakeTopics, unpickedTakes, TAKE_WORDS, briefWithAngle,
} from '../lib/contentPlan/takeTopics.js';

const T = '11111111-1111-1111-1111-111111111111';
const TZ = 'America/Chicago';
const NOW = new Date('2026-11-20T15:00:00Z');
const HIS = 'Plan my January posts around the getida.ai how-to videos.';

const realDeps = { ...planMonthDeps };
beforeEach(() => { forgetPlanRuns(); Object.assign(planMonthDeps, realDeps); });

const doorBody = (input, key = 'k1') => ({ tenantId: T, actor: { ownerUserId: null }, key, input });

function stubDoor(calls, { gate = null, fail = null } = {}) {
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
      if (fail === a.roleKey) throw Object.assign(new Error('ARION - Social has no Playbook yet.'), { name: 'PlanError', code: 'no_playbook' });
      return { items: Array.from({ length: a.roleKey === 'arion.blog' ? 15 : 12 }, (_, i) => ({ id: `r${i}` })), dropped: [], notes: [] };
    },
  });
}

function router(deps = {}) {
  const r = makeContentPlanRouter({ getPool: async () => ({}), briefFor: async () => ({ ok: true, brief: {} }), deps: { planSchemaReady: async () => true, timeZoneFor: async () => TZ, ...deps } });
  return async (method, path, { params = {}, body = {}, query = {} } = {}) => {
    const layer = r.stack.find((l) => l.route?.path === path && l.route.methods[method]);
    assert.ok(layer, `${method} ${path} is a route`);
    const res = { code: 200, body: null, status(c) { res.code = c; return res; }, json(b) { res.body = b; return res; } };
    await layer.route.stack[0].handle({ params, body, query, tenant: { tenantId: T } }, res);
    return res;
  };
}

test('a second ask while the month is planning joins the run: one model run per role, never a second plan', async () => {
  const calls = [];
  let open;
  stubDoor(calls, { gate: new Promise((r) => { open = r; }) });
  const first = await planMonth(doorBody({ month: '2027-01', direction: HIS }));
  assert.equal(first.ok, true);
  assert.match(first.summary, /Each part shows here as it is done/);
  const second = await planMonth(doorBody({ month: '2027-01', direction: HIS }, 'k2'));
  assert.equal(second.ok, true, 'joined, not refused');
  assert.equal(second.data.joined, true);
  assert.match(second.summary, /already planning January 2027/);
  // The Plan tab presses Plan next month while the door plans: it waits for the same run.
  const listed = [{ id: 'r1', status: 'proposed', role_key: 'arion.blog' }];
  const tab = router({ listPlan: async () => listed, proposePlan: async () => { throw new Error('the tab must not plan a second time'); } });
  const pending = tab('post', '/content-plan/propose', { body: { roleKey: 'arion.blog', month: '2027-01' } });
  open();
  const res = await pending;
  await runningPlan(T, '2027-01');
  assert.equal(res.code, 200);
  assert.equal(res.body.data.joined, true);
  assert.deepEqual(res.body.data.items, listed);
  assert.deepEqual(calls.map((c) => c.roleKey), ['arion.blog', 'arion.social'], 'blog and social, once each');
});

test('planStatus says planning, done with rows, and failed with the words; it is null for a month nobody planned', async () => {
  const calls = [];
  let open;
  stubDoor(calls, { gate: new Promise((r) => { open = r; }), fail: 'arion.social' });
  assert.equal(planStatus(T, '2027-01'), null);
  await planMonth(doorBody({ month: '2027-01', direction: HIS }));
  await new Promise((r) => setImmediate(r));
  const during = planStatus(T, '2027-01');
  assert.equal(during.running, true);
  assert.deepEqual(during.roles.map((r) => [r.name, r.state]), [['Blog Posts', 'planning'], ['Social Media', 'waiting']]);
  open();
  await runningPlan(T, '2027-01');
  const after = planStatus(T, '2027-01');
  assert.equal(after.running, false);
  assert.deepEqual(after.roles.map((r) => [r.state, r.rows]), [['done', 15], ['failed', null]]);
  assert.equal(after.roles[1].words, 'ARION - Social has no Playbook yet.');
});

test('a run for one role does not swallow another role: Social asked while Blog plans is planned after it', async () => {
  const order = [];
  let open;
  const gate = new Promise((r) => { open = r; });
  const a = startRun({ tenantId: T, month: '2027-02', roles: ['arion.blog'], planRole: async (rk) => { await gate; order.push(rk); return { items: [] }; } });
  const b = startRun({ tenantId: T, month: '2027-02', roles: ['arion.social'], planRole: async (rk) => { order.push(rk); return { items: [] }; } });
  assert.equal(b.joined, false);
  open();
  await a.promise; await b.promise;
  assert.deepEqual(order, ['arion.blog', 'arion.social']);
});

test('the Plan tab never replaces proposed rows unless the owner pressed Plan again (replace: true)', async () => {
  let planned = 0;
  const have = [{ id: 'x', status: 'proposed', role_key: 'arion.blog' }, { id: 'y', status: 'proposed', role_key: 'arion.blog' }];
  const tab = router({ listPlan: async () => have, proposePlan: async (a) => { planned += 1; return { month: a.month, items: have, dropped: [], notes: [] }; } });
  const refused = await tab('post', '/content-plan/propose', { body: { roleKey: 'arion.blog', month: '2027-03' } });
  assert.equal(refused.code, 409);
  assert.equal(refused.body.error.code, 'PLAN_EXISTS');
  assert.equal(refused.body.error.message, ROUTE_WORDS.planExists(2, 'March 2027'));
  assert.equal(planned, 0);
  const again = await tab('post', '/content-plan/propose', { body: { roleKey: 'arion.blog', month: '2027-03', replace: true } });
  assert.equal(again.code, 200);
  assert.equal(planned, 1);
});

test('GET /arion/content-plan carries what is planning for the month', async () => {
  const calls = [];
  let open;
  stubDoor(calls, { gate: new Promise((r) => { open = r; }) });
  await planMonth(doorBody({ month: '2027-01', direction: HIS }));
  const tab = router({ listPlan: async () => [] });
  const res = await tab('get', '/content-plan', { query: { month: '2027-01', roleKey: 'arion.blog' } });
  assert.equal(res.body.data.planning.running, true);
  assert.equal(res.body.data.planning.roles.length, 2);
  open();
  await runningPlan(T, '2027-01');
  const none = await tab('get', '/content-plan', { query: { month: '2027-04' } });
  assert.equal(none.body.data.planning, null);
});

/* ── the owner's Take topics ─────────────────────────────────────────── */

const take = (id, day, over = {}) => ({ id, role_key: 'arion.blog', status: 'proposed', label: "Brandon's Take", planned_at: `2027-01-${day}T15:00:00Z`, topic: 'Topic TBD: propose 3-5 options', keyword: 'tbd', brief: 'An opinion piece.', content_type: 'blog_post', website: { category: 'Brandon\'s Take' }, ...over });
const howTo = (id, day) => ({ id, role_key: 'arion.blog', status: 'proposed', label: 'How-To', planned_at: `2027-01-${day}T15:00:00Z`, topic: 'How to set up SPARK', keyword: 'spark setup', brief: '', content_type: 'blog_post' });
const OPTIONS = [
  { title: 'Why most small businesses do not need an app', keyword: 'small business app', angle: 'A' },
  { title: 'AI will not replace your front desk', keyword: 'ai front desk', angle: 'B' },
  { title: 'The real cost of free software', keyword: 'free software cost', angle: 'C' },
  { title: 'Reviews matter more than your website', keyword: 'reviews vs website', angle: 'D' },
];

test('Take topics: cleaned, 3 to 5; picks are 2 or 3 of the ones offered', () => {
  const many = cleanOptions([...OPTIONS, { title: OPTIONS[0].title }, { title: 'Five' }, { title: 'Six' }, { title: '' }]);
  assert.equal(many.length, 5, 'never more than 5, no repeats, no blanks');
  assert.deepEqual(readPicks([0, 2], OPTIONS), { picks: [0, 2] });
  assert.deepEqual(readPicks([0, 1, 2], OPTIONS), { picks: [0, 1, 2] });
  assert.equal(readPicks([1], OPTIONS).problem, TAKE_WORDS.pickCount(2, 3));
  assert.equal(readPicks([0, 1, 2, 3], OPTIONS).problem, TAKE_WORDS.pickCount(2, 3));
  assert.equal(readPicks([0, 9], OPTIONS).problem, TAKE_WORDS.badPick);
  assert.deepEqual(takeSlots([take('b', '20'), howTo('h', '05'), take('a', '06'), { ...take('w', '08'), status: 'drafted' }, { ...take('s', '06'), role_key: 'arion.social', label: "Brandon's Take day" }]).map((x) => x.id), ['a', 'b']);
  assert.match(briefWithAngle('Old brief', OPTIONS[1]), /^The owner picked this Take topic: AI will not replace your front desk\. B\n\nOld brief$/);
});

test('Take topics are offered ONCE: the second ask reads the kept offer and spends nothing', async () => {
  let asked = 0;
  let kept = null;
  const deps = {
    ready: async () => true,
    list: async () => [take('a', '06'), take('b', '20'), howTo('h', '12')],
    read: async () => kept,
    briefFor: async () => ({ ok: true, brief: {} }),
    loadLayers: async () => ({ knowledge: { ok: true, playbookMd: "## Brandon's Take\n3 to 5 topics, he picks 2 to 3." }, covered: [], profile: {} }),
    askForJson: async (a) => { asked += 1; assert.equal(a.purpose, 'content_plan_take_topics'); assert.match(a.userTurn, /2 SLOTS/); assert.match(a.userTurn, /How to set up SPARK/, 'the month\'s other topics are not offered again'); return { json: { topics: OPTIONS } }; },
    saveOffer: async (_p, { options }) => { kept = { options, picked: null }; },
  };
  const first = await offerTakeTopics({ pool: {}, tenantId: T, month: '2027-01', deps });
  assert.equal(first.options.length, 4);
  assert.equal(first.slots, 2);
  assert.equal(first.label, "Brandon's Take");
  const second = await offerTakeTopics({ pool: {}, tenantId: T, month: '2027-01', deps });
  assert.equal(asked, 1, 'one model call per month');
  assert.deepEqual(second.options, first.options);
  const none = await offerTakeTopics({ pool: {}, tenantId: T, month: '2027-01', deps: { ...deps, list: async () => [howTo('h', '12')], read: async () => null } });
  assert.equal(none.slots, 0);
  assert.equal(asked, 1, 'no Take rows: no model call');
});

test('picks fill the Take rows in date order; a third pick adds a Take row on a free weekday; leftovers are removed', async () => {
  const rows = [take('a', '06'), take('b', '20'), howTo('h', '12')];
  const updates = [];
  const added = [];
  let saved = null;
  const deps = {
    ready: async () => true,
    read: async () => ({ options: OPTIONS, picked: null }),
    list: async () => rows,
    updateItem: async (_p, a) => { updates.push(a); return true; },
    addPlanItems: async (_p, a) => { added.push(...a.items); return a.items; },
    savePicked: async (_p, a) => { saved = a.picked; },
    syncTakeDays: async () => {},
  };
  await pickTakeTopics({ pool: {}, tenantId: T, month: '2027-01', picks: [3, 0, 1], tz: TZ, now: NOW, deps });
  assert.deepEqual(updates.map((u) => [u.itemId, u.fields.topic]), [['a', OPTIONS[3].title], ['b', OPTIONS[0].title]]);
  assert.equal(updates[0].expectedStatus, 'proposed');
  assert.equal(added.length, 1);
  assert.equal(added[0].topic, OPTIONS[1].title);
  assert.equal(added[0].label, "Brandon's Take");
  assert.equal(added[0].owner_input, true);
  const day = new Date(added[0].planned_at);
  assert.ok(![0, 6].includes(day.getUTCDay()), 'a weekday');
  assert.ok(!['2027-01-06', '2027-01-12', '2027-01-20'].includes(added[0].planned_at.slice(0, 10)), 'a day with no blog row');
  assert.equal(added[0].planned_at.slice(11, 16), '15:00', "at the Take rows' time");
  assert.deepEqual(saved, [3, 0, 1]);

  updates.length = 0;
  const three = [take('a', '06'), take('b', '13'), take('c', '20')];
  await pickTakeTopics({ pool: {}, tenantId: T, month: '2027-01', picks: [0, 1], tz: TZ, now: NOW, deps: { ...deps, list: async () => three } });
  assert.deepEqual(updates.map((u) => [u.itemId, u.fields.status || u.fields.topic]), [['a', OPTIONS[0].title], ['b', OPTIONS[1].title], ['c', 'removed']]);
  await assert.rejects(pickTakeTopics({ pool: {}, tenantId: T, month: '2027-01', picks: [0], tz: TZ, now: NOW, deps }), /Pick 2 or 3 topics/);
});

test('extraTakeAt: null when the month has no free weekday left', () => {
  const full = [];
  for (let d = 1; d <= 31; d += 1) full.push(howTo(`h${d}`, String(d).padStart(2, '0')));
  assert.equal(extraTakeAt({ month: '2027-01', tz: TZ, items: full, time: '09:00', now: NOW }), null);
});

test('Write these drafts holds a Take row back until the month\'s Take topics are picked', async () => {
  const rowA = { item_id: 'A1', status: 'proposed', role_key: 'arion.blog', label: "Brandon's Take", plan_month: '2027-01' };
  const rowB = { item_id: 'B1', status: 'proposed', role_key: 'arion.blog', label: 'How-To', plan_month: '2027-01' };
  assert.deepEqual(await unpickedTakes({}, { tenantId: T, rows: [rowA, rowB], deps: { ready: async () => true, read: async () => null } }), ['a1']);
  assert.deepEqual(await unpickedTakes({}, { tenantId: T, rows: [rowA, rowB], deps: { ready: async () => true, read: async () => ({ options: OPTIONS, picked: [0, 1] }) } }), []);
  assert.deepEqual(await unpickedTakes({}, { tenantId: T, rows: [rowA], deps: { ready: async () => false } }), [], 'before migration 177 nothing is held');

  const A = 'a1a1a1a1-1111-4111-8111-111111111111';
  const B = 'b1b1b1b1-1111-4111-8111-111111111111';
  const sent = [];
  const tab = router({
    getItem: async (_p, _t, id) => (id === A ? { ...rowA, item_id: A } : { ...rowB, item_id: B }),
    unpickedTakes: async () => [A],
    writeItems: async ({ itemIds }) => { sent.push(...itemIds); return { accepted: itemIds, refused: [], done: Promise.resolve([]) }; },
  });
  const res = await tab('post', '/content-plan/write', { body: { itemIds: [A, B] } });
  assert.equal(res.code, 202);
  assert.deepEqual(sent, [B], 'only the How-To is written');
  assert.deepEqual(res.body.data.refused, [{ id: A, words: TAKE_WORDS.pickFirst }]);
});

test('the chat reads each written row with its draft (withDrafts=1); the Plan tab reads without', async () => {
  const seen = [];
  const tab = router({ listPlan: async (_p, a) => { seen.push(a.withDrafts === true); return []; } });
  await tab('get', '/content-plan', { query: { month: '2027-01', roleKey: 'arion.blog', withDrafts: '1' } });
  await tab('get', '/content-plan', { query: { month: '2027-01', roleKey: 'arion.blog' } });
  assert.deepEqual(seen, [true, false]);
  const { publicItem } = await import('../lib/contentPlan/store.js');
  const row = publicItem({ item_id: 'AA', status: 'drafted', draft_title: 'T', draft_body: 'Words' });
  assert.equal(row.draft_body, 'Words');
  assert.equal('draft_body' in publicItem({ item_id: 'AA', status: 'drafted' }), false);
});

test("his direction is the FIRST rule for topics, and each row says how its topic follows it", async () => {
  const { proposePlan, planSystemPrefix, DIRECTION_FIT_LEAD } = await import('../lib/contentPlan/planner.js');
  const asked = [];
  const saved = [];
  await proposePlan({
    pool: {}, tenantId: T, roleKey: 'arion.blog', month: '2027-01', direction: HIS, now: NOW,
    deps: {
      briefFor: async () => ({ ok: true, brief: {} }),
      loadLayers: async () => ({ timeZone: TZ, covered: [], unread: [], knowledge: { ok: true, playbookMd: '## Blog', playbookSettings: {} } }),
      list: async () => [],
      askForJson: async (a) => { asked.push(a); return { json: { items: [{ date: '2027-01-12', time: '09:00', label: 'How-To', topic: 'SEO basics: the getida.ai video walk-through', keyword: 'seo basics video', brief: 'Embed the video.', direction_fit: 'Built around the getida.ai how-to video on SEO basics.' }], notes: [] } }; },
      save: async (_p, { items }) => { saved.push(...items); return items; },
    },
  });
  assert.match(asked[0].systemPrefix, /it is the FIRST rule for choosing topics/);
  assert.match(asked[0].systemPrefix, /"direction_fit"/);
  assert.match(asked[0].userTurn, /the FIRST rule for every topic/);
  assert.ok(saved[0].brief.startsWith(`${DIRECTION_FIT_LEAD} Built around the getida.ai how-to video on SEO basics.\n\nEmbed the video.`));
  assert.doesNotMatch(planSystemPrefix({ roleKey: 'arion.social', layers: {} }), /^$/);
});

test('after the pick the Social plan follows: the Take-day post names the picked Take; a removed Take day loses its post', async () => {
  const { syncTakeDays } = await import('../lib/contentPlan/takeTopics.js');
  const slots = [take('a', '06'), take('b', '20')];
  const social = [
    { id: 's1', role_key: 'arion.social', status: 'proposed', label: "Brandon's Take day", planned_at: '2027-01-06T18:00:00Z', topic: 'Topic TBD' },
    { id: 's2', role_key: 'arion.social', status: 'proposed', label: "Brandon's Take day", planned_at: '2027-01-20T18:00:00Z', topic: 'Topic TBD' },
    { id: 's3', role_key: 'arion.social', status: 'proposed', label: 'Tuesday Insight', planned_at: '2027-01-06T14:00:00Z', topic: 'Other' },
  ];
  const updates = [];
  await syncTakeDays({ pool: {}, tenantId: T, month: '2027-01', tz: TZ, slots, chosen: [OPTIONS[1]], after: [], deps: { list: async () => social, updateItem: async (_p, a) => { updates.push(a); return true; } } });
  assert.deepEqual(updates.map((u) => [u.itemId, u.fields.topic || u.fields.status]), [['s1', `Promote the Take: ${OPTIONS[1].title}`], ['s2', 'removed']]);
});
