// test/form-robot-check.test.mjs — the ALTCHA robot check (lib/formRobotCheck.js
// with ALTCHA's own vendored library), how the form guard reads it, the public
// routes a website calls (routes/publicForms.js) and the guard put on every
// published form (lib/sitePublish/transforms.js guardForms). Brandon, 22 Oct
// 2026: a missing, forged or replayed solution is held as spam.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { issueChallenge, checkSolution, EXPIRES_SECONDS } from '../lib/formRobotCheck.js';
import { solveChallenge } from '../lib/vendor/altcha-lib/index.js';
import { deriveKey } from '../lib/vendor/altcha-lib/algorithms/pbkdf2.js';
import { guardDeps, judgeWebsiteSubmission } from '../lib/formSpamGuard.js';
import router, { publicFormDeps, toSubmission, backTo, parseMultipart } from '../routes/publicForms.js';
import { guardForms, withFormGuard, ALTCHA_WIDGET_FILE } from '../lib/sitePublish/transforms.js';

const KEY = { ALTCHA_HMAC_KEY: 'test-only-key' };
const TENANT = '11111111-2222-3333-4444-555555555555';
const SITE = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

async function solved(env = KEY, nowMs = Date.now()) {
  const challenge = await issueChallenge({ env, nowMs });
  const solution = await solveChallenge({ challenge, deriveKey });
  return Buffer.from(JSON.stringify({ challenge, solution })).toString('base64');
}

function onceStore() {
  const seen = new Set();
  return async (id) => (seen.has(id) ? false : (seen.add(id), true));
}

test('a solved challenge passes once; the same answer again is replayed', async () => {
  const raw = await solved();
  const once = onceStore();
  assert.deepEqual(await checkSolution({ raw, expected: true, env: KEY, once }), { state: 'ok' });
  assert.deepEqual(await checkSolution({ raw, expected: true, env: KEY, once }), { state: 'replayed' });
});

test('forged, tampered, another key, garbage: failed; past its time: expired; none: missing only when expected', async () => {
  const once = onceStore();
  const challenge = await issueChallenge({ env: KEY });
  const fake = Buffer.from(JSON.stringify({ challenge, solution: { counter: 7, derivedKey: 'ab'.repeat(32) } })).toString('base64');
  assert.equal((await checkSolution({ raw: fake, expected: true, env: KEY, once })).state, 'failed');
  const solution = await solveChallenge({ challenge, deriveKey });
  const tampered = { ...challenge, parameters: { ...challenge.parameters, expiresAt: challenge.parameters.expiresAt + 99_999 } };
  assert.equal((await checkSolution({ raw: Buffer.from(JSON.stringify({ challenge: tampered, solution })).toString('base64'), expected: true, env: KEY, once })).state, 'failed');
  assert.equal((await checkSolution({ raw: Buffer.from(JSON.stringify({ challenge, solution })).toString('base64'), expected: true, env: { ALTCHA_HMAC_KEY: 'other' }, once })).state, 'failed');
  assert.equal((await checkSolution({ raw: 'not base64 json', expected: true, env: KEY, once })).state, 'failed');
  const old = await solved(KEY, Date.now() - (EXPIRES_SECONDS + 60) * 1000);
  assert.equal((await checkSolution({ raw: old, expected: true, env: KEY, once })).state, 'expired');
  assert.equal((await checkSolution({ raw: '', expected: true, env: KEY, once })).state, 'missing');
  assert.equal((await checkSolution({ raw: '', expected: false, env: KEY, once })).state, 'not_checked');
  assert.equal((await checkSolution({ raw: '', expected: true, env: {}, once, log: () => {} })).state, 'skipped');
  assert.equal(await issueChallenge({ env: {} }), null, 'no key, no challenge');
});

/* ── through the form guard ───────────────────────────────────────────── */

async function judge(body) {
  const saved = { ...guardDeps };
  Object.assign(guardDeps, { env: KEY, log: () => {}, checkRate: () => ({ ok: true }), siteTurnstile: async () => null, altchaOnce: () => sharedOnce });
  try {
    return await judgeWebsiteSubmission({ req: {}, body, tenantId: TENANT, siteId: SITE, siteToken: 't', email: 'pat@example.org', message: 'Do you mow on Saturdays?' });
  } finally { Object.assign(guardDeps, saved); }
}
const sharedOnce = onceStore();

test('the guard: a real solution is clean; missing, forged or replayed is held as spam', async () => {
  const raw = await solved();
  const ok = await judge({ ia_altcha: '1', altcha: raw });
  assert.equal(ok.verdict, 'clean');
  assert.equal(ok.altcha, 'ok');
  const replay = await judge({ ia_altcha: '1', altcha: raw });
  assert.equal(replay.verdict, 'spam');
  assert.ok(replay.reasons.some((r) => r.code === 'altcha_replayed'));
  const missing = await judge({ ia_altcha: '1' });
  assert.equal(missing.verdict, 'spam');
  assert.ok(missing.reasons.some((r) => r.code === 'altcha_missing'));
  const stampOnly = await judge({ ia_ts: '123.abc' });
  assert.ok(stampOnly.reasons.some((r) => r.code === 'altcha_missing'), 'a form carrying our stamp must carry the check');
  const challenge = await issueChallenge({ env: KEY });
  const forged = await judge({ ia_altcha: '1', altcha: Buffer.from(JSON.stringify({ challenge, solution: { counter: 1, derivedKey: '00'.repeat(32) } })).toString('base64') });
  assert.equal(forged.verdict, 'spam');
  assert.ok(forged.reasons.some((r) => r.code === 'altcha_failed'));
  const plain = await judge({});
  assert.equal(plain.altcha, 'not_checked', 'a hand-written form with neither field is not judged on it');
  assert.equal(plain.verdict, 'clean');
});

/* ── the public routes ────────────────────────────────────────────────── */

test('a static form becomes a /forms/submit body: answers, the trap, the guard fields, the form id', () => {
  const s = toSubmission(SITE, { name: 'Pat', email: 'pat@example.org', message: 'Hi', _hp: '', _t: '123', _form: 'w-contact', _page: '/contact/', _purpose: 'quote', ia_ts: '1.x', altcha: 'abc', ia_altcha: '1' });
  assert.deepEqual(s.fields, { name: 'Pat', email: 'pat@example.org', message: 'Hi' });
  assert.equal(s.ia_hp, '');
  assert.equal(s.ia_ts, '1.x');
  assert.equal(s.altcha, 'abc');
  assert.equal(s.form_id, 'w-contact');
  assert.equal(s.form_type, 'quote');
  assert.equal(s.site_id, SITE);
  assert.equal(backTo('/contact/'), '/contact/');
  assert.equal(backTo('https://evil.example/'), '/');
  assert.equal(backTo('//evil.example/'), '/');
  assert.deepEqual(parseMultipart('--b\r\nContent-Disposition: form-data; name="email"\r\n\r\npat@example.org\r\n--b--', 'multipart/form-data; boundary=b'), { email: 'pat@example.org' });
});

function app() {
  const a = express();
  a.use('/public/forms', router);
  return a;
}
async function call(method, url, { body, headers = {} } = {}) {
  const server = app().listen(0);
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers, body, redirect: 'manual' });
    const text = await res.text();
    return { status: res.status, text, headers: res.headers };
  } finally { server.close(); }
}

const savedPublic = { ...publicFormDeps };
test.afterEach(() => Object.assign(publicFormDeps, savedPublic));

test('the challenge route: any website may ask; no key means no challenge (204)', async () => {
  Object.assign(publicFormDeps, { issueChallenge: (o) => issueChallenge({ ...o, env: KEY }) });
  const r = await call('GET', '/public/forms/challenge?scope=site:x', { headers: { Origin: 'https://somebusiness.example' } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
  assert.equal(JSON.parse(r.text).parameters.algorithm, 'PBKDF2/SHA-256');
  Object.assign(publicFormDeps, { issueChallenge: async () => null });
  assert.equal((await call('GET', '/public/forms/challenge')).status, 204);
});

test('a static form post goes to /forms/submit with the site token attached; the visitor is sent back, or told ok', async () => {
  const pool = { request: () => ({ input() { return this; }, query: async () => ({ recordset: [{ site_id: SITE, tenant_id: TENANT, domain: 'x.org', site_token_raw: 'raw-token' }] }) }) };
  const seen = [];
  Object.assign(publicFormDeps, {
    getPool: async () => pool,
    submit: async (req, res) => { seen.push({ url: req.url, body: req.body, token: req.headers['x-arion-site-token'], site: req.headers['x-site-id'] }); res.json({ data: { verdict: 'clean' } }); },
  });
  const form = new URLSearchParams({ name: 'Pat', email: 'pat@example.org', _page: '/contact/', _hp: '' }).toString();
  const r = await call('POST', `/public/forms/site/${SITE}`, { body: form, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), 'https://x.org/contact/?sent=1', 'the website itself, never a path read on this API (D-SUBSCRIBE-REDIRECT-API-HOST)');
  assert.equal(seen[0].url, '/forms/submit');
  assert.equal(seen[0].token, 'raw-token');
  assert.equal(seen[0].body.fields.email, 'pat@example.org');
  const j = await call('POST', `/public/forms/site/${SITE}`, { body: JSON.stringify({ email: 'a@b.org' }), headers: { 'Content-Type': 'application/json', Accept: 'application/json' } });
  assert.deepEqual(JSON.parse(j.text), { ok: true });
  assert.equal((await call('POST', '/public/forms/site/not-a-site', { body: form, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })).status, 404);
});

test('every published Design Builder form posts to us and carries the stamp, the robot check and the widget', () => {
  const page = '<html><body><form class="ds-form" method="post" action="/__forms"><input name="email"></form><form class="other" action="/x"></form></body></html>';
  const out = guardForms(page, { siteId: SITE, base: 'https://api.example.test' });
  assert.match(out, new RegExp(`action="https://api\\.example\\.test/public/forms/site/${SITE}"`));
  assert.match(out, /<input type="hidden" name="ia_altcha" value="1">/);
  assert.match(out, /<altcha-widget challenge="https:\/\/api\.example\.test\/public\/forms\/challenge\?scope=site:/);
  assert.match(out, /action="\/x"/, 'a form that is not ours is left alone');
  assert.equal(guardForms(out, { siteId: SITE, base: 'https://api.example.test' }).match(/name="ia_altcha"/g).length, 1, 'never twice');
  const files = withFormGuard(new Map([['index.html', Buffer.from(page)], ['about/index.html', Buffer.from('<html><body>no form</body></html>')]]), { siteId: SITE, base: 'https://api.example.test', widget: Buffer.from('w') });
  assert.equal(files.get(ALTCHA_WIDGET_FILE).toString(), 'w');
  assert.equal(files.get('about/index.html').toString(), '<html><body>no form</body></html>');
});

test('an expired answer alone is not spam (a slow visitor), but it counts with anything else', async () => {
  const old = await solved(KEY, Date.now() - (EXPIRES_SECONDS + 60) * 1000);
  const slow = await judge({ ia_altcha: '1', altcha: old });
  assert.equal(slow.altcha, 'expired');
  assert.equal(slow.verdict, 'clean');
  assert.ok(slow.reasons.some((r) => r.code === 'altcha_expired' && r.points < 5));
});

test('a form on the staging copy works but keeps and sends nothing; the mark can only stop a message', async () => {
  const pool = { request: () => ({ input() { return this; }, query: async () => ({ recordset: [{ site_id: SITE, tenant_id: TENANT, domain: 'x.org', site_token_raw: 'raw-token' }] }) }) };
  const seen = [];
  Object.assign(publicFormDeps, { getPool: async () => pool, submit: async (req, res) => { seen.push(req.body); res.json({ data: {} }); } });
  const form = new URLSearchParams({ name: 'Pat', email: 'pat@example.org', _page: '/contact/', ia_env: 'staging' }).toString();
  const r = await call('POST', `/public/forms/site/${SITE}`, { body: form, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), 'https://x.org/contact/?sent=1&staging=1');
  const j = await call('POST', `/public/forms/site/${SITE}`, { body: JSON.stringify({ email: 'a@b.org', ia_env: 'staging' }), headers: { 'Content-Type': 'application/json', Accept: 'application/json' } });
  assert.deepEqual(JSON.parse(j.text), { ok: true, staging: true });
  assert.equal(seen.length, 0, 'nothing reached /forms/submit');
  await call('POST', `/public/forms/site/${SITE}`, { body: JSON.stringify({ email: 'a@b.org', ia_env: 'production' }), headers: { 'Content-Type': 'application/json', Accept: 'application/json' } });
  assert.equal(seen.length, 1, 'any other value is a real message');
});
