// Ask IDA pass 5 (8 Dec 2026, Codex r5 notes-then-answers): the owner's note "make it shorter and mention our fall
// aeration special" came back neither shorter (the playbook's length won: notes were "inside every rule above") nor
// saying why the special was missing (it is not an approved offer), and the rewrite kept "NDSU Extension" from the first
// draft, so the business's own guardrail held its own writing. What this file holds ARION to:
//   - a note wins over the playbook's length and structure ("shorter" = clearly shorter than the first draft)
//   - a note never overrides the offers / proof / sources rules; what it left out is said in confidence_note, starting
//     "Left out from your notes:", and the plan rows carry it (draft_left_out) for the chat
//   - the first draft's sources are kept only when the business may cite them
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildUserTurn } from '../lib/contentAgent/drafting.js';
import { publicItem } from '../lib/contentPlan/store.js';

const plan = { label: 'Seasonal tips', topic: 'Getting your lawn ready for winter', ownerInput: true, firstDraft: '# Draft\n\nNDSU Extension says fertilize late.', questions: [{ q: 'Q1', a: 'A1' }], notes: 'Make it shorter and mention our fall aeration special.' };

test('the owner\'s note wins over the playbook\'s length; it never overrides the offers, proof and sources rules', () => {
  const turn = buildUserTurn({ topic: { keyword: 'winter lawn' }, styleContext: null, plan });
  assert.match(turn, /where a note differs from the first draft or from the playbook's length or structure, the note wins: 'shorter' means clearly shorter than the first draft/);
  assert.match(turn, /A note never overrides the facts, APPROVED OFFERS, PROOF YOU MAY QUOTE and SOURCES YOU MAY CITE rules/);
  assert.match(turn, /make confidence_note one plain sentence that starts 'Left out from your notes:'/);
  assert.match(turn, /Make it shorter and mention our fall aeration special\./);
});

// Superseded 9 Dec 2026 (D-ARION-TAKE-FINAL-STRIPS-SOURCES, Brandon's spec: Part 1 cites only sources the research opened):
// the first draft's sources ARE the sources the writer was given, kept exactly, none added, and the business's own
// check allows a sentence that cites one, so the r5 hold on "NDSU Extension" does not come back. A first draft that
// names none keeps the old line.
test('the first draft\'s sources are the sources given: kept exactly, none added, and the check allows them', async () => {
  const turn = buildUserTurn({ topic: { keyword: 'winter lawn' }, styleContext: null, plan });
  assert.match(turn, /THE SOURCES YOU WERE GIVEN[^\n]*Add no other source[^\n]*\n- NDSU Extension\n/);
  const { withGivenSources } = await import('../lib/contentPlan/writer.js');
  const { inventedFact } = await import('../lib/jobChecks.js');
  assert.equal(inventedFact('NDSU Extension says fertilize late.', withGivenSources({ sources: [] }, plan.firstDraft)), null);
  const none = buildUserTurn({ topic: { keyword: 'winter lawn' }, styleContext: null, plan: { ...plan, firstDraft: '# Draft\n\nFertilize late.' } });
  assert.match(none, /keep a source only when it is in SOURCES YOU MAY CITE, else write that point as general advice that names no university, agency or study/);
});

test('a plan row carries what the writer left out from the notes (only that sentence); any other confidence note stays out', () => {
  const base = { item_id: 'A0000000-0000-4000-8000-000000000001', tenant_id: 'T', role_key: 'arion.blog', status: 'drafted', topic: 't', planned_at: new Date('2026-12-15T15:00:00Z'), questions_json: null, draft_title: 'x', draft_body: 'y' };
  assert.equal(publicItem({ ...base, draft_note: 'Left out from your notes: the fall aeration special, because it is not in your approved offers.' }).draft_left_out, 'Left out from your notes: the fall aeration special, because it is not in your approved offers.');
  assert.equal(publicItem({ ...base, draft_note: 'Unsure about the frost date.' }).draft_left_out, undefined);
  assert.equal(publicItem({ ...base }).draft_left_out, undefined);
});

test('the confidentiality rule (LUMEN twin): a sign-off "Thanks for being a customer, / The Team" is no name; a name on the line still is', async () => {
  const { confidentialHit } = await import('../lib/jobChecks.js');
  assert.equal(confidentialHit('Book a time.\n\nThanks for being a customer,\nThe Team'), null);
  assert.equal(confidentialHit('Thanks for being a customer, The crew'), null);
  assert.equal(confidentialHit('our client Dana Ruiz loved it').kind, 'name');
});

test('team guardrails (LUMEN and OLIVER copies the same): a sign-off across a line break is no customer; a named one still holds', async () => {
  const g = await import('../lib/team/guardrails.js');
  assert.equal(g.checkContent('Book a time.\n\nThanks for being a customer,\n The Team').ok, true);
  assert.equal(g.checkContent('our client Dana Ruiz said hi').hits[0].rule, 'confidentiality');
});

test('a rewrite with the owner\'s notes and answers is never written twice for keyword placement (the gap is named instead)', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../lib/contentAgent/drafting.js', import.meta.url), 'utf8');
  assert.match(src, /if \(attempts <= DRAFT\.MAX_VALIDATION_RETRIES && !plan\?\.ownerInput\) continue;/);
  // After it, the draft is kept with the gap named (the existing path).
  assert.match(src, /placementNote = \{ rule: 'keyword_placement', detail: `The keyword "\$\{topic\.keyword\}" is not in:/);
});
