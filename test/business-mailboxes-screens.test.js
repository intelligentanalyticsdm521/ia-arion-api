// test/business-mailboxes-screens.test.js - what the Mailboxes screens need from
// arion-api (walks/MOCKUP_BUSINESS_MAILBOXES_2026-11-10, built 16 Nov 2026 on its
// Recommended answers): the business's own domain when it has no mailbox yet, the
// Email records rows and their status, IDA adding the records where it holds the
// DNS (behind MAILBOX_WRITES; the MX moved only on the owner's OK), whether
// writes are real, and IDA staff's Mailboxes waiting list and Try again.
//
// MUTATION-CHECKED by the MUTANT tests at the bottom (compiled copies of the real
// source with one change, each must fail its check):
//   - the MAILBOX_WRITES gate dropped from applyMailboxDns  -> a dry run writes the zone
//   - the owner's OK dropped from the MX switch             -> mail moved without asking
//   - the password left in staff's Try again answer        -> staff see the owner's password
//   - the free idasites.com address taken as the own domain -> a mailbox on IDA's domain
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { dnsRows, zoneWrites, dnsPlan, mailboxDnsRecords } from '../lib/mailboxes/dns.js';
import { stubMailboxProvider, hostingerMailboxProvider } from '../lib/mailboxes/provider.js';
import { pickOwnDomain } from '../lib/mailboxes/store.js';
import * as P from '../lib/mailboxes/provision.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const T1 = 'b2b2b2b2-0000-4000-8000-000000000001';
const T2 = 'b2b2b2b2-0000-4000-8000-000000000002';
const LIVE = { MAILBOX_WRITES: 'live', SQL_SERVER: 'sql-iadm-prod.database.windows.net' };

const ent = (tier = 'pro') => ({
  decided: true,
  products: { arion: { owned: true, tier, decided: true } },
  features: { arion_own_domain: { allowed: tier !== 'lite' }, arion_mailboxes: { limit: { lite: 0, standard: 1, pro: 3, business: 10 }[tier] } },
  addons: { custom_domain: { active: false } },
});

function memStore() {
  const rows = [];
  let id = 0;
  return {
    rows,
    async listForTenant(t) { return rows.filter((r) => r.tenant_id === t && r.status !== 'removed'); },
    async findLiveByAddress(a) { return rows.find((r) => r.address === a && r.status !== 'removed') || null; },
    async get(t, i) { return rows.find((r) => r.tenant_id === t && r.business_mailbox_id === i) || null; },
    async getById(i) { return rows.find((r) => r.business_mailbox_id === i) || null; },
    async listWaiting(statuses) { return rows.filter((r) => statuses.includes(r.status)); },
    async insert(m) {
      const row = { business_mailbox_id: ++id, tenant_id: m.tenantId, domain: m.domain, local_part: m.localPart, address: m.address, display_name: m.displayName, status: m.status, status_detail: m.statusDetail, paid_by: m.paidBy, provider_mailbox_id: m.providerMailboxId, storage_quota_mb: m.storageQuotaMb, sends_per_day: m.sendsPerDay, stubbed: m.stubbed, created_at: new Date() };
      rows.push(row);
      return row;
    },
    async update(i, f) {
      const r = rows.find((x) => x.business_mailbox_id === i);
      for (const [k, col] of [['status', 'status'], ['statusDetail', 'status_detail'], ['providerMailboxId', 'provider_mailbox_id']]) if (f[k] !== undefined) r[col] = f[k];
      return r;
    },
  };
}

function zoneDeps({ zone = [], env = {}, own = 'acme.example', tier = 'pro', provider = null } = {}) {
  const writes = [];
  return {
    writes,
    provider: provider || stubMailboxProvider({ seats: 5 }),
    store: memStore(),
    getEntitlements: async () => ent(tier),
    readZone: async () => zone,
    writeZone: async (domain, records, overwrite) => { writes.push({ domain, records, overwrite }); return { ok: true }; },
    ownDomain: async () => own,
    businessNames: async (ids) => new Map(ids.map((i) => [String(i).toLowerCase(), i === T1 ? 'Acme Plumbing' : 'Summit Lawn Care'])),
    env,
  };
}

const GOOGLE_ZONE = [
  { name: '@', type: 'MX', records: [{ content: '1 aspmx.l.google.com.' }] },
  { name: '@', type: 'TXT', records: [{ content: '"v=spf1 include:_spf.google.com ~all"' }, { content: '"google-site-verification=abc"' }] },
  { name: '_dmarc', type: 'TXT', records: [{ content: '"v=DMARC1; p=quarantine"' }] },
];

/* ── the business's own domain ─────────────────────────────────────────────── */

test('the page opens on the domain the business website is on, never a free or temporary address', async () => {
  assert.equal(pickOwnDomain(['acme.idasites.com', 'site.hostingersite.com', 'https://www.AcmePlumbing.com/']), 'acmeplumbing.com');
  assert.equal(pickOwnDomain(['acme.idasites.com']), null);
  assert.equal(pickOwnDomain([]), null);
  const d = zoneDeps({ own: 'acmeplumbing.com' });
  const list = await P.listBusinessMailboxes({ tenantId: T1 }, d);
  assert.equal(list.domain, 'acmeplumbing.com');
  assert.equal(list.allowance.total, 3);
  const none = await P.listBusinessMailboxes({ tenantId: T1 }, { ...d, ownDomain: async () => null });
  assert.equal(none.domain, null);
  assert.equal(none.dns, null);
});

test('the mailboxes\' own domain wins over the website once a mailbox exists', async () => {
  const d = zoneDeps({ own: 'acmeplumbing.com' });
  await P.requestMailbox({ tenantId: T1, domain: 'acme.example', localPart: 'info' }, d);
  assert.equal((await P.listBusinessMailboxes({ tenantId: T1, domain: 'other.example' }, d)).domain, 'acme.example');
});

test('the page is told whether mailbox changes are real: stand-in, dry run or live', async () => {
  assert.equal((await P.listBusinessMailboxes({ tenantId: T1 }, zoneDeps())).writes, 'stand_in');
  const fake = { listMailOrders: async () => [], getMailOrderPlan: async () => null, listMailboxes: async () => [] };
  assert.equal((await P.listBusinessMailboxes({ tenantId: T1 }, zoneDeps({ provider: hostingerMailboxProvider({ hostinger: fake, env: {} }) }))).writes, 'dry_run');
  assert.equal((await P.listBusinessMailboxes({ tenantId: T1 }, zoneDeps({ env: LIVE, provider: hostingerMailboxProvider({ hostinger: fake, env: LIVE }) }))).writes, 'live');
});

/* ── the Email records card (screen 3) ─────────────────────────────────────── */

test('the rows match the mockup: MX waiting for the OK, SPF to update, DKIM to add, the owner\'s DMARC kept', async () => {
  const d = zoneDeps({ zone: GOOGLE_ZONE });
  const { dns } = await P.listBusinessMailboxes({ tenantId: T1 }, d);
  assert.equal(dns.managed_by_ida, true);
  assert.match(dns.mail_elsewhere, /^Mail for acme\.example goes somewhere else today \(aspmx\.l\.google\.com\)/);
  const by = Object.fromEntries(dns.rows.map((r) => [`${r.kind} ${r.name}`, r]));
  assert.deepEqual([by['MX @'].value, by['MX @'].status], ['5 mx1.hostinger.com, 10 mx2.hostinger.com', 'waiting_ok']);
  assert.deepEqual([by['TXT (SPF) @'].value, by['TXT (SPF) @'].status], ['v=spf1 include:_spf.google.com include:_spf.mail.hostinger.com ~all', 'to_update']);
  for (const x of ['a', 'b', 'c']) {
    assert.deepEqual([by[`CNAME (DKIM) hostingermail-${x}._domainkey`].value, by[`CNAME (DKIM) hostingermail-${x}._domainkey`].status], [`hostingermail-${x}.dkim.mail.hostinger.com`, 'to_add']);
  }
  assert.deepEqual([by['TXT (DMARC) _dmarc'].value, by['TXT (DMARC) _dmarc'].status], ['v=DMARC1; p=quarantine', 'kept']);
  assert.equal(dns.rows.filter((r) => r.kind === 'MX').length, 1, 'both mail servers on one row');
});

test('a zone IDA cannot read: every row says to add it where the domain is managed', () => {
  const rows = dnsRows(mailboxDnsRecords('acme.example'), null);
  assert.ok(rows.length >= 6);
  assert.ok(rows.every((r) => r.status === 'manual'));
});

test('a zone with everything in place reads "in place"', () => {
  const recs = mailboxDnsRecords('acme.example');
  const flat = recs.map((r) => ({ type: r.type, name: r.name.toLowerCase(), content: r.content }));
  const rows = dnsRows(recs, dnsPlan('acme.example', flat));
  assert.ok(rows.every((r) => r.status === 'in_place' || r.status === 'kept'), JSON.stringify(rows));
});

test('the writes: adds appended, SPF replaced with the site verification kept, the MX only on the OK', () => {
  const flat = [
    { type: 'MX', name: '@', content: '1 aspmx.l.google.com.' },
    { type: 'TXT', name: '@', content: '"v=spf1 include:_spf.google.com ~all"' },
    { type: 'TXT', name: '@', content: '"google-site-verification=abc"' },
  ];
  const ask = zoneWrites('acme.example', flat);
  assert.equal(ask.needsOk, true);
  assert.equal(ask.writes.some((w) => w.records.some((r) => r.type === 'MX')), false, 'no MX without the owner\'s OK');
  const spf = ask.writes.find((w) => w.why === 'spf_update');
  assert.equal(spf.overwrite, true);
  assert.deepEqual(spf.records.map((r) => r.content).sort(), ['google-site-verification=abc', 'v=spf1 include:_spf.google.com include:_spf.mail.hostinger.com ~all'].sort());
  const ok = zoneWrites('acme.example', flat, { switchMail: true });
  assert.equal(ok.needsOk, false);
  const mx = ok.writes.find((w) => w.why === 'mx_switch');
  assert.equal(mx.overwrite, true);
  assert.deepEqual(mx.records.map((r) => r.content), ['5 mx1.hostinger.com.', '10 mx2.hostinger.com.']);
  const add = ok.writes.find((w) => w.why === 'add');
  assert.equal(add.overwrite, false);
  assert.equal(add.records.some((r) => r.type === 'MX'), false);
});

test('Switch my mail here: a dry run writes nothing and says so; live writes; mail elsewhere waits for the OK', async () => {
  const dry = zoneDeps({ zone: GOOGLE_ZONE });
  const a = await P.applyMailboxDns({ tenantId: T1, switchMail: true }, dry);
  assert.equal(a.code, 'dry_run');
  assert.match(a.message, /switched off here, so no email record was changed/);
  assert.ok(a.wouldCall.length >= 2);
  assert.deepEqual(dry.writes, []);

  const live = zoneDeps({ zone: GOOGLE_ZONE, env: LIVE });
  const wait = await P.applyMailboxDns({ tenantId: T1 }, live);
  assert.equal(wait.code, 'needs_ok');
  assert.deepEqual(live.writes, [], 'nothing changed until the owner says so');
  const done = await P.applyMailboxDns({ tenantId: T1, switchMail: true }, live);
  assert.equal(done.ok, true);
  assert.ok(live.writes.some((w) => w.overwrite && w.records.some((r) => r.type === 'MX')));

  const elsewhere = zoneDeps({ env: LIVE });
  elsewhere.readZone = async () => null;
  assert.equal((await P.applyMailboxDns({ tenantId: T1 }, elsewhere)).code, 'not_ida_dns');
  assert.deepEqual(elsewhere.writes, []);
  assert.equal((await P.applyMailboxDns({ tenantId: T1 }, { ...zoneDeps({ env: LIVE }), ownDomain: async () => null })).code, 'no_domain');
});

test('a mailbox made on a domain IDA holds gets its records added, never the MX move', async () => {
  const d = zoneDeps({ zone: [], env: LIVE });
  const r = await P.requestMailbox({ tenantId: T1, domain: 'acme.example', localPart: 'info' }, d);
  assert.equal(r.status, 'active');
  assert.equal(r.dns, 'added');
  assert.ok(d.writes.length >= 1);
  const g = zoneDeps({ zone: GOOGLE_ZONE, env: LIVE });
  const r2 = await P.requestMailbox({ tenantId: T1, domain: 'acme.example', localPart: 'info' }, g);
  assert.equal(r2.dns, 'needs_ok');
  assert.deepEqual(g.writes, [], 'mail that goes elsewhere is never moved by making a mailbox');
  const dry = zoneDeps({ zone: [] });
  assert.equal((await P.requestMailbox({ tenantId: T1, domain: 'acme.example', localPart: 'info' }, dry)).dns, 'dry_run');
  assert.deepEqual(dry.writes, []);
});

/* ── IDA staff: Mailboxes waiting (screen 4) ───────────────────────────────── */

test('staff see every business\'s waiting mailbox and what IA does in hPanel', async () => {
  const d = zoneDeps({ tier: 'business' });
  await P.requestMailbox({ tenantId: T1, domain: 'noorder-acme.example', localPart: 'sales' }, d);
  await P.requestMailbox({ tenantId: T2, domain: 'summitlawn.example', localPart: 'info' }, d);
  const list = await P.listWaitingMailboxes(d);
  assert.equal(list.length, 1, 'a ready mailbox is not on the list');
  assert.deepEqual([list[0].business, list[0].address, list[0].status], ['Acme Plumbing', 'sales@noorder-acme.example', 'needs_mail_order']);
  assert.match(list[0].step, /^Buy Hostinger Email \(Business Starter\) for this domain in IA's Hostinger account/);
});

test('staff Try again finishes the mailbox and never shows its password', async () => {
  const d = zoneDeps({ tier: 'business' });
  const first = await P.requestMailbox({ tenantId: T1, domain: 'noorder-acme.example', localPart: 'sales' }, d);
  const still = await P.staffRetryMailbox({ id: first.mailbox.id }, d);
  assert.equal(still.status, 'needs_mail_order');
  d.provider.setUpInHpanel('noorder-acme.example');
  const done = await P.staffRetryMailbox({ id: first.mailbox.id }, d);
  assert.equal(done.status, 'active');
  assert.equal(done.password, undefined);
  assert.equal(JSON.stringify(done).includes('Cs'), false);
  assert.match(done.note, /owner sets its password with New password/);
  assert.equal((await P.staffRetryMailbox({ id: 999 }, d)).code, 'not_found');
  assert.equal((await P.listWaitingMailboxes(d)).length, 0);
});

test('the routes: Email records behind the business admin, staff behind the founder gate', () => {
  const r = fs.readFileSync(path.join(here, '..', 'routes', 'arion', 'mailboxes.js'), 'utf8');
  assert.match(r, /router\.post\('\/dns'/);
  assert.match(r, /admin\.use\('\/mailboxes', requireFounder\);/);
  assert.ok(r.indexOf("router.post('/dns'") < r.indexOf("router.delete('/:id'"));
  const idx = fs.readFileSync(path.join(here, '..', 'index.js'), 'utf8');
  assert.match(idx, /app\.use\('\/admin', createMailboxesAdminRouter\(\)\);/);
  const words = fs.readFileSync(path.join(here, '..', 'lib', 'mailboxes', 'provision.js'), 'utf8').match(/message: '[^']*'|message: `[^`]*`|note: '[^']*'/g).join('\n');
  assert.doesNotMatch(words, /—|–|tenant|credits/i, 'words on screen');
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

test('MUTANT: the MAILBOX_WRITES gate dropped from applyMailboxDns is caught', async () => {
  const M = await mutantImport('lib/mailboxes/provision.js', 'const refusal = writeRefusal(deps.env || {});', 'const refusal = null;');
  assert.ok(await fails(async () => {
    const d = zoneDeps({ zone: [] });
    await M.applyMailboxDns({ tenantId: T1 }, d);
    assert.deepEqual(d.writes, []);
  }));
});

test('MUTANT: the owner\'s OK dropped from the MX switch is caught', async () => {
  const M = await mutantImport('lib/mailboxes/dns.js', 'if (mxConflict && switchMail) writes.push', 'if (mxConflict) writes.push');
  assert.ok(await fails(async () => {
    const w = M.zoneWrites('acme.example', [{ type: 'MX', name: '@', content: '1 aspmx.l.google.com.' }]);
    assert.equal(w.writes.some((x) => x.records.some((r) => r.type === 'MX')), false);
  }));
});

test('MUTANT: the password left in staff\'s Try again is caught', async () => {
  const M = await mutantImport('lib/mailboxes/provision.js', '    ...rest,\n    ...(out.status', '    ...out,\n    ...(out.status');
  assert.ok(await fails(async () => {
    const d = zoneDeps({ tier: 'business' });
    const first = await M.requestMailbox({ tenantId: T1, domain: 'noorder-acme.example', localPart: 'sales' }, d);
    d.provider.setUpInHpanel('noorder-acme.example');
    assert.equal((await M.staffRetryMailbox({ id: first.mailbox.id }, d)).password, undefined);
  }));
});

test('MUTANT: the free address taken as the own domain is caught', async () => {
  const M = await mutantImport('lib/mailboxes/store.js', "if (d && d.includes('.') && !NOT_OWN_DOMAIN_RE.test(d)) return d;", "if (d && d.includes('.')) return d;");
  assert.ok(await fails(async () => {
    assert.equal(M.pickOwnDomain(['acme.idasites.com']), null);
  }));
});
