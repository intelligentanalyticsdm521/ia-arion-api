// lib/contentAgent/drafting.js
//
// Task 3 — the drafting pipeline.
//
// Takes a selected topic plus the tenant's learned style and produces a
// structured content unit, or refuses. It never produces something halfway.
//
// AC4 IS THE SHAPE OF THIS FILE: "when SE Ranking or the Claude API is
// unavailable mid-run, the run halts cleanly, logs the failure, and never
// queues partial or garbled content."
//
// That is deliberately the OPPOSITE of the house pattern in lib/aiCopy.js,
// which catches everything and returns `{...fallback, source:'fallback-...'}`
// so the caller always gets something. For onboarding copy that is right — a
// generic About page beats a broken signup. For this agent it is wrong: a
// fallback draft is content in the client's name that nobody wrote, and scope
// 12.9 says "no partial or garbled content is ever queued for review."
//
// So every failure here THROWS. The runner catches, marks the run failed, and
// queues nothing.
//
// MODEL CALLS GO THROUGH meterAndAudit — never raw fetch. That wrapper checks
// the credit balance, enforces the per-call outlier cap, writes
// lumen.ai_call_audit, and debits. Calling Anthropic directly would bypass all
// four and leave the run log lying about what a cycle cost.

import sql from 'mssql';
import { meterAndAudit } from '../argus/callWrapper.js';
import { MODELS, DRAFT, ALLOW_MODEL_FALLBACK } from './config.js';
import { renderStyleContext } from './styleProfile.js';
import { runGuardrails } from './guardrails.js';
import { dropEmptyBlocksMd, seasonOfDay } from './ownerNotes.js';
import { spendGuarded } from './costBreaker.js';
import { jobForContentType } from '../jobChecks.js';
import { linkCandidates } from '../contentPlan/layers.js';
import { answersLines } from '../contentPlan/ownerQuestions.js';
import { guardOwnerVoice, ownerWordsOf, ownerNameFor, OWNER_VOICE_WORDS, OWNER_VOICE_RULE, OWNER_STORY_SLOT_RE, withStorySlots, DRAFT_TEXT_FIELDS, sentencesNotFromAnswers, notYoursNote } from './ownerVoice.js';
import { fieldsPromptLines, resolveTldr, ownerTextOf, demoList } from '../socialPlan/tldr.js';
import { isInfoFamily, infoPromptLines, resolveInfo } from '../socialPlan/infographic.js';
import { wordingRulePromptLines } from '../team/guardrails.js';
import { fixDraft } from './publicWords.js';
import { voiceExampleLines, splitReviewNotes, firstDraftSources, NO_SOURCES_NOTE } from './voicePrompt.js';
import { fleschReadingEase, readingTargetOf, readingTargetLines, readingRewriteInstruction, readingNote } from './readingEase.js';
import { voiceProfileOf, voiceBlockLines, socialShapeLines, avoidWordsOf, withVoiceCheck, voiceFlagsNote, textOf, makeJudge, pickStyle, styleBlockLines, visualPreferenceLine, visualPickOf, visualPickLine } from '../voice/voiceBlock.js';
import { pickOf } from '../voice/voicePicks.js';

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_VERSION = '2023-06-01';

export class DraftingError extends Error {
  constructor(message, code, detail) {
    super(message);
    this.name = 'DraftingError';
    this.code = code;
    this.detail = detail;
  }
}

/** Action types — must match rows in the ARGUS action-pricing table.
 *
 *  Seeded by LUMEN migration 149 (written as 135; renumbered on the line). ⚠ 149
 *  inserts into lumen.argus_action_pricing ONLY, and this repo resolves the
 *  table through lib/argus/tables.js, which prefers argus.action_pricing once the
 *  132 consolidation is in place — as it is on dev and prod. So the rows exist in
 *  the table nobody reads and every metered call here answers unknown_action.
 *  Recorded in MASTER_DEFECT_REGISTER.md 4d; the fix is a LUMEN migration that
 *  seeds the consolidated table, not a second lookup path here. */
export const ACTION = {
  BLOG: 'arion.content_draft',
  SOCIAL: 'arion.social_copy',
  SCAN: 'arion.content_quality_scan',
};

export function actionForContentType(contentType) {
  return contentType === 'blog_post' ? ACTION.BLOG : ACTION.SOCIAL;
}

// ---------------------------------------------------------------------------
// Prompt assembly
// ---------------------------------------------------------------------------

/** The longest playbook / learnings text that goes into the prompt (characters). */
export const PLAYBOOK_MAX = 40_000;
export const LEARNINGS_MAX = 8_000;

/** The playbook and learnings of a layers object (loadLayers nests them under `knowledge`). PURE. */
const playbookOf = (layers) => layers?.knowledge?.playbookMd ?? layers?.playbookMd ?? null;
const learningsOf = (layers) => layers?.knowledge?.learningsMd ?? layers?.learningsMd ?? null;

function layerText(v, max) {
  const t = typeof v === 'string' ? v.trim() : '';
  return t ? t.slice(0, max) : '';
}

/**
 * Does the playbook say how long a piece is? A number of words or characters
 * ("60-120 words", "under 150 words", "about 900 words", "300 characters").
 * When it does, the built-in social length is not given (the playbook wins).
 * PURE.
 */
export function playbookSetsLength(md) {
  const t = String(md || '');
  return /\b\d{1,5}\s*(?:-|\u2013|\u2014|to)\s*\d{1,5}\s*(?:words?|characters?|chars)\b/i.test(t)
    || /\b(?:under|at most|no more than|max(?:imum)?|up to|about|around|roughly|at least|min(?:imum)?)\s*(?:of\s*)?\d{1,5}\s*(?:words?|characters?|chars)\b/i.test(t)
    || /\b\d{1,5}\+?\s*(?:words?|characters?|chars)\b/i.test(t);
}

/** What "how it sounds" says when the business saved no voice. */
export const FALLBACK_VOICE = 'Plain, specific and calm. Short sentences. No hype.';

/**
 * The business's voice profile from its layers (IDA voice phase 1, 10 Dec 2026): the Brief's answers (layers.profile)
 * and LUMEN's voice profile row (layers.voiceRow). `brandVoice` (the drafting input) wins when given. PURE.
 */
export function voiceProfileOfLayers(layers, brandVoice = null) {
  return voiceProfileOf({
    flat: { ...(layers?.profile || {}), ...(brandVoice ? { brandVoice } : {}) },
    toneRow: layers?.voiceRow || null,
    // IDA voice phase 2 (10 Dec 2026): the owner's ranked styles and looks (layers.calibration, lumen.voice_calibration).
    calibration: layers?.calibration || null,
  });
}

/**
 * This draft's style, picked from the owner's ranking by weight (IDA voice phase 2, 10 Dec 2026): social pieces use
 * the social order, blog posts the blog order (else the social one). A piece written AS the owner from their own past
 * pieces (layers.voiceExamples, e.g. Brandon's Take) takes no style: their own words set it. null with no ranking.
 * It goes in the user turn, never the cached prefix. `random` is the test's seam.
 */
export function draftStyleOf(layers, contentType, { brandVoice = null, random = Math.random } = {}) {
  if (Array.isArray(layers?.voiceExamples) && layers.voiceExamples.length) return null;
  return pickStyle(voiceProfileOfLayers(layers, brandVoice), isSocialType(contentType) ? 'social' : 'blog', { random });
}

/**
 * This draft's look (IDA voice phase 2, the two look questions): a picture type and a design, picked from the owner's
 * ranking the same way (a share of drafts tries one outside the top two: "Trying something new"). For a social piece
 * and a blog post's featured image; null for anything else or with nothing ranked. In the user turn, never the
 * cached prefix. PURE but for `random`.
 */
export function draftLookOf(layers, contentType, { brandVoice = null, random = Math.random } = {}) {
  const social = isSocialType(contentType);
  if (!social && contentType !== 'blog_post') return null;
  return visualPickOf(voiceProfileOfLayers(layers, brandVoice), social ? 'social' : 'blog', { random });
}

/**
 * The business's own layers in the stable prefix (scope section 2), as ONE voice block in the design's precedence
 * order (IDA voice phase 1, 10 Dec 2026, reviews/IDA_VOICE_DESIGN_2026-12-10.md section 9): 1 guardrails, 2 the
 * owner's rules + avoid list, 3 the voice profile (who it is, how it sounds, how it asks for work), 4 the style card
 * (phase 2), 5 approved examples, 6 learnings, 7 the playbook. Merged, never a second voice block appended. Stable
 * per business, so it belongs in the cached prefix; nothing volatile here. The playbook is obeyed for length,
 * structure and format, INSIDE the non-negotiable rules and every part before it. PURE.
 */
export function businessLayerLines(layers, playbook = layerText(playbookOf(layers), PLAYBOOK_MAX), { brandVoice = null } = {}) {
  const playbookLines = playbook ? [
    'HOW THIS JOB IS DONE HERE - the role playbook the owner approved. Follow it for length, structure, format,',
    'headings, categories and anything else it says, inside the NON-NEGOTIABLE RULES and every part above (it never',
    'brings back urgency, fear or loss framing, or a call to action the guardrails rule out; where it asks the opening',
    'for a fact or a number, the guardrails above choose which one):',
    '<<<PLAYBOOK', playbook, 'PLAYBOOK>>>',
  ] : [];
  return [
    '',
    ...voiceBlockLines(voiceProfileOfLayers(layers, brandVoice), {
      // 9 Dec 2026 (Brandon, IA's Brandon's Take: "beyond technical and not my branding or voice style ... It isn't
      // reading the old Brandon's Take articles"): the owner's own past pieces of the series as voice examples (read by
      // lib/contentPlan/voiceExamples.js for a piece written as the owner).
      exampleLines: voiceExampleLines(layers?.voiceExamples, layers?.voiceLabel),
      learnings: layerText(learningsOf(layers), LEARNINGS_MAX),
      playbookLines,
      fallbackVoice: FALLBACK_VOICE,
    }),
    // The playbook's reading-ease target.
    ...readingTargetLines(readingTargetOf(playbook)),
  ];
}

/** Where a social piece's on-screen lines and captions are, for the length guard (design section 11). PURE. */
export function socialPartsOf(contentType, draft) {
  if (!isSocialType(contentType) || !draft) return null;
  const captions = CAPTION_CHANNELS.map((ch) => ({ text: draft[`caption_${ch}`], platform: ch })).filter((c) => typeof c.text === 'string' && c.text.trim());
  // A post's body IS its 1-2 on-screen lines; a reel's and a carousel's body is the caption (their lines are screens / slides).
  if (contentType === 'social_post') return { lines: draft.body_markdown || '', captions };
  return { lines: '', captions: [{ text: draft.body_markdown || '', platform: null }, ...captions].filter((c) => String(c.text).trim()) };
}

/**
 * No em dashes in a draft (D-ASK-IDA-SOCIAL-ASK-WROTE-BLOG, 10 Dec 2026: an Ask IDA draft's body had one; the same rule
 * the IDA voice samples use, LUMEN lib/voice/calibration.js noDashes). Told in the prompt, and cleaned after anyway.
 */
export const NO_DASH_RULE = '10. Never use an em dash, or a dash between two phrases. Join the words with a comma, a period, a colon or "and".';

/**
 * One text without em dashes, markdown kept: an em dash (or a spaced en dash or hyphen used as one) between words becomes
 * ", ", one at either end of a line goes, an en dash in a range (3–5) becomes a hyphen. Only within a line, so a list's
 * "- " bullets, a "---" rule and blank lines are untouched. PURE.
 */
const DAY_WORD = '(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day)?\\.?';
const RANGE_DASH = new RegExp(`(\\d(?:[ \\t]*(?:am|pm|a\\.m\\.|p\\.m\\.))?|\\$\\d[\\d,.]*|\\b${DAY_WORD})[ \\t]+[–-][ \\t]+(?=\\$?\\d|${DAY_WORD}\\b)`, 'gi');
export function withoutDashes(text) {
  if (typeof text !== 'string' || !/[—―–]|\S[ \t]+-[ \t]+\S/.test(text)) return text;
  return text
    .replace(/^([ \t]*)[—―]+[ \t]*/gm, '$1')
    .replace(/[ \t]*[—―]+[ \t]*$/gm, '')
    .replace(/[ \t]*[—―]+[ \t]*/g, ', ')
    // A spaced range keeps its meaning (Gate E 12 Dec 2026: "Mon - Fri, 8 am - 5 pm" became "Mon, Fri, 8 am, 5 pm").
    .replace(RANGE_DASH, '$1 to ')
    .replace(/(\S)[ \t]+[–-][ \t]+(?=\S)/g, '$1, ')
    .replace(/–/g, '-')
    .replace(/,[ \t]*,/g, ',')
    .replace(/,[ \t]*([.!?;:])/g, '$1');
}

/** The written fields a draft is saved and published with (title, body, meta, captions, a carousel's slides, a reel's screens). */
const tidyFields = () => new Set(['title', 'body_markdown', 'meta_description', 'first_comment', ...DRAFT_TEXT_FIELDS, ...CAPTION_CHANNELS.map((ch) => `caption_${ch}`)]);

/** A draft as saved: the title, meta and web address trimmed, and no em dashes in any written field. PURE. */
export function tidyDraftWords(draft) {
  if (!draft || typeof draft !== 'object') return draft;
  const next = { ...draft };
  for (const f of tidyFields()) if (typeof next[f] === 'string') next[f] = withoutDashes(next[f]);
  for (const f of ['title', 'meta_description', 'url_slug']) if (typeof next[f] === 'string') next[f] = next[f].replace(/\s+/g, ' ').trim();
  if (Array.isArray(next.slides)) next.slides = next.slides.map((sl) => (sl && typeof sl === 'object' ? { ...sl, heading: withoutDashes(sl.heading), body: withoutDashes(sl.body) } : sl));
  if (Array.isArray(next.screens)) next.screens = next.screens.map((s) => withoutDashes(s));
  return next;
}

/**
 * The STABLE half of the prompt — brand rules, decision rules, output contract.
 *
 * This is the cached prefix (scope 12.3). Prompt caching is prefix-match: any
 * byte change anywhere in it invalidates everything after. So nothing volatile
 * goes in here — no timestamps, no run ids, no keyword. Those belong in the
 * user turn, after the last cache breakpoint.
 *
 * It must also clear ~1024 tokens or it silently will not cache at all.
 */
export function buildSystemPrefix({ brandVoice, contentType, layers = null, tldr = null, holiday = false, brief = null }) {
  const social = isSocialType(contentType);
  const playbook = layerText(playbookOf(layers), PLAYBOOK_MAX);
  // The playbook's own length wins over the built-in social default (scope 3.2).
  const playbookLength = !!playbook && playbookSetsLength(playbook);
  return [
    'You write the website and social content for one small business, in its own voice.',
    'You follow a documented keyword-first process.',
    '',
    'NON-NEGOTIABLE RULES:',
    ...(social ? [
      // A social post is read in a feed, not on a page: no blog structure (D-SOCIAL-POST-BLOG-SHAPED, 16 Oct 2026).
      // IDA voice phase 1 (10 Dec 2026): no "strong hook" formula; a social post is a visual with 1-2 lines (section 11).
      '1. A social post is a VISUAL with one or two short on-screen lines (its SHAPE below), never a paragraph. The first',
      '   line says the point plainly, carrying the idea of the primary keyword in natural words (never forced in word for',
      '   word; no hook formula, no clickbait question). NO headings, no subheadings and no markdown marks (no #, no **, no _).',
    ] : [
      '1. The primary keyword topic must appear in the title, the first 100 words, at least one',
      '   subheading, and the meta description. This is checked mechanically after you write, and a',
      '   natural variant counts (any word order, "launching" for "launch", a plural). NEVER force the exact',
      '   phrase into a sentence where it reads stilted: use the exact words only where they read naturally',
      '   (the title, the web address); elsewhere write the way a person would say it.',
    ]),
    '2. Never name a real client, customer, or competitor.',
    '3. Never claim a product feature exists unless it is explicitly listed as shipped.',
    '4. Never write about political, religious, or otherwise divisive topics.',
    '5. Never make a statistical or research claim you cannot attribute. Name a university, agency or study ONLY when a',
    '   real source for it is given to you in this prompt (SOURCES YOU MAY CITE); otherwise write general advice and name no',
    '   institution, and never write "recent research shows". Never state what the business itself did or does ("we moved',
    '   customers to ...", "our clients saw ...") unless it is in its details or the owner\'s answers given here.',
    '   The same holds for a service, a step or a result: say "we" or "our crew" do ONLY the services listed under WHAT THE',
    '   BUSINESS SELLS, and never describe how the work is done (what the crew pulls, checks, lays, wraps or measures) or what it',
    '   achieves (blocks weeds, lasts all summer) unless the details say so. Write that point as general advice ("a good rule is',
    '   ...") that makes no claim about what the business does, or leave it out. A topic the business does not list (aeration,',
    '   trees and shrubs ...) may be written about as advice only, never as something "we" do or offer.',
    '   This covers titles and headings too: no "Science Update", "What the research says" or "What changed since June" framing,',
    '   and no "free" check, quote, estimate or add-on unless it is listed under APPROVED OFFERS. With no source, write plain general advice.',
    '6. At most one exclamation point in the entire piece.',
    '7. No filler openers ("In today\'s fast-paced world", "In the ever-evolving...").',
    '8. Do not offer legal, medical, tax, or investment advice.',
    // 27 Oct 2026: IA's planned Brandon's Takes and quote posts carried "Brandon's"
    // memories the model made up. The owner's own words come only from the owner.
    "9. Never invent the owner's (or any real person's) experiences, memories, feelings, opinions or quotes.",
    "   Write the owner in the first person, or quote them, ONLY with words from THE OWNER'S ANSWERS when given.",
    "   Otherwise write in the business's voice (\"we\", \"our team\") with no personal story. ONLY in a piece written AS the",
    "   owner (an owner's Take, a co-authored piece, a post signed with the owner's name), where the owner's own story belongs",
    "   and their answers do not give one, write the line [<the owner's first name>: add your story here] instead (the owner",
    "   fills it in). In any other piece (a normal blog post or social post) NEVER write that line or any [placeholder]: write",
    "   it complete in the business's voice. Every first-person sentence is checked against the owner's words after you write.",
    NO_DASH_RULE,
    '',
    ...wordingRulePromptLines(brief),
    // The voice (IDA voice phase 1): one block, guardrails first, then the owner's rules, the voice profile, examples,
    // learnings and the playbook (businessLayerLines). It replaces the old one-line VOICE section.
    ...businessLayerLines(layers, playbook, { brandVoice }),
    '',
    'You write for a reader who is busy and skeptical. Lead with the useful thing.',
    'Prefer specifics over adjectives. If a sentence could appear on any company\'s',
    'blog, delete it and write one that could only appear on this one.',
    '',
    `CONTENT TYPE: ${contentType}`,
    // A reel (IDA runs your social media, approved 16 Nov 2026, question 6): IDA writes the WORDS
    // only; Canvas Studio draws the reel from them by code (lib/socialPlan/visual.js), never a model.
    ...(contentType === 'social_reel' ? [
      '',
      'SHAPE OF A REEL: a short silent video Canvas Studio makes from your words. You write only the words:',
      `"screens": up to ${REEL_SCREENS_MAX} screens of words, ${REEL_WORDS_MAX} words or fewer each, as the playbook's Reels section says`,
      '(its own screen count and words a screen win): the point, then at most one more line. The end screen (logo, web',
      'address, and a button only when the business asks for work) is drawn by code: never write it as a screen. No',
      'hashtags, emoji or links on a screen. cover_image_prompt is the visual brief (a background picture, an on-brand',
      'scene, or a real chart with its source). body_markdown is the default caption: at most one sentence, because a reel has no sound.',
      'The title is a short name for the reel (at most 8 words).',
    ] : []),
    // A social post is a visual with 1-2 lines (Brandon 10 Dec 2026, design section 11): never paragraphs. This shape is
    // above the playbook: a playbook length ("200 to 260 words") never makes a social post a paragraph again.
    ...(contentType === 'social_post' ? [
      '',
      // Design section 13 (Brandon, 10 Dec 2026): one voice, two formats. A planned post names no platform, so the one
      // idea is written as the pair: the Meta card (body_markdown's lines + the Facebook/Instagram captions) and the
      // LinkedIn longer post (caption_linkedin), on the same visual.
      ...socialShapeLines({
        visual: 'cover_image_prompt', line1: 'body_markdown, first line', line2: 'body_markdown, second line',
        caption: 'caption_facebook and caption_instagram', liVisual: 'cover_image_prompt (the same visual)',
        liText: 'caption_linkedin', firstComment: 'first_comment',
      }, { visualPreference: visualPreferenceLine(voiceProfileOfLayers(layers, brandVoice), 'social') }),
      'The title is line 1 as a short name (at most 12 words). No links in the lines; at most three hashtags, at the end',
      'of a caption, or none. No headings, no bullet markers, no bold or italic marks.',
      ...(playbookLength ? ['The playbook\'s word counts are for its other pieces: a social post stays one or two lines.'] : []),
    ] : []),
    ...(contentType === 'social_carousel' ? [
      '',
      'The post CAPTION (body_markdown) is plain text, at most one sentence: no headings, no bold or italic marks.',
      'A carousel is a LinkedIn document post too: caption_linkedin is its hook and a few lines; the slides carry the rest.',
      'cover_image_prompt is the visual brief (a background picture, an on-brand scene, or a real chart with its source).',
    ] : []),
    // An infographic template (20 Nov 2026, SCOPE_TLDR_SOCIAL_TEMPLATES): IDA writes the template's fields; Canvas Studio draws them.
    // An INFOGRAPHIC post (7 Dec 2026, lib/socialPlan/infographic.js): one or two sentences, a picture or a real chart.
    ...(tldr ? (isInfoFamily(tldr) ? infoPromptLines({ holiday }) : fieldsPromptLines(tldr, { demos: demoList() })) : []),
    '',
    'OUTPUT CONTRACT — return a single JSON object and nothing else. No markdown',
    'fences, no commentary before or after:',
    '{',
    '  "title": string,',
    '  "body_markdown": string,',
    ...(contentType === 'social_reel' ? [
      `  "screens": [string] (1 to ${REEL_SCREENS_MAX} screens of words, ${REEL_WORDS_MAX} words or fewer each; never the end screen),`,
    ] : []),
    ...(contentType === 'social_carousel' ? [
      '  "slides": [{"heading": string (max 10 words, the big statement),',
      '              "body": string (one short sentence, max 16 words, the supporting line)}]',
      '     — 3 to 7 slides; slide 1 states the point, the last slide is the takeaway (an ask on it only as the',
      '       guardrails\' rule on asking for work allows; none means none).',
      '     body_markdown then carries the post CAPTION, not the slide copy,',
    ] : []),
    ...(tldr ? ['  "tldr_json": string (the infographic fields above as one JSON object written as a string),'] : []),
    '  "meta_description": string (the length its way of working gives; 150-160 characters when it gives none),',
    '  "url_slug": string (lowercase, hyphenated, no stop words),',
    '  "cover_image_prompt": string (a prompt for an image generator, describing',
    '     the cover image; reference the brand colours if supplied),',
    // Phase 2: the owner's ranked looks, as a preference for the visual brief of every piece (stable per business).
    ...((social || contentType === 'blog_post') && visualPreferenceLine(voiceProfileOfLayers(layers, brandVoice), social ? 'social' : 'blog')
      ? [`     For cover_image_prompt: ${visualPreferenceLine(voiceProfileOfLayers(layers, brandVoice), social ? 'social' : 'blog')}`] : []),
    '  "confidence_note": string (one sentence: what you were unsure about),',
    '  "questions_for_owner": [string] (the questions the playbook says to ask the owner before this kind of',
    '     piece is final, specific to this topic, when THE OWNER\'S ANSWERS are not given yet; otherwise []),',
    '  "publish_at_local": string ("YYYY-MM-DD HH:MM" on the business\'s clock ONLY when the owner said when',
    '     it should go out; otherwise ""),',
    '  "owner_review": boolean (true when the role\'s Playbook says this kind of piece always goes to the owner for',
    '     approval before it goes out, e.g. a co-authored series or Brandon\'s Take; false otherwise),',
    '  "website_category": string (a blog post: the website category the playbook gives, by name; otherwise ""),',
    `  "website_tags": [string] (a blog post: the tags the playbook gives, by name; otherwise [])${social ? ',' : ''}`,
    ...(social ? CAPTION_CONTRACT : []),
    '}',
  ].join('\n');
}

/**
 * A social post's caption per channel (27 Oct 2026,
 * SCOPE_DRAFT_PREVIEW_AND_BUILDER_EDIT section 3). body_markdown stays the
 * default caption; each channel gets its own when it is wanted. The playbook
 * comes first; these are the defaults when it says nothing.
 */
export const CAPTION_CHANNELS = Object.freeze(['facebook', 'instagram', 'linkedin']);
/** A reel's words (question 6's defaults; the playbook's Reels section can say fewer). */
export const REEL_SCREENS_MAX = 3;
export const REEL_WORDS_MAX = 8;
const CAPTION_CONTRACT = [
  '  "caption_facebook": string, "caption_instagram": string, "caption_linkedin": string',
  '     (the post caption written for each channel, plain text; "" when that channel is not wanted.',
  '     One voice, two formats (design sections 11-13): Facebook and Instagram captions are one sentence under 20',
  '     words, the point first (Facebook no hashtags, Instagram up to 5 after it), never paragraphs; LinkedIn is the',
  '     longer post: a one-line hook, then short paragraphs, about 1,300-2,500 characters (a carousel: the hook and a',
  '     few lines), at most 3 hashtags. No link in any caption. The playbook decides which channels and the hashtags,',
  '     never a longer Facebook or Instagram caption. body_markdown stays the default lines),',
  '  "first_comment": string (a link the post needs, only the address, posted as the first comment; "" when none)',
];

/** The longest owner's request a draft carries (Ask ARGUS sends the chat's words). */
export const OWNER_ASK_MAX = 2000;
/** The first draft the owner answered questions about, as the final draft reads it. */
export const FIRST_DRAFT_MAX = 20000;
/** The owner's notes on a first draft, as the final draft reads them (ask-ida-owner-words-1208). */
export const OWNER_NOTES_MAX = 8000;

/** How many already-covered lines and link candidates a draft is shown. */
export const COVERED_MAX = 80;
export const LINKS_MAX = 15;

/** One "already covered" line: date, title, keyword, type. PURE. */
export function coveredLine(c) {
  const day = c?.date ? String(c.date).slice(0, 10) : 'undated';
  const bits = [day, c?.title ? `"${String(c.title).slice(0, 160)}"` : null,
    c?.keyword ? `keyword "${String(c.keyword).slice(0, 100)}"` : null,
    c?.type || null].filter(Boolean);
  return bits.join(' - ');
}

/** The VOLATILE half — changes every run, so it lives after the cache breakpoint. */
/** Names and addresses of the real sources a topic or layer carries (strings, or { name, title, url }). PURE. */
export function sourceNames(list) {
  return (Array.isArray(list) ? list : []).flatMap((x) => (typeof x === 'string' ? [x] : [x?.name, x?.title, x?.url, x?.publisher])).map((x) => String(x || '').trim()).filter(Boolean);
}

/** The sources a piece's first draft named, when it is being finished from one (D-ARION-TAKE-FINAL-STRIPS-SOURCES); else null. PURE. */
export function givenSourcesOf(plan) {
  return plan && plan.ownerInput && plan.firstDraft ? firstDraftSources(plan.firstDraft) : null;
}

/**
 * The owner's topic leads (D-ASK-IDA-SEASON-TOPIC-1210, DEV 10 Dec 2026: gutter cleaning is not on Summit Lawn's service
 * list, so the draft was written about Spring Cleanup instead). The topic is never swapped for another service, offer or
 * season; a topic the business does not list is still written about, as general advice with no "we", and said in
 * confidence_note.
 */
export const TOPIC_LEADS_RULE = 'THE TOPIC LEADS: write about the TOPIC above and nothing else. Never swap it for another service, offer or season, even when the topic is not in WHAT THE BUSINESS SELLS: then still write about the topic itself, as general advice with no "we" or "our crew" doing it, and say in confidence_note that it is not on the business\'s service list.';

/** The season rule for a draft: write for this season, never another one unless the topic or the owner names it. PURE. */
export function seasonRule(season) {
  return `Write for ${season}: never for another season (no spring or fall work in a ${season} piece) unless the topic or the owner names that season.`;
}

export function buildUserTurn({ topic, styleContext, shippedFeatures = [], brief = null, ownerAsk = null, covered = [], links = [], plan = null, project = null, revision = null, today = null, avoidInPrefix = false, voiceStyle = null, voiceLook = null }) {
  const given = givenSourcesOf(plan);
  const lines = [
    `PRIMARY KEYWORD: ${topic.keyword}`,
    topic.rationale ? `WHY THIS TOPIC: ${topic.rationale}` : '',
    topic.intent ? `SEARCH INTENT: ${topic.intent}` : '',
    '',
  ];
  if (styleContext) { lines.push(styleContext, ''); }
  // IDA voice phase 2: this draft's style from the owner's ranking (part 4 of the voice block's order).
  if (voiceStyle) lines.push(...styleBlockLines(voiceStyle), '');
  // And its look, for cover_image_prompt and the visual brief: a picture type and a design from the owner's ranking.
  if (visualPickLine(voiceLook)) lines.push(`THIS DRAFT'S LOOK (for cover_image_prompt and any visual brief): ${visualPickLine(voiceLook)}`, '');
  if (shippedFeatures.length) {
    lines.push(`FEATURES CONFIRMED IN PRODUCTION (only these may be described as existing): ${shippedFeatures.join(', ')}`, '');
  }
  // What the business told us, from its SAVED Brief answers (never a
  // suggestion it has not looked at). Only answers that are set are listed.
  // The offers line is the campaign agent's own, with the same instruction.
  if (brief) {
    const list = (v) => (Array.isArray(v) ? v.filter(Boolean) : []);
    if (brief.whatWeSell?.length) lines.push(`WHAT THE BUSINESS SELLS: ${list(brief.whatWeSell).join(', ')}`);
    if (brief.whereWeWork?.length) lines.push(`WHERE IT WORKS: ${list(brief.whereWeWork).join(', ')}`);
    lines.push(`APPROVED OFFERS (the only offers you may mention): ${list(brief.approvedOffers).length ? list(brief.approvedOffers).join(' | ') : 'none - do not offer any discount or anything free'}`);
    lines.push("Use an offer's words exactly as written.");
    lines.push(`PROOF YOU MAY QUOTE: ${list(brief.approvedProof).length ? list(brief.approvedProof).join(' | ') : 'none - do not quote a customer, a number or an award'}`);
    lines.push('WHAT THE BUSINESS DOES: only the services above. Never write that "we" or "our crew" do a service, a step (what is pulled, checked, laid, wrapped, measured) or a result that is not listed; write it as general advice with no "we", or leave it out.');
    // The voice block in the prefix already carries doNotSay in its AVOID LIST: said once, not twice (IDA voice phase 1).
    if (brief.doNotSay && !avoidInPrefix) lines.push(`WORDS NEVER TO USE: ${brief.doNotSay}`);
    if (brief.noGoList) lines.push(`WORK THE BUSINESS DOES NOT TAKE (never offer it): ${brief.noGoList}`);
    lines.push('Never put a price in the piece, and never promise a place on Google.');
    const cite = [...sourceNames(topic?.sources), ...(given?.lines || [])];
    lines.push(`SOURCES YOU MAY CITE: ${cite.length ? cite.join(' | ') : 'none - name no university, agency or study, and write research-based points as general advice'}`, '');
  }
  // The owner asked for this piece in their own words (Ask ARGUS hands the
  // chat's words to the role as its brief): what they asked for leads, inside
  // every rule above.
  const ask = typeof ownerAsk === 'string' ? ownerAsk.trim().slice(0, OWNER_ASK_MAX) : '';
  if (ask) {
    lines.push('THE OWNER ASKED FOR THIS PIECE, in their own words (write what they asked for, inside every rule above):');
    lines.push(ask, '');
  }
  // The ARGUS AI project the owner is working in: its instructions and its
  // documents are the owner's context for this work (inside every rule above).
  lines.push(...projectLines(project));
  // The owner is changing a draft in the chat: the draft as it stands and what they said.
  lines.push(...revisionLines(revision));
  // D-ASK-IDA-SEASON-TOPIC-1210 (DEV 10 Dec 2026: "a social post about our gutter cleaning visits this month" came back
  // "Spring cleanup visits ... this month"): the draft is told the day and the season it is written in, from the clock.
  if (today) {
    lines.push(`TODAY ON THE BUSINESS'S CLOCK: ${today}`);
    const now = seasonOfDay(today);
    if (now) lines.push(plan?.season && plan.season !== now ? `THE SEASON NOW: ${now}.` : `THE SEASON NOW: ${now}. ${seasonRule(now)}`);
    lines.push('');
  }
  // A piece from the month plan the owner approved: its type, topic and job.
  if (plan) {
    lines.push('THIS PIECE IS FROM THE PLAN THE OWNER APPROVED:');
    if (plan.label) lines.push(`TYPE (the playbook's own name for it): ${plan.label}`);
    if (plan.topic) lines.push(`TOPIC: ${plan.topic}`);
    if (plan.brief) lines.push(`WHAT THIS PIECE MUST DO: ${String(plan.brief).slice(0, OWNER_ASK_MAX)}`);
    if (plan.whenWords) lines.push(`IT GOES OUT: ${plan.whenWords}`);
    if (plan.season && plan.season !== seasonOfDay(today)) lines.push(`THE SEASON IT GOES OUT IN: ${plan.season}. ${seasonRule(plan.season)}`);
    if (plan.topic) lines.push(TOPIC_LEADS_RULE);
    lines.push('');
    // "Rewrite this post" in the Needs you editor: the draft the owner set
    // aside, and what they said to change. The note leads.
    const note = typeof plan.ownerNote === 'string' ? plan.ownerNote.trim().slice(0, OWNER_ASK_MAX) : '';
    if (note) {
      if (plan.setAside && (plan.setAside.title || plan.setAside.body)) {
        lines.push('THE LAST DRAFT FOR THIS PIECE, WHICH THE OWNER SET ASIDE (do not send it back as it was):');
        if (plan.setAside.title) lines.push(`TITLE: ${String(plan.setAside.title).slice(0, 500)}`);
        lines.push('<<<DRAFT', String(plan.setAside.body || '').slice(0, 40000), 'DRAFT>>>');
      }
      lines.push("THE OWNER'S NOTE, in their own words (do what it says; where it differs from the topic or job above, the note wins, inside every rule above):");
      lines.push(note, '');
    }
    if (plan.ownerInput) {
      if (plan.firstDraft && given?.lines.length) {
        // D-ARION-TAKE-FINAL-STRIPS-SOURCES (e2e 9 Dec 2026): the final draft dropped every study the first draft's research
        // named, because none was in SOURCES YOU MAY CITE. The spec: Part 1 cites only sources the research opened, so the
        // first draft's sources ARE the sources: kept exactly, none added.
        lines.push("YOUR FIRST DRAFT (the research part the owner has read; keep its facts and its sources, and finish the piece):",
          String(plan.firstDraft).slice(0, FIRST_DRAFT_MAX), '');
        lines.push('THE SOURCES YOU WERE GIVEN (the research for the first draft opened these). Keep every one exactly as written: cite each where the first draft cites it, and keep the first draft\'s "## Sources" list as written. Add no other source, university, agency, journal or study, and add no detail about these that the first draft does not give:',
          ...given.lines.map((x) => `- ${x}`), '');
      } else if (plan.firstDraft) {
        // Ask IDA pass 5 (Codex r5: the rewrite kept 'NDSU Extension' from the first draft and the guardrail held it): a source
        // is kept only when the business may cite it.
        lines.push('YOUR FIRST DRAFT (the research part the owner has read; keep its facts and finish the piece; keep a source only when it is in SOURCES YOU MAY CITE, else write that point as general advice that names no university, agency or study):',
          String(plan.firstDraft).slice(0, FIRST_DRAFT_MAX), '');
      }
      lines.push(...answersLines(plan.questions), '');
      // The owner's notes on the first draft (ask-ida-owner-words-1208, 8 Dec 2026): read with the answers.
      const notes = typeof plan.notes === 'string' ? plan.notes.trim().slice(0, OWNER_NOTES_MAX) : '';
      if (notes) {
        lines.push("THE OWNER'S NOTES ON YOUR FIRST DRAFT, in their own words (do what they say: where a note differs from the first draft or from the playbook's length or structure, the note wins: 'shorter' means clearly shorter than the first draft. A note never overrides the facts, APPROVED OFFERS, PROOF YOU MAY QUOTE and SOURCES YOU MAY CITE rules: when it asks for something they do not allow, leave that out and make confidence_note one plain sentence that starts 'Left out from your notes:' and says what was left out and why, for example \"the fall aeration special is not one of the offers you allow, so it was left out\" (say 'the offers you allow', never 'the approved offers' or 'the approved offers list'). Anything personal in the notes is the owner's own and may be written in their first person):",
          notes, '');
      }
      // An owner's Take ("Brandon's Take", D-IDA-WRITE-NEVER-STARTED 7 Dec 2026): the rewrite carries the owner's own
      // section under the series' name, from the answers (and notes) only, as the piece's closing section.
      const label = String(plan.label || '').replace(/’/g, "'").trim();
      const answered = (Array.isArray(plan.questions) ? plan.questions : []).some((x) => x && x.q && x.a) || !!notes;
      if (answered && /'s take\b/i.test(label) && !/take[- ]?day/i.test(label)) {
        lines.push(`THE OWNER'S SECTION: the piece must have a section headed exactly "## ${label.slice(0, 80)}", written from the owner's answers and notes above in the owner's first person (nothing they did not say). It is the closing section: the piece ends with it (Brandon, 8 Dec 2026: "re-write it including the ending brandon's take section").`, '');
      }
    }
  }
  // Memory: what this role and the website already said (scope 3.2).
  const seen = (Array.isArray(covered) ? covered : []).slice(0, COVERED_MAX);
  if (seen.length) {
    lines.push('ALREADY COVERED (do not repeat these topics or angles; write something that adds to them):');
    for (const c of seen) lines.push(`- ${coveredLine(c)}`);
    lines.push('');
  }
  const linkList = (Array.isArray(links) ? links : []).filter((l) => l && /^https?:\/\//i.test(String(l.url || ''))).slice(0, LINKS_MAX);
  if (linkList.length) {
    lines.push('PAGES ON THIS WEBSITE YOU MAY LINK TO (real addresses; link only to these, exactly as written, and never make an address up):');
    for (const l of linkList) lines.push(`- ${String(l.title || '').slice(0, 160)}: ${l.url}`);
    lines.push('');
  }
  lines.push(revision ? 'Write the changed piece now. Return only the JSON object.' : 'Write the piece now. Return only the JSON object.');
  return lines.filter((l) => l !== undefined).join('\n');
}

/** The longest project instructions and documents a draft reads (LUMEN caps the documents too). */
export const PROJECT_INSTRUCTIONS_MAX = 4000;
export const PROJECT_DOCS_MAX = 120000;

/** The project block: name, instructions, documents (newest first, cut to the cap). PURE. */
export function projectLines(project) {
  if (!project || typeof project !== 'object') return [];
  const out = [];
  const name = typeof project.name === 'string' ? project.name.trim().slice(0, 200) : '';
  const instructions = typeof project.instructions === 'string' ? project.instructions.trim().slice(0, PROJECT_INSTRUCTIONS_MAX) : '';
  const docs = Array.isArray(project.documents) ? project.documents.filter((d) => d && typeof d.text === 'string' && d.text.trim()) : [];
  if (!name && !instructions && !docs.length) return out;
  out.push(`THE PROJECT THE OWNER IS WORKING IN${name ? `: ${name}` : ''} (the owner's context for this work; it never switches off a NON-NEGOTIABLE RULE).`);
  if (instructions) out.push("THE PROJECT'S INSTRUCTIONS:", instructions);
  let room = PROJECT_DOCS_MAX;
  for (const d of docs) {
    if (room <= 0) break;
    const text = d.text.slice(0, room);
    room -= text.length;
    out.push(`<<<DOCUMENT ${String(d.filename || 'document').slice(0, 200)}`, text, 'DOCUMENT>>>');
  }
  out.push('');
  return out;
}

/** The revision block: the draft as it stands, the conversation, and the change asked for. PURE. */
export function revisionLines(revision) {
  if (!revision || typeof revision !== 'object') return [];
  const cur = revision.current || {};
  const out = [
    'YOU ARE CHANGING YOUR OWN DRAFT. Keep everything the owner did not ask to change; change what they asked.',
    "If they answered your questions, weave their answers in their own words (THE OWNER'S ANSWERS rule) and ask no more.",
    "If they said when it should go out, put it in publish_at_local; if they did not, keep the earlier time:",
    `EARLIER publish_at_local: ${cur.publish_at_local || '""'}`,
    'THE DRAFT AS IT STANDS:',
    `TITLE: ${String(cur.title || '').slice(0, 500)}`,
    `META DESCRIPTION: ${String(cur.meta_description || '').slice(0, 500)}`,
    '<<<DRAFT', String(cur.body_markdown || '').slice(0, 40000), 'DRAFT>>>',
  ];
  // A social post's captions per channel as they stand: kept unless the owner asked to change them.
  const caps = cur.captions && typeof cur.captions === 'object' ? cur.captions : null;
  const capLines = caps ? Object.entries(caps).filter(([, v]) => String(v || '').trim()) : [];
  if (capLines.length) {
    out.push('THE CAPTIONS PER CHANNEL AS THEY STAND (keep each unless the owner asked to change it):',
      ...capLines.map(([ch, v]) => `${ch.toUpperCase()}: ${String(v).slice(0, 3000)}`));
  }
  // A reel's screens as they stand (IDA runs your social media): kept unless the owner asked to change one.
  const screens = Array.isArray(cur.screens) ? cur.screens.filter((x) => String(x || '').trim()) : [];
  if (screens.length) {
    out.push('THE SCREENS OF THE REEL AS THEY STAND (keep each unless the owner asked to change it; return all of them in "screens"):',
      ...screens.map((x, i) => `SCREEN ${i + 1}: ${String(x).slice(0, 200)}`));
  }
  const qs = Array.isArray(cur.questions) ? cur.questions.filter(Boolean) : [];
  if (qs.length) out.push('YOUR QUESTIONS THE OWNER IS ANSWERING:', ...qs.map((q, i) => `${i + 1}. ${q}`));
  const turns = Array.isArray(revision.turns) ? revision.turns.slice(-8) : [];
  if (turns.length) {
    out.push('THE CONVERSATION SO FAR (oldest first):');
    for (const t of turns) out.push(`${t?.from === 'you' ? 'OWNER' : 'ARGUS'}: ${String(t?.text || '').slice(0, 2000)}`);
  }
  out.push("THE OWNER'S CHANGE, in their own words (these are the owner's answers when they answer your questions):",
    String(revision.instruction || '').slice(0, 4000), '');
  return out;
}

// ---------------------------------------------------------------------------
// Mechanical checks — scope 12.4, failure mode F4
// ---------------------------------------------------------------------------

export const REQUIRED_FIELDS = ['title', 'body_markdown', 'meta_description', 'url_slug'];

export function validateShape(draft) {
  const missing = REQUIRED_FIELDS.filter((f) => !draft || !String(draft[f] || '').trim());
  return { ok: missing.length === 0, missing };
}

/** A social post or a carousel (its caption): copy read in a feed, kept as plain text. PURE. */
export function isSocialType(contentType) {
  return contentType === 'social_post' || contentType === 'social_carousel' || contentType === 'social_reel';
}

/**
 * A social body as plain text: heading hashes and bold or italic marks come
 * off (the model is told not to write them; this keeps the saved post plain
 * when it does anyway), line breaks and the words stay. PURE.
 */
export function socialPlainText(body) {
  return String(body || '')
    .split('\n')
    .map((line) => line.replace(/^\s{0,3}#{1,6}\s+/, ''))
    .join('\n')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/(^|[\s(])\*(?!\s)([^*\n]+?)\*(?=[\s).,;:!?]|$)/g, '$1$2')
    .replace(/(^|[\s(])_(?!\s)([^_\n]+?)_(?=[\s).,;:!?]|$)/g, '$1$2')
    .trim();
}

/** The body to save: plain text for social copy, the markdown as written for a blog post. PURE. */
export function bodyToSave(contentType, body) {
  return isSocialType(contentType) ? socialPlainText(body) : dropEmptyBlocksMd(withoutLeadingH1(body));
}

/**
 * A blog body never carries its own top heading: the post's title IS the page
 * heading, so a "# Title" first line made a second one (26 Oct 2026, IA's
 * planned posts; their rule: exactly one H1, the body starts at H2). PURE.
 */
export function withoutLeadingH1(body) {
  const text = String(body || '');
  return text.replace(/^\s*#(?!#)[^\n]*\n+/, '');
}

/**
 * The title a reader sees on the post: the search-results form's site name
 * after a bar comes off ("Pricing a Service Call | Intelligent Analytics" ->
 * "Pricing a Service Call"). The full form stays the SEO title. PURE.
 */
export function postTitleOf(title) {
  const t = String(title || '').trim();
  const cut = t.replace(/\s+\|\s+[^|]{2,80}$/, '').trim();
  return cut || t;
}

/**
 * Keyword placement — SEO Standards 3.2. Purely mechanical, which is why it is
 * checked in code rather than trusted to the model.
 */
export function checkKeywordPlacement(draft, keyword) {
  const kw = String(keyword || '').toLowerCase().trim();
  if (!kw) return { ok: false, missing: ['no keyword supplied'] };

  const title = String(draft.title || '');
  const body = String(draft.body_markdown || '');
  const meta = String(draft.meta_description || '');

  const first100 = body.split(/\s+/).slice(0, 100).join(' ');
  const headings = body.match(/^#{2,6}\s+.*$/gm) || [];

  // A natural variant counts (8 Dec 2026): every word of the keyword, in any order, with plurals and
  // -ing/-ed forms, so "launching an email marketing campaign" places "launch email marketing campaign"
  // and the writer is never pushed into a stilted exact phrase.
  const missing = [];
  if (!keywordPresent(title, kw)) missing.push('title');
  if (!keywordPresent(first100, kw)) missing.push('first 100 words');
  if (!headings.some((h) => keywordPresent(h, kw))) missing.push('a subheading');
  if (!keywordPresent(meta, kw)) missing.push('meta description');

  return { ok: missing.length === 0, missing };
}

const KEYWORD_STOP = new Set(['a', 'an', 'the', 'to', 'of', 'for', 'and', 'in', 'on', 'your', 'with', 'my', 'our', 'how', 'do']);
const stemOf = (w) => (w.length > 4 ? w.replace(/(ing|ed|es|s)$/, '') : w);
const wordsOfText = (t) => String(t || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/** Does `text` carry the keyword: the exact phrase, or every one of its words (any order, any common form)? PURE. */
export function keywordPresent(text, keyword) {
  const t = String(text || '').toLowerCase();
  const kw = String(keyword || '').toLowerCase().trim();
  if (!kw) return false;
  if (t.includes(kw)) return true;
  const stems = wordsOfText(kw).filter((w) => !KEYWORD_STOP.has(w)).map(stemOf);
  if (!stems.length) return false;
  const words = wordsOfText(t);
  return stems.every((st) => words.some((w) => w.startsWith(st)));
}

/** Models sometimes wrap JSON in fences despite instructions. Strip, then parse. */
export function parseDraftJson(text) {
  const clean = String(text || '')
    .replace(/^\s*```(?:json)?\s*/i, '')
    .replace(/```\s*$/, '')
    .trim();
  try {
    return JSON.parse(clean);
  } catch (err) {
    throw new DraftingError(
      'model returned unparseable JSON',
      'unparseable_output',
      `${err.message}. Head: ${clean.slice(0, 300)}`,
    );
  }
}

// ---------------------------------------------------------------------------
// The Anthropic call
// ---------------------------------------------------------------------------

/**
 * One Messages API call, shaped for meterAndAudit's runCall contract.
 *
 * Returns { inputTokens, outputTokens, imageCount, data } so the wrapper can
 * compute a cost basis. Raw fetch rather than the SDK matches this repo's
 * existing convention (lib/aiCopy.js) — the SDK is not a dependency here and
 * adding one to a production API for a single call is not worth the churn.
 */
/**
 * The draft's shape as a JSON schema, sent as the answer's required format
 * (output_config.format): the model's answer is then always well-formed JSON.
 * Without it, long pieces came back with an unescaped quote or a raw line
 * break inside a string and the draft was thrown away (26 Oct 2026: both of
 * IA's planned Brandon's Take posts). The same fields as the output contract
 * in buildSystemPrefix. PURE.
 */
export function draftSchema(contentType = 'blog_post', { tldr = false } = {}) {
  const str = { type: 'string' };
  const properties = {
    title: str, body_markdown: str, meta_description: str, url_slug: str,
    cover_image_prompt: str, confidence_note: str,
    // Content work in an ARGUS AI project chat (27 Oct 2026; migration 102).
    questions_for_owner: { type: 'array', items: str },
    publish_at_local: str,
    // The Playbook says the owner always approves this kind of piece (27 Oct
    // 2026): in Automatic it waits in Needs you instead of going out.
    owner_review: { type: 'boolean' },
    website_category: str,
    website_tags: { type: 'array', items: str },
  };
  // A social post's caption per channel ('' when not wanted; migration 103).
  if (isSocialType(contentType)) {
    for (const ch of CAPTION_CHANNELS) properties[`caption_${ch}`] = str;
    // A link never goes in a social post's body or caption (design section 12): it is the first comment.
    properties.first_comment = str;
  }
  if (tldr) properties.tldr_json = str;
  if (contentType === 'social_reel') properties.screens = { type: 'array', items: str };
  if (contentType === 'social_carousel') {
    properties.slides = {
      type: 'array',
      items: { type: 'object', properties: { heading: str, body: str }, required: ['heading', 'body'], additionalProperties: false },
    };
  }
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}

export async function callClaude({
  systemPrefix, userTurn, model = MODELS.DRAFT,
  maxTokens = DRAFT.MAX_TOKENS, timeoutMs = DRAFT.TIMEOUT_MS,
  apiKey = process.env.ANTHROPIC_API_KEY, fetchImpl = fetch,
  // How hard the model thinks before it answers (low | medium | high; null =
  // the model's own default). The model thinks by default and that thinking
  // spends max_tokens: reading a 41 KB process document at the default spent
  // all 16,000 on thinking and wrote nothing (26 Oct 2026, first setup read).
  effort = DRAFT.EFFORT,
  // A JSON schema the answer must follow (draftSchema); null = free text.
  jsonSchema = null,
}) {
  if (!apiKey) throw new DraftingError('ANTHROPIC_API_KEY is not set', 'no_api_key');

  const res = await fetchImpl(ANTHROPIC_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': ANTHROPIC_VERSION,
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      // Cache the stable rules block. cache_control marks the END of the cached
      // prefix, so everything before it is reused across runs and the volatile
      // user turn sits after it.
      system: [{ type: 'text', text: systemPrefix, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: userTurn }],
      ...((effort || jsonSchema) ? { output_config: {
        ...(effort ? { effort } : {}),
        ...(jsonSchema ? { format: { type: 'json_schema', schema: jsonSchema } } : {}),
      } } : {}),
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    // THROW. Do not return a fallback draft — AC4.
    throw new DraftingError(
      `Anthropic HTTP ${res.status}`,
      'provider_error',
      body.slice(0, 300),
    );
  }

  const body = await res.json();

  // Guard the refusal stop reason before reading content.
  if (body?.stop_reason === 'refusal') {
    throw new DraftingError('model refused the request', 'refusal', JSON.stringify(body?.stop_details || {}));
  }

  const text = (body?.content || [])
    .filter((b) => b?.type === 'text')
    .map((b) => b.text)
    .join('');

  if (!text) {
    throw new DraftingError(
      body?.stop_reason === 'max_tokens' ? 'model ran out of room before it answered' : 'model returned no text content',
      'empty_output', JSON.stringify({ stop_reason: body?.stop_reason, usage: body?.usage || null }).slice(0, 300),
    );
  }

  return {
    inputTokens: body?.usage?.input_tokens || 0,
    outputTokens: body?.usage?.output_tokens || 0,
    imageCount: 0,
    data: {
      text,
      cacheReadTokens: body?.usage?.cache_read_input_tokens || 0,
      cacheCreationTokens: body?.usage?.cache_creation_input_tokens || 0,
      stopReason: body?.stop_reason,
    },
  };
}

// ---------------------------------------------------------------------------
// The pipeline
// ---------------------------------------------------------------------------

/**
 * Draft one content unit.
 *
 * @throws {DraftingError} on any provider or validation failure — the caller
 *         marks the run failed and queues nothing (AC4).
 * @returns {Promise<{draft, guardrails, attempts, audit, escalated}>}
 */
/** The route's own facts for the voice judge: what the business sells, where, its offers and proof. PURE. */
export function judgeFactsOf(brief) {
  if (!brief) return [];
  const list = (v) => (Array.isArray(v) ? v.filter(Boolean).map(String) : []);
  return [
    list(brief.whatWeSell).length ? `Services: ${list(brief.whatWeSell).join(', ')}` : null,
    list(brief.whereWeWork).length ? `Where it works: ${list(brief.whereWeWork).join(', ')}` : null,
    list(brief.approvedOffers).length ? `Offers: ${list(brief.approvedOffers).join(' | ')}` : null,
    list(brief.approvedProof).length ? `Proof: ${list(brief.approvedProof).join(' | ')}` : null,
  ].filter(Boolean);
}

export async function draftContentUnit({
  pool, tenantId, userId = null, topic, styleProfile = null,
  contentType = 'blog_post', brandVoice = null, shippedFeatures = [],
  protectedClientNames = [], approvedClientNames = [], competitorNames = [],
  breaker, callImpl = callClaude, brief = null, ownerAsk = null,
  // The role's layers (lib/contentPlan/layers.js loadLayers) and, for a piece
  // from the month plan, the plan item. Both optional: without them the
  // prompt is the one the weekly run always had.
  layers = null, plan = null,
  // The checks the writer runs on its own draft BEFORE it is saved (8 Dec 2026): { publishBrief (the saved Brief),
  // checkNames, checkCtx } as the runner holds them. null = no self-check (a caller with no Brief).
  selfCheck: selfCheckIn = null,
  // Content work in an ARGUS AI project chat: the project (its instructions and
  // documents, from LUMEN) and, when the owner is changing a draft, the draft
  // and what they said (lib/contentAgent/revise.js). Both optional.
  project = null, revision = null, today = null,
}) {
  if (!breaker) throw new DraftingError('a RunCostBreaker is required — an unmetered run has no ceiling', 'no_breaker');

  const holidayPost = /\bholiday\b/i.test(String(plan?.label || ''));
  const systemPrefix = buildSystemPrefix({ brandVoice, contentType, layers, tldr: plan?.tldr || null, holiday: holidayPost, brief });
  const covered = layers?.covered || [];
  const links = contentType === 'blog_post' && layers?.sitePosts?.length ? linkCandidates(layers.sitePosts, topic.keyword) : [];
  const styleContext = renderStyleContext(styleProfile);
  const actionType = actionForContentType(contentType);

  let attempts = 0;
  let lastValidationDetail = null;
  // One style per draft, kept across its retries (IDA voice phase 2).
  const voiceStyle = draftStyleOf(layers, contentType, { brandVoice });
  const voiceLook = draftLookOf(layers, contentType, { brandVoice });
  // What this draft picked, kept beside it (voice_pick_json): the card says "Trying something new" from it and the
  // owner's decision on the draft moves the weights (lib/voice/voicePicks.js).
  const voicePick = pickOf({ runId: voiceProfileOfLayers(layers, brandVoice)?.calibration?.runId || null, style: voiceStyle, look: voiceLook });

  // One retry on a MECHANICAL failure only (scope 12.4, F4). Provider failures
  // are not retried here — meterAndAudit's runCall already sits behind the
  // shared client's own retry, and re-rolling a 500 is how a retry storm starts.
  while (attempts <= DRAFT.MAX_VALIDATION_RETRIES) {
    attempts += 1;

    let userTurn = buildUserTurn({ topic, styleContext, shippedFeatures, brief, ownerAsk, covered, links, plan, project, revision, today, avoidInPrefix: !!layers?.profile?.doNotSay, voiceStyle, voiceLook });
    if (lastValidationDetail) {
      userTurn += `\n\nYOUR PREVIOUS ATTEMPT FAILED A MECHANICAL CHECK: ${lastValidationDetail}\nFix exactly that and return the JSON again.`;
    }

    const metered = await spendGuarded(breaker, () => meterAndAudit({
      pool,
      tenantId,
      userId,
      actionType,
      provider: 'anthropic',
      model: MODELS.DRAFT,
      meta: { keyword: topic.keyword, content_type: contentType, attempt: attempts },
      // ARION's Blog Posts or Social Media role, whether the weekly flow, a
      // journey step or the owner's "Run it now" started the run.
      agentKey: 'arion', roleKey: jobForContentType(contentType),
      runCall: () => callImpl({ systemPrefix, userTurn, jsonSchema: draftSchema(contentType, { tldr: !!plan?.tldr }) }),
    }));

    if (!metered.ok) {
      // insufficient_credits / unknown_action / provider_error all land here.
      throw new DraftingError(
        `metered call failed: ${metered.error?.code}`,
        metered.error?.code || 'metered_call_failed',
        metered.error?.message,
      );
    }

    let draft = parseDraftJson(metered.result?.text);

    const shape = validateShape(draft);
    if (!shape.ok) {
      lastValidationDetail = `missing required field(s): ${shape.missing.join(', ')}`;
      if (attempts > DRAFT.MAX_VALIDATION_RETRIES) {
        throw new DraftingError('draft missing required fields after retry', 'invalid_shape', lastValidationDetail);
      }
      continue;
    }

    // Keyword placement is BLOG semantics (SEO Standards 3.2: title, first 100
    // words, a subheading, the meta description). Social copy has no
    // subheadings or meta to place a keyword in — running the check on a
    // carousel caption F4-skips perfectly good copy for failing rules that
    // don't apply to it. Found on the first live social run, 2026-08-24.
    let placementNote = null;
    if (contentType === 'blog_post') {
      const placement = checkKeywordPlacement(draft, topic.keyword);
      if (!placement.ok) {
        lastValidationDetail = `primary keyword "${topic.keyword}" missing from: ${placement.missing.join(', ')}`;
        // A rewrite with the owner's own notes and answers is never written a second time for keyword placement (Ask IDA
        // pass 5, Codex r7: the rewrite took a second full Sonnet call, ~15 s more, and the owner gave up waiting): the
        // gap is named on the draft, as after a retry, and the owner sees it in Needs you.
        if (attempts <= DRAFT.MAX_VALIDATION_RETRIES && !plan?.ownerInput) continue;
        // After the retry the draft is KEPT with the gap named, not thrown
        // away: a whole written post was being discarded because an awkward
        // keyword ("approval step automated workflow") would not sit in a
        // heading naturally (26 Oct 2026). Every draft waits for the owner, who
        // sees exactly where the keyword is missing and can fix or skip it.
        placementNote = { rule: 'keyword_placement', detail: `The keyword "${topic.keyword}" is not in: ${placement.missing.join(', ')}.` };
      }
    }

    // Reading level (9 Dec 2026, Brandon: "the article is beyond technical"): the playbook's own reading-ease target
    // ("Reading ease above 60 (Flesch)"). Scored once; under the target the draft is rewritten ONCE with that
    // instruction and scored again (never a loop); both scores go in the review notes (confidence_note).
    let reading = null;
    const readTarget = contentType === 'blog_post' ? readingTargetOf(playbookOf(layers)) : null;
    if (readTarget) {
      const first = fleschReadingEase(splitReviewNotes(draft.body_markdown).text);
      reading = { target: readTarget, first, final: first, rewrote: false };
      if (first != null && first <= readTarget) {
        const again = await spendGuarded(breaker, () => meterAndAudit({
          pool, tenantId, userId, actionType, provider: 'anthropic', model: MODELS.DRAFT,
          meta: { keyword: topic.keyword, content_type: contentType, attempt: attempts, step: 'reading_rewrite' },
          agentKey: 'arion', roleKey: jobForContentType(contentType),
          runCall: () => callImpl({
            systemPrefix,
            userTurn: `${userTurn}\n\nYOUR DRAFT, AS YOU RETURNED IT:\n${JSON.stringify(draft)}\n\n${readingRewriteInstruction(first, readTarget)}\nReturn the whole JSON object again.`,
            jsonSchema: draftSchema(contentType, { tldr: !!plan?.tldr }),
          }),
        }));
        if (again.ok) {
          try {
            const redone = parseDraftJson(again.result?.text);
            if (validateShape(redone).ok) {
              draft = redone;
              reading = { ...reading, rewrote: true, final: fleschReadingEase(splitReviewNotes(redone.body_markdown).text) };
            }
          } catch { /* the first pass stands; its score is still said */ }
        }
      }
    }

    // The owner's own voice (D-AI-INVENTED-FIRST-PERSON, 16 Nov 2026): every
    // first-person sentence the owner did not say becomes the slot
    // "[<name>: add your story here]" and the draft waits in Needs you flagged;
    // Approve refuses it while the slot is there (decisions.js). A check on the
    // words, because the prompt's rule 9 alone did not hold.
    let voice = ownerVoiceStep(draft, { ownerAsk, plan, revision, project, layers });
    draft = voice.draft;

    // The infographic fields IDA wrote (tldr_json), kept only as far as the rules allow (word limits, a source for every
    // number, the owner's words only when verbatim, a demo only from the real list). A template that cannot be kept
    // leaves the draft on today's plain reel or card, with the reason on the draft (never a lost draft).
    if (plan?.tldr && isInfoFamily(plan.tldr)) {
      // An infographic: the look is chosen by code from what IDA wrote. A chart only from a number that stands in what
      // IDA was GIVEN (the plan row, the owner's words, the plan, the business's facts, the project), with its source;
      // anything else is a picture post. The words never include a number nobody gave.
      const { tldr: _family, ...planGiven } = plan;
      const material = [
        JSON.stringify(planGiven), ownerTextOf({ ownerAsk, plan, revision }), topic?.rationale || '', topic?.keyword || '',
        layers?.knowledge?.playbookMd || '', JSON.stringify(layers?.knowledge?.playbookSettings || {}), JSON.stringify(brief || {}), JSON.stringify(project || {}),
      ].join('\n');
      const r = resolveInfo(draft.tldr_json, { label: plan.label, holiday: holidayPost, material, title: draft.title });
      draft = { ...draft, tldr: r.tldr, ...(r.note ? { tldr_note: r.note } : {}) };
    } else if (plan?.tldr) {
      const r = resolveTldr(plan.tldr, draft.tldr_json, {
        ownerText: ownerTextOf({ ownerAsk, plan, revision }), demos: demoList(), competitors: competitorNames,
        holiday: holidayPost,
        take: { owner: ownerNameFor({ draft: { title: `${plan.label || ''} ${draft.title || ''}`, body_markdown: draft.body_markdown }, playbook: playbookOf(layers) }) || '' },
      });
      draft = { ...draft, tldr: r.tldr, ...(r.note ? { tldr_note: r.note } : {}) };
    }

    // The writer checks its own words BEFORE the draft is saved (8 Dec 2026, Brandon: "you wrote
    // this so the fact that it's flagged by you/IDA is a problem"). The same publish guardrails
    // run on what a social post actually publishes (its captions, a reel's screens); a WORDING
    // hit is rewritten once with the rule named. What still fails (and every factual or safety
    // hit) is held for a person by the runner (applyPublishGuard).
    let selfCheck = null;
    if (selfCheckIn && (selfCheckIn.publishBrief || (selfCheckIn.checkNames || []).length)) {
      selfCheck = await fixDraft(draft, {
        contentType, brief: selfCheckIn.publishBrief || null,
        checkNames: selfCheckIn.checkNames || [],
        // The sources the writer really has (its research step), so a cited one is allowed and nothing else is.
        checkCtx: { ...(selfCheckIn.checkCtx || {}), sources: [...((selfCheckIn.checkCtx || {}).sources || []), ...sourceNames(topic?.sources), ...sourceNames(layers?.sources), ...(givenSourcesOf(plan)?.names || [])] },
        escalationCtx: { protectedClientNames, approvedClientNames, competitorNames, shippedFeatures },
        callModel: async (args) => {
          const m = await spendGuarded(breaker, () => meterAndAudit({
            pool, tenantId, userId, actionType, provider: 'anthropic', model: MODELS.DRAFT,
            meta: { keyword: topic.keyword, content_type: contentType, attempt: attempts, step: 'self_check_rewrite' },
            agentKey: 'arion', roleKey: jobForContentType(contentType),
            runCall: () => callImpl(args),
          }));
          if (!m.ok) throw new DraftingError(`rewrite call failed: ${m.error?.code}`, m.error?.code || 'metered_call_failed');
          return m.result?.text;
        },
      });
      draft = selfCheck.draft;
    }

    // The voice check (IDA voice phase 1, 10 Dec 2026, design section 4): likely sales-tone phrases, the avoid list, and
    // on social the 1-2 line / one-sentence caption / no-link guard (sections 11 and 12). A flagged draft is rewritten
    // ONCE with the reason; still flagged, it is kept and the reason goes on the draft (voiceFlags, its flags and its
    // review notes). Never dropped, never blocked. A piece finished from the owner's own answers is not rewritten (its
    // words are the owner's): it is only flagged.
    const voiceProfile = voiceProfileOfLayers(layers, brandVoice);
    const voiceAvoid = avoidWordsOf(voiceProfile);
    // Round 2 (10 Dec 2026): the judge (one Haiku-class call, only when the patterns pass) reads the draft against the
    // guardrails and the business's own facts; the copied-text check reads the examples the prompt showed.
    const judge = plan?.ownerInput ? null : makeJudge({
      profile: voiceProfile, avoid: voiceAvoid, facts: judgeFactsOf(brief),
      call: async ({ system, user, maxTokens }) => {
        const j = await spendGuarded(breaker, () => meterAndAudit({
          pool, tenantId, userId, actionType, provider: 'anthropic', model: MODELS.SCAN,
          meta: { keyword: topic.keyword, content_type: contentType, attempt: attempts, step: 'voice_judge' },
          agentKey: 'arion', roleKey: jobForContentType(contentType),
          runCall: () => callImpl({ systemPrefix: system, userTurn: user, model: MODELS.SCAN, maxTokens, effort: null }),
        }));
        return j.ok ? j.result?.text : null;
      },
    });
    const voice2 = await withVoiceCheck({
      value: draft,
      avoid: voiceAvoid,
      judge,
      echo: { examples: [...(voiceProfile.examples || []), ...((layers?.voiceExamples || []).map((e) => e && e.text).filter(Boolean))] },
      textFn: (d) => textOf([d.title, d.body_markdown, d.meta_description, ...CAPTION_CHANNELS.map((ch) => d[`caption_${ch}`]), d.slides, d.screens]),
      socialFn: (d) => socialPartsOf(contentType, d),
      // A carousel's LinkedIn caption is "the hook and a few lines" by its own prompt, never the 1,300-character post
      // (Gate E 12 Dec 2026: every carousel was flagged short and paid for a rewrite).
      linkedinShortOk: contentType === 'social_carousel',
      rewrite: plan?.ownerInput ? null : async (instruction, d) => {
        const again = await spendGuarded(breaker, () => meterAndAudit({
          pool, tenantId, userId, actionType, provider: 'anthropic', model: MODELS.DRAFT,
          meta: { keyword: topic.keyword, content_type: contentType, attempt: attempts, step: 'voice_rewrite' },
          agentKey: 'arion', roleKey: jobForContentType(contentType),
          runCall: () => callImpl({
            systemPrefix,
            userTurn: `${userTurn}\n\nYOUR DRAFT, AS YOU RETURNED IT:\n${JSON.stringify(d)}\n\n${instruction}\nReturn the whole JSON object again.`,
            jsonSchema: draftSchema(contentType, { tldr: !!plan?.tldr }),
          }),
        }));
        if (!again.ok) return null;
        try {
          const redone = parseDraftJson(again.result?.text);
          return validateShape(redone).ok ? { ...d, ...redone } : null;
        } catch { return null; }
      },
    });
    draft = voice2.value;
    if (voice2.rewrote) {
      // The voice rewrite is a new draft (Gate E 12 Dec 2026): the word checks that ran on the first one run on it
      // again. The owner-voice guard (no invented first person, the story slot) and, on a blog, keyword placement
      // (named on the draft, never a retry). The publish guardrails below and the runner's guard read the final words.
      voice = ownerVoiceStep(draft, { ownerAsk, plan, revision, project, layers });
      draft = voice.draft;
      if (contentType === 'blog_post' && !placementNote && topic?.keyword) {
        const placement = checkKeywordPlacement(draft, topic.keyword);
        if (!placement.ok) placementNote = { rule: 'keyword_placement', detail: `The keyword "${topic.keyword}" is not in: ${placement.missing.join(', ')}.` };
      }
    }
    const voiceFlags = voice2.voiceFlags;
    const voiceNote = voiceFlagsNote(voiceFlags);
    // A link the social post needs goes in the first comment (design section 12); until it has its own place on the
    // draft (phase 2), the owner sees it in the review notes.
    const firstComment = isSocialType(contentType) ? String(draft.first_comment || '').trim().slice(0, 500) : '';
    if (voiceNote || firstComment) {
      draft = { ...draft, confidence_note: [draft.confidence_note, voiceNote, firstComment ? `Link for the first comment: ${firstComment}` : null].filter(Boolean).join('\n') };
    }

    // The review notes are for the owner, never the post (IA_Brandons_Take_Format_Spec_v1 section 10: "clearly marked
    // not part of the post ... removed before publishing"): a block the writer put in a blog body moves to
    // confidence_note (what Needs you shows beside the draft), with the reading-ease score.
    if (contentType === 'blog_post') {
      const rn = splitReviewNotes(draft.body_markdown);
      // A piece finished from a first draft whose research named no source says so (D-ARION-TAKE-FINAL-STRIPS-SOURCES).
      const given = givenSourcesOf(plan);
      const add = [rn.notes, reading ? readingNote(reading) : null, given && !given.lines.length ? NO_SOURCES_NOTE : null].filter(Boolean);
      if (rn.notes != null || add.length) {
        draft = { ...draft, body_markdown: rn.text, confidence_note: [draft.confidence_note, ...add].filter(Boolean).join('\n') };
      }
    }

    // The owner's section, sentence by sentence, against the owner's answers (D-ARION-TAKE-ADDED-SENTENCES-UNLISTED, spec
    // section 6.2): each sentence not drawn from one answer is quoted in the review notes, so the owner sees what is not theirs.
    if (contentType === 'blog_post' && plan?.ownerInput) {
      const answers = [...(Array.isArray(plan.questions) ? plan.questions : []).map((x) => x?.a), typeof plan.notes === 'string' ? plan.notes : null].filter((x) => typeof x === 'string' && x.trim());
      const notYours = answers.length ? notYoursNote(sentencesNotFromAnswers(draft.body_markdown, { label: plan.label, answers })) : null;
      if (notYours) draft = { ...draft, confidence_note: [draft.confidence_note, notYours].filter(Boolean).join('\n') };
    }

    // The words as saved (D-ASK-IDA-SOCIAL-ASK-WROTE-BLOG, 10 Dec 2026): a title with no leading space and no em
    // dashes anywhere (rule 10; the model does not always listen), the same rule the voice samples use.
    draft = tidyDraftWords(draft);

    // Guardrails run on the FINAL text, after all retries. Escalation is not a
    // failure — it is a verdict the caller records and withholds from the queue.
    const guardrails = runGuardrails(draft.body_markdown, {
      contentType, protectedClientNames, approvedClientNames, competitorNames, shippedFeatures,
    });
    if (placementNote) guardrails.failures = [...(Array.isArray(guardrails.failures) ? guardrails.failures : []), placementNote];
    // The voice check's flags travel with the draft (decision_rule_flags_json) as a note, never as a fail.
    if (voiceFlags.length) {
      const note = { rule: 'voice_check', detail: voiceNote, evidence: voiceFlags.map((f) => f.phrase).slice(0, 8) };
      guardrails.failures = [...(Array.isArray(guardrails.failures) ? guardrails.failures : []), note];
      if (guardrails.escalate) guardrails.flags = [...(Array.isArray(guardrails.flags) ? guardrails.flags : []), note];
    }
    markOwnerStory(guardrails, voice);

    return {
      draft,
      guardrails,
      attempts,
      escalated: guardrails.escalate,
      selfCheck: selfCheck ? { rewrote: selfCheck.rewrote, dropped: selfCheck.dropped || [], failed: selfCheck.failed, remaining: selfCheck.remaining } : null,
      voiceFlags,
      voiceRewrote: voice2.rewrote,
      voiceJudged: voice2.judged ? { pass: voice2.judged.pass, reasons: voice2.judged.reasons } : null,
      voicePick,
      audit: metered.audit,
    };
  }

  throw new DraftingError('exhausted drafting attempts', 'exhausted', lastValidationDetail);
}

/**
 * The owner's-voice check on a fresh draft (D-AI-INVENTED-FIRST-PERSON): every
 * first-person sentence the owner did not say (their ask, note, answers, chat
 * words, project instructions and documents) becomes the slot. PURE.
 */
export function ownerVoiceStep(draft, { ownerAsk = null, plan = null, revision = null, project = null, layers = null } = {}) {
  const ownerWordSet = ownerWordsOf({ ownerAsk, plan, revision, project });
  // ask-ida-pass2-1208 item 9 (Codex 8 Dec 2026: the normal blog "Getting Your Lawn Ready for Winter" carried "[Dale: add
  // your story here]"): the owner's story slot belongs ONLY in a piece written as the owner (a Take, a co-authored or
  // signed piece). Any other piece is the business's voice: an invented first-person sentence is taken out and any
  // slot the model wrote is removed, so the piece reads complete.
  if (!writtenAsOwner({ draft, plan })) return withoutOwnerSlots(draft, ownerWordSet);
  return guardOwnerVoice(draft, { ownerWordSet, playbook: playbookOf(layers) });
}

/**
 * Is this piece written AS the owner (their Take, a co-authored or guest piece, a post signed with a name)? From the
 * plan row's label, the draft's title, or a sign-off line ("- Brandon") at the end of the body. PURE.
 */
export function writtenAsOwner({ draft = null, plan = null } = {}) {
  const label = `${plan?.label || ''} ${draft?.title || ''}`.replace(/’/g, "'");
  if (/\b[A-Z][a-z]{1,20}'s take\b|\bco-?authored\b|\bco-?author\b|\bguest (post|piece|column)\b|\bsigned\b|\bletter from\b|\bfrom the owner\b/i.test(label)) return true;
  const body = String(draft?.body_markdown || '').trim();
  return /(?:^|\n)\s*[-–—~]\s*[A-Z][a-z]{1,20}\s*$/.test(body);
}

/** An unfilled "[<name>: add your story here]" anywhere in a text, with the space around it. */
const SLOT_ALL = new RegExp(`[ \\t]*${OWNER_STORY_SLOT_RE.source}[ \\t]*`, 'gi');

/**
 * A piece in the business's voice: every invented first-person sentence is taken out (never a slot), and any slot the
 * model wrote anyway is removed; a line left empty goes. The owner's own words stay. Returns guardOwnerVoice's shape
 * with nothing to flag (replaced: []). PURE (the draft passed in is not changed).
 */
export function withoutOwnerSlots(draft, ownerWordSet = new Set()) {
  if (!draft || typeof draft !== 'object') return { draft, replaced: [], slot: null, removed: [] };
  const MARK = '\u0000SLOT\u0000';
  const removed = [];
  const clean = (text) => {
    // The slots the model wrote go first, then each invented first-person sentence (marked, then dropped).
    const noSlots = String(text).split('\n').map((line) => {
      const hits = line.match(SLOT_ALL);
      if (!hits) return line;
      removed.push(...hits.map((h) => h.trim()));
      return line.replace(SLOT_ALL, ' ').replace(/[ \t]{2,}/g, ' ').trim() || '\u0000GONE\u0000';
    }).join('\n');
    const marked = withStorySlots(noSlots, ownerWordSet, MARK);
    removed.push(...marked.replaced);
    const lines = marked.text.split('\n').map((line) => {
      if (line === '\u0000GONE\u0000') return '';
      if (!line.includes(MARK)) return line;
      return line.split(MARK).join(' ').replace(/[ \t]{2,}/g, ' ').trim();
    });
    // A line emptied by the change goes, and so does a blank line it left doubled.
    return lines.filter((l, i, all) => l.trim() || (i > 0 && all[i - 1].trim())).join('\n').trim();
  };
  const next = { ...draft };
  for (const f of DRAFT_TEXT_FIELDS) if (typeof next[f] === 'string' && next[f]) next[f] = clean(next[f]);
  if (Array.isArray(next.slides)) {
    next.slides = next.slides.map((sl) => {
      if (!sl || typeof sl !== 'object') return sl;
      const out = { ...sl };
      for (const k of ['heading', 'body']) if (typeof out[k] === 'string') out[k] = clean(out[k]);
      return out;
    });
  }
  return { draft: removed.length ? next : draft, replaced: [], slot: null, removed };
}

/**
 * A draft that got a slot waits flagged: the note joins its failures (and its
 * flags when it is escalated anyway), and a not-escalated draft is no longer a
 * pass, so it never goes out in advance (runner.js goesOutInAdvance) and waits
 * in Needs you as "quality". Changes `guardrails` in place and returns it.
 */
export function markOwnerStory(guardrails, voice) {
  if (!guardrails || !voice || !Array.isArray(voice.replaced) || !voice.replaced.length) return guardrails;
  const note = { rule: OWNER_VOICE_RULE, detail: OWNER_VOICE_WORDS.flagged(voice.slot), evidence: voice.replaced.slice(0, 5) };
  guardrails.failures = [...(Array.isArray(guardrails.failures) ? guardrails.failures : []), note];
  if (guardrails.escalate) guardrails.flags = [...(Array.isArray(guardrails.flags) ? guardrails.flags : []), note];
  else { guardrails.verdict = 'quality_fail'; guardrails.qualityPass = false; }
  return guardrails;
}

/**
 * Persist a drafted unit. Escalated units are stored with review_status
 * 'escalated' so the queue endpoint can withhold them (AC2) while they remain
 * fully auditable.
 */
export async function saveOutput(pool, {
  runId, tenantId, siteId = null, contentType, topic, draft,
  guardrails, styleProfileId = null, jobKey = null, briefCited = null,
  // Why it waits when it is saved pending (send_me_first | always_asks |
  // quality), and the check names it ran: approving it later with changed
  // words runs exactly these again (ARGUS employees phase 1).
  heldReason = null, checkNames = null,
  // The month-plan item this draft was written for (migration 100). Only
  // named in the INSERT when there is one, so an unplanned draft writes the
  // same statement it always did.
  planItemId = null,
}) {
  const planned = !!planItemId;
  const r = await pool.request()
    .input('runId', sql.UniqueIdentifier, runId)
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('contentType', sql.NVarChar(40), contentType)
    .input('keyword', sql.NVarChar(300), topic.keyword)
    .input('volume', sql.Int, topic.volume ?? null)
    .input('kd', sql.Decimal(6, 2), topic.difficulty ?? null)
    .input('intent', sql.NVarChar(40), topic.intent || null)
    .input('rationale', sql.NVarChar(sql.MAX), topic.rationale || null)
    .input('title', sql.NVarChar(500), draft.title)
    .input('body', sql.NVarChar(sql.MAX), bodyToSave(contentType, draft.body_markdown))
    .input('meta', sql.NVarChar(500), draft.meta_description)
    .input('slug', sql.NVarChar(400), draft.url_slug)
    .input('imgPrompt', sql.NVarChar(sql.MAX), draft.cover_image_prompt || null)
    .input('styleId', sql.UniqueIdentifier, styleProfileId)
    .input('flags', sql.NVarChar(sql.MAX), JSON.stringify(guardrails.escalate ? guardrails.flags : guardrails.failures))
    .input('note', sql.NVarChar(sql.MAX), draft.confidence_note || null)
    .input('review', sql.NVarChar(20), guardrails.escalate ? 'escalated' : 'pending')
    .input('jobKey', sql.NVarChar(80), jobKey)
    .input('cited', sql.NVarChar(sql.MAX), briefCited ? JSON.stringify(briefCited) : null)
    .input('heldReason', sql.NVarChar(40), guardrails.escalate ? null : heldReason)
    .input('checks', sql.NVarChar(sql.MAX), Array.isArray(checkNames) ? JSON.stringify(checkNames) : null)
    .input('planItemId', sql.UniqueIdentifier, planItemId)
    .query(`
      INSERT INTO arion.content_agent_output
        (run_id, tenant_id, site_id, content_type, primary_keyword, keyword_volume,
         keyword_kd, keyword_intent, keyword_rationale, title, body_markdown,
         meta_description, url_slug, cover_image_prompt, style_profile_id,
         decision_rule_flags_json, confidence_note, review_status, job_key, brief_cited_json,
         held_reason, checks_json${planned ? ', plan_item_id' : ''})
      OUTPUT INSERTED.output_id
      VALUES (@runId, @tenantId, @siteId, @contentType, @keyword, @volume, @kd,
              @intent, @rationale, @title, @body, @meta, @slug, @imgPrompt,
              @styleId, @flags, @note, @review, @jobKey, @cited, @heldReason, @checks${planned ? ', @planItemId' : ''})`);
  return r.recordset[0].output_id;
}

export default {
  DraftingError, ACTION, actionForContentType, buildSystemPrefix, buildUserTurn,
  REQUIRED_FIELDS, validateShape, checkKeywordPlacement, parseDraftJson,
  callClaude, draftContentUnit, saveOutput, ALLOW_MODEL_FALLBACK,
};
