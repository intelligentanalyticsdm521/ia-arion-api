// test/studio-scheduled-posts.test.mjs - scheduled posts on a Website Studio site
// (D-NEWSLETTER-STUDIO-POST-WAITS-FOR-PUBLISH + D-SCHEDULED-POSTS-WORDPRESS-ONLY, 20 Nov 2026).
//
// Brandon (verbatim, the acceptance test): "the flow should be I write the newsletter, I hit approve the newsletter
// studio picks up the first available non-sent approved newsletter during it's scheduled time and then the posts also
// get scheduled. ... write all my blog posts for the month of december and then schedule them to be published."
//
//   1. GATE D PARITY: every path that writes a post to WordPress has a Website Studio branch BEFORE it (the Studio
//      migration dropped scheduled publishing because the WordPress path had no Studio equivalent). A new file that
//      calls the WordPress writer without one fails here.
//   2. A static site NEVER calls WordPress (Intelligent Analytics: static with a leftover wp_admin_url).
//   3. The approved post becomes a Studio post on the right blog page, dated its planned moment, terms matched to
//      the site's own; written ahead; never rewritten once due or once the owner changed it.
//   4. The every-minute job: due posts claim once and publish the site with "Scheduled post"; a failure leaves the
//      live site, alerts once; a running publish is not a failure; the switch and the kill switch.
//   5. The month plan's tick: a Studio post is NOT marked published until a live publish carries it.
//
// MUTATION-CHECKED (broken on purpose, red, restored):
//   publishApproved's isStudioSite branch removed              -> 2 (compose called for the static site)
//   chooseLanding always the first blog page                    -> 3 "the How-to page for a How-To post"
//   writeStudioPost rewrites a post already due                 -> 3 "never rewritten once due"
//   runScheduledPosts alerts on every failure                   -> 4 "alerts once"
//   scheduledPublisher marks a pending post published           -> 5
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as Posts from '../lib/sitePosts/store.js';
import { publishApproved } from '../lib/contentAgent/publisher.js';
import { _setPlanSchemaReady } from '../lib/contentPlan/store.js';
import { _setDraftPreviewReady } from '../lib/contentAgent/chatDraft.js';
import { chooseLanding, writeStudioPost, studioFields, STUDIO_WRITER, STUDIO_SOURCE } from '../lib/contentPlan/studioPosts.js';
import { runScheduledPosts, dueKey, NOTE, BY } from '../lib/sitePublish/scheduledPosts.js';
import { PublishError } from '../lib/sitePublish/publisher.js';
import { CompileRefused } from '../lib/sitePublish/serverCompile.js';
import { runPlanTick } from '../lib/contentPlan/scheduledPublisher.js';
import { studioWarning } from '../lib/sitePosts/newsletterPost.js';
import { checkSnapshot } from '../routes/arion/publish.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const T = '8c9527b9-8999-4b31-a306-f3d4ccc39fbd';
const OUT = 'd4444444-4444-4444-8444-444444444444';
const ITEM = 'c3333333-3333-4333-8333-333333333333';
const IA_SITE = { site_id: '64c43f2f-b4fe-40c2-b023-0f06f7d275fa', tenant_id: T, domain: 'intelligentanalyticsdm.com', wp_admin_url: 'https://intelligentanalyticsdm.com/wp-admin/', publish_mode: 'static' };
const ARTICLES = { landingId: 'aaaaaaaa-0000-4000-8000-000000000001', name: 'Articles', slug: 'articles', kind: 'blog' };
const HOWTO = { landingId: 'aaaaaaaa-0000-4000-8000-000000000002', name: 'How-to', slug: 'how-to', kind: 'blog' };
const NEWS = { landingId: 'aaaaaaaa-0000-4000-8000-000000000003', name: 'Newsletters', slug: 'intelligence-brief', kind: 'newsletter' };
const HOWTO_CAT = { termId: 'tttttttt-0000-4000-8000-000000000001', kind: 'category', name: 'How-To & Resources', slug: 'how-to-resources' };
const OPS_CAT = { termId: 'tttttttt-0000-4000-8000-000000000002', kind: 'category', name: 'Operations & Admin', slug: 'operations-admin' };
const SPARK_TAG = { termId: 'tttttttt-0000-4000-8000-000000000003', kind: 'tag', name: 'spark', slug: 'spark' };

function fakePool(answer = () => []) {
  const queries = [];
  return {
    queries,
    request() {
      const params = {};
      const req = {
        input(name, _type, value) { params[name] = value; return req; },
        async query(text) { queries.push({ text, params }); const rows = await answer(text, params); return { recordset: rows || [], rowsAffected: [Array.isArray(rows) ? rows.length : 0] }; },
      };
      return req;
    },
  };
}

const draftRow = (o = {}) => ({
  output_id: OUT, site_id: null, content_type: 'blog_post', title: 'How to set up an email drip | Intelligent Analytics', body_markdown: '## Why\nBody words.',
  body_markdown_final: null, body_html: null, meta_description: 'Set up a drip in an afternoon.', url_slug: null, review_status: 'approved',
  approved_at: new Date('2026-11-20T18:00:00Z'), published_at: null, primary_keyword: 'email drip', plan_item_id: ITEM,
  featured_image_uri: null, featured_image_alt: null, planned_at: new Date('2026-12-02T15:00:00Z'),
  website_json: JSON.stringify({ category: 'How-To and Resources', tags: ['spark', 'how-to'], slug: 'email-drip-campaign-setup' }), ...o,
});

/** An in-memory Studio site: the real checks, the store's SQL replaced. */
function studio({ posts = [], landings = [ARTICLES, HOWTO, NEWS], terms = [HOWTO_CAT, OPS_CAT, SPARK_TAG], on = true } = {}) {
  const saved = [];
  const store = {
    ...Posts,
    readAll: async () => ({ landings, posts: posts.map((p) => ({ trashed: false, termIds: [], ...p })), terms }),
    savePost: async (_pool, siteId, fields, opts) => { saved.push({ siteId, fields, opts }); return opts.postId || 'bbbbbbbb-0000-4000-8000-000000000001'; },
  };
  return { saved, deps: { store, readImage: async () => ({ buffer: Buffer.from('jpg'), contentType: 'image/jpeg' }), saveMedia: async () => {}, scheduledOn: async () => on } };
}

/* ── 1. Gate D parity ───────────────────────────────────────────────────── */

// Every file that calls the WordPress post writer itself, and the Website Studio branch it must have first.
const WORDPRESS_WRITERS = /\bcomposePostFromHtml\s*\(|\bcompose\s*\(\s*\{\s*site\b/;
const STUDIO_BRANCH = {
  'lib/contentAgent/publisher.js': /if \(isStudioSite\(site\)\) \{[\s\S]*?writeStudioPost\(/,
  'routes/arion/plugin.js': /if \(isStudioSite\(site\)\) \{[\s\S]*?return studio\(/,
};
const SCHEDULED_PATHS = {
  // the month plan's timed publisher goes through publishApproved (branch above) and leaves a Studio post pending
  'lib/contentPlan/scheduledPublisher.js': /out\?\.ok && out\.pending/,
  // the newsletter's website time goes through postToSite (branch above); the site then publishes itself
  'lib/sitePosts/newsletterPost.js': /goes_live_by_itself/,
};

function jsFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) out.push(...jsFiles(rel));
    else if (e.name.endsWith('.js')) out.push(rel);
  }
  return out;
}

test('GATE D: every path that writes a post to WordPress has a Website Studio branch before it', () => {
  const writers = [...jsFiles('lib'), ...jsFiles('routes')]
    .filter((f) => f !== 'lib/websiteBuilder/postComposer.js')
    .filter((f) => WORDPRESS_WRITERS.test(fs.readFileSync(path.join(root, f), 'utf8').replace(/\/\/.*$/gm, '')));
  assert.ok(writers.length >= 2, `found the WordPress writers: ${writers.join(', ')}`);
  for (const f of writers) {
    assert.ok(STUDIO_BRANCH[f], `${f} writes a post to WordPress with no Website Studio branch listed here: add one (a static site never goes to WordPress) and list it`);
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    const branch = src.search(STUDIO_BRANCH[f]);
    assert.ok(branch > 0, `${f}: its Website Studio branch is gone`);
    const wp = src.slice(branch).search(/\bcompose\s*\(\s*\{|composePostFromHtml\s*\(/);
    assert.ok(wp > 0, `${f}: the Website Studio branch comes BEFORE the WordPress call`);
  }
  for (const [f, re] of Object.entries(SCHEDULED_PATHS)) assert.match(fs.readFileSync(path.join(root, f), 'utf8'), re, f);
});

/* ── 2. A static site never calls WordPress ─────────────────────────────── */

test('Intelligent Analytics (static, leftover wp_admin_url): an approved post never goes to WordPress; it waits on the blog page', async () => {
  _setPlanSchemaReady(true);
  _setDraftPreviewReady(true);
  const pool = fakePool((text) => {
    if (/FROM arion\.content_agent_output o/.test(text)) return [draftRow({ planned_at: new Date('2026-12-01T15:00:00Z') })];
    if (/FROM arion\.site WHERE/.test(text)) return [IA_SITE];
    return [];
  });
  let composed = false;
  let wrote = null;
  const out = await publishApproved({
    pool, tenantId: T, outputId: OUT, status: 'publish', env: { WEBSITE_SITE_NAME: 'arion' },
    now: () => Date.parse('2026-12-01T15:00:30Z'), timeZone: async () => 'America/Chicago', guard: async () => ({ ok: true }),
    compose: async () => { composed = true; return { ok: true, postId: 1 }; },
    siteTerms: async () => { throw new Error('the WordPress terms must not be read'); },
    draftPost: async () => { throw new Error('the WordPress draft must not be read'); },
    writeStudioPost: async (_p, a) => { wrote = a; return { ok: true, sitePostId: 'SP1', postUrl: 'https://intelligentanalyticsdm.com/articles/x/', publishedAt: '2026-12-01T15:00:00.000Z', words: 'It is on your website\'s blog page.', warnings: [], scheduledPublish: true }; },
  });
  assert.equal(composed, false, 'never WordPress');
  assert.equal(wrote.site.site_id, IA_SITE.site_id);
  assert.equal(out.ok, true);
  assert.equal(out.pending, true, 'not "published" until the live site carries it');
  assert.equal(out.wordpressPostId, null);
  assert.equal(out.sitePostId, 'SP1');
});

test('a WordPress site keeps today\'s path', async () => {
  _setPlanSchemaReady(true);
  const pool = fakePool((text) => {
    if (/FROM arion\.content_agent_output o/.test(text)) return [draftRow({ plan_item_id: null, planned_at: null })];
    if (/FROM arion\.site WHERE/.test(text)) return [{ ...IA_SITE, publish_mode: null, site_token_raw: 'x' }];
    return [];
  });
  let composed = false;
  const out = await publishApproved({
    pool, tenantId: T, outputId: OUT, status: 'publish', env: { WEBSITE_SITE_NAME: 'arion' }, guard: async () => ({ ok: true }),
    compose: async () => { composed = true; return { ok: true, postId: 7, postUrl: 'https://x/y/' }; },
    writeStudioPost: async () => { throw new Error('a WordPress site never gets a Studio post'); },
  });
  assert.equal(composed, true);
  assert.equal(out.wordpressPostId, 7);
});

/* ── 3. The Studio post ─────────────────────────────────────────────────── */

test('the blog page whose posts carry the category; else the first blog page; none: null', () => {
  const posts = [{ landingId: HOWTO.landingId, termIds: [HOWTO_CAT.termId] }, { landingId: ARTICLES.landingId, termIds: [OPS_CAT.termId] }, { landingId: ARTICLES.landingId, termIds: [OPS_CAT.termId] }];
  const all = { landings: [ARTICLES, HOWTO, NEWS], posts, terms: [HOWTO_CAT, OPS_CAT] };
  assert.equal(chooseLanding(all, ['How-To & Resources']), HOWTO, 'the How-to page for a How-To post');
  assert.equal(chooseLanding(all, ['Operations & Admin']), ARTICLES);
  assert.equal(chooseLanding(all, ['Nothing']), ARTICLES, 'the first blog page');
  assert.equal(chooseLanding({ landings: [NEWS], posts: [], terms: [] }, []), null, 'a newsletter page is not a blog page');
});

test('an approved planned post is written as a scheduled Studio post: its date, address, words, search fields, the site\'s own terms', async () => {
  const { saved, deps } = studio({ posts: [{ postId: 'p0', landingId: HOWTO.landingId, termIds: [HOWTO_CAT.termId], status: 'published', publishedAt: new Date('2026-10-01T00:00:00Z') }] });
  const out = await writeStudioPost({}, { tenantId: T, site: IA_SITE, row: draftRow(), now: new Date('2026-11-20T19:00:00Z'), whenWords: () => 'Wed 2 Dec, 09:00', deps });
  assert.equal(out.ok, true);
  assert.equal(saved.length, 1);
  const { fields, opts } = saved[0];
  assert.equal(fields.landingId, HOWTO.landingId, '"How-To and Resources" is the site\'s "How-To & Resources", on the How-to page');
  assert.deepEqual(fields.categories, ['How-To & Resources']);
  assert.deepEqual(fields.tags, ['spark'], 'a tag the site does not have is left off');
  assert.ok(out.warnings.some((w) => /how-to/.test(w)), 'and said');
  assert.equal(fields.status, 'published');
  assert.equal(new Date(fields.publishedAt).toISOString(), '2026-12-02T15:00:00.000Z', 'dated its planned moment: scheduled');
  assert.equal(fields.slug, 'email-drip-campaign-setup');
  assert.equal(fields.title, 'How to set up an email drip', 'the site name comes off the title');
  assert.equal(fields.seoDescription, 'Set up a drip in an afternoon.');
  assert.equal(fields.focusKeyword, 'email drip');
  assert.match(fields.bodyHtml, /Body words/);
  assert.equal(opts.source, STUDIO_SOURCE);
  assert.equal(opts.sourceRef, OUT.toUpperCase());
  assert.equal(opts.by, STUDIO_WRITER);
  assert.equal(out.live, false);
  assert.match(out.words, /scheduled for Wed 2 Dec, 09:00: your website publishes it by itself then/);
  assert.equal(out.postUrl, 'https://intelligentanalyticsdm.com/how-to/email-drip-campaign-setup/');
});

test('written once: the same draft again changes nothing; a changed draft rewrites the same post before its date', async () => {
  const now = new Date('2026-11-20T19:00:00Z');
  const first = studio();
  await writeStudioPost({}, { tenantId: T, site: IA_SITE, row: draftRow(), now, deps: first.deps });
  const f = first.saved[0].fields;
  const existing = { postId: 'SP1', source: STUDIO_SOURCE, sourceRef: OUT.toUpperCase(), updatedBy: STUDIO_WRITER, ...f, termIds: [HOWTO_CAT.termId, SPARK_TAG.termId] };
  const again = studio({ posts: [existing] });
  const same = await writeStudioPost({}, { tenantId: T, site: IA_SITE, row: draftRow(), now, deps: again.deps });
  assert.equal(again.saved.length, 0, 'unchanged');
  assert.equal(same.sitePostId, 'SP1');
  const changed = await writeStudioPost({}, { tenantId: T, site: IA_SITE, row: draftRow({ body_html: '<p>The owner\'s edit.</p>' }), now, deps: again.deps });
  assert.equal(again.saved.length, 1);
  assert.equal(again.saved[0].opts.postId, 'SP1', 'the same post');
  assert.match(again.saved[0].fields.bodyHtml, /owner's edit|owner&#39;s edit/);
  assert.equal(changed.written, true);
});

test('never rewritten once due (it may be on the live site), nor once the owner changed it on Website > Posts', async () => {
  const base = { postId: 'SP1', source: STUDIO_SOURCE, sourceRef: OUT.toUpperCase(), landingId: HOWTO.landingId, slug: 's', title: 't', status: 'published' };
  const due = studio({ posts: [{ ...base, updatedBy: STUDIO_WRITER, publishedAt: new Date('2026-12-02T15:00:00Z') }] });
  const a = await writeStudioPost({}, { tenantId: T, site: IA_SITE, row: draftRow({ body_html: '<p>new</p>' }), now: new Date('2026-12-02T15:05:00Z'), deps: due.deps });
  assert.equal(due.saved.length, 0);
  assert.equal(a.live, true);
  const mine = studio({ posts: [{ ...base, updatedBy: 'brandon.sheriff@intelligentanalyticsdm.com', publishedAt: new Date('2026-12-02T15:00:00Z') }] });
  const b = await writeStudioPost({}, { tenantId: T, site: IA_SITE, row: draftRow({ body_html: '<p>new</p>' }), now: new Date('2026-11-21T00:00:00Z'), deps: mine.deps });
  assert.equal(mine.saved.length, 0);
  assert.equal(b.kept, true);
});

test('no blog page: refused with the way to add one, the post stays approved', async () => {
  const { deps } = studio({ landings: [NEWS] });
  const out = await writeStudioPost({}, { tenantId: T, site: IA_SITE, row: draftRow(), now: new Date('2026-11-20T19:00:00Z'), deps });
  assert.equal(out.ok, false);
  assert.equal(out.alert.code, 'no_blog_page');
  assert.match(out.alert.message, /kind Blog/);
});

test('an unplanned draft put on the website now is dated now; with Scheduled posts off it waits for Publish now', async () => {
  const { saved, deps } = studio({ on: false });
  const now = new Date('2026-11-20T19:00:00Z');
  const out = await writeStudioPost({}, { tenantId: T, site: IA_SITE, row: draftRow({ plan_item_id: null, planned_at: null }), now, deps });
  assert.equal(new Date(saved[0].fields.publishedAt).getTime(), now.getTime());
  assert.equal(out.live, true);
  assert.match(out.words, /next Publish now/);
  assert.equal(studioFields(draftRow(), { landing: ARTICLES, categories: [], tags: [], now }).publishedAt.toISOString(), '2026-12-02T15:00:00.000Z');
});

/* ── 4. The every-minute job ────────────────────────────────────────────── */

const SITE = { site_id: '83B9E99E-7775-451B-A3DE-F526B7517A87', tenant_id: 'FB9FA699-1A58-435D-BBE0-7D6EAD754D6B', domain: 'iagamelab.com', publish_mode: 'static', scheduled_publish: true };
const due = [{ post_id: 'P2', published_at: '2026-11-26T14:00:00.000Z' }, { post_id: 'P1', published_at: '2026-11-26T13:55:00.000Z' }];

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

test('the moment a site is due: its newest post and its date', () => {
  assert.equal(dueKey(due), 'P2@2026-11-26T14:00:00.000Z');
});

test('due posts publish the site once, as "Scheduled post", keeping the snapshot it was made from', async () => {
  const { calls, deps } = jobDeps();
  const s = await runScheduledPosts({}, { now: new Date('2026-11-26T14:00:40Z'), env: {}, deps });
  assert.equal(s.published, 1);
  assert.equal(calls.publish.length, 1);
  assert.equal(calls.publish[0].note, NOTE);
  assert.equal(calls.publish[0].by, BY);
  assert.equal(calls.publish[0].env, 'production');
  assert.equal(calls.publish[0].snapshotSha, 'f'.repeat(64));
  assert.deepEqual(calls.finish[0], { claimId: 'C1', ok: true, releaseId: 'R10', version: 10 });
  const again = jobDeps({ claim: async () => null });
  const s2 = await runScheduledPosts({}, { env: {}, deps: again.deps });
  assert.equal(again.calls.publish.length, 0, 'claimed already: nothing');
  assert.equal(s2.skipped, 1);
});

test('a failure leaves the live site, keeps the reason and alerts once', async () => {
  const fail = jobDeps({ compile: async () => { throw new CompileRefused('Your website has changes you have not published yet.', 'DESIGN_CHANGED'); } });
  const s = await runScheduledPosts({}, { env: {}, deps: fail.deps });
  assert.equal(s.failed, 1);
  assert.equal(fail.calls.publish.length, 0);
  assert.equal(fail.calls.notify.length, 1);
  assert.match(fail.calls.notify[0].alerts[0].message, /your website is as it was/);
  assert.equal(fail.calls.finish[0].ok, false);
  assert.equal(fail.calls.finish[0].alerted, true);
  const second = jobDeps({ claim: async () => ({ claim_id: 'C1', attempts: 2, alerted: true }), publishSite: async () => { throw new PublishError('The website could not be published: timeout', 'PUBLISH_FAILED', 502); } });
  await runScheduledPosts({}, { env: {}, deps: second.deps });
  assert.equal(second.calls.notify.length, 0, 'alerts once');
});

test('a publish already running is not a failure: no alert, tried next minute', async () => {
  const pool = fakePool(() => []);
  const busy = jobDeps({ publishSite: async () => { throw new PublishError('A publish of this website is already running.', 'BUSY', 409); } });
  const s = await runScheduledPosts(pool, { env: {}, deps: busy.deps });
  assert.equal(s.failed, 0);
  assert.equal(s.skipped, 1);
  assert.equal(busy.calls.notify.length, 0);
});

test('the kill switch and the missing migration publish nothing', async () => {
  const off = jobDeps();
  assert.equal((await runScheduledPosts({}, { env: { SCHEDULED_SITE_PUBLISH_DISABLED: 'true' }, deps: off.deps })).published, 0);
  const noMig = jobDeps({ ready: async () => false });
  assert.equal((await runScheduledPosts({}, { env: {}, deps: noMig.deps })).published, 0);
  assert.equal(off.calls.publish.length + noMig.calls.publish.length, 0);
});

test('only switched-on Website Studio sites, posts live now and newer than the last publish (less 2 minutes)', async () => {
  const src = fs.readFileSync(path.join(root, 'lib/sitePublish/scheduledPosts.js'), 'utf8');
  const q = src.slice(src.indexOf('export async function dueSites'), src.indexOf('/** The moment a site'));
  for (const re of [/s\.scheduled_publish = 1/, /s\.publish_mode = N'static'/, /p\.status = N'published'/, /p\.trashed_at IS NULL/, /p\.published_at <= @now/, /p\.published_at > DATEADD\(MINUTE, -@margin, lr\.started_at\)/, /r\.env = N'production'/]) assert.match(q, re);
});

/* ── 5. The month plan's tick ───────────────────────────────────────────── */

test('the plan tick: a post on a Website Studio site is not marked published until a live publish carries it', async () => {
  _setPlanSchemaReady(true);
  const pool = fakePool((text) => (/content_plan_item/.test(text) && /UPDATE/.test(text) ? [] : []));
  const marked = [];
  const s = await runPlanTick(pool, {
    now: new Date('2026-12-02T15:00:30Z'), env: {},
    deps: {
      dueBlogPosts: async () => [{ item_id: ITEM, tenant_id: T, output_id: OUT, planned_at: new Date('2026-12-02T15:00:00Z'), error: null }],
      publish: async () => ({ ok: true, pending: true, sitePostId: 'SP1' }),
      resume: async () => [],
      syncStudio: async () => ({ written: 3, notes: [] }),
      notify: async () => { throw new Error('no alert'); },
    },
  });
  assert.equal(s.onStudio, 1);
  assert.equal(s.published, 0);
  assert.equal(s.aheadWritten, 3, 'the month written ahead');
  assert.ok(!pool.queries.some((q) => /SET published_at = SYSDATETIMEOFFSET\(\), wordpress_post_id/.test(q.text)), 'markPublished not called');
  void marked;
});

/* ── the words and the snapshot door ────────────────────────────────────── */

test('the newsletter post says when it reaches the live website', () => {
  assert.match(studioWarning({ status: 'published', scheduled: true }), /publishes it by itself in a minute or two/);
  assert.match(studioWarning({ status: 'published' }), /next Publish in Website Studio/);
});

test('Publish now\'s snapshot: production only, a Website Studio design, no more than 8 MB', () => {
  const site = { schema: 'ia-design-site', pages: [{ id: 'home' }] };
  const ok = JSON.parse(checkSnapshot({ v: 1, site, kit: { colours: {} }, brandIcon: null, origin: 'https://x.org', formAction: null, extra: 'dropped' }, 'production'));
  assert.deepEqual(Object.keys(ok), ['v', 'site', 'kit', 'brandIcon', 'origin', 'formAction', 'published']); // published: Pages draft + Publish, 9 Dec 2026
  assert.equal(checkSnapshot({ v: 1, site }, 'staging'), null);
  assert.equal(checkSnapshot({ v: 1, site: { schema: 'other', pages: [] } }, 'production'), null);
  assert.equal(checkSnapshot({ v: 1, site, origin: 'javascript:alert(1)' }, 'production') && JSON.parse(checkSnapshot({ v: 1, site, origin: 'javascript:alert(1)' }, 'production')).origin, null);
  assert.equal(checkSnapshot({ v: 1, site: { ...site, big: 'x'.repeat(8 * 1024 * 1024) } }, 'production'), null);
});
