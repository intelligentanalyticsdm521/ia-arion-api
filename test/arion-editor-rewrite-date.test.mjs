// test/arion-editor-rewrite-date.test.mjs - the Needs you post editor's
// "When it goes out" and "Tell ARION what to change" (Brandon's approved
// mockup, 31 Oct 2026, SCOPE_ARION_EDITOR_TELL_AGENT_AND_DATE_2026-10-31):
//
//   1. Rewrite this post (planned): the waiting draft is set aside with the
//      owner's note, the row is queued to be written again, and the writer
//      puts the note and the set-aside draft in the prompt
//   2. Rewrite this post (unplanned): the chat's "change this" path with the note
//   3. When it goes out: a written, unscheduled row's date moves (and its
//      month); refused once Social Studio has it or it is out
//   4. Keep this post, write a new one for this slot: the post moves to the
//      new date and a new row for the old slot is written from the note
//
// Mutation made once, the named test red, then restored (31 Oct 2026):
//   M1  keep-and-write `sameMinute(read.planned_at, row.planned_at)` guard removed
//       -> "Keep ... needs a new date" RED
//   M2  PATCH `'planned_at' in fields && row.scheduled_social_post_id` -> `false && ...`
//       -> "When it goes out ... once scheduled or out it is refused" RED
import { test } from 'node:test';
import assert from 'node:assert/strict';
import sql from 'mssql';

import { makeContentPlanRouter, readNote, monthOn, ROUTE_WORDS } from '../routes/arion/contentPlan.js';
import { setAsideDraftFor, splitSlot, resetForRewrite, REWRITE_FROM_PLAN_REASON } from '../lib/contentPlan/store.js';
import { draftPlanItem } from '../lib/contentPlan/writer.js';
import { buildUserTurn } from '../lib/contentAgent/drafting.js';
import { planOf } from '../lib/agents/activity.js';
import { STARTERS } from './helpers/team-job-fakes.mjs';

const T = 'a1111111-1111-4111-8111-111111111111';
const ITEM = 'c3333333-3333-4333-8333-333333333333';
const OUT = 'd4444444-4444-4444-8444-444444444444';
const NEW_ITEM = 'e5555555-5555-4555-8555-555555555555';
const NOTE = 'Write a Thanksgiving post instead: one fun Thanksgiving fact or stat, then wish everyone a happy Thanksgiving.';
const SLOT = new Date(Math.floor((Date.now() + 26 * 86_400_000) / 60_000) * 60_000); // the post's slot, on a whole minute
const LATER = new Date(SLOT.getTime() + 7 * 86_400_000).toISOString(); // a week after it

/** A drafted plan row whose draft waits in Needs you. */
const drafted = (over = {}) => ({
  item_id: ITEM, tenant_id: T, role_key: 'arion.social', status: 'drafted', output_id: OUT, planned_at: SLOT,
  content_type: 'social_post', review_status: 'pending', scheduled_social_post_id: null, published_at: null,
  output_published_at: null, ...over,
});

/** The router with fakes; records what each fake was asked. */
function harness({ item = drafted(), linked = true, reset = true, split = NEW_ITEM, update = true, revise = null } = {}) {
  const calls = { reset: [], enqueue: [], split: [], update: [], revise: [] };
  const router = makeContentPlanRouter({
    getPool: async () => ({}),
    briefFor: async () => ({ ok: true, brief: {} }),
    deps: {
      planSchemaReady: async () => true,
      timeZoneFor: async () => 'America/Chicago',
      itemForOutput: async () => (linked ? { item_id: ITEM } : null),
      getItem: async () => item,
      resetForRewrite: async (_p, a) => { calls.reset.push(a); return reset; },
      enqueue: async (_p, t, ids) => { calls.enqueue.push({ t, ids }); return []; },
      splitSlot: async (_p, a) => { calls.split.push(a); return split; },
      updateItem: async (_p, a) => { calls.update.push(a); return update; },
      reviseDraft: async (a) => { calls.revise.push(a); return revise || { ok: true, output_id: OUT }; },
    },
  });
  const call = async (method, path, params, body) => {
    const layer = router.stack.find((l) => l.route?.path === path && l.route.methods[method]);
    assert.ok(layer, `${method} ${path} is a route`);
    const res = { code: 200, body: null, status(c) { res.code = c; return res; }, json(b) { res.body = b; return res; } };
    await layer.route.stack[0].handle({ params, body, tenant: { tenantId: T }, query: {} }, res);
    return res;
  };
  return { calls, call };
}

/* -- the note ------------------------------------------------------------------------------- */

test('the note is needed, kept under 2,000 characters, and a date must still be ahead', () => {
  assert.equal(readNote({ note: '  ' }).error, ROUTE_WORDS.noNote);
  assert.match(readNote({ note: 'x'.repeat(2001) }).error, /under 2,000 characters/);
  assert.deepEqual(readNote({ note: ' Fix the fact. ' }), { note: 'Fix the fact.' });
  assert.match(readNote({ note: 'n', planned_at: '2020-01-01T00:00:00Z' }).error, /still ahead/);
  assert.equal(readNote({ note: 'n', planned_at: LATER }).planned_at, LATER);
  assert.equal(monthOn('2026-12-01T03:00:00Z', 'America/Chicago'), '2026-11', 'the month is on the business clock');
});

/* -- 1. Rewrite this post, planned -------------------------------------------------------------- */

test('Rewrite this post (planned): the waiting draft is set aside with the note and the row is queued to be written again', async () => {
  const h = harness();
  const res = await h.call('post', '/content-plan/output/:outputId/rewrite', { outputId: OUT }, { note: NOTE });
  assert.equal(res.code, 202, JSON.stringify(res.body));
  assert.equal(res.body.data.words, ROUTE_WORDS.rewriting);
  assert.equal(h.calls.reset.length, 1);
  assert.equal(h.calls.reset[0].itemId, ITEM);
  assert.equal(h.calls.reset[0].reason, NOTE, "the owner's note is the reason the draft is set aside");
  assert.deepEqual(h.calls.reset[0].fields, {}, 'no date change sent, no date moved');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(h.calls.enqueue, [{ t: T, ids: [ITEM] }], 'the row is written again');
  assert.equal(h.calls.revise.length, 0);
});

test('Rewrite this post with a new date moves the row (and its month) as it is set aside', async () => {
  const h = harness();
  const at = new Date(Date.UTC(SLOT.getUTCFullYear(), SLOT.getUTCMonth() + 1, 3, 23, 0)).toISOString();
  const res = await h.call('post', '/content-plan/output/:outputId/rewrite', { outputId: OUT }, { note: NOTE, planned_at: at });
  assert.equal(res.code, 202);
  assert.equal(h.calls.reset[0].fields.planned_at, at);
  assert.equal(h.calls.reset[0].fields.plan_month, monthOn(at, 'America/Chicago'));
});

test('Rewrite this post is refused for a draft that is approved, scheduled or out, and for an older draft of the row', async () => {
  const refused = harness({ reset: false });
  const r1 = await refused.call('post', '/content-plan/output/:outputId/rewrite', { outputId: OUT }, { note: NOTE });
  assert.equal(r1.code, 409);
  assert.equal(r1.body.error.message, ROUTE_WORDS.cantRewrite);
  assert.equal(refused.calls.enqueue.length, 0);
  const older = harness({ item: drafted({ output_id: 'ffffffff-0000-4000-8000-000000000000' }) });
  const r2 = await older.call('post', '/content-plan/output/:outputId/rewrite', { outputId: OUT }, { note: NOTE });
  assert.equal(r2.code, 409);
  assert.equal(older.calls.reset.length, 0);
  const empty = harness();
  assert.equal((await empty.call('post', '/content-plan/output/:outputId/rewrite', { outputId: OUT }, { note: '' })).code, 400);
  assert.equal(empty.calls.reset.length, 0);
});

test('resetForRewrite keeps its guard (only a waiting draft) and moves the date when one is sent', async () => {
  const seen = await withFakeSql([{ affected: 1 }], () => resetForRewrite({}, {
    tenantId: T, itemId: ITEM, reason: NOTE, fields: { planned_at: LATER, plan_month: '2026-12' },
  }));
  assert.equal(seen.result, true);
  const q = seen.queries[0];
  assert.match(q.text, /review_status IN \('pending','escalated'\) AND published_at IS NULL AND approved_at IS NULL/);
  assert.match(q.text, /scheduled_social_post_id IS NULL OR scheduled_social_post_id LIKE 'claim:%'/);
  assert.match(q.text, /SET review_status = 'rejected', review_note = @why/);
  assert.match(q.text, /i\.planned_at = @at, i\.plan_month = @month/);
  assert.equal(q.params.why, NOTE);
  assert.equal(q.params.month, '2026-12');
});

test("the writer reads the owner's note and the set-aside draft into the prompt; the plan screen's own reason is not a note", async () => {
  const asideOf = (note) => setAsideDraftFor(fakePool((text) => (/SELECT TOP 1 title, body_markdown, body_markdown_final, review_note/.test(text)
    ? [{ title: 'Automation fails at the handoffs', body_markdown: 'old words', body_markdown_final: null, review_note: note }] : [])), T, ITEM);
  assert.deepEqual(await asideOf(NOTE), { title: 'Automation fails at the handoffs', body: 'old words', note: NOTE });
  assert.equal(await asideOf(REWRITE_FROM_PLAN_REASON), null);
  assert.equal(await asideOf(null), null);

  const turn = buildUserTurn({
    topic: { keyword: 'automation handoffs' },
    plan: { label: 'Thursday Capability', topic: 'Automation', whenWords: 'Thu 26 Nov, 17:00', ownerNote: NOTE, setAside: { title: 'Old title', body: 'old words' } },
  });
  assert.match(turn, /THE LAST DRAFT FOR THIS PIECE, WHICH THE OWNER SET ASIDE/);
  assert.match(turn, /old words/);
  assert.match(turn, /THE OWNER'S NOTE, in their own words \(do what it says; where it differs from the topic or job above, the note wins/);
  assert.ok(turn.includes(NOTE));
  assert.doesNotMatch(buildUserTurn({ topic: { keyword: 'k' }, plan: { topic: 'Automation' } }), /OWNER'S NOTE|SET ASIDE/, 'no note, no block');

  let asked;
  const out = await draftPlanItem({
    pool: planPool(), tenantId: T, itemId: ITEM,
    deps: {
      env: {},
      briefFor: async () => ({ ok: true, brief: { version: 1, fields: { services: { set: true, value: ['Automation'] } } } }),
      jobsOn: async () => ({ ok: true, on: new Map([[T.toUpperCase(), new Map([['arion.blog', { playbook: { version: 2, def: STARTERS['arion.blog'] } }]])]]) }),
      loadLayers: async () => ({ knowledge: { ok: true }, timeZone: 'America/Chicago', covered: [], sitePosts: [], unread: [] }),
      setAsideDraftFor: async () => ({ title: 'Old title', body: 'old words', note: NOTE }),
      runCycle: async (args) => { asked = args; return { status: 'completed', outputIds: [OUT], alerts: [] }; },
      makeFeaturedImage: async () => ({ ok: true }),
    },
  });
  assert.equal(out.outcome, 'drafted', out.words);
  assert.equal(asked.plan.ownerNote, NOTE, "the note reaches the drafting prompt");
  assert.deepEqual(asked.plan.setAside, { title: 'Old title', body: 'old words' });
});

/* -- 2. Rewrite this post, unplanned --------------------------------------------------------------- */

test('Rewrite this post (unplanned): written again with the note by the chat\'s change path, never queued on the plan', async () => {
  const h = harness({ linked: false });
  const res = await h.call('post', '/content-plan/output/:outputId/rewrite', { outputId: OUT }, { note: 'Drop the statistic.' });
  assert.equal(res.code, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.words, ROUTE_WORDS.revised);
  assert.equal(h.calls.revise.length, 1);
  assert.equal(h.calls.revise[0].outputId, OUT);
  assert.equal(h.calls.revise[0].instruction, 'Drop the statistic.');
  assert.equal(h.calls.reset.length + h.calls.enqueue.length, 0);
  const refused = harness({ linked: false, revise: { ok: false, status: 409, error: 'decided', message: 'That draft is already approved.' } });
  const r2 = await refused.call('post', '/content-plan/output/:outputId/rewrite', { outputId: OUT }, { note: 'x' });
  assert.equal(r2.code, 409);
  assert.equal(r2.body.error.message, 'That draft is already approved.');
});

/* -- 3. When it goes out ----------------------------------------------------------------------------- */

test('When it goes out: a written row whose post is not scheduled moves (date and month); once scheduled or out it is refused', async () => {
  const h = harness();
  const ok = await h.call('patch', '/content-plan/:id', { id: ITEM }, { planned_at: LATER });
  assert.equal(ok.code, 200, JSON.stringify(ok.body));
  assert.equal(h.calls.update.length, 1);
  assert.equal(h.calls.update[0].expectedStatus, 'drafted');
  assert.deepEqual(h.calls.update[0].fields, { planned_at: LATER, plan_month: monthOn(LATER, 'America/Chicago') });

  const claimed = harness({ item: drafted({ scheduled_social_post_id: 'claim:abc' }) });
  assert.equal((await claimed.call('patch', '/content-plan/:id', { id: ITEM }, { planned_at: LATER })).code, 200, 'a hand-off that never came back can still move');

  const scheduled = harness({ item: drafted({ review_status: 'approved', scheduled_social_post_id: 'f0000000-0000-4000-8000-000000000001' }) });
  const r = await scheduled.call('patch', '/content-plan/:id', { id: ITEM }, { planned_at: LATER });
  assert.equal(r.code, 409);
  assert.equal(r.body.error.code, 'ALREADY_SCHEDULED');
  assert.equal(scheduled.calls.update.length, 0, 'nothing written');

  const out = harness({ item: drafted({ output_published_at: new Date() }) });
  assert.equal((await out.call('patch', '/content-plan/:id', { id: ITEM }, { planned_at: LATER })).code, 409);
  assert.equal(out.calls.update.length, 0);

  // The words of a written row still can't change from the plan.
  const words = harness();
  assert.equal((await words.call('patch', '/content-plan/:id', { id: ITEM }, { topic: 'New' })).body.error.code, 'ALREADY_WRITTEN');
});

test("Needs you carries the plan row's id, so the editor can move it", () => {
  const plan = planOf({ output_id: OUT, plan_item_id: ITEM.toUpperCase(), plan_planned_at: SLOT, plan_channels_json: '["facebook"]' }, 'America/Chicago', {});
  assert.equal(plan.item_id, ITEM);
});

/* -- 4. Keep this post, write a new one for this slot -------------------------------------------- */

test('Keep this post, write a new one for this slot: the post moves to the new date and a new row for the old slot is written from the note', async () => {
  const h = harness();
  const res = await h.call('post', '/content-plan/output/:outputId/keep-and-write', { outputId: OUT }, { note: NOTE, planned_at: LATER });
  assert.equal(res.code, 202, JSON.stringify(res.body));
  assert.equal(res.body.data.words, ROUTE_WORDS.kept);
  assert.equal(res.body.data.item_id, NEW_ITEM);
  const a = h.calls.split[0];
  assert.equal(a.itemId, ITEM);
  assert.equal(a.outputId, OUT);
  assert.equal(a.plannedAt, LATER, 'the kept post goes to the date in When it goes out');
  assert.equal(a.planMonth, monthOn(LATER, 'America/Chicago'));
  assert.equal(a.brief, NOTE, 'the new one is written from the note');
  assert.ok(a.topic && a.keyword);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(h.calls.enqueue, [{ t: T, ids: [NEW_ITEM] }], 'only the new row is written; the kept post keeps its words');
  assert.equal(h.calls.reset.length, 0, 'the kept draft is not set aside');
});

test('Keep ... needs a new date: none, or the same slot, is refused and nothing moves', async () => {
  for (const planned_at of [undefined, SLOT.toISOString(), new Date(SLOT.getTime() + 20_000).toISOString()]) {
    const h = harness();
    const res = await h.call('post', '/content-plan/output/:outputId/keep-and-write', { outputId: OUT }, { note: NOTE, planned_at });
    assert.equal(res.code, 400, `planned_at ${planned_at}`);
    assert.equal(res.body.error.message, ROUTE_WORDS.keepNeedsDate);
    assert.equal(h.calls.split.length, 0);
  }
});

test('Keep ... is refused for an unplanned draft, a scheduled post, and a draft that moved meanwhile', async () => {
  const unplanned = harness({ linked: false });
  const r1 = await unplanned.call('post', '/content-plan/output/:outputId/keep-and-write', { outputId: OUT }, { note: NOTE, planned_at: LATER });
  assert.equal(r1.code, 409);
  assert.equal(r1.body.error.message, ROUTE_WORDS.notPlanned);
  const scheduled = harness({ item: drafted({ scheduled_social_post_id: 'f0000000-0000-4000-8000-000000000001' }) });
  assert.equal((await scheduled.call('post', '/content-plan/output/:outputId/keep-and-write', { outputId: OUT }, { note: NOTE, planned_at: LATER })).code, 409);
  assert.equal(scheduled.calls.split.length, 0);
  const moved = harness({ split: null });
  const r3 = await moved.call('post', '/content-plan/output/:outputId/keep-and-write', { outputId: OUT }, { note: NOTE, planned_at: LATER });
  assert.equal(r3.code, 409);
  assert.equal(r3.body.error.message, ROUTE_WORDS.cantKeep);
  assert.equal(moved.calls.enqueue.length, 0);
});

test('splitSlot: only a waiting draft; the new row copies the slot, role, channels and website, from the note; one transaction', async () => {
  const seen = await withFakeSql([{ item_id: NEW_ITEM.toUpperCase() }], () => splitSlot({}, {
    tenantId: T, itemId: ITEM, outputId: OUT, plannedAt: LATER, planMonth: '2026-12', topic: 'Thanksgiving', keyword: 'Thanksgiving', brief: NOTE,
  }));
  assert.equal(seen.result, NEW_ITEM);
  assert.equal(seen.committed, 1);
  const q = seen.queries[0].text;
  assert.match(q, /i\.output_id = @o AND i\.status = 'drafted'/);
  assert.match(q, /o\.approved_at IS NULL[\s\S]*o\.review_status IN \('pending','escalated'\)/);
  assert.match(q, /scheduled_social_post_id IS NULL OR o\.scheduled_social_post_id LIKE 'claim:%'/);
  assert.match(q, /SELECT tenant_id, role_key, plan_month, planned_at, content_type, NULL, @topic, @kw, @brief, channels_json, website_json, 0, 'approved'/);
  assert.match(q, /SET planned_at = @at, plan_month = @month/);
  assert.equal(seen.queries[0].params.brief, NOTE);
  const none = await withFakeSql([{ item_id: null }], () => splitSlot({}, { tenantId: T, itemId: ITEM, outputId: OUT, plannedAt: LATER, planMonth: '2026-12', topic: 't', keyword: 'k', brief: NOTE }));
  assert.equal(none.result, null);
  assert.equal(none.rolledBack, 1, 'nothing moved is rolled back');
});

/* -- fakes ------------------------------------------------------------------------------------------ */

function fakePool(answer = () => []) {
  const queries = [];
  return {
    queries,
    request() {
      const params = {};
      const req = {
        input(name, _type, value) { params[name] = value; return req; },
        async query(text) {
          queries.push({ text, params });
          return { recordset: (await answer(text, params)) || [] };
        },
      };
      return req;
    },
  };
}

/** A plan row ready to be written (the writer's reads). */
function planPool() {
  return fakePool((text) => {
    if (/SET status = 'drafting'/.test(text)) return [{ affected: 1 }];
    if (/FROM arion\.content_plan_item i/.test(text)) {
      return [{ item_id: ITEM, tenant_id: T, role_key: 'arion.blog', content_type: 'blog_post', status: 'drafting', keyword: 'automation handoffs', topic: 'Automation', label: 'Thursday Capability', brief: null, planned_at: SLOT, owner_input: 0 }];
    }
    if (/content_agent_tenant_config/.test(text)) return [];
    if (/SELECT title, cover_image_prompt/.test(text)) return [{ title: 'Thanksgiving', cover_image_prompt: 'A table.' }];
    return [];
  });
}

/** mssql's Transaction and Request swapped for recorders while `fn` runs. */
async function withFakeSql(rows, fn) {
  const real = { Transaction: sql.Transaction, Request: sql.Request };
  const seen = { queries: [], committed: 0, rolledBack: 0, result: undefined };
  sql.Transaction = class { async begin() {} async commit() { seen.committed += 1; } async rollback() { seen.rolledBack += 1; } };
  sql.Request = class {
    constructor() { this.params = {}; }
    input(n, _t, v) { this.params[n] = v; return this; }
    async query(text) { seen.queries.push({ text, params: this.params }); return { recordset: rows }; }
  };
  try { seen.result = await fn(); } finally { sql.Transaction = real.Transaction; sql.Request = real.Request; }
  return seen;
}
