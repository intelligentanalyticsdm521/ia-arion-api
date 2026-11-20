#!/usr/bin/env node
/** READ-ONLY: where a site's GA4 visits come from (internal traffic audit, D-INSIGHTS-INTERNAL-TRAFFIC).
 *  node --env-file=<arion .env> scripts/_probe_internal_traffic.mjs <domain> [days] */
import { loadProdEnv } from './_prod_env.mjs';
await loadProdEnv(['GBP_TOKEN_KEY','GOOGLE_OAUTH_CLIENT_ID','GOOGLE_OAUTH_CLIENT_SECRET']);
import sql from 'mssql';
const { open } = await import('../lib/gbpTokenAtRest.js');
import { AzureCliCredential } from '@azure/identity';
const { getAccessToken } = await import('../lib/googleBusiness.js');
const domain = process.argv[2] || 'intelligentanalyticsdm.com';
const days = Number(process.argv[3] || 90);
const token = await new AzureCliCredential().getToken('https://database.windows.net/.default');
const pool = await new sql.ConnectionPool({ server: 'sql-iadm-prod-cus.database.windows.net', database: 'iadm_services', options: { encrypt: true },
  authentication: { type: 'azure-active-directory-access-token', options: { token: token.token } } }).connect();
const s = (await pool.request().input('d', domain).query(`SELECT TOP 1 site_id, domain, gbp_oauth_token_ref, gsc_oauth_token_ref, ga4_property_id FROM arion.site WHERE domain=@d`)).recordset[0];
await pool.close();
console.log(s.domain, 'property', s.ga4_property_id);

let tok = null;
for (const ref of [open(s.gsc_oauth_token_ref), open(s.gbp_oauth_token_ref)].filter(Boolean)) { tok = await getAccessToken(ref); if (tok?.access_token) { console.log('token ok'); break; } }
if (!tok?.access_token) throw new Error('token refresh failed');
const run = async (name, body) => {
  const r = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${s.ga4_property_id}:runReport`, { method: 'POST', headers: { Authorization: `Bearer ${tok.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ dateRanges: [{ startDate: `${days}daysAgo`, endDate: 'today' }], limit: 25, orderBys: [{ metric: { metricName: 'sessions' }, desc: true }], ...body }) });
  const j = await r.json();
  console.log(`\n## ${name}`);
  if (!r.ok) return console.log('ERR', r.status, (j?.error?.message || '').slice(0, 200));
  console.log('totals', (j.totals?.[0]?.metricValues || []).map((m) => m.value).join(' | '));
  for (const row of j.rows || []) console.log(row.dimensionValues.map((d) => d.value).join(' | '), '=>', row.metricValues.map((m) => m.value).join(' | '));
};
const M = [{ name: 'sessions' }, { name: 'totalUsers' }, { name: 'engagedSessions' }, { name: 'keyEvents' }];
await run('by hostName', { dimensions: [{ name: 'hostName' }], metrics: M });
await run('by channel', { dimensions: [{ name: 'sessionDefaultChannelGroup' }], metrics: M });
await run('by country', { dimensions: [{ name: 'country' }], metrics: M });
await run('by region+city (top)', { dimensions: [{ name: 'region' }, { name: 'city' }], metrics: M });
await run('by device', { dimensions: [{ name: 'deviceCategory' }, { name: 'operatingSystem' }, { name: 'browser' }], metrics: M });
await run('by landing page', { dimensions: [{ name: 'landingPage' }], metrics: M });
await run('Direct only: by landing page', { dimensions: [{ name: 'landingPage' }], metrics: M, dimensionFilter: { filter: { fieldName: 'sessionDefaultChannelGroup', stringFilter: { value: 'Direct' } } } });
await run('Direct only: by city', { dimensions: [{ name: 'city' }], metrics: M, dimensionFilter: { filter: { fieldName: 'sessionDefaultChannelGroup', stringFilter: { value: 'Direct' } } } });
await run('Direct only: by browser+OS+screen', { dimensions: [{ name: 'browser' }, { name: 'operatingSystem' }, { name: 'screenResolution' }], metrics: M, dimensionFilter: { filter: { fieldName: 'sessionDefaultChannelGroup', stringFilter: { value: 'Direct' } } } });
await run('by source/medium', { dimensions: [{ name: 'sessionSource' }, { name: 'sessionMedium' }], metrics: M });
await run('by day-of-week hour', { dimensions: [{ name: 'hour' }], metrics: M, orderBys: [{ dimension: { dimensionName: 'hour' } }], limit: 24 });
