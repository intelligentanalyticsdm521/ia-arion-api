// scripts/dev/getida-site/seed-getida-site.mjs: DEV ONLY. Makes the getida.ai
// marketing website a second Website Studio site of the Intelligent Analytics
// business on the LOCAL dev stack, from Brandon's approved mockup v4
// (knowledge-base/walks/MOCKUP_IDA_WEBSITE_v4_2026-11-15.html, approved 15 Nov 2026).
//
//   node scripts/dev/getida-site/seed-getida-site.mjs            dry run: prints what it would do
//   node scripts/dev/getida-site/seed-getida-site.mjs --apply    does it
//        [--api http://localhost:4014] [--tenant <dev business id>] [--brand <IDA_brand folder>]
//        [--ask-ida-api http://localhost:4011/api/v1/ida-demo]   (the LUMEN demo API the Ask IDA bubble calls: the review
//        LUMEN, which serves IDA AI's mark at /mark.svg; design.mjs ASK_IDA_DEV_API)
//        [--no-catalog] [--oliver-api <url>] [--arion-api <url>]   (Pricing's prices: read from the IDA sign-up catalog, the
//        one the Portal's sign-up reads, read only (catalog-prices.mjs); --no-catalog builds from design.mjs PRICE_BOOK)
//
// What it does, through arion-api's own routes where one exists (the dev
// auth seam, x-dev-tenant), else the same library calls IA staff use
// (scripts/site-publish-target.mjs):
//   1. the site: the arion.site row as POST /arion/sites would write it (that route is not
//      mounted; see below), kept when it already exists
//   2. where it publishes: the dev FOLDER target (the Design Builder's dev publish
//      folder, served by the Portal's scripts/design/dev-publish.mjs on 127.0.0.1:5190),
//      publishing mode Static
//   3. Tracking & scripts > head code: the Sora and Manrope web fonts (not in the builder's font list) and the
//      browser bar color; code before </body>: the Ask IDA bubble on every page (lib/askIda/askIdaWidget.js).
//      The tab icon is the design's Site settings > Site icon (IDA's six-node mark, images.mjs siteIcon)
//   4. the design: PUT /arion/sites/:id/design { kind: 'save' } (a version is kept)
//   5. the demo videos, their posters and captions into the dev publish folder's videos/ (only what is missing),
//      so every video shows its poster (scripts/getida-site/upload-getida-videos.mjs copyToFolder)
//   6. /llms.txt (the product pages' words for AI tools) into the dev publish folder (write-getida-llms.mjs)
// Publishing is NOT done here: open the site in Website Studio and press Publish.
//
// Guards (presence of a dev marker, never absence): NODE_ENV is not production,
// the database server is local (lib/websiteBuilder/aiDevStub.js isLocalDatabase),
// and the connected server answers as the local container (login sa, no
// sql-iadm-prod name). Never run against production: getida.ai goes live only
// with Brandon's go (knowledge-base/projects/BUILD_GETIDA_WEBSITE_2026-11-11.md).

import 'dotenv/config';
import sql from 'mssql';
import { getServicesPool } from '../../../db/servicesPool.js';
import { isLocalDatabase } from '../../../lib/websiteBuilder/aiDevStub.js';
import { upsertTarget, setPublishMode, listTargets } from '../../../lib/sitePublish/store.js';
import { generateSiteToken, hashSiteToken } from '../../../lib/siteToken.js';
import { firePlatformEvent } from '../../../lib/platformEvents.js';
import crypto from 'node:crypto';
import { buildSite, ASK_IDA_DEV_API } from './design.mjs';
import { uploadPlan, copyToFolder, DEFAULTS as VIDEO_DEFAULTS } from '../../getida-site/upload-getida-videos.mjs';
import { llmsText, writeToFolder as writeLlms } from '../../getida-site/write-getida-llms.mjs';
import { folderRoot } from '../../../lib/sitePublish/targets/folder.js';
import path from 'node:path';
import { askIdaEmbed } from '../../../lib/askIda/askIdaWidget.js';
import { loadImages, headCode, DEFAULT_BRAND_DIR } from './images.mjs';
import { readCatalogPrices, CATALOG_APIS } from './catalog-prices.mjs';

const args = process.argv.slice(2);
const flag = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const apply = args.includes('--apply');
const API = String(flag('api', 'http://localhost:4014')).replace(/\/+$/, '');
// The Intelligent Analytics business on the dev database (the IA POC fixture agency).
const TENANT = String(flag('tenant', '1a1a1a1a-0000-4000-8000-00000001a1a1')).toLowerCase();
const DOMAIN = 'getida.ai';
const FOLDER = 'getida-ai';
const PUBLISH_BASE = String(process.env.DESIGN_PUBLISH_BASE || 'http://127.0.0.1:5190').replace(/\/+$/, '');
const ASK_IDA_API = String(flag('ask-ida-api', ASK_IDA_DEV_API));

function die(m) { console.error(`REFUSED: ${m}`); process.exit(2); }

if (String(process.env.NODE_ENV || '').toLowerCase() === 'production') die('NODE_ENV is production.');
if (!isLocalDatabase(process.env)) die(`the database server is not local (${process.env.SERVICES_SQL_SERVER || process.env.SQL_SERVER}).`);
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(API)) die(`the API is not a local address (${API}).`);

const pool = await getServicesPool();
const who = (await pool.request().query('SELECT DB_NAME() AS db, @@SERVERNAME AS srv, SUSER_SNAME() AS login')).recordset[0];
console.log('database:', who);
if (/sql-iadm-prod/i.test(who.srv) || String(who.login).includes('@') || who.login !== 'sa' || who.db !== 'iadm_services') die('not the local dev container.');

const H = { 'content-type': 'application/json', 'x-dev-tenant': TENANT };
async function api(method, path, body) {
  const r = await fetch(`${API}${path}`, { method, headers: H, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${text.slice(0, 400)}`);
  return json;
}

const BRAND_DIR = flag('brand', DEFAULT_BRAND_DIR);
// Pricing's prices from the IDA sign-up catalog (what sign-up charges), so the site and the software say the same.
let prices;
let source;
if (!args.includes('--no-catalog')) {
  const cat = await readCatalogPrices({ oliverApi: flag('oliver-api', CATALOG_APIS.oliver), arionApi: flag('arion-api', CATALOG_APIS.arion) });
  prices = cat.book;
  source = cat.source;
  console.log(`prices: ${source}`);
  for (const line of cat.notes) console.log(`  ${line}`);
} else console.log('prices: design.mjs PRICE_BOOK (--no-catalog)');
// DEV: the product pages are on (Brandon reviews them on dev; the live build leaves them off, design.mjs GETIDA_PRODUCT_PAGES).
const design = buildSite(loadImages(BRAND_DIR), { prices, source, productPages: true });
// Head code: the Sora and Manrope web fonts and the browser bar color (images.mjs headCode).
const HEAD_HTML = headCode();
console.log(`design: ${design.pages.length} pages (${design.pages.map((p) => p.title).join(', ')}), ${JSON.stringify(design).length} bytes`);

const existing = (await pool.request().input('t', sql.UniqueIdentifier, TENANT).input('d', sql.NVarChar(253), DOMAIN)
  .query('SELECT site_id, status, publish_mode FROM arion.site WHERE tenant_id = @t AND domain = @d')).recordset[0];
console.log('site:', existing ? `exists ${existing.site_id}` : 'will be created (arion.site row, static)');
if (!apply) { console.log('dry run: add --apply to write'); process.exit(0); }

// 1. The site.
let siteId = existing?.site_id;
if (!siteId) {
  // No route makes a second site: routes/arion/sites.js (POST /arion/sites and the Portal's
  // "Add a website" POST /arion/sites/provision) is not mounted in index.js or routes/arion.js
  // (404, found 11 Nov 2026). So the row is written here with the same columns POST
  // /arion/sites writes, as a static site, plus its platform event row.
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
    await firePlatformEvent(tx, { tenantId: TENANT, eventType: 'arion.site.provisioned', eventRefId: siteId, payload: { site_id: siteId, domain: DOMAIN, arion_tier: 'pro', source: 'dev seed getida.ai' } });
    await tx.commit();
  } catch (e) { await tx.rollback(); throw e; }
  console.log('created site', siteId);
}
// A static Website Studio site has nothing to provision: it is ready once it has a publish target.
await pool.request().input('s', sql.UniqueIdentifier, siteId)
  .query(`UPDATE arion.site SET status = N'active', updated_at = SYSDATETIMEOFFSET() WHERE site_id = @s AND status = N'provisioning'`);

// 2. Where it publishes: the dev folder target (as scripts/site-publish-target.mjs --kind folder writes it).
await upsertTarget(pool, { siteId, env: 'production', kind: 'folder', rootPath: FOLDER, publicUrl: `${PUBLISH_BASE}/__site/${FOLDER}`, switchMode: 'swap' });
await setPublishMode(pool, siteId, 'static');
const tok = await pool.request().input('s', sql.UniqueIdentifier, siteId).query('SELECT site_token_raw FROM arion.site WHERE site_id = @s');
if (tok.recordset[0] && !tok.recordset[0].site_token_raw) {
  const raw = generateSiteToken();
  await pool.request().input('s', sql.UniqueIdentifier, siteId).input('raw', sql.NVarChar(200), raw).input('hash', sql.NVarChar(64), hashSiteToken(raw))
    .query('UPDATE arion.site SET site_token_raw = @raw, site_token_hash = @hash, site_token_last_rotated = SYSDATETIMEOFFSET() WHERE site_id = @s AND site_token_raw IS NULL');
}
console.log('target:', (await listTargets(pool, siteId)).map((t) => `${t.env}:${t.kind}@${t.root_path} -> ${t.public_url}`).join(', '));

// 3. Tracking & scripts > head code: the web fonts and bar color; code before </body>: the Ask IDA bubble.
await api('PUT', `/arion/sites/${siteId}/publishing/tracking`, { ga4: null, metaPixel: null, headHtml: HEAD_HTML, bodyHtml: askIdaEmbed({ api: ASK_IDA_API, site: 'getida.ai' }) });
console.log(`head code: Sora and Manrope web fonts and bar color (${HEAD_HTML.length} characters); Site icon: ${design.settings?.icon ? 'the six-node mark' : 'none'}; body code: Ask IDA bubble -> ${ASK_IDA_API}`);

// 4. The design (a saved version).
const put = await api('PUT', `/arion/sites/${siteId}/design?env=production`, { design, kind: 'save' });
console.log('design saved:', put?.data?.hash || put?.data?.contentHash || 'ok');

// 5. The demo videos with their posters and captions, into the dev publish folder (never the release manifest).
const plan = uploadPlan({ seriesDir: flag('series-dir', VIDEO_DEFAULTS.seriesDir) });
if (plan.missing.length) console.log(`videos: listed but missing in the series folder: ${plan.missing.join(', ')}`);
const vids = copyToFolder(plan, path.join(folderRoot(), FOLDER));
console.log(`videos: ${vids.copied.length} copied, ${vids.same.length} already there (${plan.files.length} files: .mp4, poster .jpg, captions .vtt)`);

// 6. /llms.txt for AI tools, written from the same page data (scripts/getida-site/write-getida-llms.mjs), into the dev
// publish folder only; a publish leaves it there (it is not in the release manifest).
const llms = writeLlms(path.join(folderRoot(), FOLDER), llmsText(design));
console.log(`llms.txt: ${llms.written ? 'written' : 'unchanged'} ${llms.path}`);
console.log(`\nNext: Portal > Digital Presence > pick ${DOMAIN} > Website Studio > Publish. It opens at ${PUBLISH_BASE}/__site/${FOLDER}`);
process.exit(0);
