// test/subscribe-signup-spark-list.test.mjs - the two website sign-up defects of 17 Nov 2026.
//
// D-SUBSCRIBE-REDIRECT-API-HOST: a plain (no-script) post of a published form is sent back to the
//   WEBSITE's own address (its domain, its www twin, its staging target), never a bare path that the
//   browser reads on this API's host ({"error":"not_found"}), and never anywhere else (no open redirect).
// D-SUBSCRIBE-NO-SPARK-CONTACT: a newsletter sign-up (the Posts block's Subscribe bar posts a hidden
//   Tag field = the block's "SPARK list" setting) reaches a LIVE SPARK contact (a deleted contact with
//   the same email is not a match), is opted in to marketing, joins the SPARK list of that name (else
//   gets a tag of that name), and the submission row records the contact. A list or tag that will not
//   apply never costs the lead.
//
// The routes are the real ones (routes/publicForms.js -> routes/submit.js) with the database stubbed.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import sql from 'mssql';

import publicRouter, { publicFormDeps, siteOrigin, backUrl } from '../routes/publicForms.js';
import submitRouter, { submitDeps } from '../routes/submit.js';
import { guardDeps } from '../lib/formSpamGuard.js';
import { upsertSparkContact } from '../lib/sparkContactSync.js';
import { signupListOf, newsletterOutcome } from '../lib/signupList.js';
import { markSubmission, markDeps } from '../lib/formSpamMark.js';

const TENANT = '11111111-2222-3333-4444-555555555555';
const SITE = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const CONTACT_UUID = '99999999-8888-7777-6666-555555555555';

/* ── pure: where a plain post goes back to ───────────────────────────── */

test('siteOrigin: the site\'s own domain, its www twin or a staging target; never a foreign origin', () => {
  assert.equal(siteOrigin({ domain: 'intelligentanalyticsdm.com' }, {}), 'https://intelligentanalyticsdm.com');
  assert.equal(siteOrigin({ domain: 'https://x.org/' }, {}), 'https://x.org', 'a stored scheme or slash is cleaned');
  assert.equal(siteOrigin({ domain: 'x.org' }, { origin: 'https://www.x.org' }), 'https://www.x.org');
  assert.equal(siteOrigin({ domain: 'www.x.org' }, { origin: 'https://x.org' }), 'https://x.org');
  assert.equal(siteOrigin({ domain: 'x.org' }, { origin: 'https://evil.example' }), 'https://x.org', 'a foreign Origin is ignored');
  assert.equal(siteOrigin({ domain: 'x.org' }, { referer: 'https://evil.example/x.org/' }), 'https://x.org');
  assert.equal(siteOrigin({ domain: 'x.org' }, { origin: 'https://x.org.evil.example' }), 'https://x.org', 'a look-alike host is ignored');
  assert.equal(siteOrigin({ domain: 'x.org' }, { referer: 'https://staging.x.org/articles/', targets: ['https://staging.x.org/'] }), 'https://staging.x.org');
  assert.equal(siteOrigin({ domain: 'x.org' }, { origin: 'http://localhost:7071', targets: ['http://localhost:7071/__site/abc/'] }), 'http://localhost:7071/__site/abc', 'a dev stand-in keeps its folder');
  assert.equal(siteOrigin({ domain: 'javascript:alert(1)' }, {}), null);
  assert.equal(siteOrigin({ domain: '' }, { origin: 'https://evil.example' }), null);
  assert.equal(backUrl('https://x.org', '/articles/'), 'https://x.org/articles/?sent=1');
  assert.equal(backUrl('https://x.org', '//evil.example/'), 'https://x.org/?sent=1', 'the page is a path on the site, never another host');
  assert.equal(backUrl('https://x.org', '/a/', '&staging=1'), 'https://x.org/a/?sent=1&staging=1');
  assert.equal(backUrl(null, '/a/'), null);
});

test('signupListOf / newsletterOutcome: the declared list name, cleaned; only a newsletter form is owed one', () => {
  assert.equal(signupListOf({ email: 'a@b.test', Tag: 'Newsletter' }), 'Newsletter');
  assert.equal(signupListOf('{"Tag":"  Monthly   news "}'), 'Monthly news');
  assert.equal(signupListOf({ Tag: '<b>x</b>' }), 'bx/b', 'no markup');
  assert.equal(signupListOf({ Tag: 'x'.repeat(200) }).length, 80);
  assert.equal(signupListOf({}), '');
  assert.equal(signupListOf(null), '');
  assert.deepEqual(newsletterOutcome({ form_type: 'newsletter', signupList: 'Newsletter' }), { listName: 'Newsletter', optIn: true });
  assert.deepEqual(newsletterOutcome({ form_type: 'newsletter', signupList: '' }), { listName: '', optIn: true }, 'a sign-up with no list is still a marketing yes');
  assert.deepEqual(newsletterOutcome({ form_type: 'contact', signupList: 'Newsletter' }), { listName: '', optIn: false }, 'a contact form never opts anyone in');
});

/* ── upsertSparkContact: a deleted contact is not a match ────────────── */

test('upsertSparkContact: an email that only matches a DELETED contact makes a new live contact', async () => {
  const realQuery = sql.Request.prototype.query;
  const seen = [];
  sql.Request.prototype.query = async function query(text) {
    const t = String(text);
    seen.push(t);
    // The only row with this email is deleted: a lookup that does not rule deleted rows out finds it.
    if (/SELECT TOP 1 legacy_oliver_uuid FROM lumen\.contact/.test(t)) return { recordset: /is_deleted/.test(t) ? [] : [{ legacy_oliver_uuid: 'DELETED0-0000-0000-0000-000000000000' }] };
    if (/INSERT INTO lumen\.contact\b/.test(t)) return { recordset: [{ id: 501, uuid: CONTACT_UUID }] };
    return { recordset: [], rowsAffected: [1] };
  };
  try {
    const uuid = await upsertSparkContact({}, { tenantId: TENANT, email: 'pat@example.test', source: 'arion_form' });
    assert.equal(uuid, CONTACT_UUID, 'a new contact, not the deleted one');
    assert.ok(seen.some((t) => /INSERT INTO lumen\.contact\b/.test(t)));
  } finally {
    sql.Request.prototype.query = realQuery;
  }
});

/* ── the routes ──────────────────────────────────────────────────────── */

const realSubmit = { ...submitDeps };
const realPublic = { ...publicFormDeps };
const realGuard = { ...guardDeps };
const realMark = { ...markDeps };
const realQuery = sql.Request.prototype.query;
let server;
let base;
let state;

function rowFor(text) {
  if (/FROM arion\.site WHERE site_id/.test(text)) return [{ site_id: SITE, tenant_id: TENANT, domain: state.domain, site_token_raw: 'tok' }];
  if (/FROM arion\.site_publish_target/.test(text)) return state.targets.map((public_url) => ({ public_url }));
  return [];
}
function recorder() {
  const r = { input() { return r; }, async query(text) { state.sql.push({ text: String(text), params: {} }); return { recordset: rowFor(String(text)), rowsAffected: [1] }; } };
  return r;
}
const fakePool = { request: () => recorder(), transaction: () => ({ begin: async () => {}, commit: async () => { state.committed = true; }, rollback: async () => { state.rolledBack = true; }, request: () => recorder() }) };
const payload = { tenant_id: TENANT, decided: true, products: { arion: { owned: true, tier: 'pro', decided: true }, spark: { owned: true, tier: 'standard', decided: true }, oliver: { owned: false, tier: null, decided: true } } };

before(async () => {
  guardDeps.checkRate = () => ({ ok: true, retryAfter: 0 });
  // The writes made with `new sql.Request(tx)`: recorded with their inputs, answered from state.
  sql.Request.prototype.query = async function query(text) {
    const t = String(text);
    const params = Object.fromEntries(Object.entries(this.parameters || {}).map(([k, v]) => [k, v.value]));
    state.sql.push({ text: t, params });
    if (/FROM lumen\.list\b/.test(t) && /SELECT TOP 1 id/.test(t)) {
      if (state.listThrows) throw new Error('list lookup broke');
      return { recordset: state.listId ? [{ id: state.listId }] : [] };
    }
    if (/MERGE lumen\.tag/.test(t) && state.tagThrows) throw new Error('tag write broke');
    return { recordset: [], rowsAffected: [1] };
  };
  Object.assign(submitDeps, {
    getServicesPool: async () => fakePool,
    requireSiteToken: (req, _res, next) => { req.site = { site_id: SITE, tenant_id: TENANT, arion_tier: 'pro', domain: state.domain }; req.tenant = { tenantId: TENANT }; req.siteTokenRaw = 'tok'; next(); },
    getEntitlements: async () => payload,
    upsertSparkContact: async (_tx, args) => { state.upserts.push(args); return CONTACT_UUID; },
    firePlatformEvent: async () => 'evt-1',
    loadSignupOutcome: async () => null,
    judgeWebsiteSubmission: async () => ({ verdict: 'clean', score: 0, reasons: [], contentHash: 'a'.repeat(64), clientIp: null }),
    notifyFormOwner: async () => ({ outcome: 'stub' }),
  });
  Object.assign(publicFormDeps, { getPool: async () => fakePool, submit: (req, res, next) => submitRouter(req, res, next) });
  const app = express();
  app.use('/public/forms', publicRouter);
  app.use(express.json());
  app.use('/', submitRouter);
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  sql.Request.prototype.query = realQuery;
  Object.assign(submitDeps, realSubmit);
  Object.assign(publicFormDeps, realPublic);
  Object.assign(guardDeps, realGuard);
  Object.assign(markDeps, realMark);
  await new Promise((resolve) => server.close(resolve));
});
beforeEach(() => { state = { domain: 'intelligentanalyticsdm.com', targets: [], sql: [], upserts: [], listId: 28, listThrows: false, tagThrows: false, committed: false, rolledBack: false }; });

// The Posts block's Subscribe bar as published (Portal src/design/widgets/posts.ts subscribeBar, then the publish guard).
const SUBSCRIBE = { email: 'pat@example.test', _form: 'posts-4066-subscribe', _page: '/articles/', _purpose: 'newsletter', _t: '', Tag: 'Newsletter', _hp: '' };
async function postForm(fields, headers = {}) {
  const res = await fetch(`${base}/public/forms/site/${SITE}`, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(fields).toString() });
  return { status: res.status, location: res.headers.get('location'), text: await res.text() };
}
const ran = (re) => state.sql.filter((s) => re.test(s.text));

test('a plain post goes back to the page on the WEBSITE (absolute), never a path read on this API', async () => {
  const r = await postForm(SUBSCRIBE, { Origin: 'https://intelligentanalyticsdm.com' });
  assert.equal(r.status, 303);
  assert.equal(r.location, 'https://intelligentanalyticsdm.com/articles/?sent=1');
  const foreign = await postForm(SUBSCRIBE, { Origin: 'https://evil.example', Referer: 'https://evil.example/' });
  assert.equal(foreign.location, 'https://intelligentanalyticsdm.com/articles/?sent=1', 'a foreign page is never sent anywhere but the site');
  const none = await postForm(SUBSCRIBE);
  assert.match(none.location, /^https:\/\/intelligentanalyticsdm\.com\//, 'no Origin: the site domain');
  state.targets = ['https://staging.intelligentanalyticsdm.com/'];
  const staged = await postForm({ ...SUBSCRIBE, ia_env: 'staging' }, { Origin: 'https://staging.intelligentanalyticsdm.com' });
  assert.equal(staged.location, 'https://staging.intelligentanalyticsdm.com/articles/?sent=1&staging=1');
  state.domain = null;
  const nodomain = await postForm(SUBSCRIBE);
  assert.equal(nodomain.status, 200);
  assert.equal(nodomain.location, null, 'no address known: a thank-you page here, not a broken redirect');
  assert.match(nodomain.text, /Your message was sent/);
});

test('a newsletter sign-up: SPARK contact, marketing opt-in, the SPARK list named by the block, contact on the row', async () => {
  const r = await postForm(SUBSCRIBE, { Origin: 'https://intelligentanalyticsdm.com' });
  assert.equal(r.status, 303);
  assert.equal(state.upserts.length, 1, 'the SPARK contact is written');
  const lookup = ran(/SELECT TOP 1 id FROM lumen\.list/);
  assert.equal(lookup.length, 1, 'the list is looked up by name');
  assert.equal(lookup[0].params.name, 'Newsletter');
  const join = ran(/INSERT INTO lumen\.list_contact/);
  assert.equal(join.length, 1, 'joined the list');
  assert.equal(join[0].params.listId, 28);
  assert.equal(join[0].params.uuid, CONTACT_UUID);
  assert.ok(ran(/SET c\.marketing_optin = 1/).length >= 1, 'opted in');
  assert.equal(ran(/MERGE lumen\.tag/).length, 0, 'a list matched: no tag needed');
  const done = ran(/UPDATE arion\.site_form_submission/).find((s) => /contact_id/.test(s.text));
  assert.ok(done, 'the row records the contact');
  assert.equal(done.params.contactUuid, CONTACT_UUID);
  assert.ok(state.committed);
});

test('no SPARK list of that name: a tag of that name instead', async () => {
  state.listId = null;
  await postForm(SUBSCRIBE);
  assert.equal(ran(/INSERT INTO lumen\.list_contact/).length, 0);
  const tag = ran(/MERGE lumen\.tag/);
  assert.equal(tag.length, 1);
  assert.equal(tag[0].params.name, 'Newsletter');
  assert.ok(ran(/SET c\.marketing_optin = 1/).length >= 1);
});

test('a list or tag that will not apply never costs the lead', async () => {
  state.listThrows = true;
  const r = await postForm(SUBSCRIBE, { Origin: 'https://intelligentanalyticsdm.com' });
  assert.equal(r.status, 303);
  assert.equal(r.location, 'https://intelligentanalyticsdm.com/articles/?sent=1');
  assert.ok(state.committed, 'the submission is kept');
  assert.equal(state.rolledBack, false);
  state.listThrows = false; state.listId = null; state.tagThrows = true; state.committed = false;
  assert.equal((await postForm(SUBSCRIBE)).status, 303);
  assert.ok(state.committed);
});

test('a contact form carrying a Tag answer is not a sign-up: no list, no tag, no opt-in', async () => {
  await postForm({ ...SUBSCRIBE, _purpose: 'contact', _form: 'w-contact' });
  assert.equal(state.upserts.length, 1);
  assert.equal(ran(/FROM lumen\.list\b/).length, 0);
  assert.equal(ran(/MERGE lumen\.tag/).length, 0);
  assert.equal(ran(/SET c\.marketing_optin = 1/).length, 0);
});

test('"Not spam" on a held newsletter sign-up sends it to the same list', async () => {
  Object.assign(markDeps, {
    getEntitlements: async () => payload,
    upsertSparkContact: async (_tx, args) => { state.upserts.push(args); return CONTACT_UUID; },
    firePlatformEvent: async () => 'evt-1',
    loadFormConfig: async () => null,
    loadSignupOutcome: async () => null,
  });
  const held = { submission_id: 'S-1', site_id: SITE, form_id: 'posts-4066-subscribe', form_type: 'newsletter', email: 'pat@example.test', raw_fields: '{"email":"pat@example.test","Tag":"Newsletter"}', spam_verdict: 'spam', spam_by: 'auto', spam_reasons: '[]', delivered_at: null };
  const pool = { request: () => ({ input() { return this; }, query: async () => ({ recordset: [held] }) }), transaction: () => ({ begin: async () => {}, commit: async () => {}, rollback: async () => {} }) };
  const r = await markSubmission(pool, { tenantId: TENANT, submissionId: 'S-1', spam: false, actor: 'owner@x.test' });
  assert.equal(r.delivered, true);
  const join = ran(/INSERT INTO lumen\.list_contact/);
  assert.equal(join.length, 1);
  assert.equal(join[0].params.listId, 28);
});
