// J4 (owner decision 9 Dec 2026, "Leave it off, ask"): a draft asked for in the chat is not put on the plan on its own.
// ARION side: POST /arion/content-plan/piece { place: false } makes the row with NO planned_at (migration 186 made the
// column nullable), nothing reads an empty day as a date, and PATCH { planned_at } is what "Put it on <day>" presses.
// Red before the fix: readPiece always filled in a day a week out and the insert wrote it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeContentPlanRouter, readPiece } from '../routes/arion/contentPlan.js';
import { addPlanItems, publicItem } from '../lib/contentPlan/store.js';

const TEN = '8c9527b9-8999-4b31-a306-f3d4ccc39fbd';
const NOW = Date.parse('2026-12-09T18:00:00Z');

test('readPiece: place false leaves the piece off the plan (no day), the default is still a week out', () => {
  const off = readPiece({ topic: 'Aerating in the fall', place: false }, NOW);
  assert.equal(off.plannedAt, null);
  assert.equal(off.unplaced, true);
  assert.equal(off.write, true);
  assert.equal(readPiece({ topic: 'x' }, NOW).plannedAt, '2026-12-16T15:00:00.000Z');
  assert.equal(readPiece({ topic: 'x', place: false, planned_at: '2026-12-30T15:00:00Z' }, NOW).plannedAt, null, 'place false wins: the day is never kept');
});

test('POST /content-plan/piece { place: false } adds the row with planned_at null, in the current month, and still writes it', async () => {
  const calls = { add: [], write: [] };
  const router = makeContentPlanRouter({
    getPool: async () => ({}), briefFor: async () => ({ ok: true, brief: {} }),
    deps: {
      planSchemaReady: async () => true, timeZoneFor: async () => 'America/Chicago', recentPieceByTopic: async () => null,
      addPlanItems: async (_p, a) => { calls.add.push(a); return [{ id: 'c3333333-3333-4333-8333-333333333333', month: a.month, status: 'proposed' }]; },
      writeItems: async (a) => { calls.write.push(a); return { accepted: a.itemIds, refused: [], done: Promise.resolve([]) }; },
    },
  });
  const layer = router.stack.find((l) => l.route?.path === '/content-plan/piece' && l.route.methods.post);
  const res = { code: 200, body: null, status(c) { res.code = c; return res; }, json(b) { res.body = b; return res; } };
  await layer.route.stack[0].handle({ params: {}, body: { topic: 'Aerating in the fall', place: false }, tenant: { tenantId: TEN }, query: {} }, res);
  assert.equal(res.code, 202, JSON.stringify(res.body));
  assert.equal(calls.add[0].items[0].planned_at, null);
  assert.match(calls.add[0].month, /^\d{4}-\d{2}$/);
  assert.equal(calls.write.length, 1, 'the piece is still written');
  assert.match(res.body.data.month, /^\d{4}-\d{2}$/);
});

test('addPlanItems writes NULL for a row with no day, never the 1970 epoch a Date(null) would make', async () => {
  const seen = {};
  const pool = { request() { const r = { input(n, _t, v) { seen[n] = v; return r; }, async query() { return { recordset: [{ item_id: 'c3333333-3333-4333-8333-333333333333', planned_at: seen.at, plan_month: seen.month, status: 'proposed', topic: 't', keyword: 'k' }] }; } }; return r; } };
  const [row] = await addPlanItems(pool, { tenantId: TEN, roleKey: 'arion.blog', month: '2026-12', items: [{ planned_at: null, content_type: 'blog_post', topic: 't', keyword: 'k', channels: ['website'], owner_input: true }] });
  assert.equal(seen.at, null);
  assert.equal(row.planned_at, null);
  assert.equal(publicItem({ item_id: 'c3333333-3333-4333-8333-333333333333', planned_at: null, topic: 't' }).planned_at, null);
});

test('migration 186 makes planned_at nullable (and drops and makes again the index that blocks the ALTER)', () => {
  const sql = fs.readFileSync(new URL('../db/migrations/186_content_plan_item_planned_at_nullable.sql', import.meta.url), 'utf8');
  assert.match(sql, /ALTER COLUMN planned_at DATETIMEOFFSET NULL/);
  assert.match(sql, /DROP INDEX IX_content_plan_item_due/);
  assert.match(sql, /CREATE INDEX IX_content_plan_item_due/);
  assert.match(sql, /is_nullable = 0/, 're-run safe');
  assert.doesNotMatch(sql, /DROP TABLE|DELETE FROM|TRUNCATE/i);
});
