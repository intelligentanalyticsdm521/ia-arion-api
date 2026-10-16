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
// Skeptic pass 2026-10-16:
//   - seoAuthorityFromOurs scores a missing link check as 0 domains   -> "no link check on file" RED
//   - configureForTier's switched-off check removed                   -> "never configured in SE Ranking again" RED
//   - pullSeKeywordMeta's switched-off check removed                  -> "the Insights keyword meta" RED
//   - seoTrackingFor ignores the switch-off read from arion.site      -> "the row without the column" RED
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeOnboardingKeywords, questionnaireForKeywords, buildBootstrapKeywords, configureForTier } from '../lib/seoOnboarding.js';
import { trackingSource } from '../lib/seoOwn/tracking.js';
import { ownRankNumbers, countSchemaTypes } from '../lib/intelligence/ownSeo.js';
import { REPORT_SOURCE } from '../lib/intelligence/index.js';
import { seoAuthorityFromOurs } from '../lib/intelligence/seoAuthority.js';
import { pullSeKeywordMeta, seRankingSwitchedOff } from '../lib/insightsSnapshot.js';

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
  // Moved to lib/seoOwn/competitorPageSuggestions.js (the switched-off rule is
  // tested by behavior in seo-old-tracker-switch-off.test.mjs).
  const body = strip(read('lib/seoOwn/competitorPageSuggestions.js'));
  const ours = body.indexOf('await readOurs.hasOwnCompetitors(pool, { tenantId, siteId })');
  const fallback = body.indexOf('if (!competitors) {');
  assert.ok(ours > 0, 'our competitor list is asked');
  assert.ok(fallback > ours, 'the SE Ranking list only when ours has none');
  assert.ok(body.indexOf("await oldRaw('GET'", fallback) > fallback, 'the SE Ranking read is kept, inside the fallback');
  assert.match(strip(read('routes/arion.js')), /await competitorPageSuggestions\(\{ pool, site, tenantId, siteId \}\)/);
});

test('tracking: a switched-off site is answered by our tables only', async () => {
  const { seoTrackingFor } = await import('../lib/seoOwn/tracking.js');
  const empty = { request() { const q = { input() { return q; }, async query() { return { recordset: [{ keywords: 0, readings: 0 }] }; } }; return q; } };
  const on = await seoTrackingFor(empty, { site_id: 's', tenant_id: 't', se_ranking_project_id: '1' });
  assert.equal(on.source, 'se_ranking');
  const off = await seoTrackingFor(empty, { site_id: 's', tenant_id: 't', se_ranking_project_id: '1', seo_se_ranking_off_at: new Date() });
  assert.equal(off.tracking, false, 'switched off: the project id no longer answers');
  // The checklist and the integrations status read only their own columns:
  // the switch-off is read from arion.site with our tables (skeptic pass).
  const offInDb = { request() { const q = { input() { return q; }, async query() { return { recordset: [{ keywords: 0, readings: 0, switched_off: true }] }; } }; return q; } };
  const offRowWithout = await seoTrackingFor(offInDb, { site_id: 's', tenant_id: 't', se_ranking_project_id: '1' });
  assert.equal(offRowWithout.tracking, false, 'switched off in arion.site, the row without the column: the project id no longer answers');
  const oursInDb = { request() { const q = { input() { return q; }, async query() { return { recordset: [{ keywords: 2, readings: 1, switched_off: true }] }; } }; return q; } };
  assert.equal((await seoTrackingFor(oursInDb, { site_id: 's', tenant_id: 't', se_ranking_project_id: '1' })).source, 'ours');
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

test('the authority from our checks: no link check on file is unknown, never "0 referring domains"', () => {
  const rank = {
    keywords: [{ seo_keyword_id: 1 }, { seo_keyword_id: 2 }],
    rows: [
      { seo_keyword_id: 1, engine: 'google_desktop', place_key: '', checked_for: '2026-10-10', checked_at: '2026-10-10T03:00:00Z', position: 3, competitor_domain: null },
      { seo_keyword_id: 2, engine: 'google_desktop', place_key: '', checked_for: '2026-10-10', checked_at: '2026-10-10T03:00:00Z', position: 14, competitor_domain: null },
    ],
    competitors: [],
  };
  const none = seoAuthorityFromOurs({ siteAgeMultiplier: 1, ownSeo: { rank, links: null } });
  const rd = none.components.find((c) => c.key === 'referring_domains');
  assert.equal(rd.value, null, 'no link check on file: unknown');
  assert.match(rd.note, /no link check on file/);
  assert.ok(none.observations.some((o) => /no link check is on file yet/.test(o)));
  assert.ok(!none.observations.some((o) => /0 referring domains/.test(o)), 'never "0 referring domains"');
  assert.ok(!none.actions.some((a) => /Referring domain count is low/.test(a)), 'no advice from a number nobody read');

  const some = seoAuthorityFromOurs({ siteAgeMultiplier: 1, ownSeo: { rank, links: { referringDomains: 50 } } });
  assert.equal(some.components.find((c) => c.key === 'referring_domains').value, 50);
  assert.equal(some.score - none.score, 15, 'a full link check adds the link points; none adds nothing');
  const zero = seoAuthorityFromOurs({ siteAgeMultiplier: 1, ownSeo: { rank, links: { referringDomains: 0 } } });
  assert.equal(zero.components.find((c) => c.key === 'referring_domains').value, 0, 'a check that read 0 says 0');
  assert.ok(zero.actions.some((a) => /Referring domain count is low/.test(a)));
});

test('a site switched off SE Ranking is never configured in SE Ranking again (create, reconfigure, the runner)', async () => {
  const realFetch = globalThis.fetch;
  let asked = 0;
  globalThis.fetch = async () => { asked++; throw new Error('no network in this test'); };
  try {
    const off = { site_id: 's', tenant_id: 't', domain: 'example.test', se_ranking_project_id: '2465230', seo_se_ranking_off_at: new Date('2026-11-20T00:00:00Z') };
    const r = await configureForTier(off, 'growth');
    assert.equal(r.skipped, 'switched_off');
    assert.equal(r.projectId, null, 'nothing for a caller to record');
    assert.deepEqual(r.errors, []);
    assert.equal(asked, 0, 'no call to SE Ranking');
  } finally { globalThis.fetch = realFetch; }
});

test('the Insights keyword meta never reads SE Ranking for a site switched off it', async () => {
  const realFetch = globalThis.fetch;
  let asked = 0;
  globalThis.fetch = async () => { asked++; throw new Error('no network in this test'); };
  const poolWith = (off) => ({
    request() {
      const r = {
        input() { return r; },
        async query(text) {
          if (/insights:switched_off/.test(text)) return { recordset: [{ switched_off: off ? 1 : 0 }] };
          return { recordset: [], recordsets: [[]] };
        },
      };
      return r;
    },
  });
  try {
    const site = { site_id: 's', tenant_id: 't', se_ranking_project_id: '2465230', seo_addon_tier: 'growth' };
    const off = await pullSeKeywordMeta(site, { pool: poolWith(true) });
    assert.deepEqual(off.rows, []);
    assert.match(off.reason, /switched off/);
    assert.equal(asked, 0, 'no call to SE Ranking for a switched-off site');
    const offOnRow = await pullSeKeywordMeta({ ...site, seo_se_ranking_off_at: new Date() }, {});
    assert.match(offOnRow.reason, /switched off/);
    assert.equal(asked, 0);
    assert.equal(await seRankingSwitchedOff(poolWith(false), site), false);
    assert.equal(await seRankingSwitchedOff(null, site), false, 'no pool and no column on the row: not switched off');
    const on = await pullSeKeywordMeta(site, { pool: poolWith(false) });
    assert.doesNotMatch(String(on.reason || ''), /switched off/, 'a site not switched off goes on to the earlier tracker (the fallback)');
  } finally { globalThis.fetch = realFetch; }
});
