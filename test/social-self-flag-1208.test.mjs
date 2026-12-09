// 8 Dec 2026 - the writer must not save what its own checks hold, and the owner's fix must take.
// Brandon: "you wrote this so the fact that it's flagged by you/IDA is a problem" and "I re-worded it and it
// wouldn't take the fix". Pure + fake pool tests only (no database, no network).
import test from 'node:test';
import assert from 'node:assert/strict';

import { publicParts, findProblems, problemWords, problemFlags, fixDraft, sentenceOf } from '../lib/contentAgent/publicWords.js';
import { applyPublishGuard } from '../lib/contentAgent/runner.js';
import { approveOutput, flagsRecheckable } from '../lib/contentAgent/decisions.js';
import { recheckHeld } from '../lib/contentAgent/heldRecheck.js';
import { handoffSocial } from '../lib/contentAgent/socialHandoff.js';
import { checkEscalation } from '../lib/contentAgent/guardrails.js';
import { checkKeywordPlacement, keywordPresent, buildSystemPrefix } from '../lib/contentAgent/drafting.js';
import { checkContext } from '../lib/jobChecks.js';
import { guardrailContext, checkContent, onlyWording } from '../lib/team/guardrails.js';

const T = 'a0000001-0000-0000-0000-000000000001';
const BRIEF = { fields: {} };
const CTX = checkContext(BRIEF, { shippedFeatures: [] });

const CAPS_CLEAN = {
  linkedin: "Make sure you're not losing them and it's more common than you think: too many fields.",
  facebook: 'Too many form fields cost you leads. Keep it short.',
  instagram: 'Shorter forms win more leads.',
};

function recordingPool(answer) {
  const statements = [];
  return {
    statements,
    request() {
      const inputs = {};
      const req = {
        input(n, _t, v) { inputs[n] = v; return req; },
        async query(text) {
          statements.push({ text, inputs: { ...inputs } });
          const got = answer?.(text, inputs);
          if (got) return { recordset: got };
          if (/@@ROWCOUNT AS affected/.test(text)) return { recordset: [{ affected: 1 }] };
          return { recordset: [] };
        },
      };
      return req;
    },
  };
}
const socialRow = (over = {}) => ({
  output_id: 'o1', content_type: 'social_post', job_key: 'arion.social', title: 'Forms',
  body_markdown: "...it's often where sites fail worst: too many fields...", meta_description: null,
  review_status: 'escalated', captions_json: JSON.stringify(CAPS_CLEAN),
  decision_rule_flags_json: JSON.stringify([{ rule: 'guardrail:no_negative_wording', detail: 'Held before it went out: This uses negative wording ("worst").', evidence: 'worst' }]),
  ...over,
});
const poolFor = (r) => recordingPool((text) => (/SELECT output_id, content_type, job_key/.test(text) ? [r] : null));
const briefFor = async () => ({ ok: true, brief: BRIEF });
const approve = (r, extra = {}) => approveOutput(poolFor(r), {
  tenantId: T, outputId: 'o1', actor: 'Brandon', signal: async () => {}, previewReady: async () => true,
  briefFor, loadCheckCtx: async () => CTX, ...extra,
});

/* ── B: the owner's fix takes ─────────────────────────────────────────── */

test('B: a social post held for a word that is only in its body text approves: the checks read the captions', async () => {
  const out = await approve(socialRow());
  assert.equal(out.review_status, 'approved');
});

test('B: the held social post whose caption still has the word names the caption and the word, and Approve stays blocked', async () => {
  const r = socialRow({ captions_json: JSON.stringify({ ...CAPS_CLEAN, linkedin: 'This is where sites fail worst.' }) });
  await assert.rejects(() => approve(r), (e) => e.code === 'GUARDRAIL' && /LinkedIn caption/.test(e.message) && /worst/.test(e.message) && e.wording_only === true);
});

test('B: "Approve anyway" passes held WORDING on a social post and says so in the note', async () => {
  const r = socialRow({ captions_json: JSON.stringify({ ...CAPS_CLEAN, linkedin: 'This is where sites fail worst.' }) });
  const pool = poolFor(r);
  const out = await approveOutput(pool, { tenantId: T, outputId: 'o1', actor: 'B', signal: async () => {}, previewReady: async () => true, briefFor, loadCheckCtx: async () => CTX, approveAnyway: true });
  assert.equal(out.review_status, 'approved');
  const upd = pool.statements.find((s) => /UPDATE arion\.content_agent_output/.test(s.text) && 'note' in s.inputs);
  assert.match(upd.inputs.note, /approved the wording/);
});

test('B: "Approve anyway" never passes a factual rule (a price)', async () => {
  const r = socialRow({ captions_json: JSON.stringify({ ...CAPS_CLEAN, facebook: 'Only $49 a visit.' }), decision_rule_flags_json: '[]', review_status: 'pending' });
  await assert.rejects(() => approve(r, { approveAnyway: true }), (e) => e.code === 'GUARDRAIL' && e.wording_only === false);
});

test('B: a hold that cannot be re-run (a founder rule) still needs a change first', async () => {
  const r = socialRow({ decision_rule_flags_json: JSON.stringify([{ rule: 'governance:x' }]) });
  await assert.rejects(() => approve(r), (e) => e.code === 'ESCALATED');
  assert.equal(flagsRecheckable([{ rule: 'guardrail:on_brand' }, { rule: 'check:no_price' }]), true);
  assert.equal(flagsRecheckable([{ rule: 'governance:x' }]), false);
});

test('B: the hand-off checks the captions too, not the body text nobody sees', async () => {
  const seen = [];
  const r = socialRow({ review_status: 'approved', scheduled_social_post_id: null, featured_image_uri: null, review_note: null });
  const pool = recordingPool((t) => (/SELECT output_id, content_type, review_status/.test(t) ? [r] : null));
  await handoffSocial(pool, {
    tenantId: T, outputId: 'o1', scheduledFor: new Date(Date.now() + 3.6e6).toISOString(), approvedBy: 'B',
    previewReady: async () => true, reelColumnsOf: async () => '', env: {},
    guard: async ({ content }) => { seen.push(content.body); return { ok: true }; },
    briefFor,
  });
  assert.equal(seen.length, 3);
  assert.ok(seen.every((t) => !/worst/.test(t)));
});

test('B: a held draft is checked again when it is opened: the clean captions clear the hold', async () => {
  const pool = poolFor(socialRow());
  const r = await recheckHeld(pool, { tenantId: T, row: socialRow(), brief: BRIEF });
  assert.deepEqual({ changed: r.changed, cleared: r.cleared }, { changed: true, cleared: true });
  const upd = pool.statements.at(-1).text;
  assert.match(upd, /review_status = 'pending'/);
  assert.match(upd, /decision_rule_flags_json = '\[\]'/);
});

test('B: a held draft whose words still fail is rewritten to name the sentence, and stays held', async () => {
  const row = socialRow({ captions_json: JSON.stringify({ ...CAPS_CLEAN, linkedin: 'Fresh tips. This is where sites fail worst.' }) });
  const pool = poolFor(row);
  const r = await recheckHeld(pool, { tenantId: T, row, brief: BRIEF });
  assert.equal(r.cleared, false);
  assert.match(r.flags[0].detail, /LinkedIn caption/);
  assert.match(r.flags[0].detail, /This is where sites fail worst/);
  assert.equal(r.flags[0].kind, 'wording');
});

test('B: a held draft with a flag it cannot re-run is left alone', async () => {
  const row = socialRow({ decision_rule_flags_json: JSON.stringify([{ rule: 'governance:x' }]) });
  assert.equal((await recheckHeld(poolFor(row), { tenantId: T, row, brief: BRIEF })).changed, false);
});

/* ── what is published is what is read ────────────────────────────────── */

test('a social post publishes its captions; the body text counts only for a network with no caption', () => {
  const all = publicParts({ contentType: 'social_post', body: 'working text', captions: CAPS_CLEAN });
  assert.deepEqual(all.map((p) => p.field), ['caption_facebook', 'caption_instagram', 'caption_linkedin']);
  const some = publicParts({ contentType: 'social_post', body: 'working text', captions: { linkedin: 'x' } });
  assert.ok(some.some((p) => p.field === 'body_markdown'));
  const reel = publicParts({ contentType: 'social_reel', body: 'b', captions: CAPS_CLEAN, screens: ['one', 'two'] });
  assert.equal(reel.filter((p) => p.field.startsWith('screen_')).length, 2);
});

test('the runner hold on a social draft reads the captions and names caption and sentence', () => {
  const clean = applyPublishGuard({ draft: { body_markdown: 'fail worst', caption_linkedin: 'Fine words.', caption_facebook: 'Fine.', caption_instagram: 'Fine.' }, guardrails: { flags: [] } }, BRIEF, 'social_post');
  assert.equal(clean.escalated, undefined);
  const held = applyPublishGuard({ draft: { body_markdown: 'ok', caption_linkedin: 'Our rivals are the worst. Call us.', caption_facebook: 'Fine.', caption_instagram: 'Fine.' }, guardrails: { flags: [] } }, BRIEF, 'social_post');
  assert.equal(held.escalated, true);
  assert.match(held.guardrails.flags[0].detail, /LinkedIn caption, "Our rivals are the worst\."/);
});

/* ── A: the writer fixes its own mistakes before saving ───────────────── */

const fakeModel = (replies, calls = []) => async (args) => { calls.push(args); return JSON.stringify({ items: replies(args) }); };

test('A: negative wording in a caption is rewritten once, with the rule named, and re-checked clean', async () => {
  const calls = [];
  const draft = { title: 't', body_markdown: 'b', caption_linkedin: 'Fresh tips. This is where sites fail worst.', caption_facebook: 'Fine.', caption_instagram: 'Fine.' };
  const out = await fixDraft(draft, {
    contentType: 'social_post', brief: BRIEF, checkNames: [], checkCtx: CTX,
    callModel: fakeModel(() => [{ id: 1, text: 'This is where sites lose the most leads.' }], calls),
  });
  assert.equal(calls.length, 1);
  assert.match(calls[0].userTurn, /negative wording/);
  assert.match(calls[0].userTurn, /fail worst/);
  assert.equal(out.remaining.length, 0);
  assert.equal(out.draft.caption_linkedin, 'Fresh tips. This is where sites lose the most leads.');
  assert.equal(out.draft.caption_facebook, 'Fine.');
});

test('A: a blog sentence with an offer that is not allowed is rewritten, only that sentence, and the allowed offers are in the rewrite prompt', async () => {
  const calls = [];
  // 9 Dec: the offending sentence is a real offer; "no discount language needed" is a negation and stays (next test).
  const body = '## Plan first\n\nSegment your list. Reply this week for a discount on your first send. Then send.';
  const draft = { title: 'Launch an email campaign', meta_description: 'How to launch.', body_markdown: body };
  const out = await fixDraft(draft, {
    contentType: 'blog_post', brief: BRIEF, checkNames: ['offers_from_brief_only', 'no_price'], checkCtx: { ...CTX, approvedOffers: ['Free 15-minute consult'] },
    escalationCtx: {},
    callModel: fakeModel(() => [{ id: 1, text: 'Reply with a question.' }], calls),
  });
  assert.equal(calls.length, 1);
  assert.match(calls[0].userTurn, /ALLOWED OFFERS[^\n]*Free 15-minute consult/);
  assert.match(calls[0].userTurn, /allowed offers/);
  assert.equal(out.remaining.length, 0);
  assert.equal(out.draft.body_markdown, '## Plan first\n\nSegment your list. Reply with a question. Then send.');
});

test('A: a sentence that only says no discount is needed is not an offer and is not rewritten', async () => {
  const calls = [];
  const body = '## Plan first\n\nSegment your list. Reply with a question, no discount language needed to be useful. Then send.';
  const out = await fixDraft({ title: 'Launch an email campaign', meta_description: 'How to launch.', body_markdown: body }, {
    contentType: 'blog_post', brief: BRIEF, checkNames: ['offers_from_brief_only', 'no_price'], checkCtx: { ...CTX, approvedOffers: ['Free 15-minute consult'] },
    escalationCtx: {}, callModel: fakeModel(() => [{ id: 1, text: 'x' }], calls),
  });
  assert.equal(calls.length, 0);
  assert.equal(out.draft.body_markdown, body);
});

test('A: the disclaimer "This isn\'t legal advice" is not regulated advice', () => {
  assert.equal(checkEscalation("This isn't legal advice specific to your situation.").escalate, false);
  assert.equal(checkEscalation('We give legal advice on contracts.').escalate, true);
});

test('A: a price, a competitor and a promised rank are rewritable; a customer detail and invented proof are not', async () => {
  const brief = { fields: { competitors: { set: true, value: ['Acme Rival'] } } };
  const draft = { title: 't', body_markdown: 'We cost $49 a visit. Better than Acme Rival. We will get you #1 on Google. Jane Smith, a customer, paid us $300.' };
  const found = findProblems(draft, { contentType: 'blog_post', brief, checkNames: ['no_price', 'no_competitor_names', 'no_ranking_promise', 'customers_are_confidential', 'no_invented_proof'], checkCtx: checkContext(brief, {}) });
  // One finding per sentence (the same sentence is not rewritten twice), each rewritable.
  const bySentence = Object.fromEntries(found.map((p) => [p.sentence, p.fixable]));
  assert.equal(bySentence['We cost $49 a visit.'], true);
  assert.equal(bySentence['Better than Acme Rival.'], true);
  assert.equal(bySentence['We will get you #1 on Google.'], true);
  // A customer's name and what they paid is never rewritten: only a person decides that.
  const conf = found.find((p) => p.rule === 'check:customers_are_confidential');
  assert.ok(!conf || conf.fixable === false);
});

test('A: when the rewrite does not fix it, the hold names the exact sentence and the rule', async () => {
  const draft = { title: 't', body_markdown: 'Intro.', caption_linkedin: 'Our rivals are the worst.', caption_facebook: 'Fine.', caption_instagram: 'Fine.' };
  const out = await fixDraft(draft, {
    contentType: 'social_post', brief: BRIEF, checkNames: [], checkCtx: CTX,
    callModel: fakeModel(() => [{ id: 1, text: 'Our rivals are the worst, honestly.' }]),
  });
  assert.equal(out.remaining.length, 1);
  const words = problemWords(out.remaining);
  assert.match(words, /LinkedIn caption/);
  assert.match(words, /Our rivals are the worst, honestly\./);
  assert.match(words, /negative wording/);
  assert.equal(problemFlags(out.remaining)[0].kind, 'wording');
});

test('A: a rewrite that fails (bad answer) leaves the draft as written and held, never lost', async () => {
  const draft = { title: 't', body_markdown: 'Intro.', caption_linkedin: 'A worst case.', caption_facebook: 'F.', caption_instagram: 'I.' };
  const out = await fixDraft(draft, { contentType: 'social_post', brief: BRIEF, checkCtx: CTX, callModel: async () => 'not json' });
  assert.equal(out.failed, true);
  assert.equal(out.draft.caption_linkedin, 'A worst case.');
  assert.equal(out.remaining.length, 1);
});

test('A: a clean draft makes no model call', async () => {
  let n = 0;
  const out = await fixDraft({ title: 't', body_markdown: 'Fine.', caption_linkedin: 'Fine.', caption_facebook: 'Fine.', caption_instagram: 'Fine.' }, { contentType: 'social_post', brief: BRIEF, checkCtx: CTX, callModel: async () => { n += 1; return '{}'; } });
  assert.equal(n, 0);
  assert.equal(out.remaining.length, 0);
});

test('A: the writer prompt carries the wording rules and the offers rule', () => {
  const sys = buildSystemPrefix({ brandVoice: 'direct', contentType: 'blog_post' });
  assert.match(sys, /WORDING RULES/);
  assert.match(sys, /worst/);
  assert.match(sys, /APPROVED OFFERS/);
});

test('the guardrail library marks which rules are wording and which a rewrite can fix', () => {
  const ctx = guardrailContext({ fields: {} }, { audience: 'public' });
  const neg = checkContent('Our worst year.', ctx).hits[0];
  assert.deepEqual([neg.kind, neg.fixable, neg.flagged], ['wording', true, 'worst']);
  const price = checkContent('Only $49 a visit.', ctx).hits[0];
  assert.deepEqual([price.kind, price.fixable], ['factual', true]);
  const proof = checkContent('Rated 5 stars by 200 customers.', guardrailContext({ fields: {} }, {})).hits.find((h) => h.rule === 'no_forbidden_claims');
  if (proof) assert.equal(proof.fixable, false);
  assert.equal(onlyWording([neg]), true);
  assert.equal(onlyWording([neg, price]), false);
});

/* ── keywords: natural variants, never stilted copy ───────────────────── */

test('the keyword counts in any natural word order or form; the exact phrase is not forced', () => {
  assert.equal(keywordPresent('Launching an email marketing campaign: where to start', 'launch email marketing campaign'), true);
  assert.equal(keywordPresent('Your campaigns for email marketing, launched', 'launch email marketing campaign'), true);
  assert.equal(keywordPresent('How to design a website', 'launch email marketing campaign'), false);
  const draft = {
    title: 'How to Launch an Email Marketing Campaign',
    meta_description: 'Launching your first email marketing campaign, step by step.',
    body_markdown: `If you are about to launch an email campaign for marketing, start with your list. ${'word '.repeat(40)}\n\n## Launching your first email marketing campaign\n\nText.`,
  };
  assert.equal(checkKeywordPlacement(draft, 'launch email marketing campaign').ok, true);
  assert.equal(checkKeywordPlacement({ ...draft, meta_description: 'A guide.' }, 'launch email marketing campaign').ok, false);
  assert.match(buildSystemPrefix({ brandVoice: null, contentType: 'blog_post' }), /NEVER force the exact/);
});

/* ── invented facts: no unsourced research, no invented "we did" claims ── */

import { inventedFact, runChecks } from '../lib/jobChecks.js';

test('an invented first-person practice claim and an unsourced institution are caught; a sourced one and the business name are not', () => {
  const none = { approvedProof: [], sources: [], publicNames: ['Intelligent Analytics'] };
  assert.ok(inventedFact('This year we moved customers to two deep waterings a week.', none));
  assert.ok(inventedFact('NDSU and Kansas State guidance says to water less.', none));
  assert.ok(inventedFact('Recent research shows tall fescue likes cold.', none));
  assert.equal(inventedFact('Intelligent Analytics helps you water less.', none), null);
  assert.equal(inventedFact('NDSU Extension says to water less.', { ...none, sources: ['NDSU Extension'] }), null);
  assert.equal(inventedFact('We moved customers to two deep waterings a week.', { ...none, approvedProof: ['we moved customers to two deep waterings a week'] }), null);
  const fired = runChecks('We moved customers to two waterings.', ['no_invented_proof'], none).fired[0];
  assert.equal(fired.fixable, true);
  assert.ok(fired.matched);
});

test('A: the writer rewrites an invented practice claim and an unsourced institution into general advice (one call), then it is clean', async () => {
  const calls = [];
  const body = 'Water deeply. NDSU and Kansas State guidance says to water less in autumn. We moved customers to two deep waterings a week. Mow high.';
  const out = await fixDraft({ title: 'Lawn update', meta_description: 'Tips.', body_markdown: body }, {
    contentType: 'blog_post', brief: BRIEF, checkNames: ['no_invented_proof'], checkCtx: { ...CTX, sources: [] },
    callModel: fakeModel((args) => { calls.push(args); return [{ id: 1, text: 'A good rule is to water less in autumn.' }, { id: 2, text: 'A good rule is two deep waterings a week.' }]; }),
  });
  assert.equal(calls.length, 1);
  assert.match(calls[0].userTurn, /general advice/);
  assert.equal(out.remaining.length, 0);
  assert.doesNotMatch(out.draft.body_markdown, /NDSU|Kansas State|We moved/);
  assert.match(out.draft.body_markdown, /Water deeply\./);
  assert.match(out.draft.body_markdown, /Mow high\./);
});

test('A: with a real source supplied, the institution stays', async () => {
  const body = 'NDSU Extension says to water less in autumn.';
  const out = await fixDraft({ title: 't', body_markdown: body }, { contentType: 'blog_post', brief: BRIEF, checkNames: ['no_invented_proof'], checkCtx: { ...CTX, sources: ['NDSU Extension'] }, callModel: async () => { throw new Error('no call expected'); } });
  assert.equal(out.draft.body_markdown, body);
  assert.equal(out.remaining.length, 0);
});

test('A: the writer prompt forbids unsourced institutions and invented "we did" claims', () => {
  const sys = buildSystemPrefix({ brandVoice: null, contentType: 'blog_post' });
  assert.match(sys, /SOURCES YOU MAY CITE/);
  assert.match(sys, /we moved/);
});

import { contentDecide } from '../lib/agents/activity.js';

test('the card offers "Approve anyway" only for a social post held for wording alone', () => {
  const flags = (list) => JSON.stringify(list);
  const base = { output_id: 'o1', content_type: 'social_post', review_status: 'escalated' };
  const wording = contentDecide({ ...base, decision_rule_flags_json: flags([{ rule: 'guardrail:no_negative_wording', kind: 'wording' }]) });
  assert.equal(wording.approve.approve_anyway, true);
  const factual = contentDecide({ ...base, decision_rule_flags_json: flags([{ rule: 'check:no_price', kind: 'factual' }]) });
  assert.equal(factual.approve.approve_anyway, undefined);
  const mixed = contentDecide({ ...base, decision_rule_flags_json: flags([{ rule: 'guardrail:no_negative_wording', kind: 'wording' }, { rule: 'check:no_price', kind: 'factual' }]) });
  assert.equal(mixed.approve.approve_anyway, undefined);
  const old = contentDecide({ ...base, decision_rule_flags_json: flags([{ rule: 'guardrail:no_negative_wording' }]) });
  assert.equal(old.approve.approve_anyway, undefined);
  const blog = contentDecide({ ...base, content_type: 'blog_post', decision_rule_flags_json: flags([{ rule: 'guardrail:no_negative_wording', kind: 'wording' }]) });
  assert.equal(blog.approve.approve_anyway, undefined);
});
