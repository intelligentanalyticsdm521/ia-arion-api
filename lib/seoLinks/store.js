// lib/seoLinks/store.js - the link checks' writes and the reads the runner
// needs (arion.seo_link_snapshot and arion.seo_link_strength, migration 083;
// arion.seo_feed_history, migration 081).
//
// CLAIM FIRST. A check's row is inserted (counts empty) BEFORE anything is
// bought; the unique index on (site, domain, source, day) makes a second run
// on the same day find it taken. When the purchase fails in a way that may
// still have been charged (no answer came back, or the cost row could not be
// written) the claim stays, so the check is not bought again before its next
// due day; a clean refusal removes the claim.

import sql from 'mssql';
import { pickLatestPerDomain, scoreDomains, STRENGTH_FORMULA_VERSION } from './strength.js';

const ymd = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : (d ? String(d).slice(0, 10) : null));
const MAX_JSON_DOMAINS = 1000;

/** Are 081 and 083 on this database? */
export async function installed(pool) {
  const r = await pool.request().query(`/* seoLinks:installed */
    SELECT has_switch = CASE WHEN COL_LENGTH('arion.site', 'seo_feed_on') IS NULL THEN 0 ELSE 1 END,
           has_snapshot = CASE WHEN OBJECT_ID('arion.seo_link_snapshot', 'U') IS NULL THEN 0 ELSE 1 END,
           has_strength = CASE WHEN OBJECT_ID('arion.seo_link_strength', 'U') IS NULL THEN 0 ELSE 1 END,
           has_history = CASE WHEN OBJECT_ID('arion.seo_feed_history', 'U') IS NULL THEN 0 ELSE 1 END`);
  const row = r.recordset?.[0] || {};
  return {
    switch: Number(row.has_switch) === 1, snapshot: Number(row.has_snapshot) === 1,
    strength: Number(row.has_strength) === 1, history: Number(row.has_history) === 1,
  };
}

/** domain -> the day of its last check from `source` for this site (claims included). */
export async function lastCheckDays(pool, siteId, source) {
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('source', sql.NVarChar(10), source)
    .query(`/* seoLinks:last_days */
      SELECT domain, last_day = MAX(checked_for) FROM arion.seo_link_snapshot
       WHERE site_id = @siteId AND source = @source GROUP BY domain`);
  return new Map((r.recordset || []).map((x) => [String(x.domain).toLowerCase(), ymd(x.last_day)]));
}

/** The last finished check of a domain for this site from `source`, before `day`. */
export async function previousCheck(pool, { siteId, domain, source, before }) {
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('domain', sql.NVarChar(253), domain)
    .input('source', sql.NVarChar(10), source)
    .input('before', sql.Date, before)
    .query(`/* seoLinks:previous */
      SELECT TOP 1 checked_for, domains_complete, referring_domains_json
        FROM arion.seo_link_snapshot
       WHERE site_id = @siteId AND domain = @domain AND source = @source AND checked_for < @before
         AND referring_domains_json IS NOT NULL
       ORDER BY checked_for DESC`);
  const row = r.recordset?.[0];
  if (!row) return null;
  let domains = [];
  try { domains = JSON.parse(row.referring_domains_json) || []; } catch { domains = []; }
  return { checkedFor: ymd(row.checked_for), complete: row.domains_complete === true || Number(row.domains_complete) === 1, domains };
}

/** Claim today's check. Returns the row id, or false when it is already taken. */
export async function claimCheck(pool, { tenantId, siteId, domain, isOwn, competitorId = null, source, checkedFor }) {
  try {
    const r = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('domain', sql.NVarChar(253), domain)
      .input('isOwn', sql.Bit, isOwn ? 1 : 0)
      .input('competitorId', sql.BigInt, competitorId)
      .input('source', sql.NVarChar(10), source)
      .input('day', sql.Date, checkedFor)
      .query(`/* seoLinks:claim */
        INSERT INTO arion.seo_link_snapshot (tenant_id, site_id, domain, is_own, seo_competitor_id, source, checked_for)
        OUTPUT INSERTED.link_snapshot_id
        SELECT @tenantId, @siteId, @domain, @isOwn, @competitorId, @source, @day
         WHERE NOT EXISTS (SELECT 1 FROM arion.seo_link_snapshot WITH (UPDLOCK, HOLDLOCK)
                            WHERE site_id = @siteId AND domain = @domain AND source = @source AND checked_for = @day)`);
    return r.recordset?.[0]?.link_snapshot_id ?? false;
  } catch (err) {
    if (/UX_seo_link_snapshot_site_domain_day|duplicate key/i.test(String(err?.message))) return false;
    throw err;
  }
}

/** Remove a claim nothing was bought for. */
export async function dropClaim(pool, id) {
  await pool.request().input('id', sql.BigInt, id).query(`/* seoLinks:drop_claim */
    DELETE FROM arion.seo_link_snapshot WHERE link_snapshot_id = @id AND referring_domains IS NULL`);
}

const jsonOf = (list) => (Array.isArray(list) ? JSON.stringify(list.slice(0, MAX_JSON_DOMAINS)) : null);

/** Fill a claimed check with what was read. */
export async function fillCheck(pool, id, c) {
  await pool.request()
    .input('id', sql.BigInt, id)
    .input('rd', sql.Int, c.referringDomains ?? null)
    .input('links', sql.Int, c.links ?? null)
    .input('newN', sql.Int, c.newCount ?? null)
    .input('lostN', sql.Int, c.lostCount ?? null)
    .input('complete', sql.Bit, c.complete ? 1 : 0)
    .input('domains', sql.NVarChar(sql.MAX), jsonOf(c.domains))
    .input('newJ', sql.NVarChar(sql.MAX), jsonOf(c.newDomains))
    .input('lostJ', sql.NVarChar(sql.MAX), jsonOf(c.lostDomains))
    .query(`/* seoLinks:fill */
      UPDATE arion.seo_link_snapshot
         SET referring_domains = @rd, links = @links, new_referring_domains = @newN, lost_referring_domains = @lostN,
             domains_complete = @complete, referring_domains_json = @domains, new_domains_json = @newJ,
             lost_domains_json = @lostJ, checked_at = SYSDATETIMEOFFSET()
       WHERE link_snapshot_id = @id`);
}

/** One History line (arion.seo_feed_history, 081's kinds). */
export async function writeHistory(pool, has, { tenantId, siteId, kind, detail, checks = null, usd = null, oncePerDay = false }) {
  if (!has.history) return;
  const guard = oncePerDay
    ? `WHERE NOT EXISTS (SELECT 1 FROM arion.seo_feed_history WHERE site_id = @siteId AND kind = @kind
                           AND detail_plain LIKE N'Link check%' AND happened_at >= CAST(CAST(SYSUTCDATETIME() AS DATE) AS DATETIMEOFFSET))`
    : '';
  await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('kind', sql.NVarChar(20), kind)
    .input('detail', sql.NVarChar(1000), String(detail).slice(0, 1000))
    .input('checks', sql.Int, checks)
    .input('usd', sql.Decimal(12, 6), usd)
    .query(`/* seoLinks:history */
      INSERT INTO arion.seo_feed_history (tenant_id, site_id, kind, detail_plain, checks, usd)
      SELECT @tenantId, @siteId, @kind, @detail, @checks, @usd ${guard}`);
}

/**
 * Score every website checked (each one's latest usable check) and write
 * today's arion.seo_link_strength rows. Returns how many rows were written.
 */
export async function recomputeStrengths(pool, today = new Date()) {
  const r = await pool.request().query(`/* seoLinks:latest_all */
    SELECT domain, source, checked_for, referring_domains, links
      FROM (SELECT domain, source, checked_for, referring_domains, links,
                   ROW_NUMBER() OVER (PARTITION BY domain, source ORDER BY checked_for DESC) AS rn
              FROM arion.seo_link_snapshot
             WHERE referring_domains IS NOT NULL
               AND checked_for >= DATEADD(day, -400, CAST(SYSUTCDATETIME() AS date))) x
     WHERE rn = 1`);
  const latest = pickLatestPerDomain(r.recordset || [], today);
  if (!latest.length) return 0;
  const { scored } = scoreDomains(latest);
  const srcOf = new Map(latest.map((x) => [x.domain, x.source]));
  const day = ymd(today);
  let written = 0;
  for (const s of scored) {
    await pool.request()
      .input('domain', sql.NVarChar(253), s.domain)
      .input('day', sql.Date, day)
      .input('strength', sql.TinyInt, s.strength)
      .input('rd', sql.Int, s.referringDomains)
      .input('links', sql.Int, s.links)
      .input('source', sql.NVarChar(10), srcOf.get(s.domain) || 'feed')
      .input('formula', sql.NVarChar(20), STRENGTH_FORMULA_VERSION)
      .input('n', sql.Int, scored.length)
      .query(`/* seoLinks:strength */
        MERGE arion.seo_link_strength AS t
        USING (SELECT @domain AS domain, @day AS checked_for) AS s
           ON t.domain = s.domain AND t.checked_for = s.checked_for
        WHEN MATCHED THEN UPDATE SET strength = @strength, referring_domains = @rd, links = @links, source = @source,
             formula = @formula, domains_compared = @n, computed_at = SYSDATETIMEOFFSET()
        WHEN NOT MATCHED THEN INSERT (domain, checked_for, strength, referring_domains, links, source, formula, domains_compared)
             VALUES (@domain, @day, @strength, @rd, @links, @source, @formula, @n);`);
    written += 1;
  }
  return written;
}

export default { installed, lastCheckDays, previousCheck, claimCheck, dropClaim, fillCheck, writeHistory, recomputeStrengths };
