// lib/seoGrid/store.js - the Map grid's reads and writes (arion.seo_grid_point,
// migration 093; arion.seo_feed_history, migration 081).
//
// CLAIM FIRST. A point's row is inserted (state 'claimed') BEFORE its pull is
// bought; the unique index on (site, keyword, day, point) makes a second run
// on the same day find it taken. When the purchase fails in a way that may
// still have been charged (no answer came back, or the cost row could not be
// written) the row is kept as 'failed', so the point is not bought again that
// day; a clean refusal removes the claim.

import sql from 'mssql';

const ymd = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : (d ? String(d).slice(0, 10) : null));

/** Are 081 and 093 on this database? */
export async function installed(pool) {
  const r = await pool.request().query(`/* seoGrid:installed */
    SELECT has_switch = CASE WHEN COL_LENGTH('arion.site', 'seo_feed_on') IS NULL THEN 0 ELSE 1 END,
           has_grid = CASE WHEN OBJECT_ID('arion.seo_grid_point', 'U') IS NULL THEN 0 ELSE 1 END,
           has_history = CASE WHEN OBJECT_ID('arion.seo_feed_history', 'U') IS NULL THEN 0 ELSE 1 END`);
  const row = r.recordset?.[0] || {};
  return { switch: Number(row.has_switch) === 1, grid: Number(row.has_grid) === 1, history: Number(row.has_history) === 1 };
}

/** Sites the grid may buy for: switched on, Growth or Authority, with a domain. */
export async function gridSites(pool) {
  const r = await pool.request().query(`/* seoGrid:sites */
    SELECT site_id, tenant_id, domain, seo_addon_tier, seo_feed_on, seo_feed_month_cap_usd, service_area_json
      FROM arion.site
     WHERE seo_feed_on = 1
       AND domain IS NOT NULL AND LEN(domain) > 0
       AND LOWER(LTRIM(RTRIM(seo_addon_tier))) IN (N'growth', N'authority')`);
  return r.recordset || [];
}

/** The site's main Business Profile location with coordinates, or null. */
export async function centerFor(pool, tenantId, siteId) {
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .query(`/* seoGrid:center */
      SELECT TOP 1 latitude, longitude, place_id, display_name, city
        FROM arion.business_location
       WHERE tenant_id = @tenantId AND site_id = @siteId AND latitude IS NOT NULL AND longitude IS NOT NULL
       ORDER BY CASE WHEN is_primary = 1 THEN 0 ELSE 1 END, created_at`);
  const row = r.recordset?.[0];
  return row ? { lat: Number(row.latitude), lng: Number(row.longitude), placeId: row.place_id || null, name: row.display_name || null, city: row.city || null } : null;
}

/** Active keywords of a site. */
export async function activeKeywords(pool, tenantId, siteId) {
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .query(`/* seoGrid:keywords */
      SELECT seo_keyword_id, keyword, status, language_code FROM arion.seo_keyword
       WHERE tenant_id = @tenantId AND site_id = @siteId AND status = N'active'
       ORDER BY seo_keyword_id`);
  return r.recordset || [];
}

/** Active competitor domains of a site. */
export async function competitorDomains(pool, siteId) {
  const r = await pool.request().input('siteId', sql.UniqueIdentifier, siteId).query(`/* seoGrid:competitors */
    SELECT domain FROM arion.seo_competitor WHERE site_id = @siteId AND status = N'active' ORDER BY created_at`);
  return (r.recordset || []).map((x) => x.domain);
}

/**
 * keywordId -> { lastBefore: the last grid day before today, todayClaims: points claimed today }.
 */
export async function gridDays(pool, siteId, today) {
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('today', sql.Date, today)
    .query(`/* seoGrid:days */
      SELECT seo_keyword_id,
             last_before = MAX(CASE WHEN checked_for < @today THEN checked_for END),
             today_claims = SUM(CASE WHEN checked_for = @today THEN 1 ELSE 0 END)
        FROM arion.seo_grid_point WHERE site_id = @siteId GROUP BY seo_keyword_id`);
  return new Map((r.recordset || []).map((x) => [Number(x.seo_keyword_id), { lastBefore: ymd(x.last_before), todayClaims: Number(x.today_claims) || 0 }]));
}

/** Claim one point. Returns its id, or null when it is already claimed for that day. */
export async function claimPoint(pool, { tenantId, siteId, keywordId, checkedFor, size, point, spacingKm }) {
  try {
    const r = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('keywordId', sql.BigInt, keywordId)
      .input('day', sql.Date, checkedFor)
      .input('size', sql.TinyInt, size)
      .input('idx', sql.SmallInt, point.index)
      .input('lat', sql.Decimal(9, 6), point.lat)
      .input('lng', sql.Decimal(9, 6), point.lng)
      .input('spacing', sql.Decimal(6, 2), spacingKm)
      .query(`/* seoGrid:claim */
        INSERT INTO arion.seo_grid_point (tenant_id, site_id, seo_keyword_id, checked_for, grid_size, point_index, lat, lng, spacing_km)
        OUTPUT INSERTED.grid_point_id
        VALUES (@tenantId, @siteId, @keywordId, @day, @size, @idx, @lat, @lng, @spacing)`);
    return r.recordset?.[0]?.grid_point_id ?? null;
  } catch (err) {
    if (err?.number === 2601 || err?.number === 2627) return null; // taken
    throw err;
  }
}

/** The claim's pull was bought: its task id and cost row. */
export async function markPosted(pool, pointId, { provider, taskId, costId }) {
  await pool.request()
    .input('id', sql.BigInt, pointId)
    .input('provider', sql.NVarChar(40), provider)
    .input('taskId', sql.NVarChar(64), taskId)
    .input('costId', sql.BigInt, costId)
    .query(`/* seoGrid:posted */
      UPDATE arion.seo_grid_point SET state = N'posted', provider = @provider, provider_task_id = @taskId,
             cost_id = @costId, posted_at = SYSDATETIMEOFFSET()
       WHERE grid_point_id = @id AND state = N'claimed'`);
}

/** A clean refusal: nothing was bought, the claim goes. */
export async function dropClaim(pool, pointId) {
  await pool.request().input('id', sql.BigInt, pointId)
    .query(`/* seoGrid:drop */ DELETE FROM arion.seo_grid_point WHERE grid_point_id = @id AND state = N'claimed' AND cost_id IS NULL`);
}

/** A point that failed (or may have been charged and gave nothing back). */
export async function markFailed(pool, pointId, message, state = 'failed') {
  await pool.request()
    .input('id', sql.BigInt, pointId)
    .input('state', sql.NVarChar(10), state)
    .input('msg', sql.NVarChar(1000), String(message || '').slice(0, 1000))
    .query(`/* seoGrid:failed */
      UPDATE arion.seo_grid_point SET state = @state, error_plain = @msg, collected_at = SYSDATETIMEOFFSET()
       WHERE grid_point_id = @id`);
}

/** Write what a pull found. */
export async function markDone(pool, pointId, { position, listings }) {
  await pool.request()
    .input('id', sql.BigInt, pointId)
    .input('pos', sql.SmallInt, position)
    .input('found', sql.NVarChar(sql.MAX), JSON.stringify(listings || []))
    .query(`/* seoGrid:done */
      UPDATE arion.seo_grid_point SET state = N'done', position = @pos, found_json = @found, collected_at = SYSDATETIMEOFFSET(), error_plain = NULL
       WHERE grid_point_id = @id AND state = N'posted'`);
}

/** Bought pulls not read back yet, oldest first. */
export async function postedPoints(pool, limit = 200) {
  const r = await pool.request().input('limit', sql.Int, limit).query(`/* seoGrid:posted_list */
    SELECT TOP (@limit) p.grid_point_id, p.site_id, p.tenant_id, p.provider_task_id, p.posted_at, s.domain
      FROM arion.seo_grid_point p
      LEFT JOIN arion.site s ON s.site_id = p.site_id
     WHERE p.state = N'posted'
     ORDER BY p.posted_at`);
  return r.recordset || [];
}

/** A line on the History (seo_feed_history). oncePerDay: one such line a day per site. */
export async function writeHistory(pool, has, { tenantId, siteId, kind, detail, checks = null, usd = null, oncePerDay = false }) {
  if (!has.history) return;
  const guard = oncePerDay
    ? `WHERE NOT EXISTS (SELECT 1 FROM arion.seo_feed_history WHERE site_id = @siteId AND kind = @kind
                           AND detail_plain LIKE N'Map grid%' AND happened_at >= CAST(CAST(SYSUTCDATETIME() AS DATE) AS DATETIMEOFFSET))`
    : '';
  await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('kind', sql.NVarChar(20), kind)
    .input('detail', sql.NVarChar(1000), String(detail).slice(0, 1000))
    .input('checks', sql.Int, checks)
    .input('usd', sql.Decimal(12, 6), usd)
    .query(`/* seoGrid:history */
      INSERT INTO arion.seo_feed_history (tenant_id, site_id, kind, detail_plain, checks, usd)
      SELECT @tenantId, @siteId, @kind, @detail, @checks, @usd ${guard}`);
}

export default {
  installed, gridSites, centerFor, activeKeywords, competitorDomains, gridDays, claimPoint, markPosted, dropClaim,
  markFailed, markDone, postedPoints, writeHistory,
};
