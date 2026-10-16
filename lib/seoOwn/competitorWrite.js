// lib/seoOwn/competitorWrite.js - the competitors a site watches, written to
// OUR table (arion.seo_competitor; migration 079) by Competitors > Add, first
// and on its own, before the old rank tracker is asked (scope
// SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md sections 3 and 5.7). Our rank
// timers check the active competitors in arion.seo_competitor, so a competitor
// added by hand is checked by our own checks.
//
// THE CLAIM. One transaction holds the site's competitor rows (UPDLOCK,
// HOLDLOCK) while it counts the active ones and looks for the domain, so two
// adds at once never pass the plan's competitor limit (the keyword add's rule,
// lib/seoOwn/keywordWrite.js addOurKeywords).
//
// NOTHING IS DELETED. A competitor marked 'removed' or 'paused' that is
// added again comes back (its readings stayed). There is no remove route yet.
//
// SCOPE. Every statement names tenant_id AND site_id; the route checks the
// site belongs to the business first.
import sql from 'mssql';

export const MAX_DOMAIN_LENGTH = 300;

/** "HTTPS://Www.Example.com/path?q" -> "www.example.com"; '' when unusable. */
export function cleanCompetitorDomain(raw) {
  let s = String(raw ?? '').trim().toLowerCase();
  if (!s) return '';
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').split(/[/?#]/)[0].split('@').pop().split(':')[0].replace(/\.$/, '');
  if (!s || s.length > MAX_DOMAIN_LENGTH || !/^[a-z0-9.-]+$/.test(s) || !s.includes('.')) return '';
  return s;
}

/** Two addresses name the same website (scheme, "www." and case aside). */
export function sameWebsite(a, b) {
  const bare = (x) => cleanCompetitorDomain(x).replace(/^www\./, '');
  const x = bare(a);
  return !!x && x === bare(b);
}

function req(pool, tenantId, siteId) {
  return pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId);
}

/**
 * Add one competitor to our table.
 * @param {object} p
 * @param {string} p.domain       already cleaned (cleanCompetitorDomain)
 * @param {number|null} p.cap     the plan's competitor limit; null = no cap
 * @returns {Promise<{ outcome: 'added'|'reactivated'|'exists'|'full', competitorId: string|null }>}
 */
export async function addOurCompetitor(pool, { tenantId, siteId, domain, cap = null, userId = null }) {
  const d = cleanCompetitorDomain(domain);
  if (!d) throw new Error('an unusable web address is not written');
  const r = await req(pool, tenantId, siteId)
    .input('domain', sql.NVarChar(MAX_DOMAIN_LENGTH), d)
    .input('cap', sql.Int, Number.isFinite(cap) && cap > 0 ? cap : null)
    .input('userId', sql.UniqueIdentifier, userId || null)
    .query(`/* comp:add */
      SET XACT_ABORT ON;
      BEGIN TRAN;
      DECLARE @active INT = (SELECT COUNT(*) FROM arion.seo_competitor WITH (UPDLOCK, HOLDLOCK)
                              WHERE tenant_id = @tenantId AND site_id = @siteId AND status = N'active');
      DECLARE @existing BIGINT, @st NVARCHAR(10);
      SELECT @existing = seo_competitor_id, @st = status FROM arion.seo_competitor WITH (UPDLOCK, HOLDLOCK)
       WHERE tenant_id = @tenantId AND site_id = @siteId AND domain = @domain;
      IF @st = N'active'
        SELECT outcome = N'exists', seo_competitor_id = @existing;
      ELSE IF @cap IS NOT NULL AND @active >= @cap
        SELECT outcome = N'full', seo_competitor_id = NULL;
      ELSE IF @existing IS NOT NULL
      BEGIN
        UPDATE arion.seo_competitor SET status = N'active', updated_at = SYSDATETIMEOFFSET()
         WHERE seo_competitor_id = @existing AND tenant_id = @tenantId AND site_id = @siteId;
        SELECT outcome = N'reactivated', seo_competitor_id = @existing;
      END
      ELSE
      BEGIN
        INSERT INTO arion.seo_competitor (tenant_id, site_id, domain, status, source, created_by_user_id)
        VALUES (@tenantId, @siteId, @domain, N'active', N'by_hand', @userId);
        SELECT outcome = N'added', seo_competitor_id = CAST(SCOPE_IDENTITY() AS BIGINT);
      END
      COMMIT;`);
  const row = r.recordset?.[0] || {};
  if (!['added', 'reactivated', 'exists', 'full'].includes(row.outcome)) throw new Error(`competitor "${d}" was not written (no outcome)`);
  return { outcome: row.outcome, competitorId: row.seo_competitor_id == null ? null : String(row.seo_competitor_id) };
}

/** Stamp the old tracker's competitor id on our row when it has none yet. */
export async function stampVendorCompetitorId(pool, { tenantId, siteId, competitorId, vendorId }) {
  if (competitorId == null || vendorId == null || String(vendorId).trim() === '') return 0;
  const r = await req(pool, tenantId, siteId)
    .input('cid', sql.BigInt, competitorId)
    .input('ref', sql.NVarChar(50), String(vendorId).trim().slice(0, 50))
    .query(`/* comp:stamp */
      UPDATE arion.seo_competitor SET se_ranking_competitor_id = @ref, updated_at = SYSDATETIMEOFFSET()
       WHERE seo_competitor_id = @cid AND tenant_id = @tenantId AND site_id = @siteId AND se_ranking_competitor_id IS NULL`);
  return (r.rowsAffected || [0])[0] || 0;
}

export default { cleanCompetitorDomain, sameWebsite, addOurCompetitor, stampVendorCompetitorId, MAX_DOMAIN_LENGTH };
