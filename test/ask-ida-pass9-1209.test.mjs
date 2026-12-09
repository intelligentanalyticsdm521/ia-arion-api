// ask-ida-pass9-1209 (9 Dec 2026; Codex content r13 notes-then-answers). Goes red when the fix is reverted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('pass9 notes-then-answers: a note left out for an offer is said in plain words, "the offers you allow", never "the approved offers list"', () => {
  const s = readFileSync(new URL('../lib/contentAgent/drafting.js', import.meta.url), 'utf8');
  assert.match(s, /is not one of the offers you allow, so it was left out/);
  assert.match(s, /never 'the approved offers' or 'the approved offers list'/);
});
