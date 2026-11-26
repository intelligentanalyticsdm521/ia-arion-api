// test/scheduled-publish-left-out.test.mjs - a scheduled publish says which widget it left out
// (follow-up to the Portal's N-PUBLISH-DROPS-UNKNOWN-WIDGETS-SILENTLY, 26 Nov 2026).
//
// A widget type the compiler does not know draws nothing on the published page. The Portal's Publish now says so
// ("Published with a problem", the page and the widget). The scheduled publish (lib/sitePublish/scheduledPosts.js, the
// every-minute job that puts a due post on a Website Studio site) compiled the same pages and dropped the widget
// without a word. Now the claim keeps the reason (arion.site_scheduled_publish.error, the column a failed publish
// already uses), the owner is told once through the same alert gate, and the log line carries a rule name. The
// publish itself still goes ahead and the claim is still 'live'.
//
// Explicit file under test/ only: never a bare `node --test` here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { runScheduledPosts, WORDS } from '../lib/sitePublish/scheduledPosts.js';
import { compileForSchedule } from '../lib/sitePublish/serverCompile.js';

const fixture = JSON.parse(fs.readFileSync(new URL('../vendor/portal-site-publish/parity-fixture.json', import.meta.url), 'utf8'));
const SITE = { site_id: '83B9E99E-7775-451B-A3DE-F526B7517A87', tenant_id: 'FB9FA699-1A58-435D-BBE0-7D6EAD754D6B', domain: 'iagamelab.com', publish_mode: 'static', scheduled_publish: true };
const due = [{ post_id: 'P2', published_at: '2026-11-26T14:00:00.000Z' }];
const LINE = 'The page "Home" has a "not-a-real-widget" widget this version of Website Studio cannot publish, so its spot is empty on your website. Take it out in Website Studio, or tell us, then publish again.';

function jobDeps(o = {}) {
  const calls = { publish: [], finish: [], notify: [] };
  return {
    calls,
    deps: {
      ready: async () => true,
      dueSites: async () => [{ site: SITE, due }],
      claim: async () => ({ claim_id: 'C1', attempts: 1, alerted: false }),
      compile: async () => ({ files: new Map([['index.html', Buffer.from('x')]]), snapshotJson: '{"v":1}', from: 'snapshot' }),
      store: { saveSnapshot: async () => 'f'.repeat(64) },
      publishSite: async (a) => { calls.publish.push(a); return { releaseId: 'R10', version: 10, uploaded: 3 }; },
      finishClaim: async (_p, a) => { calls.finish.push(a); },
      notify: async (a) => { calls.notify.push(a); return { outcome: 'sent' }; },
      markCovered: async () => 0,
      ...o,
    },
  };
}

test('a widget left out: the site is still published and the claim stays live, but it keeps the reason and the owner is told once', async () => {
  const { calls, deps } = jobDeps({ compile: async () => ({ files: new Map([['index.html', Buffer.from('x')]]), snapshotJson: '{"v":1}', from: 'snapshot', warnings: [LINE] }) });
  const s = await runScheduledPosts({}, { now: new Date('2026-11-26T14:00:40Z'), env: {}, deps });
  assert.equal(s.published, 1, 'it still goes live');
  assert.equal(s.failed, 0);
  assert.equal(calls.publish.length, 1);
  assert.equal(calls.finish.length, 1);
  assert.equal(calls.finish[0].ok, true);
  assert.equal(calls.finish[0].releaseId, 'R10');
  assert.match(calls.finish[0].error, /Published with a problem/);
  assert.ok(calls.finish[0].error.includes('"not-a-real-widget"'), 'it names the widget');
  assert.ok(calls.finish[0].error.includes('"Home"'), 'and the page');
  assert.equal(calls.finish[0].alerted, true);
  assert.equal(calls.notify.length, 1);
  assert.equal(calls.notify[0].alerts[0].code, 'scheduled_site_publish_widget_left_out');
  assert.equal(calls.notify[0].alerts[0].message, WORDS.leftOut([LINE]));
  assert.ok(s.notes.some((n) => /Published with a problem/.test(n)), 'the pass summary carries it');
});

test('told once per moment: a claim already alerted is not alerted again', async () => {
  const again = jobDeps({
    claim: async () => ({ claim_id: 'C1', attempts: 2, alerted: true }),
    compile: async () => ({ files: new Map([['index.html', Buffer.from('x')]]), snapshotJson: '{"v":1}', from: 'snapshot', warnings: [LINE] }),
  });
  await runScheduledPosts({}, { env: {}, deps: again.deps });
  assert.equal(again.calls.notify.length, 0);
  assert.match(again.calls.finish[0].error, /Published with a problem/, 'the reason is still kept');
  assert.equal('alerted' in again.calls.finish[0], false, 'and the alert mark is left as it was');
});

test('a clean publish records exactly what it did before: no error, no alert', async () => {
  const { calls, deps } = jobDeps();
  await runScheduledPosts({}, { env: {}, deps });
  assert.deepEqual(calls.finish[0], { claimId: 'C1', ok: true, releaseId: 'R10', version: 10 });
  assert.equal(calls.notify.length, 0);
  const none = jobDeps({ compile: async () => ({ files: new Map([['index.html', Buffer.from('x')]]), snapshotJson: '{"v":1}', from: 'snapshot', warnings: [] }) });
  await runScheduledPosts({}, { env: {}, deps: none.deps });
  assert.deepEqual(none.calls.finish[0], { claimId: 'C1', ok: true, releaseId: 'R10', version: 10 });
});

test('the alert not being sent never costs the publish', async () => {
  const { calls, deps } = jobDeps({
    notify: async () => { throw new Error('gate down'); },
    compile: async () => ({ files: new Map([['index.html', Buffer.from('x')]]), snapshotJson: '{"v":1}', from: 'snapshot', warnings: [LINE] }),
  });
  const s = await runScheduledPosts({}, { env: {}, deps });
  assert.equal(s.published, 1);
  assert.equal(calls.finish[0].ok, true);
  assert.equal(calls.finish[0].alerted, false, 'so the next pass can try again');
});

/* The compile itself, with the real vendored compiler: it finds the widget the Portal's Publish now would name. */
function snapshotWith(widgets) {
  const site = JSON.parse(JSON.stringify(fixture.input.site));
  site.pages[0].sections[0].columns[0].widgets.push(...widgets);
  return { v: 1, site, kit: fixture.input.kit, brandIcon: fixture.input.brandIcon, origin: fixture.input.origin, formAction: fixture.input.formAction };
}
const compileWith = (snapshot) => compileForSchedule({
  pool: {}, site: { site_id: 'S1', tenant_id: 'T1' }, now: new Date(fixture.input.now), env: {},
  deps: {
    store: { lastLive: async () => ({ snapshot_sha256: 'a'.repeat(64), started_at: new Date().toISOString() }), loadSnapshot: async () => snapshot },
    forPublish: async () => fixture.input.posts, shopFor: async () => null, fetchImpl: async () => ({ ok: false }),
  },
});

test('compileForSchedule names the widget the compiler does not know, in the Portal\'s own words', async () => {
  const out = await compileWith(snapshotWith([{ id: 'w-zz', type: 'not-a-real-widget', content: {} }]));
  assert.equal(out.warnings.length, 1);
  assert.match(out.warnings[0], /^The page "[^"]+" has a "not-a-real-widget" widget this version of Website Studio cannot publish, so its spot is empty on your /);
  assert.ok(out.files.get('index.html'), 'the files are made all the same');
});

test('compileForSchedule: a page of widgets the compiler knows has no warnings', async () => {
  const out = await compileWith(snapshotWith([{ id: 'w-ok', type: 'heading', content: { text: 'Hi' } }]));
  assert.deepEqual(out.warnings, []);
});

test('the scheduled publish asks the same question the Publish bar does (the bundle exports the Portal\'s own functions)', () => {
  const js = fs.readFileSync(new URL('../lib/sitePublish/serverCompile.js', import.meta.url), 'utf8');
  assert.match(js, /unknownWidgets/);
  assert.match(js, /publishWarningLines/);
  const bundle = fs.readFileSync(new URL('../vendor/portal-site-publish/site-publish.mjs', import.meta.url), 'utf8');
  assert.match(bundle, /export \{[^}]*\bpublishWarningLines\b[^}]*\bunknownWidgets\b|export \{[^}]*\bunknownWidgets\b[^}]*\bpublishWarningLines\b/s);
});
