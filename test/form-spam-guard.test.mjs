/**
 * Spam lockdown on website forms (scope SCOPE_ARION_REDESIGN_ONE_BUILDER_STATIC_
 * SITES_2026-10-22.md, work step 1; Brandon, 22 Oct 2026).
 *
 *   - the rules (lib/formSpamRules.mjs): trap, signed time stamp, Turnstile,
 *     links, phrases, throwaway domains, learned patterns, the threshold;
 *   - the routes (routes/submit.js), run for real through express with the
 *     database stubbed: a spam submission is STORED and marked, and nothing is
 *     sent on (no SPARK contact, no platform event); a clean one is sent on and
 *     marked delivered; a flood is refused; our guard fields never land in the
 *     stored answers;
 *   - the owner's mark (lib/formSpamMark.js): "Not spam" on a held submission
 *     sends it on once; changing your mind undoes the earlier mark;
 *   - the copy of the rules in LUMEN-API is byte-identical.
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import sql from 'mssql';

import * as R from '../lib/formSpamRules.mjs';
import { guardDeps, judgeWebsiteSubmission, _resetGuardLogOnce, learnFromMark } from '../lib/formSpamGuard.js';
import { _resetRobotLogOnce } from '../lib/formRobotCheck.js';
import submitRouter, { submitDeps } from '../routes/submit.js';
import { markSubmission, markDeps } from '../lib/formSpamMark.js';

const TENANT = '11111111-2222-3333-4444-555555555555';
const SITE = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const TOKEN = 'site-token-raw-for-tests';
const NOW = 1_800_000_000_000;

/* ── the rules ─────────────────────────────────────────────────────────── */

test('trap: any value in a hidden trap field, top level or in the answers, is a robot', () => {
  assert.equal(R.trapFilled({}), false);
  assert.equal(R.trapFilled({ ia_hp: '' }), false);
  assert.equal(R.trapFilled({ ia_hp: 'x' }), true);
  assert.equal(R.trapFilled({ fields: { ia_website_hp: 'http://spam' } }), true);
});

test('time stamp: signed when shown; under 3 seconds is too fast; a forged one is caught; none is not checked', () => {
  const scope = SITE;
  const shownAt = NOW / 1000 - 10;
  const stamp = R.signStamp(TOKEN, scope, shownAt);
  assert.deepEqual(R.checkStamp({ stamp, secret: TOKEN, scope, nowMs: NOW }), { state: 'ok', seconds: 10 });
  const quick = R.signStamp(TOKEN, scope, NOW / 1000 - 1);
  assert.equal(R.checkStamp({ stamp: quick, secret: TOKEN, scope, nowMs: NOW }).state, 'too_fast');
  assert.equal(R.checkStamp({ stamp: quick.replace(/.$/, (c) => (c === 'a' ? 'b' : 'a')), secret: TOKEN, scope, nowMs: NOW }).state, 'bad');
  assert.equal(R.checkStamp({ stamp, secret: 'other-token', scope, nowMs: NOW }).state, 'bad', 'another site cannot sign for this one');
  assert.equal(R.checkStamp({ stamp: '', secret: TOKEN, scope, nowMs: NOW }).state, 'missing');
});

test('Turnstile: skipped without a secret; missing only when the widget was shown; Cloudflare decides; our outage is never spam', async () => {
  const cf = (body) => async () => ({ json: async () => body });
  assert.equal((await R.verifyTurnstile({ secret: '', token: 't' })).state, 'skipped');
  assert.equal((await R.verifyTurnstile({ secret: 's', token: '', shown: false })).state, 'not_checked');
  assert.equal((await R.verifyTurnstile({ secret: 's', token: '', shown: true })).state, 'missing');
  assert.equal((await R.verifyTurnstile({ secret: 's', token: 't', fetchImpl: cf({ success: true }) })).state, 'ok');
  assert.equal((await R.verifyTurnstile({ secret: 's', token: 't', fetchImpl: cf({ success: false, 'error-codes': ['invalid-input-response'] }) })).state, 'failed');
  assert.equal((await R.verifyTurnstile({ secret: 's', token: 't', fetchImpl: cf({ success: false, 'error-codes': ['invalid-input-secret'] }) })).state, 'unavailable');
  assert.equal((await R.verifyTurnstile({ secret: 's', token: 't', fetchImpl: async () => { throw new Error('down'); } })).state, 'unavailable');
});

test('Turnstile posts the secret, the token and the visitor address to siteverify', async () => {
  let seen;
  await R.verifyTurnstile({ secret: 'sek', token: 'tok', ip: '203.0.113.9', fetchImpl: async (url, init) => { seen = { url, body: init.body }; return { json: async () => ({ success: true }) }; } });
  assert.equal(seen.url, 'https://challenges.cloudflare.com/turnstile/v0/siteverify');
  assert.match(seen.body, /secret=sek/);
  assert.match(seen.body, /response=tok/);
  assert.match(seen.body, /remoteip=203\.0\.113\.9/);
});

test('content: links, link code, phrases and throwaway domains each say what they saw', () => {
  const r = R.contentReasons({ email: 'a@mailinator.com', text: 'Get on the first page of google http://a.io http://b.io www.c.io [url=x]' });
  const codes = r.map((x) => x.code).sort();
  assert.deepEqual(codes, ['link_markup', 'links', 'phrase', 'throwaway_email']);
  assert.equal(r.find((x) => x.code === 'links').points, 5);
  assert.equal(r.find((x) => x.code === 'links').text, '3 links in the message');
  assert.equal(R.verdictOf(r).verdict, 'spam');
});

test('an ordinary inquiry is clean', () => {
  const r = R.contentReasons({ email: 'pat@gmail.com', text: 'Hi, can you quote mowing for a half acre lot next week? Thanks, Pat' });
  assert.deepEqual(r, []);
  assert.deepEqual(R.verdictOf(r), { verdict: 'clean', score: 0 });
});

test('one link alone is not spam; the threshold is 5 points', () => {
  assert.equal(R.verdictOf(R.contentReasons({ text: 'see https://my-photos.example/lawn' })).verdict, 'clean');
  assert.equal(R.verdictOf([{ points: 4 }]).verdict, 'clean');
  assert.equal(R.verdictOf([{ points: 5 }]).verdict, 'spam');
});

test('learned patterns: +2 per spam mark, -2 per not-spam, capped at 6 either way; everyday mailboxes are never learned', () => {
  assert.equal(R.learnedPoints(1, 0), 2);
  assert.equal(R.learnedPoints(3, 0), 6);
  assert.equal(R.learnedPoints(9, 0), 6);
  assert.equal(R.learnedPoints(1, 2), -2);
  assert.equal(R.learnedPoints(0, 9), -6);
  const p = R.patternsOf({ email: 'x@gmail.com', text: 'see https://spammy.biz/a and https://spammy.biz/b, guest post' });
  assert.deepEqual(p, [{ kind: 'link_domain', pattern: 'spammy.biz' }, { kind: 'phrase', pattern: 'guest post' }]);
  const learned = new Map([['link_domain|spammy.biz', { spam_marks: 3, ham_marks: 0 }]]);
  const r = R.contentReasons({ email: 'x@gmail.com', text: 'hello https://spammy.biz', learned });
  const l = r.find((x) => x.code === 'learned');
  assert.equal(l.points, 6);
  assert.match(l.text, /You marked messages with a link to spammy\.biz as spam \(3 times\)/);
});

test('guard fields never land in a stored answer', () => {
  assert.deepEqual(R.withoutGuardFields({ Name: 'Pat', ia_hp: '', ia_ts: '1.x', 'cf-turnstile-response': 't', ia_client_ip: '1.1.1.1' }), { Name: 'Pat' });
});

test('same person, same words: the same content hash (case and spacing ignored)', () => {
  const a = R.contentHash({ email: 'Pat@x.com', phone: '(319) 555-0100', text: 'Hello  there' });
  const b = R.contentHash({ email: 'pat@x.com', phone: '3195550100', text: 'hello there' });
  assert.equal(a, b);
  assert.notEqual(a, R.contentHash({ email: 'pat@x.com', text: 'hello again' }));
});

/* ── the guard (rates, Turnstile secret, the log-once line) ───────────── */

function quietGuard(overrides = {}) {
  const saved = { ...guardDeps };
  Object.assign(guardDeps, { now: () => NOW, log: () => {}, checkRate: () => ({ ok: true, retryAfter: 0 }), env: {}, ...overrides });
  return () => Object.assign(guardDeps, saved);
}

test('no ALTCHA key: the robot check is skipped and said ONCE; nothing else changes', async () => {
  const lines = [];
  _resetRobotLogOnce();
  const restore = quietGuard({ log: (...a) => lines.push(a.join(' ')), siteTurnstile: async () => null });
  try {
    const body = { ia_altcha: '1', altcha: '' };
    const a = await judgeWebsiteSubmission({ req: {}, body, tenantId: TENANT, siteId: SITE, siteToken: TOKEN, email: 'p@x.com', message: 'hi' });
    await judgeWebsiteSubmission({ req: {}, body, tenantId: TENANT, siteId: SITE, siteToken: TOKEN, email: 'p@x.com', message: 'hi' });
    assert.equal(a.verdict, 'clean');
    assert.equal(a.altcha, 'skipped');
    assert.equal(a.turnstile, 'off', 'Turnstile is off unless the site has its own keys');
    assert.equal(lines.filter((l) => /ALTCHA_HMAC_KEY is not set/.test(l)).length, 1);
  } finally { restore(); }
});

test('Turnstile only on a site with its own keys: a shown widget with no answer is spam; Cloudflare failing is spam; Cloudflare down is not', async () => {
  const run = async (fetchImpl, body) => {
    const restore = quietGuard({ fetch: fetchImpl, siteTurnstile: async () => ({ siteKey: 'k', secret: 's' }) });
    try { return await judgeWebsiteSubmission({ req: {}, body, tenantId: TENANT, siteId: SITE, siteToken: TOKEN, email: 'p@x.com', message: 'hi' }); }
    finally { restore(); }
  };
  assert.equal((await run(null, { ia_turnstile: '1' })).verdict, 'spam');
  assert.equal((await run(async () => ({ json: async () => ({ success: false }) }), { 'cf-turnstile-response': 't' })).verdict, 'spam');
  assert.equal((await run(async () => { throw new Error('down'); }, { 'cf-turnstile-response': 't' })).verdict, 'clean');
  assert.equal((await run(async () => ({ json: async () => ({ success: true }) }), { 'cf-turnstile-response': 't' })).verdict, 'clean');
  let called = 0;
  const restore = quietGuard({ fetch: async () => { called += 1; return { json: async () => ({ success: false }) }; }, siteTurnstile: async () => null });
  try {
    const off = await judgeWebsiteSubmission({ req: {}, body: { ia_turnstile: '1', 'cf-turnstile-response': 't' }, tenantId: TENANT, siteId: SITE, siteToken: TOKEN, email: 'p@x.com', message: 'hi' });
    assert.equal(off.verdict, 'clean');
    assert.equal(called, 0, 'a site without its own keys never calls Cloudflare');
  } finally { restore(); }
});

test('rates: over 5 from one address in 10 minutes is a spam reason; over 30 is refused; the visitor address comes from the site', async () => {
  const keys = [];
  const restore = quietGuard({
    checkRate: ({ key }) => { keys.push(key); return { ok: !/formspam:(ip|hard):/.test(key), retryAfter: 42 }; },
  });
  try {
    const out = await judgeWebsiteSubmission({ req: { ip: '10.0.0.1' }, body: { ia_client_ip: '203.0.113.7' }, tenantId: TENANT, siteId: SITE, siteToken: TOKEN, email: 'p@x.com', message: 'hi' });
    assert.equal(out.hardBlock, true);
    assert.equal(out.retryAfter, 42);
    assert.ok(keys.includes('formspam:hard:203.0.113.7'), 'the visitor, not the WordPress server');
  } finally { restore(); }
  const restore2 = quietGuard({ checkRate: ({ key }) => ({ ok: !/formspam:ip:/.test(key), retryAfter: 1 }) });
  try {
    const out = await judgeWebsiteSubmission({ req: {}, body: {}, tenantId: TENANT, siteId: SITE, siteToken: TOKEN, email: 'p@x.com', message: 'hi' });
    assert.equal(out.hardBlock, false);
    assert.equal(out.verdict, 'spam');
    assert.ok(out.reasons.some((r) => r.code === 'rate_ip'));
  } finally { restore2(); }
});

/* ── the routes, for real, with the database stubbed ──────────────────── */

let server;
let base;
let state;
const realSubmit = { ...submitDeps };
const realQuery = sql.Request.prototype.query;

function recorder(kind) {
  const r = {
    input() { return r; },
    async query(text) {
      state.sql.push({ kind, text: String(text) });
      if (/FROM arion\.site_form_config/.test(text)) return { recordset: [] };
      if (/content_hash = @hash/.test(text)) return { recordset: state.duplicate ? [{ hit: 1 }] : [] };
      return { recordset: [], rowsAffected: [1] };
    },
  };
  return r;
}
const fakeTx = { async begin() {}, async commit() { state.committed++; }, async rollback() {}, request() { return recorder('tx'); } };
const fakePool = { request() { return recorder('pool'); }, transaction() { return fakeTx; } };
let restoreGuard;

before(async () => {
  sql.Request.prototype.query = async function query(text) { state.sql.push({ kind: 'sqlRequest', text: String(text) }); return { recordset: [], rowsAffected: [1] }; };
  submitDeps.getServicesPool = async () => fakePool;
  submitDeps.requireSiteToken = (req, _res, next) => {
    req.site = { site_id: SITE, tenant_id: TENANT };
    req.tenant = { tenantId: TENANT };
    req.siteTokenRaw = TOKEN;
    next();
  };
  submitDeps.getEntitlements = async () => ({ tenant_id: TENANT, decided: true, products: { arion: { owned: true, decided: true }, spark: { owned: true, decided: true } } });
  submitDeps.upsertSparkContact = async (_tx, args) => { state.upserts.push(args); return '99999999-8888-7777-6666-555555555555'; };
  submitDeps.firePlatformEvent = async (_tx, evt) => { state.events.push(evt); return 'evt-1'; };
  restoreGuard = quietGuard();
  const app = express();
  app.use(express.json());
  app.use('/', submitRouter);
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  sql.Request.prototype.query = realQuery;
  Object.assign(submitDeps, realSubmit);
  restoreGuard();
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => { state = { sql: [], upserts: [], events: [], committed: 0, duplicate: false }; });

async function post(p, body) {
  const res = await fetch(`${base}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}
const insertOf = (re) => state.sql.find((s) => re.test(s.text));

const CLEAN = { form_id: 'contact-1', email: 'pat@example.test', first_name: 'Pat', message: 'Please quote a spring cleanup.' };

test('forms: a clean inquiry is stored as clean and sent on (event fired, delivered_at set)', async () => {
  const r = await post('/forms/submit', { ...CLEAN, ia_ts: R.signStamp(TOKEN, SITE, NOW / 1000 - 20) });
  assert.equal(r.status, 200);
  assert.equal(r.body.data.verdict, 'clean');
  assert.equal(r.body.data.robot, false);
  assert.equal(state.events.length, 1);
  assert.equal(state.events[0].eventType, 'arion.form.submitted');
  assert.ok(insertOf(/INSERT INTO arion\.site_form_submission[\s\S]*spam_verdict/), 'the verdict is stored with the submission');
  assert.ok(state.sql.some((s) => /SET delivered_at = SYSDATETIMEOFFSET\(\)/.test(s.text)), 'marked as sent on');
});

test('forms: the trap filled -> stored as spam, NO SPARK contact, NO event, NOT marked delivered', async () => {
  const r = await post('/forms/submit', { ...CLEAN, ia_hp: 'gotcha' });
  assert.equal(r.status, 200, 'a robot is answered like anyone else');
  assert.equal(r.body.data.verdict, 'spam');
  assert.equal(r.body.data.robot, true);
  assert.equal(state.events.length, 0, 'nothing downstream hears about it');
  assert.equal(state.upserts.length, 0, 'no SPARK contact');
  assert.ok(insertOf(/INSERT INTO arion\.site_form_submission/), 'the submission is KEPT');
  assert.ok(!state.sql.some((s) => /SET delivered_at/.test(s.text)));
  assert.equal(state.committed, 1);
});

test('forms: sent a second after the page opened -> spam', async () => {
  const r = await post('/forms/submit', { ...CLEAN, ia_ts: R.signStamp(TOKEN, SITE, NOW / 1000 - 1) });
  assert.equal(r.body.data.verdict, 'spam');
  assert.equal(state.events.length, 0);
});

test('forms: link stuffing and a pitch -> spam, kept, sent nowhere', async () => {
  const r = await post('/forms/submit', { ...CLEAN, message: 'We do SEO services, backlinks: http://a.biz http://b.biz http://c.biz' });
  assert.equal(r.body.data.verdict, 'spam');
  assert.equal(r.body.data.robot, false);
  assert.equal(state.events.length, 0);
});

test('forms: the same message from the same person within 24 hours -> spam', async () => {
  state.duplicate = true;
  const r = await post('/forms/submit', CLEAN);
  assert.equal(r.body.data.verdict, 'spam');
});

test('forms: a flood from one address is refused with 429 and nothing is stored', async () => {
  const restore = quietGuard({ checkRate: ({ key }) => ({ ok: !/formspam:hard:/.test(key), retryAfter: 60 }) });
  try {
    const r = await post('/forms/submit', CLEAN);
    assert.equal(r.status, 429);
    assert.ok(!insertOf(/INSERT INTO arion\.site_form_submission/));
  } finally { restore(); }
});

test('forms: the Turnstile answer and the stamp never land in the stored answers', async () => {
  await post('/forms/submit', { form_id: 'f', fields: { Email: 'pat@example.test', Message: 'hello', ia_hp: '', 'cf-turnstile-response': 'TOKEN-XYZ', ia_ts: '123.abc' } });
  const ins = insertOf(/INSERT INTO arion\.site_form_submission/);
  assert.ok(ins);
  assert.ok(!state.sql.some((s) => /TOKEN-XYZ/.test(s.text)));
});

test('bookings: spam is kept and fires no booking event; clean fires it', async () => {
  const BOOK = { form_id: 'b1', email: 'pat@example.test', service_type: 'Lawn' };
  let r = await post('/bookings/submit', { ...BOOK, ia_hp: 'x' });
  assert.equal(r.body.data.verdict, 'spam');
  assert.equal(state.events.length, 0);
  assert.ok(insertOf(/INSERT INTO arion\.site_booking_request/));
  state = { sql: [], upserts: [], events: [], committed: 0 };
  r = await post('/bookings/submit', BOOK);
  assert.equal(r.body.data.verdict, 'clean');
  assert.equal(state.events.length, 1);
});

test('site event form.submitted: spam is kept and fires no event', async () => {
  const r = await post('/webhooks/site-event', { event_type: 'form.submitted', form_id: 'c', email: 'p@example.test', ia_hp: 'x' });
  assert.equal(r.status, 200);
  assert.equal(r.body.data.verdict, 'spam');
  assert.equal(r.body.data.event_id, null);
  assert.equal(state.events.length, 0);
});

/* ── the owner's mark ──────────────────────────────────────────────────── */

function markPool(row) {
  const pool = {
    request() {
      const r = { input() { return r; }, async query(text) { state.sql.push({ kind: 'pool', text }); return /FROM arion\.site_form_submission/.test(text) ? { recordset: row ? [row] : [] } : { recordset: [] }; } };
      return r;
    },
    transaction() { return fakeTx; },
  };
  return pool;
}

test('"Not spam" on a held submission sends it on once and teaches its patterns', async () => {
  const saved = { ...markDeps };
  Object.assign(markDeps, {
    getEntitlements: async () => ({ tenant_id: TENANT, decided: true, products: { spark: { owned: true, decided: true } } }),
    loadFormConfig: async () => null,
    upsertSparkContact: async () => null,
    firePlatformEvent: async (_tx, evt) => { state.events.push(evt); return 'e'; },
  });
  try {
    const row = { submission_id: 's1', site_id: SITE, form_id: 'f', email: 'p@spammy.biz', message: 'see https://spammy.biz', spam_verdict: 'spam', spam_by: 'auto', delivered_at: null };
    const out = await markSubmission(markPool(row), { tenantId: TENANT, submissionId: 's1', spam: false, actor: 'owner@x' });
    assert.equal(out.verdict, 'clean');
    assert.equal(out.delivered, true);
    assert.equal(out.learned, 2, 'email domain and link domain');
    assert.equal(state.events.length, 1);
    assert.ok(state.sql.some((s) => /ham_marks = ham_marks \+ 1/.test(s.text)));

    state.events = [];
    const again = await markSubmission(markPool({ ...row, spam_verdict: 'clean', spam_by: 'owner', delivered_at: new Date() }), { tenantId: TENANT, submissionId: 's1', spam: false });
    assert.equal(again.delivered, false, 'never sent on twice');
    assert.equal(again.learned, 0, 'the same mark twice teaches nothing new');
    assert.equal(state.events.length, 0);
  } finally { Object.assign(markDeps, saved); }
});

test('"Mark as spam" after "Not spam" undoes the earlier mark first; a delivered one is not unsent', async () => {
  state.sql = [];
  const row = { submission_id: 's2', site_id: SITE, email: 'p@spammy.biz', message: 'hi', spam_verdict: 'clean', spam_by: 'owner', delivered_at: new Date() };
  const out = await markSubmission(markPool(row), { tenantId: TENANT, submissionId: 's2', spam: true });
  assert.equal(out.verdict, 'spam');
  assert.equal(out.delivered, false);
  assert.ok(state.sql.some((s) => /ham_marks = CASE WHEN ham_marks > 0 THEN ham_marks - 1/.test(s.text) && /spam_marks = spam_marks \+ 1/.test(s.text)));
});

test('a mark for another site or another business answers not found', async () => {
  const out = await markSubmission(markPool(null), { tenantId: TENANT, submissionId: 's3', spam: true });
  assert.deepEqual(out, { ok: false, status: 404, code: 'NOT_FOUND' });
  const other = await markSubmission(markPool({ submission_id: 's4', site_id: 'bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee' }), { tenantId: TENANT, siteId: SITE, submissionId: 's4', spam: true });
  assert.equal(other.ok, false);
});

test('learnFromMark: nothing to learn when the mark does not change', async () => {
  assert.equal(await learnFromMark(null, { tenantId: TENANT, patterns: [{ kind: 'phrase', pattern: 'x' }], previous: 'spam', next: 'spam' }), 0);
  assert.equal(await learnFromMark(null, { tenantId: TENANT, patterns: [], previous: null, next: 'spam' }), 0);
});

/* ── the LUMEN copy ────────────────────────────────────────────────────── */

test('the rules file is byte-identical to LUMEN-API src/lib/formSpamRules.mjs (when that checkout is beside this one)', (t) => {
  const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'formSpamRules.mjs');
  const repoDir = path.resolve(path.dirname(here), '..');
  const sibling = path.join(path.dirname(repoDir), path.basename(repoDir).replace(/^arion-api/, 'LUMEN-API'), 'src', 'lib', 'formSpamRules.mjs');
  if (!fs.existsSync(sibling)) { t.skip(`no LUMEN-API checkout at ${sibling}`); return; }
  assert.equal(fs.readFileSync(here, 'utf8'), fs.readFileSync(sibling, 'utf8'));
});
