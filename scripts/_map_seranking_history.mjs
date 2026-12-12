#!/usr/bin/env node
/**
 * scripts/_map_seranking_history.mjs — move the twelve months of SE Ranking
 * history into our own table, once, as the "before" line.
 *
 * Scope SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md section 5.1; Brandon's
 * decision 7 (10 Oct 2026): the history stays, keyword and engine ids mapped,
 * so the Insights aggregation (which averages a month per keyword id on one
 * engine) does not split the switch month.
 *
 * The mapping itself is in lib/seoHistoryMap.js (moved there in run 3 so this
 * hand run and the nightly copy, lib/seoHistorySync.js, run the same code).
 * This file is the command line only. THIS hand run is the only thing that
 * makes a site's FIRST mapping (on Brandon's word); the nightly copy only keeps
 * an already-moved site current during the side by side month.
 *
 * Reads  arion.se_ranking_position_history (never written, never deleted).
 * Writes arion.seo_se_ranking_engine, arion.seo_se_ranking_keyword,
 *        arion.seo_keyword, arion.seo_competitor, arion.seo_position.
 * The mapping rules are written out in db/migrations/079_seo_own_tables.sql
 * (the header, "HOW THE TWELVE MONTHS OF SE RANKING HISTORY ARE MAPPED"); the
 * lib follows them and its tests pin them.
 *
 * DRY RUN BY DEFAULT: it counts what it would do and writes nothing.
 *
 *   node scripts/_map_seranking_history.mjs                 (dry run, every site)
 *   node scripts/_map_seranking_history.mjs --site <guid>   (one site)
 *   node scripts/_map_seranking_history.mjs --apply         (write)
 *   node scripts/_map_seranking_history.mjs --engine-list   (read each project's
 *        engine list from SE Ranking, read-only, to map every engine; without
 *        it only the site's main engine is mapped, as Google desktop)
 *        SE Ranking is retired (lib/seRankingRetired.js, 12 Dec 2026): a run
 *        with --engine-list also needs SERANKING_ENABLED=1 for that run, or
 *        no engine list is read.
 *   node scripts/_map_seranking_history.mjs --batch 20000   (rows per insert)
 *
 * Re-runs insert nothing twice: each map is keyed by (site, SE Ranking id),
 * keywords and competitors by their natural keys, and a reading by its
 * history_id (unique index UX_seo_position_history_row). A run that stops
 * half-way is finished by running it again.
 *
 * It connects through db/servicesPool.js, so it writes to whatever database
 * the environment names, and prints that target before it starts.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, runMapping, formatReport } from '../lib/seoHistoryMap.js';

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log('usage: node scripts/_map_seranking_history.mjs [--apply] [--site <guid>] [--engine-list] [--batch N]');
    return;
  }
  // The repo's .env when there is one (the dev stack); App Service settings otherwise.
  (await import('dotenv')).default.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });
  const { getServicesPool } = await import('../db/servicesPool.js');
  const pool = await getServicesPool();
  const target = (await pool.request().query('SELECT @@SERVERNAME AS server_name, DB_NAME() AS db')).recordset[0];
  console.log(`target: ${target.server_name} / ${target.db}${opts.siteId ? `  site ${opts.siteId}` : ''}`);
  const result = await runMapping(pool, { ...opts, log: (m) => console.log(m) });
  console.log(formatReport(result, opts.apply));
  await pool.close?.();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
