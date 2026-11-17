// lib/formDelivery.js — sending a website form submission ON: the SPARK
// contact (by subscription and form switch), its activity row, the form's
// configured tags / list / opt-in, and the arion.form.submitted platform event
// (which is what reaches the SPARK inbox, flows and notifications).
//
// Moved out of routes/submit.js POST /forms/submit unchanged in behaviour
// (22 Oct 2026, the spam lockdown) so that ONE function does it for both:
//   - a clean submission, right after it is stored, inside the same
//     transaction (routes/submit.js);
//   - a submission the checks put in spam that the owner marks "Not spam"
//     (routes/arion/forms.js), which is sent on THEN, once (delivered_at).
// A spam submission never reaches this function.

import { withSiteOutcome } from './addWebsite/signupOutcome.js';
import { newsletterOutcome, applySignupList, applyNewsletterOptIn } from './signupList.js';
import sql from 'mssql';

/**
 * @param {object} tx     an open mssql transaction
 * @param {object} deps   { upsertSparkContact, firePlatformEvent }
 * @param {object} ctx    { tenantId, siteId, submissionId, form_id, form_type,
 *                          email, first_name, last_name, phone,
 *                          utm_source, utm_medium, utm_campaign,
 *                          formOutcomeCfg, capture, siteOutcome }
 *   siteOutcome  an added website's own sign-up tag and list (Add a website's IDA Basic follow-up,
 *                lib/addWebsite/signupOutcome.js), applied beside the form's own; null = none.
 *   signupList   the list NAME a newsletter form declares (the Posts block's Subscribe bar, its
 *                hidden Tag field; lib/signupList.js): the SPARK list of that name, else a tag.
 * @returns {Promise<{ contactUuid: string|null, signup: object|null }>}
 */
export async function deliverFormSubmission(tx, deps, ctx) {
  const {
    tenantId, siteId, submissionId, form_id, form_type,
    email, first_name, last_name, phone, utm_source, utm_medium, utm_campaign,
    formOutcomeCfg, capture, siteOutcome = null, signupList = '',
  } = ctx;

  // SPARK CONTACT WRITE — ONLY BY SUBSCRIPTION AND NEVER FOR A FORM THE
  // BUSINESS TURNED OFF (Brandon, 11 Oct 2026; on by default since 23 Oct
  // 2026). This OVERRIDES the founder decision of 2026-05-25 that every form
  // submission also lands in lumen.contact: a business without SPARK, or
  // whose form is turned off (an arion.site_form_config row with
  // is_active = 0), gets no SPARK row of any kind — no contact, no activity,
  // no tags, no list, no opt-in. The ARION record and the event below are
  // written either way.
  // Idempotent when it does run — won't duplicate by (tenant_id, email).
  // F-128: upsertSparkContact ALSO applies lifecycle:lead + source:web_form
  // tags + writes a contact.created entry to lumen.contact_activity
  // when it creates a NEW contact.
  const contactUuid = capture.write
    ? await deps.upsertSparkContact(tx, {
      tenantId,
      firstName: first_name, lastName: last_name,
      email, phone,
      source: 'arion_form',
    })
    : null;

  // F-128 — write a form.submitted activity row regardless of whether
  // the contact is new or existing (returning visitors get the timeline
  // entry too). Best-effort inside the same tx — if it fails the form
  // submission still succeeds.
  if (contactUuid && (email || phone)) {
    try {
      const tenantLower = String(tenantId).toLowerCase();
      await new sql.Request(tx)
        .input('tid', sql.NVarChar, tenantLower)
        .input('uuid', sql.UniqueIdentifier, contactUuid)
        .input('subId', sql.NVarChar, submissionId)
        .input('summary', sql.NVarChar,
          `Submitted ${form_type || 'contact'} form${form_id ? ` (${form_id})` : ''}`)
        .input('meta', sql.NVarChar,
          JSON.stringify({ form_id, form_type, utm_source, utm_medium, utm_campaign }))
        .query(`
          IF NOT EXISTS (
            SELECT 1 FROM lumen.contact_activity
            WHERE LOWER(tenant_id) = @tid
              AND activity_type = 'form.submitted'
              AND ref_id = @subId
          )
          BEGIN
            INSERT INTO lumen.contact_activity
              (tenant_id, contact_id, product, activity_type, summary,
               ref_type, ref_id, metadata_json, occurred_at)
            SELECT @tid, c.id, 'arion', 'form.submitted', @summary,
                   'form_submission', @subId, @meta, SYSUTCDATETIME()
            FROM lumen.contact c
            WHERE LOWER(c.tenant_id) = @tid
              AND c.legacy_oliver_uuid = @uuid;
          END`);
    } catch (actErr) {
      console.warn('[submit:form] activity write failed (non-fatal):', actErr.message);
    }
  }

  // Do what this form is CONFIGURED to do with the person (tags by NAME, the
  // list, marketing opt-in). Behaviour matches LUMEN-API lib/formOutcomes.js.
  // Best-effort throughout: a tag that will not apply must never cost a lead.
  // An added website's own sign-up tag and list ride along (lib/addWebsite/signupOutcome.js).
  const outcomeCfg = withSiteOutcome(formOutcomeCfg, siteOutcome);
  if (contactUuid && outcomeCfg) {
    try {
      let cfgTags = [];
      try {
        const parsed = JSON.parse(outcomeCfg.apply_tags || '[]');
        if (Array.isArray(parsed)) cfgTags = parsed.map(String).map(t => t.trim()).filter(Boolean);
      } catch { /* malformed config must not cost the lead */ }

      const tenantLower = String(tenantId).toLowerCase();
      for (const tagName of cfgTags) {
        await new sql.Request(tx)
          .input('tid', sql.NVarChar, tenantLower)
          .input('name', sql.NVarChar, tagName)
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
      }

      // Number(null) is 0, so a config with no list would otherwise fire a
      // pointless insert against list zero on every submission.
      const cfgListId = outcomeCfg.add_to_list_id;
      if (cfgListId !== null && cfgListId !== undefined && Number(cfgListId) > 0) {
        await new sql.Request(tx)
          .input('tid', sql.NVarChar, tenantLower)
          .input('listId', sql.Int, Number(cfgListId))
          .input('uuid', sql.UniqueIdentifier, contactUuid)
          .query(`
            INSERT INTO lumen.list_contact (list_id, contact_id)
            SELECT @listId, c.id
              FROM lumen.contact c
              JOIN lumen.list l ON l.id = @listId AND LOWER(l.tenant_id) = @tid
             WHERE LOWER(c.tenant_id) = @tid AND c.legacy_oliver_uuid = @uuid
               AND NOT EXISTS (SELECT 1 FROM lumen.list_contact lc
                                WHERE lc.list_id = @listId AND lc.contact_id = c.id);`);
      }

      if (outcomeCfg.marketing_optin) {
        await new sql.Request(tx)
          .input('tid', sql.NVarChar, tenantLower)
          .input('uuid', sql.UniqueIdentifier, contactUuid)
          .query(`UPDATE c SET c.marketing_optin = 1, c.updated_at = GETUTCDATE()
                    FROM lumen.contact c
                   WHERE LOWER(c.tenant_id) = @tid AND c.legacy_oliver_uuid = @uuid`);
      }
    } catch (outErr) {
      console.warn('[submit:form] form outcomes skipped (non-fatal):', outErr.message);
    }
  }

  // A NEWSLETTER sign-up (D-SUBSCRIBE-NO-SPARK-CONTACT, 17 Nov 2026): opted in to marketing, and on
  // the SPARK list its form names (else tagged with that name). Best effort: never costs the lead.
  let signup = null;
  const owed = newsletterOutcome({ form_type, signupList });
  if (contactUuid && owed.optIn) {
    const optedIn = await applyNewsletterOptIn(tx, { tenantId, contactUuid });
    const placed = await applySignupList(tx, { tenantId, contactUuid, listName: owed.listName });
    signup = { optedIn, ...placed };
    if (placed.kind !== 'none') console.log(`[submit:form] ${submissionId} newsletter sign-up: ${placed.kind}${placed.name ? ` "${placed.name}"` : ''}`);
  }

  await deps.firePlatformEvent(tx, {
    tenantId,
    eventType: 'arion.form.submitted',
    eventRefId: submissionId,
    payload: { submission_id: submissionId, site_id: siteId, form_type, form_id, email, first_name, last_name, phone, utm_source, spark_capture: capture.capture },
  });

  // Sent on: the row says when (a "Not spam" mark never sends it twice), and which SPARK person it reached.
  await new sql.Request(tx)
    .input('submissionId', sql.UniqueIdentifier, submissionId)
    .input('contactUuid', sql.UniqueIdentifier, contactUuid || null)
    .query(`UPDATE arion.site_form_submission
               SET delivered_at = SYSDATETIMEOFFSET(), contact_id = COALESCE(contact_id, @contactUuid)
             WHERE submission_id = @submissionId AND delivered_at IS NULL`);

  return { contactUuid, signup };
}
