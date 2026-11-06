// test/signin-at-payment.test.mjs - the sign-in comes first, right after payment
// (Brandon, production walk 6 Nov 2026: "That should be like the first step,
// like verify your account setup ... or after payment is recieved").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { paymentWelcome } from '../lib/welcomeEmail.js';

test('the payment email carries the sign-in link and the link back into the website setup', () => {
  const w = paymentWelcome({ email: 'owner+games@gmail.com', tenantId: 'FB9FA699-1A58-435D-BBE0-7D6EAD754D6B', sessionId: 'cs_live_abc', planName: 'ARION Business' });
  assert.match(w.signInLink, /\/app\?welcome=1&prefill_email=owner%2Bgames%40gmail\.com$/);
  assert.match(w.onboardingLink, /\/pricing\/onboarding\?session_id=cs_live_abc$/);
  assert.equal(w.extraContext.vars.welcome_link, w.signInLink);
  assert.equal(w.extraContext.vars.onboarding_link, w.onboardingLink);
  assert.equal(w.extraContext.vars.product_list, 'ARION Business');
});

test('the payment hand-off makes the owner invitation before the email and sends the sign-in link', () => {
  const src = fs.readFileSync(new URL('../routes/onboarding/webhook.js', import.meta.url), 'utf8');
  const inv = src.indexOf("upsertTenantInvitation(await getPlatformPool(), { tenantId, email: customerEmail, roleKey: 'owner' })");
  const mail = src.indexOf('sendOnboardingWelcomeEmail({', inv);
  assert.ok(inv > 0, 'no owner invitation at payment');
  assert.ok(mail > inv, 'the email goes before the invitation exists');
  assert.match(src.slice(mail, mail + 600), /extraContext: welcome\.extraContext/);
});
