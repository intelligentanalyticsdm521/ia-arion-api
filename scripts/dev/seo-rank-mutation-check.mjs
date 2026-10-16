#!/usr/bin/env node
/**
 * seo-rank-mutation-check.mjs - break each guard the rank routes on our
 * tables carry (routes/arion/seoRank.js, lib/seoOwn/rankRead.js, the monthly
 * aggregation in lib/insightsSnapshot.js) and prove the tests go RED for
 * every one (memory: feedback_mutation_test_your_guards).
 *
 *   node scripts/dev/seo-rank-mutation-check.mjs
 *
 * The aggregation mutation is caught by the dev-database test, which runs the
 * real SQL; without the dev database it is skipped and only the stubbed test
 * can catch it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TESTS = ['seo-rank-routes.test.mjs', 'seo-rank-aggregation.test.mjs', 'seo-rank-aggregation-dev-db.test.mjs', 'seo-rank-routes-dev-db.test.mjs'].map((f) => path.join(ROOT, 'test', f));
const ROUTER = 'routes/arion/seoRank.js';
const READ = 'lib/seoOwn/rankRead.js';
const SNAP = 'lib/insightsSnapshot.js';
const METRICS = 'lib/seoOwn/rankMetricsMonthly.js';

function passes() {
  try {
    execFileSync(process.execPath, ['--test', ...TESTS], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 240000 });
    return true;
  } catch {
    return false;
  }
}

const M = [
  { name: 'aggregation: the month grouped by source as well (splits the switch month)', file: SNAP, from: 'GROUP BY DATEFROMPARTS(YEAR(p.checked_for), MONTH(p.checked_for), 1), p.seo_keyword_id\n', to: 'GROUP BY DATEFROMPARTS(YEAR(p.checked_for), MONTH(p.checked_for), 1), p.seo_keyword_id, p.source\n' },
  { name: 'aggregation: our readings ignored (always the old table)', file: SNAP, from: 'if (ownEngine) return aggregateOwnRankMonthly(pool, site, ownEngine);', to: '' },
  { name: 'routes: one series split by source', file: READ, from: 'const blockId = engineBlockId(r.engine, r.place_key);', to: 'const blockId = engineBlockId(`${r.engine}_${r.source}`, r.place_key);' },
  { name: 'routes: the overlap day keeps the earlier check', file: READ, from: 'new Date(r.checked_at || 0).getTime() >= new Date(prev.checked_at || 0).getTime()', to: 'new Date(r.checked_at || 0).getTime() <= new Date(prev.checked_at || 0).getTime()' },
  { name: 'routes: a site with no readings of ours answered from our (empty) tables', file: ROUTER, from: "    if (!has) return 'next';", to: '' },
  { name: 'routes: ?source=se_ranking no longer reaches the old reads', file: ROUTER, from: "if (String(req.query.source || '').toLowerCase() === 'se_ranking') return 'next';", to: '' },
  { name: 'routes: the blocks read without the business in SQL', file: READ, from: "       WHERE p.tenant_id = @tenantId AND p.site_id = @siteId\n         AND k.status = N'active'\n         AND p.competitor_domain IS NULL\n", to: "       WHERE p.site_id = @siteId\n         AND k.status = N'active'\n         AND p.competitor_domain IS NULL\n" },
  { name: 'competitors: link strength shown as 0 instead of a dash', file: READ, from: '    linkStrength: null,', to: '    linkStrength: 0,' },
  { name: 'competitors: a keyword the site holds on page one counted as a gap', file: READ, from: '      if (p.ourPosition != null && p.ourPosition <= 10) continue;\n', to: '' },
  // Skeptic pass (16 Oct): the copied history alone never moves a site.
  { name: 'routes: the copied history alone moves a site onto our tables', file: READ, from: "AND competitor_domain IS NULL\n         AND source = N'feed'`);", to: 'AND competitor_domain IS NULL`);' },
  { name: 'competitors: the copied competitors alone move the page onto our tables', file: READ, from: "                        AND p.competitor_domain IS NOT NULL AND p.source = N'feed')`);", to: '                        AND p.competitor_domain IS NOT NULL)`);' },
  { name: 'Market Monitor: the copied history alone moves the moves onto our tables', file: READ, from: "AND competitor_domain IS NOT NULL\n         AND source = N'feed'`);", to: 'AND competitor_domain IS NOT NULL`);' },
  { name: 'aggregation: the copied history alone moves the monthly numbers onto our tables', file: SNAP, from: "WHERE tenant_id=@tid AND site_id=@sid AND competitor_domain IS NULL AND source = N'feed')", to: 'WHERE tenant_id=@tid AND site_id=@sid AND competitor_domain IS NULL)' },
  { name: 'rank metrics: the copied history alone moves them onto our tables', file: METRICS, from: "WHERE tenant_id = @tid AND site_id = @sid AND competitor_domain IS NULL AND source = N'feed')", to: 'WHERE tenant_id = @tid AND site_id = @sid AND competitor_domain IS NULL)' },
  { name: 'routes: a paused keyword listed on Rankings', file: READ, from: "         AND k.status = N'active'\n         AND p.competitor_domain IS NULL\n", to: '         AND p.competitor_domain IS NULL\n' },
  { name: 'competitors: a paused keyword compared', file: READ, from: "       WHERE p.tenant_id = @tenantId AND p.site_id = @siteId AND k.status = N'active'\n", to: '       WHERE p.tenant_id = @tenantId AND p.site_id = @siteId\n' },
  { name: 'competitors: a bare domain as the link (opens a Portal page)', file: READ, from: '    url: competitorUrl(x.domain),', to: '    url: x.domain,' },
  { name: 'Market Monitor: moves never read from our readings', file: READ, from: 'const ours = (has.recordset || []).length > 0;', to: 'const ours = false;' },
];

let caught = 0;
const notCaught = [];
for (const m of M) {
  const file = path.join(ROOT, m.file);
  const before = fs.readFileSync(file, 'utf8');
  const count = before.split(m.from).length - 1;
  if (count !== 1) { console.log(`  SKIP   ${m.name} (found ${count} times)`); notCaught.push(m.name); continue; }
  fs.writeFileSync(file, before.replace(m.from, m.to));
  let red;
  try { red = !passes(); } finally { fs.writeFileSync(file, before); }
  if (red) { caught += 1; console.log(`  RED    ${m.name}`); }
  else { notCaught.push(m.name); console.log(`  GREEN  ${m.name}  <- NOT CAUGHT`); }
}
console.log(`\n${caught} of ${M.length} mutations caught.`);
if (notCaught.length) { console.log('Not caught:\n  ' + notCaught.join('\n  ')); process.exitCode = 1; }
