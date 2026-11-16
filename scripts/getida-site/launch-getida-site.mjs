// scripts/getida-site/launch-getida-site.mjs: LAUNCH DAY, IA staff. Makes getida.ai a Website Studio
// site of Intelligent Analytics' business on PRODUCTION, ready for the Portal's Publish button.
// Run only on Brandon's go (same day as the new IA site). Steps and checks:
// knowledge-base/projects/RUNBOOK_GETIDA_GO_LIVE_2026-11-10.md, "getida.ai website launch day".
//
//   dry run (default, writes nothing):
//     SERVICES_SQL_SERVER=sql-iadm-prod-cus.database.windows.net SQL_USER= SQL_PASSWORD= \
//       node scripts/getida-site/launch-getida-site.mjs --tenant <IA business id>
//   write:  ... --apply --confirm-production getida.ai
//   options: --hostinger hpanel (default: the getida.ai website was added in hPanel first)
//            --hostinger api    (make the Hostinger website by API, as an AI website build does:
//                                needs HOSTINGER_API_TOKEN, HOSTINGER_DEFAULT_ORDER_ID, KEY_VAULT_URI)
//            --ask-ida-api https://demo-api.getida.ai/api/v1/ida-demo (default)
//            --ga4 G-XXXXXXX     (the GA4 measurement ID, when Brandon has one)
//            --brand <IDA_brand folder>   --over-limit-ok (Brandon allowed a site over the plan's limit)
//   env GETIDA_PORTAL_URL=https://portal.intelligentanalyticsdm.com  when app.getida.ai is not live yet
//   test on the local dev stack: --dev (local container only; the dev folder target)
//
// What it writes, with the same library calls the Portal's routes use (no route makes a second
// Website Studio site yet: build gap G1):
//   1. arion.site: getida.ai for the business, Website Studio (publish_mode static), its form token.
//      Kept when it already exists (re-run safe).
//   2. where it publishes: production = IA's Hostinger account over SFTP into
//      /home/<user>/domains/getida.ai/public_html, address https://getida.ai/ (the target
//      lib/websiteBuilder/staticHost.js setUpDomainHost writes for every ARION domain site);
//      --dev = the dev folder target.
//   3. Settings > Tracking & scripts: head code (Sora font, bar color; the tab icon is the design's Site icon), the Ask IDA bubble before
//      </body> pointed at the public demo API, and the GA4 ID when given.
//   4. the design (scripts/dev/getida-site/design.mjs) as a saved version.
// Publishing is NOT done here: Portal (acting as Intelligent Analytics) > Digital Presence > pick
// getida.ai > Website > Pages > Publish now.
//
// Guards, by presence of a marker, never absence: production needs the server name sql-iadm-prod*,
// an Entra login AND --confirm-production getida.ai; --dev needs the local container (login sa).
// Anything else is refused before a write.

import 'dotenv/config';
import sql from 'mssql';
import crypto from 'node:crypto';
import { getServicesPool } from '../../db/servicesPool.js';
import { isLocalDatabase } from '../../lib/websiteBuilder/aiDevStub.js';
import { upsertTarget, setPublishMode, setTracking, listTargets } from '../../lib/sitePublish/store.js';
import { normalizeTracking } from '../../lib/sitePublish/transforms.js';
import * as D from '../../lib/siteDesign/store.js';
import { setUpDomainHost, iaStaticHost, domainRoot } from '../../lib/websiteBuilder/staticHost.js';
import { generateSiteToken, hashSiteToken } from '../../lib/siteToken.js';
import { firePlatformEvent } from '../../lib/platformEvents.js';
import { highestBaseTier } from '../../lib/tierCheck.js';
import { arionLimit } from '../../lib/arionCatalog.js';
import { askIdaEmbed } from '../../lib/askIda/askIdaWidget.js';
import { buildSite, PORTAL, productPagesFromEnv } from '../dev/getida-site/design.mjs';
import { loadImages, headCode, DEFAULT_BRAND_DIR } from '../dev/getida-site/images.mjs';

export const DOMAIN = 'getida.ai';
export const ASK_IDA_DEFAULT = 'https://demo-api.getida.ai/api/v1/ida-demo';
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Which database this is, from what the server says about itself. Pure. */
export function targetKind({ srv, login, db }) {
  if (/^sql-iadm-prod/i.test(String(srv)) && String(login).includes('@')) return 'production';
  if (String(login) === 'sa' && db === 'iadm_services' && !/sql-iadm/i.test(String(srv))) return 'dev';
  return 'other';
}

/** The arguments, checked. Pure. Returns { problems, o }. */
export function readArgs(argv) {
  const flag = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
  const o = {
    tenant: String(flag('tenant', '')).toLowerCase(),
    apply: argv.includes('--apply'),
    dev: argv.includes('--dev'),
    confirm: flag('confirm-production', null),
    hostinger: flag('hostinger', 'hpanel'),
    askIdaApi: flag('ask-ida-api', ASK_IDA_DEFAULT),
    ga4: flag('ga4', null),
    brand: flag('brand', DEFAULT_BRAND_DIR),
    overLimitOk: argv.includes('--over-limit-ok'),
  };
  const problems = [];
  if (!GUID.test(o.tenant)) problems.push('--tenant <the Intelligent Analytics business id>');
  if (!['hpanel', 'api'].includes(o.hostinger)) problems.push('--hostinger hpanel|api');
  if (o.ga4 && !/^G-[A-Z0-9]{4,15}$/.test(o.ga4)) problems.push('--ga4 must look like G-XXXXXXX');
  if (!o.dev && !/^https:\/\//.test(o.askIdaApi)) problems.push('--ask-ida-api must be https on production');
  if (o.apply && !o.dev && o.confirm !== DOMAIN) problems.push(`a production write needs --confirm-production ${DOMAIN}`);
  return { problems, o };
}

async function main() {
  const { problems, o } = readArgs(process.argv.slice(2));
  if (problems.length) { console.error(`REFUSED: ${problems.join('; ')}`); process.exit(2); }
  if (o.dev && (!isLocalDatabase(process.env) || String(process.env.NODE_ENV || '').toLowerCase() === 'production')) {
    console.error('REFUSED: --dev needs the local dev database.'); process.exit(2);
  }

  const pool = await getServicesPool();
  const who = (await pool.request().query('SELECT DB_NAME() AS db, @@SERVERNAME AS srv, SUSER_SNAME() AS login')).recordset[0];
  const kind = targetKind(who);
  console.log(`target: db=${who.db} server=${who.srv} login=${who.login} -> ${kind.toUpperCase()}`);
  if (o.dev ? kind !== 'dev' : kind !== 'production') {
    console.error(`REFUSED: ${o.dev ? '--dev' : 'without --dev this'} needs ${o.dev ? 'the local container' : 'production (sql-iadm-prod*, Entra login)'}; this is ${kind}.`);
    process.exit(2);
  }

  // The business and its websites (the plan's website limit, as Add a website counts it).
  const tenantRow = (await pool.request().input('t', sql.UniqueIdentifier, o.tenant)
    .query('SELECT TOP 1 [plan], primary_email FROM arion.tenant WHERE tenant_id = @t')).recordset[0];
  const sites = (await pool.request().input('t', sql.UniqueIdentifier, o.tenant)
    .query('SELECT site_id, domain, arion_tier, publish_mode, status FROM arion.site WHERE tenant_id = @t ORDER BY created_at')).recordset;
  const tier = highestBaseTier([tenantRow?.plan, ...sites.map((s) => s.arion_tier)]);
  const limit = tier ? (tier === 'enterprise' ? null : arionLimit('arion_websites', tier)) : null;
  console.log(`business ${o.tenant}: ARION plan ${tier || 'unknown'} (${tenantRow ? 'arion.tenant row found' : 'NO arion.tenant row'}), websites ${sites.length}${limit != null ? ` of ${limit}` : ''}`);
  for (const s of sites) console.log(`  ${s.site_id}  ${s.domain}  ${s.publish_mode || '-'}  ${s.status || '-'}  ${s.arion_tier || '-'}`);
  if (!tenantRow && !sites.length) { console.error('REFUSED: no ARION business with that id. Check the id (Portal > the business > its id).'); process.exit(2); }

  const existing = sites.find((s) => String(s.domain).toLowerCase() === DOMAIN);
  if (!existing && limit != null && sites.length >= limit && !o.overLimitOk) {
    console.error(`REFUSED: the ${tier} plan allows ${limit} website(s) and the business has ${sites.length}. Brandon decides: raise the plan, or re-run with --over-limit-ok.`);
    process.exit(2);
  }

  // The product pages (/products/<name>/) stay OFF on the live site until Brandon passes them: on only with
  // GETIDA_PRODUCT_PAGES=on (design.mjs). The launch of 15 Nov 2026 goes up without them.
  const productPages = productPagesFromEnv();
  const design = buildSite(loadImages(o.brand), { productPages });
  const text = D.checkDesign(design);
  const hash = D.hashOf(text);
  const tracking = normalizeTracking({ ga4: o.ga4, metaPixel: null, headHtml: headCode(o.brand), bodyHtml: askIdaEmbed({ api: o.askIdaApi, site: 'getida.ai' }) });
  const current = existing ? await D.getDesign(pool, existing.site_id, 'production') : null;
  console.log(`site: ${existing ? `exists ${existing.site_id} (kept)` : 'will be created (Website Studio, static)'}`);
  console.log(`design: ${design.pages.length} pages, ${text.length} bytes, hash ${hash.slice(0, 12)}${current ? (current.content_hash === hash ? ' (same as the saved one)' : ` (saved one ${String(current.content_hash || '').slice(0, 12)} is replaced, kept as a version)`) : ''}`);
  console.log(`Log in and Start free -> ${PORTAL} (GETIDA_PORTAL_URL to change)`);
  console.log(`product pages: ${productPages ? 'ON (GETIDA_PRODUCT_PAGES=on)' : 'OFF (set GETIDA_PRODUCT_PAGES=on after Brandon passes them)'}`);
  console.log(`head code ${tracking.headHtml.length} chars; Ask IDA -> ${o.askIdaApi} (${tracking.bodyHtml.length} chars); GA4 ${tracking.ga4 || 'none'}`);
  console.log(`host: ${o.dev ? 'dev folder target' : o.hostinger === 'api' ? 'make the Hostinger website by API, then the SFTP target' : `SFTP to IA's Hostinger account, ${domainRoot('<user>', DOMAIN)}, https://${DOMAIN}/ (website added in hPanel first)`}`);
  if (!o.apply) { console.log('dry run: nothing written. Add --apply --confirm-production getida.ai to write.'); await pool.close(); return; }

  // 1. The site row (as the seed and POST /arion/sites/provision write it, but Website Studio, not WordPress).
  let siteId = existing?.site_id;
  if (!siteId) {
    siteId = crypto.randomUUID();
    const raw = generateSiteToken();
    const tx = pool.transaction();
    await tx.begin();
    try {
      await new sql.Request(tx)
        .input('siteId', sql.UniqueIdentifier, siteId).input('tenantId', sql.UniqueIdentifier, o.tenant)
        .input('domain', sql.NVarChar(253), DOMAIN).input('tier', sql.NVarChar(20), tier || 'lite')
        .input('tokenHash', sql.NVarChar(64), hashSiteToken(raw)).input('raw', sql.NVarChar(200), raw)
        .query(`INSERT INTO arion.site
                  (site_id, tenant_id, domain, domain_mode, hosting_plan, arion_tier, site_token_hash, site_token_raw,
                   site_token_last_rotated, status, gbp_connected, gsc_connected, google_ads_linked, apple_claimed,
                   publish_mode, created_at, updated_at)
                VALUES
                  (@siteId, @tenantId, @domain, N'byod', N'static', @tier, @tokenHash, @raw,
                   SYSDATETIMEOFFSET(), N'active', 0, 0, 0, 0, N'static', SYSDATETIMEOFFSET(), SYSDATETIMEOFFSET())`);
      await firePlatformEvent(tx, { tenantId: o.tenant, eventType: 'arion.site.provisioned', eventRefId: siteId, payload: { site_id: siteId, domain: DOMAIN, arion_tier: tier || 'lite', source: 'launch-getida-site' } });
      await tx.commit();
    } catch (e) { await tx.rollback(); throw e; }
    console.log('created site', siteId);
  }
  const site = { site_id: siteId };

  // 2. Where it publishes.
  if (o.dev) {
    const base = String(process.env.DESIGN_PUBLISH_BASE || 'http://127.0.0.1:5190').replace(/\/+$/, '');
    await upsertTarget(pool, { siteId, env: 'production', kind: 'folder', rootPath: 'getida-ai', publicUrl: `${base}/__site/getida-ai`, switchMode: 'swap' });
    await setPublishMode(pool, siteId, 'static');
  } else if (o.hostinger === 'api') {
    const r = await setUpDomainHost(pool, site, DOMAIN, { env: process.env });
    console.log('Hostinger website and target:', r.url);
  } else {
    const ia = await iaStaticHost(process.env);
    const username = process.env.HOSTINGER_DEFAULT_USERNAME || ia.username;
    await upsertTarget(pool, { siteId, env: 'production', kind: 'sftp', host: ia.host, port: ia.port, username, secretRef: ia.secretRef, rootPath: domainRoot(username, DOMAIN), publicUrl: `https://${DOMAIN}/`, switchMode: 'swap' });
    await setPublishMode(pool, siteId, 'static');
  }
  // A static site's forms post with the site's token (getida.ai has no forms today; kept for the first one).
  const tok = (await pool.request().input('s', sql.UniqueIdentifier, siteId).query('SELECT site_token_raw FROM arion.site WHERE site_id = @s')).recordset[0];
  if (tok && !tok.site_token_raw) {
    const raw = generateSiteToken();
    await pool.request().input('s', sql.UniqueIdentifier, siteId).input('raw', sql.NVarChar(200), raw).input('hash', sql.NVarChar(64), hashSiteToken(raw))
      .query('UPDATE arion.site SET site_token_raw = @raw, site_token_hash = @hash, site_token_last_rotated = SYSDATETIMEOFFSET() WHERE site_id = @s AND site_token_raw IS NULL');
  }
  console.log('target:', (await listTargets(pool, siteId)).map((t) => `${t.env}:${t.kind}@${t.root_path} -> ${t.public_url}`).join(', '));

  // 3. Tracking & scripts.
  await setTracking(pool, siteId, tracking);
  console.log('tracking and scripts saved');

  // 4. The design.
  const row = await D.putDesign(pool, { siteId, env: 'production', text, by: 'launch-getida-site (IA staff)', kind: 'save' });
  console.log('design saved:', row?.content_hash ? String(row.content_hash).slice(0, 12) : 'ok');
  console.log(`\nNext: Portal (acting as Intelligent Analytics) > Digital Presence > pick ${DOMAIN} > Website > Pages > Publish now. Then the checks in the runbook.`);
  await pool.close();
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/').replace(/^\//, '')}`) {
  main().catch((e) => { console.error(e); process.exit(1); });
}

export default { readArgs, targetKind, DOMAIN, ASK_IDA_DEFAULT };
