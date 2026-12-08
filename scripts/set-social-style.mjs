// scripts/set-social-style.mjs - keep one business's social post style (migration 184, lib/socialPlan/styleStore.js).
//
//   node scripts/set-social-style.mjs --tenant <business id> --style infographic|tldr [--by "who asked"] [--read]
//
// Server and database default to production (sql-iadm-prod-cus / iadm_services), as scripts/run-migration.js;
// SQL_SERVER / SQL_DATABASE point it elsewhere. Signs in as whoever ran `az login`. --read only shows the row.
// Writes ONE row for the ONE business named; prints it before and after.
import sql from 'mssql';
import { AzureCliCredential } from '@azure/identity';
import { readStyle, setStyle } from '../lib/socialPlan/styleStore.js';

const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : null; };
const tenantId = String(arg('tenant') || '').trim();
const style = String(arg('style') || '').trim().toLowerCase();
const readOnly = process.argv.includes('--read');
if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(tenantId) || (!readOnly && !['infographic', 'tldr'].includes(style))) {
  console.error('usage: node scripts/set-social-style.mjs --tenant <business id> --style infographic|tldr [--by "who asked"] [--read]');
  process.exit(2);
}
const server = process.env.SQL_SERVER || 'sql-iadm-prod-cus.database.windows.net';
const database = process.env.SQL_DATABASE || 'iadm_services';
const local = /^(localhost|127\.0\.0\.1)/i.test(server);
const pool = await new sql.ConnectionPool(local
  ? { server: server.split(',')[0], port: Number(server.split(',')[1]) || 1433, database, user: process.env.SQL_USER, password: process.env.SQL_PASSWORD, options: { encrypt: false, trustServerCertificate: true } }
  : { server, database, options: { encrypt: true }, authentication: { type: 'azure-active-directory-access-token', options: { token: (await new AzureCliCredential().getToken('https://database.windows.net/.default')).token } } }).connect();
console.log(`[social-style] server=${server} database=${database} business=${tenantId}`);
console.log(`[social-style] before: ${await readStyle(pool, tenantId) || 'no setting (the default: infographic)'}`);
if (!readOnly) {
  await setStyle(pool, { tenantId, style, by: arg('by') || 'scripts/set-social-style.mjs' });
  console.log(`[social-style] after:  ${await readStyle(pool, tenantId)}`);
}
await pool.close();
