// test/cold-sender-reply-watch.test.mjs - the reply watch on the cold mailboxes
// (28 Oct 2026, SCOPE_DEFAULT_COLD_LEAD_JOURNEY_2026-10-28 D4: a reply stops the
// sequence). A second forwarder (keep copy) to coldreply+<token>@<inbound domain>
// on every new mailbox (provision's replyWatchTo) and on the existing ones
// (addReplyWatch: a dry run unless confirm === true). Mocked Hostinger, memory
// store: no network, no database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { provisionColdSender, addReplyWatch, replyWatchAddress } from '../lib/coldSender.js';
import { argsFromRow } from '../lib/coldSenderCarryOn.js';

const BIZ = '11111111-2222-4333-8444-555555555555';
const ENV = { COLD_SENDER_MAILBOX_KEY: crypto.randomBytes(32).toString('base64') };
const WATCH = 'coldreply+00112233445566778899aabbccddeeff@in.example.test';
const item = (tld, first, renew) => ({ id: `hostingercom-domain-${tld}`, prices: [{ id: `hostingercom-domain-${tld}-usd-1y`, price: renew, first_period_price: first, period: 1, period_unit: 'year' }] });

function hostinger({ refuse = [] } = {}) {
  const calls = [];
  return {
    calls,
    async checkDomainAvailability(label, tlds) { return tlds.map((t) => ({ domain: `${label}.${t}`, is_available: true })); },
    async getCatalog({ name }) { return name.includes('COM') ? [item('com', 999, 1999)] : [item('net', 1499, 1799)]; },
    async listWhoisProfiles() { return [{ id: 22, tld: 'com', entity_type: 'organization' }]; },
    async purchaseDomain() { return { ok: true, data: { id: 1, status: 'completed' } }; },
    async enablePrivacyProtection() { return { ok: true }; },
    async enableDomainLock() { return { ok: true }; },
    async createDnsRecords() { return { ok: true }; },
    async createDomainForwarding() { return { ok: true }; },
    async listMailOrders({ domain }) { return [{ id: 'OR1', status: 'active', domain: { name: domain } }]; },
    async createMailbox(a) { return { ok: true, data: { id: `AC${a.localPart}` } }; },
    async createForwarder(a) {
      calls.push(a);
      if (refuse.includes(a.mailboxId)) return { ok: false, error: 'over the forwarder limit' };
      return { ok: true, data: { id: `FW-${a.mailboxId}-${a.destination.slice(0, 9)}` } };
    },
  };
}

function store() {
  const domains = []; const mailboxes = []; let id = 0;
  return {
    domains, mailboxes,
    async findDomain(t) { return domains.find((d) => d.tenant_id === t) || null; },
    async listMailboxes(did) { return mailboxes.filter((m) => m.cold_sender_domain_id === did); },
    async listReplyWatch(did) { return mailboxes.filter((m) => m.cold_sender_domain_id === did).map((m) => ({ cold_sender_mailbox_id: m.cold_sender_mailbox_id, address: m.address, provider_mailbox_id: m.providerMailboxId ?? null, reply_watch_forwarder_id: m.replyWatchForwarderId ?? null })); },
    async setReplyWatch(mid, fw) { mailboxes.find((m) => m.cold_sender_mailbox_id === mid).replyWatchForwarderId = fw; },
    async insertDomain(d) { const row = { cold_sender_domain_id: ++id, tenant_id: d.tenantId, domain: d.domain, status: d.status, owner_name: d.ownerName, reply_to: d.replyTo, reply_watch_to: d.replyWatchTo ?? null }; domains.push(row); return row; },
    async setReplyWatchTo(did, a) { domains.find((d) => d.cold_sender_domain_id === did).reply_watch_to = a; },
    async updateDomain(did, p) { const r = domains.find((d) => d.cold_sender_domain_id === did); if (p.status) r.status = p.status; return r; },
    async insertMailbox(m) { mailboxes.push({ cold_sender_mailbox_id: mailboxes.length + 1, cold_sender_domain_id: m.coldSenderDomainId, ...m }); },
  };
}

const base = { tenantId: BIZ, plan: 'growth', businessDomain: 'acmeplumbing.com', ownerName: 'Pat Lee', replyTo: 'pat@acmeplumbing.com', confirm: true };

test('replyWatchAddress: only a coldreply+<hex> address LUMEN minted, lower-cased', () => {
  assert.equal(replyWatchAddress(WATCH.toUpperCase()), WATCH);
  for (const bad of ['pat@acmeplumbing.com', 'coldreply+short@in.example.test', 'coldreply+zz112233445566778899aabbccddeeff@in.example.test', '', null]) assert.equal(replyWatchAddress(bad), null, String(bad));
});

test('provision with replyWatchTo: each new mailbox forwards to the real inbox AND keeps a copy to the reply watch', async () => {
  const h = hostinger(); const s = store();
  const r = await provisionColdSender({ ...base, expectDomain: 'acmeplumbing.net', replyWatchTo: WATCH }, { hostinger: h, store: s, env: ENV });
  assert.equal(r.status, 'active', r.message);
  assert.equal(s.mailboxes.length, 2);
  const to = (mid) => h.calls.filter((c) => c.mailboxId === mid).map((c) => [c.destination, c.keepCopy]);
  for (const m of s.mailboxes) {
    assert.deepEqual(to(m.providerMailboxId), [['pat@acmeplumbing.com', true], [WATCH, true]]);
    assert.match(m.replyWatchForwarderId, /^FW-/);
  }
});

test('MUTATION guard: without a (valid) replyWatchTo no second forwarder is made: provision is as before', async () => {
  for (const replyWatchTo of [undefined, 'pat@elsewhere.com']) {
    const h = hostinger(); const s = store();
    await provisionColdSender({ ...base, expectDomain: 'acmeplumbing.net', ...(replyWatchTo ? { replyWatchTo } : {}) }, { hostinger: h, store: s, env: ENV });
    assert.ok(h.calls.every((c) => c.destination === 'pat@acmeplumbing.com'), String(replyWatchTo));
    assert.ok(s.mailboxes.every((m) => !m.replyWatchForwarderId));
  }
});

test('addReplyWatch on existing mailboxes: a dry run changes nothing; confirm adds it once; a refusal is said per mailbox', async () => {
  const h = hostinger(); const s = store();
  await provisionColdSender({ ...base, expectDomain: 'acmeplumbing.net' }, { hostinger: h, store: s, env: ENV });
  s.mailboxes.push({ cold_sender_mailbox_id: 9, cold_sender_domain_id: 1, address: 'old@acmeplumbing.net', providerMailboxId: null });
  const before = h.calls.length;

  const dry = await addReplyWatch({ tenantId: BIZ, destination: WATCH }, { hostinger: h, store: s });
  assert.equal(dry.dryRun, true);
  assert.deepEqual(dry.mailboxes.map((m) => m.reply_watch), ['would_add', 'would_add', 'no_mailbox_id']);
  assert.equal(h.calls.length, before, 'a dry run asks Hostinger for nothing');

  const on = await addReplyWatch({ tenantId: BIZ, destination: WATCH, confirm: true }, { hostinger: h, store: s });
  assert.deepEqual(on.mailboxes.map((m) => m.reply_watch), ['on', 'on', 'no_mailbox_id']);
  assert.equal(h.calls.length, before + 2);
  const again = await addReplyWatch({ tenantId: BIZ, destination: WATCH, confirm: true }, { hostinger: h, store: s });
  assert.deepEqual(again.mailboxes.map((m) => m.reply_watch), ['on', 'on', 'no_mailbox_id']);
  assert.equal(h.calls.length, before + 2, 'never a second forwarder');

  const h2 = hostinger({ refuse: ['ACpat'] }); const s2 = store();
  await provisionColdSender({ ...base, expectDomain: 'acmeplumbing.net' }, { hostinger: h2, store: s2, env: ENV });
  const part = await addReplyWatch({ tenantId: BIZ, destination: WATCH, confirm: true }, { hostinger: h2, store: s2 });
  assert.equal(part.ok, false);
  assert.deepEqual(part.mailboxes.map((m) => m.reply_watch), ['failed', 'on']);
  assert.match(part.mailboxes[0].message, /over the forwarder limit/);
});

test('addReplyWatch refuses a bad business, a destination LUMEN did not mint, and a business with no sending domain', async () => {
  const h = hostinger(); const s = store();
  assert.equal((await addReplyWatch({ tenantId: 'x', destination: WATCH }, { hostinger: h, store: s })).error, 'bad_tenant');
  assert.equal((await addReplyWatch({ tenantId: BIZ, destination: 'someone@else.com', confirm: true }, { hostinger: h, store: s })).error, 'bad_destination');
  assert.equal((await addReplyWatch({ tenantId: BIZ, destination: WATCH }, { hostinger: h, store: s })).error, 'no_domain');
  const before = { ...s, listReplyWatch: async () => { throw new Error("Invalid column name 'reply_watch_forwarder_id'."); } };
  await provisionColdSender({ ...base, expectDomain: 'acmeplumbing.net' }, { hostinger: h, store: s, env: ENV });
  assert.equal((await addReplyWatch({ tenantId: BIZ, destination: WATCH, confirm: true }, { hostinger: h, store: before })).error, 'not_ready');
});

test('route: POST /internal/cold-sender/reply-watch is behind the token; GET says reply_watch per mailbox', async () => {
  const express = (await import('express')).default;
  const { createColdSenderRouter } = await import('../routes/internal/coldSender.js');
  const h = hostinger(); const s = store();
  await provisionColdSender({ ...base, expectDomain: 'acmeplumbing.net', replyWatchTo: WATCH }, { hostinger: h, store: s, env: ENV });
  const app = express();
  app.use('/internal/cold-sender', createColdSenderRouter({ env: { PLATFORM_INTERNAL_TOKEN: 'tok' }, getDeps: async () => ({ hostinger: h, store: s, env: ENV }) }));
  const server = app.listen(0);
  const url = `http://127.0.0.1:${server.address().port}/internal/cold-sender`;
  try {
    const no = await fetch(`${url}/reply-watch`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tenantId: BIZ, destination: WATCH }) });
    assert.ok([401, 503].includes(no.status), String(no.status));
    const dry = await fetch(`${url}/reply-watch`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-internal-token': 'tok' }, body: JSON.stringify({ tenantId: BIZ, destination: WATCH, confirm: 'true' }) });
    const dj = await dry.json();
    assert.equal(dj.dryRun, true, 'a string confirm is a dry run');
    const g = await (await fetch(`${url}/${BIZ}`, { headers: { 'x-internal-token': 'tok' } })).json();
    assert.deepEqual(g.mailboxes.map((m) => m.reply_watch), [true, true]);
  } finally {
    server.close();
  }
});

// 17 Nov 2026: the address is kept on the domain row (reply_watch_to, migration
// 176), because most mailboxes are made LATER by the carry-on job
// (lib/coldSenderCarryOn.js), whose args come from the row alone.
test('the purchase keeps the reply watch address on the row; the carry-on args carry it; mailboxes made later get the second forwarder', async () => {
  const h = hostinger(); const s = store();
  h.purchaseDomain = async () => ({ ok: true, data: { id: 1, status: 'pending' } });
  const bought = await provisionColdSender({ ...base, expectDomain: 'acmeplumbing.net', replyWatchTo: WATCH }, { hostinger: h, store: s, env: ENV });
  assert.equal(bought.status, 'payment_pending', bought.message);
  assert.equal(s.domains[0].reply_watch_to, WATCH);
  assert.equal(s.mailboxes.length, 0);

  // the carry-on run, later: args from the row only (LUMEN is not in the room)
  const row = { ...s.domains[0], plan_key: 'growth', business_domain: 'acmeplumbing.com' };
  const args = argsFromRow(row);
  assert.equal(args.replyWatchTo, WATCH);
  assert.equal('replyWatchTo' in argsFromRow({ ...row, reply_watch_to: null }), false);
  h.getDomainInfo = async () => ({ status: 'active' });
  const r = await provisionColdSender(args, { hostinger: h, store: s, env: ENV });
  assert.equal(r.status, 'active', r.message);
  assert.equal(s.mailboxes.length, 2);
  for (const m of s.mailboxes) {
    assert.deepEqual(h.calls.filter((c) => c.mailboxId === m.providerMailboxId).map((c) => c.destination), ['pat@acmeplumbing.com', WATCH]);
    assert.match(m.replyWatchForwarderId, /^FW-/);
  }
});

test('MUTATION guard: the row alone (no replyWatchTo in the args) is enough for the second forwarder; a row without it makes none', async () => {
  for (const kept of [WATCH, null, 'pat@elsewhere.com']) {
    const h = hostinger(); const s = store();
    s.domains.push({ cold_sender_domain_id: 1, tenant_id: BIZ, domain: 'acmeplumbing.net', status: 'dns_set', owner_name: 'Pat Lee', reply_to: 'pat@acmeplumbing.com', reply_watch_to: kept });
    const r = await provisionColdSender({ ...base, expectDomain: 'acmeplumbing.net' }, { hostinger: h, store: s, env: ENV });
    assert.equal(r.status, 'active', r.message);
    assert.equal(h.calls.filter((c) => c.destination === WATCH).length, kept === WATCH ? 2 : 0, String(kept));
    assert.ok(h.calls.every((c) => [WATCH, 'pat@acmeplumbing.com'].includes(c.destination)), 'only LUMEN-minted addresses and the real inbox');
  }
});

test('addReplyWatch before any mailbox exists: a dry run keeps nothing; confirm keeps the address on the row for the mailboxes made later', async () => {
  const h = hostinger(); const s = store();
  s.domains.push({ cold_sender_domain_id: 1, tenant_id: BIZ, domain: 'acmeplumbing.net', status: 'needs_mail_order', owner_name: 'Pat Lee', reply_to: 'pat@acmeplumbing.com', reply_watch_to: null });
  const dry = await addReplyWatch({ tenantId: BIZ, destination: WATCH }, { hostinger: h, store: s });
  assert.equal(dry.ok, true);
  assert.equal(s.domains[0].reply_watch_to, null, 'a dry run changes nothing');
  const on = await addReplyWatch({ tenantId: BIZ, destination: WATCH, confirm: true }, { hostinger: h, store: s });
  assert.equal(on.ok, true);
  assert.deepEqual(on.mailboxes, []);
  assert.match(on.message, /No mailboxes yet/);
  assert.equal(s.domains[0].reply_watch_to, WATCH);
  assert.equal(h.calls.length, 0, 'nothing asked of Hostinger');
});
