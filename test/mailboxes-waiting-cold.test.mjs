// test/mailboxes-waiting-cold.test.mjs — cold sending domains on IDA staff's
// Platform Admin > Mailboxes waiting, and the doors behind the card's buttons
// (scope SCOPE_COLD_SENDER_DO_IT_IN_THE_PORTAL_2026-11-17 sections 6 and 8;
// approved mockup states A to M, walks/MOCKUP_COLD_SENDER_CARD_2026-11-17.html).
//
// Before: a bought cold domain waiting for email to be turned on in Hostinger
// was told to nobody (IA's own sat 15 days); the staff list held business
// mailboxes only.
//   - the staff list carries the cold row, its plan line, its step words, since
//     when, whether it is past the limit and its ticket
//   - a row waiting on its OWNER (the mailbox names) is not staff's
//   - "Done, check now" runs the single-row carry-on and says what it found
//   - the internal doors: /carry-on (never buys, one a minute, the lock),
//     /mailbox-names, /resend-confirmation, GET with the five steps; all fail
//     closed without the token
//   - the dev stand-in: every state can be reached and NOTHING is bought
//
// RED on review/1117 8e5d024: none of these exist.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import * as P from '../lib/mailboxes/provision.js';
import { stepsOf, provisionColdSender } from '../lib/coldSender.js';
import { coldCheck } from '../routes/arion/mailboxes.js';
import { runOne } from '../lib/coldSenderCarryOn.js';
import { createColdSenderRouter } from '../routes/internal/coldSender.js';
import { coldSenderStub, setColdStub, readColdStub, resetColdStub } from '../lib/coldSenderStub.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const IA = '8c9527b9-8999-4b31-a306-f3d4ccc39fbd';
const ACME = '11111111-2222-3333-4444-555555555555';
const ENV = { COLD_SENDER_MAILBOX_KEY: crypto.randomBytes(32).toString('base64'), PLATFORM_INTERNAL_TOKEN: 'tok' };
const T = (s) => Date.parse(s);
const NOW = T('2026-11-17T19:50:00Z');
const quiet = () => {};

const iaRow = (over = {}) => ({
  cold_sender_domain_id: 2, tenant_id: IA, domain: 'intelligentanalyticsdm.net', business_domain: 'intelligentanalyticsdm.com',
  plan_key: 'authority', status: 'needs_mail_order', owner_name: 'Brandon Sheriff', reply_to: 'owner@intelligentanalyticsdm.com',
  mailbox_names: '["brandon","brandon.sheriff","bsheriff"]', last_error: 'No mail order on the domain yet', mail_order_id: null,
  purchased_at: '2026-11-02T15:45:00Z', created_at: '2026-11-02T15:45:00Z', updated_at: '2026-11-13T17:23:00Z', step_since: null,
  auto_setup: false, names_confirmed_at: '2026-11-02T15:45:00Z', stuck_ticket_ref: null, ...over,
});

function memStore(rows, clock = () => NOW) {
  const domains = rows.map((r) => ({ ...r })); const mailboxes = []; let id = 100;
  const stamp = () => new Date(clock()).toISOString();
  const live = (t) => domains.find((d) => String(d.tenant_id).toLowerCase() === String(t).toLowerCase() && d.status !== 'retired') || null;
  return {
    domains, mailboxes,
    async findDomain(t) { return live(t); },
    async listMailboxes(did) { return mailboxes.filter((m) => m.cold_sender_domain_id === did); },
    async listWaitingDomains() { return domains.filter((d) => ['dns_set', 'needs_mail_order', 'failed'].includes(d.status)); },
    async insertDomain(d) {
      if (live(d.tenantId)) { const e = new Error('duplicate key UX_arion_csd_tenant_live'); e.number = 2601; throw e; }
      const row = { cold_sender_domain_id: ++id, tenant_id: d.tenantId, domain: d.domain, business_domain: d.businessDomain, status: d.status, plan_key: d.planKey, owner_name: d.ownerName, reply_to: d.replyTo, mailbox_names: d.mailboxNames ? JSON.stringify(d.mailboxNames) : null, auto_setup: !!d.autoSetup, names_confirmed_at: d.namesConfirmed === false ? null : stamp(), purchased_at: stamp(), created_at: stamp(), updated_at: stamp(), step_since: stamp(), step_tries: 0, mail_order_id: null, last_error: null };
      domains.push(row); return row;
    },
    async releaseDomain(did) { const i = domains.findIndex((d) => d.cold_sender_domain_id === did); if (i >= 0) domains.splice(i, 1); },
    async updateDomain(did, p) {
      const r = domains.find((d) => d.cold_sender_domain_id === did);
      if (p.status && p.status !== r.status) { r.status = p.status; r.updated_at = stamp(); }
      if (p.orderId) r.order_id = p.orderId;
      if (p.mailOrderId) r.mail_order_id = p.mailOrderId;
      if (p.lastError !== undefined) r.last_error = p.lastError;
      for (const [k, col] of [['registeredAt', 'registered_at'], ['dnsSetAt', 'dns_set_at'], ['mailOnAt', 'mail_on_at'], ['activeAt', 'active_at']]) if (p[k] && !r[col]) r[col] = stamp();
      if (p.stepStarted) { r.step_since = stamp(); r.step_tries = 0; }
      if (p.confirmationSent) r.confirmation_sent_at = stamp();
      return r;
    },
    async setMailboxNames(did, names) { const r = domains.find((d) => d.cold_sender_domain_id === did); r.mailbox_names = JSON.stringify(names); r.names_confirmed_at = stamp(); },
    async touchChecked(did, o) { const r = domains.find((d) => d.cold_sender_domain_id === did); r.last_checked_at = stamp(); if (o?.tried) r.step_tries = (r.step_tries || 0) + 1; },
    async setTicket(did, { ref = null, step = null } = {}) { const r = domains.find((d) => d.cold_sender_domain_id === did); r.stuck_ticket_ref = ref; r.stuck_ticket_step = ref ? step : null; r.stuck_ticket_at = ref ? stamp() : null; },
    async setForwarderConfirmed(did, address, c) { const m = mailboxes.find((x) => x.cold_sender_domain_id === did && x.address === address); if (m) m.forwarder_confirmed = c; },
    async insertMailbox(m) { mailboxes.push({ cold_sender_domain_id: m.coldSenderDomainId, address: m.address, forwarder_id: m.forwarderId, forwarder_confirmed: m.forwarderConfirmed ?? null, status: 'active', daily_cap: 50 }); },
  };
}

const staffDeps = (store, now = NOW) => ({
  coldStore: store,
  businessNames: async () => new Map([[IA, 'Intelligent Analytics'], [ACME, 'Acme Plumbing']]),
  coldSteps: (row, at) => stepsOf(row, [], null, at),
});

test("mockup M: IA's own row on the staff list, with the plan line, the one step, since when, past the limit and its ticket", async () => {
  const store = memStore([iaRow({ stuck_ticket_ref: '7F3A2C1B-0000-4000-8000-000000000001', stuck_ticket_at: '2026-11-14T17:23:00Z', stuck_ticket_step: 3, last_checked_at: '2026-11-17T19:50:00Z' })]);
  const rows = await P.listWaitingColdSenders(staffDeps(store), NOW);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], {
    kind: 'cold_sender', id: 'cold-2', business_id: IA, business: 'Intelligent Analytics', address: 'intelligentanalyticsdm.net',
    label: 'Cold sender: 3 mailboxes (Authority)', status: 'needs_mail_order',
    step: "Turn email on for this domain in IA's Hostinger account: claim its free email (or Starter Business Email with 3 mailboxes). Create no mailboxes. Then press Done, check now.",
    detail: 'No mail order on the domain yet', created_at: '2026-11-13T17:23:00.000Z', last_checked_at: '2026-11-17T19:50:00Z', stuck: true, ticket_ref: '7F3A2C1B',
  });
  assert.equal(P.coldSenderStaffStep(iaRow({ plan_key: 'essentials' }), 3).includes('with 1 mailbox)'), true);
});

test("the staff list holds what a PERSON may have to do: not a row waiting on its owner's names, not one being made; a refusal and a stopped row are there", async () => {
  const store = memStore([
    iaRow({ cold_sender_domain_id: 1, tenant_id: ACME, domain: 'acmeplumbing.net', auto_setup: true, names_confirmed_at: null, mail_order_id: 'OR1' }),           // the owner's
    iaRow({ cold_sender_domain_id: 3, tenant_id: '33333333-0000-4000-8000-000000000003', domain: 'making.net', mail_order_id: 'OR3', last_error: null }),          // being made
    iaRow({ cold_sender_domain_id: 4, tenant_id: '44444444-0000-4000-8000-000000000004', domain: 'refused.net', plan_key: 'growth', mail_order_id: 'OR4', last_error: 'Mailbox b@refused.net: 422 mailbox quota exceeded' }),
    iaRow({ cold_sender_domain_id: 5, tenant_id: '55555555-0000-4000-8000-000000000005', domain: 'stopped.net', status: 'failed', stuck_ticket_step: 3 }),
  ]);
  const rows = await P.listWaitingColdSenders(staffDeps(store), NOW);
  assert.deepEqual(rows.map((r) => [r.address, r.status]), [['refused.net', 'mailbox_refused'], ['stopped.net', 'stopped']]);
  assert.match(rows[0].step, /needs more seats \(2 mailboxes in all\)/, 'a full order says seats, not a silent refusal');
  assert.match(rows[1].step, /^Setup stopped/);
  assert.deepEqual(await P.listWaitingColdSenders({}, NOW), [], 'no cold store: an empty list, never an error');
});

test('Done, check now: runs the single-row carry-on (never buys) and says what it found, in staff words', async () => {
  let at = NOW;
  const store = memStore([iaRow()], () => at);
  const h = { ...coldSenderStub, purchases: 0, async purchaseDomain() { h.purchases += 1; return { ok: true, data: { id: 1, status: 'completed' } }; } };
  resetColdStub();
  const seams = { deps: { hostinger: h, store, env: ENV, log: quiet }, stepsOf, now: () => at, lock: async (fn) => ({ locked: false, value: await fn() }), runOne: (o) => runOne({ ...o, log: quiet, warn: quiet, limiter: new Map() }) };
  const first = await coldCheck(store.domains[0], seams);
  assert.equal(first.message, 'No email on the domain yet.');
  assert.equal(first.step, 3);
  assert.equal(first.checked_at, '2026-11-17T19:50:00.000Z');
  // staff turn email on in Hostinger (the stand-in's knob), then press again
  setColdStub('intelligentanalyticsdm.net', { mailOrder: 'active' });
  at += 60000;
  const second = await coldCheck(store.domains[0], seams);
  assert.equal(second.message, 'Done: 3 mailboxes made. The domain is ready to send.');
  assert.equal(second.status, 'active');
  assert.deepEqual(store.mailboxes.map((m) => m.address.split('@')[0]), ['brandon', 'brandon.sheriff', 'bsheriff']);
  assert.equal(h.purchases, 0);
  // the timer holds the lock: said, nothing run
  const busy = await coldCheck(store.domains[0], { ...seams, lock: async () => ({ locked: true }) });
  assert.deepEqual([busy.http, busy.message], [409, 'A check is running now. Try again in a minute.']);
});

test('the staff routes: the cold rows ride GET /admin/mailboxes/waiting and POST /admin/mailboxes/cold/:id/check, behind the founder gate', () => {
  const r = fs.readFileSync(path.join(here, '..', 'routes', 'arion', 'mailboxes.js'), 'utf8');
  assert.ok(r.indexOf("admin.use('/mailboxes', requireFounder);") < r.indexOf("admin.post('/mailboxes/cold/:id/check'"), 'the gate is mounted before the door');
  assert.match(r, /mailboxes: \[\.\.\.cold, \.\.\.mailboxes\]/);
  assert.match(r, /catch \(err\) \{ console\.error\('\[admin\/mailboxes\] cold senders failed:'/, 'a cold failure never hides the business mailboxes');
});

/* ── the internal doors LUMEN calls ──────────────────────────────────────── */

async function serve({ store, hostinger = coldSenderStub, env = ENV, lock, clock = () => NOW, limiter = new Map(), tickets = null } = {}) {
  const app = express();
  const deps = async () => ({ hostinger, store, env, log: quiet });
  app.use('/internal/cold-sender', createColdSenderRouter({ env, getDeps: deps, getTickets: async () => tickets, lock: lock || (async (fn) => ({ locked: false, value: await fn() })), now: clock, limiter }));
  const srv = app.listen(0); await new Promise((r) => srv.once('listening', r));
  const url = `http://127.0.0.1:${srv.address().port}/internal/cold-sender`;
  const call = async (method, p, body, token = 'tok') => {
    const res = await fetch(url + p, { method, headers: { 'content-type': 'application/json', ...(token ? { 'x-internal-token': token } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  return { srv, post: (p, b, t) => call('POST', p, b, t), get: (p, t) => call('GET', p, null, t) };
}

test('the new doors fail closed: no token, or a wrong one, runs nothing', async () => {
  resetColdStub();
  const store = memStore([iaRow()]);
  const s = await serve({ store });
  try {
    for (const p of ['/carry-on', '/mailbox-names', '/resend-confirmation', '/dev-stub']) {
      assert.equal((await s.post(p, { tenantId: IA }, 'nope')).status, 401, p);
    }
    assert.equal(store.domains[0].last_checked_at, undefined);
  } finally { s.srv.close(); }
  const closed = await serve({ store, env: { ...ENV, PLATFORM_INTERNAL_TOKEN: '' } });
  try { assert.equal((await closed.post('/carry-on', { tenantId: IA })).status, 503); } finally { closed.srv.close(); }
});

test('POST /carry-on: the single-row run, the new state, one press a minute (429), the lock (409), nothing to retry (409)', async () => {
  resetColdStub();
  let at = NOW;
  const store = memStore([iaRow()], () => at);
  const s = await serve({ store, clock: () => at });
  try {
    const a = await s.post('/carry-on', { tenantId: IA });
    assert.equal(a.status, 200);
    assert.deepEqual([a.body.before, a.body.after, a.body.advanced, a.body.message], ['needs_mail_order', 'needs_mail_order', false, 'Checked just now.']);
    const b = await s.post('/carry-on', { tenantId: IA });
    assert.equal(b.status, 429);
    assert.equal(b.body.message, 'We just checked. Try again in a minute.');
    assert.equal((await s.post('/carry-on', { tenantId: IA, staff: true })).status, 200, 'staff are not limited');
    assert.equal((await s.post('/carry-on', { tenantId: ACME })).status, 409);
    assert.equal((await s.post('/carry-on', { tenantId: 'x' })).status, 400);
    const read = await s.get(`/${IA}`);
    assert.equal(read.body.setup.current, 3);
    assert.equal(read.body.setup.state, 'stuck');
    assert.equal(read.body.setup.last_checked_at, '2026-11-17T19:50:00.000Z');
    assert.equal(read.body.setup.ticket, null);
    assert.equal(read.body.setup.ticket_pending, true);
    assert.deepEqual(read.body.setup.steps.map((x) => x.state), ['done', 'done', 'problem', 'todo', 'todo']);
  } finally { s.srv.close(); }
  const locked = await serve({ store, lock: async () => ({ locked: true }) });
  try {
    const r = await locked.post('/carry-on', { tenantId: IA });
    assert.deepEqual([r.status, r.body.message], [409, 'A check is running now.']);
  } finally { locked.srv.close(); }
});

test('the dev stand-in end to end: Leads starts it, the owner picks the names, staff turn email on, the owner confirms; NOTHING is bought for real', async () => {
  resetColdStub();
  let at = T('2026-11-17T20:10:00Z');
  const store = memStore([], () => at);
  const s = await serve({ store, clock: () => at, env: { ...ENV, ARION_HOSTINGER_DEV_STUB: '1', NODE_ENV: 'development', SQL_SERVER: 'localhost' } });
  const base = { tenantId: ACME, plan: 'authority', businessDomain: 'acmeplumbing.com', ownerName: 'Dana Reyes', replyTo: 'dana@acmeplumbing.com' };
  try {
    // A. Leads bought: the automatic setup (confirm + auto), registration still pending
    setColdStub('acmeplumbing.net', { registered: false });
    const start = await s.post('/provision', { ...base, auto: true, confirm: true });
    assert.equal(start.status, 200, JSON.stringify(start.body));
    assert.equal(start.body.status, 'payment_pending');
    let read = (await s.get(`/${ACME}`)).body;
    assert.equal(read.domain.auto_setup, true);
    assert.deepEqual([read.setup.current, read.setup.state, read.setup.names_pending], [1, 'setting_up', true]);
    assert.deepEqual(read.setup.planned_names, ['dana', 'dana.reyes', 'dreyes']);
    // a second trigger while it runs buys nothing and makes no second row
    const again = await s.post('/provision', { ...base, auto: true, confirm: true });
    assert.equal(store.domains.length, 1);
    assert.notEqual(again.body.error, 'purchase_failed');
    // B/D. registered: records written, then it waits on our team
    setColdStub('acmeplumbing.net', { registered: true });
    at += 61000; await s.post('/carry-on', { tenantId: ACME });
    read = (await s.get(`/${ACME}`)).body;
    assert.deepEqual([read.setup.current, read.setup.state], [3, 'waiting_team']);
    // C. (a records refusal is its own knob)
    // L (the caveat): the owner edits the names and confirms ONCE, before email is even on
    const names = await s.post('/mailbox-names', { tenantId: ACME, mailboxNames: ['dana', 'sales', 'hello'] });
    assert.equal(names.status, 200, JSON.stringify(names.body));
    assert.equal(store.mailboxes.length, 0, 'still waiting on our team: nothing made yet');
    assert.equal((await s.post('/mailbox-names', { tenantId: ACME, mailboxNames: ['a'] })).status, 400);
    // M. staff turn email on (the knob) and press Done, check now
    setColdStub('acmeplumbing.net', { mailOrder: 'active' });
    at += 61000; const done = await s.post('/carry-on', { tenantId: ACME, staff: true });
    assert.equal(done.body.after, 'active');
    assert.deepEqual(store.mailboxes.map((m) => m.address), ['dana@acmeplumbing.net', 'sales@acmeplumbing.net', 'hello@acmeplumbing.net'], "made with the owner's names");
    // G. ready to send; the owner's click is owed
    read = (await s.get(`/${ACME}`)).body;
    assert.deepEqual([read.setup.state, read.setup.steps[4].confirmed, read.setup.steps[4].total], ['waiting_owner', 0, 3]);
    assert.equal(read.send_capacity, 60);
    assert.equal((await s.post('/resend-confirmation', { tenantId: ACME })).status, 429, 'they were sent a moment ago, when the mailboxes were made');
    at += 11 * 60000;
    const resend = await s.post('/resend-confirmation', { tenantId: ACME });
    assert.equal(resend.status, 200, JSON.stringify(resend.body));
    assert.equal(resend.body.sent, 3);
    assert.equal(readColdStub('acmeplumbing.net').resent, 3);
    assert.equal((await s.post('/resend-confirmation', { tenantId: ACME })).status, 429);
    // H. the owner clicks all three (the knob); Check again now reads it
    assert.equal((await s.post('/dev-stub', { domain: 'acmeplumbing.net', confirm: 'all' })).status, 200);
    at += 61000; await s.post('/carry-on', { tenantId: ACME });
    read = (await s.get(`/${ACME}`)).body;
    assert.equal(read.setup.state, 'ready');
    assert.ok(read.mailboxes.every((m) => m.forwarding_confirmed === true));
    assert.ok(!JSON.stringify(read).includes('password'));
  } finally { s.srv.close(); }
});

test('the dev-stub door does not exist off a development copy', async () => {
  const store = memStore([]);
  const s = await serve({ store, env: { ...ENV, ARION_HOSTINGER_DEV_STUB: '1', NODE_ENV: 'production', SQL_SERVER: 'localhost' } });
  try { assert.equal((await s.post('/dev-stub', { domain: 'acmeplumbing.net', mailOrder: 'active' })).status, 404); } finally { s.srv.close(); }
  const prod = await serve({ store, env: { ...ENV, ARION_HOSTINGER_DEV_STUB: '1', SQL_SERVER: 'sql-iadm-prod.database.windows.net' } });
  try { assert.equal((await prod.post('/dev-stub', { domain: 'acmeplumbing.net', mailOrder: 'active' })).status, 404); } finally { prod.srv.close(); }
});

test('the stand-in refuses a records write and a mailbox when told to, so the retry states can be reached', async () => {
  resetColdStub();
  let at = T('2026-11-17T20:10:00Z');
  const store = memStore([], () => at);
  const deps = { hostinger: coldSenderStub, store, env: ENV, log: quiet };
  setColdStub('acmeplumbing.net', { dnsFails: true });
  const r = await provisionColdSender({ tenantId: ACME, plan: 'growth', businessDomain: 'acmeplumbing.com', ownerName: 'Dana Reyes', replyTo: 'dana@acmeplumbing.com', expectDomain: 'acmeplumbing.net', confirm: true }, deps);
  assert.equal(r.error, 'dns_failed');
  assert.equal(stepsOf(store.domains[0], [], null, at).state, 'retrying');
  setColdStub('acmeplumbing.net', { dnsFails: false, mailOrder: 'active', refuse: 'dana.reyes' });
  await runOne({ tenantId: ACME, deps, log: quiet, warn: quiet, now: () => at, limiter: new Map() });
  const s = stepsOf(store.domains[0], store.mailboxes, null, at);
  assert.deepEqual([s.current, s.state, s.steps[3].made, s.steps[3].refused], [4, 'retrying', 1, 'dana.reyes@acmeplumbing.net']);
});
