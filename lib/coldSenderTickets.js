// lib/coldSenderTickets.js — the carry-on's door to the platform's ONE ticket
// store (17 Nov 2026; scope SCOPE_COLD_SENDER_DO_IT_IN_THE_PORTAL section 7).
// LUMEN owns consulting.service_request (the board at Portal > Consulting >
// Tickets, the same store as the owner's "I'm stuck" form) and the email to
// our people; arion-api only asks:
//
//   POST {LUMEN_API_BASE_URL}/api/v1/internal/support-tickets
//        { tenantId, title, body, staffNote, dedupeKey } -> { data: { ticket_id, created } }
//   POST {LUMEN_API_BASE_URL}/api/v1/internal/support-tickets/:id/finish
//        { tenantId, note }                              -> { data: { ok } }
//   POST {LUMEN_API_BASE_URL}/api/v1/internal/cold-sender/reply-reminder
//        { tenantId, to, domain, mailboxes }             -> { data: { queued } }
//   header x-internal-token (lib/lumenEmail.js lumenEmailToken)
//
// Never throws; every answer is { ok, ... }. A failed call is the caller's to
// try again on the next pass: nothing false is ever stored.

import { lumenBase, lumenEmailToken } from './lumenEmail.js';
import { IA_BRAND } from './brand.js';
import { STEP_WORDS, HPANEL_EMAIL_STEP, mailboxCountFor } from './coldSender.js';
import { DEFAULT_TZ } from './businessTimeZone.js';

const TIMEOUT_MS = 10000;
const PLAN_LABEL = { essentials: 'Essentials', growth: 'Growth', authority: 'Authority' };

/** "4 days" / "5 hours" / "40 minutes". PURE. */
export function howLong(msSpan) {
  const m = Math.max(0, Math.floor(Number(msSpan) / 60000));
  if (m >= 2880) return `${Math.floor(m / 1440)} days`;
  if (m >= 1440) return '1 day';
  if (m >= 120) return `${Math.floor(m / 60)} hours`;
  if (m >= 60) return '1 hour';
  return `${m} minutes`;
}

/**
 * When a step started, for the OWNER's eyes (the ticket body is theirs to read on
 * Consulting > Requests): "Nov 17, 2026, 1:37 PM CST" on the business's own clock.
 * Never the raw ISO instant (D-COLD-TICKET-RAW-TIME, found clicking 19 Nov 2026).
 * A missing or nonsense zone falls back to the platform's last-resort clock. PURE.
 */
export function sinceForOwner(sinceMs, timeZone) {
  if (!Number.isFinite(sinceMs)) return 'unknown';
  let zone = DEFAULT_TZ;
  try { if (timeZone) { new Intl.DateTimeFormat('en-US', { timeZone }); zone = timeZone; } } catch { zone = DEFAULT_TZ; }
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: zone, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  }).formatToParts(new Date(sinceMs)).map((x) => [x.type, x.value]));
  return `${p.month} ${p.day}, ${p.year}, ${p.hour}:${p.minute} ${p.dayPeriod} ${p.timeZoneName}`;
}

/** What staff do next for a row stuck on `step`. PURE. */
export function staffNextStep(row, step) {
  const n = mailboxCountFor(row?.plan_key) || 0;
  if (step === 3) {
    return `Turn email on for ${row.domain} in ${IA_BRAND.platformShortName}'s Hostinger account (claim the free email, or Starter with ${n} mailbox${n === 1 ? '' : 'es'}), create no mailboxes, then press Done, check now on Platform Admin > Mailboxes waiting.`;
  }
  if (step === 4) return `Look at the mailbox error below. If the mail order is out of seats, add ${n} in ${IA_BRAND.platformShortName}'s Hostinger account. Then press Done, check now on Platform Admin > Mailboxes waiting.`;
  if (step === 2) return `Look at the records error below and at ${row.domain}'s DNS zone in ${IA_BRAND.platformShortName}'s Hostinger account. The system tries again every 10 minutes; press Done, check now on Platform Admin > Mailboxes waiting to try at once.`;
  return `Look at the order for ${row.domain} in ${IA_BRAND.platformShortName}'s Hostinger account (Domains): the registration has not finished. The system checks every 10 minutes.`;
}

/**
 * The ticket for a row stuck on `step` since `sinceMs` (section 7's words). PURE.
 * @returns {{ title, body, staffNote, dedupeKey }}
 */
export function stuckTicket(row, step, { sinceMs, now = Date.now(), businessName = null, adminUrl = null, timeZone = null } = {}) {
  const n = mailboxCountFor(row?.plan_key) || 0;
  const span = howLong(now - sinceMs);
  const who = businessName || 'the business';
  const since = Number.isFinite(sinceMs) ? new Date(sinceMs).toISOString() : 'unknown';
  return {
    title: `Cold sender stuck: ${row.domain} (${who}): ${STEP_WORDS[step] || `step ${step}`}, ${span}`.slice(0, 255),
    body: [
      `Business: ${who}`,
      `Sending domain: ${row.domain}`,
      `Leads plan: ${PLAN_LABEL[String(row.plan_key || '').toLowerCase()] || row.plan_key || 'unknown'} (${n} sending mailbox${n === 1 ? '' : 'es'})`,
      `Step ${step} of 5: ${STEP_WORDS[step] || ''}`,
      `Waiting since: ${sinceForOwner(sinceMs, timeZone)} (${span})`,
      '',
      'Our team has this and is working on it. You do not need to do anything.',
    ].join('\n'),
    // Staff only (the internal note). The owner can open this ticket on Consulting > Requests
    // ("See the ticket" on the card), so what staff do in the mail host, where, and the vendor's
    // own words never go in the body.
    staffNote: [
      `What to do: ${staffNextStep(row, step)}`,
      adminUrl ? `Where: ${adminUrl}` : 'Where: Platform Admin > Mailboxes waiting',
      `Last error (the vendor's words): ${row.last_error || 'none'}`,
      `Hostinger step: ${HPANEL_EMAIL_STEP}`,
    ].join('\n'),
    dedupeKey: `cold-sender:${row.cold_sender_domain_id}:step${step}:${since}`,
  };
}

async function call(pathPart, body, { env = process.env, fetchImpl = fetch } = {}) {
  const base = lumenBase(env);
  const token = lumenEmailToken(env);
  if (!base || !token) return { ok: false, error: 'not_configured' };
  try {
    const res = await fetchImpl(`${base}/api/v1/internal${pathPart}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', 'x-internal-token': token },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await res.text().catch(() => '');
    let j = null;
    try { j = JSON.parse(text); } catch { j = null; }
    if (!res.ok) return { ok: false, status: res.status, error: j?.error || `lumen_http_${res.status}` };
    return { ok: true, data: j?.data || {} };
  } catch (err) {
    return { ok: false, error: err?.name === 'TimeoutError' ? 'timeout' : (err?.message || 'fetch_error') };
  }
}

/** The real seam the carry-on takes as `tickets`. */
export function makeColdSenderTickets(o = {}) {
  return {
    /** Open (once per dedupeKey). -> { ok, id } ; id only when LUMEN really saved it. */
    async open({ tenantId, title, body, staffNote, dedupeKey }) {
      const r = await call('/support-tickets', { tenantId, title, body, staffNote, dedupeKey, platform: 'spark', priority: 'high' }, o);
      const id = r.ok ? String(r.data?.ticket_id || '') : '';
      return id ? { ok: true, id } : { ok: false, error: r.error || 'no_ticket_id' };
    },
    /** A note, and the request set done. */
    async finish({ tenantId, id, note }) {
      return call(`/support-tickets/${encodeURIComponent(id)}/finish`, { tenantId, note }, o);
    },
    /** The one reminder about the confirmation click (step 5). */
    async remindOwner({ tenantId, to, domain, mailboxes }) {
      return call('/cold-sender/reply-reminder', { tenantId, to, domain, mailboxes }, o);
    },
  };
}

export default { makeColdSenderTickets, stuckTicket, staffNextStep, howLong, sinceForOwner };
