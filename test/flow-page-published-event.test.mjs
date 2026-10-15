/**
 * "A page or post is published" (flow phase 3 start, phase 4 check): the IA
 * WordPress plugin reports post.published for every post type (pages too) and
 * may report page.published; routes/submit.js keeps the content change and
 * puts the event on the bus (argus.platform_events) with the record the flow
 * engine starts from: record_type 'page', record_id the change's id, and what
 * was published (post_type) so a flow can start for pages only or posts only.
 * An edit or an unpublish is kept but brings no record (no flow starts).
 *
 * Runs the REAL route with the database, the plan answer and the event writer
 * stubbed through `submitDeps` (the house way, test/site-capture-by-subscription).
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import submitRouter, { submitDeps } from '../routes/submit.js';

const TENANT = '11111111-2222-3333-4444-555555555555';
const SITE = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const CHANGE = 'cccccccc-1111-4222-8333-444444444444';

const real = { ...submitDeps };
let server;
let base;
let state;

function recorder() {
  const r = {
    input() { return r; },
    async query(text) {
      state.sql.push(String(text));
      if (/INSERT INTO arion\.site_content_change/.test(text)) return { recordset: [{ change_id: CHANGE }], rowsAffected: [1] };
      return { recordset: [], rowsAffected: [1] };
    },
  };
  return r;
}
const fakeTx = { async begin() {}, async commit() { state.committed = true; }, async rollback() {}, request: recorder };
const fakePool = { request: recorder, transaction: () => fakeTx };

before(async () => {
  submitDeps.getServicesPool = async () => fakePool;
  submitDeps.requireSiteToken = (req, _res, next) => {
    req.site = { site_id: SITE, tenant_id: TENANT, arion_tier: 'pro', domain: 'example.test' };
    req.tenant = { tenantId: TENANT };
    next();
  };
  submitDeps.getEntitlements = async () => ({
    tenant_id: TENANT, decided: true,
    products: { arion: { owned: true, tier: 'pro', decided: true }, spark: { owned: false, decided: true }, oliver: { owned: false, decided: true } },
  });
  submitDeps.firePlatformEvent = async (_tx, evt) => { state.events.push(evt); return 'evt-1'; };
  const app = express();
  app.use(express.json());
  app.use('/', submitRouter);
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  Object.assign(submitDeps, real);
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => { state = { sql: [], events: [], committed: false }; });

async function post(body) {
  const res = await fetch(`${base}/webhooks/site-event`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

test('a page going live: the bus event names the change as the record, and says it was a page', async () => {
  const r = await post({ event_type: 'post.published', post_id: 41, post_type: 'page', post_title: 'Spring cleanups', post_url: 'https://example.test/spring' });
  assert.equal(r.status, 200);
  assert.equal(state.events.length, 1);
  const e = state.events[0];
  assert.equal(e.eventType, 'arion.post.published');
  assert.equal(e.tenantId, TENANT);
  assert.equal(e.eventRefId, CHANGE, 'the engine keys the record run by the change id');
  assert.equal(e.payload.record_type, 'page');
  assert.equal(e.payload.record_id, CHANGE);
  assert.equal(e.payload.post_type, 'page');
  assert.equal(e.payload.site_id, SITE);
  assert.ok(state.committed, 'the event is written in the same transaction as the content change');
});

test("page.published without a type is a page; a post's own type is kept", async () => {
  await post({ event_type: 'page.published', post_id: 42, page_title: 'About' });
  assert.equal(state.events[0].eventType, 'arion.page.published');
  assert.equal(state.events[0].payload.post_type, 'page');
  state.events = [];
  await post({ event_type: 'post.published', post_id: 43, post_type: 'post', post_title: 'Five tips' });
  assert.equal(state.events[0].payload.post_type, 'post');
});

test('an edit or an unpublish is kept, but brings no record (no flow starts from it)', async () => {
  await post({ event_type: 'post.updated', post_id: 41, post_type: 'page' });
  await post({ event_type: 'post.unpublished', post_id: 41, post_type: 'page' });
  assert.equal(state.events.length, 2);
  for (const e of state.events) {
    assert.equal(e.payload.record_type, undefined);
    assert.equal(e.payload.record_id, undefined);
    assert.equal(e.eventRefId, null);
  }
  assert.equal(state.sql.filter((s) => /INSERT INTO arion\.site_content_change/.test(s)).length, 2, 'the change is still kept');
});
