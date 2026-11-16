// test/google-oauth-readiness.test.mjs
//
// 16 Nov 2026, Google sign-in verification readiness (MASTER_DEFECT_REGISTER
// 16 Nov "ARION GOOGLE SIGN-IN"). Google verifies only an app that asks for the
// scopes it uses; production's ARION-GOOGLE-OAUTH-SCOPE still carries
// siteverification + calendar.events (no code uses them) and userinfo.profile
// (no code reads the name). lib/googleOAuthConfig.js now owns the scope list
// (the setting can only narrow it) and is the one reader of
// GOOGLE_OAUTH_REDIRECT_URI for the consent link and the code exchange, so the
// callback can move to an IDA address by changing that one setting.
//
// MUTATIONS (each made, red here, restored):
//   M1 googleConnectScope returns the setting as it is              -> "production's value" + "the consent link" red
//   M2 business.manage dropped from GOOGLE_CONNECT_SCOPES           -> "exactly the five" red
//   M3 openid/email no longer forced                                -> "always asks openid + email" red
//   M4 googleRedirectUri accepts http on a public host              -> "redirect rules" red
//   M5 the callback reads process.env.GOOGLE_OAUTH_REDIRECT_URI again -> "one reader" red
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { fileURLToPath } from 'node:url';

import { GOOGLE_CONNECT_SCOPES, googleConnectScope, googleRedirectUri } from '../lib/googleOAuthConfig.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const A = 'https://www.googleapis.com/auth/';
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

// The value production and the dev .env hold today (GOOGLE_OAUTH_VERIFICATION_PACK_2026-07-22,
// walk 16 Nov Part 10): eight scopes.
const PROD_SCOPE_TODAY = `openid ${A}userinfo.email ${A}userinfo.profile ${A}webmasters ${A}analytics.readonly ${A}business.manage ${A}siteverification ${A}calendar.events`;
const FIVE = ['openid', `${A}userinfo.email`, `${A}analytics.readonly`, `${A}webmasters`, `${A}business.manage`];

const saved = { ...process.env };
afterEach(() => {
  for (const k of ['GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_REDIRECT_URI', 'GOOGLE_OAUTH_SCOPE', 'OAUTH_STATE_SECRET']) {
    if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
  }
});

test('exactly the five scopes the code uses', () => {
  assert.deepEqual([...GOOGLE_CONNECT_SCOPES], FIVE);
  assert.equal(googleConnectScope({}).scope, FIVE.join(' '));
  assert.deepEqual(googleConnectScope({}).dropped, []);
});

test("production's value today asks five, not eight (profile, siteverification, calendar.events left out)", () => {
  const r = googleConnectScope({ GOOGLE_OAUTH_SCOPE: PROD_SCOPE_TODAY });
  assert.equal(r.scope, FIVE.join(' '));
  assert.deepEqual(r.dropped.sort(), [`${A}calendar.events`, `${A}siteverification`, `${A}userinfo.profile`].sort());
});

test('the setting can narrow, never widen; short names count; always asks openid + email', () => {
  assert.equal(googleConnectScope({ GOOGLE_OAUTH_SCOPE: `openid email ${A}webmasters` }).scope, `openid ${A}userinfo.email ${A}webmasters`);
  assert.equal(googleConnectScope({ GOOGLE_OAUTH_SCOPE: `${A}business.manage, ${A}drive` }).scope, `openid ${A}userinfo.email ${A}business.manage`);
  assert.equal(googleConnectScope({ GOOGLE_OAUTH_SCOPE: 'openid profile email' }).scope, `openid ${A}userinfo.email`);
  assert.deepEqual(googleConnectScope({ GOOGLE_OAUTH_SCOPE: 'profile' }).dropped, ['profile']);
});

test('every scope asked has code that uses it (with the client token), and no code needs a dropped one', () => {
  // openid + email: the callback matches the id_token email to the person who pressed Connect.
  assert.match(read('routes/oauth.js'), /decodeGoogleIdTokenEmail\(tokens\.id_token\)/);
  // analytics.readonly: GA4 reports + property list.
  assert.match(read('lib/googleServices.js'), /analyticsdata\.googleapis\.com\/v1beta\//);
  assert.match(read('routes/oauth.js'), /analyticsadmin\.googleapis\.com\/v1beta\/accountSummaries/);
  // webmasters (write): sitemap submit is a PUT, which webmasters.readonly cannot do.
  const sm = read('lib/sitemapGenerator.js');
  assert.match(sm, /webmasters\/v3\/sites\/\$\{encodedSite\}\/sitemaps\/\$\{encodedSitemap\}/);
  assert.match(sm, /method: 'PUT'/);
  // business.manage: Business Profile accounts and locations.
  assert.match(read('lib/gbpApi.js'), /mybusinessaccountmanagement\.googleapis\.com\/v1\/accounts/);
  // No code asks for or calls the dropped ones.
  const offenders = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (!['node_modules', 'test', 'tests'].includes(e.name)) walk(p); continue; }
      if (!/\.(c|m)?js$/.test(e.name)) continue;
      fs.readFileSync(p, 'utf8').split(/\r?\n/).forEach((line, i) => {
        if (/^\s*(\/\/|\*)/.test(line)) return;
        if (/auth\/siteverification|auth\/calendar|siteverification\.googleapis\.com|googleapis\.com\/calendar\/|oauth2\/v\d\/userinfo|openidconnect\.googleapis\.com/.test(line)) offenders.push(`${path.relative(ROOT, p)}:${i + 1}`);
      });
    }
  };
  for (const d of ['lib', 'routes']) walk(path.join(ROOT, d));
  assert.deepEqual(offenders, []);
});

test('redirect rules: https on a real host, localhost http for dev, our callback path only', () => {
  assert.equal(googleRedirectUri({ GOOGLE_OAUTH_REDIRECT_URI: 'https://api.getida.ai/oauth/google/callback' }), 'https://api.getida.ai/oauth/google/callback');
  assert.equal(googleRedirectUri({ GOOGLE_OAUTH_REDIRECT_URI: 'https://app-arion-api-prod-e6fuc9gzd8f3hqfe.centralus-01.azurewebsites.net/oauth/google/callback' }),
    'https://app-arion-api-prod-e6fuc9gzd8f3hqfe.centralus-01.azurewebsites.net/oauth/google/callback');
  assert.equal(googleRedirectUri({ GOOGLE_OAUTH_REDIRECT_URI: 'http://localhost:4003/oauth/google/callback' }), 'http://localhost:4003/oauth/google/callback');
  for (const bad of [
    'http://api.getida.ai/oauth/google/callback',        // not https
    'https://api.getida.ai/oauth/google/other',          // not our route
    'https://api.getida.ai/oauth/google/callback#x',     // fragment
    'https://u:p@api.getida.ai/oauth/google/callback',   // userinfo
    'not a url', '', undefined,
  ]) assert.equal(googleRedirectUri({ GOOGLE_OAUTH_REDIRECT_URI: bad }), '', String(bad));
});

test('one reader: the consent links and the code exchange all take the redirect from googleRedirectUri()', () => {
  for (const f of ['routes/arion.js', 'routes/onboarding/google-oauth.js', 'routes/oauth.js']) {
    const src = read(f);
    assert.match(src, /const redirectUri = googleRedirectUri\(\);/, f);
    assert.ok(!/process\.env\.GOOGLE_OAUTH_REDIRECT_URI/.test(src), `${f} reads the setting itself`);
    assert.ok(!/process\.env\.GOOGLE_OAUTH_SCOPE/.test(src), `${f} reads the scope setting itself`);
  }
});

test('the consent link (POST /onboarding/google-oauth/byo-start) carries the five scopes and the configured callback', async () => {
  process.env.GOOGLE_OAUTH_CLIENT_ID = 'cid.apps.googleusercontent.com';
  process.env.GOOGLE_OAUTH_REDIRECT_URI = 'https://api.getida.ai/oauth/google/callback';
  process.env.GOOGLE_OAUTH_SCOPE = PROD_SCOPE_TODAY;
  process.env.OAUTH_STATE_SECRET = 'test-secret-test-secret-test-secret-0001';
  const { default: router } = await import('../routes/onboarding/google-oauth.js');
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.tenant = { tenantId: 'a0000001-0000-4000-8000-000000000001' }; req.user = { email: 'owner@example.com' }; next(); });
  app.use('/onboarding/google-oauth', router);
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  const warn = console.warn; console.warn = () => {};
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/onboarding/google-oauth/byo-start`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ site_id: 's1', returnUrl: '/app' }),
    });
    assert.equal(res.status, 200);
    const u = new URL((await res.json()).data.authUrl);
    assert.equal(u.origin + u.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
    assert.equal(u.searchParams.get('redirect_uri'), 'https://api.getida.ai/oauth/google/callback');
    assert.deepEqual(u.searchParams.get('scope').split(' '), FIVE);
    assert.equal(u.searchParams.get('access_type'), 'offline');
  } finally {
    console.warn = warn;
    server.close();
  }
});
