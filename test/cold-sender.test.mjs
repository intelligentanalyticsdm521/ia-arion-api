// test/cold-sender.test.mjs — lib/coldSender.js with a mocked Hostinger client
// and an in-memory store (no network, no database).
//
// Pins Brandon's rules (27 Oct 2026, reference_cold_email_rules): variations of
// the business's own domain; .com/.net only; the cheapest available whose first
// year AND renewal are <= $15 (refuse otherwise); nothing bought without
// confirm === true; Hostinger Email DNS; mailboxes 1/2/3 by plan; ramp 20 +5 to 50.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  candidateNames, baseLabel, priceTable, pickCheapest, mailboxCountFor, mailboxLocalParts,
  dnsRecordsFor, dailyCapFor, makePassword, secretNameFor, provisionColdSender, RENEWAL_CAP_CENTS,
} from '../lib/coldSender.js';

const IA = '8C9527B9-8999-4B31-A306-F3D4CCC39FBD';

// The live catalog shape (read 27 Oct 2026): .com 9.99 first / 19.99 renew, .net 14.99 / 17.99.
const LIVE_CATALOG = {
  com: [{ id: 'hostingercom-domain-com', prices: [
    { id: 'hostingercom-domain-com-usd-1y', price: 1999, first_period_price: 999, period: 1, period_unit: 'year' },
    { id: 'hostingercom-domain-com-usd-3y', price: 5997, first_period_price: 3999, period: 3, period_unit: 'year' }] },
  { id: 'hostingercom-domaintransfer-com', prices: [{ id: 'x', price: 999, first_period_price: 0, period: 0, period_unit: '' }] }],
  net: [{ id: 'hostingercom-domain-net', prices: [{ id: 'hostingercom-domain-net-usd-1y', price: 1799, first_period_price: 1499, period: 1, period_unit: 'year' }] }],
};
const UNDER_CAP_CATALOG = {
  com: [{ id: 'hostingercom-domain-com', prices: [{ id: 'hostingercom-domain-com-usd-1y', price: 1199, first_period_price: 1099, period: 1, period_unit: 'year' }] }],
  net: [{ id: 'hostingercom-domain-net', prices: [{ id: 'hostingercom-domain-net-usd-1y', price: 1299, first_period_price: 999, period: 1, period_unit: 'year' }] }],
};

function mockHostinger({ catalog = UNDER_CAP_CATALOG, taken = [], mailOrderAfterSetup = true, purchaseStatus = 'completed' } = {}) {
  const calls = [];
  const mailOrders = [];
  const h = {
    calls,
    async checkDomainAvailability(label, tlds) {
      calls.push(['availability', label, tlds]);
      return tlds.map((t) => ({ domain: `${label}.${t}`, is_available: !taken.includes(`${label}.${t}`), is_alternative: false, restriction: null }));
    },
    async getCatalog({ name }) { calls.push(['catalog', name]); return name === '.COM*' ? catalog.com : catalog.net; },
    async listWhoisProfiles() { return [{ id: 11, tld: 'com', entity_type: 'individual' }, { id: 22, tld: 'com', entity_type: 'organization' }]; },
    async purchaseDomain(a) { calls.push(['purchase', a]); return { ok: true, data: { id: 555, subscription_id: 'SUB1', status: purchaseStatus } }; },
    async enablePrivacyProtection(d) { calls.push(['privacy', d]); return { ok: true }; },
    async enableDomainLock(d) { calls.push(['lock', d]); return { ok: true }; },
    async getDomainInfo(d) { calls.push(['info', d]); return { status: 'active' }; },
    async createDnsRecords(d, recs, ow) { calls.push(['dns', d, recs.length, ow]); return { ok: true }; },
    async createDomainForwarding(a) { calls.push(['forward', a]); return { ok: true }; },
    async listMailOrders({ domain }) { calls.push(['mailOrders', domain]); return mailOrders.filter((o) => o.domain.name === domain); },
    async startWebsiteSetup({ orderId, domain }) {
      calls.push(['website', orderId, domain]);
      if (mailOrderAfterSetup) mailOrders.push({ id: 'ORnew', status: 'active', domain: { name: domain } });
      return { ok: true };
    },
    async createMailbox(a) { calls.push(['mailbox', a.orderId, a.localPart]); return { ok: true, data: { id: 'AC' + a.localPart } }; },
  };
  return h;
}

function memStore() {
  const domains = []; const mailboxes = []; let id = 0;
  return {
    domains, mailboxes,
    async findDomain(t) { return domains.find((d) => d.tenant_id === t && !['retired', 'failed'].includes(d.status)) || null; },
    async listMailboxes(did) { return mailboxes.filter((m) => m.cold_sender_domain_id === did); },
    async insertDomain(d) { const row = { cold_sender_domain_id: ++id, tenant_id: d.tenantId, domain: d.domain, status: d.status, ...d }; domains.push(row); return row; },
    async updateDomain(did, p) { const r = domains.find((d) => d.cold_sender_domain_id === did); if (p.status) r.status = p.status; if (p.mailOrderId) r.mail_order_id = p.mailOrderId; if (p.lastError !== undefined) r.last_error = p.lastError; return r; },
    async insertMailbox(m) { mailboxes.push({ cold_sender_domain_id: m.coldSenderDomainId, address: m.address, ...m }); },
  };
}

const secrets = new Map();
const deps = (h, store) => ({ hostinger: h, store, saveSecret: async (n, v) => secrets.set(n, v) });

test('candidateNames: variations of the business domain, never the domain itself', () => {
  const names = candidateNames({ businessDomain: 'https://www.intelligentanalyticsdm.com/', businessName: 'Intelligent Analytics' });
  assert.ok(names.length >= 4 && names.length <= 8);
  assert.ok(names.includes('getintelligentanalyticsdm'));
  assert.ok(!names.includes('intelligentanalyticsdm'));
  for (const n of names) assert.match(n, /^[a-z0-9-]+$/);
  assert.equal(baseLabel('acme.co.uk'), 'acme');
  assert.deepEqual(candidateNames({}), []);
});

test('priceTable reads the 1-year first price and the renewal from the catalog', () => {
  const t = priceTable([...LIVE_CATALOG.com, ...LIVE_CATALOG.net]);
  assert.deepEqual(t.com, { itemId: 'hostingercom-domain-com-usd-1y', firstCents: 999, renewCents: 1999 });
  assert.deepEqual(t.net, { itemId: 'hostingercom-domain-net-usd-1y', firstCents: 1499, renewCents: 1799 });
});

test('pickCheapest refuses anything whose renewal is over $15 (the live Hostinger prices)', () => {
  const t = priceTable([...LIVE_CATALOG.com, ...LIVE_CATALOG.net]);
  const r = pickCheapest([{ domain: 'getacme.com', is_available: true }, { domain: 'getacme.net', is_available: true }], t);
  assert.equal(r.pick, null);
  assert.equal(r.cheapestOverCap.domain, 'getacme.com');
  assert.equal(RENEWAL_CAP_CENTS, 1500);
});

test('pickCheapest picks the absolute cheapest available under the cap, skipping taken and alternatives', () => {
  const t = priceTable([...UNDER_CAP_CATALOG.com, ...UNDER_CAP_CATALOG.net]);
  const r = pickCheapest([
    { domain: 'getacme.com', is_available: true }, { domain: 'getacme.net', is_available: false },
    { domain: 'tryacme.net', is_available: true }, { domain: 'acme.xyz', is_available: true },
    { domain: 'zzacme.net', is_available: true, is_alternative: true },
  ], t, { order: ['getacme.com', 'tryacme.net'] });
  assert.equal(r.pick.domain, 'tryacme.net');
  assert.equal(r.pick.firstCents, 999);
  assert.equal(r.considered.length, 2);
});

test('mailboxes by plan: Essentials 1, Growth 2, Authority 3; anything else refused', () => {
  assert.equal(mailboxCountFor('Essentials'), 1);
  assert.equal(mailboxCountFor('growth'), 2);
  assert.equal(mailboxCountFor('authority'), 3);
  assert.equal(mailboxCountFor('business'), null);
  assert.deepEqual(mailboxLocalParts(3, { firstName: 'Brandon', lastName: 'Sheriff' }), ['brandon', 'brandon.sheriff', 'bsheriff']);
  assert.deepEqual(mailboxLocalParts(2), ['hello', 'team']);
});

test('DNS: Hostinger MX, SPF, three DKIM CNAMEs, DMARC p=none', () => {
  const r = dnsRecordsFor('getacme.com', { dmarcReportTo: 'dmarc@ia-dm.com' });
  assert.equal(r.filter((x) => x.type === 'MX').length, 2);
  assert.ok(r.some((x) => x.type === 'TXT' && x.name === '@' && x.content === 'v=spf1 include:_spf.mail.hostinger.com ~all'));
  assert.equal(r.filter((x) => x.name.endsWith('._domainkey')).length, 3);
  assert.ok(r.some((x) => x.name === '_dmarc' && x.content.startsWith('v=DMARC1; p=none') && x.content.includes('rua=mailto:dmarc@ia-dm.com')));
});

test('ramp: 20 on day one, +5 a sending day, 50 at most; an existing mailbox starts at 50', () => {
  assert.equal(dailyCapFor({ sendingDaysBefore: 0 }), 20);
  assert.equal(dailyCapFor({ sendingDaysBefore: 1 }), 25);
  assert.equal(dailyCapFor({ sendingDaysBefore: 6 }), 50);
  assert.equal(dailyCapFor({ sendingDaysBefore: 30 }), 50);
  assert.equal(dailyCapFor({ isNew: false }), 50);
});

test('passwords meet Hostinger rules; secret names are Key Vault safe', () => {
  for (let i = 0; i < 20; i++) {
    const p = makePassword();
    assert.ok(p.length >= 8 && p.length <= 50 && /[A-Z]/.test(p) && /[a-z]/.test(p) && /\d/.test(p) && /[^A-Za-z0-9]/.test(p));
  }
  assert.match(secretNameFor('brandon.sheriff@getia.com'), /^[a-z0-9-]+$/);
});

test('dry run (no confirm) answers the pick and price and buys nothing', async () => {
  const h = mockHostinger(); const store = memStore();
  const r = await provisionColdSender({ tenantId: IA, plan: 'authority', businessDomain: 'intelligentanalyticsdm.com', businessName: 'Intelligent Analytics' }, deps(h, store));
  assert.equal(r.ok, true);
  assert.equal(r.dryRun, true);
  assert.ok(r.domain.endsWith('.net'));
  assert.equal(r.firstYearCents, 999);
  assert.equal(r.mailboxes.length, 3);
  assert.equal(h.calls.filter((c) => c[0] === 'purchase').length, 0);
  assert.equal(h.calls.filter((c) => ['dns', 'mailbox', 'website'].includes(c[0])).length, 0);
  assert.equal(store.domains.length, 0);
});

test('confirm: "yes" (not true) is still a dry run', async () => {
  const h = mockHostinger(); const store = memStore();
  const r = await provisionColdSender({ tenantId: IA, plan: 'growth', businessDomain: 'acme.com', confirm: 'yes' }, deps(h, store));
  assert.equal(r.dryRun, true);
  assert.equal(h.calls.filter((c) => c[0] === 'purchase').length, 0);
});

test('live Hostinger prices: nothing under the cap, refused, nothing bought even with confirm', async () => {
  const h = mockHostinger({ catalog: LIVE_CATALOG }); const store = memStore();
  const r = await provisionColdSender({ tenantId: IA, plan: 'authority', businessDomain: 'intelligentanalyticsdm.com', confirm: true }, deps(h, store));
  assert.equal(r.ok, false);
  assert.equal(r.error, 'nothing_under_cap');
  assert.match(r.message, /over the \$15\.00\/yr cap/);
  assert.equal(h.calls.filter((c) => c[0] === 'purchase').length, 0);
  assert.equal(store.domains.length, 0);
});

test('confirm: buys once, writes DNS, gets the free mail order, makes the plan\'s mailboxes, records them', async () => {
  const h = mockHostinger(); const store = memStore(); secrets.clear();
  const r = await provisionColdSender({
    tenantId: IA, plan: 'growth', businessDomain: 'acme.com', businessName: 'Acme', senderFirstName: 'Pat', senderLastName: 'Lee',
    hostingOrderId: 1005272641, forwardTo: 'https://acme.com', confirm: true,
  }, deps(h, store));
  assert.equal(r.ok, true, r.message);
  assert.equal(r.status, 'active');
  const buys = h.calls.filter((c) => c[0] === 'purchase');
  assert.equal(buys.length, 1);
  assert.equal(buys[0][1].whoisOwnerId, 22);                 // the organization profile
  assert.match(buys[0][1].itemId, /-usd-1y$/);
  assert.ok(h.calls.some((c) => c[0] === 'dns' && c[3] === true));
  assert.ok(h.calls.some((c) => c[0] === 'website' && c[1] === 1005272641));
  assert.equal(h.calls.filter((c) => c[0] === 'mailbox').length, 2);
  assert.equal(store.domains[0].status, 'active');
  assert.equal(store.mailboxes.length, 2);
  assert.deepEqual(store.mailboxes.map((m) => m.address.split('@')[0]), ['pat', 'pat.lee']);
  assert.equal(store.mailboxes[0].dailyCap, 50);
  assert.equal(secrets.size, 2);
  for (const m of store.mailboxes) assert.ok(!('password' in m));

  // Run again: nothing bought twice.
  const again = await provisionColdSender({ tenantId: IA, plan: 'growth', businessDomain: 'acme.com', confirm: true }, deps(h, store));
  assert.equal(again.already, true);
  assert.equal(h.calls.filter((c) => c[0] === 'purchase').length, 1);
});

test('no mail order on the domain: stops at needs_mail_order and says so; resumes later without buying again', async () => {
  const h = mockHostinger({ mailOrderAfterSetup: false }); const store = memStore();
  const r = await provisionColdSender({ tenantId: IA, plan: 'essentials', businessDomain: 'acme.com', confirm: true }, deps(h, store));
  assert.equal(r.ok, false);
  assert.equal(r.error, 'needs_mail_order');
  assert.match(r.message, /cannot add one/);
  assert.equal(store.domains[0].status, 'needs_mail_order');
  assert.equal(store.mailboxes.length, 0);
  // The mail order shows up (set up in hPanel); the next run makes the mailbox.
  h.startWebsiteSetup = async ({ domain }) => ({ ok: true });
  const orig = h.listMailOrders;
  h.listMailOrders = async ({ domain }) => [{ id: 'ORhp', status: 'active', domain: { name: domain } }];
  const r2 = await provisionColdSender({ tenantId: IA, plan: 'essentials', businessDomain: 'acme.com', confirm: true }, deps(h, store));
  assert.equal(r2.status, 'active');
  assert.equal(store.mailboxes.length, 1);
  assert.equal(h.calls.filter((c) => c[0] === 'purchase').length, 1);
  h.listMailOrders = orig;
});

test('payment still processing (202-style): recorded as payment_pending, no DNS until the domain is active', async () => {
  const h = mockHostinger({ purchaseStatus: 'processing' }); const store = memStore();
  const r = await provisionColdSender({ tenantId: IA, plan: 'essentials', businessDomain: 'acme.com', confirm: true }, deps(h, store));
  assert.equal(r.status, 'payment_pending');
  assert.equal(h.calls.filter((c) => c[0] === 'dns').length, 0);
  h.getDomainInfo = async () => ({ status: 'pending' });
  const r2 = await provisionColdSender({ tenantId: IA, plan: 'essentials', businessDomain: 'acme.com', confirm: true }, deps(h, store));
  assert.equal(r2.status, 'payment_pending');
  assert.equal(h.calls.filter((c) => c[0] === 'purchase').length, 1);
});

test('bad plan and bad tenant are refused before any Hostinger call', async () => {
  const h = mockHostinger(); const store = memStore();
  assert.equal((await provisionColdSender({ tenantId: IA, plan: 'pro', businessDomain: 'acme.com' }, deps(h, store))).error, 'bad_plan');
  assert.equal((await provisionColdSender({ tenantId: 'x', plan: 'growth', businessDomain: 'acme.com' }, deps(h, store))).error, 'bad_tenant');
  assert.equal(h.calls.length, 0);
});

test('route: fails closed without PLATFORM_INTERNAL_TOKEN, refuses a wrong token, dry-runs a JSON-string confirm', async () => {
  const express = (await import('express')).default;
  const { createColdSenderRouter } = await import('../routes/internal/coldSender.js');
  const h = mockHostinger(); const store = memStore();
  const serve = async (env) => {
    const app = express();
    app.use('/internal/cold-sender', createColdSenderRouter({ env, getDeps: async () => deps(h, store) }));
    const srv = app.listen(0); await new Promise((r) => srv.once('listening', r));
    return { srv, url: `http://127.0.0.1:${srv.address().port}/internal/cold-sender` };
  };
  const body = JSON.stringify({ tenantId: IA, plan: 'authority', businessDomain: 'acme.com', confirm: 'true' });
  const a = await serve({});
  const r1 = await fetch(`${a.url}/provision`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
  assert.equal(r1.status, 503); a.srv.close();
  const b = await serve({ PLATFORM_INTERNAL_TOKEN: 'tok' });
  const r2 = await fetch(`${b.url}/provision`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-internal-token': 'nope' }, body });
  assert.equal(r2.status, 401);
  const r3 = await fetch(`${b.url}/provision`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-internal-token': 'tok' }, body });
  const j3 = await r3.json();
  assert.equal(r3.status, 200);
  assert.equal(j3.dryRun, true);
  assert.equal(h.calls.filter((c) => c[0] === 'purchase').length, 0);
  b.srv.close();
});
