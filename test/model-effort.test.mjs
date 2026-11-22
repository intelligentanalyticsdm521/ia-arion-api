// 26 Oct 2026 — the model thinks by default and the thinking spends max_tokens:
import { readFileSync } from 'node:fs';
const readFileSyncSafe = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
// the first production setup read (a 41 KB process document) spent all 16,000
// tokens thinking and wrote nothing. Every call names its effort.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callClaude } from '../lib/contentAgent/drafting.js';
import { askForJson } from '../lib/contentPlan/modelCall.js';

function fakeFetch(seen, body = { content: [{ type: 'text', text: '{"a":1}' }], stop_reason: 'end_turn', usage: {} }) {
  return async (_url, init) => { seen.push(JSON.parse(init.body)); return { ok: true, json: async () => body }; };
}

test('a draft is asked at medium effort; a caller may say low', async () => {
  const seen = [];
  await callClaude({ systemPrefix: 's', userTurn: 'u', apiKey: 'k', fetchImpl: fakeFetch(seen) });
  assert.deepEqual(seen[0].output_config, { effort: 'medium' });
  await callClaude({ systemPrefix: 's', userTurn: 'u', apiKey: 'k', fetchImpl: fakeFetch(seen), effort: 'low' });
  assert.deepEqual(seen[1].output_config, { effort: 'low' });
});

test('an answer that ran out of room says so', async () => {
  const seen = [];
  await assert.rejects(
    () => callClaude({ systemPrefix: 's', userTurn: 'u', apiKey: 'k', fetchImpl: fakeFetch(seen, { content: [{ type: 'thinking', thinking: '' }], stop_reason: 'max_tokens', usage: { output_tokens: 16000 } }) }),
    (e) => /ran out of room/.test(e.message) && /max_tokens/.test(e.detail),
  );
});

test('setup read and month plan ask at low effort', async () => {
  let got = null;
  await askForJson({
    pool: null, tenantId: 't', purpose: 'p', systemPrefix: 's', userTurn: 'u',
    callImpl: async (args) => { got = args; return {}; },
    meter: async ({ runCall }) => { await runCall(); return { ok: true, result: { text: '{"x":1}' } }; },
  });
  assert.equal(got.effort, 'low');
});

test('a draft is asked for in its exact JSON shape (no broken JSON thrown away)', async () => {
  const { draftSchema } = await import('../lib/contentAgent/drafting.js');
  const seen = [];
  await callClaude({ systemPrefix: 's', userTurn: 'u', apiKey: 'k', fetchImpl: fakeFetch(seen), jsonSchema: draftSchema('blog_post') });
  assert.equal(seen[0].output_config.effort, 'medium');
  assert.equal(seen[0].output_config.format.type, 'json_schema');
  assert.deepEqual(seen[0].output_config.format.schema.required, ['title', 'body_markdown', 'meta_description', 'url_slug', 'cover_image_prompt', 'confidence_note',
    'questions_for_owner', 'publish_at_local', 'owner_review', 'website_category', 'website_tags']);
  assert.equal(seen[0].output_config.format.schema.additionalProperties, false);
  assert.ok(draftSchema('social_carousel').properties.slides, 'a carousel carries its slides');
  const src = (await import('node:fs')).readFileSync(new URL('../lib/contentAgent/drafting.js', import.meta.url), 'utf8');
  // 22 Nov 2026 (D-TESTS-RED-ON-MAIN-1122): the call still hands the model the draft's JSON schema. The TLDR social
  // templates (4b5889c) added an options argument to draftSchema, so the pin now allows options after contentType.
  assert.match(src, /runCall: \(\) => callImpl\(\{ systemPrefix, userTurn, jsonSchema: draftSchema\(contentType(, \{[^}]*\})?\) \}\)/);
});

test('a blog draft whose keyword will not sit everywhere is kept with the gap named, not thrown away', () => {
  const src = readFileSyncSafe('../lib/contentAgent/drafting.js');
  assert.doesNotMatch(src, /throw new DraftingError\('keyword placement failed after retry'/);
  assert.match(src, /placementNote = \{ rule: 'keyword_placement', detail: `The keyword "\$\{topic\.keyword\}" is not in: /);
  assert.match(src, /if \(placementNote\) guardrails\.failures = \[/);
});

test("a blog body never carries its own top heading, and the post's visible title drops the search-results site name", async () => {
  const { withoutLeadingH1, postTitleOf, bodyToSave } = await import('../lib/contentAgent/drafting.js');
  assert.equal(withoutLeadingH1('# Title | Brand\n\nFirst line.\n## A'), 'First line.\n## A');
  assert.equal(withoutLeadingH1('## Starts at H2\ntext'), '## Starts at H2\ntext', 'an H2 start is left alone');
  assert.equal(bodyToSave('blog_post', '# T\nBody'), 'Body');
  assert.equal(postTitleOf('Multi-Step Automation Workflow Setup | Intelligent Analytics'), 'Multi-Step Automation Workflow Setup');
  assert.equal(postTitleOf('A plain title'), 'A plain title');
  const pub = readFileSyncSafe('../lib/contentAgent/publisher.js');
  // 27 Oct 2026: the one conversion moved to chatDraft.articleHtmlOf (the preview and the
  // Needs-you row use it too); the owner's post-editor edit (body_html) is the article itself.
  assert.match(pub, /title: postTitleOf\(row\.title\),\s+contentHtml,/);
  assert.match(pub, /const contentHtml = articleHtmlOf\(row\);/);
  const draft = readFileSyncSafe('../lib/contentAgent/chatDraft.js');
  assert.match(draft, /return markdownToHtml\(withoutLeadingH1\(row\?\.body_markdown_final \|\| row\?\.body_markdown \|\| ''\)\);/);
  assert.match(pub, /extras\.seo = \{ title: row\.title,/, 'the search title keeps the full form');
});
