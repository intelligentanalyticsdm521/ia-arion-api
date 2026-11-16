// test/owner-voice.test.mjs
//
// D-AI-INVENTED-FIRST-PERSON (16 Nov 2026). Drafts written as the owner (IA's
// Brandon's Take, the co-authored series, Build Your Business, Friday posts signed
// "Brandon") carried memories and opinions the model made up, although the prompt
// said not to since 27 Oct. The real lines come from IA's drafts
// (knowledge-base projects/IA_IDA_CHATS_CLEANUP_2026-11-16.md).
//
// Pinned:
//   - every first-person sentence the owner did not say becomes the slot
//     "[<name>: add your story here]" (one slot per run of sentences); the owner's
//     own words (answers, ask, note, chat, project) stay; "we", quotes and "Part I" stay;
//   - the draft is flagged (owner_story_needed) and is no longer a pass, so it never
//     goes out in advance and waits in Needs you;
//   - Approve refuses while a slot is in the title, summary, body or any caption;
//   - draftContentUnit runs the check before the guardrails, on every draft.
//
// MUTATIONS (each made, red here, restored):
//   M1 isFirstPersonSingular ignores "me/my" (only "I")                -> "my grandfather" red
//   M2 backedByOwner always false (the owner's answers are slotted too) -> "owner's own words" red
//   M3 markOwnerStory leaves verdict 'pass'                             -> "flagged, not a pass" red
//   M4 approveOutput's slot refusal removed                             -> "Approve refuses" red
//   M5 draftContentUnit no longer calls ownerVoiceStep                  -> "every draft" red
//   M6 READER_ASKS without the helper verb ("why I" stripped)           -> "business voice, quotes" red
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  guardOwnerVoice, ownerWordsOf, isFirstPersonSingular, hasOwnerStorySlot, ownerStorySlot, ownerNameFor,
  inventedFirstPerson, OWNER_VOICE_RULE,
} from '../lib/contentAgent/ownerVoice.js';
import { ownerVoiceStep, markOwnerStory } from '../lib/contentAgent/drafting.js';
import { approveOutput, DecisionRefused } from '../lib/contentAgent/decisions.js';
import { goesOutInAdvance, pendingReason } from '../lib/contentAgent/runner.js';

const FRIDAY = `Des Moines small business support means knowing the street, not just the software.

I grew up watching small shops in this metro open, struggle, and sometimes close. Most of the time it wasn't the product. It was the systems behind it.

That's why we build tools that fit how Iowa crews actually work.

What does your Monday morning look like?
- Brandon`;

test('the scheduled Fri 20 Nov post: the invented memory becomes the slot, the business voice stays', () => {
  const r = guardOwnerVoice({ title: 'Des Moines small business support', body_markdown: FRIDAY });
  assert.equal(r.slot, '[Brandon: add your story here]');
  assert.deepEqual(r.replaced, ['I grew up watching small shops in this metro open, struggle, and sometimes close.']);
  assert.match(r.draft.body_markdown, /^\[Brandon: add your story here\] Most of the time it wasn't the product\./m);
  assert.match(r.draft.body_markdown, /That's why we build tools that fit how Iowa crews actually work\./);
  assert.doesNotMatch(r.draft.body_markdown, /grew up/);
});

test('my grandfather, I reread, sitting at my desk: every invented line is caught, a run of them is one slot', () => {
  const body = "Brandon's Take\n\nMy grandfather used to say a walk fixes most things. I reread my own September piece. Sitting at my desk in Urbandale, I noticed the light.\n\nResearch by Berman (2008) found attention improved after a walk in nature.";
  const r = guardOwnerVoice({ title: 'Nature breaks', body_markdown: body });
  assert.equal(r.replaced.length, 3);
  assert.equal((r.draft.body_markdown.match(/add your story here/g) || []).length, 1, 'one slot for the run');
  assert.match(r.draft.body_markdown, /Berman \(2008\)/);
  for (const f of ['caption_facebook', 'caption_instagram', 'caption_linkedin']) {
    const c = guardOwnerVoice({ body_markdown: 'We fix drains.', [f]: "I've watched owners lose a day to this. We fix it in an hour." });
    assert.match(c.draft[f], /^\[Owner: add your story here\] We fix it in an hour\.$/, f);
  }
  const sl = guardOwnerVoice({ body_markdown: 'x', slides: [{ heading: 'I remember my first truck', body: 'We plan routes.' }] });
  assert.equal(sl.draft.slides[0].heading, '[Owner: add your story here]');
});

test("the owner's own words stay first person (answers, ask, note, chat, project)", () => {
  const answers = ownerWordsOf({ plan: { questions: [{ q: 'Why did you start?', a: 'I started Intelligent Analytics because Iowa shops kept losing jobs to missed calls.' }] } });
  const body = 'I started Intelligent Analytics because Iowa shops kept losing jobs to missed calls. I also once rode a camel in Cairo.';
  const r = guardOwnerVoice({ body_markdown: body }, { ownerWordSet: answers, name: 'Brandon' });
  assert.deepEqual(r.replaced, ['I also once rode a camel in Cairo.']);
  assert.match(r.draft.body_markdown, /^I started Intelligent Analytics because/);
  const chat = ownerWordsOf({ revision: { instruction: 'add this', turns: [{ from: 'you', text: 'My dad ran a hardware store in Ankeny for thirty years.' }, { from: 'argus', text: 'I grew up nowhere' }] } });
  assert.equal(guardOwnerVoice({ body_markdown: 'My dad ran a hardware store in Ankeny for thirty years.' }, { ownerWordSet: chat }).replaced.length, 0);
  assert.equal(guardOwnerVoice({ body_markdown: 'I grew up nowhere special.' }, { ownerWordSet: chat }).replaced.length, 1, "IDA's own chat lines are not the owner's words");
  assert.ok(ownerWordsOf({ ownerAsk: 'write about snow routes', project: { instructions: 'never invent my words', documents: [{ text: 'route plan' }] }, plan: { ownerNote: 'shorter' } }).has('routes'));
});

test('business voice, quotes, roman numerals and an existing slot are left alone', () => {
  assert.equal(isFirstPersonSingular('We answer every call within ten minutes.'), false);
  assert.equal(isFirstPersonSingular('Part I covers the research.'), false);
  assert.equal(isFirstPersonSingular('"I want to book online," customers say.'), false);
  assert.equal(isFirstPersonSingular('“Can I pay by card?” is the first question we hear.'), false);
  assert.equal(isFirstPersonSingular("I'm proud of this crew."), true);
  // The reader's voice (IA's FAQ headings, 16 Nov scan): a question, or a reader's question inside a sentence.
  assert.equal(isFirstPersonSingular('### How many procedures do I need before I hire my next employee?'), false);
  assert.equal(isFirstPersonSingular("It answers the commercial question: what do you do, where do you do it, and how do I start."), false);
  // ...but the owner's own "why I" / "where I think" stays caught (no helper verb).
  assert.equal(isFirstPersonSingular("That's part of why I started Intelligent Analytics here instead of somewhere else."), true);
  assert.equal(isFirstPersonSingular('Where I think conventional wisdom gets it wrong is the idea that more touches always win.'), true);
  assert.equal(isFirstPersonSingular('That stuck with me.'), true);
  assert.deepEqual(inventedFirstPerson('[Brandon: add your story here]\nWe plan.'), []);
  assert.equal(guardOwnerVoice({ body_markdown: 'We fix drains fast. Call us today.' }).replaced.length, 0);
});

test('slot words and the name', () => {
  assert.equal(ownerStorySlot('Brandon'), '[Brandon: add your story here]');
  assert.equal(ownerStorySlot(''), '[Owner: add your story here]');
  assert.equal(hasOwnerStorySlot('x [Dana: add your story here] y'), true);
  assert.equal(hasOwnerStorySlot('We add stories here.'), false);
  assert.equal(ownerNameFor({ playbook: "Brandon's Take runs on Mondays" }), 'Brandon');
  assert.equal(ownerNameFor({ draft: { body_markdown: 'We plan.\n- Dana' } }), 'Dana');
  assert.equal(ownerNameFor({}), 'Owner');
});

test('flagged, not a pass: a slotted draft waits in Needs you and never goes out in advance', () => {
  const voice = ownerVoiceStep({ title: 't', body_markdown: FRIDAY }, { layers: { knowledge: { playbookMd: "Friday posts are signed Brandon. Brandon's Take on Mondays." } } });
  assert.equal(voice.slot, '[Brandon: add your story here]');
  const g = markOwnerStory({ verdict: 'pass', escalate: false, qualityPass: true, flags: [], failures: [] }, voice);
  assert.equal(g.verdict, 'quality_fail');
  assert.equal(g.failures[0].rule, OWNER_VOICE_RULE);
  assert.match(g.failures[0].detail, /IDA does not write your own memories, opinions or stories\. Add yours where it says \[Brandon: add your story here\]/);
  assert.doesNotMatch(g.failures[0].detail, /[–—]/);
  const unit = { draft: voice.draft, guardrails: g, escalated: false };
  assert.equal(goesOutInAdvance(unit, 'Approved in advance by Brandon'), false);
  assert.equal(pendingReason(unit, { automaticBy: 'Approved in advance by Brandon' }), 'quality');
  const esc = markOwnerStory({ verdict: 'escalate', escalate: true, flags: [{ rule: 'x' }], failures: [] }, voice);
  assert.equal(esc.verdict, 'escalate');
  assert.equal(esc.flags[1].rule, OWNER_VOICE_RULE, 'an escalated draft shows the note too');
  const clean = { verdict: 'pass', escalate: false, failures: [] };
  assert.equal(markOwnerStory(clean, ownerVoiceStep({ body_markdown: 'We plan routes.' })).verdict, 'pass');
});

const T = 'a1111111-1111-4111-8111-111111111111';
const OUT = 'd4444444-4444-4444-8444-444444444444';
function decisionPool(row) {
  const queries = [];
  return {
    queries,
    request() {
      const req = {
        input() { return req; },
        async query(text) {
          queries.push(text);
          if (/SELECT output_id, content_type, job_key/.test(text)) return { recordset: [row] };
          if (/UPDATE arion\.content_agent_output/.test(text)) return { recordset: [{ affected: 1 }] };
          return { recordset: [] };
        },
      };
      return req;
    },
  };
}
const ROW = { output_id: OUT, content_type: 'social_post', job_key: 'arion.social', title: 'T', body_markdown: '[Brandon: add your story here] We plan.', body_markdown_final: null,
  meta_description: 'm', review_status: 'pending', decision_rule_flags_json: '[]', checks_json: null, captions_json: null, body_html: null };
const ok = async () => ({ ok: true });

test('Approve refuses while a slot is anywhere in the words, by a person or in advance; filled, it goes', async () => {
  for (const inAdvance of [false, true]) {
    const pool = decisionPool(ROW);
    await assert.rejects(
      () => approveOutput(pool, { tenantId: T, outputId: OUT, actor: 'Brandon', inAdvance, previewReady: async () => false, guard: ok, signal: async () => {} }),
      (e) => e instanceof DecisionRefused && e.status === 409 && e.code === 'OWNER_STORY_NEEDED' && /This draft still says \[Brandon: add your story here\]/.test(e.message),
    );
    assert.ok(!pool.queries.some((q) => /UPDATE arion\.content_agent_output/.test(q)), 'nothing written');
  }
  const cap = decisionPool({ ...ROW, body_markdown: 'We plan.', captions_json: '{"instagram":"[Brandon: add your story here] We plan."}' });
  await assert.rejects(
    () => approveOutput(cap, { tenantId: T, outputId: OUT, actor: 'Brandon', previewReady: async () => true, guard: ok, signal: async () => {} }),
    (e) => e.code === 'OWNER_STORY_NEEDED',
  );
  const filled = decisionPool(ROW);
  const out = await approveOutput(filled, { tenantId: T, outputId: OUT, actor: 'Brandon', edits: { body_markdown: 'My first job was fixing phones in Ankeny. We plan.' }, previewReady: async () => false, guard: ok, signal: async () => {} });
  assert.equal(out.review_status, 'edited');
});

test('every draft: draftContentUnit runs the owner-voice check before the guardrails; the prompt names the slot', () => {
  const src = readFileSync(new URL('../lib/contentAgent/drafting.js', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('export async function draftContentUnit'), src.indexOf('export function ownerVoiceStep'));
  const a = body.indexOf('ownerVoiceStep(draft, { ownerAsk, plan, revision, project, layers })');
  const b = body.indexOf('runGuardrails(draft.body_markdown');
  assert.ok(a > 0 && b > a, 'the check runs first, the guardrails read the slotted words');
  assert.match(body, /markOwnerStory\(guardrails, voice\)/);
  assert.match(src, /\[<the owner's first name>: add your story here\]/);
});
