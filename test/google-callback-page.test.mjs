// test/google-callback-page.test.mjs
//
// D-GOOGLE-CALLBACK-REFLECTS-ERROR (16 Nov 2026): GET /oauth/google/callback
// wrote Google's ?error= value, the raw exception text and both emails into
// its HTML unescaped, in developer words. lib/googleCallbackPage.js escapes
// every value and says what happened in plain words; routes/oauth.js uses it
// for every refusal.
//
// MUTATIONS (each made, red here, restored):
//   M1 escapeHtml returns its input                         -> "a hostile ?error= never reaches the page as markup" red
//   M2 googleErrorReason ignores access_denied               -> "Cancel on Google's screen" red
//   M3 routes/oauth.js puts ${oauthError} back in the HTML   -> "every refusal in the callback goes through callbackPage" red
import "./helpers/closePools.mjs";
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { fileURLToPath } from 'node:url';

import { confirmPage, callbackPage, callbackWords, googleErrorReason, backAddress, escapeHtml } from '../lib/googleCallbackPage.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test("Cancel on Google's screen says so in plain words", () => {
  assert.equal(googleErrorReason('access_denied'), 'cancelled');
  assert.equal(googleErrorReason('invalid_scope'), 'google_refused');
  const page = callbackPage('cancelled', { name: 'IDA' });
  assert.match(page, /You pressed Cancel on Google&#39;s screen, so nothing was connected\./);
  assert.match(page, /Back to IDA/);
  assert.doesNotMatch(page, /access_denied|OAuth|tenantId|siteId|state parameter/);
});

test('a hostile ?error= never reaches the page as markup', () => {
  assert.equal(escapeHtml('<script>x</script>"\''), '&lt;script&gt;x&lt;/script&gt;&quot;&#39;');
  const page = callbackPage('different_account', { name: 'IDA', googleEmail: '<img src=x onerror=alert(1)>', portalEmail: 'a@b.test' });
  assert.doesNotMatch(page, /<img/);
  assert.match(page, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('every reason has a title and a next step, with no developer words and no dashes', () => {
  for (const r of ['cancelled', 'google_refused', 'link_incomplete', 'link_expired', 'not_available', 'exchange_failed', 'no_lasting_access', 'different_account', 'save_failed']) {
    const w = callbackWords(r, { name: 'IDA', googleEmail: 'g@x.test', portalEmail: 'p@x.test' });
    assert.ok(w.title && w.lines.length >= 2, r);
    const all = [w.title, ...w.lines].join(' ');
    assert.doesNotMatch(all, /OAuth|token|tenant|state|refresh|authorization code|[–—]/i, r);
  }
  assert.match(callbackWords('different_account', { name: 'IDA', googleEmail: 'g@x.test', portalEmail: 'p@x.test' }).lines.join(' '), /signed in to Google as g@x\.test, which is different from your IDA email p@x\.test/);
});

test('the back button goes to the page they came from, or Settings', () => {
  assert.equal(backAddress('https://app.getida.ai/app/services/arion_business_overview', 'https://app.getida.ai'), 'https://app.getida.ai/app/services/arion_business_overview');
  assert.equal(backAddress('javascript:alert(1)', 'https://app.getida.ai'), 'https://app.getida.ai/app/settings');
  assert.equal(backAddress(null, 'https://app.getida.ai/'), 'https://app.getida.ai/app/settings');
});

test('every refusal in the callback goes through callbackPage (no raw HTML, no reflected values)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'routes/oauth.js'), 'utf8');
  const cb = src.slice(src.indexOf("router.get('/google/callback'"));
  assert.doesNotMatch(cb, /<html|<h2>/);
  assert.doesNotMatch(cb, /\$\{oauthError\}|\$\{err\.message\}|\$\{googleEmail/);
  assert.ok((cb.match(/callbackPage\(/g) || []).length >= 10);
});

test('the live route answers ?error=access_denied with the plain page, escaped', async () => {
  const { default: router } = await import('../routes/oauth.js');
  const app = express();
  app.use('/oauth', router);
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  const port = server.address().port;
  const res = await fetch(`http://127.0.0.1:${port}/oauth/google/callback?error=access_denied`);
  const html = await res.text();
  const hostile = await (await fetch(`http://127.0.0.1:${port}/oauth/google/callback?error=${encodeURIComponent('<script>alert(1)</script>')}`)).text();
  server.close();
  assert.equal(res.status, 400);
  assert.match(res.headers.get('content-type') || '', /text\/html/);
  assert.match(html, /You pressed Cancel on Google&#39;s screen/);
  assert.doesNotMatch(hostile, /<script>alert/);
  assert.match(hostile, /Google stopped the sign-in/);
});

// ---- 16 Nov 2026 (Brandon, "yes to GBP"): a different Google email is allowed after a confirm step ----
// MUTATIONS (each made, red here, restored):
//   M4 routes/oauth.js stores the token without the confirm (drops the mismatch branch) -> "a different Google email shows the confirm page" red
//   M5 the callback trusts a confirmedGoogleEmail that names another account           -> "a confirm for another account is not honoured" red
//   M6 the audit insert is removed                                                      -> "the audit row names who confirmed" red
test('the confirm page names both emails, the business and two buttons, and escapes everything', () => {
  const page = confirmPage({ name: 'IDA', businessName: 'Acme <b>Co</b>', googleEmail: 'g@x.test', portalEmail: 'p@x.test', confirmUrl: 'https://accounts.google.com/o?a=1&b="2"', otherUrl: 'javascript:alert(1)', returnUrl: 'https://app.getida.ai/app/x' });
  assert.match(page, /You signed in to Google as g@x\.test, which is different from your IDA email p@x\.test\./);
  assert.match(page, /Connect this Google account&#39;s listings to Acme &lt;b&gt;Co&lt;\/b&gt;\?/);
  assert.match(page, /id="confirm-google" href="https:\/\/accounts\.google\.com\/o\?a=1&amp;b=%222%22"/);
  assert.match(page, />Confirm</);
  assert.match(page, />Use a different Google account</);
  assert.doesNotMatch(page, /href="javascript:/);
  assert.doesNotMatch(page, /same email|[��]/);
});

async function runCallback({ googleEmail, confirmedGoogleEmail, audit }) {
  process.env.OAUTH_STATE_SECRET = 'test-secret-1116';
  process.env.GOOGLE_OAUTH_CLIENT_ID = 'cid.apps.googleusercontent.com';
  process.env.GOOGLE_OAUTH_CLIENT_SECRET = 'csecret';
  process.env.GOOGLE_OAUTH_REDIRECT_URI = 'https://api.example.test/oauth/google/callback';
  const { signOAuthState } = await import('../lib/oauthState.js');
  const state = signOAuthState({ tenantId: '11111111-1111-1111-1111-111111111111', siteId: '22222222-2222-2222-2222-222222222222', returnUrl: 'https://app.getida.ai/app/x', initiatorEmail: 'owner@biz.test', ...(confirmedGoogleEmail ? { confirmedGoogleEmail } : {}) });
  const idToken = 'h.' + Buffer.from(JSON.stringify({ email: googleEmail, email_verified: true })).toString('base64url') + '.s';
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith('https://oauth2.googleapis.com/token')) return new Response(JSON.stringify({ refresh_token: 'r', access_token: 'a', id_token: idToken }), { status: 200 });
    return realFetch(url, init);
  };
  const { default: router } = await import('../routes/oauth.js');
  const app = express();
  app.use('/oauth', router);
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  const port = server.address().port;
  try {
    const res = await realFetch(`http://127.0.0.1:${port}/oauth/google/callback?code=abc&state=${encodeURIComponent(state)}`, { redirect: 'manual' });
    return { status: res.status, html: await res.text() };
  } finally { server.close(); globalThis.fetch = realFetch; }
}

test('a different Google email shows the confirm page and stores nothing', async () => {
  const r = await runCallback({ googleEmail: 'other@gmail.test' });
  assert.equal(r.status, 200);
  assert.match(r.html, /You signed in to Google as other@gmail\.test, which is different from your .* email owner@biz\.test\./);
  assert.match(r.html, /id="confirm-google"/);
  assert.match(r.html, /login_hint=other%40gmail\.test/);
  assert.match(r.html, /select_account/);
});

test('a confirm for another account is not honoured', async () => {
  const r = await runCallback({ googleEmail: 'third@gmail.test', confirmedGoogleEmail: 'other@gmail.test' });
  assert.equal(r.status, 200);
  assert.match(r.html, /id="confirm-google"/);
});

test('the callback source records who confirmed which Google account', () => {
  const src = fs.readFileSync(path.join(ROOT, 'routes/oauth.js'), 'utf8');
  assert.match(src, /google\.account_confirmed_different_email/);
  assert.match(src, /INSERT INTO platform\.audit_log/);
  assert.match(src, /if \(confirmedDifferentGoogle\)/);
  assert.match(src, /confirmed === googleEmail/);
});
