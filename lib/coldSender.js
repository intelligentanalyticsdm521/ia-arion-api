// lib/coldSender.js — a Lead Gen business's own cold-email sending domain and
// sending mailboxes, bought and set up on Hostinger by our software.
//
// Brandon, 27 Oct 2026 (final): Hostinger only. Renewal <= $19.99/yr (first year
// too); the cheapest qualifying wins; endings .com and .net only; never .top .xyz
// .icu .click .cfd .sbs .bond .online .site .buzz .shop .biz .info. SHORT names: the
// client's domain label with get/try/with or hq/team/mail, never a long business
// name. Mailboxes: Hostinger "Free Business Email" on the domain (100 mailboxes,
// free until the mail order's expires_at); Essentials 1, Growth 2, Authority 3; display name = the owner's name;
// replies forwarded to the client's real inbox. The software proposes the domain
// and buys it after the owner's ONE "OK" on screen, never silently. "Pick your own
// sending domain" ($5/mo add-on) searches the same way and buys the owner's pick.
// Rules: memory reference_cold_email_rules; scope
// SCOPE_LEADGEN_SENDING_DOMAINS_AND_MAILBOXES_2026-10-27.
//
//   candidateNames -> search (Hostinger availability) -> pick (catalog prices,
//   hard cap) -> buy (confirm === true only; the domain the owner OK'd, or
//   nothing) -> privacy + lock -> DNS -> forward the web address -> email
//   (the domain's free mail order) -> mailboxes + forwarders -> record.
//
// THE MAIL GAP (Hostinger OpenAPI 3.1.0, read 17 Nov 2026,
// https://developers.hostinger.com/openapi/openapi.json): the API CAN place an
// email order (POST /api/billing/v1/orders, catalog category EMAIL) but "This
// endpoint only places the order", and no /api/mail/v1 path attaches a domain
// to a mail order, claims a domain's free email or adds seats. So a bought
// domain stops at 'needs_mail_order' until a person turns email on for it in
// IA's Hostinger account (claim its free email, or Starter Business Email with
// one seat per mailbox); the next run makes the mailboxes. Nothing is faked.
// That wait is no longer silent (17 Nov 2026): the row shows on Platform Admin >
// Mailboxes waiting with "Done, check now", the owner's card says "Waiting on
// our team" with the time, and past one business day a support ticket opens
// (lib/coldSenderCarryOn.js, lib/coldSenderSteps.js).
//
// THE MAILBOX NAMES ARE THE OWNER'S (Brandon 17 Nov 2026, approving the
// automatic setup: "as long as you can keep it as the select the mailbox
// names"). A setup started by buying Leads (args.auto) registers the domain
// and writes its records, but makes NO mailbox until the owner has confirmed
// the names on the card (confirmMailboxNames; names_confirmed_at, migration
// 182). A setup started by the owner's "OK, set up" confirmed them there.
//
// A 'failed' row (set by the carry-on 14 days after its ticket opened, or by
// staff) is a LIVE row: it is read like any other and provisionColdSender
// refuses to buy a second domain while it exists.
//
// REPLY WATCH (28 Oct 2026, SCOPE_DEFAULT_COLD_LEAD_JOURNEY_2026-10-28 D4: "A
// reply stops the sequence"): each mailbox gets a SECOND forwarder (keep copy)
// to the business's watch address, coldreply+<token>@<inbound domain> (LUMEN
// mints it: src/lib/coldReplyWatch.js), so a lead's reply reaches LUMEN through
// the inbound mail door (iadm-webhooks shared/ses-inbound.js) and ends that
// lead's Lead Journey. New mailboxes get it from args.replyWatchTo; existing ones
// from addReplyWatch (POST /internal/cold-sender/reply-watch, a dry run unless
// confirm === true). Hostinger sends the destination ONE confirmation email;
// forwarding starts once someone clicks it (LUMEN keeps the link to show).
// The forwarder's id is kept in arion.cold_sender_mailbox.reply_watch_forwarder_id
// (migration 176); before 176 the mailbox is still made and nothing is kept.
// The address itself is kept on the domain row (reply_watch_to, migration 176)
// at the purchase and at a confirmed addReplyWatch, so the mailboxes the
// carry-on job makes LATER (lib/coldSenderCarryOn.js: a payment still
// processing, a mail order not claimed yet) get the forwarder too (17 Nov 2026).
//
// PASSWORDS are kept in the row encrypted (AES-256-GCM, "v1:<iv>:<tag>:<data>"
// base64) with COLD_SENDER_MAILBOX_KEY (32 bytes, base64; a Key Vault reference
// on arion-api and the webhooks app). Both apps are Key Vault "Secrets User"
// (read only), so a secret per mailbox could not be written.
//
// `deps` are the seams the tests mock: { hostinger, store, env, log }.

import crypto from 'node:crypto';
import { IA_BRAND } from './brand.js';

export const CAP_CENTS = 1999;                          // $19.99/yr, first year AND renewal
export const COLD_TLDS = Object.freeze(['com', 'net']);
export const BLOCKED_TLDS = Object.freeze(['top', 'xyz', 'icu', 'click', 'cfd', 'sbs', 'bond', 'online', 'site', 'buzz', 'shop', 'biz', 'info']);
export const PREFIXES = Object.freeze(['get', 'try', 'with']);
export const SUFFIXES = Object.freeze(['hq', 'team', 'mail']);
export const MAX_LABEL = 30;
export const MAILBOXES_BY_PLAN = Object.freeze({ essentials: 1, growth: 2, authority: 3 });
export const DAILY_CAP = 50;
export const FREE_MAILBOXES = 100;                     // Hostinger Free Business Email seats per domain
export const RAMP_START = 20;
export const RAMP_STEP = 5;
export const HOSTINGER_MAIL = Object.freeze({ smtpHost: 'smtp.hostinger.com', smtpPort: 465, imapHost: 'imap.hostinger.com', imapPort: 993 });
// What IA staff do in Hostinger for a domain waiting for email. Written from
// Hostinger's current guide (hostinger.com/support/1583217, modified 2 Nov 2026:
// "You can claim a free email for any domain you own"), never from memory.
// (The Hostinger account is the agency's own; its short name comes from the brand file.)
export const HPANEL_EMAIL_STEP = `claim the domain's free email in ${IA_BRAND.platformShortName}'s Hostinger account (or Starter Business Email with one seat per mailbox), and create no mailboxes`;
export {
  stepsOf, currentStep, namesPending, plannedLocalParts, limitAt, addBusinessHours, ticketRef,
  STEP_WORDS, STEP_KEYS, MACHINE_LIMIT_MS, OWNER_REMINDER_MS, STOP_AFTER_TICKET_MS,
} from './coldSenderSteps.js';

const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** "https://www.Acme-Plumbing.com/x" -> "acme-plumbing". PURE. */
export function baseLabel(businessDomain) {
  let d = String(businessDomain || '').trim().toLowerCase();
  d = d.replace(/^[a-z]+:\/\//, '').split('/')[0].split('?')[0].split(':')[0].replace(/^www\./, '');
  if (!d.includes('.')) return LABEL_RE.test(d) ? d : '';
  const parts = d.split('.');
  // acme.co.uk -> acme; acme.com -> acme
  const sld = parts.length >= 3 && parts[parts.length - 2].length <= 3 ? parts[parts.length - 3] : parts[parts.length - 2];
  return LABEL_RE.test(sld) ? sld : '';
}

/** The TLD of a domain, without the dot. PURE. */
export function tldOf(domain) {
  const d = String(domain || '').toLowerCase();
  return d.slice(d.lastIndexOf('.') + 1);
}

/** A domain we may buy for cold email: an allowed ending, never a blocked one. PURE. */
export function allowedEnding(domain) {
  const t = tldOf(domain);
  return COLD_TLDS.includes(t) && !BLOCKED_TLDS.includes(t);
}

/**
 * SHORT variations of the client's own domain label (Brandon: "search a few
 * variations of their current domain"): get/try/with before it, hq/team/mail
 * after it, at most MAX_LABEL characters. Never built from the business name
 * (no "intelligentanalyticsanddatamanagementhq"). The client's own domain is
 * never one of them. PURE.
 * @returns {string[]} labels without TLD
 */
export function candidateNames({ businessDomain } = {}) {
  const root = baseLabel(businessDomain);
  if (!root) return [];
  // Their own name first (Brandon 28 Oct 2026: "just use their business domain
  // with .net if we can instead of getbusinessname.net"): acme.com's business
  // gets acme.net when it is free (the availability check never offers their
  // own acme.com back). The short variations follow.
  const out = [root];
  for (const p of PREFIXES) out.push(p + root);
  for (const s of SUFFIXES) out.push(root + s);
  return out.filter((l) => LABEL_RE.test(l) && l.length <= MAX_LABEL);
}

/** The owner's own search ("Pick your own sending domain"): their word as typed, then the same short variations. PURE. */
export function ownSearchNames(query) {
  const raw = String(query || '').trim().toLowerCase();
  const label = raw.includes('.') ? baseLabel(raw) : raw.replace(/[^a-z0-9-]/g, '');
  if (!LABEL_RE.test(label) || label.length > MAX_LABEL) return [];
  return [label, ...candidateNames({ businessDomain: label })].filter((l, i, a) => a.indexOf(l) === i);
}

/**
 * The 1-year registration prices per TLD from the Hostinger catalog. PURE.
 * Catalog item "hostingercom-domain-com" has prices; the 1-year one is
 * { id, first_period_price, price } in cents (price = what it renews at).
 * @returns {Record<string, {itemId: string, firstCents: number, renewCents: number}>}
 */
export function priceTable(catalogItems, tlds = COLD_TLDS) {
  const out = {};
  for (const item of Array.isArray(catalogItems) ? catalogItems : []) {
    const m = /^hostingercom-domain-([a-z]+)$/.exec(String(item?.id || ''));
    if (!m || !tlds.includes(m[1])) continue;
    const p = (item.prices || []).find((x) => Number(x.period) === 1 && x.period_unit === 'year');
    if (!p) continue;
    const firstCents = Number(p.first_period_price);
    const renewCents = Number(p.price);
    if (!Number.isFinite(firstCents) || !Number.isFinite(renewCents)) continue;
    out[m[1]] = { itemId: p.id, firstCents, renewCents };
  }
  return out;
}

/**
 * The cheapest qualifying domain (Brandon: "purchase the absolute cheapest
 * domain on the list"; renewal <= $19.99, first year too). Cheapest = what it
 * costs every year after (the renewal), then the first year, then the
 * candidate order. (`usReady` stays for a .us ending, which COLD_TLDS no longer
 * lists: .com and .net only, Brandon 27 Oct 2026.) PURE.
 * @returns {{ pick, considered, overCap, skipped }}
 */
export function pickCheapest(availability, prices, { capCents = CAP_CENTS, order = [], usReady = false } = {}) {
  const considered = [];
  const overCap = [];
  const skipped = [];
  // Preference is the NAME (their own label first, then the variations), then
  // the price: acme.net before getacme.net, and within one name the cheaper
  // ending (Brandon 28 Oct 2026).
  const labelOf = (d) => String(d).slice(0, String(d).lastIndexOf('.'));
  const labels = [];
  for (const d of order) { const l = labelOf(d); if (!labels.includes(l)) labels.push(l); }
  const rank = (d) => { const i = labels.indexOf(labelOf(d)); return i < 0 ? 1e6 : i; };
  for (const a of availability || []) {
    if (!a || a.is_available !== true || a.is_alternative === true) continue;
    const domain = String(a.domain || '').toLowerCase();
    if (!allowedEnding(domain)) continue;
    const tld = tldOf(domain);
    const p = prices[tld];
    if (!p) continue;
    const row = { domain, tld, itemId: p.itemId, firstCents: p.firstCents, renewCents: p.renewCents };
    if (p.firstCents > capCents || p.renewCents > capCents) { overCap.push(row); continue; }
    if (tld === 'us' && !usReady) { skipped.push({ ...row, reason: 'A .us domain needs the US-presence answers the registry asks for (COLD_SENDER_US_DETAILS); not set.' }); continue; }
    considered.push(row);
  }
  const byPrice = (x, y) => rank(x.domain) - rank(y.domain) || x.renewCents - y.renewCents || x.firstCents - y.firstCents;
  considered.sort(byPrice);
  overCap.sort(byPrice);
  return { pick: considered[0] || null, considered, overCap, skipped };
}

/** Mailboxes for a Lead Gen plan; anything else is refused (null). PURE. */
export function mailboxCountFor(plan) {
  return MAILBOXES_BY_PLAN[String(plan || '').toLowerCase()] || null;
}

/** The owner's name split for mailbox names: "Brandon Sheriff" -> { first, last }. PURE. */
export function splitName(fullName) {
  const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
  return { first: parts[0] || '', last: parts.length > 1 ? parts[parts.length - 1] : '' };
}

/**
 * The sending mailbox names: the owner's name reads like a person, which is how
 * a cold email should read. Without a name: hello, team, info. PURE.
 */
export function mailboxLocalParts(count, { firstName, lastName } = {}) {
  const f = String(firstName || '').toLowerCase().replace(/[^a-z]/g, '');
  const l = String(lastName || '').toLowerCase().replace(/[^a-z]/g, '');
  const named = f ? [f, l ? `${f}.${l}` : `${f}.team`, l ? `${f[0]}${l}` : `hello.${f}`] : [];
  const out = [];
  for (const x of [...named, 'hello', 'team', 'info']) if (x && !out.includes(x)) out.push(x);
  return out.slice(0, count);
}

/**
 * The mailbox names the owner typed (Brandon 28 Oct 2026: "we suggest the names
 * of the mailbox but then allow them to customize it"): lower case letters,
 * numbers, dots, dashes and underscores, 1-40 characters, no repeats, exactly
 * `count` of them. Anything else: null (the suggested names are used). PURE.
 */
export function cleanMailboxNames(names, count) {
  if (!Array.isArray(names) || names.length !== count) return null;
  const out = [];
  for (const n of names) {
    const l = String(n || '').trim().toLowerCase();
    if (!/^[a-z0-9](?:[a-z0-9._-]{0,38}[a-z0-9])?$/.test(l) || /\.\./.test(l) || out.includes(l)) return null;
    out.push(l);
  }
  return out;
}

/**
 * Hostinger Email DNS for a domain we hold, as lib/hostinger.js createDnsRecords
 * takes them (the same values Rolling In It's zone carries). DMARC starts at
 * p=none: report only while a new domain warms up. PURE.
 */
export function dnsRecordsFor(domain, { dmarcReportTo = null } = {}) {
  const dmarc = `v=DMARC1; p=none${dmarcReportTo ? `; rua=mailto:${dmarcReportTo}` : ''}`;
  return [
    { type: 'MX', name: '@', content: '5 mx1.hostinger.com.', ttl: 14400 },
    { type: 'MX', name: '@', content: '10 mx2.hostinger.com.', ttl: 14400 },
    { type: 'TXT', name: '@', content: 'v=spf1 include:_spf.mail.hostinger.com ~all', ttl: 3600 },
    { type: 'CNAME', name: 'hostingermail-a._domainkey', content: 'hostingermail-a.dkim.mail.hostinger.com.', ttl: 300 },
    { type: 'CNAME', name: 'hostingermail-b._domainkey', content: 'hostingermail-b.dkim.mail.hostinger.com.', ttl: 300 },
    { type: 'CNAME', name: 'hostingermail-c._domainkey', content: 'hostingermail-c.dkim.mail.hostinger.com.', ttl: 300 },
    { type: 'TXT', name: '_dmarc', content: dmarc, ttl: 3600 },
    { type: 'CNAME', name: 'autodiscover', content: 'autodiscover.mail.hostinger.com.', ttl: 300 },
    { type: 'CNAME', name: 'autoconfig', content: 'autoconfig.mail.hostinger.com.', ttl: 300 },
  ];
}

/**
 * Today's cold-send cap for one mailbox (the rules): a NEW domain's mailbox
 * sends 20 on its first sending day and 5 more each sending day after, to 50;
 * an existing in-use mailbox starts at 50. `sendingDaysBefore` = days it has
 * already sent on. PURE. (The webhooks app's mailbox sender carries the same rule.)
 */
export function dailyCapFor({ isNew = true, sendingDaysBefore = 0, cap = DAILY_CAP } = {}) {
  if (!isNew) return cap;
  return Math.min(cap, RAMP_START + RAMP_STEP * Math.max(0, Math.floor(Number(sendingDaysBefore) || 0)));
}

/**
 * One sending mailbox today, from its row (store.listMailboxes: daily_cap,
 * sent_today, days_before = days it already sent on before today, status):
 * today's cap (the ramp: 20 on its first sending day, +5 each sending day, to
 * its daily_cap of at most 50), sent so far today, what is left, and which
 * sending day this is. A paused or retired mailbox has nothing left. PURE.
 * (The webhooks app's cold-mailbox sender carries the same rule.)
 */
export function mailboxToday(m = {}) {
  const ceiling = Math.min(DAILY_CAP, Math.max(1, Number(m.daily_cap) || DAILY_CAP));
  const daysBefore = Math.max(0, Math.floor(Number(m.days_before) || 0));
  const capToday = Math.min(ceiling, dailyCapFor({ isNew: true, sendingDaysBefore: daysBefore }));
  const sentToday = Math.max(0, Math.floor(Number(m.sent_today) || 0));
  const active = (m.status || 'active') === 'active';
  return {
    cap_today: capToday,
    sent_today: sentToday,
    left_today: active ? Math.max(0, capToday - sentToday) : 0,
    sending_day: daysBefore + 1,
    ramping: capToday < ceiling,
    daily_cap: ceiling,
  };
}

/** The sends a business's mailboxes have left today (the journeys' per-run limit). PURE. */
export function sendCapacity(mailboxes) {
  return (Array.isArray(mailboxes) ? mailboxes : []).reduce((n, m) => n + mailboxToday(m).left_today, 0);
}

/** A mailbox password Hostinger accepts (upper, lower, digit, special; 8-50). */
export function makePassword() {
  const raw = crypto.randomBytes(18).toString('base64').replace(/[^A-Za-z0-9]/g, '');
  return `Cs${raw.slice(0, 18)}7!q`;
}

function mailboxKey(env) {
  const raw = String(env?.COLD_SENDER_MAILBOX_KEY || '').trim();
  if (!raw || raw.startsWith('@Microsoft.KeyVault')) return null;
  const key = Buffer.from(raw, 'base64');
  return key.length === 32 ? key : null;
}

/** Is the mailbox password key set (32 bytes, base64)? */
export function mailboxKeyReady(env = process.env) { return !!mailboxKey(env); }

/** "v1:<iv>:<tag>:<data>" (base64 parts), AES-256-GCM. Throws without the key. */
export function encryptPassword(plain, env = process.env) {
  const key = mailboxKey(env);
  if (!key) throw new Error('COLD_SENDER_MAILBOX_KEY is not set (32 bytes, base64)');
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return `v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${data.toString('base64')}`;
}

/** The inverse of encryptPassword. */
export function decryptPassword(enc, env = process.env) {
  const key = mailboxKey(env);
  if (!key) throw new Error('COLD_SENDER_MAILBOX_KEY is not set (32 bytes, base64)');
  const [v, iv, tag, data] = String(enc || '').split(':');
  if (v !== 'v1' || !iv || !tag || !data) throw new Error('not a v1 mailbox password');
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
}

const dollars = (c) => `$${(c / 100).toFixed(2)}`;

function usDetails(env) {
  try {
    const v = JSON.parse(String(env?.COLD_SENDER_US_DETAILS || ''));
    return v && typeof v === 'object' ? v : null;
  } catch { return null; }
}

async function readPrices(hostinger) {
  const catalog = [];
  for (const tld of COLD_TLDS) {
    const items = await hostinger.getCatalog({ category: 'DOMAIN', name: `.${tld.toUpperCase()}*` });
    if (Array.isArray(items)) catalog.push(...items);
  }
  return priceTable(catalog);
}

async function availabilityFor(labels, hostinger, own) {
  const availability = [];
  for (const label of labels) {
    const rows = await hostinger.checkDomainAvailability(label, [...COLD_TLDS]);
    if (!rows) return null;
    for (const r of rows) if (String(r.domain || '').toLowerCase() !== own) availability.push(r);
  }
  return availability;
}

/**
 * Search, pick and price. Buys nothing. `query` = the owner's own search
 * (the add-on); otherwise the variations of their domain.
 */
export async function searchColdDomain({ businessDomain, query = null, capCents = CAP_CENTS }, { hostinger, env = process.env }) {
  const labels = query ? ownSearchNames(query) : candidateNames({ businessDomain });
  if (labels.length === 0) {
    return { ok: false, error: 'no_candidates', message: query ? 'Type a name of letters, numbers or dashes (30 at most).' : 'No domain to build sending domains from: the business website domain is needed.' };
  }
  const own = String(businessDomain || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];
  const availability = await availabilityFor(labels, hostinger, own);
  if (!availability) return { ok: false, error: 'availability_failed', message: 'Hostinger did not answer the availability check. Try again in a minute.' };
  const prices = await readPrices(hostinger);
  if (!Object.keys(prices).length) return { ok: false, error: 'no_prices', message: 'Hostinger did not return its domain prices. Try again in a minute.' };
  const order = availability.map((a) => String(a.domain || '').toLowerCase());
  const picked = pickCheapest(availability, prices, { capCents, order, usReady: !!usDetails(env) });
  let message;
  if (picked.pick) {
    message = `${picked.pick.domain}: ${dollars(picked.pick.firstCents)} the first year, then ${dollars(picked.pick.renewCents)} a year.`;
  } else if (picked.overCap.length) {
    message = `Nothing to buy: every available name is over ${dollars(capCents)} a year.`;
  } else {
    message = 'Nothing to buy: none of these names is available as .com or .net.';
  }
  return { ok: true, labels, availability, prices, ...picked, message };
}

/** The proposal shape the Portal shows. */
function proposalOf(pick) {
  return pick ? { domain: pick.domain, first_year_cents: pick.firstCents, renewal_cents: pick.renewCents } : null;
}

/**
 * The whole job for one business. Dry run unless `confirm === true`.
 *
 * @param {object} args
 * @param {string} args.tenantId
 * @param {'essentials'|'growth'|'authority'} args.plan
 * @param {string} args.businessDomain   their current domain (searched for variations; never bought, never sent from)
 * @param {string} [args.ownerName]      the mailboxes' display name and names ("Brandon Sheriff")
 * @param {string} [args.replyTo]        the client's real inbox: replies are forwarded there
 * @param {string} [args.replyWatchTo]   the reply watch address (coldreply+<token>@...): a second forwarder, so a reply stops the journey
 * @param {string} [args.forwardTo]      the business's website: the cold domain's web address goes there
 * @param {string} [args.expectDomain]   the domain the owner OK'd on screen: with confirm, only THAT one is bought
 * @param {string} [args.chosenDomain]   "Pick your own sending domain": the owner's pick (checked like any other)
 * @param {string} [args.dmarcReportTo]
 * @param {string} [args.postalAddress]  the business's postal address, on every cold email (CAN-SPAM)
 * @param {boolean} [args.confirm]       true = buy and set up; anything else = dry run
 * @param {number} [args.whoisProfileId] the WHOIS owner profile (default: COLD_SENDER_WHOIS_PROFILE_ID, else the account's organization profile)
 * @param {object} deps  { hostinger, store, env, log }
 */
export async function provisionColdSender(args, deps) {
  const { tenantId, plan } = args || {};
  const { hostinger, store } = deps;
  const env = deps.env || process.env;
  const log = deps.log || (() => {});
  if (!/^[0-9a-f-]{36}$/i.test(String(tenantId || ''))) return { ok: false, error: 'bad_tenant', message: 'tenantId must be a business id.' };
  const mailboxCount = mailboxCountFor(plan);
  if (!mailboxCount) return { ok: false, error: 'bad_plan', message: 'plan must be essentials, growth or authority.' };
  const dryRun = args.confirm !== true;

  const existing = store ? await store.findDomain(tenantId) : null;
  // A stopped setup is a person's to sort out: never a second domain (17 Nov 2026).
  if (existing && existing.status === 'failed') {
    return { ok: false, error: 'setup_stopped', dryRun, domain: existing.domain, status: 'failed', message: `${existing.domain} was stopped and our team has it. Nothing was bought.` };
  }
  if (existing && existing.status === 'active') {
    const mailboxes = await store.listMailboxes(existing.cold_sender_domain_id);
    return { ok: true, dryRun, already: true, domain: existing.domain, status: existing.status, mailboxes, message: `${existing.domain} is already set up.` };
  }

  // Search + pick (only when nothing has been bought yet).
  let pick = null;
  let search = null;
  if (!existing) {
    if (args.chosenDomain) {
      const chosen = String(args.chosenDomain).toLowerCase().trim();
      if (!allowedEnding(chosen)) return { ok: false, error: 'ending_not_allowed', message: 'Sending domains end in .com or .net.' };
      search = await searchColdDomain({ businessDomain: args.businessDomain, query: chosen }, { hostinger, env });
      if (!search.ok) return search;
      pick = search.considered.find((c) => c.domain === chosen) || null;
      if (!pick) {
        const over = search.overCap.find((c) => c.domain === chosen);
        return { ok: false, error: over ? 'over_cap' : 'not_available', dryRun, message: over ? `${chosen} is over ${dollars(CAP_CENTS)} a year.` : `${chosen} is not available.`, ...summary(search) };
      }
    } else {
      search = await searchColdDomain(args, { hostinger, env });
      if (!search.ok) return search;
      pick = search.pick;
      if (!pick) return { ok: false, error: 'nothing_under_cap', dryRun, ...summary(search), message: search.message };
    }
  }

  const domain = existing ? existing.domain : pick.domain;
  const { first, last } = splitName(args.ownerName);
  const chosenNames = cleanMailboxNames(args.mailboxNames, mailboxCount);
  if (args.mailboxNames && !chosenNames) {
    return { ok: false, error: 'bad_mailbox_names', message: `Mailbox names are letters, numbers, dots or dashes (40 at most), ${mailboxCount} of them, each different.` };
  }
  const localParts = chosenNames || mailboxLocalParts(mailboxCount, { firstName: first, lastName: last });
  const plannedMailboxes = localParts.map((l) => `${l}@${domain}`);

  if (dryRun) {
    const freeEmail = await freeEmailOffer(hostinger, existing);
    return {
      freeEmail,
      ok: true,
      dryRun: true,
      domain,
      status: existing ? existing.status : null,
      proposal: proposalOf(pick),
      pick,
      ...(search ? summary(search) : {}),
      firstYearCents: pick ? pick.firstCents : null,
      renewalCents: pick ? pick.renewCents : null,
      mailboxes: plannedMailboxes,
      displayName: args.ownerName || null,
      replyTo: args.replyTo || null,
      dns: dnsRecordsFor(domain, { dmarcReportTo: args.dmarcReportTo }),
      message: (search ? search.message + ' ' : `${domain} (${existing.status}). `) + 'Nothing bought.',
    };
  }

  // ── Buy (once; only the domain the owner OK'd) ────────────────────────────
  let row = existing;
  if (!row) {
    if (args.expectDomain && String(args.expectDomain).toLowerCase() !== domain) {
      return { ok: false, error: 'pick_changed', proposal: proposalOf(pick), message: `${String(args.expectDomain).toLowerCase()} is no longer the cheapest available; the new pick is ${domain} (${dollars(pick.firstCents)} the first year, then ${dollars(pick.renewCents)} a year). Nothing was bought.` };
    }
    if (pick.firstCents > CAP_CENTS || pick.renewCents > CAP_CENTS) {
      return { ok: false, error: 'over_cap', message: `${domain} is over ${dollars(CAP_CENTS)} a year; not bought.` };
    }
    if (!mailboxKeyReady(env)) {
      return { ok: false, error: 'not_configured', message: 'COLD_SENDER_MAILBOX_KEY is not set on arion-api, so mailbox passwords could not be kept. Nothing was bought.' };
    }
    const whoisProfileId = await resolveWhoisProfile(args, hostinger, env);
    if (!whoisProfileId) return { ok: false, error: 'no_whois_profile', message: 'No WHOIS owner profile for .com/.net on the Hostinger account: set COLD_SENDER_WHOIS_PROFILE_ID or add one in hPanel.' };
    // NEVER TWICE (17 Nov 2026): the row is written BEFORE the purchase. The
    // database allows one live row per business (UX_arion_csd_tenant_live,
    // migration 182), so of two runs at once (the owner's OK and the Leads
    // trigger, two instances) only one gets a row, and only that one buys. A
    // refused purchase takes its row away again.
    let reserved;
    try {
      reserved = await store.insertDomain({
        tenantId, domain, businessDomain: args.businessDomain || null, planKey: String(plan).toLowerCase(), status: 'payment_pending',
        catalogItemId: pick.itemId, firstYearCents: pick.firstCents, renewalCents: pick.renewCents,
        orderId: null, subscriptionId: null,
        whoisProfileId, ownerName: args.ownerName || null, replyTo: args.replyTo || null, chosenByOwner: !!args.chosenDomain,
        postalAddress: args.postalAddress || null, mailboxNames: args.auto === true ? null : chosenNames, replyWatchTo: replyWatchAddress(args.replyWatchTo),
        // An automatic setup (Leads bought) waits for the owner's names; an OK on the card confirmed them.
        autoSetup: args.auto === true, namesConfirmed: args.auto !== true, registered: false,
      });
    } catch (e) {
      if (isDuplicateRow(e)) {
        return { ok: false, error: 'already_started', domain, message: 'A sending domain is already being set up for this business. Nothing was bought.' };
      }
      throw e;
    }
    if (!reserved) return { ok: false, error: 'already_started', domain, message: 'A sending domain is already being set up for this business. Nothing was bought.' };
    let bought;
    try {
      bought = await hostinger.purchaseDomain({
        domain, itemId: pick.itemId, whoisOwnerId: whoisProfileId,
        ...(pick.tld === 'us' ? { additionalDetails: usDetails(env) } : {}),
      });
    } catch (e) {
      bought = { ok: false, error: e?.message || 'no answer' };
    }
    if (!bought || !bought.ok) {
      if (typeof store.releaseDomain === 'function') await store.releaseDomain(reserved.cold_sender_domain_id).catch(() => null);
      return { ok: false, error: 'purchase_failed', domain, message: `Hostinger refused the purchase of ${domain}: ${bought?.error || 'no answer'}. Nothing was bought.` };
    }
    const status = bought.data?.status === 'completed' ? 'purchased' : 'payment_pending';
    row = (await store.updateDomain(reserved.cold_sender_domain_id, {
      ...(status === 'purchased' ? { status, registeredAt: true, stepStarted: true } : {}),
      orderId: bought.data?.id != null ? String(bought.data.id) : null, subscriptionId: bought.data?.subscription_id || null,
    })) || reserved;
    log(`[coldSender] bought ${domain} for ${tenantId}: ${status}`);
    if (status === 'payment_pending') {
      return { ok: true, dryRun: false, domain, status, message: `${domain}: Hostinger is still processing the payment; the domain is not registered yet. It carries on by itself on the next run.` };
    }
    await hostinger.enablePrivacyProtection(domain).catch(() => null);
    await hostinger.enableDomainLock(domain).catch(() => null);
  }

  // 17 Nov 2026: the reply watch address is kept on the row (guarded), so a later carry-on run makes the forwarder.
  const watchArg = replyWatchAddress(args.replyWatchTo);
  if (existing && watchArg && existing.reply_watch_to !== watchArg && typeof store.setReplyWatchTo === 'function') {
    await store.setReplyWatchTo(row.cold_sender_domain_id, watchArg).catch(() => null);
  }

  // A payment that was still processing: carry on only once the domain is ours.
  if (row.status === 'payment_pending') {
    const info = await hostinger.getDomainInfo(domain).catch(() => null);
    const live = String(info?.status || info?.data?.status || '').toLowerCase();
    if (live !== 'active') {
      return { ok: true, dryRun: false, domain, status: 'payment_pending', message: `${domain}: the Hostinger payment is still processing (domain status "${live || 'unknown'}").` };
    }
    await hostinger.enablePrivacyProtection(domain).catch(() => null);
    await hostinger.enableDomainLock(domain).catch(() => null);
    row = await store.updateDomain(row.cold_sender_domain_id, { status: 'purchased', registeredAt: true, stepStarted: true });
  }

  // ── DNS + web address ─────────────────────────────────────────────────────
  if (row.status === 'purchased') {
    const dns = await hostinger.createDnsRecords(domain, dnsRecordsFor(domain, { dmarcReportTo: args.dmarcReportTo }), true);
    if (!dns || !dns.ok) {
      await store.updateDomain(row.cold_sender_domain_id, { lastError: `DNS: ${dns?.error || 'no answer'}` });
      return { ok: false, error: 'dns_failed', domain, message: `${domain} is bought but its email records were not written: ${dns?.error || 'no answer'}. It is tried again on the next run.` };
    }
    if (args.forwardTo) await hostinger.createDomainForwarding({ domain, redirectUrl: args.forwardTo }).catch(() => null);
    row = await store.updateDomain(row.cold_sender_domain_id, { status: 'dns_set', lastError: null, dnsSetAt: true, stepStarted: true });
  }

  // ── Email: the domain's Free Business Email order ─────────────────────────
  const orders = await hostinger.listMailOrders({ domain });
  const order = (orders || []).find((o) => String(o?.domain?.name || '').toLowerCase() === domain && o.status === 'active');
  if (!order) {
    const pending = (orders || []).some((o) => String(o?.domain?.name || '').toLowerCase() === domain);
    await store.updateDomain(row.cold_sender_domain_id, { status: 'needs_mail_order', lastError: pending ? 'Mail order waiting for setup in hPanel' : 'No mail order on the domain yet' });
    return {
      ok: false, error: 'needs_mail_order', domain, status: 'needs_mail_order',
      message: `${domain} is bought and its records are set. Email has to be turned on for it by a person (${HPANEL_EMAIL_STEP}); the Hostinger API cannot do that step. Then the ${mailboxCount} mailbox(es) are made on the next run.`,
    };
  }
  // Email is on for the domain: step 3 is done the first time the order is seen.
  if (String(row.mail_order_id || '') !== String(order.id)) {
    row = (await store.updateDomain(row.cold_sender_domain_id, { mailOrderId: order.id, lastError: null, mailOnAt: true, stepStarted: true })) || row;
  }

  // ── The owner's mailbox names (an automatic setup makes none until confirmed) ──
  if (row.auto_setup && !row.names_confirmed_at) {
    return {
      ok: true, dryRun: false, domain, status: row.status, needsNames: true,
      message: `${domain} is ready for its mailboxes. They are made as soon as the owner confirms the mailbox names on the card.`,
    };
  }

  // ── Mailboxes + forwarders ────────────────────────────────────────────────
  const owner = row.owner_name || args.ownerName || null;
  const replyTo = row.reply_to || args.replyTo || null;
  const names = splitName(owner);
  // The names the owner chose when it was bought (migration 107), else the suggested ones.
  let savedNames = null;
  try { savedNames = row.mailbox_names ? cleanMailboxNames(JSON.parse(row.mailbox_names), mailboxCount) : null; } catch { savedNames = null; }
  const parts = savedNames || mailboxLocalParts(mailboxCount, { firstName: names.first, lastName: names.last });
  const made = [];
  const have = new Set(((await store.listMailboxes(row.cold_sender_domain_id)) || []).map((m) => m.address));
  // A mailbox that is already in the order (hPanel's email setup can make a
  // first one; before 17 Nov 2026 that was a refusal every 10 minutes): it is
  // ADOPTED, only when its address is exactly a planned one: a new password is
  // set, kept encrypted, and it gets its forwarders like any other.
  let inOrder = null;
  if (typeof hostinger.listMailboxes === 'function' && typeof hostinger.changeMailboxPassword === 'function') {
    inOrder = await Promise.resolve(hostinger.listMailboxes(order.id)).catch(() => null);
  }
  const byAddress = new Map((Array.isArray(inOrder) ? inOrder : []).map((m) => [String(m?.address || '').toLowerCase(), m]));
  for (const local of parts) {
    const address = `${local}@${domain}`;
    if (have.has(address)) { made.push({ address, already: true }); continue; }
    const password = makePassword();
    const there = byAddress.get(address);
    let created;
    if (there && there.id) {
      const set = await hostinger.changeMailboxPassword(there.id, password);
      created = set && set.ok ? { ok: true, data: { id: there.id }, adopted: true } : { ok: false, error: `it exists and its password could not be set: ${set?.error || 'no answer'}` };
    } else {
      created = await hostinger.createMailbox({ orderId: order.id, localPart: local, password });
    }
    if (!created || !created.ok) {
      await store.updateDomain(row.cold_sender_domain_id, { mailOrderId: order.id, lastError: `Mailbox ${address}: ${created?.error || 'no answer'}` });
      return { ok: false, error: 'mailbox_failed', domain, made, message: `Hostinger refused the mailbox ${address}: ${created?.error || 'no answer'}. It is tried again on the next run.` };
    }
    let forwarderId = null;
    if (replyTo && created.data?.id) {
      const fw = await hostinger.createForwarder({ mailboxId: created.data.id, destination: replyTo, keepCopy: true }).catch(() => null);
      forwarderId = fw?.ok ? (fw.data?.id || null) : null;
    }
    // 28 Oct 2026: the reply watch, a second forwarder (keep copy) so a lead's reply stops their journey.
    let replyWatchForwarderId = null;
    const watchTo = watchArg || replyWatchAddress(row.reply_watch_to);
    if (watchTo && created.data?.id) {
      const fw = await hostinger.createForwarder({ mailboxId: created.data.id, destination: watchTo, keepCopy: true }).catch(() => null);
      replyWatchForwarderId = fw?.ok ? (fw.data?.id || null) : null;
    }
    await store.insertMailbox({
      coldSenderDomainId: row.cold_sender_domain_id, tenantId, address, displayName: owner,
      providerMailboxId: created.data?.id || null, passwordEnc: encryptPassword(password, env), forwarderId,
      // The owner has not clicked the confirmation email yet (step 5 of the card).
      ...(forwarderId ? { forwarderConfirmed: false } : {}),
      ...(replyWatchForwarderId ? { replyWatchForwarderId } : {}),
      ...HOSTINGER_MAIL, dailyCap: DAILY_CAP,
    });
    made.push({ address, ...(created.adopted ? { adopted: true } : {}) });
  }
  await store.updateDomain(row.cold_sender_domain_id, { status: 'active', mailOrderId: order.id, mailFreeUntil: freeUntilOf(order), lastError: null, activeAt: true, stepStarted: true, ...(replyTo ? { confirmationSent: true } : {}) });
  return {
    ok: true, dryRun: false, domain, status: 'active', mailboxes: made,
    message: `${domain} is ready: ${made.length} mailbox(es); each sends 20 on its first day, then 5 more a day up to ${DAILY_CAP}.${replyTo ? ` Replies come to ${replyTo} (Hostinger sends that inbox one confirmation email to click).` : ''}`,
  };
}

/**
 * The owner confirms the sending mailbox names on the card (Brandon 17 Nov
 * 2026: "keep it as the select the mailbox names"). Only while no mailbox has
 * been made; exactly the plan's count; the same rules as at "OK, set up".
 * Buys nothing and makes nothing: the next carry-on run makes the mailboxes.
 * @param {{ tenantId, mailboxNames }} args
 * @param {{ store }} deps
 */
export async function confirmMailboxNames(args, deps) {
  const { tenantId } = args || {};
  const { store } = deps;
  if (!/^[0-9a-f-]{36}$/i.test(String(tenantId || ''))) return { ok: false, error: 'bad_tenant', message: 'tenantId must be a business id.' };
  const row = await store.findDomain(tenantId);
  if (!row) return { ok: false, error: 'no_domain', message: 'This business has no sending domain yet.' };
  if (row.status === 'failed') return { ok: false, error: 'setup_stopped', message: `${row.domain} was stopped and our team has it.` };
  const made = (await store.listMailboxes(row.cold_sender_domain_id)) || [];
  if (row.status === 'active' || made.length) return { ok: false, error: 'mailboxes_made', message: 'Your sending mailboxes are already made, so their names can no longer be changed here.' };
  const count = mailboxCountFor(row.plan_key);
  const names = cleanMailboxNames(args.mailboxNames, count || 0);
  if (!names) return { ok: false, error: 'bad_mailbox_names', message: `Mailbox names are letters, numbers, dots or dashes (40 at most), ${count} of them, each different.` };
  await store.setMailboxNames(row.cold_sender_domain_id, names);
  return { ok: true, domain: row.domain, mailboxes: names.map((l) => `${l}@${row.domain}`), message: 'Saved. Your mailboxes are made with these names.' };
}

export const RESEND_EVERY_MS = 10 * 60 * 1000;

/**
 * Read which reply forwarders the owner has confirmed (Hostinger: "forwarding
 * becomes active only after it is confirmed") and keep it on each mailbox row.
 * Read only at Hostinger. Answers the forwarders it read, or null.
 */
export async function refreshForwarders(row, deps) {
  const { hostinger, store } = deps;
  if (!row?.mail_order_id || !row.reply_to || typeof hostinger?.listForwarders !== 'function') return null;
  const list = await Promise.resolve(hostinger.listForwarders(row.mail_order_id)).catch(() => null);
  if (!Array.isArray(list)) return null;
  const to = String(row.reply_to).toLowerCase();
  if (typeof store.setForwarderConfirmed === 'function') {
    for (const f of list) {
      if (String(f?.destination || '').toLowerCase() !== to || !f?.mailbox?.address) continue;
      await store.setForwarderConfirmed(row.cold_sender_domain_id, String(f.mailbox.address).toLowerCase(), f.is_confirmed === true).catch(() => null);
    }
  }
  return list;
}

/**
 * "Send them again": Hostinger re-sends the confirmation email for every reply
 * forwarder to the owner's inbox that is not confirmed yet. One press per 10
 * minutes per business (kept on the row, so a restart does not reset it).
 * Buys nothing, makes nothing.
 * @param {{ tenantId }} args
 * @param {{ hostinger, store, now }} deps
 */
export async function resendConfirmation(args, deps) {
  const { tenantId } = args || {};
  const { hostinger, store } = deps;
  const now = typeof deps.now === 'function' ? deps.now() : Date.now();
  if (!/^[0-9a-f-]{36}$/i.test(String(tenantId || ''))) return { ok: false, error: 'bad_tenant', message: 'tenantId must be a business id.' };
  const row = await store.findDomain(tenantId);
  if (!row || row.status !== 'active' || !row.reply_to) return { ok: false, error: 'nothing_to_send', message: 'There is no confirmation email to send.' };
  const last = row.confirmation_sent_at ? new Date(row.confirmation_sent_at).getTime() : NaN;
  if (Number.isFinite(last) && now - last < RESEND_EVERY_MS) {
    return { ok: false, error: 'too_soon', retry_after_s: Math.ceil((RESEND_EVERY_MS - (now - last)) / 1000), message: 'We just sent them. Try again in 10 minutes.' };
  }
  const list = await refreshForwarders(row, deps);
  if (!list) return { ok: false, error: 'unreadable', message: 'The mail host did not answer. Try again in a minute.' };
  const to = String(row.reply_to).toLowerCase();
  const owed = list.filter((f) => String(f?.destination || '').toLowerCase() === to && f.is_confirmed !== true && f.id);
  // 19 Nov 2026 (D-COLD-RESEND-SAYS-CLICKED-WHEN-MISSING): a mailbox the host lists NO forwarder to the owner's inbox
  // for (provisionColdSender swallows a refused createForwarder) is not "clicked": its forwarder is made now, which
  // sends its confirmation email. "Already clicked" only when every mailbox has a confirmed one.
  const covered = new Set(list.filter((f) => String(f?.destination || '').toLowerCase() === to).map((f) => String(f?.mailbox?.address || '').toLowerCase()));
  const mailboxes = (await Promise.resolve(store.listMailboxes(row.cold_sender_domain_id)).catch(() => null)) || [];
  const missing = mailboxes.filter((m) => m?.address && !covered.has(String(m.address).toLowerCase()));
  if (!owed.length && !missing.length) return { ok: true, sent: 0, confirmed: true, message: 'Every confirmation is already clicked.' };
  let sent = 0;
  for (const f of owed) {
    const r = await Promise.resolve(hostinger.resendForwarderConfirmation(f.id)).catch((e) => ({ ok: false, error: e?.message }));
    if (r?.ok) sent += 1;
  }
  const notMade = [];
  for (const m of missing) {
    const fw = m.provider_mailbox_id && typeof hostinger.createForwarder === 'function'
      ? await Promise.resolve(hostinger.createForwarder({ mailboxId: m.provider_mailbox_id, destination: row.reply_to, keepCopy: true })).catch((e) => ({ ok: false, error: e?.message }))
      : null;
    const id = fw?.ok ? (fw.data?.id || null) : null;
    if (!id) { notMade.push(m.address); continue; }
    if (typeof store.setForwarderId === 'function') await store.setForwarderId(row.cold_sender_domain_id, String(m.address).toLowerCase(), String(id)).catch(() => null);
    sent += 1;
  }
  if (!sent && notMade.length) {
    const names = notMade.map((a) => `${String(a).split('@')[0]}@`);
    const list2 = names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
    return { ok: false, error: 'forwarder_missing', message: `The mail host did not set up reply forwarding for ${list2}. Try again in a minute.` };
  }
  if (!sent) return { ok: false, error: 'resend_failed', message: 'The mail host did not send them. Try again in a minute.' };
  await store.updateDomain(row.cold_sender_domain_id, { confirmationSent: true });
  return { ok: true, sent, of: owed.length, to: row.reply_to, message: `Sent ${sent} confirmation email${sent === 1 ? '' : 's'} to ${row.reply_to}.` };
}

/** A reply watch address LUMEN minted: coldreply+<16-64 hex>@<domain>, lower case; anything else null. PURE. */
export function replyWatchAddress(v) {
  const a = String(v || '').trim().toLowerCase();
  return /^coldreply\+[0-9a-f]{16,64}@[a-z0-9.-]+\.[a-z]{2,}$/.test(a) ? a : null;
}

/**
 * The reply watch on a business's EXISTING mailboxes (28 Oct 2026): a second
 * forwarder (keep copy) to `destination` on each mailbox that has none. A dry
 * run (what it would add) unless confirm === true. Each mailbox answers
 * "on" (already there, or added now), "would_add" (dry run), "failed" (Hostinger
 * refused: the sentence), or "no_mailbox_id" (made before its Hostinger id was
 * kept: hPanel only).
 * @param {{ tenantId, destination, confirm }} args
 * @param {{ hostinger, store }} deps
 */
export async function addReplyWatch(args, deps) {
  const { tenantId } = args || {};
  const { hostinger, store } = deps;
  if (!/^[0-9a-f-]{36}$/i.test(String(tenantId || ''))) return { ok: false, error: 'bad_tenant', message: 'tenantId must be a business id.' };
  const destination = replyWatchAddress(args.destination);
  if (!destination) return { ok: false, error: 'bad_destination', message: 'destination must be the reply watch address LUMEN made (coldreply+...).' };
  const dryRun = args.confirm !== true;
  const domain = await store.findDomain(tenantId);
  if (!domain) return { ok: false, error: 'no_domain', message: 'This business has no sending domain yet.' };
  let rows;
  try {
    rows = await store.listReplyWatch(domain.cold_sender_domain_id);
  } catch (e) {
    if (/reply_watch_forwarder_id/i.test(String(e?.message || ''))) return { ok: false, error: 'not_ready', message: 'The reply watch needs migration 176 on arion-api first.' };
    throw e;
  }
  // 17 Nov 2026: kept on the domain row too, so mailboxes made later (the carry-on job) get it.
  if (!dryRun && domain.reply_watch_to !== destination && typeof store.setReplyWatchTo === 'function') {
    await store.setReplyWatchTo(domain.cold_sender_domain_id, destination).catch(() => null);
  }
  const mailboxes = [];
  for (const m of rows || []) {
    if (m.reply_watch_forwarder_id) { mailboxes.push({ address: m.address, reply_watch: 'on', message: 'Already sends a copy for reply reading.' }); continue; }
    if (!m.provider_mailbox_id) { mailboxes.push({ address: m.address, reply_watch: 'no_mailbox_id', message: 'This mailbox was made before its Hostinger id was kept, so its forwarder has to be added in hPanel.' }); continue; }
    if (dryRun) { mailboxes.push({ address: m.address, reply_watch: 'would_add', message: `Would forward a copy to ${destination}.` }); continue; }
    const fw = await hostinger.createForwarder({ mailboxId: m.provider_mailbox_id, destination, keepCopy: true }).catch((e) => ({ ok: false, error: e?.message }));
    if (!fw?.ok) { mailboxes.push({ address: m.address, reply_watch: 'failed', message: `Hostinger refused the forwarder: ${fw?.error || 'no answer'}.` }); continue; }
    await store.setReplyWatch(m.cold_sender_mailbox_id, fw.data?.id ? String(fw.data.id) : 'added');
    mailboxes.push({ address: m.address, reply_watch: 'on', message: 'Added. Hostinger sends one confirmation email to click before copies start.' });
  }
  const failed = mailboxes.filter((m) => m.reply_watch === 'failed').length;
  return {
    ok: failed === 0, dryRun, domain: domain.domain, destination, mailboxes,
    message: dryRun
      ? `${mailboxes.filter((m) => m.reply_watch === 'would_add').length} mailbox(es) would get the reply copy. Nothing was changed.`
      : failed ? `${failed} mailbox(es) could not get the reply copy; the rest are on.`
        : !mailboxes.length ? 'No mailboxes yet. The address is kept, and each mailbox gets the reply copy when it is made.' : 'Every mailbox sends a copy for reply reading once its confirmation email is clicked.',
  };
}

/**
 * What the domain's email costs: Hostinger Free Business Email, FREE_MAILBOXES
 * mailboxes, free until the plan's mail orders expire (the account's other
 * Free Business Email orders carry the hosting plan's date). Read only.
 */
async function freeEmailOffer(hostinger, existing) {
  let freeUntil = existing?.mail_free_until ? String(existing.mail_free_until instanceof Date ? existing.mail_free_until.toISOString() : existing.mail_free_until).slice(0, 10) : null;
  if (!freeUntil && typeof hostinger?.listMailOrders === 'function') {
    const orders = await hostinger.listMailOrders({}).catch(() => null);
    const dates = (orders || []).filter((o) => o?.plan?.name === 'hostinger_free' && o.status === 'active').map(freeUntilOf).filter(Boolean).sort();
    freeUntil = dates.length ? dates[dates.length - 1] : null;
  }
  return { mailboxes: FREE_MAILBOXES, monthly_cents: 0, free_until: freeUntil };
}

/** The day the domain's Free Business Email stops being free (the mail order's expires_at), "YYYY-MM-DD" or null. PURE. */
export function freeUntilOf(order) {
  const v = String(order?.expires_at || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}

/** SQL Server's "duplicate key" on the one-live-row index (2601 / 2627), or a store that says so. PURE. */
export function isDuplicateRow(e) {
  const n = Number(e?.number ?? e?.originalError?.info?.number);
  return n === 2601 || n === 2627 || e?.code === 'DUPLICATE_LIVE_ROW' || /UX_arion_csd_tenant_live|duplicate key/i.test(String(e?.message || ''));
}

function summary(search) {
  return {
    labels: search.labels,
    available: search.availability.filter((a) => a.is_available === true).map((a) => a.domain),
    considered: search.considered,
    overCap: search.overCap,
    skipped: search.skipped,
    prices: search.prices,
  };
}

async function resolveWhoisProfile(args, hostinger, env) {
  const fromArgs = Number(args.whoisProfileId || env.COLD_SENDER_WHOIS_PROFILE_ID);
  if (Number.isInteger(fromArgs) && fromArgs > 0) return fromArgs;
  const list = await hostinger.listWhoisProfiles();
  const rows = Array.isArray(list) ? list : (list?.data || []);
  const ok = rows.filter((w) => ['com', 'net'].includes(String(w.tld || '').toLowerCase()));
  // hPanel's contact profiles are not always tagged with a TLD; when none is
  // tagged .com/.net, use the account's organization (else first) profile, and
  // let Hostinger say so if it refuses (2 Nov 2026: OK, set up failed silently).
  const pool = ok.length ? ok : rows;
  const org = pool.find((w) => w.entity_type === 'organization') || pool[0];
  if (!org) console.warn('[cold-sender] no WHOIS profiles came back from Hostinger', list === null ? '(the list call failed)' : `(${rows.length} profiles)`);
  return org?.id || null;
}

/** The SQL store (iadm_services, migration 104). `getPool` returns an mssql pool. */
export function makeColdSenderStore(getPool, sql) {
  return {
    async findDomain(tenantId) {
      const pool = await getPool();
      const r = await pool.request().input('t', sql.UniqueIdentifier, tenantId).query(`
        SELECT TOP 1 * FROM arion.cold_sender_domain
         WHERE tenant_id = @t AND status <> 'retired'
         ORDER BY created_at DESC`);
      // 17 Nov 2026: a 'failed' (stopped) row is no longer hidden: hiding it made
      // the card offer to buy a SECOND domain. Only a retired row is gone.
      return r.recordset[0] || null;
    },
    // Migration 181: the owner's mailbox names, confirmed now.
    async setMailboxNames(domainId, names) {
      const pool = await getPool();
      await pool.request().input('id', sql.Int, domainId).input('mn', sql.NVarChar(400), JSON.stringify(names).slice(0, 400))
        .query('UPDATE arion.cold_sender_domain SET mailbox_names = @mn, names_confirmed_at = SYSUTCDATETIME() WHERE cold_sender_domain_id = @id');
    },
    // Migration 181: one run of the carry-on looked at this row.
    async touchChecked(domainId, { tried = true } = {}) {
      const pool = await getPool();
      await pool.request().input('id', sql.Int, domainId).input('n', sql.Int, tried ? 1 : 0)
        .query('UPDATE arion.cold_sender_domain SET last_checked_at = SYSUTCDATETIME(), step_tries = step_tries + @n WHERE cold_sender_domain_id = @id')
        .catch((e) => { if (!/Invalid column name/i.test(String(e?.message || ''))) throw e; });
    },
    // Migration 181: the stuck ticket (ref null clears it: the step was passed).
    async setTicket(domainId, { ref = null, step = null } = {}) {
      const pool = await getPool();
      await pool.request().input('id', sql.Int, domainId).input('ref', sql.NVarChar(60), ref).input('step', sql.TinyInt, ref ? step : null)
        .query(`UPDATE arion.cold_sender_domain
                   SET stuck_ticket_ref = @ref, stuck_ticket_step = @step,
                       stuck_ticket_at = CASE WHEN @ref IS NULL THEN NULL ELSE SYSUTCDATETIME() END
                 WHERE cold_sender_domain_id = @id`);
    },
    async setOwnerReminded(domainId) {
      const pool = await getPool();
      await pool.request().input('id', sql.Int, domainId)
        .query('UPDATE arion.cold_sender_domain SET owner_reminded_at = SYSUTCDATETIME() WHERE cold_sender_domain_id = @id');
    },
    // 19 Nov 2026: a reply forwarder made later ("Send them again" found none): kept, not confirmed yet.
    async setForwarderId(domainId, address, forwarderId) {
      const pool = await getPool();
      await pool.request().input('d', sql.Int, domainId).input('a', sql.NVarChar(320), address).input('f', sql.NVarChar(60), forwarderId)
        .query('UPDATE arion.cold_sender_mailbox SET forwarder_id = @f, forwarder_confirmed = 0 WHERE cold_sender_domain_id = @d AND address = @a');
    },
    async setForwarderConfirmed(domainId, address, confirmed) {
      const pool = await getPool();
      await pool.request().input('d', sql.Int, domainId).input('a', sql.NVarChar(320), address).input('c', sql.Bit, confirmed ? 1 : 0)
        .query('UPDATE arion.cold_sender_mailbox SET forwarder_confirmed = @c WHERE cold_sender_domain_id = @d AND address = @a AND forwarder_id IS NOT NULL');
    },
    // Staff's Mailboxes waiting: every row a person may have to help (no mailbox made yet or a refusal), and stopped ones.
    async listWaitingDomains() {
      const pool = await getPool();
      const r = await pool.request().query(`
        SELECT * FROM arion.cold_sender_domain
         WHERE status IN ('dns_set', 'needs_mail_order', 'failed')
         ORDER BY ISNULL(step_since, updated_at)`);
      return r.recordset;
    },
    // With today's sends (migration 105, arion.cold_sender_send_day; the day is
    // Central time, the same day the webhooks sender counts in). Before 105 the
    // mailboxes still list, with nothing sent.
    async listMailboxes(domainId) {
      const pool = await getPool();
      try {
        const r = await pool.request().input('d', sql.Int, domainId).query(`
          DECLARE @today DATE = CAST(SYSDATETIMEOFFSET() AT TIME ZONE 'Central Standard Time' AS DATE);
          SELECT m.cold_sender_mailbox_id, m.address, m.display_name, m.smtp_host, m.smtp_port, m.imap_host, m.imap_port,
                 m.daily_cap, m.ramp_started_on, m.status, m.forwarder_id, m.provider_mailbox_id,
                 ISNULL(t.sent, 0) AS sent_today,
                 (SELECT COUNT(*) FROM arion.cold_sender_send_day d
                   WHERE d.cold_sender_mailbox_id = m.cold_sender_mailbox_id AND d.send_day < @today AND d.sent > 0) AS days_before
            FROM arion.cold_sender_mailbox m
            LEFT JOIN arion.cold_sender_send_day t ON t.cold_sender_mailbox_id = m.cold_sender_mailbox_id AND t.send_day = @today
           WHERE m.cold_sender_domain_id = @d ORDER BY m.cold_sender_mailbox_id`);
        // Migration 181: whether the owner confirmed each reply forwarder. A
        // separate guarded read, so a missing column never hides the mailboxes.
        try {
          const c = await pool.request().input('d', sql.Int, domainId)
            .query('SELECT cold_sender_mailbox_id, forwarder_confirmed FROM arion.cold_sender_mailbox WHERE cold_sender_domain_id = @d');
          const by = new Map(c.recordset.map((x) => [x.cold_sender_mailbox_id, x.forwarder_confirmed]));
          for (const m of r.recordset) m.forwarder_confirmed = by.has(m.cold_sender_mailbox_id) ? by.get(m.cold_sender_mailbox_id) : null;
        } catch (e) {
          if (!/forwarder_confirmed/i.test(String(e?.message || ''))) throw e;
        }
        // Why a paused mailbox paused (paused_reason / paused_detail / paused_at: the mailbox health
        // build's migration). A separate guarded read: a database without them still lists the mailboxes.
        try {
          const p = await pool.request().input('d', sql.Int, domainId)
            .query('SELECT cold_sender_mailbox_id, paused_reason, paused_detail, paused_at FROM arion.cold_sender_mailbox WHERE cold_sender_domain_id = @d');
          const by = new Map(p.recordset.map((x) => [x.cold_sender_mailbox_id, x]));
          for (const m of r.recordset) {
            const x = by.get(m.cold_sender_mailbox_id);
            m.paused_reason = x?.paused_reason ?? null; m.paused_detail = x?.paused_detail ?? null; m.paused_at = x?.paused_at ?? null;
          }
        } catch (e) {
          if (!/paused_reason|paused_detail|paused_at/i.test(String(e?.message || ''))) throw e;
        }
        return r.recordset;
      } catch (e) {
        if (!/cold_sender_send_day/i.test(String(e?.message || ''))) throw e;
        const r = await pool.request().input('d', sql.Int, domainId).query(`
          SELECT cold_sender_mailbox_id, address, display_name, smtp_host, smtp_port, imap_host, imap_port,
                 daily_cap, ramp_started_on, status, forwarder_id, provider_mailbox_id, 0 AS sent_today, 0 AS days_before
            FROM arion.cold_sender_mailbox WHERE cold_sender_domain_id = @d ORDER BY cold_sender_mailbox_id`);
        return r.recordset;
      }
    },
    async insertDomain(d) {
      const pool = await getPool();
      const r = await pool.request()
        .input('t', sql.UniqueIdentifier, d.tenantId).input('domain', sql.NVarChar(253), d.domain)
        .input('bd', sql.NVarChar(253), d.businessDomain).input('plan', sql.NVarChar(20), d.planKey)
        .input('status', sql.NVarChar(30), d.status).input('item', sql.NVarChar(120), d.catalogItemId)
        .input('fy', sql.Int, d.firstYearCents).input('rn', sql.Int, d.renewalCents)
        .input('order', sql.NVarChar(60), d.orderId).input('sub', sql.NVarChar(60), d.subscriptionId)
        .input('whois', sql.Int, d.whoisProfileId).input('owner', sql.NVarChar(200), d.ownerName)
        .input('reply', sql.NVarChar(320), d.replyTo).input('chosen', sql.Bit, d.chosenByOwner ? 1 : 0)
        .query(`
          INSERT INTO arion.cold_sender_domain (tenant_id, domain, business_domain, plan_key, status, catalog_item_id,
                 first_year_cents, renewal_cents, order_id, subscription_id, whois_profile_id, owner_name, reply_to,
                 chosen_by_owner, purchased_at)
          OUTPUT INSERTED.*
          VALUES (@t, @domain, @bd, @plan, @status, @item, @fy, @rn, @order, @sub, @whois, @owner, @reply, @chosen, SYSUTCDATETIME())`);
      const row = r.recordset[0];
      // The sender's postal address on every cold email (CAN-SPAM; migration 105).
      // A separate guarded write: a missing column never loses a bought domain's row.
      // The mailbox names the owner chose (migration 107), the same guarded way.
      if (row && Array.isArray(d.mailboxNames) && d.mailboxNames.length) {
        await pool.request().input('id', sql.Int, row.cold_sender_domain_id).input('mn', sql.NVarChar(400), JSON.stringify(d.mailboxNames).slice(0, 400))
          .query('UPDATE arion.cold_sender_domain SET mailbox_names = @mn WHERE cold_sender_domain_id = @id')
          .then(() => { row.mailbox_names = JSON.stringify(d.mailboxNames); })
          .catch((e) => { if (!/mailbox_names/i.test(String(e?.message || ''))) throw e; });
      }
      // The reply watch address (migration 176), the same guarded way.
      if (row && d.replyWatchTo) {
        await pool.request().input('id', sql.Int, row.cold_sender_domain_id).input('rw', sql.NVarChar(320), String(d.replyWatchTo).slice(0, 320))
          .query('UPDATE arion.cold_sender_domain SET reply_watch_to = @rw WHERE cold_sender_domain_id = @id')
          .then(() => { row.reply_watch_to = String(d.replyWatchTo); })
          .catch((e) => { if (!/reply_watch_to/i.test(String(e?.message || ''))) throw e; });
      }
      if (row && d.postalAddress) {
        await pool.request().input('id', sql.Int, row.cold_sender_domain_id).input('pa', sql.NVarChar(400), String(d.postalAddress).slice(0, 400))
          .query('UPDATE arion.cold_sender_domain SET postal_address = @pa WHERE cold_sender_domain_id = @id')
          .catch((e) => { if (!/postal_address/i.test(String(e?.message || ''))) throw e; });
      }
      // Migration 181: how it started, whether the names are the owner's yet, and the step clock. Guarded the same way.
      if (row) {
        await pool.request().input('id', sql.Int, row.cold_sender_domain_id)
          .input('auto', sql.Bit, d.autoSetup ? 1 : 0).input('nc', sql.Bit, d.namesConfirmed === false ? 0 : 1).input('reg', sql.Bit, d.registered ? 1 : 0)
          .query(`UPDATE arion.cold_sender_domain
                     SET auto_setup = @auto,
                         names_confirmed_at = CASE WHEN @nc = 1 THEN SYSUTCDATETIME() ELSE NULL END,
                         registered_at = CASE WHEN @reg = 1 THEN SYSUTCDATETIME() ELSE NULL END,
                         step_since = SYSUTCDATETIME(), step_tries = 0
                  OUTPUT INSERTED.auto_setup, INSERTED.names_confirmed_at, INSERTED.registered_at, INSERTED.step_since
                   WHERE cold_sender_domain_id = @id`)
          .then((u) => { Object.assign(row, u.recordset?.[0] || {}); })
          .catch((e) => { if (!/Invalid column name/i.test(String(e?.message || ''))) throw e; });
      }
      return row;
    },
    // A row written before a purchase that was then refused: nothing was bought, so it goes.
    async releaseDomain(id) {
      const pool = await getPool();
      await pool.request().input('id', sql.Int, id)
        .query("DELETE FROM arion.cold_sender_domain WHERE cold_sender_domain_id = @id AND status = 'payment_pending' AND order_id IS NULL");
    },
    async updateDomain(id, { status, mailOrderId, mailFreeUntil, lastError, registeredAt, dnsSetAt, mailOnAt, activeAt, stepStarted, confirmationSent, orderId, subscriptionId } = {}) {
      const pool = await getPool();
      if (orderId || subscriptionId) {
        await pool.request().input('id', sql.Int, id).input('order', sql.NVarChar(60), orderId || null).input('sub', sql.NVarChar(60), subscriptionId || null)
          .query('UPDATE arion.cold_sender_domain SET order_id = COALESCE(@order, order_id), subscription_id = COALESCE(@sub, subscription_id) WHERE cold_sender_domain_id = @id');
      }
      // Migration 181: the step times (each set once) and the step clock. A
      // separate guarded write first, so the row the main UPDATE answers carries them.
      if (registeredAt || dnsSetAt || mailOnAt || activeAt || stepStarted || confirmationSent) {
        const b = (v) => (v ? 1 : 0);
        await pool.request().input('id', sql.Int, id)
          .input('r', sql.Bit, b(registeredAt)).input('d', sql.Bit, b(dnsSetAt)).input('m', sql.Bit, b(mailOnAt))
          .input('a', sql.Bit, b(activeAt)).input('s', sql.Bit, b(stepStarted)).input('c', sql.Bit, b(confirmationSent))
          .query(`UPDATE arion.cold_sender_domain
                     SET registered_at = CASE WHEN @r = 1 AND registered_at IS NULL THEN SYSUTCDATETIME() ELSE registered_at END,
                         dns_set_at = CASE WHEN @d = 1 AND dns_set_at IS NULL THEN SYSUTCDATETIME() ELSE dns_set_at END,
                         mail_on_at = CASE WHEN @m = 1 AND mail_on_at IS NULL THEN SYSUTCDATETIME() ELSE mail_on_at END,
                         active_at = CASE WHEN @a = 1 AND active_at IS NULL THEN SYSUTCDATETIME() ELSE active_at END,
                         step_since = CASE WHEN @s = 1 THEN SYSUTCDATETIME() ELSE step_since END,
                         step_tries = CASE WHEN @s = 1 THEN 0 ELSE step_tries END,
                         confirmation_sent_at = CASE WHEN @c = 1 THEN SYSUTCDATETIME() ELSE confirmation_sent_at END
                   WHERE cold_sender_domain_id = @id`)
          .catch((e) => { if (!/Invalid column name/i.test(String(e?.message || ''))) throw e; });
      }
      const req = () => pool.request().input('id', sql.Int, id)
        .input('status', sql.NVarChar(30), status ?? null)
        .input('mo', sql.NVarChar(60), mailOrderId ?? null)
        .input('err', sql.NVarChar(1000), lastError ? String(lastError).slice(0, 1000) : null)
        .input('setErr', sql.Bit, lastError === undefined ? 0 : 1);
      // mail_free_until arrives with migration 105; only written when known.
      if (mailFreeUntil) {
        await req().input('fu', sql.Date, mailFreeUntil)
          .query('UPDATE arion.cold_sender_domain SET mail_free_until = @fu WHERE cold_sender_domain_id = @id')
          .catch((e) => { if (!/mail_free_until/i.test(String(e?.message || ''))) throw e; });
      }
      const r = await req()
        .query(`
          UPDATE arion.cold_sender_domain
             SET status = COALESCE(@status, status),
                 mail_order_id = COALESCE(@mo, mail_order_id),
                 last_error = CASE WHEN @setErr = 1 THEN @err ELSE last_error END,
                 -- updated_at = when the row last CHANGED (the carry-on's 14-day window and
                 -- its 24 h stuck warning read it), so a run that writes the same status and
                 -- the same error again leaves it (lib/coldSenderCarryOn.js, 2 Nov 2026).
                 updated_at = CASE WHEN (@status IS NOT NULL AND @status <> status)
                                     OR (@mo IS NOT NULL AND @mo <> ISNULL(mail_order_id, N''))
                                     OR (@setErr = 1 AND ISNULL(@err, N'') <> ISNULL(last_error, N''))
                                   THEN SYSUTCDATETIME() ELSE updated_at END
          OUTPUT INSERTED.*
           WHERE cold_sender_domain_id = @id`);
      return r.recordset[0];
    },
    // 28 Oct 2026 (migration 176): the reply watch forwarder per mailbox.
    async listReplyWatch(domainId) {
      const pool = await getPool();
      const r = await pool.request().input('d', sql.Int, domainId).query(`
        SELECT cold_sender_mailbox_id, address, provider_mailbox_id, reply_watch_forwarder_id
          FROM arion.cold_sender_mailbox WHERE cold_sender_domain_id = @d AND status <> 'retired' ORDER BY cold_sender_mailbox_id`);
      return r.recordset;
    },
    // The business's reply watch address on the domain row (migration 176); a missing column is not an error.
    async setReplyWatchTo(domainId, address) {
      const pool = await getPool();
      await pool.request().input('id', sql.Int, domainId).input('rw', sql.NVarChar(320), String(address).slice(0, 320))
        .query('UPDATE arion.cold_sender_domain SET reply_watch_to = @rw WHERE cold_sender_domain_id = @id')
        .catch((e) => { if (!/reply_watch_to/i.test(String(e?.message || ''))) throw e; });
    },
    async setReplyWatch(mailboxId, forwarderId) {
      const pool = await getPool();
      await pool.request().input('id', sql.Int, mailboxId).input('fw', sql.NVarChar(60), String(forwarderId).slice(0, 60))
        .query('UPDATE arion.cold_sender_mailbox SET reply_watch_forwarder_id = @fw WHERE cold_sender_mailbox_id = @id');
    },
    async insertMailbox(m) {
      const pool = await getPool();
      await pool.request()
        .input('d', sql.Int, m.coldSenderDomainId).input('t', sql.UniqueIdentifier, m.tenantId)
        .input('a', sql.NVarChar(320), m.address).input('dn', sql.NVarChar(200), m.displayName)
        .input('pid', sql.NVarChar(60), m.providerMailboxId)
        .input('sh', sql.NVarChar(120), m.smtpHost).input('sp', sql.Int, m.smtpPort)
        .input('ih', sql.NVarChar(120), m.imapHost).input('ip', sql.Int, m.imapPort)
        .input('pw', sql.NVarChar(400), m.passwordEnc).input('fw', sql.NVarChar(60), m.forwarderId)
        .input('cap', sql.Int, m.dailyCap)
        .query(`
          INSERT INTO arion.cold_sender_mailbox (cold_sender_domain_id, tenant_id, address, display_name, provider_mailbox_id,
                 smtp_host, smtp_port, imap_host, imap_port, password_enc, forwarder_id, daily_cap)
          VALUES (@d, @t, @a, @dn, @pid, @sh, @sp, @ih, @ip, @pw, @fw, @cap)`);
      // The reply watch forwarder (migration 176): a separate guarded write, so a
      // missing column never loses a made mailbox's row.
      if (m.replyWatchForwarderId) {
        await pool.request().input('a', sql.NVarChar(320), m.address).input('rw', sql.NVarChar(60), String(m.replyWatchForwarderId).slice(0, 60))
          .query('UPDATE arion.cold_sender_mailbox SET reply_watch_forwarder_id = @rw WHERE address = @a')
          .catch((e) => { if (!/reply_watch_forwarder_id/i.test(String(e?.message || ''))) throw e; });
      }
      // Whether the owner confirmed the reply forwarder (migration 182), the same guarded way.
      if (m.forwarderConfirmed !== undefined) {
        await pool.request().input('a', sql.NVarChar(320), m.address).input('c', sql.Bit, m.forwarderConfirmed ? 1 : 0)
          .query('UPDATE arion.cold_sender_mailbox SET forwarder_confirmed = @c WHERE address = @a')
          .catch((e) => { if (!/forwarder_confirmed/i.test(String(e?.message || ''))) throw e; });
      }
    },
  };
}

/**
 * The real seams: lib/hostinger.js (token HOSTINGER_API_TOKEN, the Key Vault
 * reference to arion-hosting-api-token on app-arion-api-prod) and the
 * iadm_services store. Imported lazily so the tests never load them.
 */
export async function defaultColdSenderDeps(env = process.env) {
  const { default: sql } = await import('mssql');
  const { getServicesPool } = await import('../db/servicesPool.js');
  return { hostinger: await coldSenderHostinger(env), store: makeColdSenderStore(getServicesPool, sql), env, log: (m) => console.log(m) };
}

/**
 * The Hostinger client for this process (17 Nov 2026). On dev with the stand-in
 * on (lib/hostingerStub.js hostingerStubActive: presence checks) it is
 * lib/coldSenderStub.js, so nothing is ever bought. On a LOCAL database without
 * the stand-in, the real client with a purchase that refuses: a dev box that
 * forgot the flag gets a plain refusal, never a bill. Otherwise the real one.
 */
export async function coldSenderHostinger(env = process.env) {
  const { hostingerStubActive, realPurchaseRefusal } = await import('./hostingerStub.js');
  if (hostingerStubActive(env)) return (await import('./coldSenderStub.js')).coldSenderStub;
  const real = await import('./hostinger.js');
  const refusal = realPurchaseRefusal(env);
  if (!refusal) return real;
  return { ...real, async purchaseDomain() { return { ok: false, error: refusal }; } };
}
