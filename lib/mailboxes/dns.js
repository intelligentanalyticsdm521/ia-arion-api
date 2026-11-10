// lib/mailboxes/dns.js - the DNS a business domain needs for its mailboxes
// (MX, SPF, DKIM, DMARC), and the plan against what the zone holds today
// (PLAN_IDA_WORK_2026-11-10 item 7.7).
//
// THE VALUES are Hostinger's own, read from its help pages on 10 Nov 2026
// (all dateModified 2026-10-29):
//   MX     @  5 mx1.hostinger.com, 10 mx2.hostinger.com        (4407237-hostinger-email-mx-records)
//   SPF    @  v=spf1 include:_spf.mail.hostinger.com ~all       (1583673-what-is-the-spf-record-for-hostinger-email)
//          one SPF record only; another sender joins the same line
//   DKIM   CNAME hostingermail-a|b|c._domainkey -> hostingermail-a|b|c.dkim.mail.hostinger.com
//                                                              (4456413-what-are-the-dkim-records-for-hostinger-email)
//   DMARC  _dmarc  v=DMARC1; p=none; rua=mailto:...            (8671319-set-up-a-domain-for-hostinger-email-manually)
// They are the same values lib/coldSender.js dnsRecordsFor writes for cold
// sending domains; that function is the one list (reused here, not copied).
//
// SES (SPARK marketing from the same domain): its three DKIM CNAMEs come from
// LUMEN's sender-domain setup (lib/sesDomains.js) under SES's own selectors, so
// they never collide with Hostinger's. SES's own MAIL FROM passes SPF, and DMARC
// aligns through DKIM for both, so no SES include is added to SPF.
//
// NOTHING HERE WRITES. dnsPlan says what to add, what to change and what would
// take mail away from where it goes today (an MX elsewhere: never overwritten
// without the owner's OK). PURE.

import { dnsRecordsFor } from '../coldSender.js';

export const HOSTINGER_SPF_INCLUDE = 'include:_spf.mail.hostinger.com';

/** The records the business domain needs. `dmarcReportTo` = where DMARC reports go (optional). */
export function mailboxDnsRecords(domain, { dmarcReportTo = null } = {}) {
  return dnsRecordsFor(domain, { dmarcReportTo });
}

/** One SPF line with `include` added (kept once), or a new line. PURE. */
export function mergeSpf(existing, include = HOSTINGER_SPF_INCLUDE) {
  const cur = String(existing || '').trim();
  if (!/^v=spf1\b/i.test(cur)) return `v=spf1 ${include} ~all`;
  const parts = cur.split(/\s+/);
  if (parts.some((p) => p.toLowerCase() === include.toLowerCase())) return parts.join(' ');
  const allAt = parts.findIndex((p) => /^[~?+-]?all$/i.test(p));
  if (allAt === -1) return [...parts, include, '~all'].join(' ');
  return [...parts.slice(0, allAt), include, ...parts.slice(allAt)].join(' ');
}

const host = (v) => String(v || '').trim().toLowerCase().replace(/\.$/, '');
const nameOf = (r) => (String(r?.name || '@').trim() || '@').toLowerCase();

/** Hostinger's zone answer -> flat records { type, name, content }. PURE. */
export function flattenZone(zone) {
  const out = [];
  for (const rr of Array.isArray(zone) ? zone : (zone?.data || [])) {
    const recs = Array.isArray(rr?.records) ? rr.records : [{ content: rr?.content }];
    for (const r of recs) out.push({ type: String(rr?.type || '').toUpperCase(), name: nameOf(rr), content: String(r?.content ?? '') });
  }
  return out;
}

/**
 * What to do to the zone. `existing` = flat records (flattenZone).
 * @returns {{ add: object[], change: object[], ok: object[], conflicts: object[], ready: boolean }}
 */
export function dnsPlan(domain, existing, opts = {}) {
  const want = mailboxDnsRecords(domain, opts);
  const have = Array.isArray(existing) ? existing : [];
  const add = [];
  const change = [];
  const ok = [];
  const conflicts = [];

  // MX: ours present = ok; any other MX = mail goes elsewhere today.
  const mxHave = have.filter((r) => r.type === 'MX' && r.name === '@');
  const mxWant = want.filter((r) => r.type === 'MX');
  const ours = (c) => /mx[12]\.hostinger\.com/.test(host(c));
  const foreign = mxHave.filter((r) => !ours(r.content));
  if (foreign.length) {
    conflicts.push({
      type: 'MX', name: '@', current: foreign.map((r) => r.content),
      message: `Mail for ${domain} goes somewhere else today (${foreign.map((r) => host(String(r.content).split(/\s+/).pop())).join(', ')}). Switching it to these mailboxes moves all of that mail here; nothing is changed until you say so.`,
    });
  }
  for (const w of mxWant) {
    const target = host(String(w.content).split(/\s+/).pop());
    if (mxHave.some((r) => host(String(r.content).split(/\s+/).pop()) === target)) ok.push(w);
    else if (!foreign.length) add.push(w);
  }

  // SPF: one line; merged when another exists.
  const spfHave = have.filter((r) => r.type === 'TXT' && r.name === '@' && /^"?v=spf1\b/i.test(r.content.replace(/^"/, '')));
  const spfWant = want.find((r) => r.type === 'TXT' && r.name === '@');
  if (!spfHave.length) add.push(spfWant);
  else {
    const cur = spfHave[0].content.replace(/^"|"$/g, '');
    const merged = mergeSpf(cur);
    if (merged === cur) ok.push(spfWant);
    else change.push({ ...spfWant, content: merged, current: cur });
    if (spfHave.length > 1) conflicts.push({ type: 'TXT', name: '@', current: spfHave.map((r) => r.content), message: 'This domain has more than one SPF line; mail checks fail until there is one. They are merged into one.' });
  }

  // DKIM, autodiscover: CNAMEs by name.
  for (const w of want.filter((r) => r.type === 'CNAME')) {
    const h = have.find((r) => r.type === 'CNAME' && r.name === w.name.toLowerCase());
    if (!h) add.push(w);
    else if (host(h.content) === host(w.content)) ok.push(w);
    else conflicts.push({ type: 'CNAME', name: w.name, current: [h.content], message: `${w.name} points somewhere else today; it is left alone until you say so.` });
  }

  // DMARC: an existing policy is the owner's; ours only when there is none.
  const dmarcHave = have.find((r) => r.type === 'TXT' && r.name === '_dmarc');
  const dmarcWant = want.find((r) => r.type === 'TXT' && r.name === '_dmarc');
  if (dmarcHave) ok.push({ ...dmarcWant, content: dmarcHave.content, kept: true });
  else add.push(dmarcWant);

  return { add, change, ok, conflicts, ready: add.length === 0 && change.length === 0 && conflicts.length === 0 };
}
