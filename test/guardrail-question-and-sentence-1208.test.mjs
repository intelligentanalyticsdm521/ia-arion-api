// 8 Dec 2026, clicked on IA's production Needs you after pass 3: IA's how-to post (33C5AC16, held 20 Nov) stayed held.
// The hit was a heading, "Should my first campaign include an offer or discount?" (answered "Not necessarily."), and the
// hold named a different, negated sentence. A general question about a bare offer word is advice; the hold names the
// sentence actually hit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { generalQuestionAt } from "../lib/team/guardrails.js";
import { findProblems, sentenceOf } from "../lib/contentAgent/publicWords.js";

const brief = { fields: {} };
const probs = (body) => findProblems({ title: "T", body_markdown: body }, { contentType: "blog_post", brief, checkNames: [], checkCtx: {}, escalationCtx: null })
  .filter((p) => p.rule === "guardrail:no_forbidden_claims");

test("a general question about discounts is advice, not an offer", () => {
  assert.deepEqual(probs("Intro.\n\n### Should my first campaign include an offer or discount?\n\nNot necessarily. Start with one clear ask."), []);
  assert.deepEqual(probs("Pick one outcome: redeem nothing (no discount language needed to be useful).\n\n### Should my first campaign include an offer or discount?\n\nNot necessarily."), []);
});

test("real offers are still held, question or not", () => {
  assert.equal(probs("Want our spring discount? Call today.").length, 1, "a question with our in it");
  assert.equal(probs("Do you want 20% off your first mow?").length, 1, "% off is an offer anywhere");
  assert.equal(probs("Get a free estimate this week.").length, 1);
  assert.equal(probs("We give every new customer a discount.").length, 1);
});

test("the hold names the sentence actually hit, not the first one with the word", () => {
  const body = "Pick one outcome (no discount language needed).\n\nBook now and get a discount on your first visit.";
  const p = probs(body);
  assert.equal(p.length, 1);
  assert.equal(p[0].sentence, "Book now and get a discount on your first visit.");
  assert.equal(sentenceOf("A discount. B discount here.", "discount", 14).sentence, "B discount here.");
  assert.equal(sentenceOf("A discount. B discount here.", "discount", 999).sentence, "A discount.", "a wrong index falls back to the first");
});

test("generalQuestionAt only covers bare offer words", () => {
  const s = "### Should my first campaign include an offer or discount?";
  assert.equal(generalQuestionAt(s, s.indexOf("discount"), "discount"), true);
  const t = "Should we add 20% off?";
  assert.equal(generalQuestionAt(t, t.indexOf("20% off"), "20% off"), false);
});
