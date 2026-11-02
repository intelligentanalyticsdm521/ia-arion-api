// test/onboarding-domain-purchase.test.mjs — the signup domain routes send what
// Hostinger's API takes (D-HOSTINGER-CLIENT-PATHS, 27 Oct 2026): availability is
// POST {domain, tlds}; a purchase carries item_id (the catalog's 1-year price) and
// domain_contacts.owner_id; lock and privacy are /domain-lock and
// /privacy-protection. Hostinger is a mocked fetch; nothing leaves the process.
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.HOSTINGER_API_TOKEN = 'test-token';
const calls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (!u.startsWith('https://developers.hostinger.com')) return realFetch(url, init);
  const path = u.replace('https://developers.hostinger.com', '');
  calls.push({ method: init.method || 'GET', path, body: init.body ? JSON.parse(init.body) : null });
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
  if (path.startsWith('/api/domains/v1/availability')) {
    if ((init.method || 'GET') !== 'POST') return json({ message: 'The GET method is not supported' }, 405);
    const b = JSON.parse(init.body);
    return json(b.tlds.map((t) => ({ domain: `${b.domain}.${t}`, is_available: true, is_alternative: false, restriction: null })));
  }
  if (path.startsWith('/api/billing/v1/catalog')) return json([{ id: 'hostingercom-domain-com', prices: [{ id: 'hostingercom-domain-com-usd-1y', price: 1999, first_period_price: 999, period: 1, period_unit: 'year' }] }]);
  if (path === '/api/domains/v1/whois') return json({ id: 4242 });
  if (path === '/api/domains/v1/portfolio') return json({ id: 777, status: 'completed' });
  return json({ message: 'Request accepted' });
};

const express = (await import('express')).default;
const { default: router } = await import('../routes/onboarding/domains.js');
const app = express();
app.use(express.json());
app.use('/onboarding/domains', router);
const srv = app.listen(0);
await new Promise((r) => srv.once('listening', r));
const base = `http://127.0.0.1:${srv.address().port}/onboarding/domains`;
test.after(() => srv.close());

test('/check asks Hostinger with POST {domain, tlds} and prices from the catalog', async () => {
  calls.length = 0;
  const r = await realFetch(`${base}/check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: 'acmeplumbing', tlds: ['com'] }) });
  const j = await r.json();
  assert.equal(r.status, 200);
  assert.equal(j.data.results[0].available, true);
  assert.ok(j.data.results[0].price_per_year > 0);
  const av = calls.find((c) => c.path.startsWith('/api/domains/v1/availability'));
  assert.equal(av.method, 'POST');
  assert.deepEqual(av.body.tlds, ['com']);
  assert.equal(av.body.domain, 'acmeplumbing');
});

test('/purchase sends item_id and domain_contacts.owner_id, then lock and privacy on the real paths', async () => {
  calls.length = 0;
  const r = await realFetch(`${base}/purchase`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ domain: 'acmeplumbing.com', whois: { first_name: 'Pat', last_name: 'Lee', email: 'pat@acme.com' } }) });
  const j = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j));
  const buy = calls.find((c) => c.path === '/api/domains/v1/portfolio' && c.method === 'POST');
  assert.equal(buy.body.item_id, 'hostingercom-domain-com-usd-1y');
  assert.equal(buy.body.domain_contacts.owner_id, 4242);
  // Hostinger refuses without the other three when the account has no default WHOIS profile (2 Nov 2026).
  assert.deepEqual(buy.body.domain_contacts, { owner_id: 4242, admin_id: 4242, billing_id: 4242, tech_id: 4242 });
  assert.equal(j.data.order_id, 777);
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(calls.some((c) => c.method === 'PUT' && c.path === '/api/domains/v1/portfolio/acmeplumbing.com/domain-lock'));
  assert.ok(calls.some((c) => c.method === 'PUT' && c.path === '/api/domains/v1/portfolio/acmeplumbing.com/privacy-protection'));
});
