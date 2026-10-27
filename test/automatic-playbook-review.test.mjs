// test/automatic-playbook-review.test.mjs — "Automatic, except what the
// Playbook says I always approve" (Brandon, 27 Oct 2026).
//
// In Automatic a draft the Playbook sends to the owner (owner_review) or a
// planned piece that needs the owner's own answers (owner_input) is NOT sent
// in advance: it waits in Needs you with held reason 'playbook_review' and the
// card line "Your Playbook says you approve these before they go out."
// Ask me first is unchanged.
//
// MUTATION CHECK (run by hand, 27 Oct 2026): deleting the line
// `if (ownerReviews(unit, plan)) return false;` from goesOutInAdvance turns the
// first two tests red; returning null instead of 'playbook_review' in
// pendingReason turns the third red.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { goesOutInAdvance, pendingReason, ownerReviews, HOLD_REASONS } from '../lib/contentAgent/runner.js';
import { draftSchema, buildSystemPrefix } from '../lib/contentAgent/drafting.js';
import { HELD_WORDS } from '../lib/jobChecks.js';
import { contentHeldWords } from '../lib/agents/activity.js';

const BY = 'Approved in advance by Brandon Smith on 27 Oct 2026';
const unit = (draft = {}) => ({ escalated: false, guardrails: { verdict: 'pass' }, draft: { title: 'T', ...draft } });

test('Automatic: a draft the Playbook sends to the owner is never sent in advance', () => {
  assert.equal(goesOutInAdvance(unit({ owner_review: false }), BY), true, 'an ordinary draft still goes out by itself');
  assert.equal(goesOutInAdvance(unit({ owner_review: true }), BY), false);
  assert.equal(goesOutInAdvance(unit({ owner_review: true }), BY, { plan: null }), false);
});

test('Automatic: a planned piece with owner_input is never sent in advance', () => {
  assert.equal(goesOutInAdvance(unit(), BY, { plan: { label: 'Brandon\'s Take', ownerInput: true } }), false);
  assert.equal(goesOutInAdvance(unit(), BY, { plan: { label: 'Tips' } }), true);
});

test('Automatic: it waits in Needs you with held reason playbook_review', () => {
  assert.equal(pendingReason(unit({ owner_review: true }), { automaticBy: BY }), 'playbook_review');
  assert.equal(pendingReason(unit(), { automaticBy: BY, plan: { ownerInput: true } }), 'playbook_review');
  assert.equal(pendingReason(unit(), { automaticBy: BY }), null, 'an ordinary Automatic draft is not held');
  assert.ok(HOLD_REASONS.includes('playbook_review'));
});

test('Ask me first is unchanged, owner_review or not', () => {
  assert.equal(pendingReason(unit({ owner_review: true }), { automaticBy: null }), 'send_me_first');
  assert.equal(pendingReason(unit({ owner_review: true }), { automaticBy: null, holdReason: 'always_asks' }), 'always_asks');
  assert.equal(goesOutInAdvance(unit({ owner_review: true }), null), false);
  assert.equal(goesOutInAdvance(unit(), null), false);
});

test('quality and escalation still come first', () => {
  const failed = { escalated: false, guardrails: { verdict: 'quality_fail' }, draft: { owner_review: true } };
  assert.equal(pendingReason(failed, { automaticBy: BY }), 'quality');
  assert.equal(pendingReason({ escalated: true, draft: { owner_review: true } }, { automaticBy: BY }), null);
});

test('only a real true counts (the strict schema returns a boolean)', () => {
  assert.equal(ownerReviews(unit({ owner_review: 'false' })), false);
  assert.equal(ownerReviews(unit({ owner_review: 1 })), false);
  assert.equal(ownerReviews(unit({ owner_review: true })), true);
  assert.equal(ownerReviews(unit(), { ownerInput: true }), true);
  assert.equal(ownerReviews(null, null), false);
});

test('the card line says why it waited', () => {
  assert.equal(HELD_WORDS.playbook_review, 'Your Playbook says you approve these before they go out.');
  assert.equal(contentHeldWords({ review_status: 'pending', held_reason: 'playbook_review', content_type: 'blog_post' }),
    'Your Playbook says you approve these before they go out.');
});

test('the drafting output asks for owner_review, in the schema and the contract', () => {
  for (const type of ['blog_post', 'social_post', 'social_carousel']) {
    const s = draftSchema(type);
    assert.deepEqual(s.properties.owner_review, { type: 'boolean' });
    assert.ok(s.required.includes('owner_review'), `${type}: owner_review is required`);
  }
  assert.match(buildSystemPrefix({ brandVoice: null, contentType: 'blog_post' }), /"owner_review": boolean/);
});

test('runCycle passes the plan to both the hold reason and the send-in-advance guard', () => {
  const src = fs.readFileSync(new URL('../lib/contentAgent/runner.js', import.meta.url), 'utf8');
  assert.match(src, /pendingReason\(unit, \{ automaticBy, holdReason, plan \}\)/);
  assert.match(src, /goesOutInAdvance\(unit, automaticBy, \{ plan \}\)/);
});
