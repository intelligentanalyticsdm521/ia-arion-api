/**
 * lib/addWebsite/signupOutcome.js - IDA Basic's follow-up after Add a website (MOCKUP_ADD_A_WEBSITE_2026-11-11,
 * approved 15 Nov 2026), rule based, no AI: "Tag new website sign-ups automatically" and "Create tag <name>
 * and a list for it" keep an added website's sign-ups apart in SPARK. The answer is kept on
 * arion.site_add_choice (signup_tag, signup_list_id; migration 171); every form sign-up from that website
 * then gets the tag (and joins the list) beside what its own form is set to do (routes/submit.js ->
 * lib/formDelivery.js). Best effort, like every form outcome: a tag that will not apply never costs a lead.
 */
import sql from 'mssql';

/** The website's own sign-up outcome: { tags: [name], listId } or null. Never throws (null). */
export async function loadSignupOutcome(pool, { tenantId, siteId }) {
  if (!pool || !tenantId || !siteId) return null;
  try {
    const r = await pool.request()
      .input('tid', sql.UniqueIdentifier, tenantId)
      .input('sid', sql.UniqueIdentifier, siteId)
      .query(`IF OBJECT_ID(N'arion.site_add_choice', N'U') IS NULL SELECT CAST(NULL AS NVARCHAR(120)) AS signup_tag, CAST(NULL AS INT) AS signup_list_id WHERE 1 = 0
              ELSE SELECT TOP 1 signup_tag, signup_list_id FROM arion.site_add_choice WHERE tenant_id = @tid AND site_id = @sid`);
    const row = r?.recordset?.[0];
    return outcomeOf(row);
  } catch (e) {
    console.warn('[addWebsite] sign-up outcome not read (non-fatal):', e?.message);
    return null;
  }
}

/** A choice row as an outcome, or null when it asks for nothing. PURE. */
export function outcomeOf(row) {
  const tag = String(row?.signup_tag || '').trim();
  const listId = Number.isInteger(row?.signup_list_id) && row.signup_list_id > 0 ? row.signup_list_id : null;
  if (!tag && !listId) return null;
  return { tags: tag ? [tag] : [], listId };
}

/**
 * The form's own outcome with the website's added: its tags plus the website's tag (once), its list or else
 * the website's list, its opt-in as it is. null when neither asks for anything. PURE.
 */
export function withSiteOutcome(formCfg, site) {
  const real = formCfg && typeof formCfg === 'object' && !formCfg.unreadable ? formCfg : null;
  if (!site) return real;
  let tags = [];
  try {
    const parsed = JSON.parse(real?.apply_tags || '[]');
    if (Array.isArray(parsed)) tags = parsed.map(String).map((t) => t.trim()).filter(Boolean);
  } catch { tags = []; }
  for (const t of site.tags || []) if (!tags.includes(t)) tags.push(t);
  const formList = real?.add_to_list_id;
  return {
    ...(real || {}),
    apply_tags: JSON.stringify(tags),
    add_to_list_id: formList !== null && formList !== undefined && Number(formList) > 0 ? formList : site.listId,
    marketing_optin: real?.marketing_optin || 0,
  };
}

export default { loadSignupOutcome, outcomeOf, withSiteOutcome };
