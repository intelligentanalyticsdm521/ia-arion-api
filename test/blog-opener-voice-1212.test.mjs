// D-IDA-BLOG-OPENS-ON-FAILURE-STATS (12 Dec 2026, production re-click as IA): an Ask IDA blog first draft opened on
// business-closure rates ("one in five close within the first year ... That gap is where plans quietly fall apart").
// Cause: the playbook asks the opening for "a specific, concrete fact ... with real numbers", the guardrails named fear
// only by phrases (not by which fact), and the first-draft step was the one IDA writer that ran no voice check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { voiceBlockLines, voiceProfileOf, judgePrompt } from '../lib/voice/voiceBlock.js';
import { askOwnerQuestions, firstDraftVoiceCheck } from '../lib/contentPlan/ownerQuestions.js';
import { businessLayerLines } from '../lib/contentAgent/drafting.js';

const T = 'a1111111-1111-4111-8111-111111111111';
const ITEM = 'b2222222-2222-4222-8222-222222222222';
const ROW = { item_id: ITEM, tenant_id: T, role_key: 'arion.blog', content_type: 'blog_post', label: 'Blog post', topic: 'Monthly numbers review', keyword: 'monthly numbers review', brief: 'Plain.' };
const LAYERS = { knowledge: { ok: true, playbookMd: '### 5.1 The hook\n- Open with a specific, concrete fact with real numbers.', playbookSettings: {}, learningsMd: null, version: 1 }, profile: { businessName: 'A Business' }, covered: [], sitePosts: [], unread: [], timeZone: 'America/Chicago' };
const FEAR = '# Why a Monthly Review Helps\n\nAbout one in five small businesses close within the first year. That gap is where plans quietly fall apart.\n\nA monthly review is a short habit.';
const CALM = '# Why a Monthly Review Helps\n\nMost owners look at their numbers when the bank balance or tax time asks them to. A short monthly review puts the same numbers in front of them on a quiet Tuesday instead.\n\nA monthly review is a short habit.';

test('the guardrails choose the opening: the reader\'s own situation, and a fact the playbook asks for describes it; fear by statistics is fear', () => {
  const block = voiceBlockLines(voiceProfileOf()).join('\n');
  assert.match(block, /Open on the reader's own situation, in this business's voice/);
  assert.match(block, /When the playbook asks the opening for a fact or a number, pick a fact it allows \(sourced, about the topic\) that describes that situation, never a new claim about the business/);
  assert.match(block, /failure, closure or loss figures used to set the piece up .* are fear framing/);
  assert.match(block, /where the playbook asks for a fact, part 1 decides which fact/);
  const play = businessLayerLines(LAYERS).join('\n');
  assert.match(play, /fear or loss framing, or a call to action the guardrails rule out; where it asks the opening\nfor a fact or a number, the guardrails above choose which one/);
  assert.match(judgePrompt({ text: 'x' }).system, /opening or framing the piece on failure, closure or loss figures \(fear by statistics\)/);
});

test('LUMEN\'s declared copy carries the same guardrails and judge rule', () => {
  const lumen = new URL('../../voice-lumen/src/lib/voice/voiceBlock.js', import.meta.url);
  let src;
  try { src = readFileSync(lumen, 'utf8'); } catch { return; } // the LUMEN checkout is not beside this one
  const mine = readFileSync(new URL('../lib/voice/voiceBlock.js', import.meta.url), 'utf8');
  const part = (s) => s.slice(s.indexOf('const VOICE_GUARDRAILS'), s.indexOf(']);', s.indexOf('const VOICE_GUARDRAILS')));
  assert.equal(part(src), part(mine));
  assert.match(src, /fear by statistics/);
});

test('the first draft is voice-checked: a fear opener is judged, rewritten once with the reason, and the rewrite kept', async () => {
  const asked = [];
  const ask = async (a) => { asked.push(a); return { json: { first_draft_markdown: asked.length === 1 ? FEAR : CALM, questions: ['What do you look at first each month?'] } }; };
  const judged = [];
  const judgeCall = async ({ user }) => {
    judged.push(user);
    return /one in five/.test(user)
      ? JSON.stringify({ pass: false, reasons: [{ kind: 'tells_reader_wrong', quote: 'About one in five small businesses close within the first year.', why: 'opens on closure figures' }] })
      : JSON.stringify({ pass: true, reasons: [] });
  };
  const got = await askOwnerQuestions({ pool: null, tenantId: T, item: ROW, layers: LAYERS, deps: { askForJson: ask, judgeCall } });
  assert.equal(asked.length, 2, 'one first draft, one voice rewrite');
  assert.match(asked[1].userTurn, /THE VOICE CHECK FLAGGED YOUR DRAFT: "About one in five small businesses close within the first year\." \(opens on closure figures\)/);
  assert.match(asked[1].userTurn, /THE QUESTIONS THE OWNER WILL ANSWER[^\n]*\n- What do you look at first each month\?/);
  assert.match(asked[1].userTurn, /Rewrite ONLY first_draft_markdown\./);
  assert.equal(asked[1].purpose, 'owner_questions_voice');
  assert.match(got.firstDraft, /quiet Tuesday/);
  assert.doesNotMatch(got.firstDraft, /one in five|Voice check:/);
  assert.equal(judged.length, 2, 'the judge reads the first draft and the rewrite');
  assert.deepEqual(got.questions, ['What do you look at first each month?']);
});

test('a calm first draft is judged once and kept; a failed judge keeps the draft; still flagged goes on the review notes', async () => {
  const calm = await firstDraftVoiceCheck({ pool: null, tenantId: T, item: ROW, layers: LAYERS, text: CALM, ask: async () => assert.fail('no rewrite'), deps: { judgeCall: async () => JSON.stringify({ pass: true, reasons: [] }) } });
  assert.deepEqual(calm, { text: CALM, rewrote: false, flags: [] });
  const down = await firstDraftVoiceCheck({ pool: null, tenantId: T, item: ROW, layers: LAYERS, text: CALM, ask: async () => assert.fail('no rewrite'), deps: { judgeCall: async () => { throw new Error('timeout'); } } });
  assert.equal(down.text, CALM);
  const bad = JSON.stringify({ pass: false, reasons: [{ kind: 'tells_reader_wrong', quote: 'That gap is where plans quietly fall apart.', why: 'fear framing' }] });
  const got = await askOwnerQuestions({ pool: null, tenantId: T, item: ROW, layers: LAYERS, deps: { askForJson: async () => ({ json: { first_draft_markdown: FEAR, questions: ['Q?'] } }), judgeCall: async () => bad } });
  assert.match(got.firstDraft, /Review notes \(not part of the post\)[\s\S]*Voice check: .*That gap is where plans quietly fall apart/);
});
