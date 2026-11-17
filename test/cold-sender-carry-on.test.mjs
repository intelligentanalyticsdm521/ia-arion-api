// test/cold-sender-carry-on.test.mjs — lib/coldSenderCarryOn.js: the runner
// that carries a bought cold sending domain on to 'active' (production 2 Nov
// 2026: intelligentanalyticsdm.net sat at 'payment_pending' because nothing
// called provisionColdSender again). Mocked Hostinger, in-memory store, no
// network, no database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  pickRows, argsFromRow, runColdSenderCarryOn, neverBuy, onlyThisRow, withCarryOnLock, startColdSenderCarryOn,
  CARRY_ON_STATUSES, STUCK_MS, COLD_SENDER_CARRY_ON_LOCK,
} from '../lib/coldSenderCarryOn.js';

const IA = '8C9527B9-8999-4B31-A306-F3D4CCC39FBD';
const B2 = '11111111-2222-3333-4444-555555555555';
const ENV = { COLD_SENDER_MAILBOX_KEY: crypto.randomBytes(32).toString('base64') };
const NOW = Date.parse('2026-11-02T16:00:00Z');
const H = 3600 * 1000;
const iso = (t) => new Date(t).toISOString();

// The production row (read 2 Nov 2026), reply/postal stand-ins.
function iaRow(over = {}) {
  return {
    cold_sender_domain_id: 1, tenant_id: IA, domain: 'intelligentanalyticsdm.net', business_domain: 'intelligentanalyticsdm.com',
    plan_key: 'authority', status: 'payment_pending', whois_profile_id: 14783373, owner_name: 'Brandon Sheriff',
    reply_to: 'owner@intelligentanalyticsdm.com', postal_address: '1 Main St, Town, ST 00000',
    mailbox_names: '["brandon","brandon.sheriff","bsheriff"]', last_error: null,
    created_at: iso(NOW - 15 * 60 * 1000), updated_at: iso(NOW - 15 * 60 * 1000), ...over,
  };
}

function mockHostinger({ domainStatus = 'active', mailOrder = null, dnsThrows = false } = {}) {
  const calls = [];
  return {
    calls,
    async checkDomainAvailability(label, tlds) { calls.push(['availability', label]); return tlds.map((t) => ({ domain: `${label}.${t}`, is_available: true, is_alternative: false })); },
    async getCatalog() { calls.push(['catalog']); return []; },
    async listWhoisProfiles() { return [{ id: 22, tld: 'com', entity_type: 'organization' }]; },
    async purchaseDomain(a) { calls.push(['purchase', a]); return { ok: true, data: { id: 1, status: 'completed' } }; },
    async enablePrivacyProtection(d) { calls.push(['privacy', d]); return { ok: true }; },
    async enableDomainLock(d) { calls.push(['lock', d]); return { ok: true }; },
    async getDomainInfo(d) { calls.push(['info', d]); return { status: domainStatus }; },
    async createDnsRecords(d, recs) {
      calls.push(['dns', d, recs.find((r) => r.name === '_dmarc')?.content]);
      if (dnsThrows === true || dnsThrows === d) throw new Error('socket hang up');
      return { ok: true };
    },
    async createDomainForwarding(a) { calls.push(['forward', a]); return { ok: true }; },
    async listMailOrders({ domain }) { calls.push(['mailOrders', domain]); return mailOrder ? [{ id: 'ORfree', status: mailOrder, domain: { name: domain }, expires_at: '2027-06-01T00:00:00Z' }] : []; },
    async createMailbox(a) { calls.push(['mailbox', a.localPart]); return { ok: true, data: { id: 'AC' + a.localPart } }; },
    async createForwarder(a) { calls.push(['forwarder', a.destination]); return { ok: true, data: { id: 'FW' + a.mailboxId } }; },
  };
}

function memStore(rows) {
  const domains = rows.map((r) => ({ ...r }));
  const mailboxes = [];
  const writes = [];
  return {
    domains, mailboxes, writes,
    async findDomain(t) { return domains.find((d) => d.tenant_id === t && !['retired', 'failed'].includes(d.status)) || null; },
    async listMailboxes(did) { return mailboxes.filter((m) => m.cold_sender_domain_id === did); },
    async insertDomain() { throw new Error('the carry-on must never insert a domain'); },
    async updateDomain(did, p) {
      writes.push([did, p]);
      const r = domains.find((d) => d.cold_sender_domain_id === did);
      if (p.status) r.status = p.status;
      if (p.mailOrderId) r.mail_order_id = p.mailOrderId;
      if (p.lastError !== undefined) r.last_error = p.lastError;
      return r;
    },
    async insertMailbox(m) { mailboxes.push({ cold_sender_domain_id: m.coldSenderDomainId, address: m.address, ...m }); },
  };
}

const quiet = () => {};
function run(store, hostinger, extra = {}) {
  const logs = []; const warns = [];
  const p = runColdSenderCarryOn({
    listRows: async () => store.domains, deps: { hostinger, store, env: ENV, log: quiet },
    log: (m) => logs.push(m), warn: (m) => warns.push(m), now: () => NOW, ...extra,
  });
  return p.then((summary) => ({ summary, logs, warns }));
}

test('picks only the carry-on statuses, rows changed in the last 14 days, one per business', () => {
  const rows = [
    ...CARRY_ON_STATUSES.map((s, i) => iaRow({ cold_sender_domain_id: 10 + i, tenant_id: `0000000${i}-0000-0000-0000-000000000000`, status: s })),
    iaRow({ cold_sender_domain_id: 20, tenant_id: 'a0000000-0000-0000-0000-000000000000', status: 'active' }),
    iaRow({ cold_sender_domain_id: 21, tenant_id: 'b0000000-0000-0000-0000-000000000000', status: 'failed' }),
    iaRow({ cold_sender_domain_id: 22, tenant_id: 'c0000000-0000-0000-0000-000000000000', status: 'retired' }),
    iaRow({ cold_sender_domain_id: 23, tenant_id: 'd0000000-0000-0000-0000-000000000000', updated_at: iso(NOW - 15 * 24 * H) }),
    iaRow({ cold_sender_domain_id: 24, tenant_id: 'e0000000-0000-0000-0000-000000000000', updated_at: iso(NOW - 13 * 24 * H) }),
    // two rows for one business: only its newest
    iaRow({ cold_sender_domain_id: 30, tenant_id: B2, created_at: iso(NOW - 2 * H) }),
    iaRow({ cold_sender_domain_id: 31, tenant_id: B2, created_at: iso(NOW - 1 * H) }),
  ];
  const ids = pickRows(rows, NOW).map((r) => r.cold_sender_domain_id).sort((a, b) => a - b);
  assert.deepEqual(ids, [10, 11, 12, 13, 24, 31]);
  assert.deepEqual([...CARRY_ON_STATUSES], ['payment_pending', 'purchased', 'dns_set', 'needs_mail_order']);
});

test('a row waiting on the email order is retried at any age; other statuses still age out (D-COLD-SENDER-RETRY-AGES-OUT)', async () => {
  const rows = [
    iaRow({ cold_sender_domain_id: 40, tenant_id: 'f0000000-0000-0000-0000-000000000001', status: 'needs_mail_order', updated_at: iso(NOW - 60 * 24 * H) }),
    iaRow({ cold_sender_domain_id: 41, tenant_id: 'f0000000-0000-0000-0000-000000000002', status: 'dns_set', updated_at: iso(NOW - 60 * 24 * H) }),
  ];
  assert.deepEqual(pickRows(rows, NOW).map((r) => r.cold_sender_domain_id), [40]);
  // The SQL says the same: the never-ages statuses are let through whatever their age.
  const seen = { inputs: {}, text: '' };
  const req = { input(n, _t, v) { seen.inputs[n] = v; return req; }, async query(q) { seen.text = q; return { recordset: [] }; } };
  const { listCarryOnRows } = await import('../lib/coldSenderCarryOn.js');
  await listCarryOnRows({ request: () => req }, { Int: 'int', NVarChar: () => 'nv' });
  assert.match(seen.text, /OR status IN \(@n0\)/);
  assert.equal(seen.inputs.n0, 'needs_mail_order');
});

test('rebuilds provisionColdSender args from the row as LUMEN builds them (forwardTo = https://business domain, no dmarcReportTo)', () => {
  assert.deepEqual(argsFromRow(iaRow()), {
    tenantId: IA, plan: 'authority', businessDomain: 'intelligentanalyticsdm.com', ownerName: 'Brandon Sheriff',
    replyTo: 'owner@intelligentanalyticsdm.com', forwardTo: 'https://intelligentanalyticsdm.com',
    postalAddress: '1 Main St, Town, ST 00000', mailboxNames: ['brandon', 'brandon.sheriff', 'bsheriff'],
    whoisProfileId: 14783373, expectDomain: 'intelligentanalyticsdm.net', confirm: true,
  });
  // names that no longer fit the plan are left out (the suggested names are used), never a refusal
  const a = argsFromRow(iaRow({ plan_key: 'growth', mailbox_names: '["a","b","c"]', business_domain: null, whois_profile_id: null }));
  assert.equal('mailboxNames' in a, false);
  assert.equal(a.forwardTo, null);
  assert.equal('whoisProfileId' in a, false);
});

test('a payment_pending row whose domain turned active carries on: privacy, lock, DNS, forward, then waits on the mail order; nothing bought', async () => {
  const store = memStore([iaRow()]);
  const h = mockHostinger({ domainStatus: 'active', mailOrder: null });
  const { summary, logs } = await run(store, h);
  const kinds = h.calls.map((c) => c[0]);
  assert.deepEqual(kinds, ['info', 'privacy', 'lock', 'dns', 'forward', 'mailOrders']);
  assert.deepEqual(h.calls.find((c) => c[0] === 'forward')[1], { domain: 'intelligentanalyticsdm.net', redirectUrl: 'https://intelligentanalyticsdm.com' });
  assert.equal(h.calls.find((c) => c[0] === 'dns')[2], 'v=DMARC1; p=none');
  assert.equal(store.domains[0].status, 'needs_mail_order');
  assert.deepEqual(store.writes.map((w) => w[1].status), ['purchased', 'dns_set', 'needs_mail_order']);
  assert.equal(summary.rows, 1);
  assert.equal(summary.failed, 1); // needs_mail_order is a not-ok step result (it wrote its own last_error)
  assert.match(store.domains[0].last_error, /mail order/i);
  assert.ok(logs.some((l) => l.includes('intelligentanalyticsdm.net: payment_pending -> needs_mail_order')));
  assert.ok(!logs.join('\n').includes('password'));
});

test('payment_pending whose domain is not active yet: waits, no DNS, no write, no purchase', async () => {
  const store = memStore([iaRow()]);
  const h = mockHostinger({ domainStatus: 'pending_setup' });
  const { summary } = await run(store, h);
  assert.deepEqual(h.calls.map((c) => c[0]), ['info']);
  assert.equal(store.domains[0].status, 'payment_pending');
  assert.equal(store.writes.length, 0);
  assert.equal(summary.waiting, 1);
});

test('a needs_mail_order row whose free email is now claimed makes the mailboxes and turns active', async () => {
  const store = memStore([iaRow({ status: 'needs_mail_order' })]);
  const h = mockHostinger({ mailOrder: 'active' });
  const { summary } = await run(store, h);
  assert.equal(store.domains[0].status, 'active');
  assert.deepEqual(h.calls.filter((c) => c[0] === 'mailbox').map((c) => c[1]), ['brandon', 'brandon.sheriff', 'bsheriff']);
  assert.equal(h.calls.filter((c) => c[0] === 'forwarder').length, 3);
  assert.equal(summary.advanced, 1);
  assert.ok(!h.calls.some((c) => c[0] === 'purchase'));
});

test('NEVER BUYS: a row gone (retired) between the list and the call stops before any Hostinger call and writes nothing', async () => {
  const store = memStore([iaRow()]);
  const listed = store.domains.map((r) => ({ ...r }));
  store.domains[0].status = 'retired';
  const h = mockHostinger();
  const { summary } = await run(store, h, { listRows: async () => listed });
  assert.deepEqual(h.calls, []);
  assert.equal(summary.results[0].error, 'row_changed');
  assert.equal(store.writes.length, 0);
});

test('NEVER BUYS: even a provision that reached the Buy block cannot call Hostinger purchaseDomain', async () => {
  const store = memStore([iaRow()]);
  const h = mockHostinger();
  const provision = async (args, deps) => deps.hostinger.purchaseDomain({ domain: args.expectDomain, itemId: 'x', whoisOwnerId: 1 });
  const { warns } = await run(store, h, { provision });
  assert.equal(h.calls.filter((c) => c[0] === 'purchase').length, 0);
  assert.ok(warns.some((w) => /REFUSED a purchase of intelligentanalyticsdm\.net/.test(w)));
  const r = await neverBuy(h).purchaseDomain({ domain: 'x.net' });
  assert.equal(r.ok, false);
  assert.equal(h.calls.length, 0);
});

test('onlyThisRow: another row for the business, or none, throws; this row (or it just turned active) passes', async () => {
  const row = iaRow();
  const s = (found) => onlyThisRow({ findDomain: async () => found }, row);
  await assert.rejects(() => s(null).findDomain(IA));
  await assert.rejects(() => s({ ...row, cold_sender_domain_id: 2 }).findDomain(IA));
  await assert.rejects(() => s({ ...row, status: 'failed' }).findDomain(IA));
  assert.equal((await s({ ...row, status: 'dns_set' }).findDomain(IA)).status, 'dns_set');
  assert.equal((await s({ ...row, status: 'active' }).findDomain(IA)).status, 'active');
});

test('one business failing never stops the others; the failure lands on last_error', async () => {
  const other = iaRow({ cold_sender_domain_id: 2, tenant_id: B2, domain: 'getacme.net', business_domain: 'acme.com', plan_key: 'essentials', mailbox_names: null, status: 'needs_mail_order', created_at: iso(NOW - 5 * H) });
  const store = memStore([iaRow({ status: 'purchased' }), other]);
  // one Hostinger account: A's DNS write throws, B's free email is claimed
  const h = mockHostinger({ dnsThrows: 'intelligentanalyticsdm.net', mailOrder: 'active' });
  const { summary, logs } = await run(store, h);
  assert.equal(summary.rows, 2);
  assert.equal(store.domains[0].status, 'purchased');
  assert.match(store.domains[0].last_error, /^carry-on: threw: socket hang up/);
  assert.equal(store.domains[1].status, 'active');
  assert.equal(store.mailboxes.length, 1);
  assert.ok(logs.some((l) => l.includes('intelligentanalyticsdm.net: purchased -> purchased | not ok (threw)')));
  assert.ok(logs.some((l) => l.includes('getacme.net: needs_mail_order -> active | ok')));
});

test('a row in the same status 24 h+ warns once a day, not every pass', async () => {
  const warned = new Map();
  const old = iaRow({ updated_at: iso(NOW - 30 * H) });
  const h = mockHostinger({ domainStatus: 'pending_setup' });
  let t = NOW;
  const pass = () => runColdSenderCarryOn({ listRows: async () => [old], deps: { hostinger: h, store: memStore([old]), env: ENV }, log: quiet, warn: (m) => warns.push(m), now: () => t, warned });
  const warns = [];
  await pass();
  t += 10 * 60 * 1000; await pass();
  t += 6 * H; await pass();
  assert.equal(warns.filter((w) => /has been 'payment_pending' for 30 h/.test(w)).length, 1);
  t = NOW + STUCK_MS + 1; await pass();
  assert.equal(warns.filter((w) => /has been 'payment_pending'/.test(w)).length, 2);
  // a fresh row never warns
  const w2 = [];
  await runColdSenderCarryOn({ listRows: async () => [iaRow()], deps: { hostinger: h, store: memStore([iaRow()]), env: ENV }, log: quiet, warn: (m) => w2.push(m), now: () => NOW });
  assert.equal(w2.length, 0);
});

function fakeSql(lockResult, events) {
  class Transaction { async begin() { events.push('begin'); } async commit() { events.push('commit'); } async rollback() { events.push('rollback'); } }
  class Request {
    input(n, _t, v) { events.push(['input', n, v]); return this; }
    async query(q) { events.push(/sp_getapplock[\s\S]*@LockOwner = 'Transaction'[\s\S]*@LockTimeout = 0/.test(q) ? 'applock' : 'other'); return { recordset: [{ lock_result: lockResult }] }; }
  }
  return { Transaction, Request, NVarChar: () => 'nvarchar', Int: 'int' };
}

test('the single-instance lock: held elsewhere -> skipped; granted -> the pass runs; the transaction always ends', async () => {
  const e1 = [];
  let ran = 0;
  assert.deepEqual(await withCarryOnLock({}, fakeSql(-1, e1), async () => { ran += 1; }), { locked: true });
  assert.equal(ran, 0);
  assert.deepEqual(e1.filter((x) => typeof x === 'string'), ['begin', 'applock', 'commit']);
  assert.ok(e1.some((x) => Array.isArray(x) && x[2] === COLD_SENDER_CARRY_ON_LOCK));
  const e2 = [];
  assert.deepEqual(await withCarryOnLock({}, fakeSql(0, e2), async () => 'done'), { locked: false, value: 'done' });
  const e3 = [];
  await assert.rejects(() => withCarryOnLock({}, fakeSql(0, e3), async () => { throw new Error('boom'); }));
  assert.equal(e3.at(-1), 'commit');
});

test('the timer: off with COLD_SENDER_CARRY_ON_DISABLED; otherwise a tick takes the lock, lists and carries on', async () => {
  const log = { log: quiet, warn: quiet, error: quiet };
  assert.equal(startColdSenderCarryOn({ env: { COLD_SENDER_CARRY_ON_DISABLED: '1' }, log }), null);
  // The timer reads the real clock (Date.now), so its row is dated from the real clock too: a row dated from the fixed
  // NOW fell out of the 14-day window on 16 Nov 2026 15:45Z and the test went red with no code change (D-TEST-COLD-SENDER-CLOCK).
  const fresh = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const store = memStore([iaRow({ created_at: fresh, updated_at: fresh })]);
  const h = mockHostinger({ domainStatus: 'active' });
  const events = [];
  const sqlLib = fakeSql(0, events);
  const pool = { request: () => ({ input() { return this; }, async query() { return { recordset: store.domains }; } }) };
  const lines = [];
  const t = startColdSenderCarryOn({ env: {}, firstMs: 1e9, everyMs: 1e9, log: { log: (m) => lines.push(m), warn: quiet, error: (m) => lines.push(m) }, getPool: async () => pool, sqlLib, getDeps: async () => ({ hostinger: h, store, env: ENV, log: quiet }) });
  try {
    await t.tick();
  } finally { t.stop(); }
  assert.ok(events.includes('applock'));
  assert.equal(store.domains[0].status, 'needs_mail_order');
  assert.ok(!h.calls.some((c) => c[0] === 'purchase'));
  assert.ok(lines.some((l) => /pass: 1 row\(s\)/.test(l)), lines.join('\n'));
});

/* ── 17 Nov 2026: "Check again now" / "Try again now" / "Done, check now" = runOne ──
 * Scope SCOPE_COLD_SENDER_DO_IT_IN_THE_PORTAL_2026-11-17 section 6: the carry-on
 * for ONE business behind the timer's two guards. RETRY NEVER BUYS.
 * RED on review/1117 8e5d024: runOne does not exist, nothing stamps the check.
 *
 * MUTATION-CHECKED (the MUTANT test compiles a copy of the real source):
 *   - neverBuy removed from the single-row run -> a retry that reaches the Buy block buys
 */
import fs17 from 'node:fs';
import path17 from 'node:path';
import { fileURLToPath as toPath17, pathToFileURL as toUrl17 } from 'node:url';
import { runOne, carryOnRow, RETRY_EVERY_MS } from '../lib/coldSenderCarryOn.js';

const here17 = path17.dirname(toPath17(import.meta.url));

/** memStore plus what migration 177 adds; like the new SQL, only a retired row is hidden. */
function memStore17(rows) {
  const s = memStore(rows);
  s.findDomain = async (t) => s.domains.find((d) => String(d.tenant_id).toLowerCase() === String(t).toLowerCase() && d.status !== 'retired') || null;
  s.touched = [];
  s.touchChecked = async (id, o) => { s.touched.push([id, o]); const r = s.domains.find((d) => d.cold_sender_domain_id === id); r.last_checked_at = 'now'; if (o?.tried) r.step_tries = (r.step_tries || 0) + 1; };
  return s;
}
const one = (store, h, extra = {}) => runOne({ tenantId: IA, deps: { hostinger: h, store, env: ENV, log: quiet }, log: quiet, warn: quiet, now: () => NOW, limiter: new Map(), ...extra });

test('runOne carries on ONE business: the next step is done, the check is stamped, nothing is bought', async () => {
  const store = memStore17([iaRow(), iaRow({ cold_sender_domain_id: 2, tenant_id: B2, domain: 'other.net' })]);
  const h = mockHostinger({ domainStatus: 'active' });
  const r = await one(store, h);
  assert.equal(r.ok, true);
  assert.equal(r.before, 'payment_pending');
  assert.equal(r.after, 'needs_mail_order');
  assert.equal(r.advanced, true);
  assert.equal(store.domains[0].last_checked_at, 'now');
  assert.deepEqual(store.touched, [[1, { tried: false }]], 'a step that moved on is not a failed try');
  assert.ok(!h.calls.some((c) => c[0] === 'purchase'));
  assert.equal(store.domains[1].status, 'payment_pending', "the other business's row is not touched");
  assert.ok(!h.calls.some((c) => c[1] === 'other.net'));
  // waiting again: the same step counts a try
  const again = await one(store, h);
  assert.equal(again.advanced, false);
  assert.equal(store.domains[0].step_tries, 1);
});

test('RETRY NEVER BUYS: a single-row run whose provision reached the Buy block cannot call Hostinger purchaseDomain', async () => {
  const store = memStore17([iaRow()]);
  const h = mockHostinger();
  const rogue = async (args, deps) => { const b = await deps.hostinger.purchaseDomain({ domain: 'rogue.net' }); return { ok: false, error: 'purchase_failed', message: b.error }; };
  const r = await one(store, h, { provision: rogue });
  assert.equal(r.ok, true, 'the press is answered');
  assert.equal(r.error, 'purchase_failed');
  assert.equal(h.calls.filter((c) => c[0] === 'purchase').length, 0, 'the real purchaseDomain was never called');
});

test('MUTANT: with neverBuy removed, the same rogue retry BUYS (so the guard is what stops it)', async () => {
  const src = fs17.readFileSync(path17.join(here17, '..', 'lib', 'coldSenderCarryOn.js'), 'utf8');
  const from = 'hostinger: neverBuy(deps.hostinger, warn),';
  assert.ok(src.includes(from), 'the guard is in the source');
  const lib = toUrl17(path17.join(here17, '..', 'lib')).href;
  const out = src.replace(from, 'hostinger: deps.hostinger,').replace(/from '\.\/(coldSender|coldSenderSteps|coldSenderTickets)\.js'/g, `from '${lib}/$1.js'`);
  const file = path17.join(here17, `.mutant-retry-${process.pid}.mjs`);
  fs17.writeFileSync(file, out);
  let mod;
  try { mod = await import(toUrl17(file).href); } finally { fs17.unlinkSync(file); }
  const store = memStore17([iaRow()]);
  const h = mockHostinger();
  const rogue = async (args, deps) => { await deps.hostinger.purchaseDomain({ domain: 'rogue.net' }); return { ok: true, status: 'payment_pending' }; };
  await mod.runOne({ tenantId: IA, deps: { hostinger: h, store, env: ENV, log: quiet }, log: quiet, warn: quiet, now: () => NOW, limiter: new Map(), provision: rogue });
  assert.equal(h.calls.filter((c) => c[0] === 'purchase').length, 1, 'the mutant buys');
});

test('runOne refuses what is not this business\'s own waiting row: no row, a finished one, a stopped one, a bad id', async () => {
  const h = mockHostinger();
  const none = await one(memStore17([]), h);
  assert.deepEqual([none.ok, none.error, none.message], [false, 'nothing_to_retry', 'Nothing to retry.']);
  const stopped = await one(memStore17([iaRow({ status: 'failed' })]), h);
  assert.equal(stopped.error, 'nothing_to_retry');
  const active = await one(memStore17([iaRow({ status: 'active' })]), h);
  assert.deepEqual([active.ok, active.nothing, active.message], [true, true, 'Nothing to retry.']);
  assert.equal((await one(memStore17([iaRow()]), h, { tenantId: 'not-a-business' })).error, 'bad_tenant');
  assert.equal(h.calls.length, 0, 'none of them reached Hostinger');
  // another business's id runs only that business's row
  const store = memStore17([iaRow(), iaRow({ cold_sender_domain_id: 2, tenant_id: B2, domain: 'other.net' })]);
  const h2 = mockHostinger({ domainStatus: 'active' });
  await one(store, h2, { tenantId: B2 });
  assert.equal(store.domains[0].status, 'payment_pending');
  assert.equal(store.domains[1].status, 'needs_mail_order');
});

test('one press a minute per business: the second is told to wait and runs nothing; staff are not limited', async () => {
  const store = memStore17([iaRow()]);
  const h = mockHostinger({ domainStatus: 'pending_setup' });
  const limiter = new Map();
  let at = NOW;
  const press = (extra = {}) => runOne({ tenantId: IA, deps: { hostinger: h, store, env: ENV, log: quiet }, log: quiet, warn: quiet, now: () => at, limiter, ...extra });
  assert.equal((await press()).ok, true);
  const n = h.calls.length;
  const soon = await press();
  assert.deepEqual([soon.ok, soon.error, soon.message], [false, 'too_soon', 'We just checked. Try again in a minute.']);
  assert.equal(h.calls.length, n, 'nothing ran');
  assert.equal((await press({ staff: true })).ok, true, "staff's Done, check now is not limited");
  at += RETRY_EVERY_MS;
  assert.equal((await press()).ok, true);
});

test('carryOnRow never throws and a row replaced between the read and the run is left alone, unstamped', async () => {
  const store = memStore17([iaRow()]);
  const listed = { ...store.domains[0] };
  store.domains[0].status = 'retired';
  const r = await carryOnRow(listed, { deps: { hostinger: mockHostinger(), store, env: ENV, log: quiet }, log: quiet, warn: quiet, now: () => NOW });
  assert.equal(r.error, 'row_changed');
  assert.deepEqual(store.touched, []);
});
