// lib/seoOwn/keywordWrite.js — the keywords and AI prompts a site tracks,
// written to OUR tables (arion.seo_keyword, arion.seo_prompt; migration 079)
// in the same request as the SE Ranking write while the two run side by side
// (scope SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md sections 3 and 5.7;
// run 3). The rank timers buy checks only for keywords in arion.seo_keyword and
// the AI runner asks only prompts in arion.seo_prompt, so without these writes
// they have nothing to check.
//
// SIDE BY SIDE. Every caller writes ours FIRST and on its own: a failed SE
// Ranking write (an error, a refusal, no project) never stops ours, and the SE
// Ranking write stays until the site's switch-off.
//
// IDS. A keyword in our table carries the SE Ranking keyword id it shares
// (se_ranking_keyword_id) once it is known: stamped after an add by matching
// the text, or by the history mapping. The Keywords page's list keeps the SE
// Ranking id as a keyword's id where there is one and our own id where there
// is none (a keyword only we track), so a removal finds the same keyword in
// both places: planRemoval() reads an id as an SE Ranking id first, then as
// ours.
//
// NOTHING IS DELETED. A removed keyword or prompt is marked status 'removed'
// (its readings stay, and the timers stop paying for it).
//
// SCOPE. Every statement names tenant_id AND site_id; the route checks the
// site belongs to the business first.
import sql from 'mssql';

export const MAX_KEYWORD_LENGTH = 400;

/** A keyword as stored: spaces collapsed, trimmed; '' when unusable. */
export function cleanKeyword(s) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > 0 && t.length <= MAX_KEYWORD_LENGTH ? t : '';
}

function req(pool, tenantId, siteId) {
  return pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId);
}

/** How many keywords the site tracks in our table (status 'active'). */
export async function countActiveKeywords(pool, { tenantId, siteId }) {
  const r = await req(pool, tenantId, siteId).query(`/* kw:count_active */
    IF OBJECT_ID(N'arion.seo_keyword', N'U') IS NOT NULL
      SELECT COUNT(*) AS n FROM arion.seo_keyword
       WHERE tenant_id = @tenantId AND site_id = @siteId AND status = N'active'
    ELSE SELECT 0 AS n`);
  return Number(r.recordset?.[0]?.n || 0);
}

/**
 * Add keywords to our table. One statement per keyword, each in its own
 * transaction holding the site's keyword rows, so the cap is never passed by
 * two adds at once.
 *
 * @param {object} p
 * @param {string[]} p.keywords
 * @param {'by_hand'|'onboarding'} [p.source]
 * @param {number|null} [p.cap]        the rung's keyword count; null = no cap
 * @param {boolean} [p.reactivate]     a removed keyword added again comes back
 *                                     (by hand: yes; onboarding: no, a keyword
 *                                     the person removed stays removed)
 * @returns {Promise<{ added: string[], reactivated: string[], exists: string[], full: string[], keptRemoved: string[], ids: Record<string, string> }>}
 */
export async function addOurKeywords(pool, { tenantId, siteId, keywords, source = 'by_hand', cap = null, reactivate = true, userId = null }) {
  const out = { added: [], reactivated: [], exists: [], full: [], keptRemoved: [], ids: {} };
  const seen = new Set();
  for (const raw of keywords || []) {
    const kw = cleanKeyword(raw);
    if (!kw || seen.has(kw.toLowerCase())) continue;
    seen.add(kw.toLowerCase());
    const r = await req(pool, tenantId, siteId)
      .input('kw', sql.NVarChar(MAX_KEYWORD_LENGTH), kw)
      .input('source', sql.NVarChar(20), source)
      .input('cap', sql.Int, Number.isFinite(cap) && cap > 0 ? cap : null)
      .input('reactivate', sql.Bit, reactivate ? 1 : 0)
      .input('userId', sql.UniqueIdentifier, userId || null)
      .query(`/* kw:add */
        SET XACT_ABORT ON;
        BEGIN TRAN;
        DECLARE @active INT = (SELECT COUNT(*) FROM arion.seo_keyword WITH (UPDLOCK, HOLDLOCK)
                                WHERE tenant_id = @tenantId AND site_id = @siteId AND status = N'active');
        DECLARE @existing BIGINT, @st NVARCHAR(10);
        SELECT @existing = seo_keyword_id, @st = status FROM arion.seo_keyword WITH (UPDLOCK, HOLDLOCK)
         WHERE tenant_id = @tenantId AND site_id = @siteId AND place_key = N'' AND keyword = @kw;
        IF @st = N'active'
          SELECT outcome = N'exists', seo_keyword_id = @existing;
        ELSE IF @existing IS NOT NULL AND @reactivate = 0
          SELECT outcome = N'kept_removed', seo_keyword_id = @existing;
        ELSE IF @cap IS NOT NULL AND @active >= @cap
          SELECT outcome = N'full', seo_keyword_id = NULL;
        ELSE IF @existing IS NOT NULL
        BEGIN
          UPDATE arion.seo_keyword SET status = N'active', updated_at = SYSDATETIMEOFFSET()
           WHERE seo_keyword_id = @existing AND tenant_id = @tenantId AND site_id = @siteId;
          SELECT outcome = N'reactivated', seo_keyword_id = @existing;
        END
        ELSE
        BEGIN
          INSERT INTO arion.seo_keyword (tenant_id, site_id, keyword, place_key, status, source, created_by_user_id)
          VALUES (@tenantId, @siteId, @kw, N'', N'active', @source, @userId);
          SELECT outcome = N'added', seo_keyword_id = CAST(SCOPE_IDENTITY() AS BIGINT);
        END
        COMMIT;`);
    const row = r.recordset?.[0] || {};
    const bucket = { added: 'added', reactivated: 'reactivated', exists: 'exists', full: 'full', kept_removed: 'keptRemoved' }[row.outcome];
    if (!bucket) throw new Error(`keyword "${kw}" was not written (no outcome)`);
    out[bucket].push(kw);
    if (row.seo_keyword_id != null) out.ids[kw] = String(row.seo_keyword_id);
  }
  return out;
}

/**
 * Stamp SE Ranking's keyword ids on our keywords with the same text that have
 * none yet (never an id another keyword of the site already carries).
 * @param {Array<{ id, name }>} vendorKeywords  SE Ranking's keyword list
 */
export async function stampVendorKeywordIds(pool, { tenantId, siteId, vendorKeywords }) {
  let stamped = 0;
  for (const v of vendorKeywords || []) {
    const name = cleanKeyword(v?.name ?? v?.keyword);
    const id = v?.id ?? v?.keyword_id;
    if (!name || id == null || String(id).trim() === '') continue;
    const r = await req(pool, tenantId, siteId)
      .input('kw', sql.NVarChar(MAX_KEYWORD_LENGTH), name)
      .input('sek', sql.NVarChar(50), String(id).trim())
      .query(`/* kw:stamp */
        UPDATE arion.seo_keyword SET se_ranking_keyword_id = @sek, updated_at = SYSDATETIMEOFFSET()
         WHERE tenant_id = @tenantId AND site_id = @siteId AND place_key = N'' AND keyword = @kw
           AND se_ranking_keyword_id IS NULL
           AND NOT EXISTS (SELECT 1 FROM arion.seo_keyword WHERE site_id = @siteId AND se_ranking_keyword_id = @sek)`);
    stamped += (r.rowsAffected || [0])[0] || 0;
  }
  return stamped;
}

/** Our keyword rows for the site and the history mapping's id pairs. */
export async function readKeywordIdSpace(pool, { tenantId, siteId }) {
  const r = await req(pool, tenantId, siteId).query(`/* kw:id_space */
    SELECT seo_keyword_id, keyword, se_ranking_keyword_id, status FROM arion.seo_keyword
     WHERE tenant_id = @tenantId AND site_id = @siteId;
    IF OBJECT_ID(N'arion.seo_se_ranking_keyword', N'U') IS NOT NULL
      SELECT m.se_keyword_id, m.seo_keyword_id FROM arion.seo_se_ranking_keyword m
       JOIN arion.seo_keyword k ON k.seo_keyword_id = m.seo_keyword_id
       WHERE m.site_id = @siteId AND k.tenant_id = @tenantId
    ELSE SELECT CAST(NULL AS NVARCHAR(50)) AS se_keyword_id, CAST(NULL AS BIGINT) AS seo_keyword_id WHERE 1 = 0;`);
  const sets = r.recordsets || [r.recordset || []];
  return { keywords: sets[0] || [], maps: sets[1] || [] };
}

/**
 * Which keywords a removal names, in both places. Pure.
 *
 * Each id is read as an SE Ranking keyword id first (a keyword of ours that
 * carries it, or the history mapping's pair), then as our own id. Returns our
 * keyword ids to mark removed, the SE Ranking ids to remove there, and the
 * texts of our keywords that have no SE Ranking id yet (the caller matches them
 * against SE Ranking's list by text).
 */
export function planRemoval(ids, { keywords = [], maps = [] } = {}) {
  const byVendor = new Map();
  const byOurs = new Map();
  for (const k of keywords) {
    byOurs.set(String(k.seo_keyword_id), k);
    if (k.se_ranking_keyword_id != null && String(k.se_ranking_keyword_id).trim() !== '') byVendor.set(String(k.se_ranking_keyword_id).trim(), k);
  }
  for (const m of maps) {
    const k = byOurs.get(String(m.seo_keyword_id));
    if (k && m.se_keyword_id != null && !byVendor.has(String(m.se_keyword_id))) byVendor.set(String(m.se_keyword_id), k);
  }
  const ourIds = new Set();
  const vendorIds = new Set();
  const textsToMatch = new Set();
  for (const raw of ids || []) {
    const id = String(raw ?? '').trim();
    if (!/^\d{1,18}$/.test(id)) continue;
    const viaVendor = byVendor.get(id);
    if (viaVendor) {
      ourIds.add(String(viaVendor.seo_keyword_id));
      vendorIds.add(id);
      continue;
    }
    const ours = byOurs.get(id);
    if (ours) {
      ourIds.add(String(ours.seo_keyword_id));
      if (ours.se_ranking_keyword_id) vendorIds.add(String(ours.se_ranking_keyword_id).trim());
      else textsToMatch.add(String(ours.keyword || '').toLowerCase());
      continue;
    }
    // A keyword only SE Ranking has (never written to ours): removed there.
    vendorIds.add(id);
  }
  return { ourIds: [...ourIds], vendorIds: [...vendorIds], textsToMatch: [...textsToMatch].filter(Boolean) };
}

/** Mark our keywords removed. Returns how many changed. */
export async function markKeywordsRemoved(pool, { tenantId, siteId, ourIds }) {
  let changed = 0;
  for (const id of ourIds || []) {
    const r = await req(pool, tenantId, siteId)
      .input('kid', sql.BigInt, id)
      .query(`/* kw:remove */
        UPDATE arion.seo_keyword SET status = N'removed', updated_at = SYSDATETIMEOFFSET()
         WHERE seo_keyword_id = @kid AND tenant_id = @tenantId AND site_id = @siteId AND status <> N'removed'`);
    changed += (r.rowsAffected || [0])[0] || 0;
  }
  return changed;
}

/**
 * The Keywords page's tracked list from our table, in the shape SE Ranking's
 * keyword list had ({ id, name, group_id, link, first_check_date, tags }),
 * plus our own id, the latest position (best across engines in the last 35
 * days) and source 'ours'. Active keywords only, oldest first.
 */
export async function readTrackedKeywordList(pool, { tenantId, siteId }) {
  const r = await req(pool, tenantId, siteId).query(`/* kw:list */
    SELECT k.seo_keyword_id, k.keyword, k.keyword_group, k.tags_json, k.intended_url, k.se_ranking_keyword_id, k.created_at,
           first_check = (SELECT MIN(p.checked_for) FROM arion.seo_position p
                           WHERE p.site_id = k.site_id AND p.seo_keyword_id = k.seo_keyword_id AND p.competitor_domain IS NULL),
           latest = (SELECT MIN(x.position) FROM arion.seo_position x
                      WHERE x.site_id = k.site_id AND x.seo_keyword_id = k.seo_keyword_id AND x.competitor_domain IS NULL
                        AND x.position IS NOT NULL
                        AND x.checked_for = (SELECT MAX(y.checked_for) FROM arion.seo_position y
                                              WHERE y.site_id = k.site_id AND y.seo_keyword_id = k.seo_keyword_id
                                                AND y.competitor_domain IS NULL AND y.checked_for >= DATEADD(day, -35, CAST(SYSUTCDATETIME() AS date))))
      FROM arion.seo_keyword k
     WHERE k.tenant_id = @tenantId AND k.site_id = @siteId AND k.status = N'active'
     ORDER BY k.created_at, k.seo_keyword_id`);
  return (r.recordset || []).map(toTrackedKeywordRow);
}

export function toTrackedKeywordRow(k) {
  let tags = [];
  try { tags = k.tags_json ? JSON.parse(k.tags_json) : []; } catch { tags = []; }
  const vendorId = k.se_ranking_keyword_id != null && String(k.se_ranking_keyword_id).trim() !== '' ? String(k.se_ranking_keyword_id).trim() : null;
  const day = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : (d ? String(d).slice(0, 10) : null));
  return {
    id: vendorId || String(k.seo_keyword_id),
    keywordId: String(k.seo_keyword_id),
    name: k.keyword,
    group_id: null,
    group: k.keyword_group || null,
    link: k.intended_url || null,
    first_check_date: day(k.first_check),
    tags: Array.isArray(tags) ? tags : [],
    position: k.latest == null ? null : Number(k.latest),
    source: 'ours',
  };
}

// ── AI prompts ──────────────────────────────────────────────────────────────

/**
 * Add one AI prompt to our table (the same rule as POST /seo/ai-prompts/ours:
 * the plan's prompt count, a removed prompt added again comes back). The SE
 * Ranking prompt id is stamped when known and the row has none.
 * @returns {Promise<{ outcome: 'added'|'exists'|'full', promptId: string|null }>}
 */
export async function addOurPrompt(pool, { tenantId, siteId, text, cap, seRankingPromptId = null, userId = null }) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!t) throw new Error('an empty prompt is not written');
  const r = await req(pool, tenantId, siteId)
    .input('text', sql.NVarChar(800), t.slice(0, 800))
    .input('cap', sql.Int, cap)
    .input('ref', sql.NVarChar(50), seRankingPromptId == null ? null : String(seRankingPromptId))
    .input('userId', sql.UniqueIdentifier, userId || null)
    .query(`/* prompt:add */
      SET XACT_ABORT ON;
      BEGIN TRAN;
      DECLARE @active INT = (SELECT COUNT(*) FROM arion.seo_prompt WITH (UPDLOCK, HOLDLOCK)
                              WHERE tenant_id = @tenantId AND site_id = @siteId AND status = N'active');
      DECLARE @existing BIGINT, @st NVARCHAR(10);
      SELECT @existing = seo_prompt_id, @st = status FROM arion.seo_prompt WITH (UPDLOCK, HOLDLOCK)
       WHERE tenant_id = @tenantId AND site_id = @siteId AND prompt_text = @text;
      IF @st = N'active'
      BEGIN
        UPDATE arion.seo_prompt SET se_ranking_prompt_id = @ref, updated_at = SYSDATETIMEOFFSET()
         WHERE seo_prompt_id = @existing AND se_ranking_prompt_id IS NULL AND @ref IS NOT NULL;
        SELECT outcome = N'exists', seo_prompt_id = @existing;
      END
      ELSE IF @active >= @cap
        SELECT outcome = N'full', seo_prompt_id = NULL;
      ELSE IF @existing IS NOT NULL
      BEGIN
        UPDATE arion.seo_prompt SET status = N'active', se_ranking_prompt_id = COALESCE(se_ranking_prompt_id, @ref), updated_at = SYSDATETIMEOFFSET()
         WHERE seo_prompt_id = @existing;
        SELECT outcome = N'added', seo_prompt_id = @existing;
      END
      ELSE
      BEGIN
        INSERT INTO arion.seo_prompt (tenant_id, site_id, prompt_text, source, se_ranking_prompt_id, created_by_user_id)
        VALUES (@tenantId, @siteId, @text, N'by_hand', @ref, @userId);
        SELECT outcome = N'added', seo_prompt_id = CAST(SCOPE_IDENTITY() AS BIGINT);
      END
      COMMIT;`);
  const row = r.recordset?.[0] || {};
  if (!['added', 'exists', 'full'].includes(row.outcome)) throw new Error('the prompt was not written (no outcome)');
  return { outcome: row.outcome, promptId: row.seo_prompt_id == null ? null : String(row.seo_prompt_id) };
}

/** Mark our prompt removed by the SE Ranking prompt id it carries. */
export async function removeOurPromptByVendorRef(pool, { tenantId, siteId, ref }) {
  const r = await req(pool, tenantId, siteId)
    .input('ref', sql.NVarChar(50), String(ref))
    .query(`/* prompt:remove_by_ref */
      UPDATE arion.seo_prompt SET status = N'removed', updated_at = SYSDATETIMEOFFSET()
       WHERE tenant_id = @tenantId AND site_id = @siteId AND se_ranking_prompt_id = @ref AND status <> N'removed'`);
  return (r.rowsAffected || [0])[0] || 0;
}
