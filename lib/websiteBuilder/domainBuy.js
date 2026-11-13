/**
 * lib/websiteBuilder/domainBuy.js — step E's "Buy a domain" (AI website in
 * minutes, Brandon 6 Nov 2026): the availability search, the purchase through
 * IA's own Hostinger account, and setting it all up (the site's address, the
 * email records kept, the certificate).
 *
 * WHO PAYS is lib/websiteBuilder/domainPlan.js: included (IA pays, purchase
 * and renewal) on Standard, Pro and Business up to the included yearly price;
 * otherwise the client pays ONE yearly total (the domain's yearly price + the
 * upkeep), billed through OLIVER as IA's own product. The client never sees
 * Hostinger's price: every answer here carries only the client's total.
 *
 *   included      bought at once (status pending -> bought), then set up by the build
 *   client pays   status awaiting_payment; OLIVER opens the checkout for the
 *                 total (POST /internal/arion-domain-checkout on oliver-api);
 *                 when it is paid OLIVER calls POST /internal/website-build/domain-paid
 *                 here and the domain is bought then. Nothing is bought before
 *                 the money is in.
 *
 * Dev: the Hostinger stand-in (lib/hostingerStub.js) answers availability,
 * price, purchase, DNS and certificate (stubbed = 1 on the order). A local
 * database never makes a real purchase.
 */

import sql from 'mssql';
import { domainOffer, settingsFrom } from './domainPlan.js';
import { hostingerStubActive, realPurchaseRefusal, stub } from '../hostingerStub.js';
import { setUpDomainHost } from './staticHost.js';

/**
 * IA's OWN WHOIS profile (HOSTINGER_WHOIS_PROFILE_ID_<TLD>, else
 * HOSTINGER_WHOIS_PROFILE_ID, else the account's profile for that TLD): for
 * IA's own domains only (the cold sender's). A client's domain is registered
 * to the client (registrantProfile below).
 */
export async function whoisFor(tld, env = process.env, list = null) {
  const t = String(tld || '').toLowerCase().replace(/^\./, '');
  const own = Number(env[`HOSTINGER_WHOIS_PROFILE_ID_${t.toUpperCase()}`] || env.HOSTINGER_WHOIS_PROFILE_ID || 0);
  if (own) return own;
  const rows = list ? await list() : await (await import('../hostinger.js')).listWhoisProfiles();
  const arr = Array.isArray(rows) ? rows : Array.isArray(rows?.data) ? rows.data : [];
  const hit = arr.find((p) => String(p.tld || '').toLowerCase().replace(/^\./, '') === t) || null;
  return hit ? Number(hit.id) : 0;
}

export const DEFAULT_TLDS = Object.freeze(['com', 'net', 'co', 'org']);

/**
 * THE REGISTRANT (Brandon, 6 Nov 2026): a client's domain is registered to the
 * client. The owner is the business (entity_type "organization": its business
 * name and address from the Business Profile); the contact on it is the
 * business's admin user (name, email, phone). The domain stays in IA's
 * Hostinger account (IA pays and renews on Standard, Pro and Business), with
 * privacy protection on.
 *
 * Hostinger's API (docs.hostinger.com, Domains > WHOIS > Create WHOIS profile;
 * schema Domains.V1.WHOIS.StoreRequest, read 6 Nov 2026): required tld (no dot),
 * entity_type ("individual" | "organization"), country (ISO 3166 two letters)
 * and whois_details (an object the docs leave open; their example keys are
 * first_name, last_name, email). The keys below are the ones the existing
 * signup purchase sends (routes/onboarding/submit.js), plus company_name.
 */
export const REGISTRANT_FIELDS = Object.freeze([
  ['businessName', 'your business name'], ['firstName', 'your first name (the domain\'s contact)'], ['lastName', 'your last name'],
  ['email', 'an email address'], ['phone', 'a phone number'], ['address1', 'a street address'], ['city', 'a city'], ['state', 'a state'], ['zip', 'a ZIP code'],
]);

/** What is missing for a registration, in plain words ([] = ready). Pure. */
export function registrantProblems(r = {}) {
  const missing = REGISTRANT_FIELDS.filter(([k]) => !String(r[k] || '').trim()).map(([, words]) => words);
  const out = [];
  if (missing.length) out.push(`A domain is registered to your business, so the registry needs ${missing.join(', ')}. Add ${missing.length === 1 ? 'it' : 'them'} in step 1 (Your business).`);
  if (r.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(r.email).trim())) out.push('The contact email does not look right.');
  if (r.country && !/^[A-Za-z]{2}$/.test(String(r.country))) out.push('The country is a two-letter code, like US.');
  return out;
}

/**
 * Hostinger's own field names, read 6 Nov 2026 from IA's working WHOIS profile
 * (GET /api/domains/v1/whois/14783373): whois_details.first_name, last_name,
 * email, company_name, address, city, state_us, zip_us, country_code,
 * phone_cc, phone_number. The first live order (iagamelab.com, 6 Nov 20:54Z)
 * was refused (HTTP 422) because we sent address1/state/zip/phone/country.
 * "address": at least one number and one letter, no special characters
 * (~!@#$%^&*`+_=()|\/'"][}{°º), at most 50 characters.
 */
export function whoisAddress(street) {
  const banned = new Set(Array.from("~!@#$%^&*`+_=()|\/'\"][}{°º.,;:?<>"));
  const kept = Array.from(String(street || '')).map((c) => (banned.has(c) ? ' ' : c)).join('');
  return kept.replace(/\s+/g, ' ').trim().slice(0, 50).trim();
}

/** "+1 (515) 555-0142" -> { cc: '1', number: '5155550142' }. US numbers default to cc 1. Pure. */
export function whoisPhone(phone, country = 'US') {
  let d = String(phone || '').replace(/\D/g, '');
  let cc = '';
  if (String(country).toUpperCase() === 'US' || String(country).toUpperCase() === 'CA') {
    if (d.length === 11 && d.startsWith('1')) d = d.slice(1);
    cc = '1';
  }
  return { cc, number: d };
}

/** The Hostinger WHOIS profile for a registrant. Pure. */
export function whoisProfileFor(tld, r) {
  const country = String(r.country || 'US').toUpperCase();
  const phone = whoisPhone(r.phone, country);
  const details = {
    first_name: String(r.firstName).trim(),
    last_name: String(r.lastName).trim(),
    email: String(r.email).trim(),
    company_name: String(r.businessName).trim(),
    address: whoisAddress(r.address1),
    city: String(r.city).trim(),
    country_code: country,
    phone_cc: phone.cc,
    phone_number: phone.number,
  };
  if (country === 'US') {
    details.state_us = String(r.state).trim().toUpperCase().slice(0, 2);
    details.zip_us = String(r.zip).trim();
  } else {
    details.state = String(r.state).trim();
    details.zip = String(r.zip).trim();
  }
  return { tld: String(tld).toLowerCase().replace(/^\./, ''), country, entity_type: 'organization', whois_details: details };
}

/**
 * The business's WHOIS profile for this TLD: the one its last order of that
 * TLD used, else a new one made from the registrant. Stand-in on dev.
 */
export async function registrantProfile(pool, { tenantId, tld, registrant, env = process.env, create = null }) {
  const t = String(tld).toLowerCase().replace(/^\./, '');
  const prior = await pool.request().input('tid', sql.UniqueIdentifier, tenantId).input('tld', sql.NVarChar(40), t)
    .query(`SELECT TOP 1 whois_profile_id FROM arion.site_domain_order WHERE tenant_id = @tid AND whois_tld = @tld AND whois_profile_id IS NOT NULL ORDER BY created_at DESC`);
  if (prior.recordset[0]?.whois_profile_id) return { ok: true, id: Number(prior.recordset[0].whois_profile_id), reused: true };
  const make = create || (hostingerStubActive(env) ? stub.whois : async (p) => {
    const refusal = realPurchaseRefusal(env);
    if (refusal) return { ok: false, error: refusal };
    return (await import('../hostinger.js')).createWhoisProfile(p);
  });
  const r = await make(whoisProfileFor(t, registrant));
  const id = Number(r?.data?.id || 0);
  if (!r?.ok || !id) return { ok: false, error: `The domain's registration details were refused: ${r?.error || 'no profile came back'}` };
  return { ok: true, id, reused: false };
}
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const FQDN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z]{2,})+$/;

/** "Summit Lawn" -> label "summitlawn", tlds the defaults; "summitlawn.co" -> that one. Pure. */
export function parseQuery(query) {
  const q = String(query || '').toLowerCase().trim().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
  if (!q) return { problem: 'Type a name to look for.' };
  if (q.includes('.')) {
    if (!FQDN.test(q)) return { problem: `"${query}" is not a domain name.` };
    const dot = q.indexOf('.');
    return { label: q.slice(0, dot), tlds: [q.slice(dot + 1)] };
  }
  const label = q.replace(/[^a-z0-9-]+/g, '').replace(/^-+|-+$/g, '');
  if (!LABEL.test(label)) return { problem: 'Use letters, digits and dashes.' };
  return { label, tlds: [...DEFAULT_TLDS] };
}

/** The vendor's side: availability and the TLD's regular yearly price. Stand-in on dev. */
export const vendor = {
  async availability(label, tlds, env = process.env) {
    if (hostingerStubActive(env)) return tlds.map((t) => ({ domain: `${label}.${t}`, is_available: stub.available(`${label}.${t}`), restriction: null }));
    const { checkDomainAvailability } = await import('../hostinger.js');
    return (await checkDomainAvailability(label, tlds)) || null;
  },
  async yearlyCents(domain, env = process.env) {
    if (hostingerStubActive(env)) return { cents: stub.yearlyCents(domain), itemId: `stub-${domain.split('.').slice(1).join('.')}-1y` };
    const { domainItemFor } = await import('../hostinger.js');
    const item = await domainItemFor(domain.split('.').slice(1).join('.'));
    return item ? { cents: item.renewCents, itemId: item.itemId } : { cents: null, itemId: null };
  },
  async purchase(domain, itemId, env = process.env, whoisId = 0) {
    if (hostingerStubActive(env)) return stub.purchase(domain);
    const refusal = realPurchaseRefusal(env);
    if (refusal) return { ok: false, error: refusal };
    if (!whoisId) return { ok: false, error: 'The domain has no registrant (the business\'s registration details).' };
    if (!itemId) return { ok: false, error: `Hostinger's catalog has no yearly price for .${domain.split('.').slice(1).join('.')}.` };
    const { purchaseDomain, enableDomainLock, enablePrivacyProtection } = await import('../hostinger.js');
    // The business is the owner and the admin contact; privacy protection on.
    const r = await purchaseDomain({ domain, itemId, whoisOwnerId: whoisId });
    if (!r?.ok) return { ok: false, error: r?.error || 'Hostinger did not take the order' };
    try { await enableDomainLock(domain); } catch { /* the lock is a nicety; the domain is bought */ }
    try { await enablePrivacyProtection(domain); } catch { /* same */ }
    return { ok: true, stubbed: false, vendorRef: String(r.data?.id || r.data?.order_id || '') };
  },
  /**
   * Point the domain at the website, keeping its email records (MX, SPF/DKIM
   * TXT): only the web records (@ and www) are written, never with overwrite.
   */
  async connect(domain, target, env = process.env) {
    const records = target.kind === 'sftp' || target.kind === 'folder'
      ? [{ name: '@', type: 'A', content: env.ARION_STATIC_HOST_IP || '' }, { name: 'www', type: 'CNAME', content: `${domain}.` }]
      : [{ name: 'www', type: 'CNAME', content: `${domain}.` }];
    if (hostingerStubActive(env)) {
      const dns = await stub.dns(domain, records);
      const cert = await stub.certificate(domain);
      return { ok: true, stubbed: true, dns, cert };
    }
    const refusal = realPurchaseRefusal(env);
    if (refusal) return { ok: false, error: refusal };
    if (records[0].type === 'A' && !records[0].content) return { ok: false, error: 'ARION_STATIC_HOST_IP is not set: the static host\'s address is needed for the domain.' };
    const { createDnsRecords, getSslStatus } = await import('../hostinger.js');
    const dns = await createDnsRecords(domain, records, false);
    let cert = null;
    try { cert = await getSslStatus(domain); } catch { cert = null; }
    return { ok: !!dns && dns.ok !== false, stubbed: false, dns, cert };
  },
};

/** One domain as the client sees it. Pure. */
export function offerRow({ domain, available, restriction, vendorCents, tier, settings }) {
  const o = domainOffer({ tier, available, vendorYearlyCents: vendorCents, restriction, settings });
  return { domain, available: !!available, canBuy: o.canBuy, included: o.included, price: o.price, clientYearlyCents: o.clientYearlyCents };
}

export async function checkDomains({ query, tier, env = process.env, v = vendor }) {
  const q = parseQuery(query);
  if (q.problem) return { problem: q.problem };
  const rows = await v.availability(q.label, q.tlds, env);
  if (!rows) return { problem: 'The domain search is not answering just now. Try again in a minute.' };
  const settings = settingsFrom(env);
  const out = [];
  for (const t of q.tlds) {
    const domain = `${q.label}.${t}`;
    const row = rows.find((r) => String(r.domain || '').toLowerCase() === domain) || null;
    const available = row?.is_available === true;
    const price = available ? await v.yearlyCents(domain, env) : { cents: null };
    out.push(offerRow({ domain, available, restriction: row?.restriction || null, vendorCents: price.cents, tier, settings }));
  }
  return { results: out };
}

/** The live order for a domain on any website (awaiting payment, pending, bought or set up), or null. */
export async function liveOrder(pool, domain) {
  const r = await pool.request().input('d', sql.NVarChar(253), String(domain || '').toLowerCase())
    .query(`SELECT TOP 1 * FROM arion.site_domain_order WHERE domain = @d AND status IN (N'awaiting_payment', N'pending', N'bought', N'set_up') ORDER BY created_at DESC`);
  return r.recordset[0] || null;
}

/** The same business picked its domain again on another of its websites: the order follows. */
async function moveOrder(pool, orderId, siteId) {
  const r = await pool.request().input('id', sql.UniqueIdentifier, orderId).input('sid', sql.UniqueIdentifier, siteId)
    .query('UPDATE arion.site_domain_order SET site_id = @sid, updated_at = SYSDATETIMEOFFSET() OUTPUT INSERTED.* WHERE order_id = @id');
  return r.recordset[0];
}

export async function orderFor(pool, siteId, domain) {
  const r = await pool.request().input('sid', sql.UniqueIdentifier, siteId).input('d', sql.NVarChar(253), String(domain || '').toLowerCase())
    .query(`SELECT TOP 1 * FROM arion.site_domain_order WHERE site_id = @sid AND domain = @d AND status IN (N'bought', N'set_up', N'pending') ORDER BY created_at DESC`);
  return r.recordset[0] || null;
}

/** What the client may see of an order (never the vendor's price). */
export function orderView(o) {
  if (!o) return null;
  return { orderId: o.order_id, domain: o.domain, status: o.status, included: !!o.included, clientYearlyCents: o.client_yearly_cents, stubbed: !!o.stubbed, renewsAt: o.renews_at || null, error: o.error || null };
}

async function setStatus(pool, orderId, status, extra = {}) {
  const r = await pool.request()
    .input('id', sql.UniqueIdentifier, orderId)
    .input('status', sql.NVarChar(20), status)
    .input('ref', sql.NVarChar(200), extra.vendorRef || null)
    .input('bill', sql.NVarChar(200), extra.billingRef || null)
    .input('stubbed', sql.Bit, extra.stubbed ? 1 : 0)
    .input('setup', sql.NVarChar(sql.MAX), extra.setup ? JSON.stringify(extra.setup) : null)
    .input('error', sql.NVarChar(1000), extra.error ? String(extra.error).slice(0, 1000) : null)
    .query(`UPDATE arion.site_domain_order SET status = @status, vendor_ref = COALESCE(@ref, vendor_ref), billing_ref = COALESCE(@bill, billing_ref),
              stubbed = CASE WHEN @stubbed = 1 THEN 1 ELSE stubbed END, setup_json = COALESCE(@setup, setup_json), error = @error,
              renews_at = CASE WHEN @status = N'bought' AND renews_at IS NULL THEN DATEADD(year, 1, SYSDATETIMEOFFSET()) ELSE renews_at END,
              updated_at = SYSDATETIMEOFFSET()
            OUTPUT INSERTED.* WHERE order_id = @id`);
  return r.recordset[0] || null;
}

/** Billing through OLIVER (IA's own product): the checkout for the client's yearly total. */
export const billing = {
  async checkout({ tenantId, siteId, orderId, domain, yearlyCents, returnUrl }, env = process.env) {
    const base = String(env.OLIVER_API_BASE_URL || '').replace(/\/+$/, '');
    const token = String(env.PLATFORM_INTERNAL_TOKEN || '').split(',')[0].trim();
    if (!base || !token) return { ok: false, error: 'Billing is not reachable (OLIVER_API_BASE_URL / PLATFORM_INTERNAL_TOKEN).' };
    const res = await fetch(`${base}/internal/arion-domain-checkout`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-internal-token': token },
      body: JSON.stringify({ tenantId, siteId, orderId, domain, yearlyCents, returnUrl }), signal: AbortSignal.timeout(15000),
    });
    const j = await res.json().catch(() => null);
    if (!res.ok) return { ok: false, error: j?.error?.message || j?.message || `HTTP ${res.status}` };
    return { ok: true, checkoutUrl: j?.data?.checkout_url || null, sessionId: j?.data?.session_id || null };
  },
};

/**
 * Buy a domain for a site. The price is worked out HERE again (never taken
 * from the browser); a client-paid total must match what the client was shown
 * (confirmTotal), else nothing happens and the screen shows the new total.
 */
export async function buyDomain(pool, { site, domain, by = null, confirmTotal, returnUrl = null, registrant = null, env = process.env, v = vendor, bill = billing, createWhois = null }) {
  const d = String(domain || '').toLowerCase().trim();
  const q = parseQuery(d);
  if (q.problem || q.tlds.length !== 1) return { problem: 'Pick one of the domains from the search.' };
  const rp = registrantProblems(registrant || {});
  if (rp.length) return { problem: rp.join(' '), status: 400, code: 'REGISTRANT_INCOMPLETE' };
  // A live order for this domain (any website): the same business continues it; another business's is taken.
  // A failed order is not live (the unique index covers live statuses only), so a new purchase may run.
  const live = await liveOrder(pool, d);
  if (live) {
    if (String(live.tenant_id).toLowerCase() !== String(site.tenant_id).toLowerCase()) return { problem: 'That domain is already taken. Try another.', status: 409, code: 'TAKEN' };
    const mine = String(live.site_id).toLowerCase() === String(site.site_id).toLowerCase() ? live : await moveOrder(pool, live.order_id, site.site_id);
    // Still waiting for the client's payment (the payment page was closed): a fresh payment page for the same total.
    if (mine.status === 'awaiting_payment') {
      const c = await bill.checkout({ tenantId: site.tenant_id, siteId: site.site_id, orderId: mine.order_id, domain: mine.domain, yearlyCents: mine.client_yearly_cents, returnUrl }, env);
      if (c.ok) return { order: orderView(mine), already: true, checkoutUrl: c.checkoutUrl };
    }
    return { order: orderView(mine), already: true };
  }
  const [avail] = (await v.availability(q.label, q.tlds, env)) || [];
  if (!avail || avail.is_available !== true) return { problem: `${d} is not available any more. Pick another.`, status: 409, code: 'TAKEN' };
  const price = await v.yearlyCents(d, env);
  const offer = domainOffer({ tier: site.arion_tier || 'lite', available: true, vendorYearlyCents: price.cents, restriction: avail.restriction || null, settings: settingsFrom(env) });
  if (!offer.canBuy) return { problem: `${d}: ${offer.price}.`, status: 409, code: 'ASK_US' };
  if (!offer.included && Number(confirmTotal) !== offer.clientYearlyCents) {
    return { problem: `The price for ${d} is now ${offer.price}. Check it and buy again.`, status: 409, code: 'PRICE_CHANGED', clientYearlyCents: offer.clientYearlyCents, price: offer.price };
  }
  let ins;
  try {
  ins = await pool.request()
    .input('sid', sql.UniqueIdentifier, site.site_id).input('tid', sql.UniqueIdentifier, site.tenant_id)
    .input('d', sql.NVarChar(253), d).input('tier', sql.NVarChar(20), String(site.arion_tier || 'lite'))
    .input('inc', sql.Bit, offer.included ? 1 : 0).input('vendor', sql.Int, price.cents).input('client', sql.Int, offer.clientYearlyCents || 0)
    .input('status', sql.NVarChar(20), offer.included ? 'pending' : 'awaiting_payment').input('by', sql.NVarChar(200), by ? String(by).slice(0, 200) : null)
    .query(`INSERT INTO arion.site_domain_order (site_id, tenant_id, domain, plan_tier, included, vendor_yearly_cents, client_yearly_cents, status, created_by)
            OUTPUT INSERTED.* VALUES (@sid, @tid, @d, @tier, @inc, @vendor, @client, @status, @by)`);
  } catch (e) {
    // Two clicks at once, or another business in the same second: the unique index answers. Plain words, never the driver's.
    if (/duplicate key|UX_site_domain_order_domain/i.test(String(e?.message))) return { problem: 'That domain is already taken. Try another.', status: 409, code: 'TAKEN' };
    throw e;
  }
  let order = ins.recordset[0];
  // The registrant: the business's own WHOIS profile (made once per TLD, kept on the order).
  const who = await registrantProfile(pool, { tenantId: site.tenant_id, tld: q.tlds[0], registrant, env, create: createWhois });
  if (!who.ok) { order = await setStatus(pool, order.order_id, 'failed', { error: who.error }); return { problem: who.error, status: 502, code: 'REGISTRANT', order: orderView(order) }; }
  const up = await pool.request().input('id', sql.UniqueIdentifier, order.order_id).input('w', sql.Int, who.id).input('t', sql.NVarChar(40), q.tlds[0])
    .query('UPDATE arion.site_domain_order SET whois_profile_id = @w, whois_tld = @t OUTPUT INSERTED.* WHERE order_id = @id');
  order = up.recordset?.[0] || { ...order, whois_profile_id: who.id, whois_tld: q.tlds[0] };
  if (!offer.included) {
    const c = await bill.checkout({ tenantId: site.tenant_id, siteId: site.site_id, orderId: order.order_id, domain: d, yearlyCents: offer.clientYearlyCents, returnUrl }, env);
    if (!c.ok) { order = await setStatus(pool, order.order_id, 'failed', { error: c.error }); return { problem: `The payment could not start: ${c.error}`, status: 502, code: 'BILLING', order: orderView(order) }; }
    return { order: orderView(order), checkoutUrl: c.checkoutUrl };
  }
  return completePurchase(pool, order, { env, v });
}

/** Buy at Hostinger (an included domain at once; a paid one once OLIVER says it is paid). */
export async function completePurchase(pool, order, { billingRef = null, env = process.env, v = vendor } = {}) {
  const price = await v.yearlyCents(order.domain, env);
  const r = await v.purchase(order.domain, price.itemId, env, Number(order.whois_profile_id || 0));
  if (!r.ok) {
    const failed = await setStatus(pool, order.order_id, 'failed', { error: r.error, billingRef });
    return { problem: `${order.domain} could not be bought: ${r.error}`, status: 502, code: 'PURCHASE_FAILED', order: orderView(failed) };
  }
  const bought = await setStatus(pool, order.order_id, 'bought', { vendorRef: r.vendorRef, stubbed: r.stubbed, billingRef });
  return { order: orderView(bought) };
}

/** OLIVER says the client paid: buy the domain now. Idempotent. */
export async function markPaid(pool, { orderId, billingRef, env = process.env, v = vendor }) {
  const r = await pool.request().input('id', sql.UniqueIdentifier, orderId).query('SELECT * FROM arion.site_domain_order WHERE order_id = @id');
  const order = r.recordset[0];
  if (!order) return { problem: 'No such order.', status: 404 };
  if (order.status !== 'awaiting_payment') return { order: orderView(order), already: true };
  return completePurchase(pool, order, { billingRef, env, v });
}

/**
 * The build's address step for a bought domain: the domain becomes the
 * website's host (a Fast website: a Hostinger website for the domain on IA's
 * hosting order, the site's files in its folder; a WordPress site: its host is
 * made with WordPress), then its records (web records only, never overwriting
 * the email ones) and its certificate.
 */
export async function connectDomain(pool, { site, domain, siteType, env = process.env, v = vendor, hostSetUp = setUpDomainHost }) {
  const order = await orderFor(pool, site.site_id, domain);
  if (!order || !['bought', 'set_up'].includes(order.status)) return { note: `${domain} is waiting for its payment; the free address works until then` };
  let host = null;
  if (siteType !== 'wordpress') host = await hostSetUp(pool, site, domain, { env, stubbed: hostingerStubActive(env) });
  const target = { kind: siteType === 'wordpress' ? 'wordpress' : 'sftp' };
  const c = env.ARION_STATIC_HOST_IP || hostingerStubActive(env) ? await v.connect(domain, target, env) : { ok: true, stubbed: false, dns: { records: 'Hostinger made them with the website' }, cert: null };
  if (!c.ok) { await setStatus(pool, order.order_id, order.status, { error: c.error }); return { note: `${domain} is bought; connecting it needs your service provider (${c.error})` }; }
  await setStatus(pool, order.order_id, 'set_up', { setup: { dns: c.dns?.records || null, cert: c.cert?.status || null, stubbed: c.stubbed } });
  await pool.request().input('sid', sql.UniqueIdentifier, site.site_id).input('d', sql.NVarChar(253), domain)
    .query(`UPDATE arion.site SET domain = @d, updated_at = SYSDATETIMEOFFSET() WHERE site_id = @sid`);
  return { note: `${domain} connected${c.stubbed ? ' (dev stand-in)' : ''}`, url: host?.url || null };
}

export default { checkDomains, buyDomain, completePurchase, markPaid, connectDomain, orderFor, orderView, parseQuery, offerRow, vendor, billing };
