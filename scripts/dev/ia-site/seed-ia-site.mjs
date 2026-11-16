// scripts/dev/ia-site/seed-ia-site.mjs: DEV ONLY. Makes the new Intelligent
// Analytics website (the migration pilot, RUNBOOK_SITE_MIGRATION_2026-11-12.md)
// a Website Studio site of the Intelligent Analytics business on the LOCAL dev
// stack, from Brandon's approved copy and mockup of 13 Nov 2026.
//
//   node scripts/dev/ia-site/seed-ia-site.mjs            dry run: prints what it would do
//   node scripts/dev/ia-site/seed-ia-site.mjs --apply    does it
//        [--api http://localhost:4014] [--tenant <dev business id>] [--brand <logo folder>]
//        [--ask-ida-api http://localhost:4111/api/v1/ida-demo]   (the LUMEN demo API the Ask IDA bubble calls)
//
// What it does, through arion-api's own routes where one exists (the dev auth
// seam, x-dev-tenant), else the same library calls IA staff use:
//   1. the site: an arion.site row for intelligentanalyticsdm.com, static. No route makes a
//      Website Studio site yet (Add a website is the WordPress-on-Hostinger path; gap G1 of the
//      getida.ai build), so the row is written as POST /arion/sites would write it; kept when it exists
//   2. where it publishes: the dev FOLDER target intelligentanalyticsdm-com (served by the Portal's
//      scripts/design/dev-publish.mjs on 127.0.0.1:5190), publishing mode Static
//   3. Settings > Publishing > Tracking & scripts: GA4 G-280JCFM3EK; head code = the Search Console
//      verification tag (runbook site notes), Manrope (not in the builder's font list) and the bar color
//      (the tab icon is the design's Site settings > Site icon, the IA mark: images.mjs siteIcon);
//      code before </body> = none (the site's chat is the business website chat, added at publish)
//   4. SEO > Redirects & 404s: the redirect map (copy section 6, runbook: /book-a-call and /sharethelove)
//   5. the design: PUT /arion/sites/:id/design { kind: 'save' } (a version is kept)
// Publishing is NOT done here: open the site in Website Studio and press Publish.
//
// Guards (presence of a dev marker, never absence): NODE_ENV is not production,
// the database server is local, and the connected server answers as the local
// container (login sa, iadm_services, no sql-iadm-prod name). Never production,
// never Hostinger, never the live intelligentanalyticsdm.com.

import 'dotenv/config';
import sql from 'mssql';
import crypto from 'node:crypto';
import { getServicesPool } from '../../../db/servicesPool.js';
import { isLocalDatabase } from '../../../lib/websiteBuilder/aiDevStub.js';
import { upsertTarget, setPublishMode, listTargets } from '../../../lib/sitePublish/store.js';
import { generateSiteToken, hashSiteToken } from '../../../lib/siteToken.js';
import { firePlatformEvent } from '../../../lib/platformEvents.js';
import { buildSite } from './design.mjs';
import { loadImages, headCode, GA4, DEFAULT_BRAND_DIR } from './images.mjs';
import { REDIRECTS } from './redirects.mjs';

const args = process.argv.slice(2);
const flag = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const apply = args.includes('--apply');
const API = String(flag('api', 'http://localhost:4014')).replace(/\/+$/, '');
// The Intelligent Analytics business on the dev database (the IA POC fixture agency).
const TENANT = String(flag('tenant', '1a1a1a1a-0000-4000-8000-00000001a1a1')).toLowerCase();
const DOMAIN = 'intelligentanalyticsdm.com';
const FOLDER = 'intelligentanalyticsdm-com';
const PUBLISH_BASE = String(process.env.DESIGN_PUBLISH_BASE || 'http://127.0.0.1:5190').replace(/\/+$/, '');

function die(m) { console.error(`REFUSED: ${m}`); process.exit(2); }

if (String(process.env.NODE_ENV || '').toLowerCase() === 'production') die('NODE_ENV is production.');
if (!isLocalDatabase(process.env)) die(`the database server is not local (${process.env.SERVICES_SQL_SERVER || process.env.SQL_SERVER}).`);
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(API)) die(`the API is not a local address (${API}).`);

const pool = await getServicesPool();
const who = (await pool.request().query('SELECT DB_NAME() AS db, @@SERVERNAME AS srv, SUSER_SNAME() AS login')).recordset[0];
console.log('database:', who);
if (/sql-iadm-prod/i.test(who.srv) || String(who.login).includes('@') || String(who.login).toLowerCase() !== 'sa' || who.db !== 'iadm_services') die('not the local dev container.');

const H = { 'content-type': 'application/json', 'x-dev-tenant': TENANT };
async function api(method, path, body) {
  const r = await fetch(`${API}${path}`, { method, headers: H, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${text.slice(0, 400)}`);
  return json;
}

const BRAND_DIR = flag('brand', DEFAULT_BRAND_DIR);
const design = buildSite(loadImages(BRAND_DIR));
const HEAD_HTML = headCode();
// Code before </body>: nothing. The site's chat is the business website chat (Ask your business Phase 2,
// 16 Nov 2026): the bubble is added at every publish while the site's chat is switched on (SPARK > Leads >
// Lead sources > Website chat), set up as IDA Basic for websites, "Ask IDA" (LUMEN
// scripts/chat/setup-ia-website-chat.mjs). It no longer carries IDA's demo bubble.
const BODY_HTML = '';
console.log(`design: ${design.pages.length} pages, ${JSON.stringify(design).length} bytes; head code ${HEAD_HTML.length} characters; ${REDIRECTS.length} redirects`);

const existing = (await pool.request().input('t', sql.UniqueIdentifier, TENANT).input('d', sql.NVarChar(253), DOMAIN)
  .query('SELECT site_id, status, publish_mode FROM arion.site WHERE tenant_id = @t AND domain = @d')).recordset[0];
console.log('site:', existing ? `exists ${existing.site_id}` : 'will be created (arion.site row, static)');
if (!apply) { console.log('dry run: add --apply to write'); process.exit(0); }

// 1. The site.
let siteId = existing?.site_id;
if (!siteId) {
  siteId = crypto.randomUUID();
  const raw = generateSiteToken();
  const tx = pool.transaction();
  await tx.begin();
  try {
    await new sql.Request(tx)
      .input('siteId', sql.UniqueIdentifier, siteId).input('tenantId', sql.UniqueIdentifier, TENANT)
      .input('domain', sql.NVarChar(253), DOMAIN).input('tokenHash', sql.NVarChar(64), hashSiteToken(raw)).input('raw', sql.NVarChar(200), raw)
      .query(`INSERT INTO arion.site
                (site_id, tenant_id, domain, hosting_plan, arion_tier, site_token_hash, site_token_raw,
                 site_token_last_rotated, status, gbp_connected, gsc_connected,
                 google_ads_linked, apple_claimed, publish_mode, created_at, updated_at)
              VALUES
                (@siteId, @tenantId, @domain, N'static', N'pro', @tokenHash, @raw,
                 SYSDATETIMEOFFSET(), N'active', 0, 0, 0, 0,
                 N'static', SYSDATETIMEOFFSET(), SYSDATETIMEOFFSET())`);
    await firePlatformEvent(tx, { tenantId: TENANT, eventType: 'arion.site.provisioned', eventRefId: siteId, payload: { site_id: siteId, domain: DOMAIN, arion_tier: 'pro', source: 'dev seed IA site (migration pilot)' } });
    await tx.commit();
  } catch (e) { await tx.rollback(); throw e; }
  console.log('created site', siteId);
}

// 2. Where it publishes: the dev folder target (as scripts/site-publish-target.mjs --kind folder writes it).
await upsertTarget(pool, { siteId, env: 'production', kind: 'folder', rootPath: FOLDER, publicUrl: `${PUBLISH_BASE}/__site/${FOLDER}`, switchMode: 'swap' });
await setPublishMode(pool, siteId, 'static');
console.log('target:', (await listTargets(pool, siteId)).map((t) => `${t.env}:${t.kind}@${t.root_path} -> ${t.public_url}`).join(', '));

// 3. Tracking & scripts.
await api('PUT', `/arion/sites/${siteId}/publishing/tracking`, { ga4: GA4, metaPixel: null, headHtml: HEAD_HTML, bodyHtml: BODY_HTML });
console.log(`tracking: GA4 ${GA4}; head code: Search Console tag, Manrope, bar color; Site icon: ${design.settings?.icon ? 'the IA mark' : 'none'}; body code: none (the website chat comes at publish)`);

// 4. SEO > Redirects & 404s (kept when the same from-address is already there).
const have = (await api('GET', `/arion/sites/${siteId}/seo-redirects`))?.data?.redirects || [];
const key = (f) => String(f || '').toLowerCase().replace(/\/+$/, '');
const byFrom = new Map(have.map((r) => [key(r.from || r.from_path), r]));
let added = 0; let updated = 0;
for (const r of REDIRECTS) {
  const cur = byFrom.get(key(r.from));
  if (!cur) { await api('POST', `/arion/sites/${siteId}/seo-redirects`, r); added++; continue; }
  const curTo = String(cur.to || cur.to_url || '');
  if (curTo !== r.to || Number(cur.code || cur.status_code || 301) !== r.code) {
    await api('PUT', `/arion/sites/${siteId}/seo-redirects/${cur.redirectId || cur.redirect_id || cur.id}`, r); updated++;
  }
}
console.log(`redirects: ${added} added, ${updated} updated, ${REDIRECTS.length - added - updated} already there`);

// 5. The design (a saved version).
const put = await api('PUT', `/arion/sites/${siteId}/design?env=production`, { design, kind: 'save' });
console.log('design saved:', put?.data?.hash || put?.data?.contentHash || 'ok');
console.log(`\nsite id ${siteId}\nNext: Portal > Digital Presence > pick ${DOMAIN} > Website > Pages > Publish now. It opens at ${PUBLISH_BASE}/__site/${FOLDER}`);
process.exit(0);
