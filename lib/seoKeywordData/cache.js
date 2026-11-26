// lib/seoKeywordData/cache.js - the keyword data cache (arion.seo_keyword_data,
// migration 083). A keyword's data is bought at most once in thirty days for
// one place and language, for every site that asks: a second ask inside thirty
// days is answered from here and makes no call.
//
//   getKeywordData(pool, { keywords, placeKey, languageCode, site, mayBuy })
//       cached rows first; the rest bought only when mayBuy is set AND the
//       site's switch is on (arion.site.seo_feed_on, 081) AND the data feed
//       account is set up AND the month's cap allows one more task. Never
//       throws for the feed: what could not be bought is said in words.
//   fillPositionsFromCache(pool, { siteId? })
//       copies volume, CPC and competition onto our own rank readings
//       (arion.seo_position) that have none, from the cache. Free.
//
// A keyword the feed answers with no data is cached too (its numbers empty),
// so it is not bought again inside the thirty days.
//
// A LOOKUP THAT MAY HAVE BEEN CHARGED (no answer came back, or its cost row
// could not be written) leaves nothing in the cache and no cost row the cap
// can see, so without a hold the hourly timer would buy it again every hour.
// Such a failure writes one History line (arion.seo_feed_history, 081,
// kind checks_failed, "Keyword data: ...") and no keyword data is bought for
// that website for HOLD_AFTER_MAYBE_BOUGHT_HOURS. Without the History table
// nothing is bought (the hold cannot be kept, so it fails closed).

import sql from 'mssql';
import { feedConfig, priceUsd } from '../serpFeed.js';
import { recordFeedCost, monthCapFor, monthCostUsd, wouldPassCap } from '../seoFeedCost.js';
import { buyKeywordData, acceptableKeyword, KEYWORDS_PER_TASK } from './keywordFeed.js';
import { DIFFICULTY_FORMULA_VERSION } from './difficulty.js';

export const CACHE_DAYS = 30;
export const SWITCH_OFF_MESSAGE = 'Keyword data is bought only for a website whose checks are on (they come on with the SEO plan; your agency can pause them on the Rankings page).';
/** Answers after which a lookup MAY have been charged though nothing came back. */
export const MAYBE_BOUGHT_CODES = Object.freeze(['feed_unreachable', 'cost_not_recorded']);
/** Hours no keyword data is bought for a website after a lookup that may have been charged. */
export const HOLD_AFTER_MAYBE_BOUGHT_HOURS = 24;
export const HELD_MESSAGE = `Keyword data was not bought: a lookup for this website in the last ${HOLD_AFTER_MAYBE_BOUGHT_HOURS} hours may have been charged without an answer, so none is bought until that time has passed.`;

/** "  Emergency   Plumber " -> "emergency plumber". Pure. */
export function normKeyword(s) {
  return String(s || '').trim().replace(/\s+/g, ' ').toLowerCase().slice(0, 400);
}

/** Is a cache row young enough to answer without buying? Pure. */
export function isFresh(fetchedAt, now = new Date()) {
  if (!fetchedAt) return false;
  const age = new Date(now).getTime() - new Date(fetchedAt).getTime();
  return Number.isFinite(age) && age < CACHE_DAYS * 86400000;
}

const ymd = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : (d ? String(d).slice(0, 10) : null));

/** A cache row as the API answers it. */
export function apiRow(row, now = new Date()) {
  let monthly = null;
  try { monthly = row.monthly_json ? JSON.parse(row.monthly_json) : null; } catch { monthly = null; }
  return {
    keyword: row.keyword,
    volume: row.search_volume == null ? null : Number(row.search_volume),
    cpc: row.cpc == null ? null : Number(row.cpc),
    competition: row.competition == null ? null : Number(row.competition),
    competitionLevel: row.competition_level || null,
    difficulty: row.difficulty == null ? null : Number(row.difficulty),
    monthly,
    fetchedOn: ymd(row.fetched_at),
    fresh: isFresh(row.fetched_at, now),
    source: 'ours',
  };
}

async function hasTable(pool) {
  const r = await pool.request().query(`/* seoKeywordData:has */ SELECT ok = CASE WHEN OBJECT_ID('arion.seo_keyword_data', 'U') IS NULL THEN 0 ELSE 1 END`);
  return Number(r.recordset?.[0]?.ok) === 1;
}

/** norm -> cache row (any age) for these keywords in one place and language. */
export async function readCache(pool, keywords, { placeKey = '', languageCode = 'en' } = {}) {
  const norms = [...new Set((keywords || []).map(normKeyword).filter(Boolean))];
  const out = new Map();
  if (!norms.length || !(await hasTable(pool))) return out;
  for (let i = 0; i < norms.length; i += 500) {
    const chunk = norms.slice(i, i + 500);
    const req = pool.request().input('place', sql.NVarChar(200), placeKey || '').input('lang', sql.NVarChar(10), languageCode || 'en');
    chunk.forEach((k, j) => req.input(`k${j}`, sql.NVarChar(400), k));
    const r = await req.query(`/* seoKeywordData:read */
      SELECT keyword_norm, keyword, search_volume, cpc, competition, competition_level, difficulty, monthly_json, fetched_at, cost_id
        FROM arion.seo_keyword_data
       WHERE place_key = @place AND language_code = @lang
         AND keyword_norm IN (${chunk.map((_, j) => `@k${j}`).join(', ')})`);
    for (const row of r.recordset || []) out.set(row.keyword_norm, row);
  }
  return out;
}

/** Write what one task answered, and an empty row for each keyword it asked and got nothing for. */
export async function storeRows(pool, { asked, rows, placeKey = '', languageCode = 'en', costId = null, siteId = null }) {
  const byNorm = new Map(rows.map((r) => [normKeyword(r.keyword), r]));
  let n = 0;
  for (const k of asked) {
    const norm = normKeyword(k);
    if (!norm) continue;
    const r = byNorm.get(norm) || { keyword: k };
    await pool.request()
      .input('norm', sql.NVarChar(400), norm)
      .input('keyword', sql.NVarChar(400), String(r.keyword || k).slice(0, 400))
      .input('place', sql.NVarChar(200), placeKey || '')
      .input('lang', sql.NVarChar(10), languageCode || 'en')
      .input('volume', sql.Int, r.searchVolume ?? null)
      .input('cpc', sql.Decimal(10, 2), r.cpc ?? null)
      .input('competition', sql.Decimal(6, 4), r.competition ?? null)
      .input('level', sql.NVarChar(10), r.competitionLevel ?? null)
      .input('difficulty', sql.TinyInt, r.difficulty ?? null)
      .input('formula', sql.NVarChar(20), r.difficulty == null ? null : DIFFICULTY_FORMULA_VERSION)
      .input('monthly', sql.NVarChar(sql.MAX), r.monthly ? JSON.stringify(r.monthly) : null)
      .input('costId', sql.BigInt, costId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .query(`/* seoKeywordData:store */
        MERGE arion.seo_keyword_data WITH (HOLDLOCK) AS t
        USING (SELECT @norm AS keyword_norm, @place AS place_key, @lang AS language_code) AS s
           ON t.keyword_norm = s.keyword_norm AND t.place_key = s.place_key AND t.language_code = s.language_code
        WHEN MATCHED THEN UPDATE SET keyword = @keyword, search_volume = @volume, cpc = @cpc, competition = @competition,
             competition_level = @level, difficulty = @difficulty, difficulty_formula = @formula, monthly_json = @monthly,
             fetched_at = SYSDATETIMEOFFSET(), cost_id = @costId, fetched_for_site_id = @siteId
        WHEN NOT MATCHED THEN INSERT (keyword_norm, keyword, place_key, language_code, search_volume, cpc, competition,
             competition_level, difficulty, difficulty_formula, monthly_json, cost_id, fetched_for_site_id)
             VALUES (@norm, @keyword, @place, @lang, @volume, @cpc, @competition, @level, @difficulty, @formula, @monthly, @costId, @siteId);`);
    n += 1;
  }
  return n;
}

/** May keyword data be bought for this site now? { ok } or { ok: false, code, message }. */
export function buyAllowed(site, env = process.env) {
  const cfg = feedConfig(env);
  if (!cfg.ok) return { ok: false, code: cfg.code, message: cfg.message };
  if (!site || !(site.seo_feed_on === true || Number(site.seo_feed_on) === 1)) return { ok: false, code: 'switch_off', message: SWITCH_OFF_MESSAGE };
  if (!String(site.seo_addon_tier || '').trim()) return { ok: false, code: 'no_addon', message: 'Keyword data needs the SEO add-on.' };
  return { ok: true };
}

/** Is this site held after a lookup that may have been charged? { installed, held }. */
export async function maybeBoughtHold(pool, siteId) {
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('hours', sql.Int, HOLD_AFTER_MAYBE_BOUGHT_HOURS)
    .query(`/* seoKeywordData:hold */
      IF OBJECT_ID('arion.seo_feed_history', 'U') IS NULL
        SELECT has_history = 0, held = 0;
      ELSE
        SELECT has_history = 1,
               held = CASE WHEN EXISTS (SELECT 1 FROM arion.seo_feed_history
                                         WHERE site_id = @siteId AND kind = N'checks_failed'
                                           AND detail_plain LIKE N'Keyword data:%'
                                           AND happened_at >= DATEADD(hour, -@hours, SYSDATETIMEOFFSET())) THEN 1 ELSE 0 END;`);
  const row = r.recordset?.[0] || {};
  return { installed: Number(row.has_history) === 1, held: Number(row.held) === 1 };
}

/** Write the History line that holds the site after a lookup that may have been charged. */
export async function writeMaybeBoughtHold(pool, site, message) {
  const detail = `Keyword data: a lookup may have been charged without an answer (${String(message || '').slice(0, 600)}). None is bought for this website for ${HOLD_AFTER_MAYBE_BOUGHT_HOURS} hours.`;
  await pool.request()
    .input('tenantId', sql.UniqueIdentifier, site.tenant_id)
    .input('siteId', sql.UniqueIdentifier, site.site_id)
    .input('detail', sql.NVarChar(1000), detail.slice(0, 1000))
    .query(`/* seoKeywordData:hold_write */
      INSERT INTO arion.seo_feed_history (tenant_id, site_id, kind, detail_plain, checks, usd)
      VALUES (@tenantId, @siteId, N'checks_failed', @detail, NULL, NULL)`);
}

/**
 * Keyword data for a list of keywords in one place.
 * @returns {Promise<{ rows: object[], fromCache: number, bought: number, usd: number, notBought: { code, message } | null }>}
 */
export async function getKeywordData(pool, { keywords, placeKey = '', languageCode = 'en', site = null, mayBuy = false, deps = {} }) {
  const now = deps.now ? deps.now() : new Date();
  const wanted = [...new Map((keywords || []).map((k) => [normKeyword(k), String(k).trim()])).entries()].filter(([n]) => n);
  const cached = await readCache(pool, wanted.map(([, k]) => k), { placeKey, languageCode });
  const out = { rows: [], fromCache: 0, bought: 0, usd: 0, notBought: null };
  const misses = [];
  for (const [norm, k] of wanted) {
    const row = cached.get(norm);
    if (row && isFresh(row.fetched_at, now)) { out.rows.push(apiRow(row, now)); out.fromCache += 1; } else misses.push(k);
  }
  const buyable = misses.filter(acceptableKeyword);
  if (buyable.length && mayBuy) {
    const allowed = buyAllowed(site, deps.env || process.env);
    const hold = allowed.ok ? await maybeBoughtHold(pool, site.site_id) : null;
    if (!allowed.ok) out.notBought = { code: allowed.code, message: allowed.message };
    else if (!hold.installed) out.notBought = { code: 'not_installed', message: 'Keyword data needs migration 081 (the History) on this database; nothing was bought.' };
    else if (hold.held) out.notBought = { code: 'held', message: HELD_MESSAGE };
    else {
      const recordCost = deps.recordCost || ((row) => recordFeedCost(pool, row));
      const { capUsd } = monthCapFor(site);
      let monthUsd = await monthCostUsd(pool, site.site_id, now);
      for (let i = 0; i < buyable.length; i += KEYWORDS_PER_TASK) {
        const chunk = buyable.slice(i, i + KEYWORDS_PER_TASK);
        // Read the month's bill again before every task (the rank, AI and link
        // runners share the cap); the larger of that and our running total.
        if (i > 0) monthUsd = Math.max(await monthCostUsd(pool, site.site_id, now), monthUsd);
        if (wouldPassCap(monthUsd, priceUsd('keyword_volume_task', 1), capUsd)) {
          out.notBought = { code: 'cap', message: `Keyword data was not bought: one more lookup would take this month's data bill past the site's cap of $${Number(capUsd).toFixed(2)}.` };
          break;
        }
        const got = await buyKeywordData({ keywords: chunk, placeKey, languageCode, tenantId: site.tenant_id, siteId: site.site_id }, { ...deps, recordCost });
        if (!got.ok) {
          out.notBought = { code: got.code, message: got.message };
          if (MAYBE_BOUGHT_CODES.includes(got.code)) {
            try {
              await writeMaybeBoughtHold(pool, site, got.message);
            } catch (err) {
              out.notBought.message = `${got.message} The hold after it could not be written (${err.message}).`;
            }
          }
          break;
        }
        monthUsd += got.usd;
        out.usd = Math.round((out.usd + got.usd) * 1e6) / 1e6;
        await storeRows(pool, { asked: got.asked, rows: got.rows, placeKey, languageCode, costId: got.costId, siteId: site.site_id });
        out.bought += got.asked.length;
      }
      if (out.bought) {
        const fresh = await readCache(pool, buyable, { placeKey, languageCode });
        for (const k of buyable) {
          const row = fresh.get(normKeyword(k));
          if (row && isFresh(row.fetched_at, now)) out.rows.push(apiRow(row, now));
        }
      }
    }
  }
  // What is still missing: an older cache row is better than nothing, marked not fresh.
  const have = new Set(out.rows.map((r) => normKeyword(r.keyword)));
  for (const k of misses) {
    const row = cached.get(normKeyword(k));
    if (row && !have.has(normKeyword(k))) out.rows.push(apiRow(row, now));
  }
  return out;
}

/** Days of readings the hourly fill looks at (a reading the rank timer wrote is filled within the hour). */
export const FILL_RECENT_DAYS = 3;
/** Days of readings the fill after a purchase for one site looks at. */
export const FILL_BACKFILL_DAYS = 35;

/**
 * Copy volume, CPC and competition onto our rank readings that have none,
 * from fresh-or-not cache rows for the keyword's place (N'' = the United
 * States). Free. Returns rows changed.
 *
 * With a siteId (after a purchase for that site): its readings of the last
 * FILL_BACKFILL_DAYS days. Without one (the hourly run): the last
 * FILL_RECENT_DAYS days, ONE SITE AT A TIME. The statement always carries
 * p.site_id = @siteId so it seeks IX_seo_position_site_day; with
 * "@siteId IS NULL OR ..." it scanned the whole of arion.seo_position (615k
 * rows, about 140k page reads) and on the S0 database ran past the 30 second
 * request timeout (D-DAILY-20261125-1, 25 Nov 2026).
 */
export async function fillPositionsFromCache(pool, { siteId = null, days = null } = {}) {
  if (!(await hasTable(pool))) return 0;
  const one = async (id, window) => {
    const r = await pool.request()
      .input('siteId', sql.UniqueIdentifier, id)
      .input('days', sql.Int, window)
      .query(`/* seoKeywordData:fill_positions */
      UPDATE p
         SET volume = d.search_volume, cpc = d.cpc, competition = d.competition
        FROM arion.seo_position p
        JOIN arion.seo_keyword k ON k.seo_keyword_id = p.seo_keyword_id
        JOIN arion.seo_keyword_data d
          ON d.keyword_norm = LOWER(LTRIM(RTRIM(k.keyword))) AND d.place_key = k.place_key AND d.language_code = N'en'
       WHERE p.site_id = @siteId
         AND p.source = N'feed' AND p.volume IS NULL AND p.cpc IS NULL AND p.competition IS NULL
         AND d.search_volume IS NOT NULL
         AND p.checked_for >= DATEADD(day, -@days, CAST(SYSUTCDATETIME() AS date))`);
    return Number(r.rowsAffected?.[0] || 0);
  };
  if (siteId) return one(siteId, days || FILL_BACKFILL_DAYS);
  const sites = await pool.request().query(`/* seoKeywordData:fill_sites */
    SELECT DISTINCT site_id FROM arion.seo_keyword WHERE status = N'active'`);
  let n = 0;
  for (const row of sites.recordset || []) n += await one(row.site_id, days || FILL_RECENT_DAYS);
  return n;
}

export default { FILL_RECENT_DAYS, FILL_BACKFILL_DAYS, CACHE_DAYS, SWITCH_OFF_MESSAGE, MAYBE_BOUGHT_CODES, HOLD_AFTER_MAYBE_BOUGHT_HOURS, HELD_MESSAGE, maybeBoughtHold, writeMaybeBoughtHold, normKeyword, isFresh, apiRow, readCache, storeRows, buyAllowed, getKeywordData, fillPositionsFromCache };

/**
 * The Insights monthly keyword extras (kw_volume, kw_cpc per keyword) from the
 * cache, for a site's active tracked keywords: the rows
 * lib/insightsSnapshot.js merges into arion.metric_monthly, source 'ours'.
 * Reads only; [] when the cache holds nothing for the site's keywords.
 */
export async function keywordMetaRows(pool, site, now = new Date()) {
  if (!site?.site_id || !(await hasTable(pool))) return [];
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, site.site_id)
    .query(`/* seoKeywordData:insights_meta */
      SELECT k.keyword, d.search_volume, d.cpc
        FROM arion.seo_keyword k
        JOIN arion.seo_keyword_data d
          ON d.keyword_norm = LOWER(LTRIM(RTRIM(k.keyword))) AND d.place_key = k.place_key AND d.language_code = N'en'
       WHERE k.site_id = @siteId AND k.status = N'active'`);
  const d = new Date(now);
  const ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  const rows = [];
  for (const x of r.recordset || []) {
    const name = String(x.keyword || '').slice(0, 200);
    if (!name) continue;
    if (x.search_volume != null) rows.push({ ym, source: 'ours', key: 'kw_volume', dim: 'keyword', dimv: name, value: Number(x.search_volume) });
    if (x.cpc != null) rows.push({ ym, source: 'ours', key: 'kw_cpc', dim: 'keyword', dimv: name, value: Number(x.cpc) });
  }
  return rows;
}
