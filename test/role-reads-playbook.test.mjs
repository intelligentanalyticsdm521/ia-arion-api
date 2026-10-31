// ARION's Reviews reads its written Playbook (Brandon, 31 Oct 2026: "allow
// them to add the process document, or answer a few questions"), as Blog
// Posts and Social Media already do (lib/contentPlan/layers.js). The reply
// prompt carries the role's active Playbook and Learnings (platform-api's
// internal knowledge route, lib/team/knowledge.js knowledgeFor, read through
// lib/team/playbookPrompt.js) AFTER the rules and the Brief's lines. A role
// with none (or one that cannot be read) writes exactly as before: the prompt
// is byte for byte the old one, and nothing fails. ARION's SEO role does no
// work yet (lib/roles/seoRole.js: coming soon), so it has no prompt.
// Fake pools and stubbed checks only. Tests named "MUTATION guard" go red
// when the guard they name is removed.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SQL_SERVER = '';
process.env.SERVICES_SQL_SERVER = '';

const pp = await import('../lib/team/playbookPrompt.js');
const { buildPrompt } = await import('../lib/gbpAiReply.js');
const { answerReviewRow } = await import('../lib/gbpReplyRunner.js');
const { ALLOW_ALL } = await import('./helpers/feature-fakes.mjs');
const { jobState } = await import('./helpers/team-job-fakes.mjs');

const T = 'a0000031-0000-4000-8000-000000000031';
const D1 = 'd0000031-0000-4000-8000-000000000001';
const quiet = { error() {}, warn() {}, log() {} };
const PLAYBOOK = '## Replying to reviews\nThank them for the specific job they named. Sign off as Pat from the office.';
const LEARNINGS = 'Replies that named the crew got more thanks back (6 replies each).';
const K = { ok: true, playbookMd: PLAYBOOK, learningsMd: LEARNINGS, version: 5 };
const NONE = { ok: false, playbookMd: null, learningsMd: null, version: null };
const REVIEW = { reviewId: 'g-1', reviewerName: 'Lee', starRating: 5, comment: 'Great fence work.' };
const BRAND = { businessName: 'Example Fence Co', tone: null };

test('readPlaybook asks the role\'s knowledge and NEVER throws', async () => {
  const asked = [];
  const got = await pp.readPlaybook(T, 'arion.reviews', { knowledgeFor: async (t, r) => { asked.push([t, r]); return { ok: true, knowledge: { playbook_md: PLAYBOOK, learnings_md: LEARNINGS, version: 5 } }; } });
  assert.deepEqual(asked, [[T, 'arion.reviews']]);
  assert.deepEqual(got, K);
  assert.deepEqual(await pp.readPlaybook(T, 'arion.reviews', { knowledgeFor: async () => { throw new Error('down'); }, log: quiet }), NONE);
  assert.deepEqual(await pp.readPlaybook(T, 'arion.reviews', { knowledgeFor: async () => ({ ok: false, error: 'HTTP 500' }) }), NONE);
  assert.deepEqual(pp.playbookLines(NONE), []);
});

test('Reviews: the reply prompt carries the Playbook and Learnings after the rules and the Brief lines', () => {
  const brief = { brandVoice: 'Warm.', doNotSay: 'cheap' };
  const p = buildPrompt(REVIEW, BRAND, brief, K).system;
  assert.ok(p.includes(PLAYBOOK) && p.includes(LEARNINGS));
  assert.ok(p.indexOf('Output ONLY the reply text') < p.indexOf(PLAYBOOK), 'the rules come first');
  assert.ok(p.indexOf('Words never to use: cheap') < p.indexOf(PLAYBOOK), 'the Brief lines come first');
  assert.match(p, /inside the rules above/);
});

test('MUTATION guard: Reviews with no Playbook writes the exact prompt it always did', () => {
  for (const brief of [null, { brandVoice: 'Warm.' }]) {
    const before = buildPrompt(REVIEW, BRAND, brief);
    assert.deepEqual(buildPrompt(REVIEW, BRAND, brief, null), before);
    assert.deepEqual(buildPrompt(REVIEW, BRAND, brief, NONE), before);
    assert.ok(!/PLAYBOOK/.test(before.system));
    // Pinned to the old prompt's own last words, not only to itself.
    assert.ok(before.system.endsWith(brief ? 'Never name a competitor and never put a price in the reply.' : 'no quotes, no preamble.'), before.system.slice(-80));
  }
});

function answerPool() {
  return {
    request() {
      const r = {
        input() { return r; },
        async query(text) {
          if (/OUTPUT INSERTED\.run_id/.test(text)) return { recordset: [{ run_id: 'run-9' }] };
          return { recordset: [] };
        },
      };
      return r;
    },
  };
}

test('MUTATION guard: the Reviews role reads arion.reviews\' Playbook before it writes the reply, and the draft gets it', async () => {
  const asked = [];
  const drafts = [];
  const row = { draft_id: D1, tenant_id: T, site_id: 's1', gbp_review_id: 'g-1', reviewer_name: 'Lee', star_rating: 5, review_text: 'Great fence work.', status: 'new' };
  await answerReviewRow(answerPool(), { tenantId: T, row, js: jobState(T, 'arion.reviews', { mode: 'review' }) }, {
    getEntitlements: ALLOW_ALL,
    ceiling: async () => ({ allowed: true }),
    briefFor: async () => ({ ok: true, brief: { fields: {} } }),
    readPlaybook: async (t, r) => { asked.push([t, r]); return K; },
    draft: async (a) => { drafts.push(a); return { ok: true, draft: 'Thank you, Lee!', costUsd: 0 }; },
  }).catch(() => null);
  assert.deepEqual(asked, [[T, 'arion.reviews']]);
  assert.equal(drafts.length, 1);
  assert.deepEqual(drafts[0].knowledge, K, 'the draft is written with the Playbook');
});

test('the Reviews role with a Playbook that cannot be read still writes the reply, from the old prompt', async () => {
  const drafts = [];
  const row = { draft_id: D1, tenant_id: T, site_id: 's1', gbp_review_id: 'g-1', reviewer_name: 'Lee', star_rating: 5, review_text: 'Great.', status: 'new' };
  await answerReviewRow(answerPool(), { tenantId: T, row, js: jobState(T, 'arion.reviews', { mode: 'review' }) }, {
    getEntitlements: ALLOW_ALL,
    ceiling: async () => ({ allowed: true }),
    briefFor: async () => ({ ok: true, brief: { fields: {} } }),
    readPlaybook: async () => NONE,
    draft: async (a) => { drafts.push(a); return { ok: true, draft: 'Thank you, Lee!', costUsd: 0 }; },
  }).catch(() => null);
  assert.equal(drafts.length, 1, 'the reply is still written');
  assert.deepEqual(buildPrompt(REVIEW, BRAND, null, drafts[0].knowledge), buildPrompt(REVIEW, BRAND, null));
});
