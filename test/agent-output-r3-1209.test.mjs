// 9 Dec 2026 - Codex agent-output r9, ARION side: a hold names EVERY flagged place, and a draft never carries a
// "[Your answers go here]" placeholder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heldWordsFromFlags } from '../lib/contentAgent/decisions.js';
import { findPlaceholders, stripPlaceholders } from '../lib/contentAgent/placeholders.js';
import fs from 'node:fs';

const flag = (words) => ({ rule: 'check:no_invented_proof', where: 'In the post', detail: `In the post, "${words}": it states a fact the business gave no source for.`, evidence: words });

test('6. a held draft names every flagged place, not the first', () => {
  const one = heldWordsFromFlags([flag('NDSU Extension says X')]);
  const many = heldWordsFromFlags([flag('NDSU Extension says X'), flag('Purdue found Y'), flag('A study shows Z')]);
  assert.ok(one);
  for (const w of ['NDSU Extension says X', 'Purdue found Y', 'A study shows Z']) assert.ok(many.includes(w), `names ${w}`);
});

test('3. a placeholder is found and stripped, links and numbers are not touched', () => {
  const t = 'Aerate in fall.\n\n[Your answers go here: add your own observations]\n\nSee [Extension](https://x.edu) [1].';
  assert.equal(findPlaceholders(t).length, 1);
  const s = stripPlaceholders(t);
  assert.ok(!s.includes('Your answers go here'));
  assert.ok(s.includes('[Extension](https://x.edu)') && s.includes('[1]'));
  assert.equal(findPlaceholders('[' + 'x'.repeat(300) + ']').length, 1);
});

test('3. the writer prompt forbids placeholders and every read of a first draft strips them', () => {
  const q = fs.readFileSync(new URL('../lib/contentPlan/ownerQuestions.js', import.meta.url), 'utf8');
  assert.ok(!q.includes('[Your answers go here]'));
  assert.match(q, /stripPlaceholders\(/);
  assert.match(fs.readFileSync(new URL('../lib/contentPlan/store.js', import.meta.url), 'utf8'), /stripPlaceholders\(row\.first_draft_md\)/);
  assert.match(fs.readFileSync(new URL('../lib/contentAgent/publicWords.js', import.meta.url), 'utf8'), /check:placeholder/);
});
