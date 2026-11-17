// lib/formSpamMark.js — the owner's "Mark as spam" / "Not spam" on one website
// form submission (Website → Overview → Website inquiries, and SPARK's lead
// window for a lead that came from a website form).
//
// One mark does three things, in one transaction:
//   1. the submission's verdict becomes the owner's (spam_by = 'owner', who and
//      when), and stays that way — the checks never overrule an owner;
//   2. the submission's patterns (its email domain unless an everyday mailbox,
//      each link's domain, each known phrase) are taught: +1 spam mark or +1
//      not-spam mark each (formSpamGuard.learnFromMark). Changing your mind
//      undoes the earlier mark first, so nothing counts twice;
//   3. "Not spam" on a submission the checks held back sends it on NOW
//      (lib/formDelivery.js: SPARK by subscription and form switch, and the
//      event that reaches the inbox, flows and notifications) — once:
//      delivered_at is the guard.
// Marking a delivered submission as spam does not unsend it; the SPARK lead
// window dismisses its own lead.

import { loadSignupOutcome } from './addWebsite/signupOutcome.js';
import sql from 'mssql';
import * as R from './formSpamRules.mjs';
import { learnFromMark, reasonsOf } from './formSpamGuard.js';
import { deliverFormSubmission } from './formDelivery.js';
import { signupListOf } from './signupList.js';
import { loadFormConfig, sparkCaptureDecision } from './siteCaptureGate.js';
import { getEntitlements } from './entitlements.js';
import { upsertSparkContact } from './sparkContactSync.js';
import { firePlatformEvent } from './platformEvents.js';

export const markDeps = { getEntitlements, upsertSparkContact, firePlatformEvent, loadFormConfig, loadSignupOutcome };

function answers(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try { const v = JSON.parse(raw); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}

/**
 * @returns {Promise<{ ok: true, verdict, delivered, learned, reasons } | { ok: false, status, code }>}
 */
export async function markSubmission(pool, { tenantId, siteId = null, submissionId, spam, actor }) {
  const next = spam ? 'spam' : 'clean';
  const found = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('submissionId', sql.UniqueIdentifier, submissionId)
    .query(`SELECT submission_id, site_id, form_id, form_type, first_name, last_name, email, phone,
                   message, raw_fields, utm_source, utm_medium, utm_campaign,
                   spam_verdict, spam_by, spam_reasons, delivered_at
              FROM arion.site_form_submission
             WHERE tenant_id = @tenantId AND submission_id = @submissionId`);
  const row = found.recordset?.[0];
  if (!row || (siteId && String(row.site_id).toLowerCase() !== String(siteId).toLowerCase())) {
    return { ok: false, status: 404, code: 'NOT_FOUND' };
  }

  const previous = row.spam_by === 'owner' ? row.spam_verdict : null;
  const text = R.textOf({ message: row.message, fields: answers(row.raw_fields) });
  const patterns = R.patternsOf({ email: row.email, text });
  // A "Not spam" sends on only what the checks held back and nothing ever sent.
  const release = next === 'clean' && row.spam_verdict === 'spam' && !row.delivered_at;

  let capture = null;
  let formCfg = null;
  let siteOutcome = null;
  if (release) {
    siteOutcome = await markDeps.loadSignupOutcome(pool, { tenantId, siteId: row.site_id });
    const payload = await markDeps.getEntitlements(tenantId).catch(() => null);
    formCfg = row.form_id ? await markDeps.loadFormConfig(pool, { tenantId, siteId: row.site_id, formId: row.form_id }) : null;
    capture = sparkCaptureDecision({ payload, formConfig: formCfg, tenantId, where: 'not-spam release' });
  }

  const tx = pool.transaction();
  await tx.begin();
  let learned = 0;
  try {
    await new sql.Request(tx)
      .input('submissionId', sql.UniqueIdentifier, submissionId)
      .input('verdict', sql.NVarChar(10), next)
      .input('by', sql.NVarChar(200), String(actor || '').slice(0, 200) || null)
      .query(`UPDATE arion.site_form_submission
                 SET spam_verdict = @verdict, spam_by = N'owner',
                     spam_marked_by = @by, spam_marked_at = SYSDATETIMEOFFSET()
               WHERE submission_id = @submissionId`);
    learned = await learnFromMark(tx, { tenantId, patterns, previous, next });
    if (release) {
      await deliverFormSubmission(tx, markDeps, {
        tenantId, siteId: row.site_id, submissionId,
        form_id: row.form_id, form_type: row.form_type || 'contact',
        email: row.email, first_name: row.first_name, last_name: row.last_name, phone: row.phone,
        utm_source: row.utm_source, utm_medium: row.utm_medium, utm_campaign: row.utm_campaign,
        formOutcomeCfg: formCfg, capture, siteOutcome,
        signupList: signupListOf(row.raw_fields),
      });
    }
    await tx.commit();
  } catch (e) {
    await tx.rollback();
    throw e;
  }
  return { ok: true, verdict: next, delivered: release, learned, reasons: reasonsOf(row.spam_reasons) };
}
