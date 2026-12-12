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

// D-ARION-DOMAIN-PURCHASE-NOAUTH (12 Dec 2026): /purchase bought a domain on the
// platform's Hostinger account for any caller. It is closed: every method is
// refused with 403 and Hostinger is never called, whatever the body says.
const goodBody = { domain: 'acmeplumbing.com', whois: { first_name: 'Pat', last_name: 'Lee', email: 'pat@acme.com' } };
for (const [label, init] of [
  ['POST with a valid body', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(goodBody) }],
  ['POST claiming a signup session and a tenant', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer abc', 'x-tenant-key': 't1' }, body: JSON.stringify({ ...goodBody, signupSessionId: 'cs_test_1', tenantId: 1 }) }],
  ['POST with no body', { method: 'POST' }],
  ['GET', { method: 'GET' }],
  ['PUT with a valid body', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(goodBody) }],
]) {
  test(`/purchase refuses (${label}) with 403 and never reaches Hostinger`, async () => {
    calls.length = 0;
    const r = await realFetch(`${base}/purchase`, init);
    assert.equal(r.status, 403);
    const j = await r.json();
    assert.equal(j.error.code, 'FORBIDDEN');
    await new Promise((res) => setTimeout(res, 30));
    assert.equal(calls.length, 0, JSON.stringify(calls));
  });
}

test('/purchase variants (trailing slash, case) are refused too', async () => {
  calls.length = 0;
  for (const p of ['/purchase/', '/PURCHASE', '/Purchase']) {
    const r = await realFetch(`${base}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(goodBody) });
    assert.ok(r.status === 403 || r.status === 404, `${p} -> ${r.status}`);
  }
  assert.equal(calls.length, 0);
});

test('the signup domain routes no longer import the Hostinger buy, WHOIS or lock calls', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../routes/onboarding/domains.js', import.meta.url), 'utf8');
  for (const name of ['purchaseDomain', 'createWhoisProfile', 'enableDomainLock', 'enablePrivacyProtection']) {
    assert.ok(!new RegExp(`\\b${name}\\b`).test(src), `${name} must not be used in routes/onboarding/domains.js`);
  }
});

test('/check refuses more than 10 TLDs or a TLD that is not plain letters, before calling Hostinger', async () => {
  calls.length = 0;
  const many = ['com', 'net', 'org', 'io', 'co', 'shop', 'online', 'info', 'biz', 'us', 'app'];
  for (const tlds of [many, ['com', '../x'], ['c0m'], ['com/../../billing']]) {
    const r = await realFetch(`${base}/check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: 'acmeplumbing', tlds }) });
    assert.equal(r.status, 400, JSON.stringify(tlds));
  }
  assert.equal(calls.length, 0);
});

test('/hostinger-existing needs a sign-in (no anonymous list of the master account)', async () => {
  calls.length = 0;
  const r = await realFetch(`${base}/hostinger-existing`);
  assert.equal(r.status, 401);
  assert.equal(calls.length, 0);
});
