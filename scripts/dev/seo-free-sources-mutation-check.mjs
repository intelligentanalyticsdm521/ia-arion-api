#!/usr/bin/env node
/**
 * seo-free-sources-mutation-check.mjs — break every guard of the SEO Phase 1
 * free sources and section 6 defect fixes on purpose, and prove the test that
 * owns it goes RED (memory: feedback_mutation_test_your_guards).
 *
 * Each mutation swaps one exact string in one file, runs the owning test file,
 * requires it to FAIL, then swaps the string back (a reverse replace, so an
 * edit another session made elsewhere in the same file survives) and checks
 * the file reads as it did.
 *
 *   node scripts/dev/seo-free-sources-mutation-check.mjs
 *
 * The dev-database file (test/seo-free-sources-dev-db.test.mjs) owns the SQL
 * mutations and needs the Docker iadm-sqlserver; it skips (and the mutation is
 * reported as not caught) when the database is not there.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const UNIT = path.join(ROOT, 'test', 'seo-free-sources.test.mjs');
const DEVDB = path.join(ROOT, 'test', 'seo-free-sources-dev-db.test.mjs');
const ROUTES = path.join(ROOT, 'test', 'arion-route-features.test.mjs');

function passes(testFile) {
  try {
    execFileSync(process.execPath, ['--test', testFile], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 180000 });
    return true;
  } catch {
    return false;
  }
}

const M = [
  { name: 'Bing keyword research: the empty-phrase refusal removed', file: 'lib/bingWebmaster.js', from: "  if (!phrase) throw new Error('getKeywordStats needs a word or phrase to look up');\n", to: '', test: UNIT },
  { name: 'Bing keyword research: the phrase not sent (the old q: "")', file: 'lib/bingWebmaster.js', from: "{ q: phrase, country, language });", to: "{ q: '', country, language });", test: UNIT },
  { name: "Bing's site query list: weeks not summed per query", file: 'lib/bingWebmaster.js', from: '    cur.clicks += Number(r.Clicks || 0);', to: '    cur.clicks = Number(r.Clicks || 0);', test: UNIT },
  { name: 'Core Web Vitals: CLS not divided back from x 100', file: 'lib/seoOwn/coreWebVitals.js', from: "cls: one('cls', 100)", to: "cls: one('cls', 1)", test: UNIT },
  { name: 'Core Web Vitals: the page field data not preferred', file: 'lib/seoOwn/coreWebVitals.js', from: '  const field = page || site;', to: '  const field = fieldMetrics(row.crux_origin_json) || page;', test: UNIT },
  { name: 'Core Web Vitals: rows of another business read', file: 'lib/seoOwn/coreWebVitals.js', from: 'WHERE tenant_id = @tenantId AND site_id = @siteId', to: 'WHERE site_id = @siteId', test: DEVDB },
  { name: 'AI cards: a card with no answers claims to be checked', file: 'lib/seoOwn/aiEngineCards.js', from: 'checked: !!lastCheckedFor,', to: 'checked: true,', test: UNIT },
  { name: 'AI engines: Claude offered on Growth', file: 'lib/seoOwn/engines.js', from: "{ key: 'claude', label: 'Claude', minRung: 'authority' }", to: "{ key: 'claude', label: 'Claude', minRung: 'growth' }", test: UNIT },
  { name: 'AI cards: the current range not applied in SQL', file: 'lib/seoOwn/aiEngineCards.js', from: 'cur_answers    = SUM(CASE WHEN a.checked_for BETWEEN @cs AND @ce THEN 1 ELSE 0 END)', to: 'cur_answers    = COUNT(*)', test: DEVDB },
  { name: 'Opportunities: page two band widened to page one', file: 'lib/seoOwn/opportunities.js', from: 'items.filter((x) => x.position >= 11 && x.position <= 20)', to: 'items.filter((x) => x.position >= 4 && x.position <= 20)', test: UNIT },
  { name: 'Opportunities: position not weighted by impressions', file: 'lib/seoOwn/opportunities.js', from: 'position = SUM(CAST(position AS float) * impressions) / NULLIF(SUM(impressions), 0)\n          FROM win GROUP BY query', to: 'position = AVG(CAST(position AS float))\n          FROM win GROUP BY query', test: DEVDB },
  { name: 'Search Console runner: the window not deleted before insert (doubles on re-run)', file: 'lib/searchConsoleSync.js', from: "    .query(`DELETE FROM arion.gsc_data WHERE site_id = @siteId AND report_date BETWEEN @start AND @end;\n", to: "    .query(`SELECT 1 WHERE @start <= @end;\n", test: UNIT },
  { name: 'Search Console runner: a site with no token called anyway', file: 'lib/searchConsoleSync.js', from: "  if (!hasSearchToken(site)) return { status: 'skipped', reason: 'not_connected' };\n", to: '', test: UNIT },
  { name: 'Search Console runner: businesses without ARION synced', file: 'lib/searchConsoleSync.js', from: 'const sites = connected.filter((s) => runFor.has(String(s.tenant_id).toUpperCase()));', to: 'const sites = connected;', test: UNIT },
  { name: 'Search Console summary: total rows not preferred (total + detail summed)', file: 'lib/searchConsoleSync.js', from: "       WHERE (query IS NULL AND page IS NULL)\n          OR NOT EXISTS (SELECT 1 FROM w t WHERE t.query IS NULL AND t.page IS NULL)", to: '       WHERE 1 = 1', test: DEVDB },
  { name: 'Keyword research: LIKE wildcards in the phrase not escaped', file: 'lib/seoOwn/keywordResearchFree.js', from: "const like = `%${String(phrase).replace(/[\\\\[\\]%_]/g, (c) => `\\\\${c}`)}%`;", to: 'const like = `%${String(phrase)}%`;', test: UNIT },
  { name: 'Monthly rank numbers: "not in the results" readings averaged in again', file: 'lib/insightsSnapshot.js', from: 'AVG(CASE WHEN position > 0 THEN CAST(position AS float) END) avg_pos', to: 'AVG(CAST(position AS float)) avg_pos', test: UNIT },
  { name: 'Monthly rank numbers: zero readings averaged into kw_visibility', file: 'lib/seoOwn/rankMetricsMonthly.js', from: 'avg_pos = AVG(CASE WHEN position > 0 THEN CAST(position AS float) END)', to: 'avg_pos = AVG(CAST(position AS float))', test: DEVDB },
  { name: 'Monthly rank numbers: page-one share counts only ours', file: 'lib/seoOwn/rankMetricsMonthly.js', from: '        compTop10 += cs.filter((c) => c <= 10).length;\n', to: '', test: UNIT },
  { name: 'Bing monthly: an unverified Bing connection read', file: 'lib/insightsSnapshot.js', from: '  if (!site.bing_connected || !key) return', to: '  if (!key) return', test: UNIT },
  { name: 'Competitor limit: one more than the plan allowed', file: 'lib/seoOwn/limits.js', from: '  if (Number(existing) >= limit) {', to: '  if (Number(existing) > limit) {', test: UNIT },
  { name: 'Own links: a missing link check reported as a check', file: 'lib/seoOwn/linkSnapshot.js', from: '  if (!row || !row.checked_on) return null;\n', to: '', test: UNIT },
  { name: 'Plugin audit: an unused image without alt text counted as missing alt too', file: 'lib/seoOwn/pluginAudit.js', from: '    if (m.is_image && !m.has_alt && m.referenced) {', to: '    if (m.is_image && !m.has_alt) {', test: UNIT },
  { name: 'Plugin audit: a plugin too old to answer reported as an error', file: 'lib/seoOwn/pluginAudit.js', from: "  if (r.status === 404) return 'too_old';\n", to: '', test: UNIT },
  { name: 'Opportunities route: a malformed site id let through', file: 'routes/arion/seoOwn.js', from: "    if (!GUID_RE.test(String(siteId))) return bad(res, 400, 'VALIDATION_ERROR', 'siteId must be a GUID');\n    const asked", to: '    const asked', test: UNIT },
  { name: 'Core Web Vitals: the feature row removed (any ARION owner reads it)', file: 'middleware/arionRouteFeatures.js', from: "  { re: /\\/search\\/core-web-vitals\\b/i, key: 'arion_search_core_web_vitals' },\n", to: '', test: ROUTES },
  { name: 'Site Audit: a page view starts a paid audit again', file: 'routes/arion.js', from: "    if (!audit) {\n      return res.json({\n        connected: true,\n        status: 'none',", to: "    if (!audit) {\n      await startSiteAudit(projectId, tenantId);\n      return res.json({\n        connected: true,\n        status: 'none',", test: UNIT },
  { name: 'Overview: AI cards no longer read our tables', file: 'routes/arion.js', from: "aiCards.push(...await readAiEngineCards(pool, { siteId, rung: site.seo_addon_tier || null, range }));", to: 'aiCards.push(...[]);', test: UNIT },
  { name: 'Search performance: the Business Profile token reader again', file: 'routes/arion.js', from: "      const refreshToken = siteSearchToken(site);\n      if (!refreshToken) {\n        return res.json({ provider, period, summary, breakdowns, error: 'Google not connected' });", to: "      const refreshToken = siteRefreshToken(site);\n      if (!refreshToken) {\n        return res.json({ provider, period, summary, breakdowns, error: 'Google not connected' });", test: UNIT },
];

let caught = 0;
const notCaught = [];
for (const m of M) {
  const file = path.join(ROOT, m.file);
  const before = fs.readFileSync(file, 'utf8');
  const count = before.split(m.from).length - 1;
  if (count !== 1) {
    console.log(`  SKIP   ${m.name} (the string to break was found ${count} times)`);
    notCaught.push(m.name);
    continue;
  }
  fs.writeFileSync(file, before.replace(m.from, m.to));
  let red;
  try {
    red = !passes(m.test);
  } finally {
    const now = fs.readFileSync(file, 'utf8');
    const back = m.to === '' ? null : now.split(m.to).length - 1;
    // A removal is restored from the copy; a swap is reversed in place.
    fs.writeFileSync(file, m.to === '' ? before : now.replace(m.to, m.from));
    if (back !== null && back !== 1) console.log(`  WARN   ${m.name}: the mutant string was found ${back} times on restore`);
  }
  if (fs.readFileSync(file, 'utf8') !== before) console.log(`  WARN   ${m.file} does not read as it did before this mutation (another session may have edited it)`);
  if (red) { caught += 1; console.log(`  RED    ${m.name}`); }
  else { notCaught.push(m.name); console.log(`  GREEN  ${m.name}  <- NOT CAUGHT`); }
}
console.log(`\n${caught} of ${M.length} mutations caught.`);
if (notCaught.length) { console.log('Not caught:\n  ' + notCaught.join('\n  ')); process.exitCode = 1; }
