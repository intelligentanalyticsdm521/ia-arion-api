// lib/coldSender.js — a Lead Gen business's own cold-email sending domain and
// sending mailboxes, bought and set up on Hostinger by our software.
//
// Brandon, 27 Oct 2026: "Update the Lead Gen code with the function call to add
// a cold sender domain that searches hostinger for domains ready to purchase and
// then finds the cheapest domain for cold sends, and then creates paid mailboxes
// based on their tier." Rules: memory reference_cold_email_rules; scope
// SCOPE_LEADGEN_SENDING_DOMAINS_AND_MAILBOXES_2026-10-27.
//
//   1. candidateNames     a few variations of the business's own domain/name
//   2. search             Hostinger availability, .com and .net only
//   3. pick               the cheapest available one whose first year AND renewal
//                         are both <= $15 (catalog prices; hard cap, refuse over it)
//   4. buy                ONLY with confirm === true. Anything else is a dry run:
//                         it answers the pick and the price and buys nothing
//   5. DNS                MX, SPF, DKIM, DMARC for Hostinger Email on the new domain
//   6. mailboxes          by plan: Essentials 1, Growth 2, Authority 3
//   7. record             arion.cold_sender_domain / arion.cold_sender_mailbox
//
// Resumable: a business with a row carries on from its status (purchased ->
// dns_set -> needs_mail_order / active); a domain is never bought twice.
//
// THE MAIL GAP (read on the Hostinger OpenAPI and the live account 27 Oct 2026):
// the API makes mailboxes inside an existing mail order (POST
// /api/mail/v1/orders/{orderId}/mailboxes) but has no call that gives a new
// domain a mail order. Each website on the hosting plan has a "Free Business
// Email" order (100 mailboxes, 100 sent a day each). So the closest working path
// is: put the cold domain on the hosting plan as an empty website (API), wait for
// its free mail order to appear, then make the mailboxes. If no mail order
// appears, the row stops at 'needs_mail_order' and says what to do in hPanel;
// nothing is faked.
//
// `deps` are the seams the tests mock: { hostinger, store, saveSecret, now, log }.

import crypto from 'node:crypto';

export const RENEWAL_CAP_CENTS = 1500;               // $15/yr, first year AND renewal
export const COLD_TLDS = Object.freeze(['com', 'net']);
export const MAILBOXES_BY_PLAN = Object.freeze({ essentials: 1, growth: 2, authority: 3 });
export const DAILY_CAP = 50;
export const RAMP_START = 20;
export const RAMP_STEP = 5;
export const HOSTINGER_MAIL = Object.freeze({ smtpHost: 'smtp.hostinger.com', smtpPort: 465, imapHost: 'imap.hostinger.com', imapPort: 993 });

const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** "https://www.Acme-Plumbing.com/x" -> "acme-plumbing". PURE. */
export function baseLabel(businessDomain) {
  let d = String(businessDomain || '').trim().toLowerCase();
  d = d.replace(/^[a-z]+:\/\//, '').split('/')[0].split('?')[0].replace(/^www\./, '');
  if (!d.includes('.')) return LABEL_RE.test(d) ? d : '';
  const parts = d.split('.');
  // acme.co.uk -> acme; acme.com -> acme
  const sld = parts.length >= 3 && parts[parts.length - 2].length <= 3 ? parts[parts.length - 3] : parts[parts.length - 2];
  return LABEL_RE.test(sld) ? sld : '';
}

/** "Rolling In It, LLC" -> "rollinginit". PURE. */
export function nameLabel(businessName) {
  return String(businessName || '').toLowerCase()
    .replace(/&/g, 'and')
    .replace(/\b(llc|inc|ltd|co|corp|company|the)\b\.?/g, '')
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 40);
}

/**
 * A few variations of the business's current domain (Brandon: "search a few
 * variations of their current domain"), the way cold-email domains are made:
 * the same name with a short word before or after it. The business's own
 * domain is never one of them (it is the everyday domain and never sends cold).
 * PURE.
 * @returns {string[]} labels without TLD, best first, at most `max`
 */
export function candidateNames({ businessDomain, businessName, max = 8 } = {}) {
  const roots = [baseLabel(businessDomain), nameLabel(businessName)].filter(Boolean);
  const out = [];
  const add = (l) => { if (LABEL_RE.test(l) && l.length <= 40 && !out.includes(l)) out.push(l); };
  // Both roots take turns, so the business's name is searched as well as its domain.
  const patterns = [...['get', 'try', 'with', 'meet'].map((p) => (r) => p + r), ...['hq', 'team', 'mail', 'co'].map((x) => (r) => r + x)];
  for (const pat of patterns) for (const r of roots) add(pat(r));
  return out.slice(0, max);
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
 * The cheapest available candidate under the cap (Brandon: "purchase the
 * absolute cheapest domain on the list"; $15/yr hard cap, first year AND
 * renewal). Ties: the cheaper renewal, then the candidate order. PURE.
 * @param {Array<{domain: string, is_available: boolean}>} availability
 * @param {ReturnType<typeof priceTable>} prices
 * @returns {{ pick: object|null, considered: object[], overCap: object[], cheapestOverCap: object|null }}
 */
export function pickCheapest(availability, prices, { capCents = RENEWAL_CAP_CENTS, order = [] } = {}) {
  const considered = [];
  const overCap = [];
  const rank = (d) => { const i = order.indexOf(d); return i < 0 ? 1e6 : i; };
  for (const a of availability || []) {
    if (!a || a.is_available !== true || a.is_alternative === true) continue;
    const domain = String(a.domain || '').toLowerCase();
    const tld = domain.slice(domain.lastIndexOf('.') + 1);
    const p = prices[tld];
    if (!p) continue;
    const row = { domain, tld, itemId: p.itemId, firstCents: p.firstCents, renewCents: p.renewCents };
    if (p.firstCents > capCents || p.renewCents > capCents) overCap.push(row); else considered.push(row);
  }
  const byPrice = (x, y) => x.firstCents - y.firstCents || x.renewCents - y.renewCents || rank(x.domain) - rank(y.domain);
  considered.sort(byPrice);
  overCap.sort(byPrice);
  return { pick: considered[0] || null, considered, overCap, cheapestOverCap: overCap[0] || null };
}

/** Mailboxes for a Lead Gen plan; anything else is refused (null). PURE. */
export function mailboxCountFor(plan) {
  return MAILBOXES_BY_PLAN[String(plan || '').toLowerCase()] || null;
}

/**
 * The sending mailbox names: a person's name reads like a person, which is how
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
 * already sent on. PURE.
 */
export function dailyCapFor({ isNew = true, sendingDaysBefore = 0, cap = DAILY_CAP } = {}) {
  if (!isNew) return cap;
  return Math.min(cap, RAMP_START + RAMP_STEP * Math.max(0, Math.floor(Number(sendingDaysBefore) || 0)));
}

/** A mailbox password Hostinger accepts (upper, lower, digit, special; 8-50). */
export function makePassword() {
  const raw = crypto.randomBytes(18).toString('base64').replace(/[^A-Za-z0-9]/g, '');
  return `Cs${raw.slice(0, 18)}7!q`;
}

/** The Key Vault secret name for a mailbox password (letters, digits, dashes). PURE. */
export function secretNameFor(address) {
  return ('cold-mbx-' + String(address).toLowerCase().replace(/[^a-z0-9]+/g, '-')).slice(0, 120).replace(/-+$/, '');
}

const dollars = (c) => `$${(c / 100).toFixed(2)}`;

/**
 * Search, pick and price. Buys nothing.
 * @returns {Promise<object>} { ok, labels, availability, prices, pick, considered, overCap, cheapestOverCap, message }
 */
export async function searchColdDomain({ businessDomain, businessName, capCents = RENEWAL_CAP_CENTS }, { hostinger }) {
  const labels = candidateNames({ businessDomain, businessName });
  if (labels.length === 0) return { ok: false, error: 'no_candidates', message: 'No name to build sending domains from: give the business domain or name.' };
  const own = String(businessDomain || '').toLowerCase().replace(/^www\./, '');
  const availability = [];
  for (const label of labels) {
    const rows = await hostinger.checkDomainAvailability(label, [...COLD_TLDS]);
    if (!rows) return { ok: false, error: 'availability_failed', message: `Hostinger did not answer the availability check for ${label}.` };
    for (const r of rows) if (String(r.domain || '').toLowerCase() !== own) availability.push(r);
  }
  const catalog = [];
  for (const tld of COLD_TLDS) {
    const items = await hostinger.getCatalog({ category: 'DOMAIN', name: `.${tld.toUpperCase()}*` });
    if (Array.isArray(items)) catalog.push(...items);
  }
  const prices = priceTable(catalog);
  const missing = COLD_TLDS.filter((t) => !prices[t]);
  if (missing.length === COLD_TLDS.length) return { ok: false, error: 'no_prices', message: 'Hostinger did not return catalog prices for .com or .net.' };
  const order = availability.map((a) => String(a.domain || '').toLowerCase());
  const picked = pickCheapest(availability, prices, { capCents, order });
  let message;
  if (picked.pick) {
    message = `Cheapest under the cap: ${picked.pick.domain}, ${dollars(picked.pick.firstCents)} the first year, renews at ${dollars(picked.pick.renewCents)}.`;
  } else if (picked.cheapestOverCap) {
    const c = picked.cheapestOverCap;
    message = `Nothing to buy: every available .com/.net on Hostinger is over the ${dollars(capCents)}/yr cap. Cheapest was ${c.domain}, ${dollars(c.firstCents)} the first year, renews at ${dollars(c.renewCents)}.`;
  } else {
    message = 'Nothing to buy: none of the variations is available as .com or .net.';
  }
  return { ok: true, labels, availability, prices, ...picked, message };
}

/**
 * The whole job for one business. Dry run unless `confirm === true`.
 *
 * @param {object} args
 * @param {string} args.tenantId
 * @param {'essentials'|'growth'|'authority'} args.plan
 * @param {string} args.businessDomain   their current domain (searched for variations; never bought, never sent from)
 * @param {string} [args.businessName]
 * @param {string} [args.senderFirstName] [args.senderLastName]   mailbox names
 * @param {string} [args.forwardTo]      the business's website: the cold domain's web traffic goes there
 * @param {string} [args.dmarcReportTo]
 * @param {boolean} [args.confirm]       true = buy and set up; anything else = dry run
 * @param {number} [args.whoisProfileId] the WHOIS owner profile (default: COLD_SENDER_WHOIS_PROFILE_ID, else the account's organization profile)
 * @param {number} [args.hostingOrderId] the hosting plan the cold domain goes on for its free email
 * @param {object} deps  { hostinger, store, saveSecret, log }
 */
export async function provisionColdSender(args, deps) {
  const { tenantId, plan } = args || {};
  const { hostinger, store } = deps;
  const log = deps.log || (() => {});
  if (!/^[0-9a-f-]{36}$/i.test(String(tenantId || ''))) return { ok: false, error: 'bad_tenant', message: 'tenantId must be a business id.' };
  const mailboxCount = mailboxCountFor(plan);
  if (!mailboxCount) return { ok: false, error: 'bad_plan', message: 'plan must be essentials, growth or authority.' };

  const existing = store ? await store.findDomain(tenantId) : null;
  if (existing && existing.status === 'active') {
    const mailboxes = await store.listMailboxes(existing.cold_sender_domain_id);
    return { ok: true, dryRun: args.confirm !== true, already: true, domain: existing.domain, status: existing.status, mailboxes, message: `${existing.domain} is already set up.` };
  }

  // Search + pick (only when nothing has been bought yet).
  let pick = null;
  let search = null;
  if (!existing) {
    search = await searchColdDomain(args, { hostinger });
    if (!search.ok) return search;
    pick = search.pick;
    if (!pick) return { ok: false, error: 'nothing_under_cap', dryRun: args.confirm !== true, ...summary(search), message: search.message };
  }

  const domain = existing ? existing.domain : pick.domain;
  const localParts = mailboxLocalParts(mailboxCount, { firstName: args.senderFirstName, lastName: args.senderLastName });
  const plannedMailboxes = localParts.map((l) => `${l}@${domain}`);

  if (args.confirm !== true) {
    return {
      ok: true,
      dryRun: true,
      domain,
      pick,
      ...(search ? summary(search) : {}),
      firstYearCents: pick ? pick.firstCents : null,
      renewalCents: pick ? pick.renewCents : null,
      mailboxes: plannedMailboxes,
      mailboxPath: 'Hostinger Free Business Email on the hosting plan (website on the plan), 100 sent a day per mailbox, 50 used',
      dns: dnsRecordsFor(domain, { dmarcReportTo: args.dmarcReportTo }),
      message: (search ? search.message + ' ' : `Resuming ${domain} (${existing.status}). `) + 'Dry run: nothing bought. Run again with confirm to buy and set up.',
    };
  }

  // ── Buy (once) ────────────────────────────────────────────────────────────
  let row = existing;
  if (!row) {
    const whoisProfileId = await resolveWhoisProfile(args, hostinger);
    if (!whoisProfileId) return { ok: false, error: 'no_whois_profile', message: 'No WHOIS owner profile for .com/.net on the Hostinger account: set COLD_SENDER_WHOIS_PROFILE_ID or add one in hPanel.' };
    // Price check again right before buying: the cap is a hard stop.
    if (pick.firstCents > RENEWAL_CAP_CENTS || pick.renewCents > RENEWAL_CAP_CENTS) {
      return { ok: false, error: 'over_cap', message: `${domain} is over the $15/yr cap; not bought.` };
    }
    const bought = await hostinger.purchaseDomain({ domain, itemId: pick.itemId, whoisOwnerId: whoisProfileId });
    if (!bought || !bought.ok) {
      return { ok: false, error: 'purchase_failed', domain, message: `Hostinger refused the purchase of ${domain}: ${bought?.error || 'no answer'}` };
    }
    const status = bought.data?.status === 'completed' ? 'purchased' : 'payment_pending';
    row = await store.insertDomain({
      tenantId, domain, businessDomain: args.businessDomain || null, planKey: String(plan).toLowerCase(), status,
      catalogItemId: pick.itemId, firstYearCents: pick.firstCents, renewalCents: pick.renewCents,
      orderId: bought.data?.id != null ? String(bought.data.id) : null, subscriptionId: bought.data?.subscription_id || null,
      whoisProfileId,
    });
    log(`[coldSender] bought ${domain} for ${tenantId}: ${status}`);
    if (status === 'payment_pending') {
      return { ok: true, dryRun: false, domain, status, message: `${domain}: Hostinger is still processing the payment; the domain is not registered yet. Run again later.` };
    }
    await hostinger.enablePrivacyProtection(domain).catch(() => null);
    await hostinger.enableDomainLock(domain).catch(() => null);
  }

  // A payment that was still processing: carry on only once the domain is ours.
  if (row.status === 'payment_pending') {
    const info = await hostinger.getDomainInfo(domain).catch(() => null);
    const live = String(info?.status || info?.data?.status || '').toLowerCase();
    if (live !== 'active') {
      return { ok: true, dryRun: false, domain, status: 'payment_pending', message: `${domain}: the Hostinger payment is still processing (domain status "${live || 'unknown'}"). Run again later.` };
    }
    await hostinger.enablePrivacyProtection(domain).catch(() => null);
    await hostinger.enableDomainLock(domain).catch(() => null);
    row = await store.updateDomain(row.cold_sender_domain_id, { status: 'purchased' });
  }

  // ── DNS ───────────────────────────────────────────────────────────────────
  if (row.status === 'purchased') {
    const dns = await hostinger.createDnsRecords(domain, dnsRecordsFor(domain, { dmarcReportTo: args.dmarcReportTo }), true);
    if (!dns || !dns.ok) {
      await store.updateDomain(row.cold_sender_domain_id, { lastError: `DNS: ${dns?.error || 'no answer'}` });
      return { ok: false, error: 'dns_failed', domain, message: `${domain} is bought but its email DNS was not written: ${dns?.error || 'no answer'}. Run again.` };
    }
    if (args.forwardTo) await hostinger.createDomainForwarding({ domain, redirectUrl: args.forwardTo }).catch(() => null);
    row = await store.updateDomain(row.cold_sender_domain_id, { status: 'dns_set', lastError: null });
  }

  // ── Email service on the domain ───────────────────────────────────────────
  let orders = await hostinger.listMailOrders({ domain });
  let order = (orders || []).find((o) => String(o?.domain?.name || '').toLowerCase() === domain && o.status === 'active');
  if (!order && args.hostingOrderId) {
    await hostinger.startWebsiteSetup({ orderId: args.hostingOrderId, domain }).catch(() => null);
    orders = await hostinger.listMailOrders({ domain });
    order = (orders || []).find((o) => String(o?.domain?.name || '').toLowerCase() === domain && o.status === 'active');
  }
  if (!order) {
    row = await store.updateDomain(row.cold_sender_domain_id, { status: 'needs_mail_order', lastError: 'No Hostinger mail order on the domain yet' });
    return {
      ok: false, error: 'needs_mail_order', domain, status: 'needs_mail_order',
      message: `${domain} is bought and its DNS is set, but it has no Hostinger email yet and the Hostinger API cannot add one. In hPanel: Emails -> the domain -> set up the free email (or add the domain as a website on the hosting plan). Then run this again to make the ${mailboxCount} mailbox(es).`,
    };
  }

  // ── Mailboxes ─────────────────────────────────────────────────────────────
  const made = [];
  const have = new Set(((await store.listMailboxes(row.cold_sender_domain_id)) || []).map((m) => m.address));
  for (const local of localParts) {
    const address = `${local}@${domain}`;
    if (have.has(address)) { made.push({ address, already: true }); continue; }
    const password = makePassword();
    const created = await hostinger.createMailbox({ orderId: order.id, localPart: local, password });
    if (!created || !created.ok) {
      await store.updateDomain(row.cold_sender_domain_id, { mailOrderId: order.id, lastError: `Mailbox ${address}: ${created?.error || 'no answer'}` });
      return { ok: false, error: 'mailbox_failed', domain, made, message: `Hostinger refused the mailbox ${address}: ${created?.error || 'no answer'}. Run again.` };
    }
    const secretName = secretNameFor(address);
    await deps.saveSecret(secretName, password);
    await store.insertMailbox({
      coldSenderDomainId: row.cold_sender_domain_id, tenantId, address,
      providerMailboxId: created.data?.id || null, passwordSecretName: secretName, ...HOSTINGER_MAIL, dailyCap: DAILY_CAP,
    });
    made.push({ address });
  }
  await store.updateDomain(row.cold_sender_domain_id, { status: 'active', mailOrderId: order.id, lastError: null });
  return { ok: true, dryRun: false, domain, status: 'active', mailboxes: made, message: `${domain} is ready: ${made.length} mailbox(es), ${DAILY_CAP} cold sends a day each after the ramp (20, then +5 a day).` };
}

function summary(search) {
  return {
    labels: search.labels,
    available: search.availability.filter((a) => a.is_available === true).map((a) => a.domain),
    considered: search.considered,
    overCap: search.overCap,
    cheapestOverCap: search.cheapestOverCap,
    prices: search.prices,
  };
}

async function resolveWhoisProfile(args, hostinger) {
  const fromArgs = Number(args.whoisProfileId || process.env.COLD_SENDER_WHOIS_PROFILE_ID);
  if (Number.isInteger(fromArgs) && fromArgs > 0) return fromArgs;
  const list = await hostinger.listWhoisProfiles();
  const rows = Array.isArray(list) ? list : (list?.data || []);
  const ok = rows.filter((w) => COLD_TLDS.includes(String(w.tld || '').toLowerCase()));
  const org = ok.find((w) => w.entity_type === 'organization') || ok[0];
  return org?.id || null;
}

/** The SQL store (iadm_services, migration 104). `getPool` returns an mssql pool. */
export function makeColdSenderStore(getPool, sql) {
  return {
    async findDomain(tenantId) {
      const pool = await getPool();
      const r = await pool.request().input('t', sql.UniqueIdentifier, tenantId).query(`
        SELECT TOP 1 * FROM arion.cold_sender_domain
         WHERE tenant_id = @t AND status <> 'retired' AND status <> 'failed'
         ORDER BY created_at DESC`);
      return r.recordset[0] || null;
    },
    async listMailboxes(domainId) {
      const pool = await getPool();
      const r = await pool.request().input('d', sql.Int, domainId).query(`
        SELECT cold_sender_mailbox_id, address, smtp_host, smtp_port, imap_host, imap_port, daily_cap, ramp_started_on, status
          FROM arion.cold_sender_mailbox WHERE cold_sender_domain_id = @d ORDER BY cold_sender_mailbox_id`);
      return r.recordset;
    },
    async insertDomain(d) {
      const pool = await getPool();
      const r = await pool.request()
        .input('t', sql.UniqueIdentifier, d.tenantId).input('domain', sql.NVarChar(253), d.domain)
        .input('bd', sql.NVarChar(253), d.businessDomain).input('plan', sql.NVarChar(20), d.planKey)
        .input('status', sql.NVarChar(30), d.status).input('item', sql.NVarChar(120), d.catalogItemId)
        .input('fy', sql.Int, d.firstYearCents).input('rn', sql.Int, d.renewalCents)
        .input('order', sql.NVarChar(60), d.orderId).input('sub', sql.NVarChar(60), d.subscriptionId)
        .input('whois', sql.Int, d.whoisProfileId)
        .query(`
          INSERT INTO arion.cold_sender_domain (tenant_id, domain, business_domain, plan_key, status, catalog_item_id,
                 first_year_cents, renewal_cents, order_id, subscription_id, whois_profile_id, purchased_at)
          OUTPUT INSERTED.*
          VALUES (@t, @domain, @bd, @plan, @status, @item, @fy, @rn, @order, @sub, @whois, SYSUTCDATETIME())`);
      return r.recordset[0];
    },
    async updateDomain(id, { status, mailOrderId, lastError } = {}) {
      const pool = await getPool();
      const r = await pool.request().input('id', sql.Int, id)
        .input('status', sql.NVarChar(30), status ?? null)
        .input('mo', sql.NVarChar(60), mailOrderId ?? null)
        .input('err', sql.NVarChar(1000), lastError === undefined ? null : (lastError === null ? null : String(lastError).slice(0, 1000)))
        .input('setErr', sql.Bit, lastError === undefined ? 0 : 1)
        .query(`
          UPDATE arion.cold_sender_domain
             SET status = COALESCE(@status, status),
                 mail_order_id = COALESCE(@mo, mail_order_id),
                 last_error = CASE WHEN @setErr = 1 THEN @err ELSE last_error END,
                 updated_at = SYSUTCDATETIME()
          OUTPUT INSERTED.*
           WHERE cold_sender_domain_id = @id`);
      return r.recordset[0];
    },
    async insertMailbox(m) {
      const pool = await getPool();
      await pool.request()
        .input('d', sql.Int, m.coldSenderDomainId).input('t', sql.UniqueIdentifier, m.tenantId)
        .input('a', sql.NVarChar(320), m.address).input('pid', sql.NVarChar(60), m.providerMailboxId)
        .input('sh', sql.NVarChar(120), m.smtpHost).input('sp', sql.Int, m.smtpPort)
        .input('ih', sql.NVarChar(120), m.imapHost).input('ip', sql.Int, m.imapPort)
        .input('sec', sql.NVarChar(127), m.passwordSecretName).input('cap', sql.Int, m.dailyCap)
        .query(`
          INSERT INTO arion.cold_sender_mailbox (cold_sender_domain_id, tenant_id, address, provider_mailbox_id,
                 smtp_host, smtp_port, imap_host, imap_port, password_secret_name, daily_cap)
          VALUES (@d, @t, @a, @pid, @sh, @sp, @ih, @ip, @sec, @cap)`);
    },
  };
}

/**
 * The real seams: lib/hostinger.js (token HOSTINGER_API_TOKEN, the Key Vault
 * reference to arion-hosting-api-token on app-arion-api-prod), the iadm_services
 * store, and Key Vault for mailbox passwords (COLD_SENDER_KEY_VAULT_URI, else
 * KEY_VAULT_URI, else kv-iadm-prod). Imported lazily so the tests never load them.
 */
export async function defaultColdSenderDeps() {
  const hostinger = await import('./hostinger.js');
  const { default: sql } = await import('mssql');
  const { getServicesPool } = await import('../db/servicesPool.js');
  let kv = null;
  async function saveSecret(name, value) {
    if (!kv) {
      const { SecretClient } = await import('@azure/keyvault-secrets');
      const { DefaultAzureCredential } = await import('@azure/identity');
      kv = new SecretClient(process.env.COLD_SENDER_KEY_VAULT_URI || process.env.KEY_VAULT_URI || 'https://kv-iadm-prod.vault.azure.net/', new DefaultAzureCredential());
    }
    await kv.setSecret(name, value, { contentType: 'cold-sender mailbox password', tags: { app: 'arion-cold-sender' } });
  }
  return { hostinger, store: makeColdSenderStore(getServicesPool, sql), saveSecret, log: (m) => console.log(m) };
}
