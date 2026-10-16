// Where the reads of se_ranking_project_id now ask our tables first (SEO
// without SE Ranking, run 3), and where onboarding writes our keywords first.
// The reads themselves run for real in seo-tracked-writes-dev-db.test.mjs;
// here: each caller is wired to them, in the right order, with the SE Ranking
// read kept as the fallback (nothing deleted), and no vendor name on screen.
//
// MUTATIONS (run by hand 2026-10-16, each RED then restored GREEN):
//   - /seo/project/create calls configureForTier before our keywords -> "ours first in every onboarding caller" RED
//   - the checklist's done back to the project id only               -> "the checklist" RED
//   - buildIntelContext no longer passes ownSeo                       -> "the Intelligence context" RED
//   - writeOnboardingKeywords lets a database error out               -> "never throws" RED
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeOnboardingKeywords, questionnaireForKeywords, buildBootstrapKeywords } from '../lib/seoOnboarding.js';
import { trackingSource } from '../lib/seoOwn/tracking.js';
import { ownRankNumbers, countSchemaTypes } from '../lib/intelligence/ownSeo.js';
import { REPORT_SOURCE } from '../lib/intelligence/index.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const strip = (s) => s.replace(/^\s*\/\/.*$/gm, '');

test('ours first in every onboarding caller: our keywords are written before SE Ranking is asked', () => {
  const arion = strip(read('routes/arion.js'));
  for (const route of ["router.post('/seo/project/create'", "router.post('/seo/project/reconfigure'"]) {
    const at = arion.indexOf(route);
    assert.ok(at > 0, route);
    const body = arion.slice(at, arion.indexOf('router.', at + 20));
    const ours = body.indexOf('writeOnboardingKeywords(pool');
    const vendor = body.indexOf('configureForTier(site');
    assert.ok(ours > 0 && vendor > ours, `${route}: ours, then SE Ranking`);
    assert.ok(body.indexOf('persistResult(pool') > vendor, `${route}: the project id is still recorded (the SE Ranking write stays)`);
  }
  const internal = strip(read('routes/internal.js'));
  const at = internal.indexOf("router.post('/runner/advance/configure-seo'");
  const body = internal.slice(at, internal.indexOf('router.post(', at + 20));
  assert.ok(body.indexOf('writeOnboardingKeywords(') > 0 && body.indexOf('configureForTier(site') > body.indexOf('writeOnboardingKeywords('), 'the runner: ours, then SE Ranking');
});

test('writeOnboardingKeywords never throws, and writes nothing for a site with no SEO rung', async () => {
  const broken = { request() { const r = { input() { return r; }, async query() { throw new Error('db down'); } }; return r; } };
  const r = await writeOnboardingKeywords(broken, { tenantId: 't', siteId: 's', site: { questionnaire: { services: ['Drain cleaning'] } }, tier: 'growth' });
  assert.equal(r.ok, false);
  assert.deepEqual(r.added, []);
  let asked = 0;
  const counting = { request() { asked++; const q = { input() { return q; }, async query() { return { recordset: [] }; } }; return q; } };
  const none = await writeOnboardingKeywords(counting, { tenantId: 't', siteId: 's', site: {}, tier: 'lite' });
  assert.equal(none.skipped, 'no_seo_tier');
  assert.equal(asked, 0);
});

test('the signup questionnaire\'s words map to the starter keywords', () => {
  const q = questionnaireForKeywords({ industry: 'Plumbing', services: ['Drain cleaning'], location: 'Fargo, ND and nearby' });
  assert.equal(q.service_area, 'Fargo, ND and nearby');
  const kws = buildBootstrapKeywords({}, q, 10);
  assert.ok(kws.includes('drain cleaning fargo'));
  assert.ok(kws.includes('plumbing near me'));
  assert.deepEqual(questionnaireForKeywords(null), {});
});

test('the checklist, the integrations status and the overview ask our tables first, the project id the fallback', () => {
  const arion = strip(read('routes/arion.js'));
  const checklist = arion.slice(arion.indexOf("router.get('/onboarding/checklist'"), arion.indexOf("router.get('/sites/:siteId/integrations-status'"));
  assert.match(checklist, /seoTrackingFor\(pool, s, \{ tenantId \}\)/, 'the checklist');
  assert.match(checklist, /label: 'Set up SEO tracking',\s+required: false, done: seoTracking\.tracking/, 'the checklist');
  assert.doesNotMatch(checklist, /SE Ranking/, 'no vendor name on the checklist');
  const status = arion.slice(arion.indexOf("router.get('/sites/:siteId/integrations-status'"), arion.indexOf('function toSiteSummary'));
  assert.match(status, /se_ranking_project_created: seoTracking\.tracking,/);
  assert.match(status, /seo_tracking_source: seoTracking\.source,/);
  const overview = arion.slice(arion.indexOf("router.get('/overview'"), arion.indexOf("router.get('/overview'") + 9000);
  assert.match(overview, /const seoConnected = seoTracking\.tracking;/);
  assert.match(overview, /trackingSource: seoTracking\.source,/);
  // the fallback is kept inside the helper, never deleted
  const helper = read('lib/seoOwn/tracking.js');
  assert.match(helper, /if \(seRankingProjectId\) return 'se_ranking';/);
});

test('Market Monitor suggestions: the competitor list from our tables first, the SE Ranking list the fallback', () => {
  const arion = strip(read('routes/arion.js'));
  const at = arion.indexOf("router.get('/seo/market-monitor/suggestions'");
  assert.ok(at > 0);
  const body = arion.slice(at, arion.indexOf('router.', at + 30));
  const ours = body.indexOf('await hasOwnCompetitors(pool, { tenantId, siteId })');
  const fallback = body.indexOf('if (!competitors) {');
  assert.ok(ours > 0, 'our competitor list is asked');
  assert.ok(fallback > ours, 'the SE Ranking list only when ours has none');
  assert.ok(body.indexOf("seRankingRaw('GET'", fallback) > fallback, 'the SE Ranking read is kept, inside the fallback');
});

test('tracking: a switched-off site is answered by our tables only', async () => {
  const { seoTrackingFor } = await import('../lib/seoOwn/tracking.js');
  const empty = { request() { const q = { input() { return q; }, async query() { return { recordset: [{ keywords: 0, readings: 0 }] }; } }; return q; } };
  const on = await seoTrackingFor(empty, { site_id: 's', tenant_id: 't', se_ranking_project_id: '1' });
  assert.equal(on.source, 'se_ranking');
  const off = await seoTrackingFor(empty, { site_id: 's', tenant_id: 't', se_ranking_project_id: '1', seo_se_ranking_off_at: new Date() });
  assert.equal(off.tracking, false, 'switched off: the project id no longer answers');
});

test('trackingSource: ours, then the SE Ranking project id, else nothing', () => {
  assert.equal(trackingSource({ onOurTables: true }, null), 'ours');
  assert.equal(trackingSource({ onOurTables: true }, '1'), 'ours');
  assert.equal(trackingSource({ onOurTables: false }, '1'), 'se_ranking');
  assert.equal(trackingSource(null, '1'), 'se_ranking');
  assert.equal(trackingSource({ onOurTables: false }, null), null);
});

test('the Intelligence context reads our tables first and keeps the SE Ranking id as the fallback', () => {
  const src = strip(read('routes/arion/intelligence.js'));
  assert.match(src, /readOwnSeoForIntel\(ownPool, \{ tenantId, siteId: site\.site_id \}\)/, 'the Intelligence context');
  assert.match(src, /\n\s+ownSeo,\n/, 'the Intelligence context passes ownSeo');
  assert.match(src, /const vendorOn = hasSeoAddon && !isSwitchedOff\(site\);/, 'no fallback once switched off');
  assert.match(src, /const seRankingProjectId = vendorOn \? \(site\?\.se_ranking_project_id \|\| null\) : null;/, 'the fallback is kept until then');
  for (const f of ['competitivePresence', 'seoAuthority', 'crawlDepth', 'schemaCoverage']) {
    const c = strip(read(`lib/intelligence/${f}.js`));
    assert.match(c, /if \(ctx\?\.ownSeo\?\.(rank|audit)/, `${f} asks ours first`);
    assert.match(c, /from '\.\.\/seranking\.js'/, `${f} keeps its SE Ranking read as the fallback`);
  }
  for (const s of Object.values(REPORT_SOURCE)) assert.doesNotMatch(s, /SE Ranking/, s);
});

test('ownRankNumbers: the latest reading per engine, the best across engines, the gap as before', () => {
  const k = (id, kw) => ({ seo_keyword_id: id, keyword: kw });
  const row = (kid, comp, pos, day, engine = 'google_desktop') => ({ seo_keyword_id: kid, keyword: '', engine, place_key: '', competitor_domain: comp, checked_for: new Date(`${day}T00:00:00Z`), checked_at: `${day}T06:00:00Z`, position: pos });
  const n = ownRankNumbers({
    keywords: [k(1, 'a'), k(2, 'b'), k(3, 'c')],
    competitors: [{ seo_competitor_id: 9, domain: 'rival.test' }],
    rows: [
      row(1, null, 20, '2026-10-01'), row(1, null, 4, '2026-10-08'),            // latest wins: 4
      row(1, null, 9, '2026-10-08', 'google_mobile'),                            // best across engines: 4
      row(2, null, 40, '2026-10-08'), row(3, null, null, '2026-10-08'),
      row(1, 'rival.test', 2, '2026-10-08'), row(2, 'rival.test', 5, '2026-10-08'), row(3, 'rival.test', 1, '2026-10-08'),
    ],
  });
  assert.equal(n.tracked, 3);
  assert.equal(n.ownTop10, 1);
  assert.equal(n.competitorWin, 1, 'keyword b: the site at 40, the rival on page one');
  assert.equal(n.gapCount, 1, 'keyword c: the site not found');
  assert.equal(n.competitorRead, 3);
  assert.ok(n.ownVisibility > 0);
  assert.equal(n.competitorVisibilities.length, 1);
  assert.deepEqual(countSchemaTypes(['A, B', 'A', 'A, A', '']), [{ type: 'A', count: 3 }, { type: 'B', count: 1 }]);
});
