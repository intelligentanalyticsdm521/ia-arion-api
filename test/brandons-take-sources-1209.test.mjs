// test/brandons-take-sources-1209.test.mjs - Brandon's Take, round 3 (e2e click test on dev, 9 Dec 2026).
//
//   D-ARION-TAKE-FINAL-STRIPS-SOURCES  the first draft of "why cats purr" named four real studies under "## Sources"
//     (Herbst 2023, Lyons 2006, McComb 2009, Frazer Sissom 1991); the final draft dropped every one and said "No specific
//     institution or research paper is cited here", because the final prompt allowed only SOURCES YOU MAY CITE (empty
//     for a plan row). Spec: Part 1 cites only sources the research opened, so the first draft's sources are passed in
//     as "the sources you were given", kept exactly, none added; with none, the review notes say so.
//   Minor: the first draft showed the bare topic ("why cats purr") as its title; the spec's form is
//     "Topic: What the Evidence Actually Shows".
//
// Each test is red on review/1117 (run against `git archive review/1117`; recorded in the commit).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildUserTurn, draftContentUnit } from '../lib/contentAgent/drafting.js';
import { withGivenSources } from '../lib/contentPlan/writer.js';
import { inventedFact } from '../lib/jobChecks.js';
import { publicItem } from '../lib/contentPlan/store.js';
import { RunCostBreaker } from '../lib/contentAgent/costBreaker.js';

const T = 'a1111111-1111-4111-8111-111111111111';
const TAKE = "Brandon's Take";

// The dev e2e first draft's research part and Sources list, as written (9 Dec 2026).
const SOURCES = [
  'Herbst, C.T., et al. (2023). "Cats domesticus vocal fold pads enable low-frequency purring." Current Biology.',
  'Lyons, L.A. (2006). Interviews and research summaries on purr frequency and tissue healing, University of California, Davis.',
  'McComb, K., Taylor, A.M., Wilson, C., Charlton, B.D. (2009). "The cry embedded within the purr." Current Biology.',
  'Frazer Sissom, D.E., Rice, D.A., Peters, G. (1991). "How cats purr." Journal of Zoology.',
];
const FIRST = [
  "Cats purr when they're happy. They also purr when they're hurt.",
  '',
  '## How the purr is made',
  '',
  'A 2023 study from the University of Vienna found pads in the vocal folds that let a cat purr with little effort.',
  'A team at the University of Sussex found a cry hidden inside the purr that people find hard to ignore (McComb et al., 2009).',
  '',
  '## Sources',
  '',
  ...SOURCES.map((s) => `- ${s}`),
].join('\n');
const NO_SOURCES_FIRST = "Cats purr when they're happy. They also purr when they're hurt.\n\n## How the purr is made\n\nThe purr comes from the voice box.";

const ANSWERED = [{ q: 'Has your cat ever purred at the vet?', a: 'Yes, every time, and it fooled me.' }];
const PLAN = (firstDraft) => ({ label: TAKE, topic: 'why cats purr', ownerInput: true, firstDraft, questions: ANSWERED, notes: '' });
const BRIEF = { whatWeSell: ['Analytics'], approvedOffers: [], approvedProof: [] };

test('F1 the final prompt carries the first draft\'s sources as the sources you were given: kept exactly, none added', () => {
  const turn = buildUserTurn({ topic: { keyword: 'why cats purr' }, brief: BRIEF, plan: PLAN(FIRST) });
  assert.match(turn, /THE SOURCES YOU WERE GIVEN/);
  assert.match(turn, /Keep every one exactly as written/);
  assert.match(turn, /Add no other source/);
  for (const s of SOURCES) assert.ok(turn.includes(`- ${s}`), `given as written: ${s}`);
  for (const s of ['University of Vienna', 'University of Sussex']) assert.ok(turn.includes(`- ${s}`), `named in Part 1: ${s}`);
  const cite = turn.split('\n').find((l) => l.startsWith('SOURCES YOU MAY CITE:'));
  assert.doesNotMatch(cite, /none - name no university/, 'the first draft\'s sources may be cited');
  assert.match(cite, /McComb/);
  assert.doesNotMatch(turn, /keep a source only when it is in SOURCES YOU MAY CITE/, 'the old line that stripped them is gone when sources were given');
});

test('F2 the source checks allow a sentence that cites a given source, and still hold one that names another', () => {
  const ctx = withGivenSources({ approvedProof: [], sources: [] }, FIRST);
  const cited = 'A team at the University of Sussex found a cry hidden inside the purr (McComb et al., 2009).';
  assert.equal(inventedFact(cited, ctx), null, 'a given source is allowed');
  assert.equal(inventedFact('Pads in the vocal folds were described in Current Biology by researchers at the University of Vienna.', ctx), null);
  assert.ok(inventedFact(cited, { approvedProof: [], sources: [] }), 'without the given sources the same sentence is held');
  assert.ok(inventedFact('Researchers at the University of Oxford found purring heals bones.', ctx), 'a source the research never opened is held');
  assert.equal(withGivenSources({ sources: ['x'] }, NO_SOURCES_FIRST).sources.length, 1, 'no sources given: the context is unchanged');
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
const DRAFT = JSON.stringify({
  title: 'Why Cats Purr: What the Evidence Actually Shows', meta_description: 'Why cats purr, plainly.', url_slug: 'why-cats-purr',
  body_markdown: "Why cats purr is a fair question. Cats purr when they're happy. They also purr when they're hurt.\n\n## Brandon's Take\n\nMy cat purrs at the vet every time, and it fooled me.",
  cover_image_prompt: 'x', confidence_note: '',
});

test('F3 a first draft whose research named no source: the review notes say "No sources were verified. Add them before publishing."', async () => {
  const run = (firstDraft) => draftContentUnit({
    pool: fakePool(), tenantId: T, topic: { keyword: 'why cats purr' }, breaker: new RunCostBreaker(), contentType: 'blog_post', layers: LAYERS,
    plan: PLAN(firstDraft),
    callImpl: async () => ({ inputTokens: 10, outputTokens: 10, imageCount: 0, data: { text: DRAFT } }),
  });
  const none = await run(NO_SOURCES_FIRST);
  assert.match(String(none.draft.confidence_note || ''), /No sources were verified\. Add them before publishing\./);
  assert.doesNotMatch(none.draft.body_markdown, /No sources were verified/, 'a review note, never the post');
  const some = await run(FIRST);
  assert.doesNotMatch(String(some.draft.confidence_note || ''), /No sources were verified/);
});

test('F4 a Take\'s first draft is titled in the spec\'s form; other rows keep their topic', () => {
  const row = { item_id: 'C3', status: 'questions', label: TAKE, topic: 'why cats purr', questions_json: '[]' };
  assert.equal(publicItem(row).draft_title, 'Why Cats Purr: What the Evidence Actually Shows');
  assert.equal(publicItem({ ...row, label: 'Brandon’s Take', topic: 'Do cats purr when hurt?' }).draft_title, 'Do Cats Purr When Hurt: What the Evidence Actually Shows');
  assert.equal(publicItem({ ...row, label: 'Lawn tips' }).draft_title, undefined, 'not a series: the Portal shows the topic, as before');
  assert.equal(publicItem({ ...row, status: 'drafted', draft_title: 'Final title', draft_body: 'x' }).draft_title, 'Final title', 'the written draft keeps its own title');
});
