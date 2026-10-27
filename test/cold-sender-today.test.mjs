// test/cold-sender-today.test.mjs — a cold mailbox's day (lib/coldSender.js
// mailboxToday / sendCapacity) and what GET /internal/cold-sender/:tenantId
// answers the Portal and LUMEN: today's cap from the ramp (20 on the first
// sending day, +5 each sending day, 50 at most), today's sends, what is left,
// the sum across the mailboxes (the journey's per-run limit), and the free
// email (100 mailboxes, free until the mail order's expiry). Brandon 27 Oct 2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mailboxToday, sendCapacity, freeUntilOf, provisionColdSender, FREE_MAILBOXES } from '../lib/coldSender.js';

const IA = '8C9527B9-8999-4B31-A306-F3D4CCC39FBD';

test('ramp by sending day: 20, 25, ... 50, never above the mailbox ceiling', () => {
  assert.deepEqual([0, 1, 2, 5, 6, 40].map((d) => mailboxToday({ daily_cap: 50, days_before: d }).cap_today), [20, 25, 30, 45, 50, 50]);
  assert.equal(mailboxToday({ daily_cap: 30, days_before: 9 }).cap_today, 30);
  assert.equal(mailboxToday({ daily_cap: 80, days_before: 9 }).cap_today, 50, 'never more than 50 a day');
  const d = mailboxToday({ daily_cap: 50, days_before: 1, sent_today: 7 });
  assert.deepEqual(d, { cap_today: 25, sent_today: 7, left_today: 18, sending_day: 2, ramping: true, daily_cap: 50 });
  assert.equal(mailboxToday({ daily_cap: 50, days_before: 6 }).ramping, false);
});

test('a full or paused mailbox has nothing left; capacity sums what is left', () => {
  assert.equal(mailboxToday({ days_before: 0, sent_today: 25 }).left_today, 0);
  assert.equal(mailboxToday({ days_before: 9, sent_today: 3, status: 'paused' }).left_today, 0);
  assert.equal(sendCapacity([
    { daily_cap: 50, days_before: 0, sent_today: 0 },
    { daily_cap: 50, days_before: 0, sent_today: 5 },
    { daily_cap: 50, days_before: 10, sent_today: 49, status: 'active' },
  ]), 20 + 15 + 1);
  assert.equal(sendCapacity([]), 0);
  assert.equal(sendCapacity(null), 0);
});

test('free email: the mail order expiry, 100 mailboxes', () => {
  assert.equal(freeUntilOf({ expires_at: '2028-08-23T18:18:50Z' }), '2028-08-23');
  assert.equal(freeUntilOf({}), null);
  assert.equal(FREE_MAILBOXES, 100);
});

test('the dry run tells the owner the email is free: 100 mailboxes and the date it stays free until', async () => {
  const item = (tld, first, renew) => ({ id: `hostingercom-domain-${tld}`, prices: [{ id: `hostingercom-domain-${tld}-usd-1y`, price: renew, first_period_price: first, period: 1, period_unit: 'year' }] });
  const catalog = { com: [item('com', 999, 1999)], net: [item('net', 1499, 1799)] };
  const hostinger = {
    async checkDomainAvailability(label, tlds) { return tlds.map((t) => ({ domain: `${label}.${t}`, is_available: true })); },
    async getCatalog({ name }) { return catalog[name.slice(1, -1).toLowerCase()] || []; },
    async listMailOrders() { return [{ id: 'A', status: 'active', plan: { name: 'hostinger_free' }, expires_at: '2028-08-23T18:18:50Z' }]; },
  };
  const store = { async findDomain() { return null; } };
  const r = await provisionColdSender({ tenantId: IA, plan: 'authority', businessDomain: 'intelligentanalyticsdm.com', ownerName: 'Brandon Sheriff' }, { hostinger, store, env: {} });
  assert.equal(r.dryRun, true);
  assert.deepEqual(r.freeEmail, { mailboxes: 100, monthly_cents: 0, free_until: '2028-08-23' });
});

test('GET /internal/cold-sender/:tenantId: each mailbox with today, and send_capacity (null until the domain is active)', async () => {
  const express = (await import('express')).default;
  const { createColdSenderRouter } = await import('../routes/internal/coldSender.js');
  let status = 'active';
  const store = {
    async findDomain() { return { cold_sender_domain_id: 1, domain: 'getacme.net', status, plan_key: 'growth', first_year_cents: 1499, renewal_cents: 1799, mail_free_until: '2028-08-23' }; },
    async listMailboxes() {
      return [
        { address: 'pat@getacme.net', daily_cap: 50, days_before: 0, sent_today: 4, status: 'active', password_enc: 'v1:secret' },
        { address: 'pat.lee@getacme.net', daily_cap: 50, days_before: 2, sent_today: 0, status: 'active' },
      ];
    },
  };
  const app = express();
  app.use('/internal/cold-sender', createColdSenderRouter({ env: { PLATFORM_INTERNAL_TOKEN: 'tok' }, getDeps: async () => ({ store }) }));
  const srv = app.listen(0); await new Promise((r) => srv.once('listening', r));
  const url = `http://127.0.0.1:${srv.address().port}/internal/cold-sender/${IA}`;
  const j = await (await fetch(url, { headers: { 'x-internal-token': 'tok' } })).json();
  assert.equal(j.ok, true);
  assert.equal(j.domain.free_mailboxes, 100);
  assert.equal(j.domain.mail_free_until, '2028-08-23');
  assert.deepEqual(j.mailboxes.map((m) => [m.address, m.cap_today, m.sent_today, m.left_today, m.sending_day]), [
    ['pat@getacme.net', 20, 4, 16, 1],
    ['pat.lee@getacme.net', 30, 0, 30, 3],
  ]);
  assert.equal(j.send_capacity, 46);
  assert.ok(!JSON.stringify(j).includes('secret'), 'never a password');
  status = 'needs_mail_order';
  const j2 = await (await fetch(url, { headers: { 'x-internal-token': 'tok' } })).json();
  assert.equal(j2.send_capacity, null);
  srv.close();
});
