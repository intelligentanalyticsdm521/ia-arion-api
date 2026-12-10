// test/draft-preview-captions.test.mjs - every draft previews as it will look,
// and the owner edits it before approving (27 Oct 2026,
// SCOPE_DRAFT_PREVIEW_AND_BUILDER_EDIT): a caption per channel for a social
// post, the Needs-you row's preview fields, the owner's edit (PATCH), the
// approval keeping captions and the post-editor HTML, the hand-off's
// per_platform_body, the blog preview on the website and the publisher
// publishing the preview's own draft post.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import { draftSchema, buildSystemPrefix, revisionLines } from '../lib/contentAgent/drafting.js';
import {
  extrasOf, saveDraftExtras, cleanCaptions, parseCaptions, articleHtmlOf, _setChatDraftReady, _setDraftPreviewReady,
} from '../lib/contentAgent/chatDraft.js';
import { reviseDraft } from '../lib/contentAgent/revise.js';
import { normaliseContentRow, fetchContent, draftChannels } from '../lib/agents/activity.js';
import { readOwnerEdit, saveOwnerEdit, OWNER_EDIT_WORDS } from '../lib/contentAgent/ownerEdit.js';
import { makeContentAgentEditRouter } from '../routes/arion/contentAgentEdit.js';
import { approveOutput, DecisionRefused } from '../lib/contentAgent/decisions.js';
import { handoffSocial, perPlatformBody } from '../lib/contentAgent/socialHandoff.js';
import { previewBlogDraft, failureCode, PREVIEW_WORDS, previewImageUrl } from '../lib/contentAgent/blogPreview.js';
import { makeContentPlanRouter } from '../routes/arion/contentPlan.js';
import { publishApproved, draftPostState } from '../lib/contentAgent/publisher.js';
import { _setPlanSchemaReady } from '../lib/contentPlan/store.js';
import { STARTERS } from './helpers/team-job-fakes.mjs';

const T = 'a1111111-1111-4111-8111-111111111111';
const OUT = 'd4444444-4444-4444-8444-444444444444';
const ENV = { CONTENT_IMAGE_LINK_KEY: 'k'.repeat(32), ARION_PUBLIC_BASE_URL: 'https://arion.example' };

function fakePool(answer = () => []) {
  const queries = [];
  return {
    queries,
    request() {
      const params = {};
      const req = {
        input(name, _type, value) { params[name] = value; return req; },
        async query(text) {
          queries.push({ text, params });
          const rows = await answer(text, params);
          return { recordset: rows || [], rowsAffected: [Array.isArray(rows) ? rows.length : 0] };
        },
      };
      return req;
    },
  };
}

async function withApp(router, fn) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.tenant = { tenantId: T }; next(); });
  app.use('/arion', router);
  const server = app.listen(0);
  try { await fn(`http://127.0.0.1:${server.address().port}/arion`); } finally { server.close(); }
}

/* ── 1. the agent writes a caption per channel ─────────────────────────── */

test('a social draft is asked for a caption per channel, with the defaults when the playbook says nothing', () => {
  for (const type of ['social_post', 'social_carousel']) {
    const s = draftSchema(type);
    for (const k of ['caption_facebook', 'caption_instagram', 'caption_linkedin']) {
      assert.ok(s.required.includes(k), `${type}: ${k}`);
      assert.deepEqual(s.properties[k], { type: 'string' });
    }
  }
  assert.ok(!Object.keys(draftSchema('blog_post').properties).some((k) => k.startsWith('caption_')), 'a blog post has no captions');
  const prompt = buildSystemPrefix({ contentType: 'social_post' });
  assert.match(prompt, /"caption_facebook": string, "caption_instagram": string, "caption_linkedin": string/);
  // IDA voice phase 1 (10 Dec 2026, design sections 11-13): Facebook and Instagram captions are one sentence under 20
  // words; LinkedIn is the longer post (1,300-2,500 characters); never a link (it goes in first_comment).
  assert.match(prompt, /Facebook and Instagram captions are one sentence under 20\s+words, the point first/);
  assert.match(prompt, /LinkedIn is the\s+longer post: a one-line hook, then short paragraphs, about 1,300-2,500 characters/);
  assert.match(prompt, /No link in any\s+caption/);
  assert.match(prompt, /"first_comment": string/);
  assert.doesNotMatch(prompt, /Instagram is a hook line, a short body/);
  assert.doesNotMatch(prompt, /1-3 short paragraphs/);
  assert.match(prompt, /body_markdown stays\s+the default lines/);
  assert.doesNotMatch(buildSystemPrefix({ contentType: 'blog_post' }), /caption_/);
});

test('the extras keep the captions: plain text, the three channels, only the non-empty ones', async () => {
  const x = extrasOf({ caption_facebook: '**Spring** is here.', caption_instagram: '', caption_linkedin: 'We plan ahead.\n\n#planning', caption_x: 'no' }, { contentType: 'social_post' });
  assert.deepEqual(x.captions, { facebook: 'Spring is here.', linkedin: 'We plan ahead.\n\n#planning' });
  assert.equal(extrasOf({ caption_facebook: 'x' }, { contentType: 'blog_post' }).captions, null);
  assert.equal(cleanCaptions({ facebook: '  ', instagram: null }), null);
  assert.deepEqual(parseCaptions('{"instagram":"Hi #a"}'), { instagram: 'Hi #a' });
  assert.equal(parseCaptions('not json'), null);

  _setChatDraftReady(true);
  _setDraftPreviewReady(true);
  const pool = fakePool();
  assert.equal(await saveDraftExtras(pool, { tenantId: T, outputId: OUT, extras: { ...x, questions: [], publishAt: null, website: null } }), true);
  const cap = pool.queries.find((q) => /SET captions_json = @cap/.test(q.text));
  assert.ok(cap, 'captions_json is written');
  assert.deepEqual(JSON.parse(cap.params.cap), x.captions);
  assert.match(cap.text, /WHERE tenant_id = @t AND output_id = @o/);

  const none = fakePool();
  await saveDraftExtras(none, { tenantId: T, outputId: OUT, extras: { questions: [], publishAt: null, website: null, captions: null } });
  assert.equal(none.queries.some((q) => /captions_json/.test(q.text)), false, 'no new captions: the old ones stay');

  _setDraftPreviewReady(false);
  const before = fakePool();
  await saveDraftExtras(before, { tenantId: T, outputId: OUT, extras: { ...x, questions: [], publishAt: null, website: null } });
  assert.equal(before.queries.some((q) => /captions_json =/.test(q.text)), false, 'before migration 103 nothing reads or writes captions');
});

const SOCIAL_ROW = {
  output_id: OUT, content_type: 'social_post', review_status: 'pending', approved_at: null, published_at: null,
  scheduled_social_post_id: null, primary_keyword: 'spring clean-up', keyword_intent: null, title: 'Spring', body_markdown: 'Default caption',
  body_markdown_final: null, meta_description: 'm', url_slug: 's', job_key: 'arion.social', owner_questions_json: null, publish_at: null,
  website_json: null, captions_json: '{"facebook":"Old FB","instagram":"Old IG #spring"}', body_html: null,
};
const REVISE_DEPS = {
  env: {},
  briefFor: async () => ({ ok: true, brief: { version: 1, fields: { services: { set: true, value: ['Analytics'] } } } }),
  jobsOn: async () => ({ ok: true, on: new Map([[T.toUpperCase(), new Map([['arion.social', { playbook: { version: 2, def: STARTERS['arion.social'] } }]])]]) }),
  loadLayers: async () => ({ knowledge: { ok: true }, timeZone: 'America/Chicago', covered: [], sitePosts: [] }),
};
const unitWith = (extra = {}) => ({
  draft: { title: 'Spring', body_markdown: 'New default', meta_description: 'm', url_slug: 's', cover_image_prompt: 'p', confidence_note: 'n',
    questions_for_owner: [], publish_at_local: '', website_category: '', website_tags: [], caption_facebook: '', caption_instagram: '', caption_linkedin: '', ...extra },
  guardrails: { escalate: false, failures: [] }, audit: { credits_charged: 1 },
});

test('a change in the chat sees the captions as they stand, keeps them when it writes none, updates them when it does', async () => {
  _setChatDraftReady(true);
  _setDraftPreviewReady(true);
  const run = async (unit) => {
    const pool = fakePool((text) => (/SELECT output_id/.test(text) && /FROM arion\.content_agent_output WHERE/.test(text) ? [SOCIAL_ROW] : []));
    let asked;
    const out = await reviseDraft({
      pool, tenantId: T, outputId: OUT, instruction: 'Shorter.',
      deps: { ...REVISE_DEPS, draftContentUnit: async (a) => { asked = a; return unit; } },
    });
    return { pool, out, asked };
  };
  const kept = await run(unitWith());
  assert.equal(kept.out.ok, true, kept.out.message);
  assert.deepEqual(kept.asked.revision.current.captions, { facebook: 'Old FB', instagram: 'Old IG #spring' });
  assert.match(revisionLines(kept.asked.revision).join('\n'), /THE CAPTIONS PER CHANNEL AS THEY STAND[\s\S]*FACEBOOK: Old FB[\s\S]*INSTAGRAM: Old IG #spring/);
  assert.equal(kept.pool.queries.some((q) => /SET captions_json = @cap/.test(q.text)), false, 'none written: the old ones stay');
  assert.deepEqual(kept.out.preview.captions, { facebook: 'Old FB', instagram: 'Old IG #spring' });
  const upd = kept.pool.queries.find((q) => /UPDATE arion\.content_agent_output\s+SET title = @title/.test(q.text));
  assert.match(upd.text, /body_markdown_final = NULL, body_html = NULL/, 'the rewrite replaces an older owner edit');

  const changed = await run(unitWith({ caption_facebook: 'New FB', caption_linkedin: 'New LI' }));
  const cap = changed.pool.queries.find((q) => /SET captions_json = @cap/.test(q.text));
  assert.deepEqual(JSON.parse(cap.params.cap), { facebook: 'New FB', linkedin: 'New LI' });
});

/* ── 2. the Needs-you row says what the draft previews as ──────────────── */

test('the Needs-you row: captions, channels, article HTML, title, picture, business name and the preview address', () => {
  const social = normaliseContentRow({
    ...SOCIAL_ROW, plan_item_id: null, featured_image_uri: 'content-agent/x/featured.jpg', created_at: new Date(),
  }, { businessName: 'Acme Lawn', roleChannels: ['Instagram', 'linkedin', 'fax'], env: ENV });
  const d = social.detail;
  assert.deepEqual(d.captions, { facebook: 'Old FB', instagram: 'Old IG #spring' });
  assert.deepEqual(d.channels, ['instagram', 'linkedin'], "no plan row: the role's channels");
  assert.equal(d.body_html, null);
  assert.equal(d.title, 'Spring');
  assert.equal(d.business_name, 'Acme Lawn');
  assert.equal(d.preview_path, null, 'only a blog post previews on the website');
  assert.match(d.featured_image_url, /^https:\/\/arion\.example\/public\/content-image\/d4444444-4444-4444-8444-444444444444\/[0-9a-f]{32}\.jpg$/);

  assert.deepEqual(draftChannels({ content_type: 'social_post', plan_channels_json: '["facebook","website"]' }, ['linkedin']), ['facebook'], 'the plan row first');
  assert.equal(draftChannels({ content_type: 'social_post' }, null), null, 'neither: every connected account');

  const blog = normaliseContentRow({
    output_id: OUT, content_type: 'blog_post', review_status: 'pending', title: 'Winter prep', body_markdown: '# Winter prep\n## Why\nBody text',
    body_markdown_final: null, created_at: new Date(),
  }, { env: {} });
  assert.equal(blog.detail.body_html, '<h2>Why</h2>\n<p>Body text</p>', 'markdown as the publisher converts it, no second H1');
  assert.equal(blog.detail.preview_path, `/arion/content-plan/output/${OUT}/preview`);
  assert.deepEqual(blog.detail.channels, ['website']);
  assert.equal(blog.detail.captions, null);
  assert.equal(blog.detail.featured_image_url, null);
  const edited = normaliseContentRow({ output_id: OUT, content_type: 'blog_post', review_status: 'pending', title: 'W', body_markdown: 'x', body_html: '<p>Owner words</p>', created_at: new Date() });
  assert.equal(edited.detail.body_html, '<p>Owner words</p>', "the owner's post-editor edit is what previews");
  assert.equal(articleHtmlOf({ body_markdown: 'a', body_markdown_final: 'b' }), '<p>b</p>');
});

test('the activity read selects the preview columns with migration 103 and reads the name and the role\'s channels once', async () => {
  const pool = fakePool((text) => (/FROM arion\.content_agent_output/.test(text) ? [{ ...SOCIAL_ROW, created_at: new Date() }, { ...SOCIAL_ROW, output_id: 'e5555555-5555-4555-8555-555555555555', created_at: new Date() }] : []));
  let briefs = 0;
  let knowledge = 0;
  const rows = await fetchContent(pool, T, {
    outputId: OUT,
    deps: {
      planSchemaReady: async () => false, draftPreviewReady: async () => true,
      briefFor: async () => { briefs += 1; return { ok: true, brief: { borrowed: { businessName: 'Acme Lawn' }, fields: {} } }; },
      knowledgeFor: async (_t, role) => { knowledge += 1; assert.equal(role, 'arion.social'); return { ok: true, knowledge: { playbook_settings: { channels: ['facebook'] } } }; },
    },
  });
  const sel = pool.queries.find((q) => /FROM arion\.content_agent_output/.test(q.text));
  assert.match(sel.text, /captions_json, body_html, wp_draft_post_id/);
  assert.match(sel.text, /AND output_id = @outputId/);
  assert.equal(sel.params.outputId, OUT);
  assert.equal(briefs, 1);
  assert.equal(knowledge, 1);
  assert.deepEqual(rows[0].detail.channels, ['facebook']);
  assert.equal(rows[0].detail.business_name, 'Acme Lawn');

  const old = fakePool(() => []);
  await fetchContent(old, T, { deps: { planSchemaReady: async () => false, draftPreviewReady: async () => false } });
  assert.doesNotMatch(old.queries[0].text, /captions_json/, 'before migration 103 the read is as it was');
});

/* ── 3. the owner's edit without approving ─────────────────────────────── */

test('an edit is checked for its kind of draft and refused in plain words', () => {
  assert.equal(readOwnerEdit({}, 'blog_post').error, OWNER_EDIT_WORDS.nothing);
  assert.equal(readOwnerEdit({ title: '  ' }, 'blog_post').error, "The title can't be empty.");
  assert.equal(readOwnerEdit({ body_html: '<p>x</p>' }, 'social_post').error, OWNER_EDIT_WORDS.notBlog);
  assert.equal(readOwnerEdit({ captions: { facebook: 'x' } }, 'blog_post').error, OWNER_EDIT_WORDS.notSocial);
  assert.equal(readOwnerEdit({ captions: ['x'] }, 'social_post').error, OWNER_EDIT_WORDS.badCaptions);
  assert.equal(readOwnerEdit({ body_html: '<script>alert(1)</script>' }, 'blog_post').error, "The post can't be empty.");
  const ok = readOwnerEdit({ body_html: '<h2 onclick="x()">Hi</h2><script>bad()</script><p>Words</p>', meta_description: '' }, 'blog_post');
  assert.equal(ok.fields.body_html, '<h2>Hi</h2><p>Words</p>', 'the post editor HTML goes through the publish allowlist');
  assert.equal(ok.fields.meta_description, '');
  assert.deepEqual(readOwnerEdit({ captions: { instagram: 'Hook\n#a #b', linkedin: '' } }, 'social_post').fields.captions, { instagram: 'Hook\n#a #b' });
  assert.equal(readOwnerEdit({ body_markdown: '**Bold** words' }, 'social_post').fields.body_markdown, 'Bold words', 'a social body is kept plain');
});

test('PATCH: a decided, published or scheduled draft is refused and nothing is written', async () => {
  _setDraftPreviewReady(true);
  const run = async (row) => {
    const pool = fakePool((text) => (/SELECT output_id, content_type, review_status/.test(text) ? (row ? [row] : []) : [{ affected: 1 }]));
    const out = await saveOwnerEdit(pool, { tenantId: T, outputId: OUT, body: { title: 'New' } });
    return { out, wrote: pool.queries.some((q) => /UPDATE/.test(q.text)) };
  };
  const base = { output_id: OUT, content_type: 'blog_post', review_status: 'pending', approved_at: null, published_at: null, scheduled_social_post_id: null };
  for (const [row, status, words] of [
    [null, 404, /isn't waiting for you/],
    [{ ...base, review_status: 'approved', approved_at: new Date() }, 409, /already approved/],
    [{ ...base, review_status: 'edited', approved_at: new Date() }, 409, /already approved/],
    [{ ...base, review_status: 'rejected' }, 409, /one you said no to/],
    [{ ...base, published_at: new Date() }, 409, /already out/],
    [{ ...base, content_type: 'social_post', scheduled_social_post_id: 'post-1' }, 409, /Social Studio/],
  ]) {
    const { out, wrote } = await run(row);
    assert.equal(out.ok, false);
    assert.equal(out.status, status);
    assert.match(out.message, words);
    assert.equal(wrote, false, 'nothing written');
  }
});

test('PATCH saves the owner\'s words where each belongs, guarded on the draft still waiting', async () => {
  _setDraftPreviewReady(true);
  const row = { output_id: OUT, content_type: 'social_post', review_status: 'escalated', approved_at: null, published_at: null, scheduled_social_post_id: 'claim:2026-10-27T00:00:00Z' };
  const pool = fakePool((text) => (/SELECT output_id, content_type, review_status/.test(text) ? [row] : [{ affected: 1 }]));
  const out = await saveOwnerEdit(pool, { tenantId: T, outputId: OUT, body: { title: 'New title', body_markdown: 'New default', captions: { facebook: 'FB', instagram: 'IG #x' } } });
  assert.equal(out.ok, true, out.message);
  assert.deepEqual(out.changed.sort(), ['body_markdown', 'captions', 'title']);
  const upd = pool.queries.find((q) => /UPDATE arion\.content_agent_output SET/.test(q.text));
  assert.match(upd.text, /title = @title/);
  assert.match(upd.text, /body_markdown_final = @body/, "the agent's draft stays in body_markdown");
  assert.doesNotMatch(upd.text, /SET body_markdown = /);
  assert.match(upd.text, /captions_json = @cap/);
  assert.deepEqual(JSON.parse(upd.params.cap), { facebook: 'FB', instagram: 'IG #x' });
  assert.match(upd.text, /review_status IN \('pending','escalated'\) AND approved_at IS NULL AND published_at IS NULL/);
  assert.match(upd.text, /scheduled_social_post_id IS NULL OR scheduled_social_post_id LIKE 'claim:%'/);
  assert.match(upd.text, /SELECT @@ROWCOUNT AS affected/);

  const blogPool = fakePool((text) => (/SELECT output_id, content_type, review_status/.test(text) ? [{ ...row, content_type: 'blog_post', scheduled_social_post_id: null }] : [{ affected: 1 }]));
  await saveOwnerEdit(blogPool, { tenantId: T, outputId: OUT, body: { body_markdown: '## New' } });
  assert.match(blogPool.queries.find((q) => /UPDATE/.test(q.text)).text, /body_html = NULL/, 'newer markdown is not hidden by an older post-editor edit');

  const moved = fakePool((text) => (/SELECT output_id, content_type, review_status/.test(text) ? [row] : [{ affected: 0 }]));
  assert.equal((await saveOwnerEdit(moved, { tenantId: T, outputId: OUT, body: { title: 'x' } })).code, 'MOVED');

  _setDraftPreviewReady(false);
  const early = fakePool((text) => (/SELECT output_id, content_type, review_status/.test(text) ? [row] : [{ affected: 1 }]));
  const refused = await saveOwnerEdit(early, { tenantId: T, outputId: OUT, body: { captions: { facebook: 'x' } } });
  assert.equal(refused.status, 503);
  assert.equal(refused.message, OWNER_EDIT_WORDS.notReady);
  assert.equal(early.queries.some((q) => /UPDATE/.test(q.text)), false);
  _setDraftPreviewReady(true);
});

test('PATCH /arion/content-agent/output/:id answers the row\'s new detail, or the refusal', async () => {
  const router = makeContentAgentEditRouter({
    getPool: async () => ({}),
    save: async ({}, { tenantId, outputId, body }) => {
      assert.equal(tenantId, T, 'the business is the resolved one, never the body');
      if (body.title === 'no') return { ok: false, status: 409, code: 'DECIDED', message: 'That draft is already approved, so it can\'t be changed here.' };
      return { ok: true, output_id: outputId, changed: ['title'] };
    },
    rowOf: async (_p, t, { outputId }) => [{ id: outputId, detail: { title: 'New', captions: null } }],
  });
  await withApp(express.Router().use('/content-agent', router), async (base) => {
    const ok = await fetch(`${base}/content-agent/output/${OUT}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'New', tenant_id: 'someone-else' }) });
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.deepEqual(body.data.changed, ['title']);
    assert.equal(body.data.detail.title, 'New');
    const no = await fetch(`${base}/content-agent/output/${OUT}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'no' }) });
    assert.equal(no.status, 409);
    assert.match((await no.json()).error.message, /already approved/);
    const bad = await fetch(`${base}/content-agent/output/not-an-id`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(bad.status, 404);
  });
});

/* ── 4. approving keeps the captions and the post-editor HTML ─────────── */

function decisionPool(row, affected = 1) {
  return fakePool((text) => {
    if (/SELECT output_id, content_type, job_key/.test(text)) return [row];
    if (/UPDATE arion\.content_agent_output/.test(text)) return [{ affected }];
    return [];
  });
}

test('the approval writes the captions and the post-editor HTML, and the checks read the words as they go out', async () => {
  const guarded = [];
  const guard = async (a) => { guarded.push(a.content); return { ok: true }; };
  const social = { output_id: OUT, content_type: 'social_post', job_key: 'arion.social', title: 'T', body_markdown: 'Default', body_markdown_final: null,
    meta_description: 'm', review_status: 'pending', decision_rule_flags_json: '[]', checks_json: null, captions_json: '{"facebook":"Old"}', body_html: null };
  const pool = decisionPool(social);
  const signals = [];
  const out = await approveOutput(pool, {
    tenantId: T, outputId: OUT, actor: 'dana', edits: { captions: { facebook: 'New FB', instagram: 'IG #spring' } },
    previewReady: async () => true, guard, signal: async (_p, s) => signals.push(s),
  });
  assert.equal(out.review_status, 'edited');
  const upd = pool.queries.find((q) => /UPDATE arion\.content_agent_output/.test(q.text));
  assert.match(upd.text, /body_html = @html, captions_json = @cap/);
  assert.deepEqual(JSON.parse(upd.params.cap), { facebook: 'New FB', instagram: 'IG #spring' });
  assert.deepEqual(guarded.map((c) => c.body), ['New FB', 'IG #spring', 'Default'], 'the guardrails read every caption, each on its own; the body only because LinkedIn has no caption of its own');
  assert.ok(signals.some((s) => s.fieldName === 'caption'), 'the caption change teaches');

  const blog = { ...social, content_type: 'blog_post', job_key: 'arion.blog', captions_json: null, body_markdown: '## Old', body_markdown_final: '## Saved edit' };
  const bp = decisionPool(blog);
  guarded.length = 0;
  await approveOutput(bp, { tenantId: T, outputId: OUT, actor: 'dana', edits: { body_html: '<h2>Hi</h2><script>x</script><p>Owner words</p>' }, previewReady: async () => true, guard, signal: async () => {} });
  const bu = bp.queries.find((q) => /UPDATE arion\.content_agent_output/.test(q.text));
  assert.equal(bu.params.html, '<h2>Hi</h2><p>Owner words</p>');
  assert.equal(bu.params.finalBody, '## Saved edit', 'the saved edit is the base, not the agent draft');
  assert.match(guarded[0].body, /Hi\nOwner words/);
  assert.doesNotMatch(guarded[0].body, /<h2>/);

  await assert.rejects(
    () => approveOutput(decisionPool(social), { tenantId: T, outputId: OUT, edits: { body_html: '<p>x</p>' }, previewReady: async () => true, guard, signal: async () => {} }),
    (e) => e instanceof DecisionRefused && e.status === 400,
  );
  await assert.rejects(
    () => approveOutput(decisionPool(social), { tenantId: T, outputId: OUT, edits: { captions: { facebook: 'x' } }, previewReady: async () => false, guard, signal: async () => {} }),
    (e) => e instanceof DecisionRefused && e.code === 'NOT_READY',
  );
  // An approval with no edit and no saved edit is as it was.
  const plain = decisionPool({ ...social, captions_json: undefined, body_html: undefined });
  const as = await approveOutput(plain, { tenantId: T, outputId: OUT, actor: 'dana', previewReady: async () => false, guard, signal: async () => {} });
  assert.equal(as.review_status, 'approved');
  assert.doesNotMatch(plain.queries.find((q) => /UPDATE/.test(q.text)).text, /captions_json/);
});

/* ── 5. the hand-off carries each channel's caption ───────────────────── */

function handoffPool(row) {
  return fakePool((text) => {
    // A column the SELECT does not name is not on the row (before migration 103).
    if (/SELECT output_id, content_type, review_status, body_markdown/.test(text)) return [/captions_json/.test(text) ? row : { ...row, captions_json: undefined }];
    if (/SET scheduled_social_post_id = @claim/.test(text)) return [{ affected: 1 }];
    return [];
  });
}

test('the hand-off sends per_platform_body for the channels the post goes to, only the non-empty ones', async () => {
  assert.deepEqual(perPlatformBody({ facebook: 'F', instagram: 'I', linkedin: '' }, ['instagram', 'linkedin', 'x']), { instagram: 'I' });
  assert.deepEqual(perPlatformBody({ facebook: 'F', linkedin: 'L' }, null), { facebook: 'F', linkedin: 'L' }, 'every connected account: every caption');
  assert.equal(perPlatformBody({ facebook: 'F' }, ['instagram']), null);
  assert.equal(perPlatformBody(null, ['facebook']), null);

  const row = { output_id: OUT, content_type: 'social_post', review_status: 'approved', body_markdown: 'Default', body_markdown_final: null,
    scheduled_social_post_id: null, featured_image_uri: null, captions_json: '{"facebook":"FB words","instagram":"IG words #a","linkedin":"LI words"}' };
  const send = async (channels, previewReady = async () => true) => {
    let sent;
    const guarded = [];
    const out = await handoffSocial(handoffPool(row), {
      tenantId: T, outputId: OUT, scheduledFor: '2099-01-01T15:00:00Z', approvedBy: 'dana', channels, previewReady,
      env: { LUMEN_API_BASE_URL: 'https://lumen.example', LUMEN_INTERNAL_SERVICE_TOKEN: 'tok' },
      guard: async (a) => { guarded.push(a.content.body); return { ok: true }; },
      fetchImpl: async (_url, init) => { sent = JSON.parse(init.body); return { ok: true, json: async () => ({ data: { post_id: 'p1', words: 'Scheduled.' } }) }; },
    });
    return { out, sent, guarded };
  };
  const two = await send(['facebook', 'instagram']);
  assert.equal(two.out.ok, true);
  assert.equal(two.sent.body, 'Default', 'body stays the default caption');
  assert.deepEqual(two.sent.per_platform_body, { facebook: 'FB words', instagram: 'IG words #a' });
  assert.deepEqual(two.sent.channels, ['facebook', 'instagram']);
  assert.deepEqual(two.guarded, ['FB words', 'IG words #a', 'LI words'], 'each caption is checked on its own before it leaves; the body is not published when every network has a caption');
  const all = await send(null);
  assert.deepEqual(all.sent.per_platform_body, { facebook: 'FB words', instagram: 'IG words #a', linkedin: 'LI words' });
  const x = await send(['x']);
  assert.equal('per_platform_body' in x.sent, false, 'no caption for that channel: the key is left off');
  const early = await send(['facebook'], async () => false);
  assert.equal('per_platform_body' in early.sent, false, 'before migration 103 the hand-off is as it was');
});

/* ── 6. the blog preview on the business's own website ────────────────── */

const link = { ok: true, data: { post_id: 1, preview_url: 'u' } };
const SITE = { site_id: 's1', tenant_id: T, domain: 'acme.localhost', site_token_raw: 'tok', wp_admin_url: null };
const BLOG_ROW = {
  output_id: OUT, site_id: null, content_type: 'blog_post', title: 'Winter prep', body_markdown: '## Why\nBody', body_markdown_final: null,
  meta_description: 'The summary.', url_slug: 'winter-prep', published_at: null, website_json: '{"category":"lawn","tags":["Winter","Nope"]}',
  body_html: null, wp_draft_post_id: null,
};

function previewDeps(row, plugin, extra = {}) {
  const calls = [];
  return {
    calls,
    deps: {
      env: {}, draftPreviewReady: async () => true, planSchemaReady: async () => false, chatDraftReady: async () => true,
      pickPrimarySite: async () => SITE,
      siteTerms: async () => ({ categories: [{ id: 3, name: 'Lawn', slug: 'lawn' }], tags: [{ id: 4, name: 'winter', slug: 'winter' }] }),
      previewDraftPost: async (site, payload) => { calls.push({ site, payload }); return plugin(payload); },
      ...extra,
    },
    pool: fakePool((text) => (/FROM arion\.content_agent_output o/.test(text) && /SELECT/.test(text) && !/UPDATE/.test(text) ? (row ? [row] : []) : [])),
  };
}

test('a blog draft is previewed on the website: the publish HTML and sections, the website\'s own terms, the draft post kept', async () => {
  const answer = { ok: true, status: 200, data: { post_id: 77, preview_url: 'https://acme.localhost/?ia_preview=77&ia_preview_key=abc', expires_at: '2026-10-27T13:00:00+00:00', terms_missing: [] } };
  const first = previewDeps(BLOG_ROW, () => answer);
  const out = await previewBlogDraft({ pool: first.pool, tenantId: T, outputId: OUT, deps: first.deps });
  assert.deepEqual(out, { ok: true, url: answer.data.preview_url, expires_at: answer.data.expires_at, post_id: 77 });
  const p = first.calls[0].payload;
  assert.equal(p.title, 'Winter prep');
  assert.equal(p.content_html, '<h2>Why</h2>\n<p>Body</p>');
  assert.equal(p.excerpt, 'The summary.');
  assert.deepEqual(p.categories, ['Lawn']);
  assert.deepEqual(p.tags, ['winter'], 'a tag the website does not have is left off, never created');
  assert.equal('post_id' in p, false, 'the first preview makes the draft post');
  assert.equal(p.sections[0].node.elements[0].settings.editor, '<h2>Why</h2>\n<p>Body</p>', 'the sections the publisher writes');
  const kept = first.pool.queries.find((q) => /SET wp_draft_post_id = @wp/.test(q.text));
  assert.equal(kept.params.wp, 77);
  assert.match(kept.text, /published_at IS NULL/);

  const again = previewDeps({ ...BLOG_ROW, wp_draft_post_id: 77, body_html: '<p>Owner words</p>' }, () => answer);
  await previewBlogDraft({ pool: again.pool, tenantId: T, outputId: OUT, deps: again.deps });
  assert.equal(again.calls[0].payload.post_id, 77, 'every change reuses the same draft post');
  assert.equal(again.calls[0].payload.content_html, '<p>Owner words</p>', "the owner's post-editor edit is what previews");
  assert.equal(again.pool.queries.some((q) => /SET wp_draft_post_id/.test(q.text)), false);

  assert.equal(previewImageUrl(OUT, null, ENV), null);
  assert.match(previewImageUrl(OUT, 'content-agent/x/featured.jpg', ENV), /^https:\/\/arion\.example\/public\/content-image\/.+\.jpg\?v=[0-9a-f]{12}$/);
  assert.equal(previewImageUrl(OUT, 'content-agent/x/featured.jpg', { CONTENT_IMAGE_LINK_KEY: 'k'.repeat(32) }), null, 'the website needs a full address');
});

test('when the website can\'t: the close preview with its code and one plain sentence', async () => {
  const run = async (plugin, extra = {}, row = BLOG_ROW) => {
    const p = previewDeps(row, plugin, extra);
    return previewBlogDraft({ pool: p.pool, tenantId: T, outputId: OUT, deps: p.deps });
  };
  const old = await run(() => ({ ok: false, status: 404, data: { code: 'rest_no_route', message: 'No route' }, error: 'not_found' }));
  assert.deepEqual(old, { ok: false, code: 'plugin_update_needed', html: '<h2>Why</h2>\n<p>Body</p>', words: PREVIEW_WORDS.plugin_update_needed });
  assert.equal(old.words, "Your site's plugin needs an update before the preview can use your site's own look. This is a close preview.");
  assert.equal((await run(() => ({ ok: false, status: 404, data: null, error: 'not_found' }))).code, 'not_wordpress');
  assert.equal((await run(() => { throw new Error('must not call'); }, { pickPrimarySite: async () => null })).code, 'not_wordpress');
  assert.equal((await run(() => ({ ok: false, status: 0, error: 'site_not_connected' }))).code, 'not_wordpress');
  assert.equal((await run(() => ({ ok: false, status: 0, error: 'unreachable' }))).code, 'site_unreachable');
  assert.equal((await run(() => ({ ok: false, status: 500, error: 'plugin_rejected' }))).code, 'preview_failed');
  assert.equal((await run(() => ({ ok: true, data: {} }))).code, 'preview_failed', 'a link that did not come back is not a preview');
  assert.equal((await run(() => { throw new Error('x'); }, { pickPrimarySite: async () => ({ ...SITE, domain: 'acme.example' }) })).code, 'not_live', 'a dev machine never writes drafts on a real website');
  assert.equal((await run(() => { throw new Error('x'); }, { draftPreviewReady: async () => false })).code, 'not_ready');
  assert.equal(failureCode({ ok: true }), null);
  const editWords = Object.values(OWNER_EDIT_WORDS).map((w) => (typeof w === 'function' ? w('title', 500) : w));
  for (const words of editWords) assert.doesNotMatch(words, /\btenant\b|\bagent\b|JSON|captions_json|body_html/i, words);
  for (const words of Object.values(PREVIEW_WORDS)) assert.doesNotMatch(words, /\btenant\b|\bagent\b|WordPress|plugin_|JSON/i, words);

  assert.equal((await run(() => link, {}, null)).status, 404);
  assert.equal((await run(() => link, {}, { ...BLOG_ROW, content_type: 'social_post' })).status, 404);
  assert.equal((await run(() => link, {}, { ...BLOG_ROW, published_at: new Date() })).status, 409);
});

test('POST /arion/content-plan/output/:outputId/preview answers the link, the close preview, or the refusal', async () => {
  const router = makeContentPlanRouter({
    getPool: async () => ({}),
    deps: {
      previewBlogDraft: async ({ tenantId, outputId }) => {
        assert.equal(tenantId, T);
        if (outputId === OUT) return { ok: true, url: 'https://acme.localhost/?ia_preview=7&ia_preview_key=k', expires_at: 'e', post_id: 7 };
        if (outputId === 'e5555555-5555-4555-8555-555555555555') return { ok: false, code: 'plugin_update_needed', html: '<p>x</p>', words: PREVIEW_WORDS.plugin_update_needed };
        return { ok: false, status: 409, error: 'published', message: PREVIEW_WORDS.published };
      },
    },
  });
  await withApp(router, async (base) => {
    const ok = await fetch(`${base}/content-plan/output/${OUT}/preview`, { method: 'POST' });
    assert.equal(ok.status, 200);
    assert.deepEqual((await ok.json()).data, { ok: true, url: 'https://acme.localhost/?ia_preview=7&ia_preview_key=k', expires_at: 'e', post_id: 7 });
    const close = await fetch(`${base}/content-plan/output/e5555555-5555-4555-8555-555555555555/preview`, { method: 'POST' });
    assert.equal(close.status, 200);
    const c = (await close.json()).data;
    assert.equal(c.ok, false);
    assert.equal(c.code, 'plugin_update_needed');
    assert.equal(c.html, '<p>x</p>');
    const out = await fetch(`${base}/content-plan/output/f6666666-6666-4666-8666-666666666666/preview`, { method: 'POST' });
    assert.equal(out.status, 409);
    assert.equal((await out.json()).error.message, PREVIEW_WORDS.published);
    assert.equal((await fetch(`${base}/content-plan/output/nope/preview`, { method: 'POST' })).status, 404);
  });
});

/* ── 7. the publisher publishes the preview's own draft post ──────────── */

function publishPool(row) {
  return fakePool((text) => {
    if (/FROM arion\.content_agent_output o/.test(text)) return [row];
    if (/FROM arion\.site/.test(text)) return [{ site_id: 's', tenant_id: T, domain: 'acme.example', site_token_raw: 'x' }];
    if (/COL_LENGTH\('arion\.content_agent_output', 'captions_json'\)/.test(text)) return [{ ready: 1 }];
    return [];
  });
}
const APPROVED = {
  output_id: OUT, site_id: null, content_type: 'blog_post', title: 'Winter prep', body_markdown: '## Why\nBody', body_markdown_final: null,
  meta_description: 'The summary.', url_slug: 'winter-prep', review_status: 'approved', approved_at: new Date(), published_at: null,
  body_html: '<p>Owner words</p>', wp_draft_post_id: 77,
};

test('the publisher publishes the previewed draft post instead of a second one, and falls back when it is gone', async () => {
  _setPlanSchemaReady(false);
  _setDraftPreviewReady(true);
  const publish = async (state, row = APPROVED) => {
    let got;
    const asked = [];
    const out = await publishApproved({
      pool: publishPool(row), tenantId: T, outputId: OUT, status: 'publish', env: { WEBSITE_SITE_NAME: 'arion' },
      guard: async (a) => { asked.push(a.content.body); return { ok: true }; },
      draftPost: async (_site, id) => { assert.equal(id, 77); return state; },
      compose: async (a) => { got = a; return { ok: true, postId: a.existingPostId || 99, postUrl: 'https://acme.example/winter-prep/', warnings: [] }; },
    });
    return { out, got, asked };
  };
  const reused = await publish('there');
  assert.equal(reused.out.ok, true);
  assert.equal(reused.got.existingPostId, 77, 'THAT post is published');
  assert.equal(reused.got.contentHtml, '<p>Owner words</p>', "the owner's post-editor edit is what goes out");
  assert.equal(reused.out.wordpressPostId, 77);
  assert.equal(reused.asked[0], 'Owner words', 'the guardrails read the words that go out');
  assert.equal((await publish('unknown')).got.existingPostId, 77, 'a website that did not answer: the same post is tried');
  const gone = await publish('gone');
  assert.equal('existingPostId' in gone.got, false, 'gone from the website: today\'s path makes a new post');
  assert.equal(gone.out.wordpressPostId, 99);
  const never = await publish('there', { ...APPROVED, wp_draft_post_id: null, body_html: null });
  assert.equal('existingPostId' in never.got, false, 'never previewed: as it always was');
  assert.equal(never.got.contentHtml, '<h2>Why</h2>\n<p>Body</p>');

  assert.equal(await draftPostState({}, 77, { read: async () => ({ ok: true, data: { status: 'draft', type: 'post' } }) }), 'there');
  assert.equal(await draftPostState({}, 77, { read: async () => ({ ok: true, data: { status: 'trash', type: 'post' } }) }), 'gone');
  assert.equal(await draftPostState({}, 77, { read: async () => ({ ok: false, status: 404 }) }), 'gone');
  assert.equal(await draftPostState({}, 77, { read: async () => ({ ok: false, status: 0, error: 'timeout' }) }), 'unknown');
});

test('one "Happy Thanksgiving!" per caption is not a pile of exclamation marks: each text is checked alone, and a failing one holds the post (2 Nov 2026)', async () => {
  const row = { output_id: OUT, content_type: 'social_post', review_status: 'approved', body_markdown: 'Body. Happy Thanksgiving!', body_markdown_final: null,
    scheduled_social_post_id: null, featured_image_uri: null, captions_json: '{"facebook":"FB. Happy Thanksgiving!","instagram":"IG. Happy Thanksgiving!"}' };
  const run = async (guard) => {
    let sent = null;
    const out = await handoffSocial(handoffPool(row), {
      tenantId: T, outputId: OUT, scheduledFor: '2099-01-01T15:00:00Z', approvedBy: 'dana', channels: ['facebook', 'instagram'], previewReady: async () => true,
      env: { LUMEN_API_BASE_URL: 'https://lumen.example', LUMEN_INTERNAL_SERVICE_TOKEN: 'tok' },
      guard, fetchImpl: async (_u, init) => { sent = JSON.parse(init.body); return { ok: true, json: async () => ({ data: { post_id: 'p1', words: 'Scheduled.' } }) }; },
    });
    return { out, sent };
  };
  const onePerText = async (a) => ((a.content.body.match(/!/g) || []).length > 1 ? { ok: false, words: 'This is off brand (it piles up exclamation marks).' } : { ok: true });
  const ok = await run(onePerText);
  assert.equal(ok.out.ok, true, 'one per text passes');
  assert.ok(ok.sent, 'it was handed to the scheduler');
  const held = await run(async (a) => (/IG/.test(a.content.body) ? { ok: false, words: 'held' } : { ok: true }));
  assert.equal(held.out.ok, false, 'a caption that fails holds the post');
  assert.equal(held.sent, null, 'nothing was handed over');
});
