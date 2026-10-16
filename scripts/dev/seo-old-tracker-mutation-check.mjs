#!/usr/bin/env node
// scripts/dev/seo-old-tracker-mutation-check.mjs - one mutation per guard of
// the switched-off pass (Competitors > Add on our table first; the older
// handlers answered from our tables for a site switched off the old tracker;
// the Insights backlinks series on our link checks). Each mutation is applied
// to the file, test/seo-old-tracker-switch-off.test.mjs is run and MUST go
// red, and the file is restored byte for byte. Run from the repo folder:
//   node scripts/dev/seo-old-tracker-mutation-check.mjs
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TEST = 'test/seo-old-tracker-switch-off.test.mjs';

const MUTATIONS = [
  { name: 'competitor add: our write skipped', file: 'routes/arion/seoCompetitorWrite.js',
    from: "ours = await cw.addOurCompetitor(pool, { tenantId, siteId, domain: clean, cap: limit, userId: req.user?.userId || null });",
    to: "ours = { outcome: 'added', competitorId: null };" },
  { name: 'competitor add: a vendor name in the answer', file: 'routes/arion/seoCompetitorWrite.js',
    from: "oldNotSetUp: 'The old rank tracker is not set up",
    to: "oldNotSetUp: 'SE Ranking is not set up" },
  { name: 'competitor add: the old tracker asked for a switched-off site', file: 'routes/arion/seoCompetitorWrite.js',
    from: 'const projectId = vendorProjectId(site);',
    to: 'const projectId = site.se_ranking_project_id || null;' },
  { name: 'AI search / prompts / setup: the switch-off ignored', file: 'routes/arion/seoAi.js',
    from: 'if (!site || !isSwitchedOff(site)) return next();',
    to: 'if (!site || true) return next();' },
  { name: 'site audit ?source=se_ranking: the switch-off ignored', file: 'routes/arion/seoAudit.js',
    from: 'if (site && isSwitchedOff(site)) return false;',
    to: 'if (false) return false;' },
  { name: 'Market Monitor suggestions: the switch-off ignored', file: 'lib/seoOwn/competitorPageSuggestions.js',
    from: 'return !!(site && site.se_ranking_project_id) && !isSwitchedOff(site);',
    to: 'return !!(site && site.se_ranking_project_id);' },
  { name: 'keyword research: the switch-off ignored', file: 'lib/seoOwn/keywordResearchData.js',
    from: 'if (site && isSwitchedOff(site)) return',
    to: 'if (false) return' },
  { name: 'Insights backlinks: our link checks skipped', file: 'lib/insightsSnapshot.js',
    from: 'if (ours.length) return mergeMetricRows(pool, site, ownLinkMonthRows(ours));',
    to: 'if (false) return mergeMetricRows(pool, site, ownLinkMonthRows(ours));' },
  { name: 'Insights backlinks: the old table read for a switched-off site', file: 'lib/insightsSnapshot.js',
    from: '  if (await seRankingSwitchedOff(pool, site)) return 0;\n  return aggregateOldBacklinksMonthly(pool, site);',
    to: '  return aggregateOldBacklinksMonthly(pool, site);' },
];

let failed = 0;
for (const m of MUTATIONS) {
  const p = path.join(ROOT, m.file);
  const original = fs.readFileSync(p);
  const text = original.toString('utf8');
  if (text.split(m.from).length !== 2) {
    console.log(`SKIPPED (the line to mutate is not there exactly once): ${m.name}`);
    failed++;
    continue;
  }
  try {
    fs.writeFileSync(p, text.replace(m.from, m.to));
    const r = spawnSync(process.execPath, ['--test', TEST], { cwd: ROOT, encoding: 'utf8' });
    const red = r.status !== 0;
    console.log(`${red ? 'RED (good)' : 'GREEN (the guard is not tested)'}: ${m.name}`);
    if (!red) failed++;
  } finally {
    fs.writeFileSync(p, original);
  }
}
const clean = spawnSync(process.execPath, ['--test', TEST], { cwd: ROOT, encoding: 'utf8' });
console.log(clean.status === 0 ? 'restored: GREEN' : 'restored: RED (look at the files)');
process.exit(failed || clean.status !== 0 ? 1 : 0);
