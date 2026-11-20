#!/usr/bin/env node
/** Engaged visits (20 Nov 2026): re-pull GA4 for every site the monthly job covers (same pull, same MERGE, same
 *  ownership rule) so every business reads engaged visits; ga_all_sessions is kept; stale GA4 dimension rows dropped.
 *  Touches only GA4 rows. node scripts/_refresh_engaged_all.mjs [--dry] */
import { loadProdEnv } from './_prod_env.mjs';
await loadProdEnv(['GBP_TOKEN_KEY', 'GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET']);
import sql from 'mssql';
import { AzureCliCredential } from '@azure/identity';
const { pullGa4Monthly, mergeMetricRows, dropStaleGa4DimensionRows } = await import('../lib/insightsSnapshot.js');
const { checkOwnership } = await import('../lib/productOwnership.js');
const dry = process.argv.includes('--dry');
const t = await new AzureCliCredential().getToken('https://database.windows.net/.default');
const pool = await new sql.ConnectionPool({ server: 'sql-iadm-prod-cus.database.windows.net', database: 'iadm_services', options: { encrypt: true }, authentication: { type: 'azure-active-directory-access-token', options: { token: t.token } } }).connect();
const all = (await pool.request().query('SELECT * FROM arion.site WHERE domain IS NOT NULL AND ga4_property_id IS NOT NULL')).recordset;
const verdict = await checkOwnership('arion', [...new Set(all.map((s) => String(s.tenant_id)))]);
const owned = new Set((verdict.owned || []).map((id) => String(id).toUpperCase()));
const sites = all.filter((s) => owned.has(String(s.tenant_id).toUpperCase()));
console.log(`sites with GA4: ${all.length}; owned (the monthly job's rule): ${sites.length}`);
const tally = { refreshed: 0, noData: 0, failed: 0, rows: 0, dropped: 0 };
for (const site of sites) {
  try {
    const { rows, reason } = await pullGa4Monthly(site, { months: 16 });
    if (!rows.length) { tally.noData++; console.log(`  ${site.domain}: nothing pulled (${reason || 'no rows'})`); continue; }
    if (dry) { console.log(`  ${site.domain}: would merge ${rows.length}`); continue; }
    const up = await mergeMetricRows(pool, site, rows);
    const dropped = await dropStaleGa4DimensionRows(pool, site, rows);
    tally.refreshed++; tally.rows += up; tally.dropped += dropped;
    console.log(`  ${site.domain}: merged ${up}, stale dropped ${dropped}`);
  } catch (e) { tally.failed++; console.log(`  ${site.domain}: FAILED ${e.message.slice(0, 120)}`); }
}
console.log('TALLY', JSON.stringify(tally));
await pool.close();
