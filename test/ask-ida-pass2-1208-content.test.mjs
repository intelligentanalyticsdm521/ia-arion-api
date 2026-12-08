// test/ask-ida-pass2-1208-content.test.mjs - Ask IDA content chat, second pass (8 Dec 2026, before the 15 Dec launch).
//
//   2  an answer given in the chat one question at a time is SAVED into the same questions_json the card's form reads
//      (POST /content-plan/:id/answers with keep: true): the row keeps waiting, nothing is written, notes stay
//   4  a plan row read carries the owner's notes, so the chat marks the notes and answers used beside the rewrite
//   5  a write asked for a piece at its first draft says "Its first draft is written; the questions are waiting for you."
//   9  the owner's story slot ("[Dale: add your story here]") only in a piece written AS the owner (a Take, co-authored,
//      signed); a normal blog or social post has it removed and its invented first-person lines taken out
//
// What turns red here (by reading the assertions; not run as mutants):
//   M1 ownerVoiceStep always guardOwnerVoice (no writtenAsOwner)      -> "normal blog" red
//   M2 the keep branch removed from the answers route                  -> "keep: true" red (saveAnswers called)
//   M3 publicItem without notes                                        -> "notes ride" red
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ownerVoiceStep, writtenAsOwner, withoutOwnerSlots, buildSystemPrefix, markOwnerStory } from '../lib/contentAgent/drafting.js';
import { WRITE_WORDS } from '../lib/contentPlan/writer.js';
import { publicItem, withNotes } from '../lib/contentPlan/store.js';
import { makeContentPlanRouter, ROUTE_WORDS } from '../routes/arion/contentPlan.js';

const TEN = '8c9527b9-8999-4b31-a306-f3d4ccc39fbd';
const ITEM = 'a0698ce0-6833-4c24-ba3e-86b38367f052';
const QS = [{ q: 'Do you see snow mold every spring?', a: 'Yes, on north lawns.' }, { q: 'When does your crew rake it out?', a: null }];

function answersHarness(row) {
  const calls = { keep: [], save: [], enqueue: [] };
  const router = makeContentPlanRouter({
    getPool: async () => ({}),
    briefFor: async () => ({ ok: true, brief: {} }),
    deps: {
      planSchemaReady: async () => true,
      getItem: async () => row,
      keepAnswers: async (_p, a) => { calls.keep.push(a); return true; },
      saveAnswers: async (_p, a) => { calls.save.push(a); return true; },
      enqueue: async (_p, _t, ids) => { calls.enqueue.push(ids); return []; },
    },
  });
  const call = async (body) => {
    const layer = router.stack.find((l) => l.route?.path === '/content-plan/:id/answers' && l.route.methods.post);
    assert.ok(layer, 'POST /content-plan/:id/answers is a route');
    const res = { code: 200, body: null, status(c) { res.code = c; return res; }, json(b) { res.body = b; return res; } };
    await layer.route.stack[0].handle({ params: { id: ITEM }, body, tenant: { tenantId: TEN }, query: {} }, res);
    return res;
  };
  return { calls, call };
}

const ROW = { item_id: ITEM, status: 'questions', questions_json: JSON.stringify(withNotes(QS, 'Mention north lawns.')) };

test('ask-ida-pass2-1208-content 2: keep: true saves the answers into the same questions, the row keeps waiting, nothing is written', async () => {
  const h = answersHarness(ROW);
  const res = await h.call({ answers: ['Yes, on north lawns.', 'In April, once it dries.'], keep: true });
  assert.equal(res.code, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.data, { words: ROUTE_WORDS.kept, kept: true });
  assert.equal(h.calls.save.length, 0, 'never moved to approved');
  assert.equal(h.calls.enqueue.length, 0, 'nothing written');
  assert.deepEqual(h.calls.keep[0].questions, [{ q: QS[0].q, a: 'Yes, on north lawns.' }, { q: QS[1].q, a: 'In April, once it dries.' }]);
  assert.equal(h.calls.keep[0].notes, 'Mention north lawns.', 'notes not sent with it stay as they were');
  assert.doesNotMatch(ROUTE_WORDS.kept, /[–—]/);
  // The card's Send (no keep) still sends and writes.
  const sent = answersHarness(ROW);
  const out = await sent.call({ answers: ['a', 'b'], notes: 'shorter' });
  assert.equal(out.code, 202);
  assert.equal(sent.calls.save.length, 1);
  assert.equal(sent.calls.keep.length, 0);
});

test('ask-ida-pass2-1208-content 4: a plan row read carries the owner\'s notes and answers (the chat marks them used)', () => {
  const item = publicItem({ item_id: ITEM, status: 'drafted', questions_json: ROW.questions_json });
  assert.equal(item.notes, 'Mention north lawns.');
  assert.deepEqual(item.questions, [{ q: QS[0].q, a: 'Yes, on north lawns.' }, { q: QS[1].q, a: null }]);
  assert.equal(publicItem({ item_id: ITEM, status: 'proposed', questions_json: null }).notes, null);
});

test('ask-ida-pass2-1208-content 5: a write asked for a piece at its first draft says it is written and its questions wait', () => {
  assert.equal(WRITE_WORDS.notReady('questions'), 'Its first draft is written; the questions are waiting for you.');
  assert.doesNotMatch(WRITE_WORDS.notReady('questions'), /not (started|done)|can't/i);
});

const WINTER = `## Getting Your Lawn Ready for Winter

Mow a little shorter for the last cut.

[Dale: add your story here]

I remember the winter of 2019 when every lawn on my street got snow mold. We rake in April.`;

test('ask-ida-pass2-1208-content 9: a normal blog post never keeps "[Dale: add your story here]" or an invented first-person line', () => {
  const plan = { label: null, topic: 'Getting your lawn ready for winter', ownerInput: true, questions: [{ q: 'q', a: 'We aerate in October.' }] };
  assert.equal(writtenAsOwner({ draft: { title: 'Getting Your Lawn Ready for Winter', body_markdown: WINTER }, plan }), false);
  const v = ownerVoiceStep({ title: 'Getting Your Lawn Ready for Winter', body_markdown: WINTER }, { plan });
  assert.doesNotMatch(v.draft.body_markdown, /add your story here|\[/);
  assert.doesNotMatch(v.draft.body_markdown, /I remember/);
  assert.match(v.draft.body_markdown, /Mow a little shorter for the last cut\.\n\nWe rake in April\.$/);
  assert.deepEqual(v.replaced, [], 'nothing to flag: the piece reads complete');
  assert.equal(markOwnerStory({ verdict: 'pass', escalate: false, failures: [] }, v).verdict, 'pass');
  // A social post's captions too.
  const s = withoutOwnerSlots({ body_markdown: 'We fix drains.', caption_facebook: "[Owner: add your story here] I've watched owners lose a day. We fix it in an hour." });
  assert.equal(s.draft.caption_facebook, 'We fix it in an hour.');
  // The owner's own words stay.
  const own = ownerVoiceStep({ title: 'Winter', body_markdown: 'I aerate every October because the clay here packs hard.' }, { plan: { questions: [{ q: 'q', a: 'I aerate every October because the clay here packs hard.' }] } });
  assert.match(own.draft.body_markdown, /^I aerate every October/);
});

test('ask-ida-pass2-1208-content 9: a piece written AS the owner (Take, co-authored, signed) keeps the slot', () => {
  for (const [draft, plan] of [
    [{ title: 'Why Snow Mold Shows Up in Spring', body_markdown: 'I remember the winter of 2019.' }, { label: "Owner's Take" }],
    [{ title: "Dale's Take: snow mold", body_markdown: 'I remember the winter of 2019.' }, null],
    [{ title: 'Winter notes', body_markdown: 'I remember the winter of 2019.' }, { label: 'Co-authored series' }],
    [{ title: 'Winter notes', body_markdown: 'I remember the winter of 2019.\n\n- Dale' }, null],
  ]) {
    assert.equal(writtenAsOwner({ draft, plan }), true, JSON.stringify(draft));
  }
  const take = ownerVoiceStep({ title: "Dale's Take: snow mold", body_markdown: 'I remember the winter of 2019. We rake in April.' }, {});
  assert.match(take.draft.body_markdown, /^\[Dale: add your story here\] We rake in April\.$/);
  assert.equal(take.replaced.length, 1);
});

test('ask-ida-pass2-1208-content 9: the writer prompt allows the slot only in a piece written as the owner', () => {
  const sys = buildSystemPrefix({ brandVoice: 'Plain.', contentType: 'blog_post' });
  assert.match(sys, /ONLY in a piece written AS the\s+owner \(an owner's Take, a co-authored piece, a post signed with the owner's name\)/);
  assert.match(sys, /In any other piece \(a normal blog post or social post\) NEVER write that line or any \[placeholder\]/);
});
