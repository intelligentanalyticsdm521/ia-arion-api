// test/cold-sender-stuck-ticket.test.mjs — the automatic support ticket for a
// cold sending domain stuck on a step (Brandon 17 Nov 2026: "if there is a
// problem we need a retry button or an open support ticket if there continues
// to be an issue"; scope SCOPE_COLD_SENDER_DO_IT_IN_THE_PORTAL_2026-11-17
// section 7; approved limits: machines 2 hours, our team 1 business day, the
// owner's click never, "Setup stopped" 14 days after the ticket).
//
//   - one ticket past the limit, none before
//   - never a second ticket for the same step (TICKETS OPEN ONCE)
//   - a failed ticket call stores nothing and is tried again on the next pass
//   - the ticket is finished when its step is passed, and at 'active'
//   - 14 days after the ticket with no progress: 'failed', never carried on
//   - the owner's confirmation click: never a ticket, ONE reminder after 3 days
//
// MUTATION-CHECKED (the MUTANT tests at the bottom compile a copy of the real
// source with one guard removed; each must then break its check):
//   - "no ticket for this step yet" removed  -> a second ticket every pass
//   - the limit removed                      -> a ticket before the limit
//   - "store only a real ticket id" removed  -> a false reference is stored
//
// RED on review/1117 8e5d024: stuckRules, runConfirmations and
// lib/coldSenderTickets.js do not exist.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runColdSenderCarryOn, runConfirmations, stuckRules, CARRY_ON_STATUSES } from '../lib/coldSenderCarryOn.js';
import { stuckTicket, staffNextStep, howLong } from '../lib/coldSenderTickets.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const IA = '8c9527b9-8999-4b31-a306-f3d4ccc39fbd';
const ENV = { COLD_SENDER_MAILBOX_KEY: crypto.randomBytes(32).toString('base64') };
const T = (s) => Date.parse(s);
const DAY = 24 * 3600 * 1000;
const quiet = (m) => { if (process.env.SHOW) console.log(m); };

// IA's production row as read 17 Nov 2026: records set 2 Nov, waiting for email since 13 Nov.
const iaRow = (over = {}) => ({
  cold_sender_domain_id: 2, tenant_id: IA, domain: 'intelligentanalyticsdm.net', business_domain: 'intelligentanalyticsdm.com',
  plan_key: 'authority', status: 'needs_mail_order', owner_name: 'Brandon Sheriff', reply_to: 'owner@intelligentanalyticsdm.com',
  mailbox_names: '["brandon","brandon.sheriff","bsheriff"]', last_error: 'No mail order on the domain yet',
  purchased_at: '2026-11-02T15:45:00Z', created_at: '2026-11-02T15:45:00Z', updated_at: '2026-11-13T17:23:00Z', step_since: null,
  step_tries: 0, auto_setup: false, names_confirmed_at: '2026-11-02T15:45:00Z', mail_order_id: null,
  stuck_ticket_ref: null, stuck_ticket_at: null, stuck_ticket_step: null, ...over,
});

function memStore(rows, clock) {
  const domains = rows.map((r) => ({ ...r }));
  const mailboxes = [];
  const stamp = () => new Date(clock()).toISOString();
  return {
    domains, mailboxes,
    async findDomain(t) { return domains.find((d) => String(d.tenant_id).toLowerCase() === String(t).toLowerCase() && d.status !== 'retired') || null; },
    async listMailboxes(id) { return mailboxes.filter((m) => m.cold_sender_domain_id === id); },
    async insertDomain() { throw new Error('the carry-on must never insert a domain'); },
    async updateDomain(id, p) {
      const r = domains.find((d) => d.cold_sender_domain_id === id);
      if (p.status && p.status !== r.status) { r.status = p.status; r.updated_at = stamp(); }
      if (p.mailOrderId) r.mail_order_id = p.mailOrderId;
      if (p.lastError !== undefined) r.last_error = p.lastError;
      if (p.mailOnAt && !r.mail_on_at) r.mail_on_at = stamp();
      if (p.activeAt && !r.active_at) r.active_at = stamp();
      if (p.stepStarted) { r.step_since = stamp(); r.step_tries = 0; }
      return r;
    },
    async insertMailbox(m) { mailboxes.push({ cold_sender_domain_id: m.coldSenderDomainId, address: m.address, forwarder_id: m.forwarderId, forwarder_confirmed: m.forwarderConfirmed ?? null }); },
    async touchChecked(id, { tried } = {}) { const r = domains.find((d) => d.cold_sender_domain_id === id); r.last_checked_at = stamp(); if (tried) r.step_tries = (r.step_tries || 0) + 1; },
    async setTicket(id, { ref = null, step = null } = {}) { const r = domains.find((d) => d.cold_sender_domain_id === id); r.stuck_ticket_ref = ref; r.stuck_ticket_step = ref ? step : null; r.stuck_ticket_at = ref ? stamp() : null; },
    async setOwnerReminded(id) { domains.find((d) => d.cold_sender_domain_id === id).owner_reminded_at = stamp(); },
    async setForwarderConfirmed(id, address, c) { const m = mailboxes.find((x) => x.cold_sender_domain_id === id && x.address === address); if (m) m.forwarder_confirmed = c; },
  };
}

function hostinger({ mailOrder = null, forwarders = [] } = {}) {
  const h = {
    order: mailOrder, purchases: 0,
    async purchaseDomain() { h.purchases += 1; return { ok: true, data: { id: 1, status: 'completed' } }; },
    async getDomainInfo() { return { status: 'active' }; },
    async enablePrivacyProtection() { return { ok: true }; },
    async enableDomainLock() { return { ok: true }; },
    async createDnsRecords() { return { ok: true }; },
    async createDomainForwarding() { return { ok: true }; },
    async listMailOrders({ domain }) { return h.order ? [{ id: 'OR1', status: h.order, domain: { name: domain }, expires_at: '2028-08-23T00:00:00Z' }] : []; },
    async listMailboxes() { return []; },
    async changeMailboxPassword() { return { ok: true }; },
    async createMailbox(a) { return { ok: true, data: { id: 'AC' + a.localPart } }; },
    async createForwarder(a) { return { ok: true, data: { id: 'FW' + a.mailboxId } }; },
    async listForwarders() { return forwarders; },
  };
  return h;
}

function fakeTickets({ failOpen = 0 } = {}) {
  const t = {
    opened: [], finished: [], reminded: [], fails: failOpen,
    async open(a) { if (t.fails > 0) { t.fails -= 1; return { ok: false, error: 'lumen_http_503' }; } const id = `7F3A2C1B-0000-4000-8000-00000000000${t.opened.length + 1}`; t.opened.push({ id, ...a }); return { ok: true, id }; },
    async finish(a) { t.finished.push(a); return { ok: true }; },
    async remindOwner(a) { t.reminded.push(a); return { ok: true }; },
  };
  return t;
}

async function pass(mod, store, h, tickets, at) {
  return mod.runColdSenderCarryOn({
    listRows: async () => store.domains.filter((d) => CARRY_ON_STATUSES.includes(d.status)),
    deps: { hostinger: h, store, env: ENV, log: quiet, businessNames: async () => new Map([[IA, 'Intelligent Analytics']]) },
    tickets, log: quiet, warn: quiet, now: () => at,
  });
}
const real = { runColdSenderCarryOn };

test('none before the limit: a row waiting on our team for a few hours opens no ticket', async () => {
  let at = T('2026-11-17T18:00:00Z');
  const store = memStore([iaRow({ updated_at: '2026-11-17T15:00:00Z' })], () => at);
  const tickets = fakeTickets();
  await pass(real, store, hostinger(), tickets, at);
  assert.equal(tickets.opened.length, 0);
  assert.equal(store.domains[0].stuck_ticket_ref, null);
  assert.ok(store.domains[0].last_checked_at, 'every run stamps the check');
});

test("one ticket past the limit, with section 7's words; never a second for the same step (IA's own row)", async () => {
  let at = T('2026-11-17T20:00:00Z');
  const store = memStore([iaRow()], () => at);
  const tickets = fakeTickets();
  const h = hostinger();
  await pass(real, store, h, tickets, at);
  assert.equal(tickets.opened.length, 1);
  const tk = tickets.opened[0];
  assert.equal(tk.tenantId, IA);
  assert.equal(tk.title, 'Cold sender stuck: intelligentanalyticsdm.net (Intelligent Analytics): Email turned on for the domain, 4 days');
  assert.match(tk.body, /Sending domain: intelligentanalyticsdm\.net/);
  assert.match(tk.body, /Leads plan: Authority \(3 sending mailboxes\)/);
  assert.match(tk.body, /Step 3 of 5: Email turned on for the domain/);
  // The owner can open this ticket (See the ticket -> Consulting > Requests): its body says nothing of the mail host.
  assert.match(tk.body, /Our team has this and is working on it\. You do not need to do anything\.$/);
  assert.ok(!/Hostinger|hPanel|No mail order|Platform Admin/.test(tk.body), 'the body the owner can read names no vendor and no staff page');
  assert.match(tk.staffNote, /What to do: Turn email on for intelligentanalyticsdm\.net in IA's Hostinger account \(claim the free email, or Starter with 3 mailboxes\), create no mailboxes, then press Done, check now on Platform Admin > Mailboxes waiting\./);
  assert.match(tk.staffNote, /No mail order on the domain yet/, "the vendor's words go in the staff note");
  const row = store.domains[0];
  assert.equal(row.stuck_ticket_ref, tk.id);
  assert.equal(row.stuck_ticket_step, 3);
  // ten more passes over two days: still one ticket
  for (let i = 0; i < 10; i++) { at += 5 * 3600 * 1000; await pass(real, store, h, tickets, at); }
  assert.equal(tickets.opened.length, 1, 'tickets open once');
  assert.equal(h.purchases, 0, 'and the carry-on never buys');
});

test('a failed ticket call stores nothing false and is tried again on the next pass', async () => {
  let at = T('2026-11-17T20:00:00Z');
  const store = memStore([iaRow()], () => at);
  const tickets = fakeTickets({ failOpen: 2 });
  const h = hostinger();
  await pass(real, store, h, tickets, at);
  assert.equal(store.domains[0].stuck_ticket_ref, null, 'no reference without a real ticket');
  at += 600000; await pass(real, store, h, tickets, at);
  assert.equal(store.domains[0].stuck_ticket_ref, null);
  at += 600000; await pass(real, store, h, tickets, at);
  assert.equal(tickets.opened.length, 1);
  assert.equal(store.domains[0].stuck_ticket_ref, tickets.opened[0].id);
});

test('the ticket is finished when its step is passed, with a note; at active it says Finished by itself', async () => {
  let at = T('2026-11-17T20:00:00Z');
  const store = memStore([iaRow()], () => at);
  const tickets = fakeTickets();
  const h = hostinger();
  await pass(real, store, h, tickets, at);
  const id = tickets.opened[0].id;
  // staff turn email on in Hostinger; the next run makes the three mailboxes
  h.order = 'active';
  at += 600000;
  await pass(real, store, h, tickets, at);
  assert.equal(store.domains[0].status, 'active');
  assert.equal(store.mailboxes.length, 3);
  assert.equal(tickets.finished.length, 1);
  assert.equal(tickets.finished[0].id, id);
  assert.match(tickets.finished[0].note, /^Finished by itself on 2026-11-17T20:10:00\.000Z: intelligentanalyticsdm\.net is ready to send\.$/);
  assert.equal(store.domains[0].stuck_ticket_ref, null);
});

test('a row that moves on and sticks again later gets a NEW ticket for the new step', async () => {
  let at = T('2026-11-17T20:00:00Z');
  const store = memStore([iaRow({ auto_setup: false })], () => at);
  const tickets = fakeTickets();
  const h = hostinger();
  await pass(real, store, h, tickets, at);
  // email on, but every mailbox is refused: the row moves to step 4 and sticks there
  h.order = 'active';
  h.createMailbox = async () => ({ ok: false, error: '422 mailbox quota exceeded' });
  at += 600000; await pass(real, store, h, tickets, at);
  assert.equal(tickets.finished.length, 1, 'the step 3 ticket is finished');
  assert.match(tickets.finished[0].note, /^Step 3 finished on .*moved on to step 4\.$/);
  assert.equal(tickets.opened.length, 1, 'step 4 is inside its 2 hours');
  at += 2 * 3600 * 1000 + 1000; await pass(real, store, h, tickets, at);
  assert.equal(tickets.opened.length, 2);
  assert.match(tickets.opened[1].title, /Sending mailboxes made/);
  assert.equal(store.domains[0].stuck_ticket_step, 4);
});

test('14 days after the ticket with no progress the row is stopped (failed) and is never carried on again', async () => {
  let at = T('2026-11-17T20:00:00Z');
  const store = memStore([iaRow()], () => at);
  const tickets = fakeTickets();
  const h = hostinger();
  await pass(real, store, h, tickets, at);
  at += 13 * DAY; await pass(real, store, h, tickets, at);
  assert.equal(store.domains[0].status, 'needs_mail_order', 'not before 14 days');
  at += 1 * DAY + 1000; await pass(real, store, h, tickets, at);
  assert.equal(store.domains[0].status, 'failed');
  assert.equal(store.domains[0].stuck_ticket_ref, tickets.opened[0].id, 'the ticket stays open: a person has it');
  assert.equal(tickets.finished.length, 0);
  // email turned on afterwards changes nothing by itself: a stopped row is a person's
  h.order = 'active';
  at += 600000; const s = await pass(real, store, h, tickets, at);
  assert.equal(s.rows, 0);
  assert.equal(store.mailboxes.length, 0);
});

test("waiting on the owner's mailbox names is never a ticket", async () => {
  let at = T('2026-11-17T20:00:00Z');
  const store = memStore([iaRow({ auto_setup: true, names_confirmed_at: null, mailbox_names: null, updated_at: '2026-11-01T00:00:00Z' })], () => at);
  const tickets = fakeTickets();
  const h = hostinger({ mailOrder: 'active' });
  await pass(real, store, h, tickets, at);
  at += 30 * DAY; await pass(real, store, h, tickets, at);
  assert.equal(store.mailboxes.length, 0, 'no mailbox until the owner confirms the names');
  assert.equal(tickets.opened.length, 0);
  assert.equal(store.domains[0].status, 'needs_mail_order');
});

test("the owner's confirmation click: read again each pass, never a ticket, ONE reminder after 3 days", async () => {
  let at = T('2026-11-17T21:00:00Z');
  const active = iaRow({ status: 'active', mail_order_id: 'OR1', active_at: '2026-11-17T20:42:00Z', step_since: '2026-11-17T20:42:00Z', last_error: null });
  const store = memStore([active], () => at);
  for (const l of ['brandon', 'brandon.sheriff', 'bsheriff']) store.mailboxes.push({ cold_sender_domain_id: 2, address: `${l}@intelligentanalyticsdm.net`, forwarder_id: `FW${l}`, forwarder_confirmed: false });
  const fw = (c) => ['brandon', 'brandon.sheriff', 'bsheriff'].map((l, i) => ({ id: `FW${l}`, mailbox: { address: `${l}@intelligentanalyticsdm.net` }, destination: 'owner@intelligentanalyticsdm.com', is_confirmed: c[i] }));
  const h = hostinger({ forwarders: fw([true, false, false]) });
  const tickets = fakeTickets();
  const go = () => runConfirmations({ listRows: async () => store.domains, deps: { hostinger: h, store, env: ENV }, tickets, now: () => at, log: quiet, warn: quiet });
  let r = await go();
  assert.deepEqual([r.rows, r.reminded], [1, 0]);
  assert.deepEqual(store.mailboxes.map((m) => m.forwarder_confirmed), [true, false, false], 'what the mail host says is kept');
  at += 3 * DAY; r = await go();
  assert.equal(r.reminded, 1);
  assert.deepEqual(tickets.reminded[0], { tenantId: IA, to: 'owner@intelligentanalyticsdm.com', domain: 'intelligentanalyticsdm.net', mailboxes: 3 });
  at += 5 * DAY; await go(); await go();
  assert.equal(tickets.reminded.length, 1, 'one reminder, ever');
  assert.equal(tickets.opened.length, 0, 'never a ticket for the owner');
});

test('the ticket words for each step, and how long reads like a person wrote it', () => {
  assert.equal(howLong(4 * DAY + 3 * 3600 * 1000), '4 days');
  assert.equal(howLong(26 * 3600 * 1000), '1 day');
  assert.equal(howLong(5 * 3600 * 1000), '5 hours');
  assert.equal(howLong(40 * 60000), '40 minutes');
  assert.match(staffNextStep(iaRow({ plan_key: 'essentials' }), 3), /Starter with 1 mailbox\)/);
  const t = stuckTicket(iaRow(), 4, { sinceMs: T('2026-11-17T18:00:00Z'), now: T('2026-11-17T21:00:00Z'), businessName: null });
  assert.equal(t.title, 'Cold sender stuck: intelligentanalyticsdm.net (the business): Sending mailboxes made, 3 hours');
  assert.equal(t.dedupeKey, 'cold-sender:2:step4:2026-11-17T18:00:00.000Z');
});

test('with no ticket door nothing is stored and nothing is claimed', async () => {
  const at = T('2026-11-17T20:00:00Z');
  const store = memStore([iaRow()], () => at);
  const r = await stuckRules(store.domains[0], { deps: { store, env: ENV }, tickets: null, now: () => at });
  assert.equal(r.did, 'nothing');
  assert.equal(store.domains[0].stuck_ticket_ref, null);
});

/* ── MUTANTS ─────────────────────────────────────────────────────────────── */

/** A compiled copy of the real carry-on with each [from, to] change made; every `from` must be in the source. */
async function mutant(name, changes) {
  let src = fs.readFileSync(path.join(here, '..', 'lib', 'coldSenderCarryOn.js'), 'utf8');
  for (const [from, to] of changes) {
    assert.ok(src.includes(from), `the guard to remove is in the source (${name}): ${from}`);
    src = src.replace(from, to);
  }
  const lib = pathToFileURL(path.join(here, '..', 'lib')).href;
  const out = src.replace(/from '\.\/(coldSender|coldSenderSteps|coldSenderTickets)\.js'/g, `from '${lib}/$1.js'`);
  const file = path.join(here, `.mutant-stuck-${name}-${process.pid}.mjs`);
  fs.writeFileSync(file, out);
  try { return await import(pathToFileURL(file).href); } finally { fs.unlinkSync(file); }
}

test('MUTANT: without "no ticket for this step yet" a ticket opens on every pass (the real code opens one)', async () => {
  // Two lines hold it (the same-step return and the open's own check); with both gone the mutant opens one per pass.
  const mod = await mutant('twice', [
    ['if (row.stuck_ticket_ref && Number(row.stuck_ticket_step) === step) {', 'if (false) {'],
    ['if (s.stuck && !row.stuck_ticket_ref) {', 'if (s.stuck) {'],
  ]);
  let at = T('2026-11-17T20:00:00Z');
  const store = memStore([iaRow()], () => at);
  const tickets = fakeTickets(); const h = hostinger();
  await pass(mod, store, h, tickets, at); at += 600000; await pass(mod, store, h, tickets, at); at += 600000; await pass(mod, store, h, tickets, at);
  assert.equal(tickets.opened.length, 3, 'the mutant opens a ticket every pass');
});

test('MUTANT: without the limit a ticket opens at once (the real code waits for it)', async () => {
  const mod = await mutant('nolimit', [['if (s.stuck && !row.stuck_ticket_ref) {', 'if (!row.stuck_ticket_ref) {']]);
  const at = T('2026-11-17T18:00:00Z');
  const store = memStore([iaRow({ updated_at: '2026-11-17T17:50:00Z' })], () => at);
  const tickets = fakeTickets();
  await pass(mod, store, hostinger(), tickets, at);
  assert.equal(tickets.opened.length, 1, 'the mutant opens one ten minutes in');
});

test('MUTANT: without "only a real ticket id" a failed call leaves a false reference (the real code stores nothing)', async () => {
  const mod = await mutant('false-ref', [['if (!opened?.ok || !opened.id) {', 'if (false) {']]);
  const at = T('2026-11-17T20:00:00Z');
  const store = memStore([iaRow()], () => at);
  await pass(mod, store, hostinger(), fakeTickets({ failOpen: 1 }), at);
  assert.equal(store.domains[0].stuck_ticket_ref, 'undefined', 'the mutant stores a reference that is no ticket');
});
