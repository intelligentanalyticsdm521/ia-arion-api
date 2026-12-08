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
  assert.match(words, /first draft is ready/);
});
