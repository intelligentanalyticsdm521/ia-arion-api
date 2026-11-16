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
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { fileURLToPath } from 'node:url';

import { callbackPage, callbackWords, googleErrorReason, backAddress, escapeHtml } from '../lib/googleCallbackPage.js';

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
  assert.match(callbackWords('different_account', { name: 'IDA', googleEmail: 'g@x.test', portalEmail: 'p@x.test' }).lines.join(' '), /signed in to Google as g@x\.test, but you're signed in to IDA as p@x\.test/);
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
