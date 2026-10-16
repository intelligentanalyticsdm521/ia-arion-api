/**
 * The Site Audit routes on OUR site audit (routes/arion/seoAudit.js +
 * lib/auditSeoRead.js), served for real over HTTP behind the REAL SEO add-on
 * gate (middleware/requireSeoAddon.js) with the database and platform-api
 * stubbed:
 *   - GET /seo/audit answers from our tables in the shape the Site Audit page
 *     and the SEO Overview's audit card have always read; it never starts a
 *     run (opening the Overview used to start a paid audit);
 *   - GET /seo/audit/page answers the page drawer's fields from our page row;
 *   - POST /seo/audit/recheck queues a run (once an hour), gated as a spend;
 *   - GET /seo/audit/runs and /runs/:id are the history;
 *   - ?source=se_ranking passes on to the old reads (the side by side month)
 *     for a site not switched off the old tracker (the switched-off answer is
 *     in seo-old-tracker-switch-off.test.mjs);
 *   - routes/arion.js mounts the router after the gate and before the old
 *     handler.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createSeoAuditRouter, SITE_AUDIT_FEATURE } from '../routes/arion/seoAudit.js';
import { shapeAudit, nextScheduled, createAuditSeoRepo, RECHECK_GAP_MINUTES } from '../lib/auditSeoRead.js';
import { requireSeoAddon, seoFeatureFor } from '../middleware/requireSeoAddon.js';
import { entry, planSaying } from './helpers/feature-fakes.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TENANT = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const SITE = '11111111-2222-4333-8444-555555555555';
const USER = '99999999-8888-4777-8666-555555555555';
const NOW = new Date('2026-10-16T12:00:00Z');
const daysAgo = (d) => new Date(NOW.getTime() - d * 86400_000);

const summary = (over = {}) => JSON.stringify({
  formula: 'ours-v1', scoreLabel: 'Our score', scoreWords: 'Our score starts at 100 ...', score: 81, deductions: [{ key: 'links4xx', severity: 'error', points: 6 }],
  pagesFound: 40, pagesCrawled: 38, pagesWithIssues: 12, pagesHealthy: 26,
  issues: { errors: 3, warnings: 5, notices: 9, passed: 70, total: 17 },
  issueTypes: [
    { key: 'links4xx', name: 'Links to a broken page on this site', fix: 'Change the link.', severity: 'error', scope: 'page', categoryUid: 'links', categoryName: 'Links', count: 3, pages: 3 },
    { key: 'title_long', name: 'Title longer than 60 characters', fix: 'Shorten it.', severity: 'warning', scope: 'page', categoryUid: 'meta_tags', categoryName: 'Meta Tags', count: 5, pages: 5 },
  ],
  categories: [{ uid: 'links', name: 'Links', errorsCount: 3, warningsCount: 0, noticesCount: 0 }, { uid: 'meta_tags', name: 'Meta Tags', errorsCount: 0, warningsCount: 5, noticesCount: 0 }],
  indexability: { indexable: 30, nonIndexable: 10, blockedBy: { robotsTxt: 1, metaTag: 2, xRobots: 1, nonCanonical: 3, non200Status: 3 } },
  httpStatus: { total: 38, buckets: { '1xx': 0, '2xx': 33, '3xx': 3, '4xx': 1, '5xx': 1 } },
  pageDistribution: { depth: { 0: 1, 1: 20, 2: 17 }, responseTime: { '0-0.1s': 1 }, redirects: { 0: 35, 1: 3 } },
  foundResources: { images: 50, cssSizeBytes: 1000, jsSizeBytes: 2000, total: 50 },
  foundLinks: { total: 300, internal: 250, external: 50, nofollow: 2 },
  useCases: [{ slug: 'redirect_chains', name: 'Redirect chains and loops', count: 1 }],
  coreWebVitals: { url: 'https://a.test/', realWorld: { lcp: 2100, inp: 150, cls: 0.05, fcp: 1200 }, lab: { lcp: 2600, cls: 0.02, fcp: 1300, speedIndex: 2500, tti: null, tbt: 120 }, hasData: true },
  psi: [], comparison: { previousRunId: 7, newIssues: 2, fixedIssues: 4, stillOpen: 15 },
  ...over,
});
const runRow = (id, status, over = {}) => ({ audit_run_id: id, status, phase: status === 'finished' ? 'finish' : 'crawl', started_by: 'schedule', queued_at: daysAgo(over.age ?? 0), started_at: daysAgo(over.age ?? 0), finished_at: status === 'finished' || status === 'failed' ? daysAgo(over.age ?? 0) : null, score: status === 'finished' ? 81 : null, score_formula: status === 'finished' ? 'ours-v1' : null, pages_found: 40, pages_crawled: 38, errors_found: 3, warnings_found: 5, notices_found: 9, error_plain: null, summary_json: status === 'finished' ? summary() : null, ...over });
const pageRowDb = (id, over = {}) => ({ audit_page_id: id, audit_run_id: 8, url: `https://a.test/p${id}/`, http_status: 200, depth: 1, load_ms: 120, size_bytes: 30000, title: 'A title', description: 'A description', headings_json: JSON.stringify({ h1: ['Main heading'], h2: ['Sub'] }), word_count: 600, indexable: true, noindex: false, blocked_robots: false, canonical_url: `https://a.test/p${id}/`, errors_found: 0, warnings_found: 0, notices_found: 0, img_count: 2, css_size: 100, js_size: 200, img_size: 3000, links_internal: 10, links_external: 2, inlinks: 4, inlinks_follow: 4, inlinks_nofollow: 0, redirect_count: 0, final_url: null, ...over });

function fakeRepo({ site = { site_id: SITE, tenant_id: TENANT, domain: 'a.test', seo_addon_tier: 'growth' }, runs = [], pages = [], page = null, run = null, recheck = { outcome: 'queued', auditRunId: '12' } } = {}) {
  const calls = [];
  return {
    calls,
    async site(t, s) { calls.push(['site', t, s]); return site; },
    async runs(t, s, limit) { calls.push(['runs', t, s, limit]); return runs; },
    async pages(t, s, runId) { calls.push(['pages', t, s, runId]); return pages; },
    async page(t, s, id) { calls.push(['page', t, s, id]); return page; },
    async run(t, s, id) { calls.push(['run', t, s, id]); return run; },
    async queueRecheck(t, s, u) { calls.push(['queueRecheck', t, s, u]); return recheck; },
  };
}

async function serve(repo, { gate = null, rung = 'growth', plan = planSaying({ [SITE_AUDIT_FEATURE]: entry(true, { addon: 'seo', addon_min_tier: null, min_tier: null, needs: null }) }) } = {}) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.tenant = { tenantId: TENANT }; req.platformUser = { userId: USER }; next(); });
  const seo = express.Router();
  seo.use('/seo', gate || requireSeoAddon({ loadSite: async () => (rung ? { seo_addon_tier: rung } : { seo_addon_tier: null }), getEntitlements: plan }));
  seo.use('/seo/audit', createSeoAuditRouter({ repo, now: () => NOW, log: { error: () => {} } }));
  // what routes/arion.js has further down: the old SE Ranking reads
  seo.get('/seo/audit', (req, res) => res.json({ old: true, source: req.query.source }));
  seo.get('/seo/audit/page', (req, res) => res.json({ oldPage: true }));
  app.use('/arion', seo);
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}/arion`;
  const call = async (method, p, body) => {
    const e = console.error; const w = console.warn; console.error = () => {}; console.warn = () => {};
    try {
      const r = await fetch(`${base}${p}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      return { status: r.status, json: await r.json() };
    } finally { console.error = e; console.warn = w; }
  };
  return { call, close: () => server.close() };
}

test('GET /seo/audit before any audit: says so, offers Recheck, and starts nothing', async () => {
  const repo = fakeRepo();
  const s = await serve(repo);
  try {
    const r = await s.call('GET', `/seo/audit?siteId=${SITE}`);
    assert.equal(r.status, 200);
    assert.equal(r.json.connected, true);
    assert.equal(r.json.status, 'unavailable');
    assert.equal(r.json.canRecheck, true);
    assert.ok(!repo.calls.some((c) => c[0] === 'queueRecheck'), 'a page view never queues an audit');
    assert.deepEqual(repo.calls.map((c) => c[0]), ['site', 'runs']);
  } finally { s.close(); }
});

test('GET /seo/audit while the first audit runs: running, with the run named', async () => {
  const s = await serve(fakeRepo({ runs: [runRow(3, 'running')] }));
  try {
    const r = await s.call('GET', `/seo/audit?siteId=${SITE}`);
    assert.equal(r.json.status, 'running');
    assert.equal(r.json.recheck.running, true);
    assert.equal(r.json.auditId, '3');
  } finally { s.close(); }
});

test('GET /seo/audit with finished audits: the page\'s shape, our score labelled ours, history, deltas, pages, nothing from a vendor', async () => {
  const runs = [runRow(9, 'running'), runRow(8, 'finished', { age: 1, score: 81 }), runRow(7, 'finished', { age: 8, score: 75, errors_found: 6, pages_crawled: 35, summary_json: summary({ issues: { errors: 6, warnings: 5, notices: 9, passed: 65, total: 20 } }) }), runRow(5, 'finished', { age: 40, score: 60 })];
  const pages = [pageRowDb(1, { errors_found: 2, warnings_found: 1 }), pageRowDb(2), pageRowDb(3, { http_status: 301, redirect_count: 2, final_url: 'https://a.test/p1/', notices_found: 1 })];
  const repo = fakeRepo({ runs, pages });
  const s = await serve(repo);
  try {
    const { json } = await s.call('GET', `/seo/audit?siteId=${SITE}`);
    assert.equal(json.status, 'complete');
    assert.equal(json.auditId, '8');
    assert.equal(json.healthScore, 81);
    assert.equal(json.healthScoreSource, 'ours');
    assert.equal(json.scoreLabel, 'Our score');
    assert.equal(json.scoreFormula.version, 'ours-v1');
    assert.match(json.scoreFormula.words, /Our score/);
    assert.equal(json.pagesCrawled, 38);
    assert.deepEqual(json.issues, { errors: 3, warnings: 5, notices: 9, passed: 70, total: 17 });
    assert.deepEqual(json.deltas, { healthScore: 6, errors: -3, warnings: 0, notices: 0, crawled: 3, passed: 5 });
    assert.equal(json.history.current.auditRunId, '8');
    assert.equal(json.history.weekly.auditRunId, '7', 'the audit a week ago');
    assert.equal(json.history.monthly.auditRunId, '5');
    assert.equal(json.history.quarterly, undefined, 'no audit 90 days ago');
    assert.deepEqual(json.topIssues[0], { slug: 'links4xx', name: 'Links to a broken page on this site', severity: 'error', count: 3, category: 'links', categoryName: 'Links', pages: 3, fix: 'Change the link.' });
    assert.equal(json.allIssues.length, 2);
    assert.equal(json.issueCategories[1].name, 'Meta Tags');
    assert.equal(json.pages.length, 3);
    assert.deepEqual(Object.keys(json.pages[0]).sort(), ['blockedRobots', 'canonical', 'cssSize', 'depth', 'description', 'descriptionLen', 'errors', 'h1', 'id', 'imgCount', 'imgSize', 'indexable', 'inlinks', 'inlinksFollow', 'inlinksNofollow', 'jsSize', 'loadMs', 'noindex', 'notices', 'outlinksExternal', 'outlinksInternal', 'redirectCount', 'redirectUrl', 'size', 'status', 'title', 'titleLen', 'totalLinks', 'url', 'warnings', 'wordsCount'].sort(), 'every field the Crawled Pages table reads');
    assert.equal(json.pages[0].h1, 'Main heading');
    assert.equal(json.pages[2].redirectUrl, 'https://a.test/p1/');
    assert.deepEqual(json.topPagesByIssues.map((p) => p.id), [1, 3]);
    assert.equal(json.indexability.blockedBy.xRobots, 1);
    assert.equal(json.coreWebVitals.realWorld.lcp, 2100);
    assert.equal(json.domain, null, 'no vendor\'s domain trust');
    assert.equal(json.recheck.running, true, 'a newer audit is running; the finished one still shows');
    assert.equal(json.nextScheduledDate, nextScheduled(daysAgo(1), 'growth'));
    assert.equal(json.comparison.fixedIssues, 4);
    assert.doesNotMatch(JSON.stringify(json), /se ?ranking|domain ?trust/i);
    assert.deepEqual(repo.calls.find((c) => c[0] === 'pages'), ['pages', TENANT, SITE, 8]);
  } finally { s.close(); }
});

test('GET /seo/audit after a failed audit: the last finished one still shows, with the failure in plain words', async () => {
  const json = shapeAudit({ runs: [runRow(9, 'failed', { error_plain: "We couldn't reach the website." }), runRow(8, 'finished', { age: 3 })], pages: [], site: { seo_addon_tier: 'starter' }, now: NOW });
  assert.equal(json.status, 'complete');
  assert.equal(json.lastFailure.message, "We couldn't reach the website.");
  assert.equal(json.nextScheduledDate, nextScheduled(daysAgo(3), 'starter'));
  assert.equal(new Date(json.nextScheduledDate).getTime() - daysAgo(3).getTime(), 30 * 86400_000, 'monthly on Starter');
  const none = shapeAudit({ runs: [runRow(4, 'failed', { error_plain: 'The website took too long to answer.' })], pages: [], site: {}, now: NOW });
  assert.equal(none.status, 'unavailable');
  assert.equal(none.message, 'The website took too long to answer.');
});

test('GET /seo/audit/page: the drawer\'s fields from our page row, its issues by name; an unknown id is unavailable', async () => {
  const page = {
    ...pageRowDb(5), title_count: 1, in_sitemap: 1, found_via: 'link', meta_robots: null, x_robots: 'noindex', nofollow: false, duplicate_content: true, lang: 'en', hreflang_json: '[]',
    redirect_chain_json: null, redirect_loop: false, schema_types: 'Plumber, WebSite', facts_json: JSON.stringify({ viewport: 'width=device-width' }),
    assets_json: JSON.stringify({ img: [{ u: 'https://a.test/i.png', alt: null, size: 5000 }], css: [{ u: 'https://a.test/s.css', size: 100 }], js: ['https://a.test/a.js'] }),
    outlinks_json: JSON.stringify([{ u: 'https://a.test/x/', t: 'X', nf: 1, ext: 0 }, { u: 'https://b.test/', t: 'B', nf: 0, ext: 1 }]),
    inlinks_json: JSON.stringify([{ url: 'https://a.test/', anchor: 'Home', nofollow: false }]),
    broken_links_json: JSON.stringify([{ url: 'https://a.test/gone/', anchor: 'Gone', status: 404, external: false }]),
    psi_json: JSON.stringify({ mobile: { scores: { performance: 88 } } }), links_nofollow: 1, img_no_alt: 1, css_count: 1, js_count: 1, fetch_error: null, fetched_at: NOW,
  };
  const repo = fakeRepo({ page: { page, run: { audit_run_id: 8, summary_json: summary() }, issues: [{ issue_key: 'links4xx', category: 'links', severity: 'error', http_status: null, detail_plain: '1 link on this page goes to a broken page on this site.', first_seen_run_id: 8 }] } });
  const s = await serve(repo);
  try {
    const { json } = await s.call('GET', `/seo/audit/page?siteId=${SITE}&pageId=5`);
    assert.equal(json.status, 'complete');
    assert.equal(json.pageId, '5');
    const p = json.page;
    assert.equal(p.url, 'https://a.test/p5/');
    assert.equal(p.status, 200);
    assert.equal(p.title_len, 7);
    assert.equal(p.xrobots, 'noindex');
    assert.equal(p.duplicate_content, true);
    assert.deepEqual(p.h1, ['Main heading']);
    assert.deepEqual(p.schema, ['Plumber', 'WebSite']);
    assert.deepEqual(p.img, [{ url: 'https://a.test/i.png', alt: null, size: 5000 }]);
    assert.deepEqual(p.js, [{ url: 'https://a.test/a.js', size: null }]);
    assert.deepEqual(p.outlinks, [{ url: 'https://a.test/x/', anchor: 'X', nofollow: true, external: false }, { url: 'https://b.test/', anchor: 'B', nofollow: false, external: true }]);
    assert.equal(p.inlinks_list[0].anchor, 'Home');
    assert.equal(p.broken_links[0].status, 404);
    assert.equal(p.speed.mobile.scores.performance, 88);
    assert.deepEqual(json.issues, [{ slug: 'links4xx', name: 'Links to a broken page on this site', severity: 'error', count: 1, category: 'links', categoryName: 'Links', description: '1 link on this page goes to a broken page on this site.', fix: 'Change the link.', isNew: true }]);
    assert.deepEqual(repo.calls.find((c) => c[0] === 'page'), ['page', TENANT, SITE, '5']);
    const unknown = await s.call('GET', `/seo/audit/page?siteId=${SITE}&pageId=abc`);
    assert.equal(unknown.json.status, 'unavailable');
    assert.equal((await s.call('GET', `/seo/audit/page?siteId=${SITE}`)).status, 400);
  } finally { s.close(); }
});

test('POST /seo/audit/recheck: queued (202), already running (200), too soon (429 with the time), no address (409); the signed-in user is recorded', async () => {
  const repo = fakeRepo();
  const s = await serve(repo);
  try {
    const q = await s.call('POST', '/seo/audit/recheck', { siteId: SITE });
    assert.equal(q.status, 202);
    assert.deepEqual(q.json, { status: 'queued', auditRunId: '12', message: 'The site audit is queued. A small website is usually done within a few minutes; a big one takes longer.' });
    assert.deepEqual(repo.calls.find((c) => c[0] === 'queueRecheck'), ['queueRecheck', TENANT, SITE, USER]);
  } finally { s.close(); }
  const running = await serve(fakeRepo({ recheck: { outcome: 'running', auditRunId: '11' } }));
  try {
    const r = await running.call('POST', '/seo/audit/recheck', { siteId: SITE });
    assert.equal(r.status, 200);
    assert.equal(r.json.alreadyRunning, true);
  } finally { running.close(); }
  const soon = await serve(fakeRepo({ recheck: { outcome: 'too_soon', retryAt: '2026-10-16T12:40:00.000Z' } }));
  try {
    const r = await soon.call('POST', '/seo/audit/recheck', { siteId: SITE });
    assert.equal(r.status, 429);
    assert.equal(r.json.error.code, 'RECHECK_TOO_SOON');
    assert.equal(r.json.error.retryAt, '2026-10-16T12:40:00.000Z');
    assert.match(r.json.error.message, new RegExp(`${RECHECK_GAP_MINUTES} minutes`));
  } finally { soon.close(); }
  const noAddr = await serve(fakeRepo({ site: { site_id: SITE, tenant_id: TENANT, domain: '', seo_addon_tier: 'growth' } }));
  try {
    assert.equal((await noAddr.call('POST', '/seo/audit/recheck', { siteId: SITE })).status, 409);
  } finally { noAddr.close(); }
});

test('GET /seo/audit/runs and /runs/:id: the site\'s history; one audit\'s issues marked new or still open', async () => {
  const run = runRow(8, 'finished');
  const repo = fakeRepo({ runs: [runRow(9, 'failed', { error_plain: "We couldn't reach the website." }), run], run: { run, issues: [{ url: 'https://a.test/', issue_key: 'links4xx', category: 'links', severity: 'error', http_status: null, detail_plain: 'x', first_seen_run_id: 8 }, { url: 'https://a.test/b/', issue_key: 'title_long', category: 'meta_tags', severity: 'warning', http_status: null, detail_plain: null, first_seen_run_id: 5 }] } });
  const s = await serve(repo);
  try {
    const list = await s.call('GET', `/seo/audit/runs?siteId=${SITE}&limit=5`);
    assert.deepEqual(list.json.data.map((r) => [r.auditRunId, r.status, r.message]), [['9', 'failed', "We couldn't reach the website."], ['8', 'finished', null]]);
    assert.deepEqual(repo.calls.find((c) => c[0] === 'runs'), ['runs', TENANT, SITE, 5]);
    const one = await s.call('GET', `/seo/audit/runs/8?siteId=${SITE}`);
    assert.equal(one.json.data.scoreLabel, 'Our score');
    assert.deepEqual(one.json.data.issues.map((i) => [i.slug, i.name, i.isNew]), [['links4xx', 'Links to a broken page on this site', true], ['title_long', 'Title longer than 60 characters', false]]);
    assert.equal((await s.call('GET', `/seo/audit/runs/abc?siteId=${SITE}`)).status, 404);
  } finally { s.close(); }
});

test('?source=se_ranking passes on to the old SE Ranking reads (the side by side month); only the switch-off is read', async () => {
  const repo = fakeRepo();
  const s = await serve(repo);
  try {
    assert.deepEqual((await s.call('GET', `/seo/audit?siteId=${SITE}&source=se_ranking`)).json, { old: true, source: 'se_ranking' });
    assert.deepEqual((await s.call('GET', `/seo/audit/page?siteId=${SITE}&pageId=1&source=se_ranking`)).json, { oldPage: true });
    assert.deepEqual(repo.calls.map((c) => c[0]), ['site', 'site'], 'the site row (its switch-off) and nothing of the audit');
  } finally { s.close(); }
});

test('the gate in front: no SEO add-on is refused before the router; a recheck on an undecided plan is held; every path names arion_seo_site_audit', async () => {
  assert.deepEqual(seoFeatureFor('/audit', 'GET'), { key: SITE_AUDIT_FEATURE, intent: 'read' });
  assert.deepEqual(seoFeatureFor('/audit/recheck', 'POST'), { key: SITE_AUDIT_FEATURE, intent: 'spend' });
  assert.deepEqual(seoFeatureFor('/audit/runs/4', 'GET'), { key: SITE_AUDIT_FEATURE, intent: 'read' });
  const repo = fakeRepo();
  const noAddon = await serve(repo, { rung: null });
  try {
    const r = await noAddon.call('GET', `/seo/audit?siteId=${SITE}`);
    assert.equal(r.status, 403);
    assert.equal(r.json.error.code, 'SEO_ADDON_REQUIRED');
    assert.equal(repo.calls.length, 0);
  } finally { noAddon.close(); }
  const undecided = await serve(repo, { plan: planSaying({ [SITE_AUDIT_FEATURE]: entry(null, { addon: 'seo', addon_min_tier: null, min_tier: null }) }) });
  try {
    const r = await undecided.call('POST', '/seo/audit/recheck', { siteId: SITE });
    assert.equal(r.status, 503);
    assert.equal(r.json.feature, SITE_AUDIT_FEATURE);
    assert.ok(!repo.calls.some((c) => c[0] === 'queueRecheck'), 'held: nothing queued');
    assert.equal((await undecided.call('GET', `/seo/audit?siteId=${SITE}`)).status, 200, 'a read runs on the site\'s add-on');
  } finally { undecided.close(); }
  const refused = await serve(repo, { plan: planSaying({ [SITE_AUDIT_FEATURE]: entry(false, { addon: 'seo', addon_min_tier: null, min_tier: null, needs: 'ARION' }) }) });
  try {
    assert.equal((await refused.call('POST', '/seo/audit/recheck', { siteId: SITE })).status, 403);
  } finally { refused.close(); }
});

test('routes/arion.js mounts our router after the SEO gate and before the old SE Ranking audit handler', () => {
  const src = fs.readFileSync(path.join(ROOT, 'routes', 'arion.js'), 'utf8');
  const gate = src.indexOf("router.use('/seo', requireSeoAddon());");
  const mount = src.indexOf("router.use('/seo/audit', seoAuditRouter);");
  const old = src.indexOf("router.get('/seo/audit',");
  assert.ok(gate > 0 && mount > gate && old > mount, `gate ${gate} < mount ${mount} < old handler ${old}`);
  assert.match(src, /import seoAuditRouter from '\.\/arion\/seoAudit\.js';/);
});

test('the repository\'s SQL is scoped by business and site, and a recheck is queued under a lock with the one-hour gap', async () => {
  const calls = [];
  const pool = {
    request() {
      const inputs = {};
      const req = {
        input(n, a, b) { inputs[n] = arguments.length >= 3 ? b : a; return req; },
        async query(text) {
          calls.push({ text, inputs: { ...inputs } });
          if (/FROM arion\.seo_audit_page/.test(text) && /TOP 1 \*/.test(text)) return { recordset: [{ audit_page_id: 5, audit_run_id: 8, url: 'https://a.test/' }] };
          if (/BEGIN TRAN/.test(text)) return { recordset: [{ outcome: 'queued', audit_run_id: 13, retry_at: null }] };
          return { recordset: [] };
        },
      };
      return req;
    },
  };
  const repo = createAuditSeoRepo(async () => pool);
  await repo.runs(TENANT, SITE);
  assert.match(calls[0].text, /WHERE tenant_id = @tenantId AND site_id = @siteId/);
  await repo.pages(TENANT, SITE, 8);
  assert.match(calls[1].text, /audit_run_id = @runId AND tenant_id = @tenantId AND site_id = @siteId AND kind = N'page'/);
  const found = await repo.page(TENANT, SITE, '5');
  assert.equal(found.page.audit_page_id, 5);
  assert.match(calls[2].text, /audit_page_id = @pageId AND tenant_id = @tenantId AND site_id = @siteId/);
  const q = await repo.queueRecheck(TENANT, SITE, USER);
  assert.deepEqual(q, { outcome: 'queued', auditRunId: '13', retryAt: undefined });
  const qt = calls.find((c) => /BEGIN TRAN/.test(c.text));
  assert.match(qt.text, /UPDLOCK, HOLDLOCK/);
  assert.match(qt.text, /started_by = N'by_hand'/);
  assert.equal(qt.inputs.gap, RECHECK_GAP_MINUTES);
  assert.equal(qt.inputs.userId, USER);
});

test('a site this business does not own: 404 on every path, and nothing past the site lookup is read or queued', async () => {
  const repo = fakeRepo({ site: null, runs: [runRow(8, 'finished')], page: { page: pageRowDb(5), issues: [], run: runRow(8, 'finished') }, run: { run: runRow(8, 'finished'), issues: [] } });
  const s = await serve(repo);
  try {
    for (const [m, p] of [['GET', `/seo/audit?siteId=${SITE}`], ['GET', `/seo/audit/page?siteId=${SITE}&pageId=5`], ['POST', '/seo/audit/recheck'], ['GET', `/seo/audit/runs?siteId=${SITE}`], ['GET', `/seo/audit/runs/8?siteId=${SITE}`]]) {
      const r = await s.call(m, p, m === 'POST' ? { siteId: SITE } : undefined);
      assert.equal(r.status, 404, `${m} ${p}`);
      assert.equal(r.json.error.code, 'NOT_FOUND');
    }
    assert.deepEqual([...new Set(repo.calls.map((c) => c[0]))], ['site'], 'only the site lookup ran');
    assert.ok(repo.calls.every((c) => c[1] === TENANT && c[2] === SITE), 'asked with the resolved business and the site');
  } finally { s.close(); }
});

test('the site lookup and one audit read are scoped by business and site in SQL (an audit id alone opens nothing)', async () => {
  const calls = [];
  const pool = {
    request() {
      const inputs = {};
      const req = {
        input(n, a, b) { inputs[n] = arguments.length >= 3 ? b : a; return req; },
        async query(text) { calls.push({ text, inputs: { ...inputs } }); return { recordset: [] }; },
      };
      return req;
    },
  };
  const repo = createAuditSeoRepo(async () => pool);
  assert.equal(await repo.site(TENANT, SITE), null);
  assert.match(calls[0].text, /FROM arion\.site WHERE tenant_id = @tenantId AND site_id = @siteId/);
  assert.equal(await repo.run(TENANT, SITE, '8'), null, 'a run of another business or site is not found');
  assert.match(calls[1].text, /WHERE audit_run_id = @runId AND tenant_id = @tenantId AND site_id = @siteId/);
  assert.equal(calls.length, 2, 'no issue rows are read for a run that is not this site\'s');
  assert.deepEqual([calls[1].inputs.tenantId, calls[1].inputs.siteId], [TENANT, SITE]);
});
