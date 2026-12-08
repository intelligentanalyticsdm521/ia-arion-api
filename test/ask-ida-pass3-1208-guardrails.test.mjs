// ask-ida-pass3-1208: a negated mention is not a claim. Production held the how-to post "Launch Email Marketing Campaign"
// (arion.content_agent_output 33C5AC16-..., escalated 20 Nov 2026, guardrail:no_forbidden_claims, evidence "discount")
// for the sentence "Pick a single outcome for the email — book a consultation, redeem nothing (no discount language
// needed to be useful), or simply reply with a question." Both checks (lib/team/guardrails.js no_forbidden_claims and
// lib/jobChecks.js offers_from_brief_only / no_ranking_promise) now skip a hit the same clause negates, at most four
// words before it; a real offer, a guarantee and a promised place on Google are still held.
import test from 'node:test';
import assert from 'node:assert/strict';
import { RULES, negatedAt } from '../lib/team/guardrails.js';
import { CHECKS, negatedAt as negatedAtJob } from '../lib/jobChecks.js';

const ctx = { approvedOffers: [], approvedProof: [], noGoList: [], audience: 'public' };
const HELD = 'Pick a single outcome for the email — book a consultation, redeem nothing (no discount language needed to be useful), or simply reply with a question.';

test('ask-ida-pass3-1208 guardrails: the production sentence is not an offer (both checks)', () => {
  assert.equal(RULES.no_forbidden_claims(HELD, ctx), null);
  assert.equal(CHECKS.offers_from_brief_only(HELD, ctx), null);
  assert.equal(RULES.no_forbidden_claims(HELD, { ...ctx, noGoList: ['discount'] }), null, 'a ruled-out word that is negated is not used');
});

test('ask-ida-pass3-1208 guardrails: negations in the same clause, at most four words before', () => {
  for (const t of ["We don't offer discounts.", 'No coupon needed to book.', 'You can book without a promo code.', 'There is never a voucher to redeem.', 'We cannot promise the first page of Google.', "We don't guarantee results."]) {
    assert.equal(RULES.no_forbidden_claims(t, ctx), null, t);
  }
  assert.equal(CHECKS.no_ranking_promise('We cannot promise the first page of Google.'), null);
  assert.equal(negatedAt('No contract. Discounts for new customers!', 'No contract. '.length), false, 'another sentence does not negate');
  assert.equal(negatedAtJob('not that we never, ever, in any way at all offer a discount', 'not that we never, ever, in any way at all offer a '.length), false, 'too far back');
});

test('ask-ida-pass3-1208 guardrails: MUTATION guard: real offers, guarantees and promises are still held', () => {
  for (const [t, want] of [
    ['Get 20% off this week.', /an offer you have not allowed: "20% off"/],
    ['No contract. Discounts for new customers!', /an offer you have not allowed: "Discounts"/],
    ['Get a free estimate today.', /an offer you have not allowed: "free estimate"/],
    ['Services at no charge for seniors.', /an offer you have not allowed: "no charge"/],
    ['We guarantee results.', /a guarantee you have not allowed: "guarantee"/],
    ['We will get you to the first page of Google.', /a promised place on Google/],
  ]) assert.match(RULES.no_forbidden_claims(t, ctx)?.evidence || '', want, t);
  assert.ok(CHECKS.offers_from_brief_only('Get 20% off this week.', ctx));
  assert.ok(CHECKS.offers_from_brief_only('No contract. Discounts for new customers!', ctx));
  assert.ok(CHECKS.no_ranking_promise('Get to the first page of Google with us.'));
});
