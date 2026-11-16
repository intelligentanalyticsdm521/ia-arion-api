// test/form-owner-notice.test.mjs — "New message from your website" (gap G6, 16 Nov 2026): the owner of a
// business is emailed a static site's form message when nothing else tells them (no SPARK, or the form's SPARK
// switch off), only while ARION_FORM_OWNER_EMAIL is on. Never a WordPress site's form (its plugin emails), never
// spam, never one SPARK takes. The gate, the owner, the name and LUMEN's door are stubbed; the routes are the real
// ones (routes/publicForms.js -> routes/submit.js) with the database stubbed.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import sql from 'mssql';

import { whyNot, noticeWords, notifyFormOwner, inquiriesUrl, OWNER_NOTICE_OUTCOME as O, OWNER_NOTICE_TEMPLATE_KEY } from '../lib/formOwnerNotice.js';
import { GateUnavailable } from '../lib/notificationGate.js';
import publicRouter, { publicFormDeps } from '../routes/publicForms.js';
import submitRouter, { submitDeps } from '../routes/submit.js';

const ON = { ARION_FORM_OWNER_EMAIL: 'on', PORTAL_BASE_URL: 'https://portal.example', HOUSE_AGENCY_TENANT_ID: '8C9527B9-8999-4B31-A306-F3D4CCC39FBD' };
const TENANT = '11111111-2222-3333-4444-555555555555';
const SITE = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

/* ── the rule, the words ─────────────────────────────────────────────── */

test('when: switch on, a static site\'s form, clean, and SPARK did not take it; otherwise why not', () => {
  const ok = { env: ON, fromStaticSite: true, isSpam: false, capture: 'spark_not_owned' };
  assert.equal(whyNot(ok), null);
  assert.equal(whyNot({ ...ok, capture: 'form_turned_off' }), null, 'the owner turned the form off in SPARK: the email still tells them');
  assert.equal(whyNot({ ...ok, env: {} }), O.SWITCH_OFF, 'off by default');
  assert.equal(whyNot({ ...ok, env: { ARION_FORM_OWNER_EMAIL: 'off' } }), O.SWITCH_OFF);
  assert.equal(whyNot({ ...ok, fromStaticSite: false }), O.NOT_STATIC, 'a WordPress form plugin emails the owner itself');
  assert.equal(whyNot({ ...ok, isSpam: true }), O.SPAM);
  assert.equal(whyNot({ ...ok, capture: 'on' }), O.SPARK_TELLS_THEM, 'SPARK sends its own owner alert');
  assert.equal(whyNot({ ...ok, capture: 'held' }), O.SPARK_TELLS_THEM, 'held: SPARK may still take it');
});

test('the words: who, email, phone, message, the other answers one per line, the page; empty says so', () => {
  const w = noticeWords({ first_name: 'Pat', last_name: 'Lee', email: 'pat@example.test', phone: '', message: 'Driveway, 2 cars', fields: { first_name: 'Pat', email: 'pat@example.test', 'Service-Interest': 'Snow Removal', property_type: 'Residential', website: '' }, page: '/contact/', domain: 'example.test' });
  assert.deepEqual(w, { who: 'Pat Lee', email: 'pat@example.test', phone: 'not given', message: 'Driveway, 2 cars', answers: 'Service Interest: Snow Removal\nproperty type: Residential', page: '/contact/', site: 'example.test' });
  assert.equal(noticeWords({ email: 'x@y.test' }).who, 'x@y.test');
  assert.equal(noticeWords({ phone: '5155550100' }).who, '5155550100');
  assert.equal(noticeWords({}).message, 'no message');
  assert.equal(inquiriesUrl(ON), 'https://portal.example/app/services/arion_website_overview');
});

/* ── the send ────────────────────────────────────────────────────────── */

const A = { tenantId: TENANT, submissionId: 'S-1', fromStaticSite: true, isSpam: false, capture: 'spark_not_owned', message: { first_name: 'Pat', email: 'pat@example.test', message: 'Hi', page: '/contact/', domain: 'example.test' } };
const deps = (over = {}) => {
  const sent = [];
  return {
    sent,
    d: {
      canSend: async () => ({ allowed: true }), ownerEmail: async () => 'owner@business.test', businessName: async () => 'Prairie Lawn', brandKey: async () => 'ia',
      send: async (x) => { sent.push(x); return { ok: true }; }, ...over,
    },
  };
};

test('sent: the system template to the owner, as Intelligent Analytics, values escaped by LUMEN, one key per message', async () => {
  const { sent, d } = deps();
  const r = await notifyFormOwner(A, { env: ON, deps: d, log: () => {} });
  assert.deepEqual(r, { outcome: O.SENT, to: 'owner@business.test' });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].templateKey, OWNER_NOTICE_TEMPLATE_KEY);
  assert.equal(sent[0].recipientEmail, 'owner@business.test');
  assert.equal(sent[0].tenantId, ON.HOUSE_AGENCY_TENANT_ID);
  assert.equal(sent[0].context.tenant.name, 'Prairie Lawn');
  assert.equal(sent[0].context.form.who, 'Pat');
  assert.equal(sent[0].context.form.inquiries_url, 'https://portal.example/app/services/arion_website_overview');
  assert.deepEqual(sent[0].options, { escapeHtmlValues: true, correlationId: 'form_owner:s-1' });
});

test('not sent: switch off, no owner email, preference says no, the gate cannot decide (held), the door fails; never throws', async () => {
  let { sent, d } = deps();
  assert.equal((await notifyFormOwner(A, { env: {}, deps: d, log: () => {} })).outcome, O.SWITCH_OFF);
  assert.equal(sent.length, 0);
  ({ sent, d } = deps({ ownerEmail: async () => null }));
  assert.equal((await notifyFormOwner(A, { env: ON, deps: d, log: () => {} })).outcome, O.NO_RECIPIENT);
  ({ sent, d } = deps({ canSend: async () => ({ allowed: false, reason: 'opted_out' }) }));
  assert.equal((await notifyFormOwner(A, { env: ON, deps: d, log: () => {} })).outcome, O.SUPPRESSED);
  assert.equal(sent.length, 0);
  ({ sent, d } = deps({ canSend: async () => { throw new GateUnavailable('timeout'); } }));
  assert.equal((await notifyFormOwner(A, { env: ON, deps: d, log: () => {} })).outcome, O.HELD);
  assert.equal(sent.length, 0);
  ({ d } = deps({ send: async () => ({ ok: false, error: 'lumen_http_500' }) }));
  assert.equal((await notifyFormOwner(A, { env: ON, deps: d, log: () => {} })).outcome, O.SEND_FAILED);
  ({ d } = deps({ ownerEmail: async () => { throw new Error('db down'); } }));
  assert.equal((await notifyFormOwner(A, { env: ON, deps: d, log: () => {} })).outcome, O.SEND_FAILED);
  const noDoor = { ...deps().d }; delete noDoor.send;
  assert.equal((await notifyFormOwner(A, { env: ON, deps: noDoor, log: () => {} })).outcome, O.NOT_CONFIGURED, 'no LUMEN door on this host: nothing read');
});

/* ── the routes: a static form post vs the plugin's post ──────────────── */

const realSubmit = { ...submitDeps };
const realPublic = { ...publicFormDeps };
const realQuery = sql.Request.prototype.query;
let server;
let base;
let state;

function recorder() {
  const r = { input() { return r; }, async query(text) { return /FROM arion\.site WHERE site_id/.test(text) ? { recordset: [{ site_id: SITE, tenant_id: TENANT, domain: 'example.test', site_token_raw: 'tok' }] } : { recordset: [], rowsAffected: [1] }; } };
  return r;
}
const fakePool = { request: () => recorder(), transaction: () => ({ begin: async () => {}, commit: async () => {}, rollback: async () => {}, request: () => recorder() }) };
const payloadFor = (spark) => ({ tenant_id: TENANT, decided: true, products: { arion: { owned: true, tier: 'pro', decided: true }, spark: { owned: spark, tier: spark ? 'standard' : null, decided: true }, oliver: { owned: false, tier: null, decided: true } } });

before(async () => {
  sql.Request.prototype.query = async () => ({ recordset: [], rowsAffected: [1] });
  Object.assign(submitDeps, {
    getServicesPool: async () => fakePool,
    requireSiteToken: (req, _res, next) => { req.site = { site_id: SITE, tenant_id: TENANT, arion_tier: 'pro', domain: 'example.test' }; req.tenant = { tenantId: TENANT }; next(); },
    getEntitlements: async () => state.payload,
    upsertSparkContact: async () => '99999999-8888-7777-6666-555555555555',
    firePlatformEvent: async () => 'evt-1',
    loadSignupOutcome: async () => null,
    judgeWebsiteSubmission: async () => ({ verdict: state.verdict, score: 0, reasons: [], contentHash: 'a'.repeat(64), clientIp: null }),
    notifyFormOwner: (a) => { state.notices.push(a); state.done?.(); return Promise.resolve({ outcome: 'stub' }); },
  });
  Object.assign(publicFormDeps, { getPool: async () => fakePool, submit: (req, res, next) => submitRouter(req, res, next) });
  const app = express();
  app.use(express.json());
  app.use('/public/forms', publicRouter);
  app.use('/', submitRouter);
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  sql.Request.prototype.query = realQuery;
  Object.assign(submitDeps, realSubmit);
  Object.assign(publicFormDeps, realPublic);
  await new Promise((resolve) => server.close(resolve));
});
beforeEach(() => { state = { payload: payloadFor(false), verdict: 'clean', notices: [] }; });

const noticed = () => new Promise((resolve) => { if (state.notices.length) resolve(); else { state.done = resolve; setTimeout(resolve, 300); } });

test('a static site\'s form post: the stored message is handed to the owner notice, marked as from a static site, with the page', async () => {
  const res = await fetch(`${base}/public/forms/site/${SITE}`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ _form: 'contact', _page: '/contact/', first_name: 'Pat', email: 'pat@example.test', message: 'Driveway' }) });
  assert.deepEqual(await res.json(), { ok: true });
  await noticed();
  assert.equal(state.notices.length, 1);
  const n = state.notices[0];
  assert.equal(n.fromStaticSite, true);
  assert.equal(n.capture, 'spark_not_owned');
  assert.equal(n.isSpam, false);
  assert.equal(n.message.page, '/contact/');
  assert.equal(n.message.domain, 'example.test');
  assert.equal(n.message.email, 'pat@example.test');
});

test('the IA plugin\'s post (a WordPress site) is never marked static, and a browser cannot mark it with a header', async () => {
  const res = await fetch(`${base}/forms/submit`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-static-site-form': '1' }, body: JSON.stringify({ form_id: 'c', email: 'pat@example.test', staticSiteForm: true }) });
  assert.equal(res.status, 200);
  await noticed();
  assert.equal(state.notices[0].fromStaticSite, false);
});

test('end to end with the real rule: no SPARK + static = one email; SPARK owned = none; spam = none', async () => {
  const sent = [];
  const d = deps({ send: async (x) => { sent.push(x); return { ok: true }; } }).d;
  submitDeps.notifyFormOwner = (a) => notifyFormOwner(a, { env: ON, deps: d, log: () => {} }).then((r) => { state.notices.push(r); state.done?.(); return r; });
  try {
    const post = () => fetch(`${base}/public/forms/site/${SITE}`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ _form: 'contact', _page: '/', first_name: 'Pat', email: 'pat@example.test', message: 'Hi' }) });
    await post(); await noticed();
    assert.equal(sent.length, 1, 'no SPARK: the owner is emailed');
    state = { payload: payloadFor(true), verdict: 'clean', notices: [] };
    await post(); await noticed();
    assert.equal(state.notices[0].outcome, O.SPARK_TELLS_THEM);
    state = { payload: payloadFor(false), verdict: 'spam', notices: [] };
    await post(); await noticed();
    assert.equal(state.notices[0].outcome, O.SPAM);
    assert.equal(sent.length, 1, 'still one');
  } finally { submitDeps.notifyFormOwner = (a) => { state.notices.push(a); state.done?.(); return Promise.resolve({ outcome: 'stub' }); }; }
});
