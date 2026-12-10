// test/seo-ai-runner.test.mjs — the AI answer runner (lib/seoAi/runner.js),
// run for real against a stateful fake database and a fake data feed
// (test/helpers/seo-ai-fakes.mjs; DataForSEO shapes from
// test/fixtures/dataforseo-ai). Pinned:
//   · without the data feed account: nothing claimed, no network call, said plainly
//   · the switch: a site whose checks are off is never bought for
//   · the cadence: weekly at most (six days later nothing; seven days later
//     again), the add-on's prompt count, the rung's engines, never Starter
//   · the plan: a cancelled add-on (refused) and an undecided plan (held) buy nothing
//   · the cost row is written before what was bought is used; a failed cost
//     write means the check is not used
//   · the monthly cap: the check is not made, one History row a day
//   · queued checks read back on a later run; live answers stored at once
//
// MUTATIONS: node scripts/dev/seo-ai-mutation-check.mjs (every line must say RED).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { runSeoAiTick, AI_NOT_CONFIGURED_MESSAGE, AI_FEATURE_KEY } from '../lib/seoAi/runner.js';
import { askLive, modelFor, AI_OVERVIEW_USD, LIVE_ESTIMATE_USD } from '../lib/seoAi/aiFeed.js';
import { fakeDb, fakeFeed, site, prompt, FEED_ENV, SITE, TENANT, fixture } from './helpers/seo-ai-fakes.mjs';
import { planSaying, entry } from './helpers/feature-fakes.mjs';

const ALLOWED = planSaying({ [AI_FEATURE_KEY]: entry(true, { addon: 'seo', addon_min_tier: 'growth' }) });
const BRAND = async () => ({ name: 'Example Plumbing Co', status: 'set' });
const at = (iso) => () => new Date(iso);

function deps(feed, over = {}) {
  return { env: FEED_ENV, fetchImpl: feed.fetchImpl, getEntitlements: ALLOWED, resolveBrandName: BRAND, log: () => {}, now: at('2026-10-16T09:00:00Z'), ...over };
}

test('without the data feed account: nothing is claimed or called, and the run says why in plain words', async () => {
  const pool = fakeDb({ sites: [site()], prompts: [prompt(1)] });
  const feed = fakeFeed();
  const logs = [];
  const s = await runSeoAiTick(pool, deps(feed, { env: {}, log: (m) => logs.push(m) }));
  assert.equal(s.configured, false);
  assert.equal(feed.calls.length, 0, 'no network call');
  assert.equal(pool.db.tasks.length, 0, 'nothing claimed');
  assert.equal(pool.db.costs.length, 0);
  assert.ok(s.notes.includes(AI_NOT_CONFIGURED_MESSAGE));
  assert.ok(logs.includes(AI_NOT_CONFIGURED_MESSAGE));
  assert.equal(AI_NOT_CONFIGURED_MESSAGE, 'AI answer checks are not switched on yet: the data feed account is not set up.');
});

test('a database without migrations 081 and 082 does nothing and says so', async () => {
  const pool = fakeDb({ sites: [site()], prompts: [prompt(1)], installed: { switch: true, tasks: false, history: true } });
  const feed = fakeFeed();
  const s = await runSeoAiTick(pool, deps(feed));
  assert.equal(s.ok, false);
  assert.equal(s.code, 'not_installed');
  assert.equal(feed.calls.length, 0);
});

test('Growth, switch on: each prompt on the two Google engines is bought in the queue, its cost row first, then read back on the next run', async () => {
  const pool = fakeDb({ sites: [site()], prompts: [prompt(1), prompt(2)], competitors: [{ site_id: SITE, domain: 'rivalpipes.com', display_name: 'Rival Pipes', status: 'active' }] });
  const feed = fakeFeed();
  const s = await runSeoAiTick(pool, deps(feed));
  assert.equal(s.bought, 4);
  assert.deepEqual(feed.calls.map((c) => c.url.replace('https://sandbox.dataforseo.com', '')).sort(), [
    '/v3/serp/google/ai_mode/task_post', '/v3/serp/google/ai_mode/task_post',
    '/v3/serp/google/organic/task_post', '/v3/serp/google/organic/task_post',
  ]);
  const aio = feed.calls.find((c) => c.url.endsWith('/organic/task_post'));
  assert.equal(aio.body[0].load_async_ai_overview, true, 'the AI Overview is asked for even when Google loads it late');
  assert.match(aio.body[0].keyword, /^best plumber in springfield/);
  assert.equal(pool.db.costs.length, 4);
  assert.ok(pool.db.costs.every((c) => c.purpose === 'ai' && c.provider === 'dataforseo'));
  // AI Mode is an AI page ($0.0012); the AI Overview check is a results page
  // ($0.0006) plus the provider's load_async_ai_overview fee ($0.002).
  assert.deepEqual(pool.db.costs.map((c) => [c.endpoint, Number(c.usd)]).sort(), [
    ['/v3/serp/google/ai_mode/task_post', 0.0012], ['/v3/serp/google/ai_mode/task_post', 0.0012],
    ['/v3/serp/google/organic/task_post', 0.0026], ['/v3/serp/google/organic/task_post', 0.0026],
  ]);
  assert.ok(pool.db.tasks.every((t) => t.state === 'posted' && t.cost_id != null && t.provider_task_id));
  assert.equal(pool.db.answers.length, 0, 'nothing is read back in the same run');
  assert.deepEqual(pool.db.history.map((h) => [h.kind, h.checks]), [['checks_bought', 4]]);
  assert.ok(pool.db.statements.some((q) => /seoAi:sites[\s\S]*WHERE seo_feed_on = 1/.test(q)), 'the site query reads only switched-on sites');

  const s2 = await runSeoAiTick(pool, deps(feed));
  assert.equal(s2.bought, 0, 'the same day again buys nothing');
  assert.equal(s2.answersStored, 4);
  const aioAnswer = pool.db.answers.find((a) => a.engine === 'google_ai_overview');
  assert.equal(aioAnswer.brand_mentioned, 1);
  assert.equal(aioAnswer.brand_position, 2);
  assert.equal(aioAnswer.brand_linked, 1);
  assert.equal(aioAnswer.visibility_score, 90);
  assert.equal(aioAnswer.source, 'feed');
  assert.match(aioAnswer.cited_urls_json, /exampleplumbing\.com\/services/);
  assert.match(aioAnswer.competitor_mentions_json, /rivalpipes\.com/);
  assert.ok(pool.db.tasks.every((t) => t.state === 'done' && t.answer_id));
  assert.ok(pool.db.history.some((h) => h.kind === 'checks_read' && h.checks === 4));
});

test('cadence: six days later nothing is bought; seven days later each prompt is bought again', async () => {
  const pool = fakeDb({ sites: [site()], prompts: [prompt(1)] });
  const feed = fakeFeed();
  await runSeoAiTick(pool, deps(feed, { now: at('2026-10-09T09:00:00Z') }));
  assert.equal(pool.db.costs.length, 2);
  const six = await runSeoAiTick(pool, deps(feed, { now: at('2026-10-15T09:00:00Z') }));
  assert.equal(six.bought, 0);
  assert.equal(six.notDue, 2);
  const seven = await runSeoAiTick(pool, deps(feed, { now: at('2026-10-16T09:00:00Z') }));
  assert.equal(seven.bought, 2);
  assert.equal(pool.db.costs.length, 4);
});

test('a monthly prompt waits a month', async () => {
  const pool = fakeDb({ sites: [site()], prompts: [prompt(1, { cadence: 'monthly' })] });
  const feed = fakeFeed();
  await runSeoAiTick(pool, deps(feed, { now: at('2026-09-20T09:00:00Z') }));
  assert.equal((await runSeoAiTick(pool, deps(feed, { now: at('2026-10-16T09:00:00Z') }))).bought, 0);
  assert.equal((await runSeoAiTick(pool, deps(feed, { now: at('2026-10-20T09:00:00Z') }))).bought, 2);
});

test('the switch: a site whose checks are off is never bought for, even when the database hands it over', async () => {
  const pool = fakeDb({ sites: [site({ seo_feed_on: 0 })], prompts: [prompt(1)] });
  const feed = fakeFeed();
  const s = await runSeoAiTick(pool, deps(feed));
  assert.equal(s.switchOff, 1);
  assert.equal(feed.calls.length, 0);
  assert.equal(pool.db.tasks.length, 0);
  assert.equal(pool.db.costs.length, 0);
});

test('the add-on\'s prompt count: seven active prompts, five are asked', async () => {
  const pool = fakeDb({ sites: [site()], prompts: [1, 2, 3, 4, 5, 6, 7].map((i) => prompt(i)) });
  const feed = fakeFeed();
  const s = await runSeoAiTick(pool, deps(feed));
  assert.equal(s.bought, 10);
  assert.equal(new Set(pool.db.tasks.map((t) => t.seo_prompt_id)).size, 5);
});

test('Authority: ChatGPT, Gemini and Claude are asked live with web search on; each answer is stored at once with the provider\'s cost', async () => {
  const pool = fakeDb({ sites: [site({ seo_addon_tier: 'authority' })], prompts: [prompt(1)], competitors: [{ site_id: SITE, domain: 'rivalpipes.com', display_name: 'Rival Pipes', status: 'active' }] });
  const feed = fakeFeed();
  const s = await runSeoAiTick(pool, deps(feed));
  assert.equal(s.bought, 5);
  const live = feed.calls.filter((c) => /llm_responses\/live$/.test(c.url));
  assert.equal(live.length, 3);
  assert.ok(live.every((c) => c.body[0].web_search === true && c.body[0].user_prompt === 'best plumber in springfield 1'));
  assert.deepEqual(live.map((c) => c.body[0].model_name).sort(), ['claude-haiku-4-5', 'gemini-3.1-flash-lite', 'gpt-4o-mini']);
  assert.equal(s.answersStored, 3);
  const gpt = pool.db.answers.find((a) => a.engine === 'chatgpt');
  assert.equal(gpt.brand_mentioned, 1);
  assert.equal(gpt.brand_position, 1);
  assert.equal(gpt.brand_linked, 1);
  assert.equal(gpt.visibility_score, 100);
  assert.equal(gpt.sentiment, 'positive');
  const usd = pool.db.costs.filter((c) => /llm_responses/.test(c.endpoint)).map((c) => Number(c.usd)).sort();
  assert.deepEqual(usd, [0.0019, 0.0031, 0.0042], 'the provider\'s own figure per answer');
  assert.ok(pool.db.tasks.filter((t) => ['chatgpt', 'gemini', 'claude'].includes(t.engine)).every((t) => t.state === 'done' && t.cost_id && t.answer_id));
  assert.ok(!feed.calls.some((c) => /perplexity/.test(c.url)), 'Perplexity is never asked');
});

test('Starter and Essentials sites are never asked, switch on or not', async () => {
  const pool = fakeDb({ sites: [site({ seo_addon_tier: 'starter' }), site({ site_id: '22222222-2222-4333-8444-555555555555', seo_addon_tier: 'essentials' })], prompts: [prompt(1)] });
  const feed = fakeFeed();
  const s = await runSeoAiTick(pool, deps(feed));
  assert.equal(s.sites, 0);
  assert.equal(feed.calls.length, 0);
});

test('the plan: a cancelled add-on (refused) and an undecided plan (held) buy nothing; a rung below the catalog\'s buys nothing', async () => {
  for (const [label, plan, field] of [
    ['refused', planSaying({ [AI_FEATURE_KEY]: entry(false, { addon: 'seo', addon_min_tier: 'growth', needs: 'the SEO add-on' }) }), 'refused'],
    ['held', planSaying({ [AI_FEATURE_KEY]: entry(null, { addon: 'seo', addon_min_tier: 'growth' }) }), 'held'],
    ['below the rung', planSaying({ [AI_FEATURE_KEY]: entry(true, { addon: 'seo', addon_min_tier: 'authority' }) }), 'refused'],
  ]) {
    const pool = fakeDb({ sites: [site()], prompts: [prompt(1)] });
    const feed = fakeFeed();
    const s = await runSeoAiTick(pool, deps(feed, { getEntitlements: plan }));
    assert.equal(s[field], 1, label);
    assert.equal(feed.calls.length, 0, label);
    assert.equal(pool.db.costs.length, 0, label);
  }
});

test('the cost row first: when it cannot be written, the queued check is not used and the live answer is not stored', async () => {
  const pool = fakeDb({ sites: [site({ seo_addon_tier: 'authority' })], prompts: [prompt(1)] });
  pool.db.failCostWrite = true;
  const feed = fakeFeed();
  const s = await runSeoAiTick(pool, deps(feed));
  assert.equal(s.bought, 0);
  assert.equal(pool.db.answers.length, 0, 'nothing bought is used without its cost row');
  // Bought, but with no cost row: never used, and counted as the week's check.
  assert.ok(pool.db.tasks.every((t) => t.state === 'expired' && t.cost_id == null && !t.provider_task_id));
  assert.ok(s.notes.some((n) => /its cost could not be recorded, so it will not be used/.test(n)));
  const calls = feed.calls.length;
  const next = await runSeoAiTick(pool, deps(feed, { now: at('2026-10-17T09:00:00Z') }));
  assert.equal(feed.calls.length, calls, 'the next day nothing is bought again');
  assert.equal(next.notDue, 5);
});

test("a check that may have been bought (the request left, no answer came back) counts as the week's check; a refused one is asked again the next day", async () => {
  const pool = fakeDb({ sites: [site({ seo_addon_tier: 'authority' })], prompts: [prompt(1, { engines: 'chatgpt,gemini' })] });
  const feed = fakeFeed({
    '/chat_gpt/llm_responses/live': () => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }); },
    '/gemini/llm_responses/live': fixture('llm_live_refused.json'),
  });
  const s = await runSeoAiTick(pool, deps(feed));
  assert.equal(s.bought, 0);
  assert.equal(pool.db.tasks.find((t) => t.engine === 'chatgpt').state, 'expired');
  assert.match(pool.db.tasks.find((t) => t.engine === 'chatgpt').error_plain, /no answer in time/);
  assert.equal(pool.db.tasks.find((t) => t.engine === 'gemini').state, 'failed');
  const next = await runSeoAiTick(pool, deps(feed, { now: at('2026-10-17T09:00:00Z') }));
  const asked = feed.calls.slice(2).map((c) => c.url.replace('https://sandbox.dataforseo.com', ''));
  assert.deepEqual(asked, ['/v3/ai_optimization/gemini/llm_responses/live'], 'only the refused one is asked again; the timed-out one waits a week');
  assert.equal(next.notDue, 1);
  // The fake database mirrors the SQL; this pins the SQL's own clause (the
  // dev-database test runs it for real).
  assert.ok(pool.db.statements.some((q) => /seoAi:prompts[\s\S]*state IN \(N'claimed', N'posted', N'done', N'expired'\)/.test(q)));
});

test('the monthly cap: the check that would pass it is not made, and the History says so once a day', async () => {
  const pool = fakeDb({ sites: [site({ seo_feed_month_cap_usd: 0.001 })], prompts: [prompt(1)] });
  const feed = fakeFeed();
  const logs = [];
  const s = await runSeoAiTick(pool, deps(feed, { log: (m) => logs.push(m) }));
  assert.equal(s.skippedCap, 1);
  assert.equal(feed.calls.length, 0, 'never made');
  assert.equal(pool.db.tasks.length, 0, 'not even claimed');
  assert.equal(pool.db.history.length, 1);
  assert.equal(pool.db.history[0].kind, 'skipped_cap');
  assert.match(pool.db.history[0].detail_plain, /past the site's cap of \$0\.00 \(so far \$0\.00\)\. Nothing was bought\./);
  assert.ok(logs.some((m) => /skipped/.test(m)));
  await runSeoAiTick(pool, deps(feed, { log: () => {} }));
  assert.equal(pool.db.history.length, 1, 'once a day, not every hourly run');
});

test('the cap counts what was already bought this month (rank checks included): it stops part way', async () => {
  const pool = fakeDb({
    sites: [site({ seo_feed_month_cap_usd: 0.0044 })], prompts: [prompt(1), prompt(2)],
    costs: [{ cost_id: 1, site_id: SITE, tenant_id: TENANT, purpose: 'rank', usd: 0.0006, checked_at: new Date('2026-10-02T00:00:00Z') }],
  });
  const feed = fakeFeed();
  const s = await runSeoAiTick(pool, deps(feed));
  assert.equal(s.bought, 2, '0.0006 + 0.0026 (AI Overview) + 0.0012 (AI Mode) = 0.0044; the next AI Overview would pass the cap');
  assert.equal(s.skippedCap, 1);
});

test('a refused answer is said plainly, nothing is bought, and the run goes on to the next engine', async () => {
  const pool = fakeDb({ sites: [site({ seo_addon_tier: 'authority' })], prompts: [prompt(1)] });
  const feed = fakeFeed({ '/chat_gpt/llm_responses/live': fixture('llm_live_refused.json') });
  const s = await runSeoAiTick(pool, deps(feed));
  assert.equal(s.failed, 1);
  assert.equal(s.bought, 4);
  const t = pool.db.tasks.find((x) => x.engine === 'chatgpt');
  assert.equal(t.state, 'failed');
  assert.equal(t.cost_id, null);
  assert.match(t.error_plain, /did not answer the prompt: Invalid Field/);
  assert.ok(s.notes.some((n) => /^ChatGPT: /.test(n)));
});

test('a queued check still waiting after two days is given up on; one still in the queue is left', async () => {
  const pool = fakeDb({
    sites: [site()], prompts: [prompt(1)],
    tasks: [
      { ai_task_id: 1, tenant_id: TENANT, site_id: SITE, seo_prompt_id: 1, engine: 'google_ai_overview', checked_for: '2026-10-13', state: 'posted', cost_id: 7, provider_task_id: '10161000-1111-0066-0000-old000000001', posted_at: new Date('2026-10-13T09:00:00Z') },
      { ai_task_id: 2, tenant_id: TENANT, site_id: SITE, seo_prompt_id: 1, engine: 'google_ai_mode', checked_for: '2026-10-16', state: 'posted', cost_id: 8, provider_task_id: '10161000-1111-0066-0000-new000000001', posted_at: new Date('2026-10-16T08:00:00Z') },
    ],
  });
  const feed = fakeFeed({ '/task_get/advanced/': fixture('task_get_in_queue.json') });
  const s = await runSeoAiTick(pool, deps(feed));
  assert.equal(s.expired, 1);
  assert.equal(s.pending, 1);
  assert.equal(pool.db.tasks.find((t) => t.ai_task_id === 1).state, 'expired');
  assert.equal(pool.db.tasks.find((t) => t.ai_task_id === 2).state, 'posted');
});

test('the business\'s name comes from its business identity; with none recorded, only its address is looked for', async () => {
  const pool = fakeDb({ sites: [site({ seo_addon_tier: 'authority' })], prompts: [prompt(1, { engines: 'chatgpt' })] });
  const feed = fakeFeed();
  await runSeoAiTick(pool, deps(feed, { resolveBrandName: async () => ({ name: '', status: 'not_set' }) }));
  const gpt = pool.db.answers.find((a) => a.engine === 'chatgpt');
  assert.equal(gpt.brand_mentioned, 1, 'exampleplumbing.com is written in the answer');
  assert.equal(pool.db.tasks.length, 1, 'the prompt asked only on the engine it names');
});

test('a check another run already claimed today (one row per prompt, engine and day) is never bought twice', async () => {
  const pool = fakeDb({
    sites: [site()], prompts: [prompt(1)],
    // refused earlier today: nothing bought, so it reads as due, but today's row is taken
    tasks: [{ ai_task_id: 1, tenant_id: TENANT, site_id: SITE, seo_prompt_id: 1, engine: 'google_ai_overview', checked_for: '2026-10-16', state: 'failed', cost_id: null, provider_task_id: null, claimed_at: new Date() }],
  });
  const feed = fakeFeed();
  const s = await runSeoAiTick(pool, deps(feed));
  assert.equal(s.bought, 1, 'only AI Mode');
  assert.deepEqual(feed.calls.map((c) => c.url.replace('https://sandbox.dataforseo.com', '')), ['/v3/serp/google/ai_mode/task_post']);
});

test('the cap reckons an AI Overview check at its full price (results page plus the AI Overview fee): one that would pass the cap is not made', async () => {
  assert.equal(AI_OVERVIEW_USD, 0.0026);
  const pool = fakeDb({
    sites: [site({ seo_feed_month_cap_usd: 0.0030 })], prompts: [prompt(1, { engines: 'google_ai_overview' })],
    costs: [{ cost_id: 1, site_id: SITE, tenant_id: TENANT, purpose: 'rank', usd: 0.0006, checked_at: new Date('2026-10-02T00:00:00Z') }],
  });
  const feed = fakeFeed();
  const s = await runSeoAiTick(pool, deps(feed));
  assert.equal(s.skippedCap, 1, '0.0006 + 0.0026 = 0.0032 would pass the $0.0030 cap');
  assert.equal(feed.calls.length, 0, 'never made');
});

test('a live answer whose provider gives no cost is recorded at our estimate, never less', async () => {
  const body = fixture('llm_live_chatgpt.json');
  delete body.tasks[0].cost;
  const feed = fakeFeed({ '/chat_gpt/llm_responses/live': body });
  const rows = [];
  const r = await askLive({ engine: 'chatgpt', prompt: 'best plumber in springfield', tenantId: TENANT, siteId: SITE },
    { env: FEED_ENV, fetchImpl: feed.fetchImpl, recordCost: async (row) => { rows.push(row); return 1; } });
  assert.equal(r.ok, true);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].usd, LIVE_ESTIMATE_USD);
});

test('Gemini is asked without the country field it refuses; ChatGPT and Claude keep it (production 23 Oct 2026)', async () => {
  for (const [engine, wantsCountry] of [['gemini', false], ['chatgpt', true], ['claude', true]]) {
    const feed = fakeFeed();
    const r = await askLive({ engine, prompt: 'best plumber in springfield', tenantId: TENANT, siteId: SITE },
      { env: FEED_ENV, fetchImpl: feed.fetchImpl, recordCost: async () => 1 });
    assert.equal(r.ok, true, engine);
    const sent = feed.calls.find((c) => /llm_responses\/live$/.test(c.url)).body[0];
    assert.equal('web_search_country_iso_code' in sent, wantsCountry, `${engine} country field`);
  }
});

test('gemini default model is not gemini-2.5-flash, which the feed dropped on 5 Dec 2026 (D-SEO-GEMINI-MODEL-NAME-1210)', () => {
  assert.equal(modelFor('gemini', {}), 'gemini-3.1-flash-lite');
  assert.notEqual(modelFor('gemini', {}), 'gemini-2.5-flash');
  assert.equal(modelFor('gemini', { SEO_AI_MODEL_GEMINI: 'gemini-3.6-flash' }), 'gemini-3.6-flash');
});
