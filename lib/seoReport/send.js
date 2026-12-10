// lib/seoReport/send.js — the scheduled SEO report's email, sent the way the
// Insights review email is sent (LUMEN src/services/insightsReview/deliver.js
// with services/leadgen/digestDelivery.js): the gates in the same order, each
// one written to the report row's email_status, then the one preference gate
// (platform-api POST /internal/notify/can-send, category 'marketing', the
// category LUMEN's reports use), then the iadm-webhooks ACS sender
// (POST <WEBHOOKS_BASE_URL>/api/acs/email/send with x-iadm-webhook-key).
//
// ORDER (each step writes its answer, nothing is sent past a refusal):
//   INSIGHTS_DIGEST_ENABLED=true            -> not_attempted:in_insights_digest
//   SEO_REPORT_EMAIL_DISABLED=true          -> not_attempted:disabled
//   SEO_REPORT_EMAIL_TENANTS allow-list     -> not_attempted:not_in_allowlist
//   no address (schedule or the business's) -> not_attempted:no_email_on_file
//   the preference gate says no             -> suppressed:<reason>
//   the preference gate cannot decide       -> not_attempted:gate_unavailable
//                                              (held, never sent when unsure)
//   the sender is not configured            -> not_attempted:sender_not_configured
//   the sender refused                      -> failed:<status>
//   otherwise                               -> sent
//
// WHITE LABEL. The From name is the agency's (from its business identity,
// lib/seoReport/read.js readBranding), never a vendor's and never a literal.
// Every function takes its outside world as arguments so the tests send
// nothing.

import { canSend as realCanSend, GateUnavailable } from '../notificationGate.js';
import { reportSkip } from '../configHealth.js';

export const REPORT_EMAIL_CATEGORY = 'marketing';
export const MAX_RECIPIENTS = 5;
const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/;

export function emailDisabled(env = process.env) {
  return String(env.SEO_REPORT_EMAIL_DISABLED || '').toLowerCase() === 'true';
}

/**
 * ONE EMAIL (Brandon, 10 Dec 2026): while the "your insights are updated"
 * digest is on (LUMEN services/insightsDigest; the same setting name on both
 * apps), the report is built and kept but its own email stands down: the
 * digest carries it as a section, with the link to the Reports page.
 */
export function digestCarriesReports(env = process.env) {
  return String(env.INSIGHTS_DIGEST_ENABLED || '').trim().toLowerCase() === 'true';
}

/** The allow-list as a Set of lower-cased business ids, or null (unset = every business). */
export function allowedTenants(env = process.env) {
  const raw = String(env.SEO_REPORT_EMAIL_TENANTS || '').trim();
  if (!raw) return null;
  return new Set(raw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
}

/** Clean a list of addresses: trimmed, lower case, valid, no repeats, at most MAX_RECIPIENTS. */
export function cleanRecipients(list) {
  const out = [];
  for (const v of Array.isArray(list) ? list : []) {
    const e = String(v || '').trim().toLowerCase();
    if (EMAIL_RE.test(e) && e.length <= 254 && !out.includes(e)) out.push(e);
  }
  return out.slice(0, MAX_RECIPIENTS);
}

/** POST the rendered email to the iadm-webhooks ACS sender (the Insights review's sender). */
export async function sendViaWebhook({ to, subject, html, text, tenantId, fromName, correlationId }, { env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const base = String(env.WEBHOOKS_BASE_URL || env.WEBHOOK_BASE_URL || '').trim();
  const key = String(env.IADM_WEBHOOK_KEY || '').trim();
  if (!base || !key) {
    reportSkip(!base ? ['WEBHOOKS_BASE_URL', 'WEBHOOK_BASE_URL'] : 'IADM_WEBHOOK_KEY', 'an SEO report email was not sent', { env });
    const err = new Error('WEBHOOKS_BASE_URL and IADM_WEBHOOK_KEY are not set on arion-api');
    err.code = 'sender_not_configured';
    throw err;
  }
  const path = String(env.IADM_WEBHOOKS_EMAIL_SEND_PATH || '/api/acs/email/send').trim();
  const url = `${base.replace(/\/$/, '')}${path.startsWith('/') ? '' : '/'}${path}`;
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-iadm-webhook-key': key,
      [String(env.TENANT_ID_HEADER || 'x-tenant-id').trim()]: tenantId,
    },
    body: JSON.stringify({
      to, subject, html, text,
      fromEmail: String(env.SEO_REPORT_FROM_EMAIL || '').trim() || undefined,
      fromName: fromName || undefined,
      source: 'seo-report',
      correlationId,
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    const err = new Error(`webhook HTTP ${res.status}: ${String(detail).slice(0, 200)}`);
    err.code = `http_${res.status}`;
    throw err;
  }
  const body = await res.json().catch(() => ({}));
  return { ok: true, messageId: body?.messageId || null };
}

/**
 * Send one built report through the gates.
 * @param {object} a
 * @param {string} a.tenantId          the client's business id
 * @param {string[]} a.recipients      the schedule's addresses (may be empty)
 * @param {string|null} a.businessEmail the business's own address (its identity), used when the schedule names none
 * @param {{subject,html,text}} a.email renderSeoReportEmail(...)
 * @param {string} a.fromName          the agency's name
 * @param {string} a.correlationId
 * @param {object} [deps]              { env, canSend, send, log }
 * @returns {Promise<{ status: string, to?: string[] }>} never throws
 */
export async function sendSeoReport({ tenantId, recipients = [], businessEmail = null, email, fromName, correlationId }, deps = {}) {
  const env = deps.env || process.env;
  const gate = deps.canSend || realCanSend;
  const send = deps.send || ((msg) => sendViaWebhook(msg, { env }));
  const log = deps.log || console;
  const tid = String(tenantId || '').toLowerCase();

  if (digestCarriesReports(env)) return { status: 'not_attempted:in_insights_digest' };
  if (emailDisabled(env)) return { status: 'not_attempted:disabled' };
  const only = allowedTenants(env);
  if (only && !only.has(tid)) return { status: 'not_attempted:not_in_allowlist' };
  const list = cleanRecipients(recipients.length ? recipients : [businessEmail]);
  if (!list.length) return { status: 'not_attempted:no_email_on_file' };

  const allowed = [];
  for (const to of list) {
    let verdict;
    try {
      verdict = await gate({ tenantId: tid, channel: 'email', to, categoryKey: REPORT_EMAIL_CATEGORY });
    } catch (err) {
      if (!(err instanceof GateUnavailable) && err?.name !== 'GateUnavailable') throw err;
      log.warn?.(`[seo-report] the preference gate could not decide for ${tid}: ${err.message}`);
      return { status: 'not_attempted:gate_unavailable' };
    }
    if (verdict?.allowed) allowed.push(to);
    else if (list.length === 1) return { status: `suppressed:${verdict?.reason || 'preference'}` };
  }
  if (!allowed.length) return { status: 'suppressed:preference' };

  try {
    await send({ to: allowed, subject: email.subject, html: email.html, text: email.text, tenantId: tid, fromName, correlationId });
  } catch (err) {
    if (err?.code === 'sender_not_configured') return { status: 'not_attempted:sender_not_configured' };
    log.warn?.(`[seo-report] the email for ${tid} was not sent: ${err.message}`);
    return { status: `failed:${String(err.code || err.message).slice(0, 60)}` };
  }
  return { status: 'sent', to: allowed };
}

export default { sendSeoReport, sendViaWebhook, cleanRecipients, emailDisabled, allowedTenants, REPORT_EMAIL_CATEGORY, MAX_RECIPIENTS };
