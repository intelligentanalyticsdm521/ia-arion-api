// 9 Dec 2026 (Codex agent-output r8): a SPARK fall campaign was held as an offer for "fall is sneaking up on us".
// "on us" after up/in/down/over/back/closing/creeping/sneaking is not an offer; "Your first mow is on us" still is.
import { test } from "node:test";
import assert from "node:assert/strict";
import { OFFER_PATTERNS } from "../lib/jobChecks.js";
const isOffer = (t) => OFFER_PATTERNS.some((re) => re.test(t));
test("'on us' in a figure of speech is not an offer", () => {
  for (const t of ["Fall is sneaking up on us.", "Winter is closing in on us fast.", "The deadline is creeping up on us.", "It all came back on us."]) assert.equal(isOffer(t), false, t);
});
test("'on us' as a giveaway is still an offer", () => {
  for (const t of ["Your first mow is on us.", "The cleanup is on us this week."]) assert.equal(isOffer(t), true, t);
});
