// lib/formOwnerNotice.js — "New message from your website": the business owner
// is emailed a website form message when nothing else tells them (gap G6,
// D-NO-SPARK-FORM-NOTICE-UNKNOWN, 16 Nov 2026).
//
// WHY. On WordPress, Elementor's own "Email" action (through WP Mail SMTP)
// told the owner of every form message. After a site moves to Website
// Studio's static files its forms post to /public/forms/site/:id ->
// POST /forms/submit: the message is stored (arion.site_form_submission) and,
// only when SPARK is in the subscription and the form is on, it reaches the
// SPARK inbox and SPARK's per-lead owner alert. A business WITHOUT SPARK
// (Midwest Ag, Briarwood today), or with the form's SPARK switch off, was told
// nothing: the iadm-webhooks arion-event-processor says "its site's own form
// plugin already emailed the owner", which a static site does not have.
//
// WHEN. Only for a form on a STATIC site (routes/publicForms.js marks the
// request; a WordPress site's own form plugin already emails), a clean message
// (never spam), that SPARK did not take (SPARK not in the subscription, or the
// form's SPARK switch off; "held" means SPARK may still take it, so nothing),
// and only while the switch ARION_FORM_OWNER_EMAIL is on (off by default).
// Once per stored message: it is called once, right after the message is
// committed (a repeat post with the same submission key answers "duplicate"
// before anything is stored).
//
// THE SAME THREE SEAMS AS lib/contentAgent/finishedEmail.js, none reimplemented:
//   the gate      platform-api POST /internal/notify/can-send, owner_alerts
//                 (cannot decide = HELD, not sent)
//   the sender    LUMEN's templated door (lib/lumenEmail.js), template
//                 'arion.form_owner_notice' (LUMEN migration 293, a system
//                 transactional template), sent as Intelligent Analytics. A
//                 system send makes NO campaign row: it never shows in Campaigns
//                 (memory feedback_system_messages_never_campaigns).
//   the name      platform-api's one business identity.
//
// Never throws, never holds up the visitor: the message is already stored.

import { canSend as defaultCanSend, GateUnavailable } from './notificationGate.js';
import { businessDisplayName } from './businessIdentityClient.js';
import { sendTemplatedEmail, lumenBase, lumenEmailToken } from './lumenEmail.js';
import { houseAgencyTenantId } from './agency.js';
import { getSharedProfile, getPlatformPool } from '../db/platformPool.js';
import { BRAND, businessBrandKey, portalUrlFor } from './brand.js';

export const OWNER_NOTICE_TEMPLATE_KEY = 'arion.form_owner_notice';
export const OWNER_NOTICE_CATEGORY = 'owner_alerts';
/** The SPARK capture answers (lib/siteCaptureGate.js) after which nothing else tells the owner. */
export const NOTICE_WHEN_CAPTURE = Object.freeze(['spark_not_owned', 'form_turned_off']);

export const OWNER_NOTICE_OUTCOME = Object.freeze({
  SENT: 'sent',
  SWITCH_OFF: 'switch_off',
  NOT_STATIC: 'not_a_static_site_form',
  SPAM: 'spam',
  SPARK_TELLS_THEM: 'spark_tells_them',
  NO_RECIPIENT: 'no_owner_email',
  HELD: 'held_gate_unavailable',
  SUPPRESSED: 'suppressed_by_preference',
  SEND_FAILED: 'send_failed',
  NOT_CONFIGURED: 'email_door_not_configured',
});

/** The switch: ARION_FORM_OWNER_EMAIL on / 1 / true / yes. Off when absent. */
export const ownerNoticeOn = (env = process.env) => /^(on|1|true|yes)$/i.test(String(env.ARION_FORM_OWNER_EMAIL || '').trim());

/** Should this message be emailed to the owner? null = yes, else the outcome that says why not. PURE. */
export function whyNot({ env = process.env, fromStaticSite, isSpam, capture }) {
  if (!ownerNoticeOn(env)) return OWNER_NOTICE_OUTCOME.SWITCH_OFF;
  if (!fromStaticSite) return OWNER_NOTICE_OUTCOME.NOT_STATIC;
  if (isSpam) return OWNER_NOTICE_OUTCOME.SPAM;
  if (!NOTICE_WHEN_CAPTURE.includes(capture)) return OWNER_NOTICE_OUTCOME.SPARK_TELLS_THEM;
  return null;
}

const clip = (s, n) => { const t = String(s ?? '').trim(); return t.length > n ? `${t.slice(0, n - 1)}...` : t; };

/** Website > Overview, where Website inquiries lists every message (Portal WebsiteInquiries.tsx). */
export function inquiriesUrl(env = process.env, brandKey = 'ia') {
  const base = (env.PORTAL_BASE_URL || env.PUBLIC_PORTAL_URL || BRAND.portalUrl).replace(/\/+$/, '');
  return `${portalUrlFor(brandKey, base, env)}/app/services/arion_website_overview`;
}

/**
 * The email's words from the message. PURE. Every value is plain text (LUMEN
 * escapes it: options.escapeHtmlValues). Empty lines say so instead of a gap.
 */
export function noticeWords({ first_name, last_name, email, phone, message, fields, page, domain }) {
  const who = clip([first_name, last_name].filter(Boolean).join(' '), 120) || clip(email, 200) || clip(phone, 40) || 'Someone';
  // The answers the four lines above do not already show (a service, a property type ...), one per line.
  const shown = new Set(['first_name', 'last_name', 'first name', 'last name', 'name', 'email', 'phone', 'message', 'website']);
  const others = fields && typeof fields === 'object'
    ? Object.entries(fields).filter(([k, v]) => !shown.has(String(k).toLowerCase().replace(/[-_]+/g, ' ').trim()) && !shown.has(String(k).toLowerCase()) && String(v ?? '').trim())
      .slice(0, 15).map(([k, v]) => `${clip(String(k).replace(/[-_]+/g, ' '), 60)}: ${clip(v, 300)}`)
    : [];
  return {
    who,
    email: clip(email, 200) || 'not given',
    phone: clip(phone, 40) || 'not given',
    message: clip(message, 3000) || 'no message',
    answers: others.join('\n'),
    page: clip(page || '/', 200),
    site: clip(domain, 253),
  };
}

/** The owner's address (core.tenants.primary_contact_email). */
export async function ownerEmailOf(tenantId) {
  const p = await getSharedProfile(tenantId);
  return String(p?.primary_contact_email || '').trim().toLowerCase() || null;
}

/**
 * Tell the owner of one stored website message. a: { tenantId, submissionId,
 * fromStaticSite, isSpam, capture, message: { first_name, last_name, email,
 * phone, message, fields, page, domain } }. Returns { outcome, to?, reason? };
 * never throws.
 */
export async function notifyFormOwner(a, { env = process.env, deps = {}, log = (s) => console.log(s) } = {}) {
  try {
    const skip = whyNot({ env, fromStaticSite: a.fromStaticSite, isSpam: a.isSpam, capture: a.capture });
    if (skip) return { outcome: skip };
    const gate = deps.canSend || defaultCanSend;
    const send = deps.send || sendTemplatedEmail;
    const ownerOf = deps.ownerEmail || ownerEmailOf;
    const nameOf = deps.businessName || businessDisplayName;
    const brandOf = deps.brandKey || ((tid) => businessBrandKey(() => getPlatformPool(), tid));
    if (!deps.send && (!lumenBase(env) || !lumenEmailToken(env))) {
      log(`[form-owner-notice] ${a.submissionId}: the email door is not configured here, nothing sent`);
      return { outcome: OWNER_NOTICE_OUTCOME.NOT_CONFIGURED };
    }
    const to = await ownerOf(a.tenantId);
    if (!to) { log(`[form-owner-notice] ${a.submissionId}: no owner email for ${a.tenantId}, nothing sent`); return { outcome: OWNER_NOTICE_OUTCOME.NO_RECIPIENT }; }
    let verdict;
    try {
      verdict = await gate({ tenantId: a.tenantId, channel: 'email', to, categoryKey: OWNER_NOTICE_CATEGORY });
    } catch (err) {
      if (!(err instanceof GateUnavailable)) throw err;
      log(`[form-owner-notice] ${a.submissionId} HELD: the preference gate could not decide (${err.reason})`);
      return { outcome: OWNER_NOTICE_OUTCOME.HELD, reason: err.reason };
    }
    if (!verdict?.allowed) return { outcome: OWNER_NOTICE_OUTCOME.SUPPRESSED, reason: verdict?.reason || null };
    const businessName = await nameOf(a.tenantId);
    const brandKey = await brandOf(a.tenantId);
    const res = await send({
      // Sent as Intelligent Analytics (its sender, its record), as every system notice is until IDA has one.
      tenantId: houseAgencyTenantId(env),
      templateKey: OWNER_NOTICE_TEMPLATE_KEY,
      recipientEmail: to,
      context: {
        business_name: businessName,
        tenant: { name: businessName },
        form: { ...noticeWords(a.message || {}), inquiries_url: inquiriesUrl(env, brandKey) },
      },
      options: { escapeHtmlValues: true, correlationId: `form_owner:${String(a.submissionId).toLowerCase()}` },
      env,
    });
    if (!res?.ok) { log(`[form-owner-notice] ${a.submissionId} not sent: ${res?.error || 'send failed'}`); return { outcome: OWNER_NOTICE_OUTCOME.SEND_FAILED, reason: res?.error || null }; }
    log(`[form-owner-notice] ${a.submissionId}: emailed ${to}`);
    return { outcome: OWNER_NOTICE_OUTCOME.SENT, to };
  } catch (err) {
    console.warn(`[form-owner-notice] ${a?.submissionId}: rule=owner_notice_failed detail=${err?.message}`);
    return { outcome: OWNER_NOTICE_OUTCOME.SEND_FAILED, reason: err?.message || null };
  }
}

export default { OWNER_NOTICE_TEMPLATE_KEY, OWNER_NOTICE_CATEGORY, OWNER_NOTICE_OUTCOME, ownerNoticeOn, whyNot, noticeWords, inquiriesUrl, notifyFormOwner };
