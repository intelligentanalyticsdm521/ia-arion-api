// lib/signupList.js - where a website's newsletter sign-up goes in SPARK
// (D-SUBSCRIBE-NO-SPARK-CONTACT, 17 Nov 2026).
//
// A Website Studio Posts block's Subscribe bar says "Sign-ups go to your SPARK
// contacts with the list below" and its setting "SPARK list (the tag sign-ups
// get)" is published as a hidden field named Tag (Portal
// src/design/widgets/posts.ts subscribeBar). Nothing read it: the form had no
// arion.site_form_config row, so the sign-up reached no list, got no tag and
// no marketing opt-in.
//
// The rule, for every NEWSLETTER form (a form whose purpose is newsletter):
//   - the person is opted in to marketing: someone typing their address into a
//     form headed "subscribe" has said yes (the same rule as LUMEN-API
//     lib/formOutcomes.js, "consent");
//   - the form's declared list NAME is looked up among the business's SPARK
//     lists (case and outer spaces ignored): a match adds the person to it;
//     no match puts a tag of that name on them instead (made if new), so the
//     sign-up is still findable and a list can be made from the tag later.
// Best effort throughout: a list or tag that will not apply never costs a lead.

import sql from 'mssql';

/** The hidden field the Posts block's Subscribe bar publishes (posts.ts). */
export const SIGNUP_LIST_FIELD = 'Tag';

/** The list name a form's answers declare, cleaned; '' when none. PURE. */
export function signupListOf(fields) {
  let f = fields;
  if (typeof f === 'string') { try { f = JSON.parse(f); } catch { f = null; } }
  if (!f || typeof f !== 'object') return '';
  const raw = f[SIGNUP_LIST_FIELD] ?? f.spark_list ?? '';
  // Printable words only, at most 80 characters (a list or tag name, never markup).
  const name = String(Array.isArray(raw) ? raw[0] ?? '' : raw).replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim();
  return name.slice(0, 80);
}

/** What a sign-up of this kind is owed: { listName, optIn }. PURE. */
export function newsletterOutcome({ form_type, signupList }) {
  if (String(form_type || '').toLowerCase() !== 'newsletter') return { listName: '', optIn: false };
  return { listName: String(signupList || '').trim(), optIn: true };
}

/**
 * Put the person on the business's list of that name, else tag them with it.
 * @returns {Promise<{ kind: 'list', listId: number, name: string } | { kind: 'tag', name: string } | { kind: 'none' } | { kind: 'failed', error: string }>}
 *   Never throws.
 */
export async function applySignupList(tx, { tenantId, contactUuid, listName }) {
  const name = String(listName || '').trim();
  if (!tx || !tenantId || !contactUuid || !name) return { kind: 'none' };
  const tenantLower = String(tenantId).toLowerCase();
  try {
    const found = await new sql.Request(tx)
      .input('tid', sql.NVarChar, tenantLower)
      .input('name', sql.NVarChar, name)
      .query(`SELECT TOP 1 id FROM lumen.list
               WHERE LOWER(tenant_id) = @tid AND LOWER(LTRIM(RTRIM(name))) = LOWER(@name)
               ORDER BY id`);
    const listId = found?.recordset?.[0]?.id;
    if (Number.isInteger(listId) && listId > 0) {
      await new sql.Request(tx)
        .input('tid', sql.NVarChar, tenantLower)
        .input('listId', sql.Int, listId)
        .input('uuid', sql.UniqueIdentifier, contactUuid)
        .query(`
          INSERT INTO lumen.list_contact (list_id, contact_id)
          SELECT @listId, c.id
            FROM lumen.contact c
            JOIN lumen.list l ON l.id = @listId AND LOWER(l.tenant_id) = @tid
           WHERE LOWER(c.tenant_id) = @tid AND c.legacy_oliver_uuid = @uuid
             AND NOT EXISTS (SELECT 1 FROM lumen.list_contact lc
                              WHERE lc.list_id = @listId AND lc.contact_id = c.id);`);
      return { kind: 'list', listId, name };
    }
    await new sql.Request(tx)
      .input('tid', sql.NVarChar, tenantLower)
      .input('name', sql.NVarChar, name)
      .input('uuid', sql.UniqueIdentifier, contactUuid)
      .query(`
        MERGE lumen.tag AS t
        USING (SELECT @tid AS tenant_id, @name AS name) AS s
          ON LOWER(t.tenant_id) = s.tenant_id AND t.name = s.name
        WHEN NOT MATCHED THEN INSERT (tenant_id, name) VALUES (s.tenant_id, s.name);

        INSERT INTO lumen.contact_tag (contact_id, tag_id)
        SELECT c.id, t.id
          FROM lumen.contact c
          JOIN lumen.tag t ON LOWER(t.tenant_id) = @tid AND t.name = @name
         WHERE LOWER(c.tenant_id) = @tid AND c.legacy_oliver_uuid = @uuid
           AND NOT EXISTS (SELECT 1 FROM lumen.contact_tag ct
                            WHERE ct.contact_id = c.id AND ct.tag_id = t.id);`);
    return { kind: 'tag', name };
  } catch (e) {
    console.warn('[signupList] sign-up list skipped (non-fatal):', e?.message);
    return { kind: 'failed', error: String(e?.message || e) };
  }
}

/** Record the sign-up's marketing yes on the person. Never throws. */
export async function applyNewsletterOptIn(tx, { tenantId, contactUuid }) {
  if (!tx || !tenantId || !contactUuid) return false;
  try {
    await new sql.Request(tx)
      .input('tid', sql.NVarChar, String(tenantId).toLowerCase())
      .input('uuid', sql.UniqueIdentifier, contactUuid)
      .query(`UPDATE c SET c.marketing_optin = 1, c.updated_at = GETUTCDATE()
                FROM lumen.contact c
               WHERE LOWER(c.tenant_id) = @tid AND c.legacy_oliver_uuid = @uuid`);
    return true;
  } catch (e) {
    console.warn('[signupList] newsletter opt-in skipped (non-fatal):', e?.message);
    return false;
  }
}

export default { SIGNUP_LIST_FIELD, signupListOf, newsletterOutcome, applySignupList, applyNewsletterOptIn };
