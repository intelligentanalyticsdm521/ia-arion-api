#!/usr/bin/env node
/**
 * scripts/_seo_switch_off_site.mjs — switch ONE site off SE Ranking, after the
 * side by side month (scope SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md
 * sections 5.7 and 8; Brandon's decisions of 11 Oct 2026).
 *
 * RUN BY THE LEAD SESSION ON BRANDON'S WORD, NEVER BY AN AGENT.
 *
 * DRY RUN BY DEFAULT: it reads the site, prints every check (keywords,
 * readings, audit, links, AI: our own tables serve every page) and WRITES
 * NOTHING.
 *
 *   node scripts/_seo_switch_off_site.mjs --site <guid>                (dry run)
 *   node scripts/_seo_switch_off_site.mjs --site <guid> --record       (dry run, and
 *        keep the checks as one arion.seo_switch_off row marked dry run)
 *   node scripts/_seo_switch_off_site.mjs --site <guid> --apply --by "Name"
 *        (records the switch-off; ONLY when every check passed, marks the site
 *        switched: arion.site.seo_se_ranking_off_at, the flag the SEO routes
 *        read to stop passing on to SE Ranking)
 *
 * It never calls SE Ranking, never deletes a project and never touches
 * se_ranking_project_id. After an --apply it prints the SE Ranking project id
 * for the lead to delete by hand in SE Ranking once the month is over;
 * se_ranking_project_id itself is retired by a later migration once every
 * read is on our tables.
 *
 * It connects through db/servicesPool.js, so it works on whatever database the
 * environment names, and prints that target before it does anything.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** --site <guid> [--apply] [--record] [--by "name"] [--help] */
export function parseArgs(argv) {
  const o = { siteId: null, apply: false, record: false, by: null, help: false, errors: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--site') o.siteId = argv[++i] || null;
    else if (a === '--apply') o.apply = true;
    else if (a === '--record') o.record = true;
    else if (a === '--by') o.by = argv[++i] || null;
    else if (a === '--help' || a === '-h') o.help = true;
    else o.errors.push(`unknown argument ${a}`);
  }
  if (!o.help) {
    if (!o.siteId || !GUID_RE.test(o.siteId)) o.errors.push('--site <guid> is required');
    if (o.apply && !String(o.by || '').trim()) o.errors.push('--apply needs --by "<who asked>" (it is kept on the record)');
  }
  return o;
}

/** The printout. */
export function formatResult(r, { apply }) {
  const lines = [];
  lines.push(`site ${r.site.site_id}  ${r.site.domain || '(no domain)'}  plan: ${r.site.seo_addon_tier || 'none'}`);
  if (r.alreadySwitched) {
    lines.push(`Already switched off SE Ranking on ${new Date(r.site.seo_se_ranking_off_at).toISOString()} by ${r.site.seo_se_ranking_off_by || 'someone'}. Nothing was done.`);
  } else {
    for (const c of r.checks) lines.push(`  [${c.passed ? 'pass' : 'FAIL'}] ${c.label}: ${c.detail}`);
    lines.push(r.allPassed ? 'Every check passed: our own tables serve every SEO page for this site.' : 'Not every check passed: this site keeps SE Ranking.');
    if (!apply) lines.push(r.written ? `Dry run kept on the record (arion.seo_switch_off ${r.switchOffId}); the site was NOT switched.` : 'Dry run: nothing was written.');
    else if (r.switched) lines.push(`Switched off SE Ranking (arion.seo_switch_off ${r.switchOffId}). The SEO pages answer from our tables only from now on.`);
    else lines.push(`Recorded the refused switch-off (arion.seo_switch_off ${r.switchOffId}); the site was NOT switched.`);
  }
  if ((apply && r.switched) || r.alreadySwitched) {
    lines.push(r.projectId
      ? `SE Ranking project to delete BY HAND in SE Ranking after the side by side month: ${r.projectId}`
      : 'The site has no SE Ranking project on record; there is nothing to delete in SE Ranking.');
  }
  return lines.join('\n');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || opts.errors.length) {
    for (const e of opts.errors) console.error(e);
    console.log('usage: node scripts/_seo_switch_off_site.mjs --site <guid> [--record] [--apply --by "<who asked>"]');
    process.exit(opts.help ? 0 : 2);
  }
  (await import('dotenv')).default.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });
  const { getServicesPool } = await import('../db/servicesPool.js');
  const { switchOffSite } = await import('../lib/seoOwn/switchOff.js');
  const pool = await getServicesPool();
  const target = (await pool.request().query('SELECT @@SERVERNAME AS server_name, DB_NAME() AS db')).recordset[0];
  console.log(`target: ${target.server_name} / ${target.db}  ${opts.apply ? 'APPLY' : 'dry run'}`);
  const result = await switchOffSite(pool, {
    siteId: opts.siteId, apply: opts.apply, record: opts.record,
    requestedBy: String(opts.by || 'dry run (no name given)').trim(),
  });
  console.log(formatResult(result, opts));
  await pool.close?.();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e.message || e); process.exit(1); });
}
