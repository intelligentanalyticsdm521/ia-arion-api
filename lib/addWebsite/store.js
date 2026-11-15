/**
 * lib/addWebsite/store.js - arion.site_add_choice (migration 171): what a website added through Add a
 * website is for, how it was paid for, where its domain stands, and the IDA Basic follow-up's answer.
 */
import sql from 'mssql';

export const WHO = Object.freeze(['location', 'brand', 'business']);
export const SETUP = Object.freeze(['here', 'sister']);
export const BRAND_CHOICE = Object.freeze(['same', 'family', 'new']);
export const FOLLOWUP_ANSWERS = Object.freeze(['tag_and_list', 'auto_tag', 'copy', 'empty', 'not_now']);

/** The row for a website, or null (also null when the table is not there yet). */
export async function getAddChoice(pool, siteId) {
  if (!pool || !siteId) return null;
  const r = await pool.request().input('sid', sql.UniqueIdentifier, siteId)
    .query(`IF OBJECT_ID(N'arion.site_add_choice', N'U') IS NOT NULL SELECT TOP 1 * FROM arion.site_add_choice WHERE site_id = @sid`);
  return r?.recordset?.[0] || null;
}

/** Insert the row with `rq`, a request (a pool's, or one on a transaction). */
export async function insertAddChoice(rq, row) {
  await rq
    .input('sid', sql.UniqueIdentifier, row.siteId)
    .input('tid', sql.UniqueIdentifier, row.tenantId)
    .input('who', sql.NVarChar(20), row.who)
    .input('setup', sql.NVarChar(20), row.setup)
    .input('brand', sql.NVarChar(20), row.brandChoice)
    .input('name', sql.NVarChar(200), String(row.siteName).slice(0, 200))
    .input('from', sql.UniqueIdentifier, row.fromTenantId || null)
    .input('mode', sql.NVarChar(10), row.domainMode)
    .input('domain', sql.NVarChar(253), row.domain || null)
    .input('state', sql.NVarChar(30), row.domainState || 'none')
    .input('charged', sql.Bit, row.charged ? 1 : 0)
    .input('monthly', sql.Int, row.monthlyCents || 0)
    .input('ref', sql.NVarChar(200), row.billingRef || null)
    .input('by', sql.NVarChar(200), row.by ? String(row.by).slice(0, 200) : null)
    .query(`INSERT INTO arion.site_add_choice
              (site_id, tenant_id, who, setup, brand_choice, site_name, from_tenant_id, domain_mode, domain, domain_state,
               charged, monthly_cents, billing_ref, created_by)
            VALUES (@sid, @tid, @who, @setup, @brand, @name, @from, @mode, @domain, @state, @charged, @monthly, @ref, @by)`);
}

export async function setDomainState(pool, siteId, state, domain = null) {
  await pool.request().input('sid', sql.UniqueIdentifier, siteId).input('state', sql.NVarChar(30), state).input('d', sql.NVarChar(253), domain)
    .query(`UPDATE arion.site_add_choice SET domain_state = @state, domain = COALESCE(@d, domain), updated_at = SYSDATETIMEOFFSET() WHERE site_id = @sid`);
}

/** The IDA Basic card's answer. */
export async function answerFollowup(pool, { tenantId, siteId, state, answer, tag = null, listId = null, by = null }) {
  const r = await pool.request()
    .input('tid', sql.UniqueIdentifier, tenantId).input('sid', sql.UniqueIdentifier, siteId)
    .input('state', sql.NVarChar(20), state).input('answer', sql.NVarChar(30), answer)
    .input('tag', sql.NVarChar(120), tag).input('list', sql.Int, listId).input('by', sql.NVarChar(200), by ? String(by).slice(0, 200) : null)
    .query(`UPDATE arion.site_add_choice
               SET followup_state = @state, followup_answer = @answer, followup_at = SYSDATETIMEOFFSET(), followup_by = @by,
                   signup_tag = CASE WHEN @tag IS NULL THEN signup_tag ELSE @tag END,
                   signup_list_id = CASE WHEN @list IS NULL THEN signup_list_id ELSE @list END,
                   updated_at = SYSDATETIMEOFFSET()
            OUTPUT INSERTED.*
             WHERE tenant_id = @tid AND site_id = @sid`);
  return r?.recordset?.[0] || null;
}

/** The business's added websites whose follow-up is still open, newest first, with each site's latest build. */
export async function openFollowups(pool, tenantId) {
  const r = await pool.request().input('tid', sql.UniqueIdentifier, tenantId)
    .query(`IF OBJECT_ID(N'arion.site_add_choice', N'U') IS NOT NULL
            SELECT c.*, s.domain AS site_domain,
                   (SELECT TOP 1 b.status FROM arion.site_build b WHERE b.site_id = c.site_id ORDER BY b.created_at DESC) AS build_status
              FROM arion.site_add_choice c
              JOIN arion.site s ON s.site_id = c.site_id AND s.tenant_id = c.tenant_id
             WHERE c.tenant_id = @tid AND c.followup_state IN (N'open', N'not_now')
             ORDER BY c.created_at DESC`);
  return r?.recordset || [];
}

export default { getAddChoice, insertAddChoice, setDomainState, answerFollowup, openFollowups, WHO, SETUP, BRAND_CHOICE, FOLLOWUP_ANSWERS };
