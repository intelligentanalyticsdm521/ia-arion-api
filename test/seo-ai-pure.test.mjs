// test/seo-ai-pure.test.mjs — the AI answer runner's pure parts (scope
// SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md sections 3 and 5.5): the
// brand and competitor mention finder, the citation parser (on DataForSEO
// answer shapes written from the provider's documentation,
// test/fixtures/dataforseo-ai), our visibility formula, the cadence (weekly at
// most, none on Starter and Essentials, never daily) and the answer reading
// that puts them together.
//
// MUTATIONS: node scripts/dev/seo-ai-mutation-check.mjs (every line must say RED).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { normalizeText, nameVariants, domainVariants, findMentions, sentimentOf, brandVariantsOf, bareHost } from '../lib/seoAi/mentions.js';
import { parseAnswer, findAiOverview, parseLlmResult, citesAny, sameSite, markdownLinks } from '../lib/seoAi/citations.js';
import { answerVisibility, averageVisibility, VISIBILITY_FORMULA, VISIBILITY_FORMULA_WORDS, visibilityFormulaWords } from '../lib/seoAi/visibility.js';
import { aiCadenceDays, isDue, runnerEnginesFor, nextDueDay, AI_MIN_DAYS, AI_PROMPT_CAP } from '../lib/seoAi/cadence.js';
import { analyzeAnswer } from '../lib/seoAi/analyze.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const fx = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'dataforseo-ai', name), 'utf8'));
const resultOf = (name) => fx(name).tasks[0].result[0];

const WHO = {
  brand: { name: 'Example Plumbing Co', domains: ['exampleplumbing.com'] },
  competitors: [{ domain: 'rivalpipes.com', name: 'Rival Pipes' }, { domain: 'https://www.citydrainpros.com/', name: 'City Drain Pros' }, { domain: 'quietco.com', name: null }],
};

// ── the mention finder ─────────────────────────────────────────────────────

test('names are matched the way they are written: case, accents, apostrophes, "&", a legal ending or "The" do not matter', () => {
  assert.equal(normalizeText("Joe's Café & Bar, LLC."), 'joes cafe and bar llc');
  assert.deepEqual(nameVariants('The Example Plumbing Co.'), ['the example plumbing co', 'the example plumbing', 'example plumbing co', 'example plumbing']);
  assert.deepEqual(nameVariants('A1'), [], 'a name too short to find safely is not matched');
  assert.deepEqual(domainVariants('https://www.ExamplePlumbing.com/x'), ['exampleplumbing com']);
  assert.equal(bareHost('HTTPS://www.Example.com:443/a?b'), 'example.com');
});

test('the business is found by name or by its address, as whole words only', () => {
  assert.equal(findMentions('Call Example Plumbing today.', WHO).brand.mentioned, true, 'the name without "Co"');
  assert.equal(findMentions('See exampleplumbing.com for prices.', WHO).brand.mentioned, true, 'the address in the text');
  assert.equal(findMentions('ExamplePlumbingWorld is a different shop.', WHO).brand.mentioned, false, 'never inside another word');
  const acme = { brand: { name: 'Acme', domains: [] }, competitors: [] };
  assert.equal(findMentions('Acmeville has many plumbers.', acme).brand.mentioned, false);
  assert.equal(findMentions('Try Acme.', acme).brand.mentioned, true);
  assert.equal(findMentions('', WHO).brand.mentioned, false);
  assert.equal(findMentions('Example Plumbing Co is good', { brand: { name: null, domains: [] } }).brand.mentioned, false, 'no recorded name and no address: nothing to find');
});

test('position is where the business is named among the businesses the answer names', () => {
  const t = 'Rival Pipes is popular. City Drain Pros is fast. Example Plumbing Co is trusted. Rival Pipes again.';
  const f = findMentions(t, WHO);
  assert.equal(f.position, 3);
  assert.deepEqual(f.competitors.map((c) => [c.domain, c.mentioned, c.count]), [['rivalpipes.com', true, 2], ['citydrainpros.com', true, 1], ['quietco.com', false, 0]]);
  assert.equal(findMentions('Example Plumbing Co first, then Rival Pipes.', WHO).position, 1);
  assert.equal(findMentions('Only Rival Pipes.', WHO).position, null, 'not named: no position');
});

test('a competitor never counts by words that are the business\'s own, and the business\'s own address is never a competitor', () => {
  const who = { brand: { name: 'Example Plumbing', domains: ['exampleplumbing.com'] }, competitors: [{ domain: 'exampleplumbing.com', name: 'Us' }, { domain: 'other.com', name: 'Example Plumbing' }] };
  const f = findMentions('Example Plumbing is great.', who);
  assert.equal(f.brand.mentioned, true);
  assert.deepEqual(f.competitors.map((c) => [c.domain, c.mentioned]), [['other.com', false]]);
});

test('sentiment: our word rule on the sentences that name the business', () => {
  const v = brandVariantsOf(WHO.brand);
  assert.equal(sentimentOf('Example Plumbing Co is highly recommended and trusted.', v), 'positive');
  assert.equal(sentimentOf('Avoid Example Plumbing Co: many complaints.', v), 'negative');
  assert.equal(sentimentOf('Example Plumbing Co is a plumber. Rival Pipes is the best.', v), 'neutral', 'praise for another business is not ours');
  assert.equal(sentimentOf('Rival Pipes is the best.', v), null, 'not named: no sentiment');
});

// ── the citation parser ────────────────────────────────────────────────────

test('Google AI Overviews: the answer text and every source, from the top-level element, deduplicated', () => {
  const p = parseAnswer('google_ai_overview', resultOf('task_get_google_organic_with_ai_overview.json'));
  assert.equal(p.shown, true);
  assert.match(p.text, /Example Plumbing Co/);
  assert.deepEqual(p.citations.map((c) => c.url), [
    'https://www.exampleplumbing.com/services', 'https://www.yelp.com/search?find_desc=plumber', 'https://rivalpipes.com/',
  ], 'the markdown link to the same page is not counted twice');
  assert.equal(p.citations[0].domain, 'exampleplumbing.com');
  assert.equal(p.citations[0].source, 'Example Plumbing Co');
});

test('Google AI Overviews inside the knowledge panel are read too; a page with no AI Overview says it was not shown', () => {
  const kg = parseAnswer('google_ai_overview', resultOf('task_get_google_organic_ai_overview_in_knowledge_panel.json'));
  assert.equal(kg.shown, true);
  assert.equal(kg.citations.length, 3);
  const none = parseAnswer('google_ai_overview', resultOf('task_get_google_organic_no_ai_overview.json'));
  assert.deepEqual(none, { shown: false, text: null, citations: [] });
  assert.equal(findAiOverview(null), null);
  assert.deepEqual(parseAnswer('google_ai_overview', null), { shown: false, text: null, citations: [] });
});

test('Google AI Mode: the same element shape', () => {
  const p = parseAnswer('google_ai_mode', resultOf('task_get_google_ai_mode.json'));
  assert.equal(p.shown, true);
  assert.match(p.text, /Rival Pipes/);
  assert.deepEqual(p.citations.map((c) => c.url), ['https://rivalpipes.com/about']);
});

test('ChatGPT, Gemini, Claude: message text and annotations; Gemini\'s page address wins over its redirect; empty sources stay empty', () => {
  const gpt = parseAnswer('chatgpt', resultOf('llm_live_chatgpt.json'));
  assert.equal(gpt.shown, true);
  assert.deepEqual(gpt.citations.map((c) => c.url), ['https://exampleplumbing.com/drains', 'https://rivalpipes.com/']);
  const gem = parseAnswer('gemini', resultOf('llm_live_gemini.json'));
  assert.deepEqual(gem.citations.map((c) => c.url), ['https://rivalpipes.com/reviews']);
  const cl = parseAnswer('claude', resultOf('llm_live_claude.json'));
  assert.equal(cl.shown, true);
  assert.deepEqual(cl.citations, []);
  assert.deepEqual(parseLlmResult({ items: [{ type: 'reasoning', sections: [{ text: 'thinking' }] }] }), { text: null, citations: [] }, 'reasoning is not the answer');
  assert.deepEqual(markdownLinks('see [a](https://a.com/x) and [b](ftp://b)'), [{ title: 'a', url: 'https://a.com/x' }]);
});

test('linked: a source on the business\'s own site (www or a subdomain), never a look-alike address', () => {
  assert.equal(sameSite('https://www.exampleplumbing.com/a', 'exampleplumbing.com'), true);
  assert.equal(sameSite('blog.exampleplumbing.com', 'exampleplumbing.com'), true);
  assert.equal(sameSite('notexampleplumbing.com', 'exampleplumbing.com'), false);
  assert.equal(citesAny([{ url: 'https://notexampleplumbing.com/' }], ['exampleplumbing.com']), false);
  assert.equal(citesAny([{ domain: 'exampleplumbing.com', url: 'https://exampleplumbing.com/' }], ['exampleplumbing.com']), true);
  assert.equal(citesAny([], ['exampleplumbing.com']), false);
});

// ── our visibility formula ─────────────────────────────────────────────────

test('our visibility formula, number for number', () => {
  assert.equal(answerVisibility({ mentioned: true, position: 1, linked: true }), 100);
  assert.equal(answerVisibility({ mentioned: true, position: 1, linked: false }), 80);
  assert.equal(answerVisibility({ mentioned: true, position: 2, linked: false }), 70);
  assert.equal(answerVisibility({ mentioned: true, position: 3, linked: true }), 80);
  assert.equal(answerVisibility({ mentioned: true, position: 4, linked: false }), 50);
  assert.equal(answerVisibility({ mentioned: false, position: null, linked: true }), 20);
  assert.equal(answerVisibility({ mentioned: false, position: 1, linked: false }), 0, 'a position without a mention scores nothing');
  assert.equal(answerVisibility({}), 0);
  assert.equal(averageVisibility([100, 50, null, 20]), 56.7);
  assert.equal(averageVisibility([]), null, 'no answers: no score, never a zero');
});

test('the formula\'s words are built from its numbers, and say the score is ours to read', () => {
  const words = VISIBILITY_FORMULA_WORDS.join(' ');
  assert.match(words, new RegExp(`${VISIBILITY_FORMULA.named} points when it names the business`));
  assert.match(words, /30 more points when the business is the first business named, 20 when it is second and 10 when it is third/);
  assert.match(words, /20 points when one of the business's own pages is listed as a source/);
  assert.deepEqual(visibilityFormulaWords(), [...VISIBILITY_FORMULA_WORDS]);
  assert.doesNotMatch(words, /tenant|SE Ranking|DataForSEO|feed spend/i);
});

// ── the cadence ────────────────────────────────────────────────────────────

test('cadence: weekly on Growth and Authority, monthly when a prompt says so, none on Starter and Essentials, never under a week', () => {
  assert.equal(aiCadenceDays('growth'), 7);
  assert.equal(aiCadenceDays('authority', 'weekly'), 7);
  assert.equal(aiCadenceDays('Authority', 'monthly'), 30);
  assert.equal(aiCadenceDays('growth', 'daily'), 7, 'a "daily" that sneaks in is still weekly');
  assert.equal(aiCadenceDays('starter'), null);
  assert.equal(aiCadenceDays('essentials'), null);
  assert.equal(aiCadenceDays(null), null);
  assert.equal(AI_MIN_DAYS, 7);
  assert.equal(AI_PROMPT_CAP, 5);
});

test('due: never bought, or a week since; a day or six days later is not due; no AI checks is never due', () => {
  assert.equal(isDue(null, '2026-10-16', 7), true);
  assert.equal(isDue('2026-10-15', '2026-10-16', 7), false);
  assert.equal(isDue('2026-10-10', '2026-10-16', 7), false);
  assert.equal(isDue('2026-10-09', '2026-10-16', 7), true);
  assert.equal(isDue('2026-10-15', '2026-10-16', 1), false, 'a one-day cadence is held to a week');
  assert.equal(isDue(null, '2026-10-16', null), false);
  assert.equal(nextDueDay('2026-10-09', '2026-10-12', 7), '2026-10-16');
  assert.equal(nextDueDay(null, '2026-10-12', 7), '2026-10-12');
});

test('engines: Growth the two Google ones, Authority all five; a prompt can narrow them, never add one; Perplexity never', () => {
  assert.deepEqual(runnerEnginesFor('growth'), ['google_ai_overview', 'google_ai_mode']);
  assert.deepEqual(runnerEnginesFor('authority'), ['google_ai_overview', 'google_ai_mode', 'chatgpt', 'gemini', 'claude']);
  assert.deepEqual(runnerEnginesFor('essentials'), []);
  assert.deepEqual(runnerEnginesFor('growth', 'chatgpt,google_ai_mode'), ['google_ai_mode']);
  assert.deepEqual(runnerEnginesFor('authority', 'perplexity'), []);
});

// ── the answer, read ───────────────────────────────────────────────────────

test('an answer read for the business: named second, its page cited, praised, the competitors named and cited, our score', () => {
  const a = analyzeAnswer('google_ai_overview', resultOf('task_get_google_organic_with_ai_overview.json'), WHO);
  assert.equal(a.shown, true);
  assert.equal(a.mentioned, true);
  assert.equal(a.position, 2);
  assert.equal(a.linked, true);
  assert.equal(a.sentiment, 'positive');
  assert.equal(a.visibility, 90);
  assert.deepEqual(a.competitorMentions.map((c) => [c.domain, c.mentioned, c.cited]), [['rivalpipes.com', true, true]]);
});

test('an answer that does not name the business scores 0; a negative one says so; Google showing nothing is stored as not shown', () => {
  const cl = analyzeAnswer('claude', resultOf('llm_live_claude.json'), WHO);
  assert.equal(cl.mentioned, false);
  assert.equal(cl.sentiment, null);
  assert.equal(cl.visibility, 0);
  assert.deepEqual(cl.competitorMentions.map((c) => c.domain), ['rivalpipes.com', 'citydrainpros.com']);
  const gem = analyzeAnswer('gemini', resultOf('llm_live_gemini.json'), WHO);
  assert.equal(gem.sentiment, 'negative');
  assert.equal(gem.position, 2);
  assert.equal(gem.visibility, 70);
  const none = analyzeAnswer('google_ai_overview', resultOf('task_get_google_organic_no_ai_overview.json'), WHO);
  assert.equal(none.shown, false);
  assert.equal(none.answerText, null);
  assert.equal(none.visibility, 0);
});
