// test/seo-page-check.test.mjs — the on-page checker (scope
// SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md section 3): one page against
// one keyword, from the website (IA plugin), our crawler, Google's speed test
// and Search Console.
//
// Runs the REAL route (routes/arion/seoPageCheck.js) over HTTP behind the REAL
// SEO gate (middleware/requireSeoAddon.js), with the database, the plugin, the
// speed test and Google stubbed. Pinned:
//   · every source present: the joined report, the checks, our score
//   · every source missing, and every source throwing or hanging: still a 200,
//     each absent source is its own plain line, each check that needed it says
//     'unknown' (never a guessed pass or fail)
//   · a page on another site is refused before any source is read
//   · the gate: arion_seo_keywords, no add-on refused, mounted behind the gate
//   · the words: no vendor names, no "tenant", no forbidden phrases
//
// MUTATIONS: node scripts/dev/seo-page-check-mutation-check.mjs (every line must say RED).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';

import { createSeoPageCheckRouter, FEATURE_KEY } from '../routes/arion/seoPageCheck.js';
import { requireSeoAddon, seoFeatureFor } from '../middleware/requireSeoAddon.js';
import {
  normalizeTargetUrl, normalizeKeyword, keywordMatch, expandTitleTemplate, urlSpellings, pageKey, crawledPages,
  ourPageScore, readSpeed, _clearPsiCache, _psiCacheSize, PSI_CACHE_MAX, buildChecks, SOURCE_WORDS, OUR_SCORE_LABEL,
} from '../lib/seoPageCheck.js';
import { planSaying, entry } from './helpers/feature-fakes.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TENANT = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const SITE_ID = '11111111-2222-4333-8444-555555555555';
const SITE = { site_id: SITE_ID, tenant_id: TENANT, domain: 'example.com', gsc_site_url: 'sc-domain:example.com', site_token_raw: 'tok', seo_addon_tier: 'growth' };
const PAGE = 'https://example.com/drain-cleaning/';
const KW = 'drain cleaning des moines';
const SERVED_TITLE = 'Drain Cleaning Des Moines, Same-Day | Example Co';
const SERVED = {
  url: PAGE, fetch_state: 'fetched', http_status: 200, final_url: PAGE, final_status: 200,
  title: SERVED_TITLE,
  description: 'Fast, clean drain cleaning Des Moines homes trust, by licensed plumbers. Same-day visits, fair flat prices, and every job guaranteed for a full year.',
  h1_count: 1, word_count: 1310, canonical_url: PAGE, noindex: false, load_ms: 420,
};

function fullDeps(over = {}) {
  const calls = { plugin: 0, seoMeta: 0, psi: [], gscBodies: [], queries: [] };
  const deps = {
    calls,
    loadSite: async () => ({ ...SITE }),
    // The business's clock (D-DATE-UTC-ARION-PAGE-CHECK, 20 Nov 2026): the crawl's day is said on it (03:00Z on the 14th is the 13th in Chicago).
    timeZoneOf: async () => 'America/Chicago',
    query: async (text, params) => {
      calls.queries.push({ text, params });
      if (/FROM arion\.seo_audit_run/.test(text)) return [{ audit_run_id: 7, finished_at: new Date('2026-10-14T03:00:00Z'), score: 81, summary_json: JSON.stringify({ pages: [PAGE] }) }];
      if (/FROM arion\.seo_audit_issue/.test(text)) return [{ url: PAGE, issue_key: 'image_alt_missing', category: 'images', severity: 'warning', http_status: 200, detail_plain: '2 images have no alt text.' }];
      if (/FROM arion\.seo_audit_page/.test(text)) return Object.values(params).includes(PAGE) ? [SERVED] : [];
      if (/FROM arion\.seo_keyword/.test(text)) return [{ search_intent: 'local', intended_url: null }];
      return [];
    },
    plugin: {
      contentSeoDetail: async () => { calls.plugin += 1; return { ok: true, pluginStatus: 'connected', data: { rows: [
        { post_id: 3, title: 'Home', permalink: 'https://example.com/', type: 'page', word_count: 900, h1_count: 1, h2_count: 4, h3_count: 0, is_noindex: false, focus_keyword: null },
        { post_id: 42, title: 'Drain Cleaning Des Moines, Same-Day', permalink: PAGE, type: 'page', word_count: 820, h1_count: 1, h2_count: 3, h3_count: 2, is_noindex: false, focus_keyword: 'drain cleaning des moines', meta_desc_len: 140, last_modified: '2026-10-01 10:00:00' },
      ] } }; },
      seoMeta: async (_site, postId) => { calls.seoMeta += 1; assert.equal(postId, 42); return { ok: true, data: {
        rank_math_title: '%title% %sep% %sitename%',
        rank_math_description: 'Fast, clean drain cleaning Des Moines homes trust, by licensed plumbers. Same-day visits, fair flat prices, and every job guaranteed for a full year.',
        rank_math_focus_keyword: 'drain cleaning des moines,drain repair',
        rank_math_robots: ['index'],
      } }; },
    },
    runPageSpeedTest: async (url, strategy) => { calls.psi.push([url, strategy]); return {
      scores: { performance: 92, accessibility: 95, seo: 100, bestPractices: 96 },
      metrics: { lcp: { value: 1830.4 }, cls: { value: 0.0123 }, tbt: { value: 120 } },
      field_url: { overall_category: 'FAST' },
      fetchedAt: '2026-10-16T12:00:00.000Z',
    }; },
    openToken: () => 'refresh-1',
    getAccessToken: async () => ({ access_token: 'acc-1' }),
    resolveProperty: async () => { throw new Error('the stored property is used first'); },
    fetch: async (_url, init) => { calls.gscBodies.push({ url: _url, body: JSON.parse(init.body) }); return { ok: true, json: async () => ({ rows: [
      { keys: ['drain cleaning near me'], clicks: 1, impressions: 40, ctr: 0.025, position: 14.26 },
      { keys: ['Drain Cleaning Des Moines'], clicks: 6, impressions: 210, ctr: 0.0286, position: 6.71 },
    ] }) }; },
    now: () => Date.parse('2026-10-16T12:00:00Z'),
    ...over,
  };
  return deps;
}

/** The app as production wires it: tenant, the SEO gate on /seo, the route under it. */
async function withApp(deps, fn, { rung = 'growth', plan = planSaying({}), site = SITE } = {}) {
  const app = express();
  app.use((req, _res, next) => { req.tenant = { tenantId: TENANT }; next(); });
  app.use('/seo', requireSeoAddon({ loadSite: async () => (site ? { seo_addon_tier: rung } : null), getEntitlements: plan }));
  app.use('/seo/keywords/page-check', createSeoPageCheckRouter(deps));
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const e = console.error; const w = console.warn; console.error = () => {}; console.warn = () => {};
  try {
    return await fn(async (q) => {
      const res = await fetch(`${base}/seo/keywords/page-check?${new URLSearchParams(q)}`);
      return { status: res.status, body: await res.json() };
    });
  } finally {
    console.error = e; console.warn = w;
    await new Promise((r) => server.close(r));
  }
}

const Q = (over = {}) => ({ siteId: SITE_ID, url: '/drain-cleaning', keyword: `  Drain   cleaning des Moines `, ...over });
const byKey = (checks) => Object.fromEntries(checks.map((c) => [c.key, c]));
const FORBIDDEN = [/feed spend/i, /directory listing management/i, /se ?ranking/i, /rank ?math/i, /\btenant\b/i, /dataforseo/i, /lighthouse/i];

test('every source present: one report joining the website, our crawl, the speed test and Search Console', async () => {
  _clearPsiCache();
  const deps = fullDeps();
  await withApp(deps, async (get) => {
    const { status, body } = await get(Q());
    assert.equal(status, 200);
    const r = body.data;
    assert.equal(r.url, PAGE, 'the typed path becomes the site\'s own URL');
    assert.equal(r.keyword, 'Drain cleaning des Moines', 'the keyword is trimmed to single spaces');
    assert.deepEqual(Object.fromEntries(Object.entries(r.sources).map(([k, v]) => [k, v.state])), { website: 'ok', crawl: 'ok', speed: 'ok', searchConsole: 'ok' });
    assert.equal(r.sources.website.line, SOURCE_WORDS.pluginOk);
    assert.equal(r.sources.crawl.line, SOURCE_WORDS.crawlOk('October 13, 2026'));

    // the website's answers
    assert.equal(r.page.title, 'Drain Cleaning Des Moines, Same-Day', '%title% is the post title; the site name variable is left out');
    assert.equal(r.page.titleFrom, 'seo_settings');
    assert.equal(r.page.words, 820);
    assert.deepEqual(r.page.focusKeywords, ['drain cleaning des moines', 'drain repair']);
    assert.equal(deps.calls.seoMeta, 1);

    // the speed test: once, on a phone, for this URL
    assert.deepEqual(deps.calls.psi, [[PAGE, 'mobile']]);
    assert.deepEqual(r.speed, { performance: 92, lcpMs: 1830, cls: 0.012, tbtMs: 120, realVisitors: 'FAST', testedAt: '2026-10-16T12:00:00.000Z' });

    // Search Console: this page only, by query, the stored property, 28 days
    assert.equal(deps.calls.gscBodies.length, 1);
    const g = deps.calls.gscBodies[0];
    assert.ok(g.url.includes(encodeURIComponent('sc-domain:example.com')));
    assert.deepEqual(g.body.dimensions, ['query']);
    assert.deepEqual(g.body.dimensionFilterGroups, [{ filters: [{ dimension: 'page', operator: 'equals', expression: PAGE }] }]);
    assert.equal(g.body.startDate, '2026-09-18');
    assert.equal(g.body.endDate, '2026-10-15');
    assert.equal(r.searches[0].query, 'Drain Cleaning Des Moines', 'sorted by how often Google showed the page');
    assert.equal(r.searches[0].ctrPct, 2.86);
    assert.equal(r.searches[0].position, 6.7);

    // our crawl: the issue at this address, matched on any spelling
    const issueQ = deps.calls.queries.find((q) => /seo_audit_issue/.test(q.text));
    assert.equal(issueQ.params.runId, 7);
    assert.ok(Object.values(issueQ.params).includes('https://example.com/drain-cleaning'));
    assert.ok(Object.values(issueQ.params).includes('http://www.example.com/drain-cleaning/'));
    assert.equal(r.crawl.issues.length, 1);
    assert.equal(r.crawl.reached, true);

    // our keyword list: the intent, in words
    assert.equal(r.intent.value, 'local');
    assert.equal(r.intent.words, 'People searching this are looking for a business nearby.');

    const c = byKey(r.checks);
    assert.equal(c.keyword_in_title.status, 'pass');
    assert.equal(c.title_length.status, 'pass');
    assert.equal(c.title_length.detail, `${SERVED_TITLE.length} characters. Google shows about 60.`, 'the title as served, site name and all, is the one measured');
    assert.equal(c.answers.status, 'pass');
    assert.equal(c.main_address.status, 'pass');
    assert.equal(r.crawl.served.title, SERVED_TITLE);
    assert.equal(r.crawl.served.words, 1310);
    assert.equal(r.page.words, 820);
    assert.match(c.word_count.detail, /^820 words/, 'the website\'s own count of the copy is preferred');
    assert.equal(c.keyword_in_description.status, 'pass');
    assert.equal(c.description_length.status, 'pass');
    assert.equal(c.focus_keyword.status, 'pass');
    assert.equal(c.one_main_heading.status, 'pass');
    assert.equal(c.subheadings.status, 'pass');
    assert.equal(c.word_count.status, 'pass');
    assert.equal(c.keyword_in_address.status, 'warn', 'the address has "drain cleaning" but not "des moines"');
    assert.equal(c.indexable.status, 'pass');
    assert.equal(c.shows_for_keyword.status, 'pass');
    assert.match(c.shows_for_keyword.detail, /210 times in the last 28 days, at about position 6\.7/);
    assert.equal(c.speed.status, 'pass');
    assert.match(c.speed.detail, /92 of 100 on a phone\. The main content appears in 1\.8 seconds/);
    assert.equal(c.crawl_problems.status, 'warn');
    assert.equal(r.counts.unknown, 0);
    assert.equal(r.ourScore.label, OUR_SCORE_LABEL);
    assert.equal(r.ourScore.value, Math.round(100 * (13 + 0.5 * 2) / 15));
    const pageQ = deps.calls.queries.find((q) => /seo_audit_page/.test(q.text));
    assert.match(pageQ.text, /IF OBJECT_ID\(N'arion\.seo_audit_page', N'U'\) IS NULL/, 'a database before migration 080 answers no_table, never an error');

    const text = JSON.stringify(body);
    for (const re of FORBIDDEN) assert.doesNotMatch(text, re);
  });
});

test('every source missing: still a 200, each absent source is its own plain line, and every check that needed it says unknown', async () => {
  _clearPsiCache();
  const deps = fullDeps({
    query: async () => { throw new Error('database down'); },
    plugin: { contentSeoDetail: async () => ({ ok: false, pluginStatus: 'timeout', data: null }), seoMeta: async () => { throw new Error('never asked'); } },
    runPageSpeedTest: async () => null,
    openToken: () => null,
  });
  await withApp(deps, async (get) => {
    const { status, body } = await get(Q());
    assert.equal(status, 200);
    const r = body.data;
    assert.equal(r.sources.website.state, 'missing');
    assert.equal(r.sources.website.line, SOURCE_WORDS.pluginUnreachable('it did not answer in time'));
    assert.equal(r.sources.crawl.line, SOURCE_WORDS.crawlFailed);
    assert.equal(r.sources.speed.line, SOURCE_WORDS.speedMissing);
    assert.equal(r.sources.searchConsole.line, SOURCE_WORDS.gscNotConnected);
    assert.equal(r.intent.line, SOURCE_WORDS.intentFailed);
    assert.equal(r.page, null);
    assert.equal(r.searches, null);
    assert.equal(r.speed, null);
    const c = byKey(r.checks);
    for (const k of ['keyword_in_title', 'title_length', 'keyword_in_description', 'focus_keyword', 'one_main_heading', 'word_count', 'indexable', 'shows_for_keyword', 'speed', 'crawl_problems']) {
      assert.equal(c[k].status, 'unknown', `${k} is unknown, never a guess`);
    }
    assert.equal(c.shows_for_keyword.detail, SOURCE_WORDS.gscNotConnected);
    assert.equal(c.subheadings, undefined, 'no subheadings line without the website');
    assert.equal(r.ourScore.value, null, 'no score from one check');
    assert.equal(deps.calls.seoMeta, 0);
    for (const re of FORBIDDEN) assert.doesNotMatch(JSON.stringify(body), re);
  });
});

test('every source THROWING or hanging: no crash; the Search Console sign-in that cannot be read says so', async () => {
  _clearPsiCache();
  const hang = () => new Promise(() => {});
  const deps = fullDeps({
    timeoutMs: 50,
    query: hang,
    plugin: { contentSeoDetail: async () => { throw new Error('boom'); }, seoMeta: hang },
    runPageSpeedTest: hang,
    openToken: () => { const e = new Error('unreadable'); e.name = 'GbpTokenUnreadable'; throw e; },
  });
  await withApp(deps, async (get) => {
    const { status, body } = await get(Q());
    assert.equal(status, 200);
    const r = body.data;
    assert.equal(r.sources.website.line, SOURCE_WORDS.pluginUnreachable('boom'));
    assert.equal(r.sources.crawl.line, SOURCE_WORDS.crawlFailed);
    assert.equal(r.sources.speed.line, SOURCE_WORDS.speedMissing);
    assert.equal(r.sources.searchConsole.line, SOURCE_WORDS.gscUnreadable);
  });
  // Google refusing the sign-in, then Search Console failing
  _clearPsiCache();
  await withApp(fullDeps({ getAccessToken: async () => null }), async (get) => {
    assert.equal((await get(Q())).body.data.sources.searchConsole.line, SOURCE_WORDS.gscRefreshFailed);
  });
  _clearPsiCache();
  await withApp(fullDeps({ fetch: async () => ({ ok: false, status: 403, json: async () => ({}) }) }), async (get) => {
    assert.equal((await get(Q())).body.data.sources.searchConsole.line, SOURCE_WORDS.gscFailed);
  });
  _clearPsiCache();
  await withApp(fullDeps({ getAccessToken: async () => { throw new Error('network'); } }), async (get) => {
    const r = await get(Q());
    assert.equal(r.status, 200);
    assert.equal(r.body.data.sources.searchConsole.line, SOURCE_WORDS.gscFailed);
  });
});

test('the website answers but the page is not among its pages, or its description cannot be read', async () => {
  _clearPsiCache();
  await withApp(fullDeps(), async (get) => {
    const r = (await get(Q({ url: 'https://www.example.com/blog/category/news' }))).body.data;
    assert.equal(r.sources.website.state, 'not_found');
    assert.equal(r.sources.website.line, SOURCE_WORDS.pluginNotFound);
    assert.equal(byKey(r.checks).word_count.status, 'unknown');
    assert.equal(r.url, 'https://example.com/blog/category/news', 'www. is the same site; the site\'s own spelling is used');
  });
  _clearPsiCache();
  const deps = fullDeps();
  deps.plugin.seoMeta = async () => ({ ok: false, pluginStatus: 'error' });
  await withApp(deps, async (get) => {
    const r = (await get(Q())).body.data;
    assert.equal(r.sources.website.state, 'partial');
    assert.equal(r.page.title, 'Drain Cleaning Des Moines, Same-Day');
    assert.equal(r.page.titleFrom, 'page_title');
    assert.equal(r.page.description, null);
    assert.equal(r.page.descriptionLength, 140, 'the length the page list reported');
    assert.equal(byKey(r.checks).keyword_in_description.status, 'pass', 'the description as served is used when the settings cannot be read');
  });
});

test('our crawl: none yet, did not reach the page, or no list of pages (said as unsure)', async () => {
  const NO_TABLE = [{ no_table: null }];
  const run = (summary, issues = [], pageRows = NO_TABLE) => async (text) => {
    if (/FROM arion\.seo_audit_run/.test(text)) return summary === 'none' ? [] : [{ audit_run_id: 9, finished_at: '2026-10-10T00:00:00Z', score: 70, summary_json: summary }];
    if (/seo_audit_issue/.test(text)) return issues;
    if (/seo_audit_page/.test(text)) return pageRows;
    return [];
  };
  _clearPsiCache();
  await withApp(fullDeps({ query: run('none') }), async (get) => {
    const r = (await get(Q())).body.data;
    assert.equal(r.sources.crawl.state, 'none');
    assert.equal(r.sources.crawl.line, SOURCE_WORDS.crawlNone);
    assert.equal(byKey(r.checks).crawl_problems.status, 'unknown');
    assert.equal(r.intent.tracked, false);
    assert.equal(r.intent.line, SOURCE_WORDS.intentNone);
  });
  await withApp(fullDeps({ query: run(JSON.stringify({ pages: [{ url: 'https://example.com/' }] })) }), async (get) => {
    const r = (await get(Q())).body.data;
    assert.equal(r.sources.crawl.state, 'not_reached');
    assert.equal(r.sources.crawl.line, SOURCE_WORDS.crawlNotReached('October 9, 2026'));
    assert.equal(byKey(r.checks).crawl_problems.status, 'unknown');
  });
  await withApp(fullDeps({ query: run(null) }), async (get) => {
    const r = (await get(Q())).body.data;
    assert.equal(r.sources.crawl.line, SOURCE_WORDS.crawlUnsure('October 9, 2026'));
    assert.equal(byKey(r.checks).crawl_problems.status, 'unknown', 'a crawl that may not have read the page never says "no problems"');
    assert.equal(byKey(r.checks).crawl_problems.detail, SOURCE_WORDS.crawlUnsure('October 9, 2026'));
  });
  // the same unsure crawl with the website unreachable: nothing read the page, so "may list" is not a guessed pass
  {
    const d = fullDeps({ query: run(null) });
    d.plugin.contentSeoDetail = async () => ({ ok: false, pluginStatus: 'timeout' });
    await withApp(d, async (get) => {
      const c = byKey((await get(Q())).body.data.checks);
      assert.equal(c.indexable.status, 'unknown', 'a crawl that may not have read the page cannot clear it for listing');
      assert.equal(c.crawl_problems.status, 'unknown');
    });
  }
  // robots.txt keeps search engines out: said as its own finding, never lost as "did not reach"
  {
    const d = fullDeps({ query: run(null, [], [{ url: PAGE, fetch_state: 'blocked', blocked_robots: true, http_status: null, title: null, description: null, h1_count: null, word_count: null, canonical_url: null, noindex: false }]) });
    await withApp(d, async (get) => {
      const r = (await get(Q())).body.data;
      const c = byKey(r.checks);
      assert.equal(r.sources.crawl.state, 'blocked');
      assert.equal(r.sources.crawl.line, SOURCE_WORDS.crawlBlocked('October 9, 2026'));
      assert.equal(r.crawl.blocked, true);
      assert.equal(c.indexable.status, 'fail', 'the website says index, but robots.txt keeps search engines from reading the page');
      assert.match(c.indexable.detail, /robots\.txt/);
      assert.equal(c.crawl_problems.status, 'unknown');
    });
  }
  // the crawler could not open the page: it says so and why
  await withApp(fullDeps({ query: run(null, [], [{ url: PAGE, fetch_state: 'failed', fetch_error: 'ETIMEDOUT', http_status: null, title: null, description: null, h1_count: null, word_count: null, canonical_url: null, noindex: false }]) }), async (get) => {
    const r = (await get(Q())).body.data;
    assert.equal(r.sources.crawl.state, 'not_reached');
    assert.equal(r.sources.crawl.line, SOURCE_WORDS.crawlCouldNotOpen('October 9, 2026', 'ETIMEDOUT'));
    assert.equal(byKey(r.checks).crawl_problems.status, 'unknown');
  });
  await withApp(fullDeps({ query: run(null, [{ url: PAGE, issue_key: 'noindex_header', category: 'indexing', severity: 'error', http_status: 200, detail_plain: 'X-Robots-Tag says noindex.' }]) }), async (get) => {
    const c = byKey((await get(Q())).body.data.checks);
    assert.equal(c.crawl_problems.status, 'fail');
    assert.equal(c.indexable.status, 'fail', 'a noindex the crawler saw in the headers fails the page even when the settings say index');
  });
  // After migration 080: the crawler's own row for the page decides "reached"
  await withApp(fullDeps({ query: run(null, [], []) }), async (get) => {
    const r = (await get(Q())).body.data;
    assert.equal(r.sources.crawl.state, 'not_reached', 'no row for the page in this crawl');
    assert.equal(r.crawl.served, null);
  });
  await withApp(fullDeps({ query: run(null, [], [{ ...SERVED, fetch_state: 'queued' }]) }), async (get) => {
    assert.equal((await get(Q())).body.data.sources.crawl.state, 'not_reached', 'a page still queued was not read');
  });
  await withApp(fullDeps({ query: run(null, [], [{ ...SERVED, http_status: 404, title: null, description: null, h1_count: 0 }]) }), async (get) => {
    const r = (await get(Q())).body.data;
    const c = byKey(r.checks);
    assert.equal(r.sources.crawl.line, SOURCE_WORDS.crawlOk('October 9, 2026'));
    assert.equal(c.answers.status, 'fail');
    assert.match(c.answers.detail, /error \(404\)/);
    assert.equal(c.keyword_in_title.status, 'pass', 'no served title: the website\'s title is used');
    assert.equal(c.one_main_heading.status, 'fail', 'the served page has no main heading');
  });
  await withApp(fullDeps({ query: run(null, [], [{ ...SERVED, http_status: 301, final_url: 'https://example.com/drains/', canonical_url: 'https://example.com/drains/', noindex: true }]) }), async (get) => {
    const c = byKey((await get(Q())).body.data.checks);
    assert.equal(c.answers.status, 'warn');
    assert.match(c.answers.detail, /on to https:\/\/example\.com\/drains\//);
    assert.equal(c.main_address.status, 'warn');
    assert.equal(c.indexable.status, 'fail', 'a noindex the crawler was served fails the page');
  });
  // the crawl alone (website unreachable): the as-served title still checks
  const deps = fullDeps({ query: run(null, [], [SERVED]) });
  deps.plugin.contentSeoDetail = async () => ({ ok: false, pluginStatus: 'unreachable' });
  await withApp(deps, async (get) => {
    const c = byKey((await get(Q())).body.data.checks);
    assert.equal(c.keyword_in_title.status, 'pass');
    assert.equal(c.word_count.status, 'pass');
    assert.match(c.word_count.detail, /^1,310 words/);
    assert.equal(c.focus_keyword.status, 'unknown');
  });
});

test('a page on another site is refused before any source is read; bad input answers plainly', async () => {
  const deps = fullDeps();
  await withApp(deps, async (get) => {
    const other = await get(Q({ url: 'https://competitor.com/drain-cleaning' }));
    assert.equal(other.status, 400);
    assert.equal(other.body.error.code, 'NOT_THIS_SITE');
    assert.match(other.body.error.message, /not on example\.com/);
    assert.equal((await get(Q({ url: 'ftp://example.com/x' }))).body.error.code, 'BAD_URL');
    assert.equal((await get(Q({ url: '' }))).body.error.code, 'MISSING_PARAM');
    const noKw = await get(Q({ keyword: 'x' }));
    assert.equal(noKw.status, 400);
    assert.match(noKw.body.error.message, /2 to 120 characters/);
    assert.equal((await get(Q({ keyword: 'a'.repeat(121) }))).status, 400);
  });
  assert.equal(deps.calls.plugin, 0, 'the website was never asked');
  assert.equal(deps.calls.psi.length, 0, 'the speed test never ran');
  assert.equal(deps.calls.gscBodies.length, 0, 'Google was never asked');
});

test('the gate: arion_seo_keywords, a read; no add-on is refused; a site not found is 404; switched off for the business is 403', async () => {
  assert.deepEqual(seoFeatureFor('/keywords/page-check', 'GET'), { key: 'arion_seo_keywords', intent: 'read' });
  assert.equal(FEATURE_KEY, 'arion_seo_keywords');
  const deps = fullDeps();
  await withApp(deps, async (get) => {
    const r = await get(Q());
    assert.equal(r.status, 403);
    assert.equal(r.body.error.code, 'SEO_ADDON_REQUIRED');
  }, { rung: null });
  await withApp(deps, async (get) => {
    assert.equal((await get(Q())).status, 404);
  }, { site: null });
  await withApp(deps, async (get) => {
    const r = await get(Q());
    assert.equal(r.status, 403);
    assert.equal(r.body.error, 'feature_not_in_plan');
  }, { plan: planSaying({ arion_seo_keywords: entry(false, { addon: 'seo', addon_min_tier: null, reason: 'switched off for this business', needs: null }) }) });
  await withApp(deps, async (get) => {
    assert.equal((await get(Q({ siteId: '' }))).status, 400);
  });
  assert.equal(deps.calls.plugin, 0);
});

test('the route fails closed off the gate: no gate answer is 503, another key or an unmet rung is 403', async () => {
  const deps = fullDeps();
  const mk = async (seoFeature) => {
    const app = express();
    app.use((req, _r, next) => { req.tenant = { tenantId: TENANT }; if (seoFeature) req.seoFeature = seoFeature; next(); });
    app.use('/x', createSeoPageCheckRouter(deps));
    const server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    try {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/x?${new URLSearchParams(Q())}`);
      return { status: res.status, body: await res.json() };
    } finally { await new Promise((r) => server.close(r)); }
  };
  const none = await mk(null);
  assert.equal(none.status, 503);
  assert.equal(none.body.error, 'plan_not_confirmed');
  const other = await mk({ key: 'arion_seo_rankings', met: true });
  assert.equal(other.status, 403);
  const unmet = await mk({ key: FEATURE_KEY, met: false, needs: 'the ARION SEO add-on (Growth)' });
  assert.equal(unmet.status, 403);
  assert.equal(unmet.body.needs, 'the ARION SEO add-on (Growth)');
  assert.equal(deps.calls.plugin, 0);
});

test('routes/arion.js mounts the checker behind the SEO gate', () => {
  const src = fs.readFileSync(path.join(ROOT, 'routes', 'arion.js'), 'utf8');
  const gate = src.indexOf("router.use('/seo', requireSeoAddon());");
  const mount = src.indexOf("router.use('/seo/keywords/page-check', seoPageCheckRouter);");
  assert.ok(gate > 0 && mount > gate, 'mounted, and after the gate');
  assert.match(src, /import seoPageCheckRouter from '\.\/arion\/seoPageCheck\.js';/);
});

test('pure parts: the URL, the keyword, matching, the title, spellings, the crawl summary, our score, the speed cache', async () => {
  const site = { domain: 'example.com' };
  assert.deepEqual(normalizeTargetUrl(site, '/a/b?x=1#top'), { ok: true, url: 'https://example.com/a/b' });
  assert.deepEqual(normalizeTargetUrl(site, 'www.EXAMPLE.com/a/'), { ok: true, url: 'https://example.com/a/' });
  assert.deepEqual(normalizeTargetUrl(site, 'http://example.com'), { ok: true, url: 'https://example.com/' });
  assert.equal(normalizeTargetUrl(site, 'https://example.com.evil.net/').code, 'NOT_THIS_SITE');
  assert.equal(normalizeTargetUrl(site, 'https://sub.example.com/').code, 'NOT_THIS_SITE');
  assert.equal(normalizeTargetUrl({}, '/a').code, 'NO_DOMAIN');
  assert.deepEqual(normalizeTargetUrl({ domain: 'localhost:8080' }, '/about'), { ok: true, url: 'http://localhost:8080/about' });
  assert.equal(normalizeKeyword(' a '), null);
  assert.equal(normalizeKeyword(' plumber\n near  me '), 'plumber near me');
  assert.equal(keywordMatch('Best Plumbers — Des Moines, Iowa', 'plumbers des moines'), 'exact', 'punctuation is not a word');
  assert.equal(keywordMatch('Plumbers in Des Moines', 'plumbers des moines'), 'words');
  assert.equal(keywordMatch('Café plumbers in Des Moines', 'cafe plumbers'), 'exact', 'accents off');
  assert.equal(keywordMatch('Our services', 'drain'), 'none');
  assert.equal(keywordMatch('drainage', 'drain'), 'none', 'whole words only');
  assert.equal(keywordMatch(null, 'drain'), null);
  assert.deepEqual(expandTitleTemplate('', 'Post'), { title: 'Post', from: 'page_title' });
  assert.deepEqual(expandTitleTemplate('%title% %sep% %sitename%', 'Post'), { title: 'Post', from: 'seo_settings' });
  assert.deepEqual(expandTitleTemplate('Fast %title% | Call today', 'Drains'), { title: 'Fast Drains | Call today', from: 'seo_settings' });
  assert.equal(urlSpellings('https://example.com/a/').length, 8);
  assert.equal(urlSpellings('https://example.com/').length, 4);
  assert.equal(pageKey('https://WWW.example.com/A/'), pageKey('http://example.com/a'));
  assert.deepEqual(crawledPages('{"pages":["https://x.com/",{"url":"https://x.com/b"}]}'), ['https://x.com/', 'https://x.com/b']);
  assert.equal(crawledPages('{"pages_crawled":3}'), null);
  assert.equal(crawledPages('not json'), null);
  assert.equal(ourPageScore([{ status: 'pass' }, { status: 'unknown' }]), null);
  assert.equal(ourPageScore([{ status: 'pass' }, { status: 'warn' }, { status: 'fail' }, { status: 'unknown' }]), 50);

  _clearPsiCache();
  let runs = 0;
  let t = 0;
  const d = { runPageSpeedTest: async () => { runs += 1; return { scores: { performance: 40 }, metrics: {} }; }, now: () => t };
  await readSpeed('https://example.com/', d);
  t = 29 * 60 * 1000;
  await readSpeed('https://example.com/', d);
  assert.equal(runs, 1, 'kept 30 minutes');
  t = 31 * 60 * 1000;
  await readSpeed('https://example.com/', d);
  assert.equal(runs, 2);
  _clearPsiCache();
  t = 0;
  await readSpeed('https://example.com/', { runPageSpeedTest: async () => null, now: () => t });
  t = 60 * 1000;
  await readSpeed('https://example.com/', d);
  assert.equal(runs, 3, 'a failed test is never kept');
  // the kept answers never grow past PSI_CACHE_MAX, whatever number of pages is checked
  _clearPsiCache();
  for (let i = 0; i < PSI_CACHE_MAX + 40; i++) await readSpeed('https://example.com/p' + i, d);
  assert.equal(_psiCacheSize(), PSI_CACHE_MAX);
  _clearPsiCache();
});

test('checks: thin page, two main headings, no description, noindex, another page meant to rank, slow page', () => {
  const page = { title: 'Services', titleFrom: 'page_title', description: '', descriptionLength: 0, focusKeywords: [], h1: 2, h2: 0, h3: 0, words: 180, noindex: true };
  const c = byKey(buildChecks({
    url: 'https://example.com/services/',
    keyword: 'drain cleaning',
    plugin: { state: 'ok', page },
    crawl: { state: 'none', issues: [], line: SOURCE_WORDS.crawlNone },
    speed: { state: 'ok', speed: { performance: 31, lcpMs: 6400 } },
    gsc: { state: 'ok', rows: [] },
    ours: { intendedUrl: 'https://example.com/drain-cleaning/' },
  }));
  assert.equal(c.keyword_in_title.status, 'fail');
  assert.equal(c.keyword_in_description.status, 'fail');
  assert.match(c.keyword_in_description.detail, /no description/);
  assert.equal(c.description_length, undefined);
  assert.equal(c.focus_keyword.status, 'warn');
  assert.equal(c.one_main_heading.status, 'warn');
  assert.equal(c.subheadings.status, 'warn');
  assert.equal(c.word_count.status, 'fail');
  assert.equal(c.indexable.status, 'fail');
  assert.equal(c.shows_for_keyword.status, 'warn');
  assert.match(c.shows_for_keyword.detail, /any search/);
  assert.equal(c.right_page.status, 'warn');
  assert.match(c.right_page.detail, /drain-cleaning/);
  assert.equal(c.speed.status, 'fail');
  assert.equal(c.crawl_problems.status, 'unknown');
  assert.equal(c.crawl_problems.detail, SOURCE_WORDS.crawlNone);
  const words = JSON.stringify(Object.values(SOURCE_WORDS).map((v) => (typeof v === 'function' ? v('X') : v)));
  for (const re of FORBIDDEN) assert.doesNotMatch(words, re);
});
