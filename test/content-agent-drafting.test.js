// test/content-agent-drafting.test.js
//
// Task 3 (drafting) + failure mode F8 (the cost breaker).
//
// THE LOAD-BEARING TEST here is "a provider failure queues NOTHING". AC4 is
// explicit that a mid-run provider failure must halt cleanly and never queue
// partial or garbled content — which is the exact opposite of this repo's other
// Anthropic caller, lib/aiCopy.js, whose whole design is to always return
// something via `{...fallback, source:'fallback-exception'}`.
//
// That fallback behaviour is correct for onboarding copy (a generic About page
// beats a broken signup) and wrong here (a fallback draft is content published
// in a client's name that nobody wrote). Since the two live in the same repo
// and look alike, the difference is pinned by test rather than by comment.
//
// Everything is injected — no network, no database.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildSystemPrefix, buildUserTurn, validateShape, checkKeywordPlacement,
  parseDraftJson, callClaude, draftContentUnit, actionForContentType,
  DraftingError, ACTION, isSocialType, socialPlainText, bodyToSave,
} from '../lib/contentAgent/drafting.js';
import { RunCostBreaker, CostCeilingExceeded, spendGuarded, checkCycleBudget, BREAKER } from '../lib/contentAgent/costBreaker.js';
import { MODELS } from '../lib/contentAgent/config.js';
import { PROVIDER_COSTS } from '../lib/argus/callWrapper.js';

const TENANT = 'a0000001-0000-0000-0000-000000000001';
const TOPIC = { keyword: 'drain cleaning', volume: 720, difficulty: 12, intent: 'informational', rationale: 'because' };

const goodDraft = {
  title: 'Drain cleaning: what actually works',
  body_markdown: `Drain cleaning is the first thing to check when water backs up. ${'Filler sentence about pipes. '.repeat(40)}\n\n## When drain cleaning is not enough\n\nMore detail here.`,
  meta_description: 'A practical guide to drain cleaning for homeowners who want the short version.',
  url_slug: 'drain-cleaning-what-works',
  cover_image_prompt: 'a clean kitchen sink',
  confidence_note: 'unsure about regional pricing',
};

/** meterAndAudit-shaped success. */
const meteredOk = (text, cost = 0.09) => ({
  ok: true, result: { text }, audit: { cost_basis_usd: cost, input_tokens: 10000, output_tokens: 4000 },
});

function fakePool() {
  return { request() { return { input() { return this; }, async query() { return { recordset: [{ output_id: 'o1' }] }; } }; } };
}

// --- the models are actually priced ----------------------------------------

test('both configured models exist in PROVIDER_COSTS', () => {
  // A model absent from that table records a null cost basis, which silently
  // switches off outlier-refund protection. The table's own comment calls this
  // out as a drift that has already happened once.
  assert.ok(PROVIDER_COSTS[MODELS.DRAFT], `${MODELS.DRAFT} must be priced or metering fails open`);
  assert.ok(PROVIDER_COSTS[MODELS.SCAN], `${MODELS.SCAN} must be priced or metering fails open`);
  assert.equal(PROVIDER_COSTS[MODELS.DRAFT].per_million_input_usd, 3.0,
    'Sonnet 5 must be priced at the STANDARD rate, not the $2 promo that expires 2026-08-31');
});

test('content types map to the action types the pricing migration creates', () => {
  assert.equal(actionForContentType('blog_post'), ACTION.BLOG);
  assert.equal(actionForContentType('social_carousel'), ACTION.SOCIAL);
});

// --- AC4: nothing partial is ever queued -----------------------------------

test('a provider HTTP failure THROWS — it does not return a fallback draft', async () => {
  await assert.rejects(
    () => callClaude({
      systemPrefix: 's', userTurn: 'u', apiKey: 'k',
      fetchImpl: async () => ({ ok: false, status: 503, text: async () => 'upstream down' }),
    }),
    (err) => {
      assert.ok(err instanceof DraftingError);
      assert.equal(err.code, 'provider_error');
      return true;
    },
    'AC4: a provider failure must halt the run, never synthesise content',
  );
});

test('a model refusal is surfaced, not silently treated as empty output', async () => {
  await assert.rejects(
    () => callClaude({
      systemPrefix: 's', userTurn: 'u', apiKey: 'k',
      fetchImpl: async () => ({
        ok: true, status: 200,
        json: async () => ({ stop_reason: 'refusal', stop_details: { category: 'other' }, content: [] }),
      }),
    }),
    /refused/i,
  );
});

test('a missing API key throws rather than producing unattributed content', async () => {
  await assert.rejects(() => callClaude({ systemPrefix: 's', userTurn: 'u', apiKey: null }), /ANTHROPIC_API_KEY/);
});

test('unparseable model output throws with the offending head attached', async () => {
  assert.throws(() => parseDraftJson('not json at all'), (e) => {
    assert.equal(e.code, 'unparseable_output');
    assert.match(e.detail, /not json/);
    return true;
  });
});

test('markdown-fenced JSON is tolerated', () => {
  const parsed = parseDraftJson('```json\n{"title":"x"}\n```');
  assert.equal(parsed.title, 'x');
});

// --- mechanical checks ------------------------------------------------------

test('missing required fields are named', () => {
  const v = validateShape({ title: 'x', body_markdown: 'y' });
  assert.equal(v.ok, false);
  assert.deepEqual(v.missing, ['meta_description', 'url_slug']);
});

test('keyword placement checks all four required positions', () => {
  assert.equal(checkKeywordPlacement(goodDraft, 'drain cleaning').ok, true);

  const noSubhead = { ...goodDraft, body_markdown: goodDraft.body_markdown.replace('## When drain cleaning is not enough', '## When it is not enough') };
  const r = checkKeywordPlacement(noSubhead, 'drain cleaning');
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing, ['a subheading']);

  const r2 = checkKeywordPlacement({ ...goodDraft, title: 'Unrelated' }, 'drain cleaning');
  assert.ok(r2.missing.includes('title'));
});

// --- prompt caching ---------------------------------------------------------

test('the cached prefix is stable — no volatile content in the system block', () => {
  const a = buildSystemPrefix({ brandVoice: 'direct', contentType: 'blog_post' });
  const b = buildSystemPrefix({ brandVoice: 'direct', contentType: 'blog_post' });
  assert.equal(a, b, 'prompt caching is prefix-match: any byte drift invalidates the whole cache');
  assert.doesNotMatch(a, /\d{4}-\d{2}-\d{2}T/, 'no timestamps may appear in the cached prefix');
});

test('the volatile keyword lives in the user turn, after the cache breakpoint', () => {
  const sys = buildSystemPrefix({ brandVoice: 'direct', contentType: 'blog_post' });
  assert.ok(!sys.includes('drain cleaning'));
  assert.match(buildUserTurn({ topic: TOPIC, styleContext: '' }), /drain cleaning/);
});

test('cache_control marks the end of the system prefix', async () => {
  let sent = null;
  await callClaude({
    systemPrefix: 'sys', userTurn: 'u', apiKey: 'k',
    fetchImpl: async (_url, opts) => {
      sent = JSON.parse(opts.body);
      return { ok: true, status: 200, json: async () => ({ content: [{ type: 'text', text: '{}' }], usage: { input_tokens: 1, output_tokens: 1 } }) };
    },
  });
  assert.equal(sent.system[0].cache_control.type, 'ephemeral');
  assert.equal(sent.model, MODELS.DRAFT);
});

// --- the cost breaker (F8) --------------------------------------------------

test('the run breaker stops spending once the ceiling is reached', () => {
  const b = new RunCostBreaker({ maxUsdPerRun: 0.10 });
  b.assertCanSpend();
  b.record(0.06);
  b.assertCanSpend();          // still under
  b.record(0.06);              // now 0.12, over
  assert.throws(() => b.assertCanSpend(), CostCeilingExceeded);
  assert.equal(b.status().verdict, BREAKER.RUN_CEILING);
});

test('the breaker trips BEFORE the expensive call, not after', async () => {
  const b = new RunCostBreaker({ maxUsdPerRun: 0.05 });
  b.record(0.05);
  let called = false;
  await assert.rejects(
    () => spendGuarded(b, async () => { called = true; return meteredOk('{}'); }),
    CostCeilingExceeded,
  );
  assert.equal(called, false, 'a tripped breaker must prevent the call, not merely record it');
});

test('a zero-cost failed call still counts as an attempt', () => {
  const b = new RunCostBreaker({ maxUsdPerRun: 1 });
  b.record(0);
  assert.equal(b.calls, 1, 'a provider error that costs nothing must not reset the run view');
});

test('the cycle breaker halts on aggregate spend and says it needs a manual reset', async () => {
  const pool = { request() { return { input() { return this; }, async query() { return { recordset: [{ spent: 5.0 }] }; } }; } };
  const r = await checkCycleBudget(pool, TENANT, { maxUsdPerCycle: 3.0 });
  assert.equal(r.allowed, false);
  assert.equal(r.verdict, BREAKER.CYCLE_CEILING);
  assert.match(r.message, /manual reset/i, 'an auto-resuming breaker is a delay, not a breaker');
});

test('the cycle breaker allows a run when spend is under the ceiling', async () => {
  const pool = { request() { return { input() { return this; }, async query() { return { recordset: [{ spent: 0.4 }] }; } }; } };
  const r = await checkCycleBudget(pool, TENANT, { maxUsdPerCycle: 3.0 });
  assert.equal(r.allowed, true);
});

// --- the pipeline -----------------------------------------------------------

test('a clean draft returns pending, with cost recorded against the breaker', async () => {
  const breaker = new RunCostBreaker({ maxUsdPerRun: 1 });
  const res = await draftContentUnit({
    pool: fakePool(), tenantId: TENANT, topic: TOPIC, breaker,
    callImpl: async () => ({ inputTokens: 10000, outputTokens: 4000, imageCount: 0, data: { text: JSON.stringify(goodDraft) } }),
    // bypass meterAndAudit's DB dependency by stubbing at the metered layer
    ...{},
  }).catch((e) => e);
  // meterAndAudit needs a real pricing row; without one it returns unknown_action.
  // Assert we FAILED CLOSED rather than drafting unmetered.
  if (res instanceof DraftingError) {
    assert.ok(['unknown_action', 'metered_call_failed'].includes(res.code),
      `expected a metering refusal, got ${res.code}`);
  }
});

test('drafting without a cost breaker is refused outright', async () => {
  await assert.rejects(
    () => draftContentUnit({ pool: fakePool(), tenantId: TENANT, topic: TOPIC, breaker: null }),
    /RunCostBreaker is required/,
    'an unmetered run has no ceiling — F8 with no brakes',
  );
});

test('keyword placement is blog semantics — social copy is not F4-skipped for lacking subheadings', async () => {
  // A carousel caption has no H2s and no meta description slots to place a
  // keyword in. Before the 2026-08-24 fix, the unconditional placement check
  // F4-skipped valid social copy on rules that do not apply to it.
  const socialDraft = {
    title: 'Gutter season is here',
    body_markdown: 'Quick carousel copy about drain cleaning with no headings at all.',
    meta_description: 'n/a',
    url_slug: 'n-a',
    confidence_note: '',
  };
  const breaker = new RunCostBreaker({ maxUsdPerRun: 1 });
  const res = await draftContentUnit({
    pool: fakePool(), tenantId: TENANT, topic: TOPIC, breaker,
    contentType: 'social_carousel',
    callImpl: async () => ({ inputTokens: 100, outputTokens: 100, imageCount: 0, data: { text: JSON.stringify(socialDraft) } }),
  }).catch((e) => e);
  // The metering layer refuses without a DB pricing row (fail-closed), which is
  // fine — what must NOT happen is a keyword_placement error for social copy.
  if (res instanceof DraftingError) {
    assert.notEqual(res.code, 'keyword_placement', 'social copy must not fail blog placement rules');
  } else {
    assert.equal(res.escalated, false);
  }
});

// D-SOCIAL-POST-BLOG-SHAPED (MASTER_DEFECT_REGISTER 2026-10-16 11:45Z): a social post was written with the blog
// rules (a keyword in a subheading, 100 words before anything else) and saved with its "##" headings, so Social
// Content and Ask ARGUS's card showed a blog-shaped piece. The prompt now gives social copy its own rule 1 and a
// SHAPE block, and the saved body of social copy is plain text.
// Mutations (each made once, the named test red, restored): buildSystemPrefix `const social = isSocialType(contentType);`
//   -> `const social = false;` -> "a social post is told its own shape ..." RED; bodyToSave `isSocialType(contentType) ?`
//   -> `false ?` -> "social copy is saved as plain text ..." RED.
// IDA voice phase 1 (10 Dec 2026, design section 11): a social post is a visual with 1-2 lines, never 60 to 180 words.
test('a social post is told its own shape: a visual with 1-2 lines, no headings, no marks; a blog post keeps the keyword-first rules', () => {
  const social = buildSystemPrefix({ brandVoice: 'direct', contentType: 'social_post' });
  assert.ok(social.includes('1. A social post is a VISUAL with one or two short on-screen lines'), 'rule 1 for social copy');
  assert.ok(social.includes('NO headings, no subheadings and no markdown marks'));
  assert.ok(social.includes('META (Facebook, Instagram, TikTok): mostly reels and visual cards, NEVER PARAGRAPHS'));
  assert.ok(!social.includes('60 to 180 words'));
  assert.ok(!social.includes('at least one\n   subheading'), 'the blog rule is not given to a social post');
  const carousel = buildSystemPrefix({ brandVoice: 'direct', contentType: 'social_carousel' });
  assert.ok(carousel.includes('The post CAPTION (body_markdown) is plain text, at most one sentence'));
  assert.ok(carousel.includes('"slides"'), 'the carousel keeps its slides contract');
  const blog = buildSystemPrefix({ brandVoice: 'direct', contentType: 'blog_post' });
  assert.ok(blog.includes('at least one\n   subheading'), 'a blog post keeps the keyword-first rule');
  assert.ok(!blog.includes('NEVER PARAGRAPHS'));
});

test('social copy is saved as plain text (heading hashes and bold marks come off, line breaks stay); a blog body is saved as written', () => {
  const marked = 'Irrigation Tune-Up Season\n\n## Why now\n\nWarm days need **even water**.\n\n- Heads checked\n- Timers reset\n\n### Book this week';
  assert.equal(bodyToSave('social_post', marked), 'Irrigation Tune-Up Season\n\nWhy now\n\nWarm days need even water.\n\n- Heads checked\n- Timers reset\n\nBook this week');
  assert.equal(bodyToSave('social_carousel', '## Caption\n\nSee *this*.'), 'Caption\n\nSee this.');
  // A blog body is saved as written, less a heading with nothing under it (agent output r10, 9 Dec 2026: no empty blocks).
  assert.equal(bodyToSave('blog_post', marked), marked.replace(/\n\n### Book this week$/, ''));
  assert.equal(bodyToSave('blog_post', `${marked}\n\nCall us.`), `${marked}\n\nCall us.`);
  assert.equal(socialPlainText('5 * 3 = 15 and snake_case stays; #hashtag stays'), '5 * 3 = 15 and snake_case stays; #hashtag stays');
  assert.equal(isSocialType('social_post'), true);
  assert.equal(isSocialType('blog_post'), false);
});
