// test/business-mailboxes.test.js - business mailboxes in IA's Hostinger account
// (PLAN_IDA_WORK_2026-11-10 item 7.7): the catalog allowance, the limits shown,
// the DNS plan, the provider interface (writes a dry run unless switched on,
// never a purchase), and the manual fallback states.
//
// MUTATION-CHECKED by the "MUTANT" tests below (compiled copies of the real
// source with one change, each must fail its check):
//   · the write gate opened (writeRefusal always null)   -> "a write is a dry run unless MAILBOX_WRITES=live"
//   · the domain right dropped from the allowance         -> "without its own domain a business has no mailbox"
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { mailboxAllowance, mayAddMailbox, paidByFor } from '../lib/mailboxes/allowance.js';
import { mailboxLimits, perDay, limitsFromPlan, limitsSentence } from '../lib/mailboxes/limits.js';
import { dnsPlan, mergeSpf, flattenZone, mailboxDnsRecords } from '../lib/mailboxes/dns.js';
import { hostingerMailboxProvider, stubMailboxProvider, writeRefusal, pickOrder } from '../lib/mailboxes/provider.js';
import * as P from '../lib/mailboxes/provision.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const T1 = 'a1a1a1a1-0000-4000-8000-000000000001';

const ent = ({ tier = 'standard', ownDomain = null, extra = 0, decided = true, arion = true } = {}) => ({
  decided,
  products: arion ? { arion: { owned: true, tier, decided: true } } : { spark: { owned: true, tier, decided: true } },
  features: {
    arion_own_domain: { allowed: ownDomain === null ? tier !== 'lite' : ownDomain },
    arion_mailboxes: { limit: { lite: 0, standard: 1, pro: 3, business: 10 }[tier] },
  },
  addons: { custom_domain: { active: ownDomain === true && tier === 'lite' } },
  ...(extra ? { addon_units: { decided: true, units: { arion_extra_mailbox: extra } } } : {}),
});

/* ── the allowance ─────────────────────────────────────────────────────────── */

test('included by ARION tier: Free 0 (1 with the domain add-on), Standard 1, Pro 3, Business 10', () => {
  assert.equal(mailboxAllowance(ent({ tier: 'lite', ownDomain: false })).total, 0);
  const freeWithDomain = mailboxAllowance(ent({ tier: 'lite', ownDomain: true }));
  assert.equal(freeWithDomain.total, 1);
  assert.equal(paidByFor(0, freeWithDomain), 'custom_domain', 'the $9.99 add-on includes the first mailbox');
  assert.equal(mailboxAllowance(ent({ tier: 'standard' })).total, 1);
  assert.equal(mailboxAllowance(ent({ tier: 'pro' })).total, 3);
  assert.equal(mailboxAllowance(ent({ tier: 'business' })).total, 10);
  const extra = mailboxAllowance(ent({ tier: 'pro', extra: 2 }));
  assert.equal(extra.total, 5);
  assert.equal(paidByFor(3, extra), 'extra');
  assert.equal(extra.extra_price_cents, 500, '$5 a month, from the catalog');
  assert.equal(extra.domain_addon_price_cents, 999);
  assert.equal(extra.more_space, null, 'more space is not offered (16 Nov 2026, mockup question 5: no IT add-on is sold)');
});

test('without its own domain a business has no mailbox, and is told what to buy', () => {
  const a = mailboxAllowance(ent({ tier: 'pro', ownDomain: false }));
  assert.equal(a.total, 0);
  const m = mayAddMailbox(a, 0);
  assert.equal(m.code, 'needs_own_domain');
  assert.match(m.message, /\$9\.99 a month/);
});

test('SPARK alone: its own sending domain comes with one mailbox (same fees as ARION)', () => {
  const p = { decided: true, products: { spark: { owned: true, tier: 'standard', decided: true } }, features: { spark_sender_domains: { allowed: true } }, addons: {} };
  const a = mailboxAllowance(p);
  assert.equal(a.total, 1);
  assert.equal(paidByFor(0, a), 'custom_domain');
});

test('at the allowance: an extra mailbox is offered at $5 a month; an unread plan makes nothing', () => {
  assert.equal(mayAddMailbox(mailboxAllowance(ent({ tier: 'standard' })), 1).code, 'needs_extra_mailbox');
  assert.match(mayAddMailbox(mailboxAllowance(ent({ tier: 'standard' })), 1).message, /\$5\.00 a month/);
  assert.equal(mayAddMailbox(mailboxAllowance(null), 0).code, 'plan_unknown');
  assert.equal(mayAddMailbox(mailboxAllowance(ent({ tier: 'pro' })), 2).ok, true);
});

/* ── the limits shown ──────────────────────────────────────────────────────── */

test('the order plan\'s own quotas win; the settings (10 GB, 1,000 a day) until one is read', () => {
  assert.equal(perDay('1000/86400'), 1000);
  assert.equal(perDay('100/3600'), 2400);
  assert.equal(perDay('junk'), null);
  const fromPlan = mailboxLimits({ plan: { title: 'Business Starter', mailbox: { storage_quota: 5120, rate_limit_outbound: '1000/86400', max_outbound_recipient_limit: 100 } }, env: {} });
  assert.deepEqual([fromPlan.storage_gb, fromPlan.sends_per_day, fromPlan.source], [5, 1000, 'hostinger_plan']);
  const settings = mailboxLimits({ plan: null, env: {} });
  assert.deepEqual([settings.storage_gb, settings.sends_per_day, settings.source], [10, 1000, 'settings']);
  assert.equal(mailboxLimits({ env: { MAILBOX_STORAGE_GB: '5' } }).storage_gb, 5);
  assert.equal(limitsFromPlan({}), null);
  const s = limitsSentence(settings);
  assert.match(s, /10 GB/);
  assert.match(s, /1,000 emails a day/);
  assert.doesNotMatch(s, /IT add-on|more space/i, 'question 5, Recommended: the IT add-on line is dropped');
  assert.doesNotMatch(s, /—|tenant|credits/i);
});

/* ── DNS ───────────────────────────────────────────────────────────────────── */

test('the records are Hostinger\'s own: MX 5/10, one SPF, three DKIM CNAMEs, DMARC', () => {
  const r = mailboxDnsRecords('acme.example');
  assert.deepEqual(r.filter((x) => x.type === 'MX').map((x) => x.content), ['5 mx1.hostinger.com.', '10 mx2.hostinger.com.']);
  assert.equal(r.find((x) => x.type === 'TXT' && x.name === '@').content, 'v=spf1 include:_spf.mail.hostinger.com ~all');
  assert.deepEqual(r.filter((x) => /_domainkey/.test(x.name)).map((x) => x.name), ['hostingermail-a._domainkey', 'hostingermail-b._domainkey', 'hostingermail-c._domainkey']);
  assert.match(r.find((x) => x.name === '_dmarc').content, /^v=DMARC1; p=none/);
});

test('SPF is one line: Hostinger joins what is there, once', () => {
  assert.equal(mergeSpf(''), 'v=spf1 include:_spf.mail.hostinger.com ~all');
  assert.equal(mergeSpf('v=spf1 include:amazonses.com -all'), 'v=spf1 include:amazonses.com include:_spf.mail.hostinger.com -all');
  assert.equal(mergeSpf('v=spf1 include:_spf.mail.hostinger.com ~all'), 'v=spf1 include:_spf.mail.hostinger.com ~all');
  assert.equal(mergeSpf('v=spf1 mx'), 'v=spf1 mx include:_spf.mail.hostinger.com ~all');
});

test('the DNS plan: an empty zone gets everything; mail going elsewhere is a conflict, never overwritten', () => {
  const empty = dnsPlan('acme.example', []);
  assert.equal(empty.add.length, mailboxDnsRecords('acme.example').length);
  assert.equal(empty.ready, false);

  const zone = flattenZone([
    { name: '@', type: 'MX', records: [{ content: '1 aspmx.l.google.com.' }] },
    { name: '@', type: 'TXT', records: [{ content: '"v=spf1 include:_spf.google.com ~all"' }] },
    { name: '_dmarc', type: 'TXT', records: [{ content: 'v=DMARC1; p=quarantine' }] },
  ]);
  const plan = dnsPlan('acme.example', zone);
  assert.equal(plan.conflicts[0].type, 'MX');
  assert.match(plan.conflicts[0].message, /aspmx\.l\.google\.com/);
  assert.match(plan.conflicts[0].message, /nothing is changed until you say so/);
  assert.equal(plan.add.filter((r) => r.type === 'MX').length, 0, 'no Hostinger MX added beside Google\'s');
  assert.equal(plan.change[0].content, 'v=spf1 include:_spf.google.com include:_spf.mail.hostinger.com ~all');
  assert.ok(plan.ok.some((r) => r.name === '_dmarc' && r.kept), 'the owner\'s own DMARC policy is kept');

  const done = dnsPlan('acme.example', flattenZone(mailboxDnsRecords('acme.example').map((r) => ({ name: r.name, type: r.type, records: [{ content: r.content }] }))));
  assert.equal(done.ready, true);
});

/* ── the provider: never a purchase, writes a dry run unless switched on ────── */

function fakeHostinger() {
  const calls = [];
  const write = (name) => async () => { calls.push(name); throw new Error(`WRITE ${name} must not be called`); };
  return {
    calls,
    listMailOrders: async () => [{ id: 'OR1', status: 'active', seats: 5, domain: { name: 'acme.example' } }],
    getMailOrderPlan: async () => ({ mailbox: { storage_quota: 10240, rate_limit_outbound: '1000/86400' } }),
    listMailboxes: async () => [],
    createMailbox: write('createMailbox'),
    changeMailboxPassword: write('changeMailboxPassword'),
    deleteMailbox: write('deleteMailbox'),
  };
}

test('a write is a dry run unless MAILBOX_WRITES=live (and never on a local database)', async () => {
  assert.match(writeRefusal({}), /dry run/);
  assert.match(writeRefusal({ MAILBOX_WRITES: 'yes' }), /dry run/);
  assert.match(String(writeRefusal({ MAILBOX_WRITES: 'live', SQL_SERVER: 'localhost' })), /development copy/);
  assert.equal(writeRefusal({ MAILBOX_WRITES: 'live', SQL_SERVER: 'sql-iadm-prod.database.windows.net' }), null);

  const h = fakeHostinger();
  const p = hostingerMailboxProvider({ hostinger: h, env: {} });
  const made = await p.createMailbox({ orderId: 'OR1', localPart: 'info', password: 'Secret123!' });
  assert.equal(made.dryRun, true);
  assert.deepEqual(made.wouldCall, { method: 'POST', path: '/api/mail/v1/orders/OR1/mailboxes', body: { local_part: 'info', password: '[redacted]' } });
  assert.equal((await p.setPassword({ mailboxId: 'AC1', password: 'x' })).dryRun, true);
  assert.equal((await p.deleteMailbox({ mailboxId: 'AC1' })).dryRun, true);
  assert.deepEqual(h.calls, [], 'no Hostinger write was called');
});

test('no purchase call anywhere in the mailbox code', () => {
  for (const f of ['allowance.js', 'limits.js', 'dns.js', 'provider.js', 'provision.js', 'store.js']) {
    const src = fs.readFileSync(path.join(here, '..', 'lib', 'mailboxes', f), 'utf8');
    const code = src.split('\n').filter((l) => !/^\s*(\/\/|\*)/.test(l)).join('\n');
    assert.doesNotMatch(code, /billing\/v1\/orders|purchaseDomain|createWhoisProfile|createDnsRecords|deleteDnsRecords/, `${f} buys nothing and calls no DNS write itself (records go through deps.writeZone behind the gate)`);
  }
});

test('the order for exactly this domain, active first', () => {
  const o = pickOrder([{ id: 'a', status: 'pending_setup', domain: { name: 'acme.example' } }, { id: 'b', status: 'active', domain: { name: 'acme.example' } }, { id: 'c', status: 'active', domain: { name: 'other.example' } }], 'ACME.example');
  assert.equal(o.id, 'b');
  assert.equal(pickOrder([], 'acme.example'), null);
});

/* ── the flow, on the stand-in ─────────────────────────────────────────────── */

function memStore() {
  const rows = [];
  let id = 0;
  return {
    rows,
    async listForTenant(t) { return rows.filter((r) => r.tenant_id === t && r.status !== 'removed'); },
    async findLiveByAddress(a) { return rows.find((r) => r.address === a && r.status !== 'removed') || null; },
    async get(t, i) { return rows.find((r) => r.tenant_id === t && r.business_mailbox_id === i) || null; },
    async insert(m) {
      const row = { business_mailbox_id: ++id, tenant_id: m.tenantId, domain: m.domain, local_part: m.localPart, address: m.address, display_name: m.displayName, provider: m.provider, provider_order_id: m.providerOrderId, provider_mailbox_id: m.providerMailboxId, status: m.status, status_detail: m.statusDetail, paid_by: m.paidBy, storage_quota_mb: m.storageQuotaMb, sends_per_day: m.sendsPerDay, stubbed: m.stubbed, created_at: new Date() };
      assert.equal(Object.keys(m).some((k) => /password/i.test(k)), false, 'a password is never stored');
      rows.push(row);
      return row;
    },
    async update(i, f) {
      const r = rows.find((x) => x.business_mailbox_id === i);
      if (f.status !== undefined) r.status = f.status;
      if (f.providerMailboxId !== undefined) r.provider_mailbox_id = f.providerMailboxId;
      if (f.providerOrderId !== undefined) r.provider_order_id = f.providerOrderId;
      if (f.statusDetail !== undefined) r.status_detail = f.statusDetail;
      if (f.storageQuotaMb !== undefined) r.storage_quota_mb = f.storageQuotaMb;
      if (f.sendsPerDay !== undefined) r.sends_per_day = f.sendsPerDay;
      return r;
    },
  };
}

const flowDeps = (payload, extra = {}) => ({ provider: stubMailboxProvider({ seats: 2 }), store: memStore(), getEntitlements: async () => payload, readZone: async () => [], env: {}, ...extra });

test('a mailbox is made, its password shown once, its limits recorded', async () => {
  const d = flowDeps(ent({ tier: 'pro' }));
  const r = await P.requestMailbox({ tenantId: T1, domain: 'https://www.Acme.example/', localPart: 'Info', actor: 'owner@acme.example' }, d);
  assert.equal(r.ok, true);
  assert.equal(r.status, 'active');
  assert.equal(r.mailbox.address, 'info@acme.example');
  assert.match(r.password, /^Cs.{18}7!q$/);
  assert.match(r.password_note, /Shown once/);
  assert.equal(r.mailbox.storage_gb, 10);
  assert.equal(r.mailbox.sends_per_day, 1000);
  assert.equal(r.mailbox.paid_by, 'included');
  const list = await P.listBusinessMailboxes({ tenantId: T1 }, d);
  assert.equal(list.allowance.used, 1);
  assert.equal(list.allowance.left, 2);
  assert.equal(list.mailboxes[0].address, 'info@acme.example');
  assert.equal(JSON.stringify(list).includes(r.password), false, 'the list never carries the password');
  assert.equal(list.dns.plan.add.length > 0, true);
  assert.equal(list.limits.sentence, 'Each mailbox holds 10 GB and sends up to 1,000 emails a day.');
});

test('names Hostinger refuses, reserved names, a second domain and a taken address are refused before anything', async () => {
  const d = flowDeps(ent({ tier: 'pro' }));
  assert.equal((await P.requestMailbox({ tenantId: T1, domain: 'acme.example', localPart: '.info' }, d)).code, 'bad_name');
  assert.equal((await P.requestMailbox({ tenantId: T1, domain: 'acme.example', localPart: 'postmaster' }, d)).code, 'bad_name');
  assert.equal((await P.requestMailbox({ tenantId: T1, domain: 'not a domain', localPart: 'info' }, d)).code, 'bad_domain');
  await P.requestMailbox({ tenantId: T1, domain: 'acme.example', localPart: 'info' }, d);
  assert.equal((await P.requestMailbox({ tenantId: T1, domain: 'acme.example', localPart: 'info' }, d)).code, 'taken');
  assert.equal((await P.requestMailbox({ tenantId: T1, domain: 'other.example', localPart: 'info' }, d)).code, 'other_domain');
  assert.equal(d.store.rows.length, 1);
});

test('over the plan: refused with the $5 offer, no row made', async () => {
  const d = flowDeps(ent({ tier: 'standard' }));
  assert.equal((await P.requestMailbox({ tenantId: T1, domain: 'acme.example', localPart: 'info' }, d)).ok, true);
  const r = await P.requestMailbox({ tenantId: T1, domain: 'acme.example', localPart: 'sales' }, d);
  assert.equal(r.code, 'needs_extra_mailbox');
  assert.equal(d.store.rows.length, 1);
});

test('the manual fallback: no mail order, an order waiting for its domain, every seat used', async () => {
  const d = flowDeps(ent({ tier: 'business' }));
  const none = await P.requestMailbox({ tenantId: T1, domain: 'noorder-acme.example', localPart: 'info' }, d);
  assert.equal(none.status, 'needs_mail_order');
  assert.equal(none.password, undefined, 'no password until the mailbox exists');
  assert.match(none.next_step, /IDA is setting up email for your domain/);
  assert.match(d.store.rows[0].status_detail, /Buy Hostinger Email \(Business Starter\) for this domain in IA's Hostinger account/);

  const d2 = flowDeps(ent({ tier: 'business' }));
  assert.equal((await P.requestMailbox({ tenantId: T1, domain: 'pending-acme.example', localPart: 'info' }, d2)).status, 'needs_domain_setup');

  const d3 = flowDeps(ent({ tier: 'business' }));
  await P.requestMailbox({ tenantId: T1, domain: 'acme.example', localPart: 'a' }, d3);
  await P.requestMailbox({ tenantId: T1, domain: 'acme.example', localPart: 'b' }, d3);
  const full = await P.requestMailbox({ tenantId: T1, domain: 'acme.example', localPart: 'c' }, d3);
  assert.equal(full.status, 'needs_more_seats', 'the stand-in order has 2 seats');
});

test('try again finishes a waiting mailbox once IA did the hPanel step', async () => {
  const d = flowDeps(ent({ tier: 'pro' }));
  const first = await P.requestMailbox({ tenantId: T1, domain: 'noorder-acme.example', localPart: 'info' }, d);
  assert.equal(first.status, 'needs_mail_order');
  // IA bought the email in hPanel: the stand-in now has an order for the domain.
  d.provider.setUpInHpanel('noorder-acme.example');
  const again = await P.retryMailbox({ tenantId: T1, id: first.mailbox.id }, d);
  assert.equal(again.status, 'active');
  assert.ok(again.password);
});

test('on the real provider with writes off, the request waits as "requested" and says what it would call', async () => {
  const h = fakeHostinger();
  const d = { ...flowDeps(ent({ tier: 'pro' })), provider: hostingerMailboxProvider({ hostinger: h, env: {} }) };
  const r = await P.requestMailbox({ tenantId: T1, domain: 'acme.example', localPart: 'info' }, d);
  assert.equal(r.status, 'requested');
  assert.equal(r.dryRun, true);
  assert.equal(r.wouldCall.body.password, '[redacted]');
  assert.deepEqual(h.calls, []);
  assert.match(d.store.rows[0].status_detail, /^dry run: MAILBOX_WRITES/);
});

test('a new password is answered once; removing keeps the row as the record', async () => {
  const d = flowDeps(ent({ tier: 'pro' }));
  const r = await P.requestMailbox({ tenantId: T1, domain: 'acme.example', localPart: 'info' }, d);
  const pw = await P.resetPassword({ tenantId: T1, id: r.mailbox.id }, d);
  assert.equal(pw.ok, true);
  assert.notEqual(pw.password, r.password);
  const gone = await P.removeMailbox({ tenantId: T1, id: r.mailbox.id, actor: 'owner@acme.example' }, d);
  assert.equal(gone.status, 'removed');
  assert.equal(d.store.rows.length, 1);
  assert.equal((await P.listBusinessMailboxes({ tenantId: T1 }, d)).allowance.used, 0, 'a removed mailbox frees its place');
});

test('the route is mounted behind the ARION gate, writes need a business admin', () => {
  const arion = fs.readFileSync(path.join(here, '..', 'routes', 'arion.js'), 'utf8');
  assert.match(arion, /router\.use\('\/mailboxes', mailboxesRouter\);/);
  const r = fs.readFileSync(path.join(here, '..', 'routes', 'arion', 'mailboxes.js'), 'utf8');
  assert.match(r, /router\.use\(requireArionTenantAdmin\);/);
  const owner = fs.readFileSync(path.join(here, '..', 'lib', 'mailboxes', 'provision.js'), 'utf8')
    .match(/owner: '[^']*'/g).join('\n');
  assert.doesNotMatch(owner, /—|tenant|credits/i, 'words on screen');
});

/* ── mutants ───────────────────────────────────────────────────────────────── */

async function mutantImport(rel, find, replace) {
  const file = path.join(here, '..', rel);
  const src = fs.readFileSync(file, 'utf8');
  assert.ok(src.includes(find), `mutation target present: ${find}`);
  const tmp = path.join(path.dirname(file), `.mutant-${process.pid}-${Date.now()}-${path.basename(file)}`);
  fs.writeFileSync(tmp, src.replace(find, replace));
  try { return await import(pathToFileURL(tmp).href); } finally { fs.unlinkSync(tmp); }
}

async function fails(fn) {
  try { await fn(); return false; } catch (e) { return e instanceof assert.AssertionError; }
}

test('MUTANT: the write gate opened is caught', async () => {
  const M = await mutantImport('lib/mailboxes/provider.js', "if (String(env.MAILBOX_WRITES || '').trim().toLowerCase() !== 'live') return", 'if (false) return');
  assert.ok(await fails(async () => {
    assert.match(String(M.writeRefusal({})), /dry run/);
  }));
});

test('MUTANT: the domain right dropped from the allowance is caught', async () => {
  const M = await mutantImport('lib/mailboxes/allowance.js', 'const total = right ? included + withDomain + extras : 0;', 'const total = included + withDomain + extras;');
  assert.ok(await fails(async () => {
    assert.equal(M.mailboxAllowance(ent({ tier: 'pro', ownDomain: false })).total, 0);
  }));
});
