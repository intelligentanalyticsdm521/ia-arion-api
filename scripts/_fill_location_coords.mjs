#!/usr/bin/env node
/**
 * scripts/_fill_location_coords.mjs - fill each business location's latitude
 * and longitude from its Google place id (lib/seoOwn/locationCoords.js), so the
 * map grid can run.
 *
 * One live Google My Business Info lookup per location ($0.0054, DataForSEO,
 * the feed account we already have), each a cost row on the location's
 * website (arion.seo_feed_cost, purpose location_coords) inside its month cap.
 * Only locations whose website has an SEO tier with its checks on. Coordinates
 * a person set are never overwritten; the feed's own are looked up again only
 * when the place id changed. Needs migration 098.
 *
 * DRY RUN BY DEFAULT: it reads the locations and prints what it would look up
 * and what that would cost. Nothing is bought or written.
 *
 *   node scripts/_fill_location_coords.mjs                     (dry run, every location)
 *   node scripts/_fill_location_coords.mjs --tenant <guid>     (one business)
 *   node scripts/_fill_location_coords.mjs --location <guid>   (one location)
 *   node scripts/_fill_location_coords.mjs --apply             (buy and write)
 *   node scripts/_fill_location_coords.mjs --apply --retry     (ask again for a place
 *        id whose earlier lookup gave no coordinates)
 *
 * Re-runs buy nothing twice: a location is claimed for its place id before the
 * lookup, and one already filled (or tried) for that place id is left alone.
 *
 * It connects through db/servicesPool.js, so it writes to whatever database
 * the environment names, and prints that target before it starts.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

async function main() {
  const { parseArgs, fillLocationCoords, formatReport } = await import('../lib/seoOwn/locationCoords.js');
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log('usage: node scripts/_fill_location_coords.mjs [--apply] [--retry] [--tenant <guid>] [--location <guid>]');
    return;
  }
  // The repo's .env when there is one (the dev stack); App Service settings otherwise.
  (await import('dotenv')).default.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });
  const { getServicesPool } = await import('../db/servicesPool.js');
  const pool = await getServicesPool();
  const target = (await pool.request().query('SELECT @@SERVERNAME AS server_name, DB_NAME() AS db')).recordset[0];
  const base = String(process.env.DATAFORSEO_BASE || '(not set)');
  console.log(`target: ${target.server_name} / ${target.db}  data feed ${base}`);
  const result = await fillLocationCoords(pool, { ...opts, deps: { log: (m) => console.log(m) } });
  console.log(formatReport(result));
  await pool.close?.();
  if (!result.ok) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
