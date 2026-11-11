/**
 * Comments off by default (11 Nov 2026). Brandon: "They shouldn't even have
 * comments on at all ... make sure our inhouse software has this flagged for
 * turning it off automatically and then make sure posts are defaulted to off
 * unless they turn them on."
 *
 *   1. provisioning: applyCommentDefaults closes WordPress's five settings,
 *      deletes the sample comment and the untouched Hello world post (never a
 *      business's own post of that name), closes anything open; every
 *      provisioning path runs it through installPluginsForTier;
 *   2. the per-site switch: PUT /arion/sites/:siteId/comments saves the row
 *      first, then sends it; a website that did not take it is said, never a
 *      green tick; GET shows the switch, the website and the log;
 *   3. posts default off: createPage sends comment_status/ping_status closed; a
 *      post's switch cannot open what the website closed (409);
 *   4. enforcement: the daily visit sends every website its switch, logs what
 *      the website had to close, and never logs a quiet day;
 *   5. the plugin transport: POST /comments-config on the site token.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import express from 'express';

import {
  allowCommentsOf, outcomeOf, enforcedOf, detailOf, pushSiteCommentsConfig,
  runCommentsConfigTick, postCommentSwitchRefusal, COMMENTS_OFF_FOR_SITE_MESSAGE,
} from '../lib/websiteBuilder/commentsConfig.js';
import { pushCommentsConfig, createPage } from '../lib/websiteBuilder/pageClient.js';
import { applyCommentDefaults, COMMENTS_CLOSED_OPTIONS, COMMENTS_OPEN_OPTIONS } from '../lib/hostingerSsh.js';
import { installPluginsForTier } from '../lib/pluginStack.js';
import { createCommentsRouter, shapeComments, publicWebsite } from '../routes/arion/comments.js';
import { __test__ as pagesInternals } from '../routes/arion/pages.js';
const { publicPageSettings } = pagesInternals;

const TENANT = '11111111-2222-3333-4444-555555555555';
const SITE = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const siteRow = (over = {}) => ({ site_id: SITE, tenant_id: TENANT, domain: 'example.test', site_token_raw: 'tok', allow_comments: false, publish_mode: null, ...over });

/* â”€â”€ a pool that records every INSERT into the log â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
function fakePool({ sites = [] } = {}) {
  const logRows = [];
  const pool = {
    logRows,
    request() {
      const inputs = {};
      const req = {
        input(name, _type, value) { inputs[name] = value; return req; },
        async query(text) {
          if (/INSERT INTO arion\.site_comments_log/.test(text)) { logRows.push({ ...inputs }); return { rowsAffected: [1] }; }
          if (/FROM arion\.site\b/.test(text)) return { recordset: sites };
          if (/FROM arion\.site_comments_log/.test(text)) return { recordset: [] };
          throw new Error(`fake pool does not know: ${text.slice(0, 80)}`);
        },
      };
      return req;
    },
  };
  return pool;
}

/* â”€â”€ 1. provisioning â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

function fakeWp({ sampleComment = true, helloWords = 'Welcome to WordPress. This is your first post. Edit or delete it, then start writing!', open = ['12', '14'], openPings = ['14', '15'], openPictures = ['30'], failOn = null } = {}) {
  const calls = [];
  const wp = async (domain, args) => {
    calls.push(args);
    if (failOn && args.startsWith(failOn)) throw Object.assign(new Error('wp-cli failed (exit 1): boom'), { stderr: 'boom' });
    if (args.startsWith('comment list')) return { stdout: sampleComment ? '1' : '' };
    if (args.startsWith('post list --post_type=post --name=')) return { stdout: '1' };
    if (args.startsWith('post get 1 --field=post_content')) return { stdout: helloWords };
    if (args.includes('--comment_status=open') && args.includes('--post_type=attachment')) return { stdout: openPictures.join(' ') };
    if (args.includes('--comment_status=open')) return { stdout: open.join(' ') };
    if (args.includes('--ping_status=open')) return { stdout: openPings.join(' ') };
    return { stdout: 'Success' };
  };
  return { wp, calls };
}

test('provisioning: the five WordPress settings closed, the plugin switch off', async () => {
  const { wp, calls } = fakeWp();
  const r = await applyCommentDefaults('example.test', { wp });
  assert.equal(r.ok, true);
  for (const [k, v] of Object.entries(COMMENTS_CLOSED_OPTIONS)) {
    assert.ok(calls.includes(`option update ${k} '${v}'`), `sets ${k} to ${v}`);
  }
  assert.deepEqual(Object.keys(COMMENTS_CLOSED_OPTIONS).sort(), ['comments_notify', 'default_comment_status', 'default_ping_status', 'default_pingback_flag', 'moderation_notify']);
  assert.equal(COMMENTS_CLOSED_OPTIONS.default_comment_status, 'closed');
  assert.ok(calls.includes("option update ia_allow_comments '0'"));
});

test('provisioning: the sample comment and the untouched Hello world post are deleted', async () => {
  const { wp, calls } = fakeWp();
  const r = await applyCommentDefaults('example.test', { wp });
  assert.ok(calls.includes("comment list --author_email='wapuu@wordpress.example' --format=ids"));
  assert.ok(calls.includes('comment delete 1 --force'));
  assert.ok(calls.includes('post delete 1 --force'));
  assert.equal(r.deletedSampleComments, 1);
  assert.equal(r.deletedSamplePost, true);
});

test('provisioning: a business\'s own post called Hello world is never deleted', async () => {
  const { wp, calls } = fakeWp({ helloWords: 'Our first week open: thank you, Springfield.' });
  const r = await applyCommentDefaults('example.test', { wp });
  assert.ok(!calls.some((c) => c.startsWith('post delete')), 'no post delete');
  assert.equal(r.deletedSamplePost, false);
});

test('provisioning: everything open to comments or pings is closed, once each', async () => {
  const { wp, calls } = fakeWp();
  const r = await applyCommentDefaults('example.test', { wp });
  const close = calls.find((c) => c.startsWith('post update '));
  assert.equal(close, 'post update 12 14 15 30 --comment_status=closed --ping_status=closed');
  assert.equal(r.closed, 4);
});

test('provisioning: a business that turned comments on gets open settings and nothing closed', async () => {
  const { wp, calls } = fakeWp();
  const r = await applyCommentDefaults('example.test', { wp, allowComments: true });
  for (const [k, v] of Object.entries(COMMENTS_OPEN_OPTIONS)) assert.ok(calls.includes(`option update ${k} '${v}'`), `sets ${k} to ${v}`);
  assert.equal(COMMENTS_OPEN_OPTIONS.default_ping_status, 'closed', 'pings stay closed');
  assert.ok(calls.includes("option update ia_allow_comments '1'"));
  assert.ok(!calls.some((c) => c.startsWith('post update ')), 'nothing closed');
  assert.equal(r.closed, 0);
});

test('provisioning: a failed line is named and the rest still run', async () => {
  const { wp, calls } = fakeWp({ failOn: 'option update comments_notify' });
  const r = await applyCommentDefaults('example.test', { wp });
  assert.equal(r.ok, false);
  assert.match(r.failed[0], /comments_notify/);
  assert.ok(calls.includes("option update moderation_notify '0'"), 'carried on');
  assert.ok(calls.some((c) => c.startsWith('post update ')), 'still closed the posts');
});

test('provisioning: no WordPress on the box still throws NO_WP_INSTALL', async () => {
  const wp = async () => { throw Object.assign(new Error('cd: no such dir'), { code: 'NO_WP_INSTALL', noWpInstall: true }); };
  await assert.rejects(applyCommentDefaults('example.test', { wp }), (e) => e.code === 'NO_WP_INSTALL');
});

test('provisioning: every install runs the comment defaults, with the business\'s switch', async () => {
  const seen = [];
  const commentDefaults = async (domain, o) => { seen.push({ domain, ...o }); return { ok: true, steps: ['x'], failed: [], closed: 2, deletedSampleComments: 1, deletedSamplePost: true }; };
  const r = await installPluginsForTier({ domain: 'example.test', tier: 'lite', onlySlugs: ['no-such-plugin'], commentDefaults });
  assert.deepEqual(seen, [{ domain: 'example.test', allowComments: false }]);
  assert.ok(r.logs.some((l) => l.slug === 'comments' && l.step === 'comments_off' && l.closed === 2));
  await installPluginsForTier({ domain: 'example.test', tier: 'lite', onlySlugs: ['no-such-plugin'], commentDefaults, allowComments: true });
  assert.equal(seen[1].allowComments, true);
});

test('provisioning: a comments failure is named in failed[] and never stops provisioning', async () => {
  const commentDefaults = async () => ({ ok: false, steps: [], failed: ['option default_comment_status=closed: boom'], closed: 0, deletedSampleComments: 0, deletedSamplePost: false });
  const r = await installPluginsForTier({ domain: 'example.test', tier: 'lite', onlySlugs: ['no-such-plugin'], commentDefaults });
  assert.ok(r.failed.some((f) => f.slug === 'comments' && /boom/.test(f.error)));
});

test('provisioning: the four paths that provision or onboard all go through installPluginsForTier, and wp-cli pages are born closed', () => {
  for (const f of ['routes/internal.js', 'routes/onboarding/submit.js', 'routes/admin/onboardExisting.js', 'lib/websiteBuilder/wordpressHost.js']) {
    assert.match(fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), /installPluginsForTier\(\{/, f);
  }
  const ssh = fs.readFileSync(new URL('../lib/hostingerSsh.js', import.meta.url), 'utf8');
  // The commands themselves (template strings), not the comment that describes one.
  const creates = ssh.match(/`post create[^\n]*/g) || [];
  const listForm = ssh.match(/'post create',\s*\n\s*`--post_type=page`,\s*\n\s*'--comment_status=closed',\s*\n\s*'--ping_status=closed',/g) || [];
  assert.equal(listForm.length, 1, 'the fallback pages are created closed');
  const inline = creates.filter((c) => c.includes('--post_type='));
  assert.ok(inline.length >= 2, `found ${inline.length} inline post creates`);
  for (const c of inline) assert.match(c, /--comment_status=closed --ping_status=closed/, c);
});

/* â”€â”€ 3. posts default off â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

test('posts default off: a page or post ARION makes is sent closed', async () => {
  let sent = null;
  const fetchImpl = async (url, init) => { sent = { url, init }; return new Response(JSON.stringify({ page_id: 5 }), { status: 201 }); };
  await createPage(siteRow(), { title: 'A post', type: 'post', sections: [] }, { fetchImpl });
  const body = JSON.parse(sent.init.body);
  assert.equal(body.comment_status, 'closed');
  assert.equal(body.ping_status, 'closed');
  assert.equal(body.status, 'draft');
});

test('posts default off: a post cannot open what the website closed', () => {
  const off = postCommentSwitchRefusal(siteRow({ allow_comments: false }), { comment_status: 'open' });
  assert.deepEqual(off, { status: 409, code: 'COMMENTS_OFF_FOR_SITE', message: COMMENTS_OFF_FOR_SITE_MESSAGE });
  assert.equal(postCommentSwitchRefusal(siteRow({ allow_comments: true }), { comment_status: 'open' }), null);
  assert.equal(postCommentSwitchRefusal(siteRow({ allow_comments: false }), { comment_status: 'closed' }), null, 'closing is always allowed');
  assert.equal(postCommentSwitchRefusal(siteRow({ allow_comments: false }), { slug: 'x' }), null);
});

test('posts default off: the settings route refuses before it writes, and maps the switch', () => {
  const src = fs.readFileSync(new URL('../routes/arion/pages.js', import.meta.url), 'utf8');
  const at = src.indexOf("router.post('/pages/:pageId/settings'");
  const block = src.slice(at, src.indexOf('router.post(', at + 10));
  assert.match(block, /payload\.comment_status = body\.allowComments \? 'open' : 'closed';/);
  assert.match(block, /typeof body\.allowComments !== 'boolean'/);
  const refuse = block.indexOf('postCommentSwitchRefusal(site, payload)');
  const write = block.indexOf('writePageSettings(site, pageId, payload)');
  assert.ok(refuse > 0 && write > 0 && refuse < write, 'the refusal comes before the write');
});

test('posts default off: the settings answer carries the post\'s switch and the website\'s', () => {
  const post = publicPageSettings({ page_id: 9, type: 'post', comments: { status: 'open', site_allows: true } });
  assert.deepEqual(post.comments, { allowed: true, siteAllows: true });
  const closed = publicPageSettings({ page_id: 9, type: 'post', comments: { status: 'closed', site_allows: false } });
  assert.deepEqual(closed.comments, { allowed: false, siteAllows: false });
  assert.equal(publicPageSettings({ page_id: 9, type: 'page', comments: { status: 'closed', site_allows: true } }).comments, null, 'not on a page');
  assert.equal(publicPageSettings({ page_id: 9, type: 'post' }).comments, null, 'not from an older plugin');
});

/* â”€â”€ 5. the plugin transport â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

test('transport: POST /comments-config with the switch, the source and the site token', async () => {
  let sent = null;
  const fetchImpl = async (url, init) => { sent = { url, init }; return new Response(JSON.stringify({ allow_comments: false, open_items: 0 }), { status: 200 }); };
  const r = await pushCommentsConfig(siteRow(), { allowComments: false, source: 'daily_check' }, { fetchImpl });
  assert.equal(r.ok, true);
  assert.match(sent.url, /\/wp-json\/intelligent-analytics\/v1\/comments-config\?/);
  assert.equal(sent.init.method, 'POST');
  assert.deepEqual(JSON.parse(sent.init.body), { allow_comments: false, source: 'daily_check' });
  assert.equal(sent.init.headers['X-Arion-Site-Token'], 'tok');
  const odd = await pushCommentsConfig(siteRow(), { allowComments: 'yes' }, { fetchImpl });
  assert.equal(odd.ok, true);
  assert.equal(JSON.parse(sent.init.body).allow_comments, false, 'anything but true is off');
});

/* â”€â”€ pure pieces â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

test('allowCommentsOf: only a real yes is yes; absent is off', () => {
  assert.equal(allowCommentsOf(siteRow({ allow_comments: true })), true);
  assert.equal(allowCommentsOf(siteRow({ allow_comments: 1 })), true);
  for (const v of [false, 0, null, undefined, 'true', 'yes', 2]) assert.equal(allowCommentsOf(siteRow({ allow_comments: v })), false, String(v));
  assert.equal(allowCommentsOf({}), false);
});

test('outcomeOf: a website that holds the other value, or still has open posts, did not take it', () => {
  assert.equal(outcomeOf({ ok: true, data: { allow_comments: false, open_items: 0 } }, false), 'ok');
  assert.equal(outcomeOf({ ok: true, data: { allow_comments: true, open_items: 0 } }, false), 'not_held');
  assert.equal(outcomeOf({ ok: true, data: { allow_comments: false, open_items: 3 } }, false), 'not_held');
  assert.equal(outcomeOf({ ok: true, data: { allow_comments: true, open_items: 3 } }, true), 'ok', 'open posts are fine while on');
  assert.equal(outcomeOf({ ok: false, error: 'not_found' }, false), 'plugin_too_old');
  assert.equal(outcomeOf({ ok: false, error: 'site_not_connected' }, false), 'site_not_connected');
  assert.equal(outcomeOf({ ok: false, error: 'timeout' }, false), 'failed');
});

test('enforcedOf / detailOf: what the website changed, in words', () => {
  const e = enforcedOf({ ok: true, data: { enforced: { settings_fixed: ['default_comment_status'], closed: 2 } } });
  assert.deepEqual(e, { changed: true, settingsFixed: ['default_comment_status'], closed: 2 });
  assert.deepEqual(enforcedOf({ ok: true, data: { enforced: { settings_fixed: [], closed: 0 } } }), { changed: false, settingsFixed: [], closed: 0 });
  assert.equal(enforcedOf({ ok: false }).changed, false);
  const d = detailOf({ source: 'daily_check', allowComments: false, outcome: 'ok', enforced: e, domain: 'example.test' });
  assert.match(d, /Comment settings put back to off: comments on new posts\./);
  assert.doesNotMatch(d, /default_comment_status|comments_notify/, 'never the option names');
  const on = detailOf({ source: 'setting', allowComments: true, outcome: 'ok', enforced: { changed: true, settingsFixed: ['default_comment_status', 'comments_notify', 'moderation_notify'], closed: 0 }, domain: 'example.test' });
  assert.match(on, /Comment settings turned on: comments on new posts, emails about new comments, emails about comments waiting\./);
  assert.match(d, /2 posts, pages or pictures closed/);
  const s = detailOf({ source: 'setting', allowComments: true, outcome: 'ok', enforced: { changed: false, settingsFixed: [], closed: 0 }, domain: 'example.test', byLabel: 'Pat Lee' });
  assert.match(s, /^Comments turned on for example\.test by Pat Lee\./);
});

/* â”€â”€ 4. enforcement â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

test('enforcement: the switch is always logged, with who', async () => {
  const pool = fakePool();
  const push = async () => ({ ok: true, data: { allow_comments: false, open_items: 0, enforced: { changed: false, settings_fixed: [], closed: 0 } } });
  const r = await pushSiteCommentsConfig(pool, siteRow(), { source: 'setting', push, byLabel: 'Pat Lee' });
  assert.equal(r.outcome, 'ok');
  assert.equal(pool.logRows.length, 1);
  assert.equal(pool.logRows[0].source, 'setting');
  assert.equal(pool.logRows[0].byLabel, 'Pat Lee');
  assert.match(pool.logRows[0].detail, /Comments turned off for example\.test by Pat Lee/);
});

test('enforcement: a quiet daily check logs nothing', async () => {
  const pool = fakePool();
  const push = async () => ({ ok: true, data: { allow_comments: false, open_items: 0, enforced: { changed: false, settings_fixed: [], closed: 0 } } });
  const r = await pushSiteCommentsConfig(pool, siteRow(), { source: 'daily_check', push, log: () => {} });
  assert.equal(r.pushed, true);
  assert.equal(pool.logRows.length, 0);
});

test('enforcement: a daily check that closed something is logged with what', async () => {
  const pool = fakePool();
  const lines = [];
  let sentSource = null;
  const push = async (_s, o) => { sentSource = o.source; return { ok: true, data: { allow_comments: false, open_items: 0, enforced: { changed: true, settings_fixed: ['default_comment_status', 'comments_notify'], closed: 1 } } }; };
  const r = await pushSiteCommentsConfig(pool, siteRow(), { source: 'daily_check', push, log: (m) => lines.push(m) });
  assert.equal(sentSource, 'daily_check');
  assert.equal(r.enforced.changed, true);
  assert.equal(pool.logRows.length, 1);
  assert.equal(pool.logRows[0].source, 'daily_check');
  assert.equal(pool.logRows[0].fixed, 'default_comment_status,comments_notify');
  assert.equal(pool.logRows[0].closed, 1);
  assert.equal(pool.logRows[0].allow, 0);
  assert.ok(lines.some((l) => /example\.test/.test(l)), 'and said in the server log');
});

test('enforcement: a website that would not take it is logged as failed; an old plugin is not an error', async () => {
  const pool = fakePool();
  const bad = await pushSiteCommentsConfig(pool, siteRow(), { source: 'daily_check', push: async () => ({ ok: false, error: 'timeout' }), log: () => {} });
  assert.equal(bad.outcome, 'failed');
  assert.equal(bad.pushed, false);
  assert.equal(pool.logRows.length, 1);
  assert.equal(pool.logRows[0].outcome, 'failed');
  const old = await pushSiteCommentsConfig(pool, siteRow(), { source: 'daily_check', push: async () => ({ ok: false, error: 'not_found' }), log: () => {} });
  assert.equal(old.outcome, 'plugin_too_old');
  assert.equal(pool.logRows.length, 1, 'not logged daily');
  const threw = await pushSiteCommentsConfig(pool, siteRow(), { source: 'daily_check', push: async () => { throw new Error('socket'); }, log: () => {} });
  assert.equal(threw.outcome, 'failed', 'a push that throws never throws out');
});

test('enforcement: the daily tick visits every connected website with its own switch', async () => {
  const sites = [
    siteRow({ site_id: 'aaaaaaaa-0000-0000-0000-000000000001', domain: 'a.test' }),
    siteRow({ site_id: 'aaaaaaaa-0000-0000-0000-000000000002', domain: 'b.test', allow_comments: true }),
    siteRow({ site_id: 'aaaaaaaa-0000-0000-0000-000000000003', domain: 'c.test' }),
    siteRow({ site_id: 'aaaaaaaa-0000-0000-0000-000000000004', domain: 'd.test' }),
  ];
  const pool = fakePool({ sites });
  const asked = [];
  const push = async (site, o) => {
    asked.push([site.domain, o.allowComments, o.source]);
    if (site.domain === 'a.test') return { ok: true, data: { allow_comments: false, open_items: 0, enforced: { changed: true, settings_fixed: ['default_comment_status'], closed: 3 } } };
    if (site.domain === 'b.test') return { ok: true, data: { allow_comments: true, open_items: 2, settings_opened: [] } };
    if (site.domain === 'c.test') return { ok: false, error: 'not_found' };
    return { ok: false, error: 'unreachable' };
  };
  const s = await runCommentsConfigTick(pool, () => {}, { push });
  assert.deepEqual(asked, [['a.test', false, 'daily_check'], ['b.test', true, 'daily_check'], ['c.test', false, 'daily_check'], ['d.test', false, 'daily_check']]);
  assert.deepEqual(s, { sites: 4, ok: 2, comments_on: 1, enforced: 1, closed: 3, settings_fixed: 1, old_plugin: 1, not_connected: 0, failed: 1 });
  assert.equal(pool.logRows.length, 2, 'a.test closed something; d.test failed');
});

test('enforcement: the daily timer route runs the comments tick on the same visit', () => {
  const src = fs.readFileSync(new URL('../routes/internal.js', import.meta.url), 'utf8');
  const at = src.indexOf("router.post('/subscription-config-tick'");
  const block = src.slice(at, src.indexOf('router.post(', at + 10));
  assert.match(block, /runCommentsConfigTick\(pool/);
  assert.match(block, /summary: \{ \.\.\.summary, comments \}/);
});

/* â”€â”€ 2. the per-site switch (the real router, the database and website stubbed) â”€â”€ */

function harness({ site = siteRow(), saveTakes = true, pushResult = null, fetchResult = null, tenantRole = 'admin' } = {}) {
  const state = { site: { ...site }, saves: [], pushes: [] };
  const deps = {
    getPool: async () => ({}),
    loadSite: async (_pool, tenantId, siteId) => (tenantId === TENANT && siteId.toLowerCase() === SITE ? { ...state.site } : null),
    saveSwitch: async (_pool, args) => {
      state.saves.push(args);
      if (!saveTakes) return { changed: false };
      const changed = !!state.site.allow_comments !== args.on;
      state.site.allow_comments = args.on;
      state.site.allow_comments_switched_by = args.byLabel;
      state.site.allow_comments_switched_at = '2026-11-11T18:00:00Z';
      return { changed };
    },
    fetchCommentsConfig: async () => fetchResult || { ok: true, data: { allow_comments: !!state.site.allow_comments, open_items: 0, plugin_version: '2.0.9', last_enforced: null } },
    pushSiteCommentsConfig: async (_pool, s, o) => {
      state.pushes.push({ allow: s.allow_comments, ...o });
      return pushResult || { pushed: true, outcome: 'ok', site: { allow_comments: !!s.allow_comments, open_items: 0, plugin_version: '2.0.9' } };
    },
    recentCommentsLog: async () => [{ source: 'setting', outcome: 'ok', allow_comments: false, settings_fixed: 'default_comment_status', closed_count: 1, detail_plain: 'Comments turned off.', by_label: 'Pat Lee', happened_at: '2026-11-11T18:00:00Z' }],
    byLabel: async () => 'Pat Lee',
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.tenant = { tenantId: TENANT }; req.tenantRole = tenantRole; req.platformUser = { userId: '99999999-8888-7777-6666-555555555555' }; next(); });
  app.use('/arion/sites/:siteId', createCommentsRouter(deps));
  return { app, state };
}

async function call(app, method, path, body) {
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  } finally {
    server.close();
  }
}

test('switch: GET shows off by default, the website, and the log', async () => {
  const { app } = harness();
  const r = await call(app, 'GET', `/arion/sites/${SITE}/comments`);
  assert.equal(r.status, 200);
  assert.equal(r.body.data.allowComments, false);
  assert.equal(r.body.data.website.reached, true);
  assert.equal(r.body.data.website.allowComments, false);
  assert.equal(r.body.data.history[0].by, 'Pat Lee');
  assert.deepEqual(r.body.data.history[0].settingsFixed, ['default_comment_status']);
});

test('switch: PUT on saves the row first, then sends it with source setting, and answers applied', async () => {
  const { app, state } = harness();
  const r = await call(app, 'PUT', `/arion/sites/${SITE}/comments`, { allowComments: true });
  assert.equal(r.status, 200);
  assert.equal(state.saves.length, 1);
  assert.deepEqual({ on: state.saves[0].on, byLabel: state.saves[0].byLabel, byUserId: state.saves[0].byUserId }, { on: true, byLabel: 'Pat Lee', byUserId: '99999999-8888-7777-6666-555555555555' });
  assert.equal(state.pushes.length, 1);
  assert.equal(state.pushes[0].source, 'setting');
  assert.equal(state.pushes[0].allow, true, 'the website is sent the SAVED value');
  assert.equal(r.body.data.allowComments, true);
  assert.equal(r.body.data.applied, true);
  assert.equal(r.body.data.changed, true);
  assert.equal(r.body.data.switchedBy, 'Pat Lee');
  assert.match(r.body.data.message, /Each post takes comments only when you switch them on for that post/);
});

test('switch: a website that did not take it is said in words, applied false, and the choice is kept', async () => {
  const { app, state } = harness({ pushResult: { pushed: false, outcome: 'plugin_too_old', error: 'not_found' } });
  const r = await call(app, 'PUT', `/arion/sites/${SITE}/comments`, { allowComments: true });
  assert.equal(r.status, 200);
  assert.equal(r.body.data.applied, false);
  assert.equal(r.body.data.allowComments, true);
  assert.match(r.body.data.message, /older version of our plugin/);
  assert.equal(state.site.allow_comments, true);
});

test('switch: a row that did not take it is a 500, never a green tick, and nothing is sent', async () => {
  const { app, state } = harness({ saveTakes: false });
  const r = await call(app, 'PUT', `/arion/sites/${SITE}/comments`, { allowComments: true });
  assert.equal(r.status, 500);
  assert.equal(r.body.error.code, 'NOT_SAVED');
  assert.equal(state.pushes.length, 0);
});

test('switch: only true or false, only the one key, only a business admin', async () => {
  const { app, state } = harness();
  assert.equal((await call(app, 'PUT', `/arion/sites/${SITE}/comments`, { allowComments: 'yes' })).status, 400);
  assert.equal((await call(app, 'PUT', `/arion/sites/${SITE}/comments`, {})).status, 400);
  const extra = await call(app, 'PUT', `/arion/sites/${SITE}/comments`, { allowComments: true, pingStatus: 'open' });
  assert.equal(extra.status, 400);
  assert.equal(extra.body.error.code, 'NOT_A_SETTING');
  assert.equal(state.saves.length, 0);
  const viewer = harness({ tenantRole: 'user' });
  assert.equal((await call(viewer.app, 'PUT', `/arion/sites/${SITE}/comments`, { allowComments: true })).status, 403);
  assert.equal(viewer.state.saves.length, 0);
  assert.equal((await call(viewer.app, 'GET', `/arion/sites/${SITE}/comments`)).status, 200, 'a user can still read it');
});

test('switch: another business\'s website, or a bad reference, is not found', async () => {
  const { app } = harness();
  assert.equal((await call(app, 'GET', '/arion/sites/bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee/comments')).status, 404);
  assert.equal((await call(app, 'GET', '/arion/sites/not-a-guid/comments')).status, 400);
});

test('switch: a static website is saved and nothing is sent (static pages never take comments)', async () => {
  const { app, state } = harness({ site: siteRow({ publish_mode: 'static' }) });
  const r = await call(app, 'PUT', `/arion/sites/${SITE}/comments`, { allowComments: false });
  assert.equal(r.status, 200);
  assert.equal(state.pushes.length, 0);
  assert.equal(r.body.data.staticSite, true);
  assert.equal(r.body.data.website, null);
  assert.equal(r.body.data.applied, true);
});

test('switch: the website\'s own problems in plain words', () => {
  assert.match(publicWebsite({ ok: false, error: 'not_found' }).problem, /older version of our plugin/);
  assert.match(publicWebsite({ ok: false, error: 'site_not_connected' }).problem, /not connected yet/);
  assert.match(publicWebsite({ ok: false, error: 'timeout' }).problem, /could not reach your website/);
  assert.equal(shapeComments({ site: siteRow(), website: null, history: [] }).allowComments, false);
});

test('switch: the router is mounted for every website, and the migration defaults the switch off', () => {
  const arion = fs.readFileSync(new URL('../routes/arion.js', import.meta.url), 'utf8');
  assert.match(arion, /import siteCommentsRouter from '\.\/arion\/comments\.js';/);
  assert.match(arion, /router\.use\('\/sites\/:siteId', siteCommentsRouter\);/);
  const mig = fs.readFileSync(new URL('../db/migrations/170_site_allow_comments.sql', import.meta.url), 'utf8');
  assert.match(mig, /ADD allow_comments BIT NOT NULL CONSTRAINT DF_site_allow_comments DEFAULT 0;/);
  assert.match(mig, /CREATE TABLE arion\.site_comments_log/);
});
