// lib/contentPlan/ownerQuestions.js - the owner's own words (27 Oct 2026).
//
// A planned piece the playbook marks as needing the owner (owner_input) is not
// written by the agent alone. Step one, here: the agent researches the topic,
// writes the first draft in the business's voice (WITHOUT the owner's
// experiences, opinions or quotes, which it cannot know) and asks the owner the
// questions the playbook calls for. The row waits in Needs you ('questions').
// Step two is the ordinary draft (writer.js -> runCycle) with the answers.
//
// How many questions, and what kind, is the playbook's: nothing about one
// business's process is written here. Without a number in the playbook: 5 to
// 8 for an article, 1 to 3 for a short post.
//
// Built because IA's November Brandon's Takes and quote posts were written with
// "Brandon's" memories the agent made up.

import { askForJson, PlanError } from './modelCall.js';
import { businessLayerLines, voiceProfileOfLayers, judgeFactsOf, callClaude, ACTION } from '../contentAgent/drafting.js';
import { withVoiceCheck, makeJudge, avoidWordsOf, voiceFlagsNote } from '../voice/voiceBlock.js';
import { meterAndAudit } from '../argus/callWrapper.js';
import { MODELS } from '../contentAgent/config.js';
import { stripPlaceholders } from '../contentAgent/placeholders.js';
import { seriesOf, cutOwnerSection, splitReviewNotes, REVIEW_NOTES_HEADING } from '../contentAgent/voicePrompt.js';
import { fleschReadingEase, readingTargetOf, readingRewriteInstruction, readingNote } from '../contentAgent/readingEase.js';

// max 10: Brandon, 7 Dec 2026, "give me the 5-10 questions" (a playbook's own number up to 10 is kept).
export const QUESTION_LIMITS = Object.freeze({ min: 1, max: 10 });

export const QUESTION_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  properties: {
    first_draft_markdown: { type: 'string' },
    questions: { type: 'array', items: { type: 'string' } },
  },
  required: ['first_draft_markdown', 'questions'],
});

/**
 * The first-draft step's rules. `label` is the plan row's type: for a piece written AS the owner (their Take) the
 * owner's own section is NEVER written now (9 Dec 2026, Brandon: "It is answering the questions"): the first draft
 * is the research part; the owner's section is written only from the owner's answers, in step two.
 */
export function questionsSystemPrefix({ contentType, layers, label = null }) {
  const social = contentType !== 'blog_post';
  const series = seriesOf(label);
  return [
    `You prepare ${social ? 'a social media post' : 'an article for the website'} of one small business that the OWNER finishes in their own words.`,
    'Your job now is step one of two:',
    '1. Research the topic and write the FIRST DRAFT the playbook below describes (for a post with a research part,',
    series && Array.isArray(layers?.voiceExamples) && layers.voiceExamples.length
      ? '   that part, with real, named, checkable sources). Write it the way the VOICE EXAMPLES below are written, at their reading level.'
      : '   that part, with real, named, checkable sources). Write it in the business\'s voice.',
    '   NEVER write the owner\'s personal experiences, memories, feelings, opinions or quotes, and never write',
    '   "I" as the owner: you do not know them. Where the owner\'s part would go, leave it out: the owner answers the',
    '   questions next and their words are woven in then. NEVER write a placeholder or any text in square brackets.',
    '2. Ask the owner the questions the playbook calls for, specific to THIS topic and THIS draft, never generic.',
    '   Use the playbook\'s number and kinds of questions. If it gives none: 5 to 8 for an article, 1 to 3 for a',
    '   short post. Ask what only the owner can answer: their own experience, their reaction to what the research',
    '   found, where they think the usual advice is wrong, what they would tell a reader. One question per item,',
    '   plain words, no numbering.',
    ...(series ? [
      `3. THIS IS A "${series}" PIECE, WRITTEN AS THE OWNER. Its "## ${series}" section is the owner's own and is written`,
      "   ONLY from the owner's answers, after they answer. So now: do NOT write that section, its heading, a summary of",
      '   what the owner might think, or any answer to your own questions. Stop after the research part. The questions are',
      "   for the owner to answer; never answer them, never suggest answers. Follow the playbook's rules for the questions",
      "   (for example no question about the owner's business or team unless the playbook says so).",
    ] : []),
    ...businessLayerLines(layers),
    '',
    'OUTPUT CONTRACT: return a single JSON object and nothing else:',
    '{ "first_draft_markdown": string, "questions": [string] }',
  ].join('\n');
}

export function questionsUserTurn({ item, whenWords, covered = [] }) {
  const lines = [
    'THIS PIECE IS FROM THE PLAN THE OWNER APPROVED:',
    item.label ? `TYPE (the playbook's own name for it): ${item.label}` : '',
    `TOPIC: ${item.topic}`,
    `PRIMARY KEYWORD: ${item.keyword}`,
    item.brief ? `WHAT THIS PIECE MUST DO: ${String(item.brief).slice(0, 4000)}` : '',
    whenWords ? `IT GOES OUT: ${whenWords}` : '',
    '',
  ].filter((l) => l !== '');
  const seen = (Array.isArray(covered) ? covered : []).slice(0, 40);
  if (seen.length) {
    lines.push('', 'ALREADY COVERED (do not repeat these angles):');
    for (const c of seen) lines.push(`- ${c.title || c.keyword || ''}`);
  }
  lines.push('', 'Write the first draft and the questions now. Return only the JSON object.');
  return lines.join('\n');
}

/** The model's questions, cleaned: plain lines, no numbering, no repeats, at most 10. PURE. */
export function cleanQuestions(list) {
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const q = String(raw || '').replace(/^\s*(?:\d+[.)]|[-*•])\s*/, '').trim().slice(0, 600);
    if (q && !out.some((x) => x.toLowerCase() === q.toLowerCase())) out.push(q);
    if (out.length >= QUESTION_LIMITS.max) break;
  }
  return out;
}

/**
 * Step one for one plan row. THROWS PlanError (plain words) when the model
 * cannot answer or asks nothing.
 * @returns {Promise<{ firstDraft: string, questions: string[] }>}
 */
export async function askOwnerQuestions({ pool, tenantId, item, layers, whenWords, deps = {}, brief = null }) {
  const ask = deps.askForJson || askForJson;
  const { json } = await ask({
    pool, tenantId, roleKey: item.role_key, purpose: 'owner_questions',
    systemPrefix: questionsSystemPrefix({ contentType: item.content_type, layers, label: item.label }),
    userTurn: questionsUserTurn({ item, whenWords, covered: layers?.covered }),
    maxTokens: 16000, timeoutMs: 240_000, effort: 'medium', jsonSchema: QUESTION_SCHEMA,
    ...(deps.callImpl ? { callImpl: deps.callImpl } : {}),
  });
  const questions = cleanQuestions(json?.questions);
  if (!questions.length) {
    throw new PlanError("ARION couldn't come up with questions for this one. Press Write these drafts to try again.", 'no_questions');
  }
  // A placeholder the model wrote anyway never reaches the owner (agent output r3, 9 Dec 2026); nor does an owner's
  // section it wrote before the owner answered (9 Dec 2026): that section comes only from the answers.
  const tidy = (md) => {
    const own = cutOwnerSection(stripPlaceholders(String(md || '').trim()), item.label);
    return { text: splitReviewNotes(own.text).text, cut: own.cut };
  };
  let first = tidy(json?.first_draft_markdown);
  // Reading level (the playbook's target, e.g. "Reading ease above 60 (Flesch)"): scored once; under it, rewritten
  // ONCE with that instruction and scored again. Never a loop.
  const target = readingTargetOf(layers?.knowledge?.playbookMd);
  const score = target ? fleschReadingEase(first.text) : null;
  let final = score;
  let rewrote = false;
  if (target && score != null && score <= target) {
    try {
      const again = await ask({
        pool, tenantId, roleKey: item.role_key, purpose: 'owner_questions_reading',
        systemPrefix: questionsSystemPrefix({ contentType: item.content_type, layers, label: item.label }),
        userTurn: [
          questionsUserTurn({ item, whenWords, covered: layers?.covered }),
          '', 'YOUR FIRST DRAFT:', '<<<DRAFT', first.text, 'DRAFT>>>', '',
          readingRewriteInstruction(score, target),
          'Return the JSON object with the rewritten first_draft_markdown and the SAME questions.',
        ].join('\n'),
        maxTokens: 16000, timeoutMs: 240_000, effort: 'low', jsonSchema: QUESTION_SCHEMA,
        ...(deps.callImpl ? { callImpl: deps.callImpl } : {}),
      });
      const next = tidy(again?.json?.first_draft_markdown);
      if (next.text) { first = { text: next.text, cut: first.cut || next.cut }; rewrote = true; final = fleschReadingEase(first.text); }
    } catch (err) {
      console.warn(`[owner-questions] ${item.item_id}: the reading-level rewrite failed, first pass kept: ${err?.message}`);
    }
  }
  // The voice check every other writer runs (D-IDA-BLOG-OPENS-ON-FAILURE-STATS, 12 Dec 2026): this first draft is the
  // one the owner reads first, and it was the only IDA-written draft that nothing checked against the guardrails (a
  // blog opened on business-closure rates). Patterns, then the judge; flagged, rewritten ONCE; still flagged, noted.
  const voice = await firstDraftVoiceCheck({ pool, tenantId, item, layers, whenWords, text: first.text, ask, deps, tidy, brief, questions });
  if (voice.rewrote && voice.text) first = { text: voice.text, cut: first.cut };
  const notes = [
    readingNote({ first: score, final, target, rewrote }),
    voiceFlagsNote(voice.flags),
    seriesOf(item.label) ? `The "${seriesOf(item.label)}" section is not written yet: it is written only from your answers to the questions below.${first.cut ? ' (A version written before your answers was taken out.)' : ''}` : null,
  ].filter(Boolean);
  const firstDraft = notes.length ? `${first.text}\n\n---\n\n${REVIEW_NOTES_HEADING}\n${notes.map((n) => `- ${n}`).join('\n')}` : first.text;
  return { firstDraft, questions, reading: target ? { target, first: score, final, rewrote } : null };
}

/**
 * The voice check on a first draft (withVoiceCheck: the patterns, the judge on the business's own facts, one rewrite
 * that keeps the questions). Never throws except for "not enough credits"; a failed check keeps the draft as written.
 * @returns {Promise<{ text: string, rewrote: boolean, flags: object[] }>}
 */
export async function firstDraftVoiceCheck({ pool, tenantId, item, layers, whenWords, text, ask, deps = {}, tidy = (md) => ({ text: md }), brief = null, questions = [] }) {
  const profile = voiceProfileOfLayers(layers);
  const avoid = avoidWordsOf(profile);
  const judgeCall = deps.judgeCall || (async ({ system, user, maxTokens }) => {
    const j = await meterAndAudit({
      pool, tenantId, userId: null,
      actionType: item.role_key === 'arion.social' ? ACTION.SOCIAL : ACTION.BLOG,
      provider: 'anthropic', model: MODELS.SCAN, meta: { purpose: 'owner_questions_voice_judge' },
      agentKey: 'arion', roleKey: item.role_key,
      runCall: () => (deps.callImpl || callClaude)({ systemPrefix: system, userTurn: user, model: MODELS.SCAN, maxTokens, effort: null }),
    });
    if (!j?.ok && j?.error?.code === 'insufficient_credits') { const e = new Error('insufficient_credits'); e.code = 'insufficient_credits'; throw e; }
    return j?.ok ? j.result?.text : null;
  });
  try {
    const out = await withVoiceCheck({
      value: text,
      avoid,
      judge: makeJudge({ call: judgeCall, profile, avoid, facts: judgeFactsOf(brief) }),
      echo: { examples: [...(profile.examples || []), ...((layers?.voiceExamples || []).map((e) => e && e.text).filter(Boolean))] },
      textFn: (v) => String(v || ''),
      rewrite: async (instruction, draft) => {
        const again = await ask({
          pool, tenantId, roleKey: item.role_key, purpose: 'owner_questions_voice',
          systemPrefix: questionsSystemPrefix({ contentType: item.content_type, layers, label: item.label }),
          userTurn: [
            questionsUserTurn({ item, whenWords, covered: layers?.covered }),
            '', 'YOUR FIRST DRAFT:', '<<<DRAFT', draft, 'DRAFT>>>', '',
            // The owner is shown these questions as they are (Gate E 12 Dec 2026): the rewrite changes the draft only.
            'THE QUESTIONS THE OWNER WILL ANSWER (they stay exactly as they are; the draft must still fit them):',
            ...questions.map((q) => `- ${q}`), '',
            instruction,
            'Rewrite ONLY first_draft_markdown. Return the JSON object with it and the questions above, unchanged.',
          ].join('\n'),
          maxTokens: 16000, timeoutMs: 240_000, effort: 'low', jsonSchema: QUESTION_SCHEMA,
          ...(deps.callImpl ? { callImpl: deps.callImpl } : {}),
        });
        return tidy(again?.json?.first_draft_markdown).text || null;
      },
    });
    return { text: out.value, rewrote: !!out.rewrote, flags: out.voiceFlags || [] };
  } catch (err) {
    if (err && (err.code === 'insufficient_credits' || err.status === 402)) throw err;
    console.warn(`[owner-questions] ${item.item_id}: the voice check failed, the first draft is kept: ${err?.message}`);
    return { text, rewrote: false, flags: [] };
  }
}

/** The answers block for the final draft's prompt. PURE. Blank answers are left out. */
export function answersLines(questions) {
  const answered = (Array.isArray(questions) ? questions : []).filter((x) => x && x.q && x.a);
  if (!answered.length) {
    return [
      "THE OWNER DID NOT ANSWER THE QUESTIONS. Write the piece without any of the owner's experiences,",
      'opinions or quotes: no first-person story for them, nothing in quotation marks as said by them.',
    ];
  }
  return [
    "THE OWNER'S ANSWERS, in their own words. These are the ONLY source for anything the owner experienced, thinks",
    'or says. Weave them into prose in the owner\'s first-person voice as the playbook says (not a question-and-answer',
    'list). Keep their meaning and their words; tidy grammar only. Add nothing they did not say.',
    ...answered.map((x, i) => `Q${i + 1}: ${x.q}\nA${i + 1}: ${x.a}`),
  ];
}

export default { QUESTION_LIMITS, QUESTION_SCHEMA, questionsSystemPrefix, questionsUserTurn, cleanQuestions, askOwnerQuestions, answersLines, firstDraftVoiceCheck };
