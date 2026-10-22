// scripts/dev/seed-seo-extras-dev.mjs - DEV ONLY. Gives the dev SEO site (the
// azure-coyote hostingersite site, the only dev site with an SEO add-on) the
// rows the SEO pages in the new shape read, so they can be clicked on dev:
// a Business Profile location with a map pin, three keywords, two named
// competitors and our own rank readings for them, Search Console months (an
// old page that lost its clicks, page + search pairs, a search on page two),
// Business Profile review pace and listing searches, organic arrivals for two
// existing website-form leads, AI answers citing pages, and one example row
// on each mention list. Everything is fictional or the dev fixture's own.
//
// Refuses to run unless SQL_SERVER is loopback. Re-run safe (it clears its own
// rows first). Nothing here calls a data provider; the map grid and the
// mention finder are filled by their own runners against the sandbox.
//
//   node scripts/dev/seed-seo-extras-dev.mjs [--clear]

import 'dotenv/config';
import sql from 'mssql';
import { getServicesPool } from '../../db/servicesPool.js';

if (!/^(localhost|127\.0\.0\.1)/i.test(String(process.env.SQL_SERVER || ''))) throw new Error('DEV ONLY: SQL_SERVER is not loopback');
const SITE = 'EC5B433E-F36B-1410-8A79-00C2CDF2FC83';
const TENANT = 'A0000001-0000-0000-0000-000000000001';
const HOST = 'https://azure-coyote-795824.hostingersite.com';
const TAG = 'seo-extras-dev-seed';
const pool = await getServicesPool();
const q = (text, bind = (r) => r) => bind(pool.request().input('sid', sql.UniqueIdentifier, SITE).input('tid', sql.UniqueIdentifier, TENANT)).query(text);

// ---- clear what this script wrote before --------------------------------
await q(`DELETE FROM arion.seo_position WHERE site_id = @sid AND source = N'feed' AND serp_features = N'${TAG}'`);
await q(`DELETE FROM arion.seo_ai_answer WHERE site_id = @sid AND raw_ref = N'${TAG}'`);
await q(`DELETE FROM arion.seo_prompt WHERE site_id = @sid AND prompt_group = N'${TAG}' AND NOT EXISTS (SELECT 1 FROM arion.seo_ai_answer a WHERE a.seo_prompt_id = arion.seo_prompt.seo_prompt_id)`);
await q(`DELETE FROM arion.metric_monthly WHERE site_id = @sid AND source = N'${TAG}'`);
await q(`DELETE FROM arion.seo_mention WHERE site_id = @sid AND url LIKE N'%.test/%'`);
await q(`DELETE FROM lumen.attribution_touchpoint WHERE LOWER(tenant_id) = LOWER(CAST(@tid AS NVARCHAR(100))) AND campaign = N'${TAG}'`);
if (process.argv.includes('--clear')) { console.log('cleared'); process.exit(0); }

// ---- the location (map pin), keywords, competitors -----------------------
await q(`IF NOT EXISTS (SELECT 1 FROM arion.business_location WHERE site_id = @sid)
  INSERT INTO arion.business_location (location_id, tenant_id, site_id, gbp_location_id, display_name, address_line1, city, region, postal_code, country, latitude, longitude, phone, place_id, is_primary)
  VALUES (NEWID(), @tid, @sid, N'locations/dev-fake', N'Summit Lawn & Landscape (dev)', N'100 Example Ave', N'Des Moines', N'IA', N'50309', N'US', 41.586800, -93.625000, N'(515) 555-0100', N'dev-place-summit', 1)`);
const kws = ['lawn care des moines', 'landscaping des moines', 'lawn mowing service'];
for (const k of kws) {
  await q(`IF NOT EXISTS (SELECT 1 FROM arion.seo_keyword WHERE site_id = @sid AND keyword = @k)
    INSERT INTO arion.seo_keyword (tenant_id, site_id, keyword, source, place_key) VALUES (@tid, @sid, @k, N'by_hand', N'Des Moines,Iowa,United States')`, (r) => r.input('k', sql.NVarChar(400), k));
}
await q(`UPDATE arion.seo_competitor SET display_name = N'Rival Lawn Co' WHERE site_id = @sid AND domain = N'rival-lawn-example.test' AND display_name IS NULL`);
await q(`IF NOT EXISTS (SELECT 1 FROM arion.seo_competitor WHERE site_id = @sid AND domain = N'greenacres-example.test')
  INSERT INTO arion.seo_competitor (tenant_id, site_id, domain, display_name, source) VALUES (@tid, @sid, N'greenacres-example.test', N'Green Acres Landscaping', N'by_hand')`);

// ---- our own rank readings (you and both competitors) --------------------
const kwRows = (await q(`SELECT seo_keyword_id, keyword FROM arion.seo_keyword WHERE site_id = @sid AND status = N'active'`)).recordset;
const comps = (await q(`SELECT seo_competitor_id, domain FROM arion.seo_competitor WHERE site_id = @sid AND status = N'active'`)).recordset;
const places = { 'lawn care des moines': [7, 2, 4], 'landscaping des moines': [14, 3, 9], 'lawn mowing service': [null, 6, 1] };
for (const k of kwRows) {
  const p = places[k.keyword] || [12, 5, 8];
  const write = (domain, compId, pos) => q(`INSERT INTO arion.seo_position (tenant_id, site_id, seo_keyword_id, engine, competitor_domain, seo_competitor_id, checked_for, checked_at, position, landing_url, depth, serp_features, source)
    VALUES (@tid, @sid, @kid, N'google_desktop', @dom, @cid, CAST(SYSUTCDATETIME() AS date), SYSDATETIMEOFFSET(), @pos, @url, 30, N'${TAG}', N'feed')`,
    (r) => r.input('kid', sql.BigInt, k.seo_keyword_id).input('dom', sql.NVarChar(300), domain).input('cid', sql.BigInt, compId).input('pos', sql.Int, pos).input('url', sql.NVarChar(1000), domain ? null : `${HOST}/hello-world/`));
  await write(null, null, p[0]);
  for (let i = 0; i < comps.length; i++) await write(comps[i].domain, comps[i].seo_competitor_id, p[1 + (i % 2)]);
}

// ---- Search Console and Business Profile months --------------------------
const month = (back) => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - back, 1)).toISOString().slice(0, 10); };
const metric = (m, key, dim, dimv, value) => q(`INSERT INTO arion.metric_monthly (tenant_id, site_id, period_month, source, metric_key, dimension, dimension_value, value)
  VALUES (@tid, @sid, @m, N'${TAG}', @k, @d, @v, @x)`, (r) => r.input('m', sql.Date, month(m)).input('k', sql.NVarChar(80), key).input('d', sql.NVarChar(40), dim).input('v', sql.NVarChar(200), dimv).input('x', sql.Decimal(18, 4), value));
for (let m = 1; m <= 15; m++) {
  await metric(m, 'gsc_page_clicks', 'page', `${HOST}/spring-cleanup-special/`, m <= 3 ? 0 : 35);
  await metric(m, 'gsc_page_clicks', 'page', `${HOST}/hello-world/`, 20);
}
for (let m = 0; m <= 1; m++) {
  await metric(m, 'gsc_pagequery_clicks', 'page_query', `${HOST}/hello-world/ :: lawn care des moines`, 30);
  await metric(m, 'gsc_pagequery_clicks', 'page_query', `${HOST}/hello-world/ :: weekly lawn mowing`, 10);
}
await metric(1, 'gsc_query_position', 'query', 'aeration des moines', 11.4);
await metric(1, 'gsc_query_impressions', 'query', 'aeration des moines', 420);
await metric(1, 'gbp_review_velocity', null, null, 2);
await metric(1, 'gbp_rating', null, null, 4.6);
await metric(1, 'gbp_response_rate', null, null, 40);
await metric(1, 'gbp_search_keyword_impressions', 'keyword', 'stump grinding near me', 220);

// ---- organic arrivals for two existing website-form leads ----------------
const leads = (await q(`SELECT TOP 2 contact_id, created_at FROM lumen.lead WHERE LOWER(tenant_id) = LOWER(CAST(@tid AS NVARCHAR(100))) AND source = N'website_form' AND contact_id IS NOT NULL ORDER BY created_at DESC`)).recordset;
for (const l of leads) {
  await q(`INSERT INTO lumen.attribution_touchpoint (tenant_id, contact_id, visitor_id, channel, source, campaign, page_url, referrer, occurred_at)
    VALUES (LOWER(CAST(@tid AS NVARCHAR(100))), @cid, NULL, N'organic', N'google', N'${TAG}', N'${HOST}/hello-world/', N'https://www.google.com/', DATEADD(minute, -20, @at))`,
    (r) => r.input('cid', sql.Int, l.contact_id).input('at', sql.DateTime2, new Date(l.created_at)));
}
for (let i = 0; i < 6; i++) {
  await q(`INSERT INTO lumen.attribution_touchpoint (tenant_id, contact_id, visitor_id, channel, source, campaign, page_url, referrer, occurred_at)
    VALUES (LOWER(CAST(@tid AS NVARCHAR(100))), NULL, @vid, N'organic', @src, N'${TAG}', @url, @ref, DATEADD(day, -@d, SYSUTCDATETIME()))`,
    (r) => r.input('vid', sql.NVarChar(100), `vid-seo-seed-${i}`).input('src', sql.NVarChar(120), i < 4 ? 'google' : 'bing')
      .input('url', sql.NVarChar(1000), i < 4 ? `${HOST}/hello-world/` : `${HOST}/`).input('ref', sql.NVarChar(1000), i < 4 ? 'https://www.google.com/' : 'https://www.bing.com/').input('d', sql.Int, i + 1));
}

// ---- AI answers that cite pages (read by the mention finder, free) ------
await q(`IF NOT EXISTS (SELECT 1 FROM arion.seo_prompt WHERE site_id = @sid AND prompt_text = N'best lawn care in des moines')
  INSERT INTO arion.seo_prompt (tenant_id, site_id, prompt_text, prompt_group, source) VALUES (@tid, @sid, N'best lawn care in des moines', N'${TAG}', N'by_hand')`);
const pid = (await q(`SELECT seo_prompt_id FROM arion.seo_prompt WHERE site_id = @sid AND prompt_text = N'best lawn care in des moines'`)).recordset[0].seo_prompt_id;
const cites = JSON.stringify([{ url: 'https://en.wikipedia.org/wiki/Lawn', title: 'Lawn - Wikipedia' }, { url: 'https://www.iastate.edu/', title: 'Iowa State University' }]);
for (const engine of ['chatgpt', 'google_ai_overview']) {
  await q(`INSERT INTO arion.seo_ai_answer (tenant_id, site_id, seo_prompt_id, engine, checked_for, checked_at, answer_text, brand_mentioned, cited_urls_json, source, raw_ref)
    VALUES (@tid, @sid, @pid, @e, CAST(SYSUTCDATETIME() AS date), SYSDATETIMEOFFSET(), N'Several local companies offer lawn care in Des Moines.', 0, @c, N'feed', N'${TAG}')`,
    (r) => r.input('pid', sql.BigInt, pid).input('e', sql.NVarChar(20), engine).input('c', sql.NVarChar(sql.MAX), cites));
}

// ---- one example row on each mention list (fictional .test pages) --------
const rows = [
  ['named_not_linked', 'https://dsm-neighbors.test/best-yard-services', 'dsm-neighbors.test', 'Best yard services in Des Moines', 'Names your business but does not link to your website.', null, 'editor@dsm-neighbors.test'],
  ['wrong_place', 'https://eastside-chamber.test/members', 'eastside-chamber.test', 'Chamber members', 'Links to a page on your site that answers 404 (gone).', `${HOST}/old-services/`, null],
  ['wrong_details', 'https://homefix-directory.test/lawn', 'homefix-directory.test', 'Lawn care directory', 'Links to you but prints (515) 555-0199; your number is (515) 555-0100. Search engines compare these details.', `${HOST}/`, 'listings@homefix-directory.test'],
  ['mention_gap', 'https://dsm-weekly.test/top-landscapers-2026', 'dsm-weekly.test', 'Top landscapers of 2026', 'Names Rival Lawn Co and Green Acres Landscaping, but not you. Pages like this are the easiest to get onto.', null, 'news@dsm-weekly.test'],
];
for (const [kind, url, domain, title, detail, target, email] of rows) {
  await q(`INSERT INTO arion.seo_mention (tenant_id, site_id, kind, url, url_key, domain, title, detail_plain, link_target, contact_email, found_via)
    VALUES (@tid, @sid, @k, @u, @key, @d, @t, @det, @tg, @em, N'web_search')`,
    (r) => r.input('k', sql.NVarChar(20), kind).input('u', sql.NVarChar(1000), url).input('key', sql.NVarChar(400), url.replace(/^https?:\/\//, '')).input('d', sql.NVarChar(253), domain)
      .input('t', sql.NVarChar(400), title).input('det', sql.NVarChar(1000), detail).input('tg', sql.NVarChar(1000), target).input('em', sql.NVarChar(320), email));
}
console.log('seeded the dev SEO site');
process.exit(0);
