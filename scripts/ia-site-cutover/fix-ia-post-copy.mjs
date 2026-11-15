// scripts/ia-site-cutover/fix-ia-post-copy.mjs: applies postCopy.mjs (discovery call, never "free";
// no IA email address) to the Intelligent Analytics site's imported posts.
//
//   node scripts/ia-site-cutover/fix-ia-post-copy.mjs                     dev database: dry run
//   node scripts/ia-site-cutover/fix-ia-post-copy.mjs --apply             dev database: write
//   node scripts/ia-site-cutover/fix-ia-post-copy.mjs --prod              PRODUCTION: dry run (read only)
//   node scripts/ia-site-cutover/fix-ia-post-copy.mjs --prod --apply --confirm intelligentanalyticsdm.com
//
// Production runs after the posts import (RUNBOOK_SITE_MIGRATION) and before Publish now, on Brandon's go.
// Only body_html and excerpt of this one site's posts change; each changed post prints its title first.

import 'dotenv/config';
import sql from 'mssql';
import { fixPostCopy } from './postCopy.mjs';

const DOMAIN = 'intelligentanalyticsdm.com';
const args = process.argv.slice(2);
const prod = args.includes('--prod');
const apply = args.includes('--apply');
if (prod && apply && args[args.indexOf('--confirm') + 1] !== DOMAIN) { console.error(`REFUSED: production --apply needs --confirm ${DOMAIN}`); process.exit(2); }

let pool;
if (prod) {
  const { AzureCliCredential } = await import('@azure/identity');
  const token = (await new AzureCliCredential().getToken('https://database.windows.net/.default')).token;
  pool = await new sql.ConnectionPool({ server: 'sql-iadm-prod-cus.database.windows.net', database: 'iadm_services', options: { encrypt: true }, authentication: { type: 'azure-active-directory-access-token', options: { token } }, requestTimeout: 120000 }).connect();
} else {
  const { getServicesPool } = await import('../../db/servicesPool.js');
  const { isLocalDatabase } = await import('../../lib/websiteBuilder/aiDevStub.js');
  if (!isLocalDatabase(process.env)) { console.error('REFUSED: the dev run needs the local database (use --prod for production)'); process.exit(2); }
  pool = await getServicesPool();
}
const who = (await pool.request().query('SELECT DB_NAME() db, @@SERVERNAME srv')).recordset[0];
console.log('database:', who, prod ? '(PRODUCTION)' : '(dev)');

// The site row by its id (dev: the seeded pilot site; production: IA's own, as setup-ia-site-prod.mjs), checked against the domain.
const siteId = prod ? '64C43F2F-B4FE-40C2-B023-0F06F7D275FA' : '9F25FC43-8AEA-4F68-8886-DE1C0AC8D97E';
const row = (await pool.request().input('s', sql.UniqueIdentifier, siteId).query('SELECT domain FROM arion.site WHERE site_id = @s')).recordset[0];
if (row?.domain !== DOMAIN) { console.error(`site ${siteId} is ${row?.domain ?? 'missing'}, not ${DOMAIN}`); process.exit(1); }
const posts = (await pool.request().input('s', sql.UniqueIdentifier, siteId)
  .query('SELECT post_id, title, body_html, excerpt FROM arion.site_post WHERE site_id = @s AND trashed_at IS NULL')).recordset;

let changed = 0;
for (const p of posts) {
  const body = fixPostCopy(p.body_html || '');
  const ex = fixPostCopy(p.excerpt || '');
  if (body.left || ex.left) console.log(`! ${p.title}: an IA email address is still in the words, edit by hand`);
  if (!body.changes && !ex.changes) continue;
  changed++;
  console.log(`- ${p.title}: ${body.changes + ex.changes} change(s)`);
  if (apply) {
    await pool.request().input('id', sql.UniqueIdentifier, p.post_id).input('s', sql.UniqueIdentifier, siteId)
      .input('b', sql.NVarChar(sql.MAX), body.html).input('e', sql.NVarChar(sql.MAX), p.excerpt == null ? null : ex.html)
      .query('UPDATE arion.site_post SET body_html = @b, excerpt = @e, updated_at = SYSDATETIMEOFFSET() WHERE post_id = @id AND site_id = @s');
  }
}
console.log(`${posts.length} posts read; ${changed} ${apply ? 'changed' : 'would change'}${apply ? '' : ' (dry run: add --apply)'}`);
await pool.close();
process.exit(0);
