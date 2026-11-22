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
  assert.match(r.message, /turned on for it by a person .*Hostinger account/);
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

/* ── 17 Nov 2026: do it in the Portal (scope SCOPE_COLD_SENDER_DO_IT_IN_THE_PORTAL_2026-11-17) ──
 * Brandon approved the mockup "as long as you can keep it as the select the
 * mailbox names". RED on review/1117 8e5d024: a 'failed' row was hidden and a
 * second domain was bought; a mailbox already in the order was refused every 10
 * minutes; the row was written AFTER the purchase, so two runs at once bought
 * twice; there was no automatic setup, no names step, no resend.
 *
 * MUTATION-CHECKED (the MUTANT tests compile a copy of lib/coldSender.js with
 * one guard removed; each must then break its check):
 *   - the 'failed' guard removed             -> a second domain is bought
 *   - the row written after the purchase      -> two runs at once buy twice
 *   - the names gate removed                  -> mailboxes made with names the owner never confirmed
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { confirmMailboxNames, resendConfirmation, isDuplicateRow, coldSenderHostinger, HPANEL_EMAIL_STEP } from '../lib/coldSender.js';

const here17 = path.dirname(fileURLToPath(import.meta.url));

/** The store as migration 177 makes it: one live row per business, a failed row is live, step times kept. */
function memStore177() {
  const domains = []; const mailboxes = []; let id = 0; const log = [];
  const live = (t) => domains.find((d) => d.tenant_id === t && d.status !== 'retired') || null;
  return {
    domains, mailboxes, log,
    async findDomain(t) { return live(t); },
    async listMailboxes(did) { return mailboxes.filter((m) => m.cold_sender_domain_id === did); },
    async insertDomain(d) {
      // UX_arion_csd_tenant_live
      if (live(d.tenantId)) { const e = new Error("Cannot insert duplicate key row in object 'arion.cold_sender_domain' with unique index 'UX_arion_csd_tenant_live'."); e.number = 2601; throw e; }
      const row = {
        cold_sender_domain_id: ++id, tenant_id: d.tenantId, domain: d.domain, status: d.status, plan_key: d.planKey, owner_name: d.ownerName, reply_to: d.replyTo,
        mailbox_names: d.mailboxNames ? JSON.stringify(d.mailboxNames) : null, auto_setup: !!d.autoSetup, names_confirmed_at: d.namesConfirmed === false ? null : 'now',
        order_id: d.orderId, mail_order_id: null, last_error: null,
      };
      domains.push(row); log.push(['insert', d.domain]); return row;
    },
    async releaseDomain(did) { const i = domains.findIndex((d) => d.cold_sender_domain_id === did && d.status === 'payment_pending' && !d.order_id); if (i >= 0) domains.splice(i, 1); log.push(['release', did]); },
    async updateDomain(did, p) {
      const r = domains.find((d) => d.cold_sender_domain_id === did);
      if (p.status) r.status = p.status;
      if (p.orderId) r.order_id = p.orderId;
      if (p.mailOrderId) r.mail_order_id = p.mailOrderId;
      if (p.lastError !== undefined) r.last_error = p.lastError;
      for (const [k, col] of [['registeredAt', 'registered_at'], ['dnsSetAt', 'dns_set_at'], ['mailOnAt', 'mail_on_at'], ['activeAt', 'active_at']]) if (p[k] && !r[col]) r[col] = 'now';
      if (p.confirmationSent) r.confirmation_sent_at = new Date(p.at || Date.now()).toISOString();
      return r;
    },
    async setMailboxNames(did, names) { const r = domains.find((d) => d.cold_sender_domain_id === did); r.mailbox_names = JSON.stringify(names); r.names_confirmed_at = 'now'; },
    async setForwarderConfirmed(did, address, c) { const m = mailboxes.find((x) => x.cold_sender_domain_id === did && x.address === address); if (m) m.forwarder_confirmed = c; },
    async insertMailbox(m) { mailboxes.push({ cold_sender_domain_id: m.coldSenderDomainId, address: m.address, provider_mailbox_id: m.providerMailboxId ?? null, forwarder_id: m.forwarderId, forwarder_confirmed: m.forwarderConfirmed ?? null, ...m }); },
    async setForwarderId(did, address, fwId) { const m = mailboxes.find((x) => x.cold_sender_domain_id === did && x.address === address); if (m) { m.forwarder_id = fwId; m.forwarder_confirmed = false; } },
  };
}

const OK17 = { ...base, expectDomain: 'intelligentanalyticsdm.net', confirm: true };
const buys = (h) => h.calls.filter((c) => c[0] === 'purchase').length;

test("a stopped ('failed') setup is never bought over: no search, no purchase, and the answer says a person has it", async () => {
  const h = mockHostinger(); const store = memStore177();
  await provisionColdSender(OK17, deps(h, store));
  assert.equal(buys(h), 1);
  store.domains[0].status = 'failed';
  const r = await provisionColdSender({ ...base, expectDomain: 'getintelligentanalyticsdm.net', confirm: true }, deps(h, store));
  assert.equal(r.ok, false);
  assert.equal(r.error, 'setup_stopped');
  assert.equal(buys(h), 1, 'never a second domain');
  assert.equal(store.domains.length, 1);
  // the dry run (the card's quote) says the same and offers nothing to OK
  const quote = await provisionColdSender({ ...base }, deps(h, store));
  assert.equal(quote.error, 'setup_stopped');
  assert.equal(quote.proposal, undefined);
});

test('NEVER TWICE: the row is written before the purchase, so of two runs at once only one buys', async () => {
  const h = mockHostinger(); const store = memStore177();
  // both runs pass the "no row yet" read before either writes
  const slow = { ...h, async purchaseDomain(a) { await new Promise((r) => setTimeout(r, 20)); return h.purchaseDomain(a); } };
  const [a, b] = await Promise.all([
    provisionColdSender(OK17, deps(slow, store)),
    provisionColdSender({ ...OK17, auto: true }, deps(slow, store)),
  ]);
  assert.equal(buys(h), 1, 'one purchase');
  assert.equal(store.domains.length, 1, 'one row');
  const refused = [a, b].find((r) => !r.ok);
  assert.equal(refused.error, 'already_started');
  assert.match(refused.message, /Nothing was bought/);
  assert.equal(store.log[0][0], 'insert', 'the row comes first');
  assert.ok(isDuplicateRow({ number: 2627 }) && isDuplicateRow({ message: 'UX_arion_csd_tenant_live' }) && !isDuplicateRow(new Error('timeout')));
});

test('a refused purchase takes its row away again, so the owner can try again and nothing is left half-bought', async () => {
  const h = mockHostinger(); const store = memStore177();
  h.purchaseDomain = async (a) => { h.calls.push(['purchase', a]); return { ok: false, error: 'card declined' }; };
  const r = await provisionColdSender(OK17, deps(h, store));
  assert.equal(r.error, 'purchase_failed');
  assert.equal(store.domains.length, 0);
  // a purchase that throws is the same
  h.purchaseDomain = async () => { throw new Error('socket hang up'); };
  assert.equal((await provisionColdSender(OK17, deps(h, store))).error, 'purchase_failed');
  assert.equal(store.domains.length, 0);
});

test("the owner's caveat: a setup started by buying Leads registers the domain and writes its records, but makes NO mailbox until the names are confirmed", async () => {
  const h = mockHostinger(); const store = memStore177();
  const r = await provisionColdSender({ ...OK17, auto: true, mailboxNames: undefined }, deps(h, store));
  assert.equal(r.ok, true, r.message);
  assert.equal(r.needsNames, true);
  assert.equal(buys(h), 1);
  assert.ok(h.calls.some((c) => c[0] === 'dns'), 'the records are written');
  assert.equal(h.calls.filter((c) => c[0] === 'mailbox').length, 0, 'no mailbox');
  assert.equal(store.mailboxes.length, 0);
  const row = store.domains[0];
  assert.equal(row.auto_setup, true);
  assert.equal(row.names_confirmed_at, null);
  assert.equal(row.mail_order_id, 'ORfree', 'email is on: step 3 is done');
  // every later run still makes none
  await provisionColdSender({ ...base, confirm: true }, deps(h, store));
  assert.equal(store.mailboxes.length, 0);

  // the owner edits the suggestions and confirms once
  const bad = await confirmMailboxNames({ tenantId: IA, mailboxNames: ['sales', 'sales', 'x'] }, { store });
  assert.equal(bad.error, 'bad_mailbox_names');
  const two = await confirmMailboxNames({ tenantId: IA, mailboxNames: ['sales', 'hello'] }, { store });
  assert.equal(two.error, 'bad_mailbox_names', 'exactly the plan count');
  const ok = await confirmMailboxNames({ tenantId: IA, mailboxNames: ['Sales', 'brandon', 'hello'] }, { store });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.mailboxes, ['sales@intelligentanalyticsdm.net', 'brandon@intelligentanalyticsdm.net', 'hello@intelligentanalyticsdm.net']);
  assert.equal(h.calls.filter((c) => c[0] === 'mailbox').length, 0, 'confirming makes nothing by itself');
  // the next run makes exactly the names the owner confirmed
  const done = await provisionColdSender({ ...base, confirm: true }, deps(h, store));
  assert.equal(done.status, 'active');
  assert.deepEqual(store.mailboxes.map((m) => m.address.split('@')[0]), ['sales', 'brandon', 'hello']);
  assert.equal(buys(h), 1);
  // made: the names can no longer be changed here
  assert.equal((await confirmMailboxNames({ tenantId: IA, mailboxNames: ['a1', 'b1', 'c1'] }, { store })).error, 'mailboxes_made');
});

test("the owner's OK on the card (state L) confirms the names there: the mailboxes are made at once, as before", async () => {
  const h = mockHostinger(); const store = memStore177();
  const r = await provisionColdSender({ ...OK17, mailboxNames: ['sales', 'brandon', 'hello'] }, deps(h, store));
  assert.equal(r.status, 'active');
  assert.equal(store.domains[0].auto_setup, false);
  assert.deepEqual(store.mailboxes.map((m) => m.address.split('@')[0]), ['sales', 'brandon', 'hello']);
  assert.ok(store.mailboxes.every((m) => m.forwarder_confirmed === false), 'the reply forwarder starts unconfirmed (step 5)');
  assert.equal(store.domains[0].active_at, 'now');
});

test('a planned mailbox that is already in the order is ADOPTED (new password, kept encrypted); a stranger is not touched', async () => {
  const h = mockHostinger(); const store = memStore177();
  const pw = [];
  h.listMailboxes = async () => [{ id: 'ACexisting', address: 'brandon@intelligentanalyticsdm.net' }, { id: 'ACstranger', address: 'info@intelligentanalyticsdm.net' }];
  h.changeMailboxPassword = async (id, p) => { h.calls.push(['password', id]); pw.push(p); return { ok: true }; };
  const r = await provisionColdSender(OK17, deps(h, store));
  assert.equal(r.status, 'active', r.message);
  assert.deepEqual(h.calls.filter((c) => c[0] === 'password').map((c) => c[1]), ['ACexisting'], 'only the planned address');
  assert.deepEqual(h.calls.filter((c) => c[0] === 'mailbox').map((c) => c[2]), ['brandon.sheriff', 'bsheriff'], 'the other two are made');
  const adopted = store.mailboxes.find((m) => m.address === 'brandon@intelligentanalyticsdm.net');
  assert.equal(adopted.providerMailboxId, 'ACexisting');
  assert.equal(decryptPassword(adopted.passwordEnc, ENV), pw[0]);
  assert.ok(adopted.forwarderId, 'it gets its forwarder like any other');
  assert.equal(r.mailboxes.find((m) => m.address === adopted.address).adopted, true);
  assert.ok(!store.mailboxes.some((m) => m.address.startsWith('info@')));
  // a password that cannot be set is a refusal on that mailbox, said on the row
  const h2 = mockHostinger(); const store2 = memStore177();
  h2.listMailboxes = async () => [{ id: 'ACx', address: 'brandon@intelligentanalyticsdm.net' }];
  h2.changeMailboxPassword = async () => ({ ok: false, error: '422' });
  const r2 = await provisionColdSender(OK17, deps(h2, store2));
  assert.equal(r2.error, 'mailbox_failed');
  assert.match(store2.domains[0].last_error, /^Mailbox brandon@intelligentanalyticsdm\.net: it exists/);
});

test('Send them again: only the unconfirmed forwarders to the owner inbox, once per 10 minutes, and nothing is bought', async () => {
  const h = mockHostinger(); const store = memStore177();
  await provisionColdSender(OK17, deps(h, store));
  const row = store.domains[0];
  row.active_at = '2026-11-17T20:42:00.000Z'; row.confirmation_sent_at = row.active_at;
  const resent = [];
  h.listForwarders = async () => [
    { id: 'FW1', mailbox: { address: 'brandon@intelligentanalyticsdm.net' }, destination: 'brandon.sheriff@ia-dm.com', is_confirmed: true },
    { id: 'FW2', mailbox: { address: 'brandon.sheriff@intelligentanalyticsdm.net' }, destination: 'Brandon.Sheriff@ia-dm.com', is_confirmed: false },
    { id: 'FW3', mailbox: { address: 'bsheriff@intelligentanalyticsdm.net' }, destination: 'brandon.sheriff@ia-dm.com', is_confirmed: false },
    { id: 'FW9', mailbox: { address: 'bsheriff@intelligentanalyticsdm.net' }, destination: 'coldreply+0123456789abcdef@in.example.com', is_confirmed: false },
  ];
  h.resendForwarderConfirmation = async (id) => { resent.push(id); return { ok: true }; };
  let at = Date.parse('2026-11-17T21:00:00Z');
  const realUpdate = store.updateDomain;
  store.updateDomain = (id, p) => realUpdate(id, { ...p, at });
  const r = await resendConfirmation({ tenantId: IA }, { hostinger: h, store, now: () => at });
  assert.equal(r.ok, true, r.message);
  assert.deepEqual(resent, ['FW2', 'FW3'], "never the confirmed one, never the reply watch's");
  assert.equal(r.message, 'Sent 2 confirmation emails to brandon.sheriff@ia-dm.com.');
  assert.deepEqual(store.mailboxes.map((m) => m.forwarder_confirmed), [true, false, false], 'what the mail host said is kept');
  at += 5 * 60000;
  const soon = await resendConfirmation({ tenantId: IA }, { hostinger: h, store, now: () => at });
  assert.equal(soon.error, 'too_soon');
  assert.equal(resent.length, 2);
  at += 6 * 60000;
  assert.equal((await resendConfirmation({ tenantId: IA }, { hostinger: h, store, now: () => at })).ok, true);
  assert.equal(buys(h), 1);
  // a domain that is not ready has nothing to send
  store.domains[0].status = 'needs_mail_order';
  assert.equal((await resendConfirmation({ tenantId: IA }, { hostinger: h, store, now: () => at })).error, 'nothing_to_send');
});

test("staff's Hostinger step is written from Hostinger's current guide and names no click path from memory", () => {
  assert.match(HPANEL_EMAIL_STEP, /claim the domain's free email/);
  assert.ok(!/hPanel ->/.test(HPANEL_EMAIL_STEP));
});

test('on a development copy nothing is ever bought: the stand-in when it is on, a refusing purchase when it is not', async () => {
  const dev = { SQL_SERVER: 'localhost', NODE_ENV: 'development' };
  const refuses = await coldSenderHostinger(dev);
  const r = await refuses.purchaseDomain({ domain: 'acme.net' });
  assert.equal(r.ok, false);
  assert.match(r.error, /development copy/);
  const stub = await coldSenderHostinger({ ...dev, ARION_HOSTINGER_DEV_STUB: '1' });
  assert.equal(stub.stubbed, true);
  // production (not a local database) gets the real client, stand-in flag or not
  const prod = await coldSenderHostinger({ SQL_SERVER: 'sql-iadm-prod.database.windows.net', NODE_ENV: 'production', ARION_HOSTINGER_DEV_STUB: '1' });
  assert.notEqual(prod.stubbed, true);
});

test('migration 177: additive and guarded, the four status columns, the names columns and ONE live row per business', () => {
  const sql = fs.readFileSync(path.join(here17, '..', 'db', 'migrations', '181_cold_sender_status_and_ticket.sql'), 'utf8');
  for (const col of ['last_checked_at', 'step_since', 'stuck_ticket_ref', 'stuck_ticket_at', 'stuck_ticket_step', 'auto_setup', 'names_confirmed_at', 'registered_at', 'dns_set_at', 'mail_on_at', 'active_at', 'confirmation_sent_at', 'owner_reminded_at']) {
    assert.match(sql, new RegExp(`IF COL_LENGTH\\('arion\\.cold_sender_domain', '${col}'\\) IS NULL\\s+ALTER TABLE arion\\.cold_sender_domain ADD ${col} `), col);
  }
  assert.match(sql, /IF COL_LENGTH\('arion\.cold_sender_mailbox', 'forwarder_confirmed'\) IS NULL/);
  assert.match(sql, /CREATE UNIQUE INDEX UX_arion_csd_tenant_live ON arion\.cold_sender_domain \(tenant_id\) WHERE status <> ''retired''/);
  assert.match(sql, /HAVING COUNT\(\*\) > 1/, 'a business with two live rows is said, never a failed migration');
  assert.ok(!/\bDROP\b|\bDELETE\b|\bTRUNCATE\b/i.test(sql.replace(/--.*$/gm, '')), 'nothing is removed');
});

/* ── MUTANTS ─────────────────────────────────────────────────────────────── */

async function mutant17(name, changes) {
  let src = fs.readFileSync(path.join(here17, '..', 'lib', 'coldSender.js'), 'utf8');
  for (const [from, to] of changes) {
    assert.ok(src.includes(from), `the guard to remove is in the source (${name}): ${String(from).slice(0, 60)}`);
    src = src.replace(from, to);
  }
  const lib = pathToFileURL(path.join(here17, '..', 'lib')).href;
  const out = src.replace(/from '\.\/([A-Za-z]+)\.js'/g, `from '${lib}/$1.js'`).replace(/import\('\.\//g, `import('${lib}/`).replace(/import\('\.\.\//g, `import('${pathToFileURL(path.join(here17, '..')).href}/`);
  const file = path.join(here17, `.mutant-cs-${name}-${process.pid}.mjs`);
  fs.writeFileSync(file, out);
  try { return await import(pathToFileURL(file).href); } finally { fs.unlinkSync(file); }
}

test("the store reads a stopped ('failed') row: only 'retired' is hidden (hiding 'failed' is what offered a second domain)", async () => {
  const { makeColdSenderStore } = await import('../lib/coldSender.js');
  let text = '';
  const req = { input() { return req; }, async query(q) { text = q; return { recordset: [{ cold_sender_domain_id: 9, status: 'failed' }] }; } };
  const store = makeColdSenderStore(async () => ({ request: () => req }), { UniqueIdentifier: 'uid' });
  const row = await store.findDomain(IA);
  assert.equal(row.status, 'failed');
  assert.match(text, /status <> 'retired'/);
  assert.ok(!/'failed'/.test(text), "the read no longer leaves out 'failed'");
});

test("the OLD read (a store that hides 'failed') is what bought a second domain: the same call, the old store", async () => {
  const h = mockHostinger(); const store = memStore();   // memStore above hides a failed row, as the old SQL did
  await provisionColdSender(OK17, deps(h, store));
  store.domains[0].status = 'failed';
  await provisionColdSender(OK17, deps(h, store));
  assert.equal(buys(h), 2, 'hidden from the read, a stopped row is bought over');
});

test("MUTANT: without the 'failed' guard a stopped setup is carried on as if nobody had stopped it", async () => {
  const setUp = async (mod) => {
    const h = mockHostinger({ mailOrder: null }); const store = memStore177();
    await mod.provisionColdSender(OK17, deps(h, store));           // stops at needs_mail_order
    store.domains[0].status = 'failed';                            // 14 days after its ticket
    h.listMailOrders = async ({ domain }) => [{ id: 'ORfree', status: 'active', domain: { name: domain } }];
    const r = await mod.provisionColdSender({ ...base, confirm: true }, deps(h, store));
    return { r, store };
  };
  const real = await setUp({ provisionColdSender });
  assert.equal(real.r.error, 'setup_stopped');
  assert.equal(real.store.mailboxes.length, 0);
  const m = await mutant17('failed', [["if (existing && existing.status === 'failed') {", 'if (false) {']]);
  const mut = await setUp(m);
  assert.equal(mut.store.domains[0].status, 'active', 'the mutant revives it');
  assert.equal(mut.store.mailboxes.length, 3);
});

test('MUTANT: with the purchase before the row, two runs at once buy twice', async () => {
  // The mutant ignores the row it could not write (as the old order did: buy first, write after).
  const m = await mutant17('twice', [
    ['if (isDuplicateRow(e)) {\n        return { ok: false, error: \'already_started\', domain, message: \'A sending domain is already being set up for this business. Nothing was bought.\' };\n      }\n      throw e;', "reserved = { cold_sender_domain_id: -1, status: 'payment_pending' };"],
  ]);
  const h = mockHostinger(); const store = memStore177();
  const realUpdate = store.updateDomain;
  store.updateDomain = async (id, p) => (id === -1 ? null : realUpdate(id, p));
  const slow = { ...h, async purchaseDomain(a) { await new Promise((r) => setTimeout(r, 20)); return h.purchaseDomain(a); } };
  await Promise.all([m.provisionColdSender(OK17, deps(slow, store)).catch(() => null), m.provisionColdSender(OK17, deps(slow, store)).catch(() => null)]);
  assert.equal(buys(h), 2, 'the mutant buys twice');
});

test('MUTANT: without the names gate an automatic setup makes mailboxes the owner never confirmed', async () => {
  const m = await mutant17('names', [['if (row.auto_setup && !row.names_confirmed_at) {', 'if (false) {']]);
  const h = mockHostinger(); const store = memStore177();
  await m.provisionColdSender({ ...OK17, auto: true }, deps(h, store));
  assert.equal(store.mailboxes.length, 3, 'the mutant makes them at once');
});


// 19 Nov 2026 (D-COLD-RESEND-SAYS-CLICKED-WHEN-MISSING, found clicking G on the spare stack): "Send them again" answered
// "Every confirmation is already clicked." under "Confirmed so far: 0 of 2", because the mail host listed NO forwarder
// to the owner's inbox (a forwarder that was never made: provisionColdSender swallows a refused createForwarder). Now a
// mailbox with no forwarder to the owner's inbox gets one made (which sends its confirmation email), and "already
// clicked" is said only when every mailbox has a confirmed one. RED before: the message was "already clicked".
test('Send them again: a mailbox with no reply forwarder gets one made (its confirmation goes out); "already clicked" only when every mailbox is confirmed', async () => {
  const h = mockHostinger(); const store = memStore177();
  await provisionColdSender(OK17, deps(h, store));
  const row = store.domains[0];
  row.active_at = '2026-11-17T20:42:00.000Z'; row.confirmation_sent_at = row.active_at;
  const made = [];
  h.createForwarder = async (a) => { made.push(a); return { ok: true, data: { id: 'NEWFW-' + a.mailboxId } }; };
  h.resendForwarderConfirmation = async () => ({ ok: true });
  // the host lists two confirmed forwarders; the third mailbox has none at all
  h.listForwarders = async () => [
    { id: 'FW1', mailbox: { address: 'brandon@intelligentanalyticsdm.net' }, destination: 'brandon.sheriff@ia-dm.com', is_confirmed: true },
    { id: 'FW2', mailbox: { address: 'brandon.sheriff@intelligentanalyticsdm.net' }, destination: 'brandon.sheriff@ia-dm.com', is_confirmed: true },
  ];
  const at = Date.parse('2026-11-17T21:00:00Z');
  const r = await resendConfirmation({ tenantId: IA }, { hostinger: h, store, now: () => at });
  assert.notEqual(r.message, 'Every confirmation is already clicked.');
  assert.equal(r.ok, true, r.message);
  assert.deepEqual(made.map((a) => [a.destination, a.keepCopy]), [['brandon.sheriff@ia-dm.com', true]]);
  assert.equal(made[0].mailboxId, store.mailboxes.find((m) => m.address === 'bsheriff@intelligentanalyticsdm.net').provider_mailbox_id);
  assert.equal(r.message, 'Sent 1 confirmation email to brandon.sheriff@ia-dm.com.');
  const third = store.mailboxes.find((m) => m.address === 'bsheriff@intelligentanalyticsdm.net');
  assert.equal(third.forwarder_id, 'NEWFW-' + third.provider_mailbox_id);
  assert.equal(third.forwarder_confirmed, false);
  assert.equal(buys(h), 1, 'nothing bought');
});

test('Send them again: the host lists no forwarder and cannot make one: an honest refusal, never "already clicked"', async () => {
  const h = mockHostinger(); const store = memStore177();
  await provisionColdSender(OK17, deps(h, store));
  const row = store.domains[0];
  row.active_at = '2026-11-17T20:42:00.000Z'; row.confirmation_sent_at = row.active_at;
  h.listForwarders = async () => [];
  h.createForwarder = async () => ({ ok: false, error: '500' });
  const r = await resendConfirmation({ tenantId: IA }, { hostinger: h, store, now: () => Date.parse('2026-11-17T21:00:00Z') });
  assert.equal(r.ok, false);
  assert.equal(r.error, 'forwarder_missing');
  assert.equal(r.message, 'The mail host did not set up reply forwarding for brandon@, brandon.sheriff@ and bsheriff@. Try again in a minute.');
});

test('Send them again: every mailbox has a confirmed forwarder: "already clicked" (unchanged)', async () => {
  const h = mockHostinger(); const store = memStore177();
  await provisionColdSender(OK17, deps(h, store));
  const row = store.domains[0];
  row.active_at = '2026-11-17T20:42:00.000Z'; row.confirmation_sent_at = row.active_at;
  h.listForwarders = async () => store.mailboxes.map((m, i) => ({ id: 'FW' + i, mailbox: { address: m.address }, destination: 'brandon.sheriff@ia-dm.com', is_confirmed: true }));
  const r = await resendConfirmation({ tenantId: IA }, { hostinger: h, store, now: () => Date.parse('2026-11-17T21:00:00Z') });
  assert.deepEqual([r.ok, r.message], [true, 'Every confirmation is already clicked.']);
});
