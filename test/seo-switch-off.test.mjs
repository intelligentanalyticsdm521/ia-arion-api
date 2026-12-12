// The per-site switch-off from SE Ranking (scope SEO sections 5.7 and 8):
// lib/seoOwn/switchOff.js and scripts/_seo_switch_off_site.mjs, built and
// never run by an agent. The checks (pure), the dry run that writes nothing,
// the printout that hands the lead the SE Ranking project id, and the rank
// routes reading the flag (a switched site never passes on to SE Ranking).
// --apply flagging a site is proved on real SQL in
// test/seo-reports-dev-db.test.mjs.
//
// MUTATIONS (run by hand 2026-10-16; each RED on the named test, restored, GREEN):
//   M5 lib/seoOwn/switchOff.js `if (!apply && !record) return { written: false, switched: false };`
//      removed                                          -> "W1 a dry run writes nothing" RED
//   M6 routes/arion/seoRank.js `if (isSwitchedOff(site)) return { pool, tenantId, siteId, site };`
//      removed                                          -> "F1 a switched site" RED
//   M7 lib/seoOwn/switchOff.js readings check `firstAge >= SIDE_BY_SIDE_DAYS` -> `true`
//                                                       -> "C1 the checks" RED
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import { evaluateChecks, recordSwitchOff, isSwitchedOff, SIDE_BY_SIDE_DAYS } from '../lib/seoOwn/switchOff.js';
import { parseArgs, formatResult } from '../scripts/_seo_switch_off_site.mjs';
import { buildSeoRankRouter } from '../routes/arion/seoRank.js';
import { createRankRowsCache } from '../lib/seoOwn/rankRead.js';

const NOW = new Date('2026-12-01T12:00:00Z');
const ago = (n) => new Date(NOW.getTime() - n * 86400000);
const GOOD = { activeKeywords: 12, recentFeedReadings: 40, firstFeedDay: ago(40), lastAuditAt: ago(5), recentAiAnswers: 8, linksInstalled: true, lastLinkDay: ago(20) };

test('C1 the checks: keywords, readings (side by side a month first), audit, links, AI; each says why in words', () => {
  const all = evaluateChecks(GOOD, { seo_addon_tier: 'growth' }, NOW);
  assert.deepEqual(all.map((c) => c.key), ['keywords', 'readings', 'audit', 'links', 'ai']);
  assert.ok(all.every((c) => c.passed), JSON.stringify(all));
  const young = evaluateChecks({ ...GOOD, firstFeedDay: ago(10) }, { seo_addon_tier: 'growth' }, NOW);
  const r = young.find((c) => c.key === 'readings');
  assert.equal(r.passed, false, `the two run side by side for ${SIDE_BY_SIDE_DAYS} days first`);
  assert.match(r.detail, /first rank check was 10 days ago/);
  const none = evaluateChecks({ activeKeywords: 0, recentFeedReadings: 0, firstFeedDay: null, lastAuditAt: null, recentAiAnswers: 0, linksInstalled: false, lastLinkDay: null }, { seo_addon_tier: 'authority' }, NOW);
  assert.ok(none.every((c) => !c.passed));
  assert.match(none.find((c) => c.key === 'links').detail, /migration 083/);
  const starter = evaluateChecks({ ...GOOD, recentAiAnswers: 0 }, { seo_addon_tier: 'starter' }, NOW).find((c) => c.key === 'ai');
  assert.equal(starter.passed, true);
  assert.match(starter.detail, /no AI answer checks/);
  const stale = evaluateChecks({ ...GOOD, lastAuditAt: ago(60) }, { seo_addon_tier: 'growth' }, NOW).find((c) => c.key === 'audit');
  assert.equal(stale.passed, false);
});

test('C2 links on Essentials (D-SEO-RII-NO-LINK-CHECK): a Bing check passes; none fails and says Bing is the only route on that plan', () => {
  const okEss = evaluateChecks({ ...GOOD, recentAiAnswers: 0 }, { seo_addon_tier: 'essentials' }, NOW);
  assert.ok(okEss.every((c) => c.passed), 'an Essentials site with a link check of ours passes every check');
  const noneEss = evaluateChecks({ ...GOOD, lastLinkDay: null }, { seo_addon_tier: 'essentials' }, NOW).find((c) => c.key === 'links');
  assert.equal(noneEss.passed, false, 'still a fail: the Portal links card would have nothing of ours');
  assert.match(noneEss.detail, /^No link check of ours for the site's own domain\./);
  assert.match(noneEss.detail, /essentials plan it comes only from Bing Webmaster Tools/);
  assert.match(noneEss.detail, /Growth and Authority only/);
  const noneGrowth = evaluateChecks({ ...GOOD, lastLinkDay: null }, { seo_addon_tier: 'growth' }, NOW).find((c) => c.key === 'links');
  assert.match(noneGrowth.detail, /data feed \(quarterly on Growth, monthly on Authority\) or from Bing/);
  const old = evaluateChecks({ ...GOOD, lastLinkDay: ago(121) }, { seo_addon_tier: 'essentials' }, NOW).find((c) => c.key === 'links');
  assert.equal(old.passed, false, 'older than 120 days does not count');
});

/** A pool that fails the test the moment anything touches it. */
const untouchable = new Proxy({}, { get(_t, k) { throw new Error(`the dry run touched the database (${String(k)})`); } });

test('W1 a dry run writes nothing: the database is never touched, passed checks or not', async () => {
  const site = { site_id: 'S', tenant_id: 'T', se_ranking_project_id: '555' };
  const passing = evaluateChecks(GOOD, { seo_addon_tier: 'growth' }, NOW);
  assert.deepEqual(await recordSwitchOff(untouchable, { site, requestedBy: 'x', checks: passing }), { written: false, switched: false });
  assert.deepEqual(await recordSwitchOff(untouchable, { site, requestedBy: 'x', checks: [{ passed: false }] }), { written: false, switched: false });
});

test('A1 the script: dry run by default, --apply needs who asked, and the printout hands over the project id only after a switch', () => {
  const site = '5a7e0000-0000-4000-8000-0000000000d1';
  assert.deepEqual(parseArgs(['--site', site]), { siteId: site, apply: false, record: false, by: null, help: false, errors: [] });
  assert.ok(parseArgs(['--site', site, '--apply']).errors.some((e) => /--by/.test(e)));
  assert.ok(parseArgs([]).errors.some((e) => /--site/.test(e)));
  assert.ok(parseArgs(['--site', 'nope']).errors.length);
  const row = { site_id: site, domain: 'client.example', seo_addon_tier: 'growth', se_ranking_project_id: '555' };
  const checks = evaluateChecks(GOOD, row, NOW);
  const dry = formatResult({ site: row, checks, allPassed: true, written: false, switched: false, projectId: '555' }, { apply: false });
  assert.match(dry, /Dry run: nothing was written\./);
  assert.doesNotMatch(dry, /555/, 'a dry run does not hand over the project id');
  const applied = formatResult({ site: row, checks, allPassed: true, written: true, switched: true, projectId: '555', switchOffId: '3' }, { apply: true });
  assert.match(applied, /Switched off SE Ranking \(arion\.seo_switch_off 3\)/);
  assert.match(applied, /delete BY HAND in SE Ranking after the side by side month: 555/);
  const refused = formatResult({ site: row, checks: [{ passed: false, label: 'x', detail: 'y' }], allPassed: false, written: true, switched: false, projectId: '555', switchOffId: '4' }, { apply: true });
  assert.match(refused, /the site was NOT switched/);
  assert.doesNotMatch(refused, /555/);
  assert.equal(isSwitchedOff({ seo_se_ranking_off_at: new Date() }), true);
  assert.equal(isSwitchedOff({ seo_se_ranking_off_at: null }), false);
});

// ── the rank routes read the flag ───────────────────────────────────────────

const SITE = '5a7e0000-0000-4000-8000-0000000000d2';
const TENANT = '7e000000-0000-4000-8000-0000000000d2';
const emptyPool = { request() { const r = { input() { return r; }, async query() { return { recordset: [], recordsets: [[], []] }; } }; return r; } };

async function serve(site) {
  const app = express();
  app.use((req, _res, next) => { req.tenant = { tenantId: TENANT }; next(); });
  const seo = express.Router();
  seo.use(buildSeoRankRouter({
    rowsCache: createRankRowsCache({ ttlMs: 0 }),
    getPool: async () => emptyPool,
    loadSite: async (_p, t, s) => (t === TENANT && s === SITE ? site : null),
    readAiCards: async () => [], readOwnLinks: async () => null,
    toSiteSummary: (row) => ({ siteId: row.site_id }), now: () => NOW, env: {},
  }));
  seo.get('/seo/rankings', (req, res) => res.json({ old: true }));
  app.use('/arion', seo);
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}/arion`;
  return { get: async (p) => (await fetch(base + p)).json(), close: () => new Promise((r) => server.close(r)) };
}

test('F1 a switched site is answered from our tables even with no reading yet, ?source=se_ranking included; a site not switched still passes on', async () => {
  const base = { site_id: SITE, tenant_id: TENANT, domain: 'client.example', seo_addon_tier: 'growth', se_ranking_project_id: '555' };
  const on = await serve({ ...base, seo_se_ranking_off_at: new Date('2026-11-30T00:00:00Z') });
  try {
    const r = await on.get(`/seo/rankings?siteId=${SITE}`);
    assert.equal(r.old, undefined, 'never the SE Ranking read');
    assert.equal(r.dataSource, 'ours');
    const forced = await on.get(`/seo/rankings?siteId=${SITE}&source=se_ranking`);
    assert.equal(forced.old, undefined, '?source=se_ranking is answered from our tables too');
  } finally { await on.close(); }
  const off = await serve({ ...base, seo_se_ranking_off_at: null });
  try {
    assert.equal((await off.get(`/seo/rankings?siteId=${SITE}`)).old, true, 'side by side: no reading of ours yet passes on');
    assert.equal((await off.get(`/seo/rankings?siteId=${SITE}&source=se_ranking`)).old, true);
  } finally { await off.close(); }
});
