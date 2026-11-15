// scripts/ia-site-cutover/setup-ia-site-prod.mjs: PRODUCTION. Puts the new Intelligent Analytics website
// (Website Studio, built and clicked on dev: scripts/dev/ia-site/) into IA's production site record so it
// can be published from Website Studio. Brandon's go, 15 Nov 2026 ("we launch the new static site, save the
// old site to a backup so we can restore if needed"). Runbook: knowledge-base/projects/RUNBOOK_SITE_MIGRATION_2026-11-12.md step 10.
//
//   node scripts/ia-site-cutover/setup-ia-site-prod.mjs                                   dry run: what it would do
//   node scripts/ia-site-cutover/setup-ia-site-prod.mjs --apply --confirm intelligentanalyticsdm.com
//
// What --apply does, with the product's own library calls (the same ones the routes and Add a website use):
//   1. the design: siteDesign/store.putDesign, production, kind 'save' (the previous design is kept as a version)
//   2. Tracking & scripts: GA4 G-280JCFM3EK, the Search Console tag, Manrope + Sora, the bar color (the tab
//      icon is the design's Site settings > Site icon, the IA mark, from the same design builder), and the
//      Ask IDA bubble before </body> (scripts/dev/ia-site/askIda.mjs: site intelligentanalyticsdm.com, Book a
//      call), pointed at the public Ask IDA API both marketing sites use, demo-api.getida.ai (ASK_IDA_PUBLIC_API)
//   3. SEO > Redirects & 404s: the redirect map (added when missing, the same as the dev seed)
//   4. where it publishes: the domain's own folder on IA's Hostinger account over SFTP (switch 'swap': only
//      the site's own files are written; WordPress's files stay until they are moved aside by hand), mode Static
// It does NOT publish and does not touch the host's files: Publish now is pressed in Website Studio.
// Read-only checks first: the IA business, the site row, nothing else.

import sql from 'mssql';
import { AzureCliCredential } from '@azure/identity';
import { putDesign, getDesign } from '../../lib/siteDesign/store.js';
import { upsertTarget, setPublishMode, setTracking, listTargets } from '../../lib/sitePublish/store.js';
import { normalizeTracking } from '../../lib/sitePublish/transforms.js';
import * as R from '../../lib/siteRedirects/store.js';
import { iaStaticHost, domainRoot } from '../../lib/websiteBuilder/staticHost.js';
import { buildSite } from '../dev/ia-site/design.mjs';
import { loadImages, headCode, GA4 } from '../dev/ia-site/images.mjs';
import { REDIRECTS } from '../dev/ia-site/redirects.mjs';
import { iaAskIdaBody, ASK_IDA_PUBLIC_API } from '../dev/ia-site/askIda.mjs';

const IA = '8C9527B9-8999-4B31-A306-F3D4CCC39FBD';
const DOMAIN = 'intelligentanalyticsdm.com';
const SITE_ID = '64C43F2F-B4FE-40C2-B023-0F06F7D275FA';
const args = process.argv.slice(2);
const apply = args.includes('--apply');
const confirm = args[args.indexOf('--confirm') + 1];
if (apply && confirm !== DOMAIN) { console.error(`REFUSED: --apply needs --confirm ${DOMAIN}`); process.exit(2); }

// Production through Brandon's az login (the SQL Entra admin), with THIS repo's mssql so the library calls share its types.
const token = (await new AzureCliCredential().getToken('https://database.windows.net/.default')).token;
const pool = await new sql.ConnectionPool({ server: 'sql-iadm-prod-cus.database.windows.net', database: 'iadm_services', options: { encrypt: true }, authentication: { type: 'azure-active-directory-access-token', options: { token } }, requestTimeout: 120000 }).connect();
const who = (await pool.request().query('SELECT DB_NAME() db, @@SERVERNAME srv')).recordset[0];
console.log('database:', who);
const site = (await pool.request().input('t', sql.UniqueIdentifier, IA).input('d', sql.NVarChar(253), DOMAIN)
  .query('SELECT site_id, domain, status, publish_mode FROM arion.site WHERE tenant_id = @t AND domain = @d')).recordset[0];
if (!site || String(site.site_id).toUpperCase() !== SITE_ID) { console.error('REFUSED: IA\'s site row is not the one expected', site); process.exit(2); }

const design = buildSite(loadImages());
const text = JSON.stringify(design);
const HEAD = headCode();
const BODY = iaAskIdaBody(ASK_IDA_PUBLIC_API);
const now = await getDesign(pool, SITE_ID, 'production').catch(() => null);
console.log(`site ${SITE_ID} ${DOMAIN} (mode ${site.publish_mode || 'unset'}); design ${design.pages.length} pages, ${text.length} bytes; production design today: ${now ? 'yes' : 'none'}`);
console.log('targets today:', (await listTargets(pool, SITE_ID)).map((t) => `${t.env}:${t.kind}@${t.root_path}`).join(', ') || 'none');
if (!apply) { console.log('dry run: add --apply --confirm ' + DOMAIN); process.exit(0); }

const BY = 'Claude (IA site cutover, Brandon go 15 Nov 2026)';
// 1. The design.
const row = await putDesign(pool, { siteId: SITE_ID, env: 'production', text, by: BY, kind: 'save' });
console.log('design saved:', row?.hash || row?.content_hash || 'ok');
// 2. Tracking & scripts.
await setTracking(pool, SITE_ID, normalizeTracking({ ga4: GA4, metaPixel: null, headHtml: HEAD, bodyHtml: BODY }));
console.log(`Ask IDA -> ${ASK_IDA_PUBLIC_API} (${BODY.length} characters)`);
console.log('tracking: GA4', GA4);
// 3. Redirects.
const have = await R.list(pool, SITE_ID);
const key = (f) => String(f || '').toLowerCase().replace(/\/+$/, '');
const haveFrom = new Set(have.map((r) => key(r.from_path || r.from)));
let added = 0;
for (const r of REDIRECTS) {
  if (haveFrom.has(key(r.from))) continue;
  await R.create(pool, SITE_ID, R.checkInput(r), { by: BY, source: 'manual' });
  added++;
}
console.log(`redirects: ${added} added, ${REDIRECTS.length - added} already there`);
// 4. The publish target: the domain's folder on IA's Hostinger account, mode Static.
const ia = await iaStaticHost({ ...process.env, KEY_VAULT_URI: process.env.KEY_VAULT_URI || 'https://kv-iadm-prod.vault.azure.net/' });
const username = process.env.HOSTINGER_DEFAULT_USERNAME || 'u142423944';
await upsertTarget(pool, { siteId: SITE_ID, env: 'production', kind: 'sftp', host: ia.host, port: ia.port, username, secretRef: ia.secretRef, rootPath: domainRoot(username, DOMAIN), publicUrl: `https://${DOMAIN}/`, switchMode: 'swap' });
await setPublishMode(pool, SITE_ID, 'static');
console.log('target:', (await listTargets(pool, SITE_ID)).map((t) => `${t.env}:${t.kind}@${t.root_path} -> ${t.public_url}`).join(', '));
console.log('\nNext: Website Studio (production) > intelligentanalyticsdm.com > Publish now; then move the WordPress files aside.');
process.exit(0);
