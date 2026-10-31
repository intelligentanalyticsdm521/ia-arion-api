// D-ARION-BLOG-APPROVE-WORD-CHECK (31 Oct 2026): a draft the publish
// guardrails (the rules Approve runs) would refuse is saved escalated with the
// phrase named, never as a plain draft whose Approve is then refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPublishGuard } from '../lib/contentAgent/runner.js';
import { heldWordsFromFlags } from '../lib/contentAgent/decisions.js';

const brief = { businessName: 'Test Co' };
const unit = (body) => ({ draft: { title: 'A post', meta_description: '', body_markdown: body }, guardrails: { verdict: 'pass', flags: [] } });

test('a draft Approve would refuse is held, with the sentence Needs you shows', () => {
  const u = applyPublishGuard(unit('Anyone promising a guaranteed Google position is wrong.'), brief);
  assert.equal(u.escalated, true);
  assert.equal(u.guardrails.escalate, true);
  const flag = u.guardrails.flags.find((f) => f.rule.startsWith('guardrail:'));
  assert.ok(flag, 'a guardrail flag is kept');
  assert.match(flag.detail, /guarantee/);
  assert.equal(heldWordsFromFlags(u.guardrails.flags), flag.detail);
});

test('a draft Approve would pass is left as it is', () => {
  const u = applyPublishGuard(unit('A short note about invoices and getting paid on time.'), brief);
  assert.notEqual(u.escalated, true);
  assert.deepEqual(u.guardrails.flags, []);
});

test('no brief read: not run (Approve reads the brief itself)', () => {
  const u = applyPublishGuard(unit('A guaranteed result.'), null);
  assert.notEqual(u.escalated, true);
});
