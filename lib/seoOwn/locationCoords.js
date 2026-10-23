// lib/seoOwn/locationCoords.js - a business location's latitude and longitude,
// looked up from its Google place id through the data feed we already pay for.
//
// Why (23 Oct 2026): arion.business_location had a city and a place id but no
// coordinates for any business, so the map grid (lib/seoGrid, which centres on
// the location's coordinates) could never run and the local rank checks never
// read from the business's own spot.
//
// THE LOOKUP. DataForSEO Business Data, Google My Business Info, LIVE:
// POST /v3/business_data/google/my_business_info/live with the keyword
// "place_id:<id>" (the provider's documented way to name one listing), the
// country's location code and English. One answer, $0.0054 (FEED_PRICES_USD
// business_info_live). The standard queue is $0.0015 but answers up to 45
// minutes later and needs a stored task and a collector; a location is looked
// up once per place id, so live is the simpler correct choice.
//
// THE MONEY. Every lookup is a cost row (arion.seo_feed_cost, purpose
// location_coords, migration 098) on the location's website, written before
// the answer is used (lib/seoFeedLive.js buyLive), and inside that website's
// month cap (lib/seoFeedCost.js). Only a location whose website has an SEO
// add-on tier with its checks on is looked up: nothing else reads them.
//
// NEVER OVER A PERSON'S COORDINATES. coords_source (migration 098) says who
// set them. Coordinates present with any source other than 'feed' (by hand,
// from Google, or NULL from before 098) are never touched. The feed's own are
// looked up again only when the place id changes. The UPDATE repeats the rule,
// so a hand edit made while a lookup is in flight still wins.
//
// ONCE PER PLACE ID. Before buying, the location is CLAIMED by writing the
// place id to coords_place_id; a lookup that comes back with no coordinates is
// therefore not bought again for the same place id (the script's --retry asks
// again). Two runs at once cannot both claim.
//
// WHO RUNS IT.
//   scripts/_fill_location_coords.mjs   on demand (dry run by default)
//   queueLocationCoords(pool, tenantId) after a location is created or its
//                                       place id changes (lib/integrations/
//                                       gbpSync.js, the listing create route);
//                                       in the background, never blocking the
//                                       caller; without the feed account it
//                                       does nothing at all

import sql from 'mssql';
import { feedConfig, priceUsd } from '../serpFeed.js';
import { buyLive } from '../seoFeedLive.js';
import { recordFeedCost, monthCapFor, monthCostUsd, wouldPassCap } from '../seoFeedCost.js';

export const COORDS_PURPOSE = 'location_coords';
export const COORDS_ENDPOINT = '/v3/business_data/google/my_business_info/live';
/** The provider's location codes for the countries we serve. Another country is reported, not guessed. */
export const COUNTRY_LOCATION_CODES = Object.freeze({ US: 2840, CA: 2124, GB: 2826, AU: 2036, NZ: 2554, IE: 2372 });

/** One lookup's price. */
export const coordsPriceUsd = () => priceUsd('business_info_live', 1);

const has = (v) => v !== null && v !== undefined && v !== '';
const isOn = (v) => v === true || Number(v) === 1;

/**
 * What to do with one location row (joined to its website). PURE.
 * @returns {{ need: boolean, action: string, reason: string }}
 *   action: 'look_up' | 'set_by_hand' | 'already_filled' | 'no_place_id' | 'no_website'
 *           | 'no_seo' | 'country' | 'tried'
 */
export function coordsDecision(row, { retry = false } = {}) {
  const placeId = String(row?.place_id || '').trim();
  if (!placeId) return { need: false, action: 'no_place_id', reason: 'no place id' };
  const anyCoords = has(row.latitude) || has(row.longitude);
  const source = row.coords_source || null;
  if (anyCoords && source !== 'feed') {
    return { need: false, action: 'set_by_hand', reason: `coordinates already set (${source || 'before the source was kept'}); never overwritten` };
  }
  const forThisPlace = String(row.coords_place_id || '') === placeId;
  if (anyCoords && forThisPlace) return { need: false, action: 'already_filled', reason: 'filled from this place id already' };
  if (!anyCoords && forThisPlace && !retry) return { need: false, action: 'tried', reason: 'looked up for this place id already; no coordinates came back (--retry asks again)' };
  if (!row.site_id) return { need: false, action: 'no_website', reason: 'not linked to a website (the cost row needs one)' };
  const tier = String(row.seo_addon_tier || '').trim();
  if (!tier || !isOn(row.seo_feed_on)) return { need: false, action: 'no_seo', reason: 'its website has no SEO checks on, so nothing reads the coordinates' };
  if (!locationCode(row.country)) return { need: false, action: 'country', reason: `country ${row.country} has no location code here` };
  return { need: true, action: 'look_up', reason: anyCoords ? 'the place id changed' : 'no coordinates yet' };
}

/** The provider's location code for a two-letter country (none recorded = US). */
export function locationCode(country) {
  const c = String(country || 'US').trim().toUpperCase();
  return COUNTRY_LOCATION_CODES[c] || null;
}

/** The request body for one place id. PURE. */
export function lookupBody(row) {
  return { keyword: `place_id:${String(row.place_id).trim()}`, location_code: locationCode(row.country), language_code: 'en' };
}

/**
 * The coordinates in one live answer (the task's first result), for the place
 * id asked about. PURE. Only an item with the same place id counts; an answer
 * for a different place gives nothing.
 * @returns {{ lat, lng } | null}
 */
export function coordsFromAnswer(result, placeId) {
  const items = Array.isArray(result?.items) ? result.items : [];
  const want = String(placeId || '').trim();
  const item = items.find((i) => String(i?.place_id || '').trim() === want);
  if (!item) return null;
  const lat = Number(item.latitude);
  const lng = Number(item.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return null;
  return { lat: Math.round(lat * 1e7) / 1e7, lng: Math.round(lng * 1e7) / 1e7 };
}

/** Is migration 098 on this database? */
export async function coordsInstalled(pool) {
  const r = await pool.request().query(`/* coords:installed */
    SELECT ok = CASE WHEN COL_LENGTH('arion.business_location', 'coords_source') IS NULL
                       OR COL_LENGTH('arion.business_location', 'coords_place_id') IS NULL THEN 0 ELSE 1 END`);
  return Number(r.recordset?.[0]?.ok || 0) === 1;
}

/** Every location with a place id (or one business's, or one location), with its website. */
export async function coordsCandidates(pool, { tenantId = null, locationId = null } = {}) {
  const req = pool.request();
  if (tenantId) req.input('tenantId', sql.UniqueIdentifier, tenantId);
  if (locationId) req.input('locationId', sql.UniqueIdentifier, locationId);
  const r = await req.query(`/* coords:candidates */
    SELECT l.location_id, l.tenant_id, l.site_id, l.display_name, l.city, l.country, l.place_id,
           l.latitude, l.longitude, l.coords_source, l.coords_place_id,
           s.domain, s.seo_addon_tier, s.seo_feed_on, s.seo_feed_month_cap_usd
      FROM arion.business_location l
      LEFT JOIN arion.site s ON s.site_id = l.site_id AND s.tenant_id = l.tenant_id
     WHERE l.place_id IS NOT NULL AND LEN(LTRIM(RTRIM(l.place_id))) > 0
       ${tenantId ? 'AND l.tenant_id = @tenantId' : ''}
       ${locationId ? 'AND l.location_id = @locationId' : ''}
     ORDER BY s.domain, l.display_name`);
  return r.recordset || [];
}

/** Claim one location for a lookup of `placeId`. True when this run holds it. */
export async function claimLookup(pool, row, { retry = false } = {}) {
  const r = await pool.request()
    .input('id', sql.UniqueIdentifier, row.location_id)
    .input('placeId', sql.NVarChar(100), String(row.place_id).trim())
    .input('retry', sql.Bit, retry ? 1 : 0)
    .query(`/* coords:claim */
      UPDATE arion.business_location
         SET coords_place_id = @placeId, coords_set_at = SYSDATETIMEOFFSET()
       WHERE location_id = @id AND place_id = @placeId
         AND ((latitude IS NULL AND longitude IS NULL) OR coords_source = N'feed')
         AND (coords_place_id IS NULL OR coords_place_id <> @placeId
              OR (@retry = 1 AND latitude IS NULL AND longitude IS NULL))`);
  return Number(r.rowsAffected?.[0] || 0) === 1;
}

/** Write the feed's coordinates, unless a person set some meanwhile or the place id moved on. */
export async function writeCoords(pool, row, { lat, lng }) {
  const r = await pool.request()
    .input('id', sql.UniqueIdentifier, row.location_id)
    .input('placeId', sql.NVarChar(100), String(row.place_id).trim())
    .input('lat', sql.Decimal(10, 7), lat)
    .input('lng', sql.Decimal(10, 7), lng)
    .query(`/* coords:write */
      UPDATE arion.business_location
         SET latitude = @lat, longitude = @lng, coords_source = N'feed', coords_place_id = @placeId,
             coords_set_at = SYSDATETIMEOFFSET(), updated_at = SYSDATETIMEOFFSET()
       WHERE location_id = @id AND place_id = @placeId
         AND ((latitude IS NULL AND longitude IS NULL) OR coords_source = N'feed')`);
  return Number(r.rowsAffected?.[0] || 0) === 1;
}

/**
 * Fill the coordinates that are missing (or whose place id changed).
 * A dry run reads only: no claim, no lookup, no write.
 * @param {object} pool
 * @param {object} o { apply, tenantId, locationId, retry, deps: { env, fetchImpl, recordCost, monthCostUsd, log } }
 * @returns {{ ok, code?, message?, apply, configured, rows: object[], totals }}
 */
export async function fillLocationCoords(pool, o = {}) {
  const deps = o.deps || {};
  const env = deps.env || process.env;
  const log = deps.log || (() => {});
  const monthUsdOf = deps.monthCostUsd || ((siteId) => monthCostUsd(pool, siteId));
  const recordCost = deps.recordCost || ((row) => recordFeedCost(pool, row));
  const price = coordsPriceUsd();
  const out = { ok: true, apply: !!o.apply, configured: feedConfig(env).ok, priceUsd: price, rows: [], totals: { locations: 0, lookUp: 0, filled: 0, noAnswer: 0, skipped: 0, skippedCap: 0, failed: 0, usd: 0 } };
  if (!(await coordsInstalled(pool))) {
    return { ...out, ok: false, code: 'not_installed', message: 'Location coordinates need migration 098 on this database; nothing was done.' };
  }
  for (const row of await coordsCandidates(pool, { tenantId: o.tenantId || null, locationId: o.locationId || null })) {
    const d = coordsDecision(row, { retry: !!o.retry });
    const item = { locationId: row.location_id, siteId: row.site_id, domain: row.domain || null, name: row.display_name || null, city: row.city || null, placeId: row.place_id, action: d.action, reason: d.reason, lat: null, lng: null, usd: 0 };
    out.rows.push(item);
    out.totals.locations += 1;
    if (!d.need) { out.totals.skipped += 1; continue; }
    out.totals.lookUp += 1;
    const { capUsd } = monthCapFor(row);
    const monthUsd = await monthUsdOf(row.site_id);
    if (wouldPassCap(monthUsd, price, capUsd)) {
      item.action = 'cap';
      item.reason = `the lookup ($${price}) would take the website's month past its cap of $${Number(capUsd).toFixed(2)} (so far $${Number(monthUsd).toFixed(4)})`;
      out.totals.skippedCap += 1;
      continue;
    }
    if (!o.apply) { item.action = 'would_look_up'; item.usd = price; continue; }
    if (!out.configured) { item.action = 'not_configured'; item.reason = 'the data feed account is not set up; nothing was bought'; out.totals.failed += 1; continue; }
    if (!(await claimLookup(pool, row, { retry: !!o.retry }))) { item.action = 'taken'; item.reason = 'another run is looking this place up, or it changed meanwhile'; out.totals.skipped += 1; continue; }
    const got = await buyLive({
      endpoint: COORDS_ENDPOINT, body: lookupBody(row), purpose: COORDS_PURPOSE,
      tenantId: row.tenant_id, siteId: row.site_id, usdFor: () => price, units: 1,
    }, { env, fetchImpl: deps.fetchImpl, recordCost, log });
    if (!got.ok) { item.action = 'failed'; item.reason = got.message; out.totals.failed += 1; continue; }
    item.usd = got.usd;
    out.totals.usd = Math.round((out.totals.usd + got.usd) * 1e6) / 1e6;
    const c = coordsFromAnswer(got.result, row.place_id);
    if (!c) { item.action = 'no_answer'; item.reason = 'the lookup gave no coordinates for this place id'; out.totals.noAnswer += 1; continue; }
    if (!(await writeCoords(pool, row, c))) { item.action = 'kept'; item.reason = 'coordinates were set by hand, or the place id changed, while the lookup ran; theirs are kept'; out.totals.skipped += 1; continue; }
    item.action = 'filled';
    item.lat = c.lat;
    item.lng = c.lng;
    out.totals.filled += 1;
  }
  return out;
}

/**
 * After a location is created or its place id changes: fill what is missing
 * for this business, in the background. Never throws, never blocks; without
 * the data feed account it does not even read the database.
 * @returns {Promise<object|null>} the run (for tests), null when it did nothing
 */
export function queueLocationCoords(pool, tenantId, deps = {}) {
  const env = deps.env || process.env;
  if (!pool || !tenantId || !feedConfig(env).ok) return Promise.resolve(null);
  const log = deps.log || ((m) => console.log(`[location-coords] ${m}`));
  return new Promise((resolve) => {
    setImmediate(() => {
      fillLocationCoords(pool, { apply: true, tenantId, deps: { ...deps, env, log } })
        .then((r) => {
          if (r.totals?.lookUp) log(`business ${tenantId}: ${r.totals.filled} filled, ${r.totals.noAnswer} without an answer, ${r.totals.failed} failed, ${r.totals.skippedCap} over the cap ($${r.totals.usd})`);
          resolve(r);
        })
        .catch((e) => { log(`business ${tenantId}: not filled (${e.message})`); resolve(null); });
    });
  });
}

/** The script's command line. */
export function parseArgs(argv = []) {
  const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const o = { apply: false, retry: false, tenantId: null, locationId: null, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--apply') o.apply = true;
    else if (a === '--retry') o.retry = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else if (a === '--tenant' || a === '--location') {
      const v = String(argv[i + 1] || '');
      if (!GUID.test(v)) throw new Error(`${a} needs an id`);
      if (a === '--tenant') o.tenantId = v; else o.locationId = v;
      i += 1;
    } else throw new Error(`unknown argument "${a}"`);
  }
  return o;
}

/** The report, in plain lines. */
export function formatReport(r) {
  if (!r.ok) return r.message;
  const lines = [`${r.apply ? 'APPLIED' : 'DRY RUN (nothing bought or written; --apply does both)'}  $${r.priceUsd} a lookup (purpose ${COORDS_PURPOSE})${r.configured ? '' : '  [the data feed account is not set up here]'}`];
  for (const x of r.rows) {
    const where = [x.domain || 'no website', x.name, x.city].filter(Boolean).join(' / ');
    const got = x.action === 'filled' ? `  ${x.lat}, ${x.lng}` : '';
    lines.push(`  ${x.action.padEnd(14)} ${where}  place ${x.placeId}${got}${x.reason && x.action !== 'filled' ? `  (${x.reason})` : ''}`);
  }
  const t = r.totals;
  lines.push(`locations ${t.locations}  to look up ${t.lookUp}  ${r.apply ? `filled ${t.filled}  no answer ${t.noAnswer}  failed ${t.failed}  spent $${t.usd}` : `would spend $${Math.round((t.lookUp - t.skippedCap) * r.priceUsd * 1e6) / 1e6}`}  over the cap ${t.skippedCap}  left alone ${t.skipped}`);
  return lines.join('\n');
}

export default { COORDS_PURPOSE, COORDS_ENDPOINT, coordsDecision, locationCode, lookupBody, coordsFromAnswer, coordsInstalled, coordsCandidates, claimLookup, writeCoords, fillLocationCoords, queueLocationCoords, parseArgs, formatReport };
