// scripts/ia-site-cutover/set-static-target.mjs: PRODUCTION. Sets where a client website publishes when it moves
// from WordPress to Website Studio's static files (gap G11, 16 Nov 2026: rollinginitllc.com 19 Nov, then Midwest
// Ag, then Briarwood). It is step 4 of setup-ia-site-prod.mjs (IA's own site, 15 Nov) on its own: the Publishing
// card says "IA sets it up with you before the first publish" and has no screen for it.
// Runbook: knowledge-base/projects/RUNBOOK_SITE_MIGRATION_2026-11-12.md step 10; per site MIGRATION_*.md.
//
//   node scripts/ia-site-cutover/set-static-target.mjs --domain rollinginitllc.com [--business <id>]          dry run
//   node scripts/ia-site-cutover/set-static-target.mjs --domain rollinginitllc.com [--business <id>] --apply --confirm rollinginitllc.com
//
// Read first (both): the database it is on, the website's row (exactly one for the domain, and the business when
// named), its targets today, and that /home/<user>/domains/<domain>/public_html is on IA's Hostinger account (an
// SFTP stat, nothing written). --apply then saves, with the product's own library calls:
//   - the production target: SFTP to that folder, switch 'swap' (only the site's own files are written; WordPress's
//     stay until wp-backup.mjs after moves them aside), public address https://<domain>/
//   - publish mode Static
// It does NOT publish and touches no files: Publish now is pressed in Website Studio.

import { parseArgs, pickSite, targetFor, targetLines } from './staticTargetPlan.mjs';

let opts;
try { opts = parseArgs(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(2); }

const { default: sql } = await import('mssql');
const { AzureCliCredential } = await import('@azure/identity');
const { upsertTarget, setPublishMode, listTargets } = await import('../../lib/sitePublish/store.js');
const { iaStaticHost } = await import('../../lib/websiteBuilder/staticHost.js');
const { connectSftp } = await import('../../lib/sitePublish/targets/sftp.js');
const { rehydratePem } = await import('../../lib/sitePublish/secretRef.js');
const { SecretClient } = await import('@azure/keyvault-secrets');

const KV = 'https://kv-iadm-prod.vault.azure.net/';
const cred = new AzureCliCredential();
const token = (await cred.getToken('https://database.windows.net/.default')).token;
const pool = await new sql.ConnectionPool({ server: 'sql-iadm-prod-cus.database.windows.net', database: 'iadm_services', options: { encrypt: true }, authentication: { type: 'azure-active-directory-access-token', options: { token } }, requestTimeout: 120000 }).connect();
let code = 0;
try {
  console.log('database:', (await pool.request().query('SELECT DB_NAME() db, @@SERVERNAME srv')).recordset[0]);
  const rows = (await pool.request().input('d', sql.NVarChar(253), opts.domain)
    .query('SELECT site_id, tenant_id, domain, status, publish_mode FROM arion.site WHERE LOWER(domain) = LOWER(@d)')).recordset;
  const site = pickSite(rows, opts);
  console.log(`site ${site.site_id} ${site.domain} (business ${site.tenant_id}, status ${site.status || 'n/a'}, publish mode ${site.publish_mode || 'unset'})`);
  console.log('targets today:', targetLines(await listTargets(pool, site.site_id)).join(', ') || 'none');

  const kv = new SecretClient(KV, cred);
  const readSecret = async (n) => (await kv.getSecret(n)).value;
  const ia = await iaStaticHost({ ...process.env, KEY_VAULT_URI: KV }, readSecret);
  const target = targetFor(site, opts.domain, ia);
  // The folder must be there on IA's Hostinger account (Hostinger made it when the website was added there).
  const { sftp, end } = await connectSftp({ host: ia.host, port: ia.port, username: ia.username, privateKey: rehydratePem(await readSecret('ARION-HOSTINGER-SSH-PRIVATE-KEY-PEM')) });
  try { await sftp.stat(target.rootPath); } catch { throw new Error(`REFUSED: ${target.rootPath} is not on IA's Hostinger account`); } finally { end(); }
  console.log(`${opts.apply ? 'saving' : '[dry run] would save'} production target: sftp ${target.username}@${target.host}:${target.port} ${target.rootPath} -> ${target.publicUrl} (switch ${target.switchMode}); publish mode static`);
  if (!opts.apply) { console.log(`dry run: add --apply --confirm ${opts.domain}`); }
  else {
    await upsertTarget(pool, target);
    await setPublishMode(pool, target.siteId, 'static');
    console.log('targets now:', targetLines(await listTargets(pool, target.siteId)).join(', '));
    console.log(`\nNext: Website Studio > ${opts.domain} > Publish now (or Staging > Push to production); then wp-backup.mjs after --domain ${opts.domain}.`);
  }
} catch (e) {
  console.error(e.message);
  code = 2;
} finally { await pool.close(); }
process.exit(code);
