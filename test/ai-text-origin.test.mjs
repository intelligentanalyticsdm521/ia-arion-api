// test/ai-text-origin.test.mjs - who wrote each stored text, ARION side (LUMEN migration 342, 16 Nov 2026).
//
// Run: node --test-force-exit --test test/ai-text-origin.test.mjs   (explicit path, never a bare node --test)
//
// Pinned: the content agent's draft is tagged with the vendor and model that wrote it; approving it writes the
// final beside the draft and says whether a person changed it; an agent draft from before the ledger is never
// called a person's; a tag that cannot be written never stops an approval; the two repos' helpers stay twins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  recordDraftOrigin, recordApprovedFinal, vendorOf, sha256, VENDORS, _resetForTests,
} from '../lib/argus/textOrigin.js';
import { approveOutput } from '../lib/contentAgent/decisions.js';

const T = 'a1111111-1111-4111-8111-111111111111';
const OUT = 'd4444444-4444-4444-8444-444444444444';
const CALL = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function fakePool(answer = () => []) {
  const queries = [];
  return {
    queries,
    request() {
      const params = {};
      const req = {
        input(name, _type, value) { params[name] = value; return req; },
        async query(text) {
          queries.push({ text, params: { ...params } });
          const rows = await answer(text, params);
          return { recordset: rows || [], rowsAffected: [Array.isArray(rows) ? rows.length : 0] };
        },
      };
      return req;
    },
  };
}
const ledger = (p, kind) => p.queries.filter((q) => q.text.includes(`${kind} argus.ai_text_origin`));

test.beforeEach(() => _resetForTests());

test('the helper names vendors the same way LUMEN does', () => {
  assert.equal(vendorOf('anthropic'), 'claude');
  assert.equal(vendorOf('openai'), 'openai');
  assert.equal(vendorOf('google'), 'gemini');
  assert.equal(vendorOf('mistral'), null);
  assert.deepEqual([...VENDORS], ['claude', 'openai', 'gemini', 'grok', 'ida-basic', 'human', 'pasted', 'unknown']);
});

test('the two repos keep the same helper (a change to one without the other goes red)', () => {
  const require = createRequire(import.meta.url);
  const body = (s) => s
    .replace(/^[\s\S]*?const TABLE/m, 'const TABLE')
    .replace(/\bexport (async )?function /g, '$1function ')
    .replace(/\bexport const /g, 'const ')
    .replace(/module\.exports = \{[\s\S]*$/, '')
    .replace(/\r/g, '')
    .trim();
  const mine = body(fs.readFileSync(new URL('../lib/argus/textOrigin.js', import.meta.url), 'utf8'));
  // The LUMEN checkout beside this one: same folder prefix (trn-arion -> trn-lumen), else df1116-lumen, else rv-lumen.
  const here = fileURLToPath(new URL('..', import.meta.url)).replace(/[\/]+$/, '');
  const prefix = path.basename(here).replace(/-arion$/, '');
  const lumenPath = [`${prefix}-lumen`, 'df1116-lumen', 'rv-lumen']
    .map((d) => new URL(`../../${d}/src/lib/argus/textOrigin.js`, import.meta.url))
    .find((u) => fs.existsSync(u)) || new URL('../../df1116-lumen/src/lib/argus/textOrigin.js', import.meta.url);
  if (!fs.existsSync(lumenPath)) return; // the LUMEN copy is not beside this checkout
  const theirs = body(fs.readFileSync(lumenPath, 'utf8'));
  assert.equal(mine, theirs);
  void require;
});

test('a draft is recorded with the vendor, model, call and the words as written', async () => {
  const pool = fakePool((t) => (t.includes('OBJECT_ID') ? [{ id: 1 }] : t.includes('INSERT') ? [{ origin_id: 'o1' }] : []));
  const id = await recordDraftOrigin(pool, {
    tenantId: T, kind: 'agent_blog_post', provider: 'anthropic', model: 'claude-sonnet-5', callId: CALL,
    text: 'Title\nBody words', refTable: 'arion.content_agent_output', refId: OUT,
  });
  assert.equal(id, 'o1');
  const [q] = ledger(pool, 'INSERT INTO');
  assert.equal(q.params.vendor, 'claude');
  assert.equal(q.params.model, 'claude-sonnet-5');
  assert.equal(q.params.call_id, CALL);
  assert.equal(q.params.ref_id, OUT);
  assert.equal(q.params.draft, 'Title\nBody words');
});

/* ── approval: the real approveOutput against a fake database ───────────── */

const row = {
  output_id: OUT, content_type: 'blog_post', job_key: 'arion.blog', title: 'Spring tips', body_markdown: 'Plant early.',
  body_markdown_final: null, meta_description: 'm', review_status: 'pending', decision_rule_flags_json: '[]',
  checks_json: null, captions_json: null, body_html: null,
};
function decisionPool({ tableThere = true, draftRow = { origin_id: 'o9', origin_vendor: 'claude', draft_text: 'Spring tips\nPlant early.' }, failLedger = false } = {}) {
  return fakePool((text) => {
    if (/SELECT output_id, content_type, job_key/.test(text)) return [row];
    if (/UPDATE arion\.content_agent_output/.test(text)) return [{ affected: 1 }];
    if (text.includes('OBJECT_ID(\'argus.ai_text_origin\'')) return [{ id: tableThere ? 1 : null }];
    if (failLedger && text.includes('argus.ai_text_origin')) throw new Error('sql down');
    if (text.includes('ref_table = @ref_table AND ref_id = @ref_id')) return draftRow ? [draftRow] : [];
    if (text.includes('INSERT INTO argus.ai_text_origin')) return [{ origin_id: 'h1' }];
    return [];
  });
}
const guard = async () => ({ ok: true });
const approve = (pool, edits = {}, extra = {}) => approveOutput(pool, {
  tenantId: T, outputId: OUT, actor: 'dana@x.com', edits, previewReady: async () => false, guard, signal: async () => {}, ...extra,
});

test('approved as the agent wrote it: the final sits beside the draft and human_edited is 0', async () => {
  const pool = decisionPool();
  const out = await approve(pool);
  assert.equal(out.review_status, 'approved');
  const [u] = ledger(pool, 'UPDATE');
  assert.equal(u.params.edited, 0);
  assert.equal(u.params.by, 'dana@x.com');
  assert.equal(u.params.final, 'Spring tips\nPlant early.');
  assert.equal(u.params.id, 'o9');
  assert.ok(!/draft_text\s*=/.test(u.text), 'the draft is never overwritten');
});

test('the owner changed the words first: human_edited is 1 and the final is the owner\'s words', async () => {
  const pool = decisionPool();
  const out = await approve(pool, { body_markdown: 'Plant very early.' });
  assert.equal(out.review_status, 'edited');
  const [u] = ledger(pool, 'UPDATE');
  assert.equal(u.params.edited, 1);
  assert.equal(u.params.final, 'Spring tips\nPlant very early.');
});

test('a change to the summary alone still counts as the owner editing it (the approval itself decides)', async () => {
  const pool = decisionPool();
  const out = await approve(pool, { meta_description: 'A new summary' });
  assert.equal(out.review_status, 'edited');
  assert.equal(ledger(pool, 'UPDATE')[0].params.edited, 1);
});

test('a draft from before the ledger is never called a person\'s: nothing is written for it', async () => {
  const pool = decisionPool({ draftRow: null });
  await approve(pool);
  assert.equal(ledger(pool, 'INSERT INTO').length, 0);
  assert.equal(ledger(pool, 'UPDATE').length, 0);
});

test('before migration 342, and with the ledger failing, the approval still goes through', async () => {
  const early = decisionPool({ tableThere: false });
  assert.equal((await approve(early)).review_status, 'approved');
  assert.equal(ledger(early, 'UPDATE').length, 0);

  const warn = console.warn; console.warn = () => {};
  try {
    const broken = decisionPool({ failLedger: true });
    assert.equal((await approve(broken)).review_status, 'approved');
  } finally { console.warn = warn; }
});

test('a person\'s own wording is a human row (the helper, no draft behind it)', async () => {
  const pool = decisionPool({ draftRow: null });
  const out = await recordApprovedFinal(pool, { tenantId: T, kind: 'website_copy', text: 'We fix roofs.', approvedBy: 'p', matchByText: false });
  assert.equal(out.vendor, 'human');
  assert.equal(ledger(pool, 'INSERT INTO')[0].params.vendor, 'human');
  assert.equal(sha256('We fix roofs.').length, 64);
});

/* ── the call sites ─────────────────────────────────────────────────────── */

test('the call sites tag what the model wrote', () => {
  const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
  const runner = read('../lib/contentAgent/runner.js');
  assert.match(runner, /recordDraftOrigin\(pool, \{[\s\S]*kind: `agent_\$\{contentType\}`[\s\S]*refTable: 'arion\.content_agent_output', refId: outputId/);
  const copy = read('../lib/aiCopy.js');
  assert.match(copy, /recordDraftOrigin\(opts\.pool, \{[\s\S]*kind: 'website_copy'[\s\S]*model: SITE_COPY_MODEL/);
  const edit = read('../lib/websiteBuilder/aiEdit.js');
  assert.equal((edit.match(/recordDraftOrigin\(pool, \{/g) || []).length, 2, 'section edits and page edits');
});
