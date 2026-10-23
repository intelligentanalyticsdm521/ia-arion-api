// lib/seoFeedCost.js — the data bill: what each data feed call cost, per site
// (arion.seo_feed_cost, migration 079; purposes widened in 081).
//
// Brandon, 10 and 11 Oct 2026: the data bill is carried in the SEO add-on's
// price and is never charged to a client or taken as credits. It is recorded
// per site so the agency can see its margin, and so a site's month can be
// capped: a scheduled pull that would take the site past its monthly cap is
// skipped, never made.
//
// ONE FILE, TWO HOMES, as lib/serpFeed.js: arion-func's rank-check timer runs a
// BYTE-IDENTICAL copy (src/shared/seoFeedCost.js), compared by arion-func
// test/seo-feed-copies.test.mjs. Change this file, then copy it there.

import sql from 'mssql';
import { FEED_PURPOSES } from './serpFeed.js';

/**
 * The monthly cap a site gets when arion.site.seo_feed_month_cap_usd is NULL:
 * scope section 4's yearly figure per client for the tier ("Per client, top
 * 30, daily AI": Starter $1, Essentials $8, Growth $129, Authority $353),
 * divided by twelve and rounded up to the cent. Those figures were priced at
 * DAILY checks; at Brandon's weekly ceiling a month costs well under them, so
 * the cap is a ceiling for a mistake, not a budget a normal month reaches.
 * Starter is $0.25 (Brandon, 23 Oct 2026): its normal month (about $0.10, the
 * keyword-data pull) was over the $0.09 the division gave.
 */
export const TIER_MONTH_CAP_USD = Object.freeze({ starter: 0.25, essentials: 0.67, growth: 10.75, authority: 29.42 });

/** The cap for a site row: its own column, else the tier's default. */
export function monthCapFor(site) {
  const own = site?.seo_feed_month_cap_usd;
  if (own !== null && own !== undefined && own !== '' && Number.isFinite(Number(own)) && Number(own) >= 0) {
    return { capUsd: Number(own), source: 'site' };
  }
  const tier = String(site?.seo_addon_tier || '').trim().toLowerCase();
  const capUsd = TIER_MONTH_CAP_USD[tier];
  return capUsd === undefined ? { capUsd: 0, source: 'none' } : { capUsd, source: 'tier' };
}

/** The UTC calendar month `now` falls in: [start, end). */
export function monthBoundsUtc(now = new Date()) {
  const d = new Date(now);
  const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
  return { start, end };
}

/** Would `addUsd` more take the month past the cap? Pure. */
export function wouldPassCap(monthUsd, addUsd, capUsd) {
  const total = Math.round((Number(monthUsd || 0) + Number(addUsd || 0)) * 1e6) / 1e6;
  return total > Number(capUsd || 0) + 1e-9;
}

/**
 * Write one cost row. Returns its cost_id. Throws when the row is not right or
 * the write fails (the caller then does not use what it bought).
 * @param {object} pool  an mssql pool
 * @param {{ tenantId, siteId, provider, endpoint, purpose, units, usd, requestRef }} row
 */
export async function recordFeedCost(pool, row) {
  if (!row || !row.tenantId || !row.siteId) throw new Error('a cost row needs the business and the site');
  if (!FEED_PURPOSES.includes(row.purpose)) throw new Error(`unknown purpose "${row.purpose}"`);
  const usd = Number(row.usd);
  const units = Number(row.units);
  if (!Number.isFinite(usd) || usd < 0) throw new Error('usd must be zero or more');
  if (!Number.isInteger(units) || units < 0) throw new Error('units must be a whole number, zero or more');
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, row.tenantId)
    .input('siteId', sql.UniqueIdentifier, row.siteId)
    .input('provider', sql.NVarChar(40), String(row.provider || '').slice(0, 40))
    .input('endpoint', sql.NVarChar(200), String(row.endpoint || '').slice(0, 200))
    .input('purpose', sql.NVarChar(20), row.purpose)
    .input('units', sql.Int, units)
    .input('usd', sql.Decimal(12, 6), usd)
    .input('requestRef', sql.NVarChar(100), row.requestRef ? String(row.requestRef).slice(0, 100) : null)
    .query(`
      INSERT INTO arion.seo_feed_cost (tenant_id, site_id, provider, endpoint, purpose, units, usd, request_ref)
      OUTPUT INSERTED.cost_id
      VALUES (@tenantId, @siteId, @provider, @endpoint, @purpose, @units, @usd, @requestRef)`);
  const id = r.recordset?.[0]?.cost_id;
  if (id === undefined || id === null) throw new Error('the cost row was not written');
  return id;
}

/** Dollars recorded for a site in the UTC month `now` falls in (every purpose). */
export async function monthCostUsd(pool, siteId, now = new Date()) {
  const { start, end } = monthBoundsUtc(now);
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('start', sql.DateTimeOffset, start)
    .input('end', sql.DateTimeOffset, end)
    .query(`
      SELECT COALESCE(SUM(usd), 0) AS usd
        FROM arion.seo_feed_cost
       WHERE site_id = @siteId AND checked_at >= @start AND checked_at < @end`);
  return Math.round(Number(r.recordset?.[0]?.usd || 0) * 1e6) / 1e6;
}

export default { TIER_MONTH_CAP_USD, monthCapFor, monthBoundsUtc, wouldPassCap, recordFeedCost, monthCostUsd };
