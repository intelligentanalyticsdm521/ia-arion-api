#!/usr/bin/env node
/** Engaged visits (20 Nov 2026): before/after of one site's visits rows; --apply runs the standard GA4 pull + MERGE for
 *  THAT site only (the same pipeline as the monthly refresh). node scripts/_recompute_visits.mjs <domain> [--apply] */
import { loadProdEnv } from './_prod_env.mjs';
await loadProdEnv(['GBP_TOKEN_KEY', 'GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET']);
import sql from 'mssql';
import { AzureCliCredential } from '@azure/identity';
const { pullGa4Monthly, mergeMetricRows } = await import('../lib/insightsSnapshot.js');
const domain = process.argv[2];
const apply = process.argv.includes('--apply');
const t = await new AzureCliCredential().getToken('https://database.windows.net/.default');
const pool = await new sql.ConnectionPool({ server: 'sql-iadm-prod-cus.database.windows.net', database: 'iadm_services', options: { encrypt: true }, authentication: { type: 'azure-active-directory-access-token', options: { token: t.token } } }).connect();
const site = (await pool.request().input('d', domain).query('SELECT TOP 1 * FROM arion.site WHERE domain=@d')).recordset[0];
const read = async () => (await pool.request().input('sid', sql.UniqueIdentifier, site.site_id).query(`
  SELECT CONVERT(varchar(7), period_month, 126) ym, metric_key, dimension_value dv, value FROM arion.metric_monthly
  WHERE site_id=@sid AND period_month >= '2026-06-01' AND (metric_key IN ('ga_sessions','ga_all_sessions','ga_users') OR (metric_key IN ('ga_channel_sessions','ga_channel_all_sessions') AND period_month >= '2026-08-01'))
  ORDER BY metric_key, dimension_value, period_month`)).recordset;
const show = (rows, tag) => { console.log(`\n== ${tag}`); for (const r of rows) console.log(r.metric_key, r.dv || '', r.ym, Number(r.value)); };
show(await read(), 'BEFORE (stored)');
if (apply) {
  const { rows, reason } = await pullGa4Monthly(site, { log: (m) => console.log('  log:', m) });
  console.log('pulled rows', rows.length, reason || '');
  console.log('merged', await mergeMetricRows(pool, site, rows));
  show(await read(), 'AFTER (stored)');
}
await pool.close();
