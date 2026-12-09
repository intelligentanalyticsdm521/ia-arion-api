// J4 social (9 Dec 2026): a SOCIAL post asked for in the chat with no day named is not placed on the plan either. ARION side:
// POST /arion/content-plan/piece { role: 'arion.social', place: false } makes ONE social_post row on the Social plan with no
// planned_at, and writes it; approving it still asks for a time (SCHEDULE_REQUIRED). Red before: the route could only make blog rows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeContentPlanRouter, readPiece } from '../routes/arion/contentPlan.js';

const TEN = '8c9527b9-8999-4b31-a306-f3d4ccc39fbd';
const NOW = Date.parse('2026-12-09T18:00:00Z');

test('readPiece: a social piece is a social_post on the Social plan, no questions for the owner, its networks cleaned', () => {
  const s = readPiece({ topic: 'Holiday hours', role: 'arion.social', channels: ['Facebook', 'instagram!', ''], place: false, owner_input: true }, NOW);
  assert.equal(s.roleKey, 'arion.social');
  assert.deepEqual(s.channels, ['facebook', 'instagram']);
  assert.equal(s.ownerInput, false);
  assert.equal(s.plannedAt, null);
  const blog = readPiece({ topic: 'x' }, NOW);
  assert.equal(blog.roleKey, 'arion.blog');
  assert.deepEqual(blog.channels, ['website']);
});

test('POST /content-plan/piece { role social, place false }: one social_post row, planned_at null, written', async () => {
  const calls = { add: [], write: [] };
  const router = makeContentPlanRouter({
    getPool: async () => ({}), briefFor: async () => ({ ok: true, brief: {} }),
    deps: {
      planSchemaReady: async () => true, timeZoneFor: async () => 'America/Chicago', recentPieceByTopic: async () => null,
      addPlanItems: async (_p, a) => { calls.add.push(a); return [{ id: 'c4444444-4444-4444-8444-444444444444', month: a.month, status: 'proposed' }]; },
      writeItems: async (a) => { calls.write.push(a); return { accepted: a.itemIds, refused: [], done: Promise.resolve([]) }; },
    },
  });
  const layer = router.stack.find((l) => l.route?.path === '/content-plan/piece' && l.route.methods.post);
  const res = { code: 200, body: null, status(c) { res.code = c; return res; }, json(b) { res.body = b; return res; } };
  await layer.route.stack[0].handle({ params: {}, body: { topic: 'Holiday hours', role: 'arion.social', channels: ['facebook'], place: false }, tenant: { tenantId: TEN }, query: {} }, res);
  assert.equal(res.code, 202, JSON.stringify(res.body));
  assert.equal(calls.add[0].roleKey, 'arion.social');
  assert.equal(calls.add[0].items[0].content_type, 'social_post');
  assert.equal(calls.add[0].items[0].planned_at, null);
  assert.deepEqual(calls.add[0].items[0].channels, ['facebook']);
  assert.equal(calls.add[0].items[0].owner_input, false);
  assert.equal(calls.write.length, 1);
});

test('approving a social post that has no day still asks for a time (never a guessed one)', () => {
  const src = fs.readFileSync(new URL('../routes/arion/contentAgent.js', import.meta.url), 'utf8');
  assert.match(src, /SCHEDULE_REQUIRED[\s\S]{0,80}Pick when it should go out/);
});
