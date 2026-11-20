// lib/hosting/alerts.js — telling the owner and IA about a website problem
// (the site is down, it is back, a certificate or a domain is about to end).
//
// THE OUTBOX AND THE GATE. Every message is a row on the platform outbox
// (lib/notifyQueue.js, category owner_alerts). The drain (iadm-webhooks
// notification-processor) asks platform-api's ONE preference gate before it
// sends, so an owner who switched owner alerts off is not mailed, and a gate
// that cannot decide holds the row instead of sending it.
//
// ONCE PER STEP. Each message carries a permanent once: key (the site and the
// alert key), so a timer that rings twice, or two processes, cannot send the
// same warning twice; arion.site_hosting_alert's unique alert_key is the
// second lock.
//
// RECIPIENTS. The owner: core.tenants.primary_contact_email. IA: the address
// configured as HOSTING_ALERT_IA_EMAIL, else SITE_REQUEST_NOTIFY_EMAIL (the
// founder inbox this repo already uses). Never a literal address.

import { queueNotification } from '../notifyQueue.js';
import { BRAND, brandForKey, businessBrandKey } from '../brand.js';
import { businessTimeZone, dayWordsIn, momentWordsIn } from '../businessTimeZone.js';

export const ALERT_CATEGORY = 'owner_alerts';

export function iaRecipient(env = process.env) {
  return String(env.HOSTING_ALERT_IA_EMAIL || env.SITE_REQUEST_NOTIFY_EMAIL || '').trim() || null;
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// D-DATE-UTC-ARION-HOSTING (20 Nov 2026): the days and the time are the business's
// clock, not the server's UTC ("stopped answering at Fri, 20 Nov 2026 00:30:00 GMT"
// for a site that went down at 6:30 PM in Iowa).
function longDate(iso, tz) {
  return dayWordsIn(iso, tz) || 'soon';
}

/**
 * The words of one alert. Pure. `audience` 'owner' or 'ia' (IA's copy names
 * the business, because IA's inbox serves every business).
 * @param {{kind:string, domain:string, businessName?:string, detail?:object}} a
 */
export function renderHostingAlert(a, audience = 'owner') {
  const domain = a.domain || 'your website';
  // The team that is told: the platform, in the business's own brand (IA or
  // IDA; defect 13 Nov 2026, it was "IA" from code on both). sendHostingAlert
  // passes it; the IA white label's name when it is not given.
  const team = a.teamName || BRAND.platformShortName;
  const who = audience === 'ia' && a.businessName ? ` (${a.businessName})` : '';
  const d = a.detail || {};
  let subject;
  let lines;
  switch (a.kind) {
    case 'site_down':
      subject = `${domain} is down`;
      lines = [
        `${domain}${who} stopped answering at ${d.since ? (momentWordsIn(d.since, a.timeZone) || 'the last check') : 'the last check'}.`,
        d.reason ? `What we saw: ${d.reason}.` : null,
        `We check again every few minutes and will tell you as soon as it is back. ${team} has been told as well.`,
      ];
      break;
    case 'site_up':
      subject = `${domain} is back up`;
      lines = [
        `${domain}${who} is answering again.`,
        d.downMinutes != null ? `It was down for about ${d.downMinutes} minute${d.downMinutes === 1 ? '' : 's'}.` : null,
      ];
      break;
    case 'cert_expiry':
      subject = d.step === 'expired' ? `The security certificate for ${domain} has ended` : `The security certificate for ${domain} ends in ${d.words}`;
      lines = [
        d.step === 'expired'
          ? `The certificate that keeps ${domain}${who} secure ended on ${longDate(d.endsAt, a.timeZone)}. Visitors now see a warning instead of your website.`
          : `The certificate that keeps ${domain}${who} secure ends on ${longDate(d.endsAt, a.timeZone)}. It normally renews by itself, and this one has not.`,
        `${team} has been told and is looking at it. You do not need to do anything unless we ask.`,
      ];
      break;
    case 'domain_renewal':
      subject = d.step === 'expired' ? `${domain} has expired` : `${domain} expires in ${d.words}`;
      lines = [
        d.step === 'expired'
          ? `The registration for ${domain}${who} ended on ${longDate(d.endsAt, a.timeZone)}. Your website and email on this domain stop working until it is renewed.`
          : `The registration for ${domain}${who} ends on ${longDate(d.endsAt, a.timeZone)} and it is not set to renew by itself.`,
        d.registrar ? `It is registered with ${d.registrar}. Renew it there, or ask ${team} to.` : `Renew it with the company it is registered with, or ask ${team} to.`,
        'If it does renew by itself, tell us on Hosting, Domain & DNS and these reminders stop.',
      ];
      break;
    default:
      throw new Error(`renderHostingAlert: unknown kind ${a.kind}`);
  }
  const body = lines.filter(Boolean);
  return {
    subject,
    html: body.map((l) => `<p>${esc(l)}</p>`).join(''),
    text: body.join('\n\n'),
  };
}

/**
 * Queue one alert to the owner and to IA. Never throws: a message that cannot
 * be queued is reported in the outcome, and the alert row records it.
 * @returns {Promise<{owner:string, ia:string}>}
 */
export async function sendHostingAlert({ pool, tenantId, siteId, alertKey, alert, ownerEmail, businessName, env = process.env, queue = queueNotification, log = () => {}, brandKeyOf = (tid) => businessBrandKey(async () => (await import('../../db/platformPool.js')).getPlatformPool(), tid), timeZoneOf = (tid) => businessTimeZone(pool, tid) }) {
  const out = { owner: 'no_recipient', ia: 'no_recipient' };
  let teamName = BRAND.platformShortName;
  try { teamName = brandForKey(await brandKeyOf(tenantId), env).platformShortName; } catch { /* the white label's name */ }
  let timeZone = null;
  try { timeZone = await timeZoneOf(tenantId); } catch { /* the last resort zone (never UTC) */ }
  // HOSTING_ALERTS_IA_ONLY=1 (Brandon, 22 Oct 2026): the first week after release, only IA
  // is told, so a false alarm never reaches a client; owners are switched on after that.
  const iaOnly = String(env.HOSTING_ALERTS_IA_ONLY || '') === '1';
  if (iaOnly) out.owner = 'held_ia_only';
  const targets = [
    ['owner', !iaOnly && ownerEmail ? String(ownerEmail).trim() : null],
    ['ia', iaRecipient(env)],
  ];
  for (const [audience, to] of targets) {
    if (!to) continue;
    const { subject, html, text } = renderHostingAlert({ ...alert, businessName, teamName, timeZone }, audience);
    try {
      const r = await queue({
        pool, tenantId, to, categoryKey: ALERT_CATEGORY, ruleKey: `arion_hosting_${alert.kind}`,
        subject, bodyHtml: html, bodyText: text,
        sourceProduct: 'arion', sourceEntityType: 'site', sourceEntityId: siteId,
        dedupeKey: `once:hosting:${String(siteId).toLowerCase()}:${alertKey}:${audience}`,
      });
      out[audience] = r.status;
    } catch (e) {
      out[audience] = 'queue_failed';
      log(`hosting alert ${alertKey} to ${audience} not queued: ${e.message}`);
    }
  }
  return out;
}
