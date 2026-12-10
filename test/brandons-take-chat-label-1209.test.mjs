// D-ARION-CHAT-TAKE-NO-LABEL (e2e click test, 9 Dec 2026): "Start a Brandon's Take blog post on why we get the chills
// from music" in Ask IDA made a plan row with label NULL and topic "Brandon's Take: why we get the chills from music".
// With no series on the row, none of the Take rules ran: no past Takes as voice examples, an empty "## Brandon's Take"
// heading left in the first draft, and nothing would block a rewrite with none of the owner's words.
// The piece route now keeps the series as the row's label and the topic without it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeContentPlanRouter, readPiece, seriesLabelOf } from '../routes/arion/contentPlan.js';

const TEN = 'a0000001-0000-0000-0000-000000000001';
const NOW = Date.parse('2026-12-09T18:00:00Z');

test('a Take asked for in the chat keeps its series as the label, and the topic is what comes after it', () => {
  assert.deepEqual(seriesLabelOf("Brandon's Take: why we get the chills from music"), { label: "Brandon's Take", topic: 'why we get the chills from music' });
  assert.deepEqual(seriesLabelOf('brandon’s take about sleep'), { label: "Brandon's Take", topic: 'sleep' });
  assert.equal(seriesLabelOf("A Brandon's Take on naps").label, "Brandon's Take");
  assert.deepEqual(seriesLabelOf('How to aerate a lawn'), { label: null, topic: 'How to aerate a lawn' });
  assert.equal(seriesLabelOf('Naps', "Maria's Take").label, "Maria's Take", 'a label sent with it wins');
  const p = readPiece({ topic: "Brandon's Take: why we get the chills from music", place: false }, NOW);
  assert.equal(p.label, "Brandon's Take");
  assert.equal(p.topic, 'why we get the chills from music');
  assert.equal(p.keyword, 'why we get the chills from music', 'the keyword is never the series name');
  assert.equal(readPiece({ topic: "Brandon's Take: x", role: 'arion.social', place: false }, NOW).label, null, 'a social post has no series');
});

test('POST /content-plan/piece writes the series on the new row', async () => {
  const calls = { add: [] };
  const router = makeContentPlanRouter({
    getPool: async () => ({}), briefFor: async () => ({ ok: true, brief: {} }),
    deps: {
      planSchemaReady: async () => true, timeZoneFor: async () => 'America/Chicago', recentPieceByTopic: async () => null,
      addPlanItems: async (_p, a) => { calls.add.push(a); return [{ id: 'c3333333-3333-4333-8333-333333333333', month: a.month, status: 'proposed' }]; },
      writeItems: async (a) => ({ accepted: a.itemIds, refused: [], done: Promise.resolve([]) }),
    },
  });
  const layer = router.stack.find((l) => l.route?.path === '/content-plan/piece' && l.route.methods.post);
  const res = { code: 200, body: null, status(c) { res.code = c; return res; }, json(b) { res.body = b; return res; } };
  await layer.route.stack[0].handle({ params: {}, body: { topic: "Brandon's Take: why we get the chills from music", place: false }, tenant: { tenantId: TEN }, query: {} }, res);
  assert.equal(res.code, 202, JSON.stringify(res.body));
  assert.equal(calls.add[0].items[0].label, "Brandon's Take");
  assert.equal(calls.add[0].items[0].topic, 'why we get the chills from music');
  assert.equal(calls.add[0].items[0].owner_input, true);
});
