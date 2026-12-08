// test/ask-ida-owner-words-1208.test.mjs - Ask IDA owner words (8 Dec 2026, IA production).
//
// Brandon: "write the articles first for me to read and add notes then send me the questions ... you re-write it
// including the ending brandon's take section". The chat card shows the first draft, a notes box, then the questions;
// ARION keeps the notes with the answers (questions_json's extra { notes } entry, no new column), the rewrite reads
// both and ends with the Take section. A write asked again for a piece at its first draft is READY, never
// "It can't be written from here." (the line that sat under "first draft written").

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildUserTurn } from '../lib/contentAgent/drafting.js';
import { WRITE_WORDS } from '../lib/contentPlan/writer.js';
import { questionsOf, notesOf, withNotes } from '../lib/contentPlan/store.js';
import { readAnswers } from '../routes/arion/contentPlan.js';

const STORED = [{ q: 'Which result surprised you most?', a: null }, { q: 'Faster or slower than you expected?', a: null }];

test('the answers route reads the owner\'s notes with the answers', () => {
  const out = readAnswers({ answers: ['The qLDPC one.', ''], notes: '  Cut the second section; open with the lab visit.  ' }, STORED);
  assert.equal(out.error, undefined);
  assert.deepEqual(out.questions, [{ q: STORED[0].q, a: 'The qLDPC one.' }, { q: STORED[1].q, a: null }]);
  assert.equal(out.notes, 'Cut the second section; open with the lab visit.');
  assert.equal(readAnswers({ answers: ['', ''] }, STORED).notes, null);
});

test('notes ride in questions_json as one extra entry every questions reader skips', () => {
  const json = JSON.stringify(withNotes([{ q: 'Q1', a: 'A1' }], 'My notes'));
  assert.deepEqual(questionsOf(json), [{ q: 'Q1', a: 'A1' }]);
  assert.equal(notesOf(json), 'My notes');
  assert.equal(notesOf(JSON.stringify([{ q: 'Q1', a: null }])), null);
  assert.deepEqual(withNotes([{ q: 'Q1', a: null }], '   '), [{ q: 'Q1', a: null }]);
});

test('the rewrite reads the notes and ends with the Take section', () => {
  const turn = buildUserTurn({
    topic: { keyword: 'quantum error correction' }, styleContext: null,
    plan: { label: "Brandon's Take", topic: 'QEC one year later', ownerInput: true, firstDraft: '# Draft\n\nBody', questions: [{ q: 'Q1', a: 'A1' }], notes: 'Open with the lab visit.' },
  });
  assert.match(turn, /THE OWNER'S NOTES ON YOUR FIRST DRAFT/);
  assert.match(turn, /Open with the lab visit\./);
  assert.match(turn, /## Brandon's Take/);
  assert.match(turn, /It is the closing section: the piece ends with it/);
});

test('notes alone (no answers) still get the Take section; nothing at all gets none', () => {
  const base = { topic: { keyword: 'x' }, styleContext: null };
  const plan = { label: "Brandon's Take", topic: 't', ownerInput: true, firstDraft: 'd', questions: [{ q: 'Q1', a: null }] };
  assert.match(buildUserTurn({ ...base, plan: { ...plan, notes: 'Say it plainly.' } }), /## Brandon's Take/);
  assert.doesNotMatch(buildUserTurn({ ...base, plan }), /## Brandon's Take/);
});

test('a write asked for a piece already at its first draft says it is ready', () => {
  const words = WRITE_WORDS.notReady('questions');
  assert.doesNotMatch(words, /can't be written from here/);
  assert.match(words, /first draft is (ready|written)/);
});

/* -- Codex A (8 Dec 2026): a direct ask to draft ONE piece drafts THAT topic, never a month plan ----------------- */

import { makeContentPlanRouter, readPiece, ROUTE_WORDS } from '../routes/arion/contentPlan.js';

const TEN = '8c9527b9-8999-4b31-a306-f3d4ccc39fbd';
function pieceHarness({ recent = null, accepted = true } = {}) {
  const calls = { add: [], write: [] };
  const router = makeContentPlanRouter({
    getPool: async () => ({}),
    briefFor: async () => ({ ok: true, brief: {} }),
    deps: {
      planSchemaReady: async () => true,
      timeZoneFor: async () => 'America/Chicago',
      recentPieceByTopic: async () => recent,
      addPlanItems: async (_p, a) => { calls.add.push(a); return [{ id: 'c3333333-3333-4333-8333-333333333333', month: a.month, status: 'proposed' }]; },
      writeItems: async (a) => { calls.write.push(a); return { accepted: accepted ? a.itemIds : [], refused: [], done: Promise.resolve([]) }; },
    },
  });
  const call = async (body) => {
    const layer = router.stack.find((l) => l.route?.path === '/content-plan/piece' && l.route.methods.post);
    assert.ok(layer, 'POST /content-plan/piece is a route');
    const res = { code: 200, body: null, status(c) { res.code = c; return res; }, json(b) { res.body = b; return res; } };
    await layer.route.stack[0].handle({ params: {}, body, tenant: { tenantId: TEN }, query: {} }, res);
    return res;
  };
  return { calls, call };
}

test('readPiece: a topic is needed; it is the owner\'s words piece by default, a week out', () => {
  assert.equal(readPiece({ topic: '  ' }).error, ROUTE_WORDS.empty('topic'));
  const now = Date.parse('2026-12-08T18:00:00Z');
  const p = readPiece({ topic: 'Getting your lawn ready for winter' }, now);
  assert.equal(p.ownerInput, true);
  assert.equal(p.keyword, 'Getting your lawn ready for winter');
  assert.equal(p.plannedAt, '2026-12-15T15:00:00.000Z');
  assert.equal(readPiece({ topic: 't', owner_input: false }, now).ownerInput, false);
  assert.equal(readPiece({ topic: 't', planned_at: '2020-01-01T00:00:00Z' }, now).error, ROUTE_WORDS.badTime);
});

test('POST /content-plan/piece makes ONE blog row for that topic and writes it now', async () => {
  const h = pieceHarness();
  const res = await h.call({ topic: 'Getting your lawn ready for winter' });
  assert.equal(res.code, 202, JSON.stringify(res.body));
  assert.equal(h.calls.add.length, 1);
  assert.equal(h.calls.add[0].roleKey, 'arion.blog');
  assert.equal(h.calls.add[0].items.length, 1);
  assert.equal(h.calls.add[0].items[0].topic, 'Getting your lawn ready for winter');
  assert.equal(h.calls.add[0].items[0].owner_input, true);
  assert.deepEqual(h.calls.write[0].itemIds, ['c3333333-3333-4333-8333-333333333333']);
  assert.equal(res.body.data.item_id, 'c3333333-3333-4333-8333-333333333333');
  assert.equal(res.body.data.started, 1);
});

test('the same ask sent twice within 30 minutes gets the same row, never a second one', async () => {
  const h = pieceHarness({ recent: { id: 'c3333333-3333-4333-8333-333333333333', month: '2026-12', status: 'questions' } });
  const res = await h.call({ topic: 'Getting your lawn ready for winter' });
  assert.equal(res.code, 202);
  assert.equal(h.calls.add.length, 0);
  assert.equal(h.calls.write.length, 0, 'a row already at its first draft is not written again');
  assert.equal(res.body.data.again, true);
});

test('B15: write false only adds the topic to the plan (nothing written)', async () => {
  const h = pieceHarness();
  const res = await h.call({ topic: 'Fall aeration: what it fixes', write: false });
  assert.equal(res.code, 202);
  assert.equal(h.calls.add.length, 1);
  assert.equal(h.calls.add[0].items[0].topic, 'Fall aeration: what it fixes');
  assert.equal(h.calls.write.length, 0);
  assert.equal(res.body.data.started, 0);
});
