// test/brandons-take-not-yours-1209.test.mjs - D-ARION-TAKE-ADDED-SENTENCES-UNLISTED (dev click run, 9 Dec 2026).
//
// Brandon answered 3 of 5 questions on "why cats purr". The final "## Brandon's Take" added two sentences he never said
// ("... looking back, that was him talking just as much as any meow would have been." and "A purr at the vet and a purr
// on the couch are not saying the same thing ...") and the review notes did not list them. Spec section 6.2: every
// sentence in his section not drawn from his answers is listed in the review notes. A sentence is his when most of its
// content words are in ONE answer.
//
// Each test is red on review/1117 (run against `git archive review/1117`; recorded in the commit).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { sentencesNotFromAnswers } from '../lib/contentAgent/ownerVoice.js';
import { draftContentUnit } from '../lib/contentAgent/drafting.js';
import { RunCostBreaker } from '../lib/contentAgent/costBreaker.js';

const T = 'a1111111-1111-4111-8111-111111111111';
const TAKE = "Brandon's Take";

// His answers and the section the dev final draft wrote from them (output D46193B1, 9 Dec 2026), verbatim.
const ANSWERS = [
  'Our old cat Milo purred at the vet when he was scared stiff. I thought it meant he was fine. Now I know better.',
  'Yes. Milo had a whiny purr at 6 AM when he wanted breakfast. It was impossible to sleep through.',
  "People think purring is a smile. It's more like a cat talking, and you have to read the room.",
];
const ADDED_1 = 'It was impossible to sleep through, and looking back, that was him talking just as much as any meow would have been.';
const ADDED_2 = 'A purr at the vet and a purr on the couch are not saying the same thing, even though they sound almost alike.';
const SECTION = [
  "## Brandon's Take",
  '',
  'Our old cat Milo purred at the vet when he was scared stiff. I thought it meant he was fine. Now I know better.',
  '',
  `Milo also had a whiny purr at 6 AM when he wanted breakfast. ${ADDED_1}`,
  '',
  `I think people get it wrong when they treat purring like a smile. It's more like a cat talking, and you have to read the room. ${ADDED_2}`,
].join('\n');
const BODY = `Why cats purr is a fair question. Cats purr when they're happy. They also purr when they're hurt.\n\n## What the research shows\n\nResearchers recorded the larynx during purring.\n\n${SECTION}\n\n## Frequently Asked Questions\n\n### Do all cats purr?\n\nMost do.`;

test('N1 each sentence of his section not drawn from one answer is found; his own sentences are not', () => {
  assert.deepEqual(sentencesNotFromAnswers(BODY, { label: TAKE, answers: ANSWERS }), [ADDED_1, ADDED_2]);
  assert.deepEqual(sentencesNotFromAnswers(BODY, { label: 'Brandon’s Take', answers: ANSWERS }), [ADDED_1, ADDED_2], 'a curly apostrophe is the same series');
  // Words pooled from two answers are not one answer: the same words split across answers do not make the sentence his.
  const pooled = sentencesNotFromAnswers("## Brandon's Take\n\nMilo purred at the vet, and reading the room matters.", { label: TAKE, answers: ['Milo purred at the vet.', 'You have to read the room, it matters.'] });
  assert.equal(pooled.length, 1);
  assert.deepEqual(sentencesNotFromAnswers(BODY, { label: 'Lawn tips', answers: ANSWERS }), [], 'not a series piece');
});

function fakePool() {
  return {
    request() {
      const req = {
        input() { return req; },
        async query(text) {
          if (/SUM\(cost_usd\)/i.test(text)) return { recordset: [{ spent: 0 }], rowsAffected: [1] };
          if (/argus_action_pricing|action_pricing/i.test(text)) return { recordset: [{ credits_per_call: 0, outlier_cap_usd: 100, is_active: true }], rowsAffected: [1] };
          return { recordset: [], rowsAffected: [0] };
        },
        async execute() { return { recordset: [{ balance: 1000, plan_credits: 1000, carry_credits: 0 }] }; },
      };
      return req;
    },
  };
}
const LAYERS = { knowledge: { ok: true, playbookMd: "## Brandon's Take\nResearch first, then 5 questions.", playbookSettings: {}, learningsMd: null, version: 3 }, profile: { businessName: 'Acme Analytics' }, covered: [], sitePosts: [], unread: [], timeZone: 'America/Chicago' };
const QUESTIONS = ANSWERS.map((a, i) => ({ q: `Question ${i + 1}?`, a })).concat([{ q: 'Question 4?', a: null }, { q: 'Question 5?', a: null }]);

test('N2 the final draft\'s review notes quote them under "Sentences that are mine, not yours"; the post keeps its words', async () => {
  const draftJson = JSON.stringify({ title: 'Why Cats Purr: What the Evidence Actually Shows', meta_description: 'Why cats purr.', url_slug: 'why-cats-purr', body_markdown: BODY, cover_image_prompt: 'x', confidence_note: '' });
  const run = (label) => draftContentUnit({
    pool: fakePool(), tenantId: T, topic: { keyword: 'why cats purr' }, breaker: new RunCostBreaker(), contentType: 'blog_post', layers: LAYERS,
    plan: { label, topic: 'why cats purr', ownerInput: true, firstDraft: 'Cats purr.', questions: QUESTIONS, notes: '' },
    callImpl: async () => ({ inputTokens: 10, outputTokens: 10, imageCount: 0, data: { text: draftJson } }),
  });
  const res = await run(TAKE);
  const note = String(res.draft.confidence_note || '');
  assert.match(note, /Sentences that are mine, not yours:/);
  assert.ok(note.includes(`- "${ADDED_1}"`), note);
  assert.ok(note.includes(`- "${ADDED_2}"`), note);
  assert.ok(!note.includes('Our old cat Milo purred at the vet'), 'his own sentences are not listed');
  assert.ok(res.draft.body_markdown.includes(ADDED_2), 'listed for him to see, never cut from the post');
  assert.doesNotMatch(res.draft.body_markdown, /Sentences that are mine/);
  const other = await run('Lawn tips');
  assert.doesNotMatch(String(other.draft.confidence_note || ''), /Sentences that are mine/);
});
