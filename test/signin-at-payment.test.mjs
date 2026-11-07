// test/signin-at-payment.test.mjs - the sign-in comes first, right after payment
// (Brandon, production walk 6 Nov 2026: "That should be like the first step,
// like verify your account setup ... or after payment is recieved"; and the
// approved change the same day: "it should be payment send the verify your
// account then it should wait until the account is verified before proceeding").
//
// Mutations run by hand (6 Nov 2026), each turned this file red, then restored:
//   M1 paymentWelcome drops &return_to= from the sign-in link            -> 1
//   M2 the plan is not given its ARION name ("Business")                  -> 1
//   M3 /verified answers verified:true whatever the check says            -> 3
//   M4 /verified mounted on the signed-in door too                        -> 4
//   M5 /verified sends more than { verified } (the email)                 -> 3
//   M6 ownerSignInMade without the accepted-invitation branch             -> 5
//   M7 ownerSignInMade inserts the invitation without NOT EXISTS          -> 5
//   M8 ownerSignInMade compares the email as typed (no lower-casing)      -> 5
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import express from 'express';
import { paymentWelcome } from '../lib/welcomeEmail.js';
import { ownerSignInMade } from '../lib/tenantInvitations.js';
import { createWebsiteBuildRouter, buildDeps } from '../routes/websiteBuild.js';

const TENANT = 'FB9FA699-1A58-435D-BBE0-7D6EAD754D6B';
const SITE_ID = '11111111-1111-1111-1111-111111111111';

test('1 the payment email carries the sign-in link (back to the website setup) and the link back into the website setup', () => {
  const w = paymentWelcome({ email: 'owner+games@gmail.com', tenantId: TENANT, sessionId: 'cs_live_abc', planName: 'ARION Business' });
  assert.match(w.signInLink, /\/app\?welcome=1&prefill_email=owner%2Bgames%40gmail\.com&return_to=%2Fpricing%2Fonboarding%3Fsession_id%3Dcs_live_abc$/);
  assert.match(w.onboardingLink, /\/pricing\/onboarding\?session_id=cs_live_abc$/);
  assert.equal(w.extraContext.vars.welcome_link, w.signInLink);
  assert.equal(w.extraContext.vars.onboarding_link, w.onboardingLink);
  assert.equal(w.extraContext.vars.product_list, 'ARION Business');
  // The webhook passes the plan's own name ("Business"): the email says "ARION Business".
  const bare = paymentWelcome({ email: 'a@b.co', tenantId: TENANT, sessionId: 'cs_x', planName: 'Business' });
  assert.equal(bare.extraContext.vars.product_list, 'ARION Business');
  assert.equal(bare.extraContext.plan_name, 'ARION Business');
  // The Portal's "Create my sign-in" button builds the same link, relative
  // (Portal test/signin-first.test.mjs asserts the same string).
  assert.equal(w.signInLink.slice(w.signInLink.indexOf('/app?')), '/app?welcome=1&prefill_email=owner%2Bgames%40gmail.com&return_to=%2Fpricing%2Fonboarding%3Fsession_id%3Dcs_live_abc');
});

test('2 the payment hand-off makes the owner invitation before the email and sends the sign-in link', () => {
  const src = fs.readFileSync(new URL('../routes/onboarding/webhook.js', import.meta.url), 'utf8');
  const inv = src.indexOf("upsertTenantInvitation(await getPlatformPool(), { tenantId, email: customerEmail, roleKey: 'owner' })");
  const mail = src.indexOf('sendOnboardingWelcomeEmail({', inv);
  assert.ok(inv > 0, 'no owner invitation at payment');
  assert.ok(mail > inv, 'the email goes before the invitation exists');
  assert.match(src.slice(mail, mail + 600), /extraContext: welcome\.extraContext/);
});

/* -- GET /onboarding/build/verified: is this checkout's owner signed up yet -- */

function sessionPool() {
  return {
    request() {
      const inputs = {};
      const r = {
        input(n, _t, v) { inputs[n] = v; return r; },
        async query(q) {
          if (/FROM arion\.signup_session/.test(q)) return { recordset: inputs.s === 'cs_test_ok' ? [{ tenant_id: TENANT, site_id: SITE_ID, email: 'Owner+Games@Gmail.com' }] : [] };
          if (/SELECT TOP 1 site_id FROM arion\.site WHERE tenant_id/.test(q)) return { recordset: [{ site_id: SITE_ID }] };
          if (/SELECT \* FROM arion\.site WHERE tenant_id/.test(q)) return { recordset: [{ site_id: SITE_ID, tenant_id: TENANT, arion_tier: 'pro', business_name: 'IA Game Lab' }] };
          return { recordset: [] };
        },
      };
      return r;
    },
  };
}

async function withDoor(mode, made, fn) {
  const calls = [];
  const saved = { ...buildDeps };
  Object.assign(buildDeps, {
    getPool: async () => sessionPool(),
    ownerSignInMade: async (a) => { calls.push(a); if (made instanceof Error) throw made; return made; },
  });
  const app = express();
  app.use(express.json());
  if (mode === 'tenant') app.use((req, _res, next) => { req.tenant = { tenantId: TENANT }; req.user = { email: 'owner@x.com' }; next(); });
  app.use('/door', createWebsiteBuildRouter({ mode }));
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}/door`;
  try { await fn({ base, calls }); } finally { Object.assign(buildDeps, saved); server.close(); }
}

test('3 /verified answers { verified } and nothing else, keyed by the signup session like every other route on the door', async () => {
  await withDoor('session', false, async ({ base, calls }) => {
    assert.equal((await fetch(`${base}/verified`)).status, 400, 'no session, no answer');
    assert.equal((await fetch(`${base}/verified?session_id=cs_wrong`)).status, 404, 'a session that is not ours');
    assert.equal(calls.length, 0, 'nothing is checked for a missing or wrong session');
    const r = await fetch(`${base}/verified?session_id=cs_test_ok`);
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.deepEqual(body, { data: { verified: false } }, 'only { verified }: never the email, the business or the site');
    assert.deepEqual(calls, [{ tenantId: TENANT, email: 'Owner+Games@Gmail.com' }], 'the check is for this checkout\'s business and the email it was paid with');
  });
  await withDoor('session', true, async ({ base }) => {
    assert.deepEqual(await fetch(`${base}/verified?session_id=cs_test_ok`).then((r) => r.json()), { data: { verified: true } });
  });
  // Anything but a plain true is not verified.
  await withDoor('session', 'yes', async ({ base }) => {
    assert.deepEqual(await fetch(`${base}/verified?session_id=cs_test_ok`).then((r) => r.json()), { data: { verified: false } });
  });
  // A failure is a plain sentence, never the database's words, and never a yes.
  await withDoor('session', new Error("Invalid object name 'core.tenant_users'"), async ({ base }) => {
    const r = await fetch(`${base}/verified?session_id=cs_test_ok`);
    assert.equal(r.status, 500);
    const body = await r.json();
    assert.equal(body.data, undefined);
    assert.doesNotMatch(JSON.stringify(body), /core\.|Invalid object/);
  });
});

test('4 /verified is only on the signup-session door (signed in is already signed in)', async () => {
  await withDoor('tenant', true, async ({ base, calls }) => {
    const r = await fetch(`${base}/verified`);
    assert.equal(r.status, 404);
    assert.equal(calls.length, 0);
  });
});

test('5 "verified" is what platform-api leaves after the sign-up: a member of the business, or the invitation accepted; else the owner invitation is made when there is none', async () => {
  const seen = [];
  const pool = (made) => ({
    request() {
      const inputs = {};
      const r = {
        input(n, _t, v) { inputs[n] = v; return r; },
        async query(q) { seen.push({ q, inputs }); return { recordset: [{ made }] }; },
      };
      return r;
    },
  });
  assert.equal(await ownerSignInMade(pool(true), { tenantId: TENANT, email: ' Owner+Games@Gmail.com ' }), true);
  assert.equal(await ownerSignInMade(pool(false), { tenantId: TENANT, email: 'owner@x.com' }), false);
  assert.equal(await ownerSignInMade(pool(1), { tenantId: TENANT, email: 'owner@x.com' }), true, 'a BIT read as 1');
  assert.equal(await ownerSignInMade(pool(true), { tenantId: TENANT, email: '' }), false, 'no email, no yes');
  assert.equal(await ownerSignInMade(pool(true), { tenantId: '', email: 'a@b.co' }), false, 'no business, no yes');
  assert.equal(seen.length, 3, 'nothing is asked without a business and an email');
  assert.equal(seen[0].inputs.email, 'owner+games@gmail.com', 'compared lower-cased, as platform-api and upsertTenantInvitation store it');
  assert.equal(seen[0].inputs.tenant_id, TENANT);
  const q = seen[0].q.replace(/\s+/g, ' ').trim();
  // A member of the business (platform-api session/verify inserts core.tenant_users for the claimed invitation).
  assert.match(q, /FROM core\.tenant_users tu JOIN core\.users u ON u\.user_id = tu\.user_id WHERE tu\.tenant_id=@tenant_id AND LOWER\(u\.email\)=@email AND \(tu\.status IS NULL OR tu\.status='active'\)/);
  // Or the invitation accepted (session/verify sets status='accepted').
  assert.match(q, /OR EXISTS \( SELECT 1 FROM core\.tenant_invitations WHERE tenant_id=@tenant_id AND LOWER\(email\)=@email AND status='accepted' \)/);
  // The owner invitation is made only when there is none at all for this email (never a second one, never over a cancelled one).
  assert.match(q, /IF @made = 0 AND NOT EXISTS \( SELECT 1 FROM core\.tenant_invitations WHERE tenant_id=@tenant_id AND LOWER\(email\)=@email \) INSERT INTO core\.tenant_invitations \(tenant_id, email, role_key, status, invited_by\) VALUES \(@tenant_id, @email, 'owner', 'pending', NULL\)/);
  assert.match(q, /SELECT @made AS made;$/);
});
