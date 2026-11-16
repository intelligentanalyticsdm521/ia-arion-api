// GET /arion/agency/identity (routes/arion/agencyIdentity.js): the agency that
// serves the caller's business, named from the one business identity chain,
// nulls for a neutral identity, 503 when the chain cannot be asked. The Portal's
// shared "talk to us" card reads it instead of saying "Talk to IA".
//
// Mutations (each made once, the named test red, restored):
//   shapeAgencyIdentity: `identity.name_source !== 'neutral'` dropped -> "a neutral identity answers nulls" RED
//   the route: `d.agencyOf(caller)` -> `caller` (the business's own identity, not its agency's) -> "the agency that serves ..." RED
//   agencyClientOf: `=== 'agency_client'` -> `!== 'direct'` -> "agencyClient: an agency's client ..." RED (an agency would read as its own client)
//   the route: `d.kindOf(caller)` -> `d.kindOf(agencyId)` -> "agencyClient comes from the business ..." RED
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';

import { createAgencyIdentityRouter, shapeAgencyIdentity, IDENTITY_WORDS, agencyClientOf } from '../routes/arion/agencyIdentity.js';
import { resolveTenantKind } from '../lib/agency.js';

const CLIENT = 'a0000001-0000-4000-8000-000000000001';
const AGENCY = '0A6E0C00-0000-4000-8000-00000000A6E0';
const named = { found: true, display_name: 'Northwind Marketing', name_source: 'preferred_business_name', phone: '555-0100', website_url: 'https://northwind.test', logo_url: null, stale: false };
const neutral = { found: false, display_name: 'Your Service Provider', name_source: 'neutral', phone: null, website_url: null, logo_url: null, stale: false };
// platform-api's own answer for a business that genuinely has no name: found, but the name is the neutral one.
const foundNeutral = { found: true, display_name: 'Your Service Provider', name_source: 'neutral', phone: '555-0199', website_url: null, logo_url: null, stale: false };

async function serve(router, tenantId = CLIENT) {
  const app = express();
  app.use((req, _res, next) => { req.tenant = tenantId ? { tenantId } : undefined; next(); });
  app.use('/arion', router);
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  const port = server.address().port;
  const res = await fetch(`http://127.0.0.1:${port}/arion/agency/identity`);
  const body = await res.json();
  server.close();
  return { status: res.status, body };
}

test('shapeAgencyIdentity: a named agency carries its name, phone, website and logo; a neutral identity answers nulls', () => {
  assert.deepEqual(shapeAgencyIdentity(AGENCY, named), { agencyTenantId: AGENCY, name: 'Northwind Marketing', phone: '555-0100', website: 'https://northwind.test', logoUrl: null, stale: false });
  assert.deepEqual(shapeAgencyIdentity(AGENCY, neutral), { agencyTenantId: AGENCY, name: null, phone: null, website: null, logoUrl: null, stale: false });
  assert.deepEqual(shapeAgencyIdentity(AGENCY, foundNeutral), { agencyTenantId: AGENCY, name: null, phone: null, website: null, logoUrl: null, stale: false }, 'the neutral name is never shown as the agency, found or not');
  assert.equal(shapeAgencyIdentity(AGENCY, { ...named, stale: true }).stale, true);
  assert.equal(shapeAgencyIdentity(null, null).name, null);
});

test('the agency that serves the business is asked, not the business itself', async () => {
  const asked = [];
  const router = createAgencyIdentityRouter({
    agencyOf: async (t) => { asked.push(['agencyOf', t]); return AGENCY; },
    identityOf: async (t) => { asked.push(['identityOf', t]); return named; },
  });
  const { status, body } = await serve(router);
  assert.equal(status, 200);
  assert.deepEqual(asked, [['agencyOf', CLIENT.toUpperCase()], ['identityOf', AGENCY]]);
  assert.equal(body.name, 'Northwind Marketing');
  assert.equal(body.agencyTenantId, AGENCY);
});

test('a neutral identity answers nulls, so the Portal says "your service provider"', async () => {
  const router = createAgencyIdentityRouter({ agencyOf: async () => AGENCY, identityOf: async () => neutral });
  const { status, body } = await serve(router);
  assert.equal(status, 200);
  assert.equal(body.name, null);
  assert.equal(body.phone, null);
});

test('no business on the request is 400; a chain that throws is 503 with plain words', async () => {
  const router = createAgencyIdentityRouter({ agencyOf: async () => AGENCY, identityOf: async () => named });
  const none = await serve(router, null);
  assert.equal(none.status, 400);
  assert.equal(none.body.message, IDENTITY_WORDS.noBusiness);
  const broken = createAgencyIdentityRouter({ agencyOf: async () => { throw new Error('platform down'); }, identityOf: async () => named });
  const out = await serve(broken);
  assert.equal(out.status, 503);
  assert.equal(out.body.error, 'identity_unavailable');
  assert.equal(out.body.message, IDENTITY_WORDS.unavailable);
});

// Google Business Profile (Brandon, 16 Nov 2026): an agency's client is connected
// by its agency; a self-serve business connects its own.
test("agencyClient: an agency's client is true; self-serve, an agency and the platform owner are false; unknown is null", () => {
  assert.equal(agencyClientOf('agency_client'), true);
  assert.equal(agencyClientOf('AGENCY_CLIENT '), true);
  assert.equal(agencyClientOf('direct'), false);
  assert.equal(agencyClientOf('agency'), false);
  assert.equal(agencyClientOf('platform_owner'), false);
  assert.equal(agencyClientOf(null), null);
  assert.equal(agencyClientOf(''), null);
});

test('agencyClient comes from the business itself, and a failed read answers null (never a guess)', async () => {
  const asked = [];
  const router = createAgencyIdentityRouter({
    agencyOf: async () => AGENCY,
    identityOf: async () => named,
    kindOf: async (t) => { asked.push(t); return t === CLIENT.toUpperCase() ? 'agency_client' : 'agency'; },
  });
  const { body } = await serve(router);
  assert.deepEqual(asked, [CLIENT.toUpperCase()]);
  assert.equal(body.agencyClient, true);
  assert.equal(body.name, 'Northwind Marketing');
  const selfServe = await serve(createAgencyIdentityRouter({ agencyOf: async () => AGENCY, identityOf: async () => named, kindOf: async () => 'direct' }));
  assert.equal(selfServe.body.agencyClient, false);
  const broken = await serve(createAgencyIdentityRouter({ agencyOf: async () => AGENCY, identityOf: async () => named, kindOf: async () => { throw new Error('down'); } }));
  assert.equal(broken.status, 200);
  assert.equal(broken.body.agencyClient, null);
});

test('resolveTenantKind reads core.tenants.tenant_kind in lower case and never throws', async () => {
  const pool = (row, fail) => ({ request: () => ({ input() { return this; }, query: async () => { if (fail) throw new Error('down'); return { recordset: [row] }; } }) });
  assert.equal(await resolveTenantKind(CLIENT, { pool: pool({ tenant_kind: 'Agency_Client' }) }), 'agency_client');
  assert.equal(await resolveTenantKind(CLIENT, { pool: pool({ tenant_kind: null }) }), null);
  assert.equal(await resolveTenantKind(CLIENT, { pool: pool(null, true) }), null);
  assert.equal(await resolveTenantKind('', { pool: pool({ tenant_kind: 'direct' }) }), null);
});
