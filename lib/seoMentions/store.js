// lib/seoMentions/store.js - the mention finder's reads and writes
// (arion.seo_mention, arion.seo_mention_check, migration 093).
//
// CLAIM FIRST. A run of one scope is a row in seo_mention_check inserted
// BEFORE anything is bought; the unique index on (site, scope, day) makes a
// second run on the same day find it taken. A clean refusal removes the claim;
// a run that may have been charged keeps it ('failed'), so it is not bought
// again before its next due day.

import sql from 'mssql';
import { urlKey } from './pageRead.js';

const ymd = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : (d ? String(d).slice(0, 10) : null));

export async function installed(pool) {
  const r = await pool.request().query(`/* seoMentions:installed */
    SELECT has_switch = CASE WHEN COL_LENGTH('arion.site', 'seo_feed_on') IS NULL THEN 0 ELSE 1 END,
           has_mention = CASE WHEN OBJECT_ID('arion.seo_mention', 'U') IS NULL THEN 0 ELSE 1 END,
           has_history = CASE WHEN OBJECT_ID('arion.seo_feed_history', 'U') IS NULL THEN 0 ELSE 1 END`);
  const row = r.recordset?.[0] || {};
  return { switch: Number(row.has_switch) === 1, mention: Number(row.has_mention) === 1, history: Number(row.has_history) === 1 };
}

export async function mentionSites(pool) {
  const r = await pool.request().query(`/* seoMentions:sites */
    SELECT site_id, tenant_id, domain, seo_addon_tier, seo_feed_on, seo_feed_month_cap_usd
      FROM arion.site
     WHERE seo_feed_on = 1
       AND domain IS NOT NULL AND LEN(domain) > 0
       AND LOWER(LTRIM(RTRIM(seo_addon_tier))) IN (N'growth', N'authority')`);
  return r.recordset || [];
}

/** scope -> the day of its last run (claims included). */
export async function lastDays(pool, siteId) {
  const r = await pool.request().input('siteId', sql.UniqueIdentifier, siteId).query(`/* seoMentions:last */
    SELECT scope, last_day = MAX(checked_for) FROM arion.seo_mention_check WHERE site_id = @siteId GROUP BY scope`);
  return new Map((r.recordset || []).map((x) => [x.scope, ymd(x.last_day)]));
}

export async function claimCheck(pool, { tenantId, siteId, scope, checkedFor }) {
  try {
    const r = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('scope', sql.NVarChar(10), scope)
      .input('day', sql.Date, checkedFor)
      .query(`/* seoMentions:claim */
        INSERT INTO arion.seo_mention_check (tenant_id, site_id, scope, checked_for)
        OUTPUT INSERTED.mention_check_id VALUES (@tenantId, @siteId, @scope, @day)`);
    return r.recordset?.[0]?.mention_check_id ?? null;
  } catch (err) {
    if (err?.number === 2601 || err?.number === 2627) return null;
    throw err;
  }
}

export async function dropCheck(pool, checkId) {
  await pool.request().input('id', sql.BigInt, checkId)
    .query(`/* seoMentions:drop */ DELETE FROM arion.seo_mention_check WHERE mention_check_id = @id AND state = N'claimed' AND (usd IS NULL OR usd = 0)`);
}

export async function finishCheck(pool, checkId, { state = 'done', usd = 0, pagesRead = 0, found = 0, note = null }) {
  await pool.request()
    .input('id', sql.BigInt, checkId)
    .input('state', sql.NVarChar(10), state)
    .input('usd', sql.Decimal(12, 6), usd)
    .input('pages', sql.Int, pagesRead)
    .input('found', sql.Int, found)
    .input('note', sql.NVarChar(1000), note ? String(note).slice(0, 1000) : null)
    .query(`/* seoMentions:finish */
      UPDATE arion.seo_mention_check SET state = @state, usd = @usd, pages_read = @pages, found = @found, note_plain = @note, finished_at = SYSDATETIMEOFFSET()
       WHERE mention_check_id = @id`);
}

/** Write (or refresh) one row on one list. A row the owner dismissed stays dismissed. */
export async function upsertMention(pool, { tenantId, siteId, kind, url, domain, title, snippet, detail, linkTarget = null, contactEmail = null, contactUrl = null, names = null, foundVia }) {
  await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('kind', sql.NVarChar(20), kind)
    .input('url', sql.NVarChar(1000), String(url).slice(0, 1000))
    .input('key', sql.NVarChar(400), urlKey(url))
    .input('domain', sql.NVarChar(253), String(domain || '').slice(0, 253))
    .input('title', sql.NVarChar(400), title ? String(title).slice(0, 400) : null)
    .input('snippet', sql.NVarChar(1000), snippet ? String(snippet).slice(0, 1000) : null)
    .input('detail', sql.NVarChar(1000), String(detail).slice(0, 1000))
    .input('target', sql.NVarChar(1000), linkTarget ? String(linkTarget).slice(0, 1000) : null)
    .input('email', sql.NVarChar(320), contactEmail ? String(contactEmail).slice(0, 320) : null)
    .input('contact', sql.NVarChar(1000), contactUrl ? String(contactUrl).slice(0, 1000) : null)
    .input('names', sql.NVarChar(1000), names ? JSON.stringify(names).slice(0, 1000) : null)
    .input('via', sql.NVarChar(20), foundVia)
    .query(`/* seoMentions:upsert */
      MERGE arion.seo_mention WITH (HOLDLOCK) AS t
      USING (SELECT @siteId AS site_id, @kind AS kind, @key AS url_key) AS s
         ON t.site_id = s.site_id AND t.kind = s.kind AND t.url_key = s.url_key
      WHEN MATCHED THEN UPDATE SET
           url = @url, domain = @domain, title = COALESCE(@title, t.title), snippet = COALESCE(@snippet, t.snippet),
           detail_plain = @detail, link_target = @target, contact_email = COALESCE(@email, t.contact_email),
           contact_url = COALESCE(@contact, t.contact_url), names_json = COALESCE(@names, t.names_json),
           last_seen_at = SYSDATETIMEOFFSET(),
           status = CASE WHEN t.status = N'fixed' THEN N'open' ELSE t.status END
      WHEN NOT MATCHED THEN INSERT
           (tenant_id, site_id, kind, url, url_key, domain, title, snippet, detail_plain, link_target, contact_email, contact_url, names_json, found_via)
           VALUES (@tenantId, @siteId, @kind, @url, @key, @domain, @title, @snippet, @detail, @target, @email, @contact, @names, @via);`);
}

/** A page now links to us properly: its open "named, not linked" and "wrong place" rows are fixed. */
export async function markLinkedNow(pool, siteId, url) {
  await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('key', sql.NVarChar(400), urlKey(url))
    .query(`/* seoMentions:linked_now */
      UPDATE arion.seo_mention SET status = N'fixed', status_changed_at = SYSDATETIMEOFFSET(), status_changed_by = N'Found linked on the next check'
       WHERE site_id = @siteId AND url_key = @key AND kind IN (N'named_not_linked', N'wrong_place') AND status IN (N'open', N'asked')`);
}

/** The site's active competitors with a name or a domain. */
export async function competitors(pool, siteId) {
  const r = await pool.request().input('siteId', sql.UniqueIdentifier, siteId).query(`/* seoMentions:competitors */
    SELECT domain, display_name FROM arion.seo_competitor WHERE site_id = @siteId AND status = N'active' ORDER BY created_at`);
  return (r.recordset || []).map((c) => ({ domain: c.domain, name: c.display_name || null }));
}

/** The business's phone from its main Business Profile location. */
export async function locationPhone(pool, tenantId, siteId) {
  const r = await pool.request().input('tenantId', sql.UniqueIdentifier, tenantId).input('siteId', sql.UniqueIdentifier, siteId)
    .query(`SELECT TOP 1 phone FROM arion.business_location WHERE tenant_id = @tenantId AND site_id = @siteId AND phone IS NOT NULL ORDER BY CASE WHEN is_primary = 1 THEN 0 ELSE 1 END`);
  return r.recordset?.[0]?.phone || null;
}

/** The pages AI answers cited for the site in the last `days` days, most cited first. */
export async function aiCitedPages(pool, siteId, days = 35) {
  const r = await pool.request().input('siteId', sql.UniqueIdentifier, siteId).input('days', sql.Int, days).query(`/* seoMentions:ai_cited */
    SELECT a.engine, p.prompt_text, a.cited_urls_json
      FROM arion.seo_ai_answer a
      JOIN arion.seo_prompt p ON p.seo_prompt_id = a.seo_prompt_id
     WHERE a.site_id = @siteId AND a.checked_for >= DATEADD(day, -@days, CAST(SYSUTCDATETIME() AS date)) AND a.cited_urls_json IS NOT NULL`);
  const by = new Map();
  for (const row of r.recordset || []) {
    let cites = [];
    try { cites = JSON.parse(row.cited_urls_json) || []; } catch { cites = []; }
    for (const c of cites) {
      const url = String(c?.url || '').trim();
      if (!/^https?:\/\//i.test(url)) continue;
      const k = urlKey(url);
      const e = by.get(k) || { url, title: c?.title || null, times: 0, engines: new Set(), prompts: new Set() };
      e.times += 1; e.engines.add(row.engine); e.prompts.add(row.prompt_text);
      by.set(k, e);
    }
  }
  return [...by.values()].sort((a, b) => b.times - a.times).map((e) => ({ ...e, engines: [...e.engines], prompts: [...e.prompts] }));
}

export async function writeHistory(pool, has, { tenantId, siteId, kind, detail, checks = null, usd = null, oncePerDay = false }) {
  if (!has.history) return;
  const guard = oncePerDay
    ? `WHERE NOT EXISTS (SELECT 1 FROM arion.seo_feed_history WHERE site_id = @siteId AND kind = @kind
                           AND detail_plain LIKE N'Mention finder%' AND happened_at >= CAST(CAST(SYSUTCDATETIME() AS DATE) AS DATETIMEOFFSET))`
    : '';
  await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('kind', sql.NVarChar(20), kind)
    .input('detail', sql.NVarChar(1000), String(detail).slice(0, 1000))
    .input('checks', sql.Int, checks)
    .input('usd', sql.Decimal(12, 6), usd)
    .query(`/* seoMentions:history */
      INSERT INTO arion.seo_feed_history (tenant_id, site_id, kind, detail_plain, checks, usd)
      SELECT @tenantId, @siteId, @kind, @detail, @checks, @usd ${guard}`);
}

export default { installed, mentionSites, lastDays, claimCheck, dropCheck, finishCheck, upsertMention, markLinkedNow, competitors, locationPhone, aiCitedPages, writeHistory };
