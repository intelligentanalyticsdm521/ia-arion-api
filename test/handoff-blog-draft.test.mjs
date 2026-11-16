// test/handoff-blog-draft.test.mjs - Website Studio > Posts' half of the AI hand-off door (16 Nov 2026,
// approved walks/MOCKUP_AI_HANDOFF_BATCHES_2026-11-16.html question 1): website.blog_homes and website.blog_draft
// through the product service door. A blog post is saved as a DRAFT (never published), pinned to the business,
// on the website's blog page; a repeat key answers the post already saved. MUTATION-CHECKED: the draft status.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as HD from '../lib/sitePosts/handoffDraft.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const T = '11111111-2222-4333-8444-555555555555';
const SITE = 'a1111111-2222-4333-8444-555555555555';
const LANDING = 'b1111111-2222-4333-8444-555555555555';

function fakePool({ sites = [{ site_id: SITE, domain: 'northsideplumbing.com', created_at: new Date(), blog_landing: LANDING }], seen = null } = {}) {
  const log = [];
  return {
    log,
    request() {
      const p = {};
      const r = {
        input(n, t, v) { p[n] = v; return r; },
        async query(q) {
          log.push({ q, p });
          if (/FROM arion\.site s WHERE s\.tenant_id = @t/.test(q)) return { recordset: p.t === T ? sites : [] };
          if (/SELECT TOP 1 post_id FROM arion\.site_post WHERE site_id = @siteId AND source = N'platform' AND source_ref = @ref/.test(q)) return { recordset: seen ? [{ post_id: seen }] : [] };
          throw new Error(`no handler ${q.slice(0, 80)}`);
        },
      };
      return r;
    },
  };
}

function withDeps(pool, saved) {
  HD.handoffDeps.getServicesPool = async () => pool;
  HD.handoffDeps.store = { checkPost: (await_) => ({ ...await_, slug: 'x', status: 'published', publishedAt: new Date() }), savePost: async (_p, siteId, post, opts) => { saved.push({ siteId, post, opts }); return 'C1111111-2222-4333-8444-555555555555'; } };
}

test('website.blog_homes: the business\'s websites, each with whether it has a blog page', async () => {
  withDeps(fakePool(), []);
  const out = await HD.blogHomes({ tenantId: T });
  assert.equal(out.ok, true);
  assert.deepEqual(out.data.sites, [{ siteId: SITE, name: 'northsideplumbing.com', domain: 'northsideplumbing.com', hasBlog: true }]);
});

test('website.blog_draft saves a DRAFT (never published) on the blog page, with the hand-off key as its source_ref', async () => {
  const saved = [];
  withDeps(fakePool(), saved);
  const out = await HD.blogDraft({ tenantId: T, key: 'handoff:b:abc', actor: { ownerEmail: 'dana@x.test', allowedBy: 'From ChatGPT' }, input: { siteId: SITE, title: '5 signs your water heater needs attention', text: 'Rumbling.\n\nRusty water.' } });
  assert.equal(out.ok, true, out.summary);
  assert.equal(saved[0].post.status, 'draft', 'even if a check says published, the door saves a draft');
  assert.equal(saved[0].post.publishedAt, null);
  assert.equal(saved[0].post.bodyHtml, '<p>Rumbling.</p>\n<p>Rusty water.</p>');
  assert.equal(saved[0].opts.source, 'platform');
  assert.equal(saved[0].opts.sourceRef, 'handoff:handoff:b:abc');
  assert.match(out.summary, /as a draft in Website Studio > Posts\. Nothing is published\./);
  assert.equal(out.data.postId, 'c1111111-2222-4333-8444-555555555555');
});

test('another business\'s website, no blog page, or a repeat key', async () => {
  withDeps(fakePool(), []);
  assert.equal((await HD.blogDraft({ tenantId: '99999999-2222-4333-8444-555555555555', input: { siteId: SITE, title: 't', text: 'x' } })).error, 'site_not_found');
  withDeps(fakePool({ sites: [{ site_id: SITE, domain: 'n.test', blog_landing: null }] }), []);
  const noBlog = await HD.blogDraft({ tenantId: T, input: { siteId: SITE, title: 't', text: 'x' } });
  assert.equal(noBlog.error, 'no_blog_page');
  assert.match(noBlog.summary, /Set one up in Website Studio > Posts/);
  const saved = [];
  withDeps(fakePool({ seen: 'D1111111-2222-4333-8444-555555555555' }), saved);
  const again = await HD.blogDraft({ tenantId: T, key: 'k1', input: { siteId: SITE, title: 't', text: 'x' } });
  assert.equal(again.data.postId, 'd1111111-2222-4333-8444-555555555555');
  assert.equal(saved.length, 0, 'one key, one post');
});

test('the door routes website.blog_* to it; text arrives as words and is kept as cleaned paragraphs', () => {
  const src = fs.readFileSync(path.join(ROOT, 'routes', 'internal', 'argusActions.js'), 'utf8');
  assert.match(src, /hasOwnProperty\.call\(BLOG_ACTIONS, name\)\) return send\(res, await deps\.runBlogAction\(name, b\)\)/);
  assert.equal(HD.textToHtml('## Signs\n\nOne <b>\nTwo'), '<h2>Signs</h2>\n<p>One &lt;b&gt;<br>Two</p>');
});

test('MUTATION: drop the draft line and the "never published" test goes red', async () => {
  const src = fs.readFileSync(path.join(ROOT, 'lib', 'sitePosts', 'handoffDraft.js'), 'utf8');
  assert.ok(src.includes("  post.status = 'draft';\n"));
  const broken = src.replace("  post.status = 'draft';\n", '');
  const tmp = path.join(ROOT, 'lib', 'sitePosts', `_mut_handoff_${process.pid}.mjs`);
  fs.writeFileSync(tmp, broken);
  try {
    const M = await import(`file://${tmp.replace(/\\/g, '/')}`);
    const saved = [];
    M.handoffDeps.getServicesPool = async () => fakePool();
    M.handoffDeps.store = { checkPost: (x) => ({ ...x, status: 'published' }), savePost: async (_p, s, post) => { saved.push(post); return 'e'; } };
    await M.blogDraft({ tenantId: T, input: { siteId: SITE, title: 't', text: 'x' } });
    assert.equal(saved[0].status, 'published', 'without the line a published status would get through');
  } finally { fs.unlinkSync(tmp); }
});
