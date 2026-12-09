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
import { businessLayerLines } from '../contentAgent/drafting.js';
import { stripPlaceholders } from '../contentAgent/placeholders.js';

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

export function questionsSystemPrefix({ contentType, layers }) {
  const social = contentType !== 'blog_post';
  return [
    `You prepare ${social ? 'a social media post' : 'an article for the website'} of one small business that the OWNER finishes in their own words.`,
    'Your job now is step one of two:',
    '1. Research the topic and write the FIRST DRAFT the playbook below describes (for a post with a research part,',
    '   that part, with real, named, checkable sources). Write it in the business\'s voice.',
    '   NEVER write the owner\'s personal experiences, memories, feelings, opinions or quotes, and never write',
    '   "I" as the owner: you do not know them. Where the owner\'s part would go, leave it out: the owner answers the',
    '   questions next and their words are woven in then. NEVER write a placeholder or any text in square brackets.',
    '2. Ask the owner the questions the playbook calls for, specific to THIS topic and THIS draft, never generic.',
    '   Use the playbook\'s number and kinds of questions. If it gives none: 5 to 8 for an article, 1 to 3 for a',
    '   short post. Ask what only the owner can answer: their own experience, their reaction to what the research',
    '   found, where they think the usual advice is wrong, what they would tell a reader. One question per item,',
    '   plain words, no numbering.',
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
export async function askOwnerQuestions({ pool, tenantId, item, layers, whenWords, deps = {} }) {
  const ask = deps.askForJson || askForJson;
  const { json } = await ask({
    pool, tenantId, roleKey: item.role_key, purpose: 'owner_questions',
    systemPrefix: questionsSystemPrefix({ contentType: item.content_type, layers }),
    userTurn: questionsUserTurn({ item, whenWords, covered: layers?.covered }),
    maxTokens: 16000, timeoutMs: 240_000, effort: 'medium', jsonSchema: QUESTION_SCHEMA,
    ...(deps.callImpl ? { callImpl: deps.callImpl } : {}),
  });
  const questions = cleanQuestions(json?.questions);
  // A placeholder the model wrote anyway never reaches the owner (agent output r3, 9 Dec 2026).
  const firstDraft = stripPlaceholders(String(json?.first_draft_markdown || '').trim());
  if (!questions.length) {
    throw new PlanError("ARION couldn't come up with questions for this one. Press Write these drafts to try again.", 'no_questions');
  }
  return { firstDraft, questions };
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

export default { QUESTION_LIMITS, QUESTION_SCHEMA, questionsSystemPrefix, questionsUserTurn, cleanQuestions, askOwnerQuestions, answersLines };
