// Codex 9 Dec 2026 grading, round 2 (report 2026-12-09-new-builds-r2), needs-you-held-edit: the hold on a claim with no source said
// both "remove the named institution" and "add proof". One instruction per flag now: "Remove the claim, or name your source."
// It is the last sentence of the flag (the Plan card's `fix` reads it), and the writer's own rewrite is still told its way.
// Each test goes red with its fix reverted (publicWords RULE_PLAIN / RULE_FIX / REWRITE_HINT).
import test from 'node:test';
import assert from 'node:assert/strict';
import { findProblems, problemWords, problemFlags, fixDraft } from '../lib/contentAgent/publicWords.js';
import { heldOf } from '../lib/contentPlan/store.js';
import { checkContext } from '../lib/jobChecks.js';

const brief = { fields: {} };
const ctx = checkContext(brief, { shippedFeatures: [] });
const opts = { contentType: 'blog_post', brief, checkNames: ['no_invented_proof'], checkCtx: ctx, escalationCtx: {} };
const draft = { title: 'Lawn tips', meta_description: 'Short tips.', body_markdown: 'Research from North Dakota State University shows that deep, infrequent watering builds stronger roots.' };

test('a claim that cites an institution with no source: the hold says remove the claim or name the source, once, and no other advice', () => {
  const problems = findProblems(draft, opts).filter((p) => p.rule === 'check:no_invented_proof');
  assert.ok(problems.length, 'the claim is found');
  const words = problemWords(problems);
  assert.match(words, /cannot back/);
  assert.match(words, /Remove the claim, or name your source\.$/);
  assert.doesNotMatch(words, /general advice|names no institution/);
  assert.equal((words.match(/Remove the claim, or name your source/g) || []).length, problems.length, 'one instruction per flag');
});

test('the Plan card reads the same instruction as the flag\'s fix', () => {
  const flags = problemFlags(findProblems(draft, opts));
  const held = heldOf(JSON.stringify(flags));
  assert.equal(held[0].fix, 'Remove the claim, or name your source.');
});

test('another kind of flag keeps its own words (no instruction added)', () => {
  const p = [{ rule: 'check:no_price', where: 'the post', sentence: 'It costs $40.', words: 'x' }];
  assert.doesNotMatch(problemWords(p), /name your source/);
});

test('the writer\'s own rewrite is still told to write general advice (not the owner\'s line)', async () => {
  const calls = [];
  await fixDraft(draft, { ...opts, callModel: async (a) => { calls.push(a.userTurn); return JSON.stringify({ items: [{ id: 1, text: 'A good rule is to water deeply.' }] }); } });
  assert.ok(calls.length >= 1);
  assert.match(calls[0], /general advice that names no institution/);
  assert.doesNotMatch(calls[0], /Remove the claim, or name your source/);
});
