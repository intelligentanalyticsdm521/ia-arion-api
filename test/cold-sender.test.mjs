// test/cold-sender.test.mjs — lib/coldSender.js with a mocked Hostinger client
// and an in-memory store (no network, no database).
//
// Pins Brandon's final rules (27 Oct 2026): Hostinger only; renewal (and first
// year) <= $19.99; the cheapest qualifying wins; .com/.net only, the spam
// endings never; SHORT names from the domain label only; nothing bought without
// confirm === true and only the domain the owner OK'd; Hostinger Email DNS; the
// free mail order claimed in hPanel (the API cannot); mailboxes 1/2/3 by plan with
// the owner's name, forwarded to the real inbox; passwords encrypted; ramp 20 +5 to 50.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  candidateNames, ownSearchNames, baseLabel, priceTable, pickCheapest, mailboxCountFor, mailboxLocalParts,
  dnsRecordsFor, dailyCapFor, makePassword, encryptPassword, decryptPassword, provisionColdSender,
  allowedEnding, CAP_CENTS, BLOCKED_TLDS,
} from '../lib/coldSender.js';

const IA = '8C9527B9-8999-4B31-A306-F3D4CCC39FBD';
const KEY = crypto.randomBytes(32).toString('base64');
const ENV = { COLD_SENDER_MAILBOX_KEY: KEY };

const item = (tld, first, renew) => ({ id: `hostingercom-domain-${tld}`, prices: [{ id: `hostingercom-domain-${tld}-usd-1y`, price: renew, first_period_price: first, period: 1, period_unit: 'year' }] });
// The live catalog (read 27 Oct 2026).
const LIVE = { com: [item('com', 999, 1999), { id: 'hostingercom-domaintransfer-com', prices: [] }], net: [item('net', 1499, 1799)], co: [item('co', 2799, 3499)], us: [item('us', 899, 899)] };

function mockHostinger({ catalog = LIVE, taken = [], mailOrder = 'active', purchaseStatus = 'completed' } = {}) {
  const calls = [];
  const h = {
    calls,
    async checkDomainAvailability(label, tlds) {
      calls.push(['availability', label, tlds]);
      return tlds.map((t) => ({ domain: `${label}.${t}`, is_available: !taken.includes(`${label}.${t}`), is_alternative: false, restriction: null }));
    },
    async getCatalog({ name }) { calls.push(['catalog', name]); return catalog[name.slice(1, -1).toLowerCase()] || []; },
    async listWhoisProfiles() { return [{ id: 11, tld: 'com', entity_type: 'individual' }, { id: 22, tld: 'com', entity_type: 'organization' }]; },
    async purchaseDomain(a) { calls.push(['purchase', a]); return { ok: true, data: { id: 555, subscription_id: 'SUB1', status: purchaseStatus } }; },
    async enablePrivacyProtection(d) { calls.push(['privacy', d]); return { ok: true }; },
    async enableDomainLock(d) { calls.push(['lock', d]); return { ok: true }; },
    async getDomainInfo(d) { calls.push(['info', d]); return { status: 'active' }; },
    async createDnsRecords(d, recs, ow) { calls.push(['dns', d, recs.length, ow]); return { ok: true }; },
    async createDomainForwarding(a) { calls.push(['forward', a]); return { ok: true }; },
    async listMailOrders({ domain }) { calls.push(['mailOrders', domain]); return mailOrder ? [{ id: 'ORfree', status: mailOrder, domain: { name: domain } }] : []; },
    async createMailbox(a) { calls.push(['mailbox', a.orderId, a.localPart, a.password]); return { ok: true, data: { id: 'AC' + a.localPart } }; },
    async createForwarder(a) { calls.push(['forwarder', a]); return { ok: true, data: { id: 'FW' + a.mailboxId } }; },
  };
  return h;
}

function memStore() {
  const domains = []; const mailboxes = []; let id = 0;
  return {
    domains, mailboxes,
    async findDomain(t) { return domains.find((d) => d.tenant_id === t && !['retired', 'failed'].includes(d.status)) || null; },
    async listMailboxes(did) { return mailboxes.filter((m) => m.cold_sender_domain_id === did); },
    async insertDomain(d) { const row = { cold_sender_domain_id: ++id, tenant_id: d.tenantId, domain: d.domain, status: d.status, owner_name: d.ownerName, reply_to: d.replyTo, ...d }; domains.push(row); return row; },
    async updateDomain(did, p) { const r = domains.find((d) => d.cold_sender_domain_id === did); if (p.status) r.status = p.status; if (p.mailOrderId) r.mail_order_id = p.mailOrderId; if (p.lastError !== undefined) r.last_error = p.lastError; return r; },
    async insertMailbox(m) { mailboxes.push({ cold_sender_domain_id: m.coldSenderDomainId, address: m.address, ...m }); },
  };
}

const deps = (h, store, env = ENV) => ({ hostinger: h, store, env });
const base = { tenantId: IA, plan: 'authority', businessDomain: 'intelligentanalyticsdm.com', ownerName: 'Brandon Sheriff', replyTo: 'brandon.sheriff@ia-dm.com' };

test('names: their own domain label first (acme.net for acme.com), then SHORT variations; never the business name', () => {
  const names = candidateNames({ businessDomain: 'https://www.intelligentanalyticsdm.com/', businessName: 'Intelligent Analytics and Data Management' });
  assert.deepEqual(names, ['intelligentanalyticsdm', 'getintelligentanalyticsdm', 'tryintelligentanalyticsdm', 'withintelligentanalyticsdm', 'intelligentanalyticsdmhq', 'intelligentanalyticsdmteam', 'intelligentanalyticsdmmail']);
  for (const n of names) assert.ok(n.length <= 30 && !n.includes('management'));
  assert.deepEqual(candidateNames({ businessDomain: 'rollinginitllc.com' }).slice(0, 3), ['rollinginitllc', 'getrollinginitllc', 'tryrollinginitllc']);
  // A label too long for a prefix keeps only the variations that fit.
  assert.ok(candidateNames({ businessDomain: 'abcdefghijklmnopqrstuvwxyz12.com' }).every((n) => n.length <= 30));
  assert.equal(baseLabel('acme.co.uk'), 'acme');
  assert.deepEqual(candidateNames({}), []);
  assert.deepEqual(ownSearchNames('Acme Pro!').slice(0, 2), ['acmepro', 'getacmepro']);
});

test('endings: .com and .net only; .co, .us and the spam endings never', () => {
  for (const t of ['com', 'net']) assert.ok(allowedEnding(`x.${t}`));
  for (const t of ['co', 'us']) assert.equal(allowedEnding(`x.${t}`), false, `.${t} is not a sending-domain ending`);
  for (const t of BLOCKED_TLDS) assert.equal(allowedEnding(`x.${t}`), false);
  for (const t of ['top', 'xyz', 'icu', 'click', 'cfd', 'sbs', 'bond', 'online', 'site', 'buzz', 'shop', 'biz', 'info']) assert.ok(BLOCKED_TLDS.includes(t), t);
});

test('cap: $19.99 a year, first year and renewal; cheapest renewal wins (.net over .com); a .co or .us is never picked', () => {
  assert.equal(CAP_CENTS, 1999);
  const t = priceTable([...LIVE.com, ...LIVE.net, ...LIVE.co, ...LIVE.us]);
  assert.deepEqual(Object.keys(t).sort(), ['com', 'net'], 'only .com and .net are priced');
  const r = pickCheapest(['com', 'net', 'co', 'us'].map((x) => ({ domain: `getacme.${x}`, is_available: true })), t);
  assert.equal(r.pick.domain, 'getacme.net');
  assert.deepEqual(r.considered.map((c) => c.domain), ['getacme.net', 'getacme.com']);
  assert.deepEqual(r.overCap, []);
  // Over the cap by a cent is refused.
  const over = pickCheapest([{ domain: 'getacme.com', is_available: true }], priceTable([item('com', 999, 2000)]));
  assert.equal(over.pick, null);
});

test('the availability check asks Hostinger for .com and .net only', async () => {
  const h = mockHostinger(); const store = memStore();
  await provisionColdSender({ ...base }, deps(h, store));
  const asked = h.calls.filter((c) => c[0] === 'availability');
  assert.ok(asked.length > 0 && asked.every((c) => JSON.stringify(c[2]) === JSON.stringify(['com', 'net'])));
});

test('mailboxes by plan, named after the owner; passwords meet Hostinger rules and round-trip encrypted', () => {
  assert.deepEqual([mailboxCountFor('Essentials'), mailboxCountFor('growth'), mailboxCountFor('authority'), mailboxCountFor('pro')], [1, 2, 3, null]);
  assert.deepEqual(mailboxLocalParts(3, { firstName: 'Brandon', lastName: 'Sheriff' }), ['brandon', 'brandon.sheriff', 'bsheriff']);
  for (let i = 0; i < 20; i++) {
    const p = makePassword();
    assert.ok(p.length >= 8 && p.length <= 50 && /[A-Z]/.test(p) && /[a-z]/.test(p) && /\d/.test(p) && /[^A-Za-z0-9]/.test(p));
    const enc = encryptPassword(p, ENV);
    assert.match(enc, /^v1:/);
    assert.ok(!enc.includes(p));
    assert.equal(decryptPassword(enc, ENV), p);
  }
  assert.throws(() => encryptPassword('x', {}), /COLD_SENDER_MAILBOX_KEY/);
});

test('DNS and ramp', () => {
  const r = dnsRecordsFor('getacme.net');
  assert.equal(r.filter((x) => x.type === 'MX').length, 2);
  assert.equal(r.filter((x) => x.name.endsWith('._domainkey')).length, 3);
  assert.ok(r.some((x) => x.name === '_dmarc' && x.content.startsWith('v=DMARC1; p=none')));
  assert.deepEqual([0, 1, 6, 30].map((d) => dailyCapFor({ sendingDaysBefore: d })), [20, 25, 50, 50]);
  assert.equal(dailyCapFor({ isNew: false }), 50);
});

test('dry run with the LIVE Hostinger prices: proposes the .net, buys nothing', async () => {
  const h = mockHostinger(); const store = memStore();
  const r = await provisionColdSender({ ...base }, deps(h, store));
  assert.equal(r.ok, true);
  assert.equal(r.dryRun, true);
  assert.equal(r.domain, 'intelligentanalyticsdm.net');
  assert.deepEqual(r.proposal, { domain: 'intelligentanalyticsdm.net', first_year_cents: 1499, renewal_cents: 1799 });
  assert.deepEqual(r.mailboxes, ['brandon@intelligentanalyticsdm.net', 'brandon.sheriff@intelligentanalyticsdm.net', 'bsheriff@intelligentanalyticsdm.net']);
  assert.equal(h.calls.filter((c) => ['purchase', 'dns', 'mailbox'].includes(c[0])).length, 0);
  assert.equal(store.domains.length, 0);
});

test('confirm: "true" (a string) is still a dry run', async () => {
  const h = mockHostinger(); const store = memStore();
  const r = await provisionColdSender({ ...base, confirm: 'true' }, deps(h, store));
  assert.equal(r.dryRun, true);
  assert.equal(h.calls.filter((c) => c[0] === 'purchase').length, 0);
});

test('confirm buys ONLY the domain the owner OK\'d: a changed pick is refused with the new proposal', async () => {
  const h = mockHostinger({ taken: ['intelligentanalyticsdm.net'] }); const store = memStore();
  const r = await provisionColdSender({ ...base, expectDomain: 'intelligentanalyticsdm.net', confirm: true }, deps(h, store));
  assert.equal(r.ok, false);
  assert.equal(r.error, 'pick_changed');
  assert.equal(r.proposal.domain, 'getintelligentanalyticsdm.net', 'their own name taken: the next name');
  assert.equal(h.calls.filter((c) => c[0] === 'purchase').length, 0);
});

test('no mailbox key: refused before buying', async () => {
  const h = mockHostinger(); const store = memStore();
  const r = await provisionColdSender({ ...base, expectDomain: 'intelligentanalyticsdm.net', confirm: true }, deps(h, store, {}));
  assert.equal(r.error, 'not_configured');
  assert.equal(h.calls.filter((c) => c[0] === 'purchase').length, 0);
});

test('confirm end to end: buys once, DNS, forward, mailboxes with the owner\'s name, forwarders, encrypted passwords', async () => {
  const h = mockHostinger(); const store = memStore();
  const r = await provisionColdSender({ ...base, plan: 'growth', expectDomain: 'intelligentanalyticsdm.net', forwardTo: 'https://intelligentanalyticsdm.com', confirm: true }, deps(h, store));
  assert.equal(r.ok, true, r.message);
  assert.equal(r.status, 'active');
  const buys = h.calls.filter((c) => c[0] === 'purchase');
  assert.equal(buys.length, 1);
  assert.equal(buys[0][1].domain, 'intelligentanalyticsdm.net');
  assert.equal(buys[0][1].itemId, 'hostingercom-domain-net-usd-1y');
  assert.equal(buys[0][1].whoisOwnerId, 22);
  assert.ok(h.calls.some((c) => c[0] === 'dns' && c[3] === true));
  assert.ok(h.calls.some((c) => c[0] === 'forward'));
  assert.equal(h.calls.filter((c) => c[0] === 'mailbox').length, 2);
  const fws = h.calls.filter((c) => c[0] === 'forwarder');
  assert.equal(fws.length, 2);
  assert.ok(fws.every((f) => f[1].destination === 'brandon.sheriff@ia-dm.com' && f[1].keepCopy === true));
  assert.deepEqual(store.mailboxes.map((m) => m.address.split('@')[0]), ['brandon', 'brandon.sheriff']);
  assert.ok(store.mailboxes.every((m) => m.displayName === 'Brandon Sheriff' && m.dailyCap === 50));
  const sentPw = h.calls.filter((c) => c[0] === 'mailbox').map((c) => c[3]);
  store.mailboxes.forEach((m, i) => { assert.ok(!JSON.stringify(m).includes(sentPw[i])); assert.equal(decryptPassword(m.passwordEnc, ENV), sentPw[i]); });
  const again = await provisionColdSender({ ...base, plan: 'growth', confirm: true }, deps(h, store));
  assert.equal(again.already, true);
  assert.equal(h.calls.filter((c) => c[0] === 'purchase').length, 1);
});

test('the free email is not claimed yet: stops at needs_mail_order with the hPanel step; the next run makes the mailboxes', async () => {
  const h = mockHostinger({ mailOrder: null }); const store = memStore();
  const r = await provisionColdSender({ ...base, plan: 'essentials', expectDomain: 'intelligentanalyticsdm.net', confirm: true }, deps(h, store));
  assert.equal(r.error, 'needs_mail_order');
  assert.match(r.message, /hPanel/);
  assert.equal(store.domains[0].status, 'needs_mail_order');
  assert.equal(store.mailboxes.length, 0);
  h.listMailOrders = async ({ domain }) => [{ id: 'ORfree', status: 'active', domain: { name: domain } }];
  const r2 = await provisionColdSender({ ...base, plan: 'essentials', confirm: true }, deps(h, store));
  assert.equal(r2.status, 'active');
  assert.equal(store.mailboxes.length, 1);
  assert.equal(store.mailboxes[0].displayName, 'Brandon Sheriff');
  assert.equal(h.calls.filter((c) => c[0] === 'purchase').length, 1);
});

test('a mail order still pending setup is not used', async () => {
  const h = mockHostinger({ mailOrder: 'pending_setup' }); const store = memStore();
  const r = await provisionColdSender({ ...base, plan: 'essentials', expectDomain: 'intelligentanalyticsdm.net', confirm: true }, deps(h, store));
  assert.equal(r.error, 'needs_mail_order');
  assert.equal(h.calls.filter((c) => c[0] === 'mailbox').length, 0);
});

test('the owner\'s own pick (the add-on): allowed ending, available, under the cap; anything else refused', async () => {
  const h = mockHostinger(); const store = memStore();
  assert.equal((await provisionColdSender({ ...base, chosenDomain: 'acmeteam.xyz', confirm: true }, deps(h, store))).error, 'ending_not_allowed');
  assert.equal((await provisionColdSender({ ...base, chosenDomain: 'acmeteam.co', confirm: true }, deps(h, store))).error, 'ending_not_allowed');
  assert.equal((await provisionColdSender({ ...base, chosenDomain: 'acmeteam.info', confirm: true }, deps(h, store))).error, 'ending_not_allowed');
  const ok = await provisionColdSender({ ...base, plan: 'essentials', chosenDomain: 'acmeteam.com', confirm: true }, deps(h, store));
  assert.equal(ok.status, 'active', ok.message);
  assert.equal(store.domains[0].domain, 'acmeteam.com');
  assert.equal(store.domains[0].chosenByOwner, true);
});

test('payment still processing: payment_pending, no DNS until the domain is active', async () => {
  const h = mockHostinger({ purchaseStatus: 'processing' }); const store = memStore();
  const r = await provisionColdSender({ ...base, expectDomain: 'intelligentanalyticsdm.net', confirm: true }, deps(h, store));
  assert.equal(r.status, 'payment_pending');
  assert.equal(h.calls.filter((c) => c[0] === 'dns').length, 0);
  h.getDomainInfo = async () => ({ status: 'pending' });
  const r2 = await provisionColdSender({ ...base, confirm: true }, deps(h, store));
  assert.equal(r2.status, 'payment_pending');
  assert.equal(h.calls.filter((c) => c[0] === 'purchase').length, 1);
});

test('bad plan and bad tenant are refused before any Hostinger call', async () => {
  const h = mockHostinger(); const store = memStore();
  assert.equal((await provisionColdSender({ ...base, plan: 'pro' }, deps(h, store))).error, 'bad_plan');
  assert.equal((await provisionColdSender({ ...base, tenantId: 'x' }, deps(h, store))).error, 'bad_tenant');
  assert.equal(h.calls.length, 0);
});

test('route: fails closed without the token, refuses a wrong token, dry-runs a string confirm, searches without buying', async () => {
  const express = (await import('express')).default;
  const { createColdSenderRouter } = await import('../routes/internal/coldSender.js');
  const h = mockHostinger(); const store = memStore();
  const serve = async (env) => {
    const app = express();
    app.use('/internal/cold-sender', createColdSenderRouter({ env, getDeps: async () => deps(h, store) }));
    const srv = app.listen(0); await new Promise((r) => srv.once('listening', r));
    return { srv, url: `http://127.0.0.1:${srv.address().port}/internal/cold-sender` };
  };
  const body = JSON.stringify({ ...base, confirm: 'true' });
  const a = await serve({});
  assert.equal((await fetch(`${a.url}/provision`, { method: 'POST', headers: { 'content-type': 'application/json' }, body })).status, 503);
  a.srv.close();
  const b = await serve({ PLATFORM_INTERNAL_TOKEN: 'tok' });
  assert.equal((await fetch(`${b.url}/provision`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-internal-token': 'nope' }, body })).status, 401);
  const r3 = await fetch(`${b.url}/provision`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-internal-token': 'tok' }, body });
  const j3 = await r3.json();
  assert.equal(r3.status, 200);
  assert.equal(j3.dryRun, true);
  const r4 = await fetch(`${b.url}/search`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-internal-token': 'tok' }, body: JSON.stringify({ tenantId: IA, query: 'acme' }) });
  const j4 = await r4.json();
  assert.equal(r4.status, 200);
  assert.ok(j4.results.length > 0 && j4.results.every((x) => x.renewal_cents <= 1999 && !x.domain.endsWith('.co')));
  assert.equal(h.calls.filter((c) => c[0] === 'purchase').length, 0);
  b.srv.close();
});

test('their own name wins over a variation, and the cheaper ending within one name (Brandon 28 Oct 2026)', () => {
  const t = priceTable([...LIVE.com, ...LIVE.net]);
  const r = pickCheapest([
    { domain: 'acme.net', is_available: true },
    { domain: 'getacme.com', is_available: true }, { domain: 'getacme.net', is_available: true },
  ], t, { order: ['acme.com', 'acme.net', 'getacme.com', 'getacme.net'] });
  assert.equal(r.pick.domain, 'acme.net', 'their own name first');
  assert.deepEqual(r.considered.map((c) => c.domain).slice(1), ['getacme.net', 'getacme.com'], 'then the cheaper ending of the next name');
});

test('mailbox names: the owner may choose them; bad or repeated names are refused', async () => {
  const { cleanMailboxNames } = await import('../lib/coldSender.js');
  assert.deepEqual(cleanMailboxNames(['Brandon', 'brandon.s', 'b.sheriff'], 3), ['brandon', 'brandon.s', 'b.sheriff']);
  assert.equal(cleanMailboxNames(['brandon', 'brandon'], 2), null, 'no repeats');
  assert.equal(cleanMailboxNames(['bad name'], 1), null);
  assert.equal(cleanMailboxNames(['a..b'], 1), null);
  assert.equal(cleanMailboxNames(['one'], 2), null, 'exactly the plan count');
  const h = mockHostinger(); const store = memStore();
  const dry = await provisionColdSender({ ...base, mailboxNames: ['brandon', 'brandon.s', 'b.sheriff'] }, deps(h, store));
  assert.ok(dry.mailboxes.every((m, i) => m.startsWith(['brandon@', 'brandon.s@', 'b.sheriff@'][i])), JSON.stringify(dry.mailboxes));
  const bad = await provisionColdSender({ ...base, mailboxNames: ['x y', 'z', 'w'] }, deps(h, store));
  assert.equal(bad.error, 'bad_mailbox_names');
});

test('WHOIS profiles without a .com/.net tag: the organization profile is used (2 Nov 2026: OK, set up failed silently)', async () => {
  const h = mockHostinger(); const store = memStore();
  h.listWhoisProfiles = async () => [{ id: 31, tld: null, entity_type: 'individual' }, { id: 42, tld: '', entity_type: 'organization' }];
  const r = await provisionColdSender({ ...base, plan: 'growth', expectDomain: 'intelligentanalyticsdm.net', confirm: true }, deps(h, store));
  assert.equal(r.ok, true, r.message);
  assert.equal(h.calls.filter((c) => c[0] === 'purchase')[0][1].whoisOwnerId, 42);
});

test('no WHOIS profiles at all: refused before buying', async () => {
  const h = mockHostinger(); const store = memStore();
  h.listWhoisProfiles = async () => null;
  const r = await provisionColdSender({ ...base, plan: 'growth', expectDomain: 'intelligentanalyticsdm.net', confirm: true }, deps(h, store));
  assert.equal(r.error, 'no_whois_profile');
  assert.equal(h.calls.filter((c) => c[0] === 'purchase').length, 0);
});
