// 9 Dec 2026 - Codex r8 agent-output defects (ARION side).
//  3. The writer made research and business-practice claims it cannot source, plus a "free spring yard check" offer, and the
//     checks held its own draft. Its own rewrite loop now runs on the same no_invented_proof and offers checks, and anything the
//     model cannot put right is taken out, so a fresh draft is never held for words the writer could remove.
//  1/2. Saving an edit on a held draft answers with what the re-check found (held or cleared, the exact words).
// Pure + fake model only (no database, no network).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { fixDraft, findProblems, FIX_ROUNDS, FIXABLE_CHECKS } from '../lib/contentAgent/publicWords.js';
import { buildSystemPrefix } from '../lib/contentAgent/drafting.js';
import { recheckOf } from '../routes/arion/contentAgentEdit.js';
import { checkContext } from '../lib/jobChecks.js';

const brief = { fields: {} }; // no offers allowed, no proof allowed, no sources
const ctx = checkContext(brief, { shippedFeatures: [] });
const CLAIMS = [
  'Research from North Dakota State University shows that deep, infrequent watering builds stronger roots.',
  'This past season we noticed the dry stretch in July hit south-facing yards first, so we moved customers to a twice-a-week schedule.',
  'Book a free spring yard check and see for yourself.',
];
const draft = () => ({
  title: 'Lawn Science Update: What Changed Since June for Bismarck Lawns',
  meta_description: 'A short look at how lawns held up this summer and what to do next.',
  body_markdown: `## What we learned\n\n${CLAIMS[0]} ${CLAIMS[1]}\n\nWater early in the morning and keep the mower blade sharp.\n\n${CLAIMS[2]}`,
});
const opts = { contentType: 'blog_post', brief, checkNames: ['no_invented_proof', 'offers_from_brief_only'], checkCtx: ctx, escalationCtx: {} };
const answerWith = (fn) => async ({ userTurn }) => JSON.stringify({ items: [...userTurn.matchAll(/SENTENCE (\d+)\nPROBLEM: ([^\n]*)\nTEXT: ([^\n]*)/g)].map((m) => ({ id: Number(m[1]), text: fn(m[3], m[2]) })) });

test('the claims a lawn-care blog writer made are all found, and every one is fixable by the writer', () => {
  const problems = findProblems(draft(), opts);
  assert.ok(problems.some((p) => /North Dakota State/i.test(p.sentence)), JSON.stringify(problems.map((p) => p.sentence)));
  assert.ok(problems.some((p) => /we moved customers|we noticed/i.test(p.sentence)));
  assert.ok(problems.some((p) => /free spring yard check/i.test(p.sentence)));
  assert.ok(problems.every((p) => p.fixable), 'a claim the writer made is the writer\'s to remove: ' + JSON.stringify(problems.map((p) => [p.rule, p.fixable])));
  assert.ok(FIXABLE_CHECKS.includes('no_invented_proof'));
});

test('a fake model that returns plain advice leaves nothing to hold', async () => {
  const out = await fixDraft(draft(), { ...opts, callModel: answerWith(() => 'A good rule is to water deeply and not often.') });
  assert.equal(out.remaining.length, 0, JSON.stringify(out.remaining));
  assert.ok(!/North Dakota|free spring|we moved/i.test(out.draft.body_markdown));
});

test('a model that answers with another claim on the first try is asked again (the rewrite loop), and the draft comes out clean', async () => {
  let calls = 0;
  const out = await fixDraft(draft(), { ...opts, callModel: async (a) => { calls += 1; return answerWith((t) => (calls === 1 ? 'Studies show that mowing high helps every lawn.' : 'Mowing high helps most lawns.'))(a); } });
  assert.ok(calls >= 2, `asked ${calls} time(s)`);
  assert.equal(out.remaining.length, 0, JSON.stringify(out.remaining));
  assert.ok(!/Studies show/i.test(out.draft.body_markdown));
});

test('a model that never stops making claims, or fails, does not leave the draft held: the sentences go', async () => {
  let calls = 0;
  const stubborn = await fixDraft(draft(), { ...opts, callModel: async (a) => { calls += 1; return answerWith(() => 'Research from Iowa State University shows this works.')(a); } });
  assert.ok(calls <= FIX_ROUNDS, `${calls} rounds, at most ${FIX_ROUNDS}`);
  assert.equal(stubborn.remaining.length, 0, JSON.stringify(stubborn.remaining));
  assert.ok(stubborn.dropped.length > 0, 'the writer took them out itself');
  assert.match(stubborn.draft.body_markdown, /Water early in the morning/, 'what was fine stays');
  const broken = await fixDraft(draft(), { ...opts, callModel: async () => { throw new Error('model down'); } });
  assert.equal(broken.remaining.length, 0, JSON.stringify(broken.remaining));
  assert.equal(broken.failed, true);
});

test('a title is never emptied: a claim in the only text of a field is left for a person, not blanked', async () => {
  const d = { title: 'Research shows lawns love it', meta_description: '', body_markdown: 'Water deeply.' };
  const out = await fixDraft(d, { ...opts, callModel: answerWith(() => '') });
  assert.ok(out.draft.title.trim().length > 0);
});

test('the writer\'s own prompt tells it not to frame a post as research or offer a free thing', () => {
  const prompt = buildSystemPrefix({ brandVoice: null, contentType: 'blog_post', brief });
  assert.match(prompt, /Science Update/);
  assert.match(prompt, /APPROVED OFFERS/);
});

test('an edit on a held draft answers with the re-check: still held names the words, cleared says nothing trips', () => {
  const held = { decide: { approve: { edits_required: true } }, held_words: 'Held before it went out. In the post, "we moved customers to a new schedule": it states a fact the business cannot back.' };
  assert.deepEqual(recheckOf(held), { held: true, words: held.held_words });
  assert.deepEqual(recheckOf({ decide: { approve: { label: 'Approve' } }, held_words: 'Waiting for your OK.' }), { held: false, words: null });
  assert.deepEqual(recheckOf(null), { held: false, words: null });
  const src = fs.readFileSync(new URL('../routes/arion/contentAgentEdit.js', import.meta.url), 'utf8');
  assert.match(src, /recheck: recheckOf\(row\)/);
});

test("'sneaking up on us' is a season, not an offer; 'your first mow is on us' still is (the Codex r8 SPARK hold, same pattern here)", async () => {
  const { runChecks } = await import('../lib/jobChecks.js');
  const fired = (t) => runChecks(t, ['offers_from_brief_only'], { approvedOffers: [] }).fired.length;
  assert.equal(fired('Fall is sneaking up on us again, so book your cleanup.'), 0);
  assert.equal(fired('Your first mow is on us.'), 1);
});
