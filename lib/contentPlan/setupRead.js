// lib/contentPlan/setupRead.js — "Set up ARION": read the owner's process
// document (or their interview answers) and PROPOSE how ARION will work.
// NOTHING IS WRITTEN HERE. The Portal shows the proposal ("Here's what I
// understood"), the owner edits it, and platform-api's
// POST /me/agents/arion/setup/confirm writes it (SCOPE_AGENT_KNOWLEDGE_AND_LEARNING 3.1).
//
// The answer:
//   { profile: { <platform business-profile field>: value }   only fields the saved profile has blank
//     roles: { 'arion.blog':   { playbook_md, settings },
//              'arion.social': { playbook_md, settings } },
//     understood: [plain lines], missing: [plain questions] }
//
// The playbook is THE OWNER'S document distilled: their rules and their
// numbers, kept as they wrote them. No business's process is written in this
// file; the model is told to carry the owner's words, never to add a way of
// working of its own. A long document is read whole: past CHUNK_CHARS it is
// read in parts first and the parts' notes are read together.

import { briefFor as seamBriefFor } from '../teamSeam.js';
import { briefValue } from '../jobChecks.js';
import { isValidTimeZone } from '../businessTimeZone.js';
import { askForJson, PlanError } from './modelCall.js';
import { POSTS_LIMITS } from '../roles/contentRoles.js';
import { PLAN_HEADINGS } from '../socialPlan/plan.js';

export const SETUP_ROLES = Object.freeze(['arion.blog', 'arion.social']);
export const MAX_TEXT_CHARS = 1_500_000;
export const CHUNK_CHARS = 350_000;

/** The business-profile fields a setup may fill (platform lib/businessProfile.js names and limits). */
export const PROPOSABLE_PROFILE = Object.freeze({
  industry: 200, description: 2000, tagline: 280, targetAudience: 1000, brandVoice: 500,
  servicesSummary: 2000, idealJob: 1000, idealCustomer: 1000, differentiators: 2000,
  noGoList: 2000, doNotSay: 2000, rulesPlainText: 8000, timeZone: 64,
});

export const DAY_KEYS = Object.freeze(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']);
export const CHANNELS = Object.freeze(['facebook', 'instagram', 'linkedin']); // X was dropped (Brandon, 16 Nov 2026): never planned
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export const SETUP_WORDS = Object.freeze({
  nothing: 'Give ARION your process document, or answer the questions first.',
  tooLong: 'That document is too long to read in one go. Split it into parts under 1.5 million characters.',
  briefUnreadable: "I couldn't read your saved business details, so I can't tell which ones are still blank. Nothing was read. Try again in a minute.",
  capped: (role, asked, max) => `Your document asks for ${asked} ${role === 'arion.blog' ? 'blog posts' : 'social posts'} a week. ARION writes up to ${max} a week, so it is set to ${max}.`,
});

/** A day key from 'Tuesday', 'tue', 'Tues'. PURE. */
export function dayKey(v) {
  const s = String(v || '').trim().toLowerCase().slice(0, 3);
  return DAY_KEYS.includes(s) ? s : null;
}

/** "9am", "9:00", "14:30", "2 pm" -> 'HH:MM', or null. PURE. */
export function timeKey(v) {
  const s = String(v || '').trim().toLowerCase().replace(/\s+/g, '');
  const m = /^(\d{1,2})(?::(\d{2}))?(am|pm)?$/.exec(s);
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  if (m[3] === 'pm' && h < 12) h += 12;
  if (m[3] === 'am' && h === 12) h = 0;
  const out = `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
  return TIME.test(out) ? out : null;
}

/**
 * The role settings a setup may propose: ONLY the role's own job settings
 * (platform-api lib/team/learning.js LEARNABLE and the job's vars; platform
 * refuses any other name) and the mode. Everything else the owner said about
 * the schedule (which days, which times, how long before a topic comes back,
 * picture sizes, which social accounts) stays in the playbook text, which the
 * planner reads.
 */
export const ROLE_SETTING_KEYS = Object.freeze({
  'arion.blog': Object.freeze(['mode', 'posts_per_week', 'run_day', 'run_time', 'seed_topics', 'tone_blog']),
  'arion.social': Object.freeze(['mode', 'posts_per_week', 'run_day', 'run_time', 'post_time', 'seed_topics',
    'tone_facebook', 'tone_instagram', 'tone_google', 'tone_linkedin']),
});
export const TONES = Object.freeze(['plain', 'friendly', 'expert', 'upbeat']);

/**
 * The settings a role's playbook carries, checked: only the role's own names,
 * each in its own shape; anything else is dropped. Returns { settings, notes }. PURE.
 */
export function cleanSettings(roleKey, raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const allowed = ROLE_SETTING_KEYS[roleKey] || [];
  const out = {};
  const notes = [];
  const mode = String(r.mode || '').toLowerCase();
  if (mode === 'automatic' || mode === 'auto') out.mode = 'automatic';
  else if (mode === 'review' || mode.includes('ask') || r.review_first === true) out.mode = 'review';
  if (r.review_first === true) out.mode = 'review';
  const limits = POSTS_LIMITS[roleKey] || { min: 1, max: 7 };
  const ppw = Number(r.posts_per_week);
  if (Number.isFinite(ppw) && ppw > 0) {
    const n = Math.round(ppw);
    out.posts_per_week = Math.min(limits.max, Math.max(limits.min, n));
    if (n > limits.max) notes.push(SETUP_WORDS.capped(roleKey, n, limits.max));
  }
  if (dayKey(r.run_day)) out.run_day = dayKey(r.run_day);
  if (timeKey(r.run_time)) out.run_time = timeKey(r.run_time);
  if (timeKey(r.post_time)) out.post_time = timeKey(r.post_time);
  const seeds = (Array.isArray(r.seed_topics) ? r.seed_topics : []).map((t) => String(t || '').trim().slice(0, 80)).filter(Boolean);
  if (seeds.length) out.seed_topics = [...new Set(seeds)].slice(0, 10);
  for (const k of Object.keys(r)) {
    if (k.startsWith('tone_') && TONES.includes(String(r[k]).toLowerCase())) out[k] = String(r[k]).toLowerCase();
  }
  for (const k of Object.keys(out)) if (!allowed.includes(k)) delete out[k];
  return { settings: out, notes };
}

/** Only fields the saved profile has blank, clipped to the field's own limit. PURE. */
export function blankProfileOnly(proposed, brief) {
  const out = {};
  const p = proposed && typeof proposed === 'object' ? proposed : {};
  for (const [field, max] of Object.entries(PROPOSABLE_PROFILE)) {
    const v = p[field];
    if (typeof v !== 'string' || !v.trim()) continue;
    const saved = briefValue(brief, field);
    if (saved != null && String(saved).trim() !== '') continue;   // the owner's saved answer stands
    if (field === 'timeZone' && !isValidTimeZone(v.trim())) continue;
    out[field] = v.trim().slice(0, max);
  }
  return out;
}

/** The interview answers as text: [{question, answer}] or { question: answer }. PURE. */
export function answersText(answers) {
  if (!answers) return '';
  const rows = Array.isArray(answers)
    ? answers.map((a) => [a?.question ?? a?.key ?? '', a?.answer ?? a?.value ?? ''])
    : Object.entries(answers);
  return rows
    .map(([q, a]) => [String(q || '').trim(), Array.isArray(a) ? a.join(', ') : String(a ?? '').trim()])
    .filter(([, a]) => a)
    .map(([q, a]) => `QUESTION: ${q}\nANSWER: ${a}`)
    .join('\n\n');
}

const plainList = (v, n = 30) => (Array.isArray(v) ? v : []).map((x) => String(x || '').trim()).filter(Boolean).slice(0, n).map((x) => x.slice(0, 400));

/**
 * The Social plan's own lines (IDA runs your social media, approved 16 Nov 2026,
 * scope 4.2): the arion.social playbook is written under the plan's headings, in
 * the owner's words, and nothing about the day, the time or the switch is
 * decided here (IDA never picks them; the owner does on the switch-on card).
 */
export function socialPlanLines() {
  return [
    '',
    'THIS IS A SOCIAL PLAN: write ONLY the arion.social playbook ("arion.blog" gets an empty playbook_md and no settings).',
    `Write it under these headings, in this order, each as "## <heading>": ${PLAN_HEADINGS.join(' | ')}.`,
    'Under each heading put only what the owner said (their words, their numbers, their account names, their series,',
    'formats, how often, which accounts, when a series ends, the link). Leave a heading out when the owner said nothing for it.',
    'Series: one line per series, as "- <name>: <what it is>; format <reel, post or carousel>; <how often>; <which accounts>; <when it ends>; <link>".',
    'Reels: the length, sound, screens, words per screen, the end screen and its call to action, which Canvas templates, as the owner said them.',
    'Pictures: say "AI pictures: yes" ONLY when the owner asked for AI pictures; otherwise "Canvas Studio templates and the brand kit. AI pictures: no."',
    'Approvals: "Ask me first" unless the owner said some posts may go on their own.',
    'Never invent a result, a number, a review, a client name or a price. Never write "free call"; a call is a "discovery call" only if the owner said so.',
    'Settings: never "mode", "run_day" or "run_time" (the owner picks the day, the time and the switch later).',
  ];
}

export function setupSystemPrefix({ blankFields, social = false }) {
  return [
    'You set up ARION, the website-writing assistant of one small business, from what its owner gave you:',
    'either their own process document or their answers to a few questions.',
    '',
    'ARION has two roles:',
    '- arion.blog: writes the blog posts on the business\'s website',
    '- arion.social: writes the business\'s social media posts',
    '',
    'YOUR JOB: turn what the owner gave you into, for each role, a PLAYBOOK the owner can read and edit,',
    'plus the few schedule settings, plus any business details the owner\'s saved profile is missing.',
    '',
    'RULES:',
    '1. The playbook is THE OWNER\'S way of working, distilled. Keep their own rules, numbers, names, lengths,',
    '   structures, post types, categories, tags, days, times and examples exactly as they wrote them.',
    '   Never add a way of working of your own, and never soften or drop one of their rules.',
    '2. Write each playbook in markdown, in plain words, with short headings (for example: Who we write for,',
    '   What we write, Types of post, Length and structure, Schedule, Website categories and tags, Pictures,',
    '   Words and topics to avoid, Review before posting, Examples). Leave out a heading that has nothing.',
    '3. Things that apply to both roles go in both playbooks.',
    '4. A business detail goes in "profile" ONLY when the document says it AND it is one of these blank fields:',
    `   ${blankFields.length ? blankFields.join(', ') : '(none: every field is already saved, so "profile" is {})'}.`,
    '   Use the owner\'s own words. Never guess a detail the document does not give.',
    '5. "understood" lists, in plain short sentences, the main things you took from it.',
    '6. "missing" lists, as plain questions to the owner, what ARION still needs to know to do the job well.',
    '7. Plain words only. American spelling.',
    '',
    'SETTINGS (each optional; only what the owner said; no other names):',
    '  mode: "review" (the owner approves every post first) or "automatic"',
    '  posts_per_week: a number (blog 1 to 3, social 1 to 7)',
    '  run_day: one of sun mon tue wed thu fri sat (the day it writes)',
    '  run_time: "HH:MM" 24-hour (the time it writes)',
    '  post_time: (social only) "HH:MM", the usual time a post goes out',
    '  seed_topics: up to 10 short topics to lean towards',
    '  tone_blog (blog) or tone_facebook, tone_instagram, tone_google, tone_linkedin (social): plain, friendly, expert or upbeat',
    'Everything else about the schedule (which days and times posts go out, how long before a topic may come',
    'back, picture sizes, which social accounts each post goes to) goes in the playbook text, under Schedule.',
    '',
    'OUTPUT CONTRACT: return a single JSON object and nothing else, no markdown fences:',
    '{',
    '  "profile": { "<field>": string },',
    '  "roles": {',
    '    "arion.blog":   { "playbook_md": string, "settings": { ... } },',
    '    "arion.social": { "playbook_md": string, "settings": { ... } }',
    '  },',
    '  "understood": [string],',
    '  "missing": [string]',
    '}',
    ...(social ? socialPlanLines() : []),
  ].join('\n');
}

const DISTILL_PREFIX = [
  'You are reading one part of a small business owner\'s long process document.',
  'Copy out, as notes, everything in this part about: the business, who it writes for, how its blog posts',
  'and social media posts are planned, written, scheduled and reviewed, its rules, numbers, lengths,',
  'post types, categories, tags, pictures, words or topics to avoid, and examples.',
  'Keep the owner\'s own words and numbers exactly. Leave out everything else.',
  'Return a single JSON object and nothing else: { "notes": string }',
].join('\n');

/**
 * Read the document or the answers and propose. Writes nothing.
 * @returns {Promise<{ profile, roles, understood, missing }>}
 * @throws {PlanError} with a plain sentence
 */
export async function readSetup({ pool, tenantId, userId = null, text = '', filename = null, answers = null, social = false, deps = {} }) {
  const briefFor = deps.briefFor || seamBriefFor;
  const ask = deps.askForJson || askForJson;
  const doc = typeof text === 'string' ? text.trim() : '';
  const qa = answersText(answers);
  if (!doc && !qa) throw new PlanError(SETUP_WORDS.nothing, 'nothing_to_read', 400);
  if (doc.length > MAX_TEXT_CHARS) throw new PlanError(SETUP_WORDS.tooLong, 'too_long', 413);

  const read = await briefFor(tenantId);
  if (!read || read.ok !== true || !read.brief) throw new PlanError(SETUP_WORDS.briefUnreadable, 'brief_unreadable', 503);
  const brief = read.brief;
  const blankFields = Object.keys(PROPOSABLE_PROFILE).filter((f) => {
    const v = briefValue(brief, f);
    return v == null || String(v).trim() === '';
  });

  // A long document is read in parts first; the parts' notes are read together.
  let source = doc;
  if (doc.length > CHUNK_CHARS) {
    const notes = [];
    for (let i = 0; i < doc.length; i += CHUNK_CHARS) {
      const part = doc.slice(i, i + CHUNK_CHARS);
      const { json } = await ask({
        pool, tenantId, userId, purpose: 'agent_setup_read_part', systemPrefix: DISTILL_PREFIX,
        userTurn: `PART ${Math.floor(i / CHUNK_CHARS) + 1} OF THE DOCUMENT${filename ? ` "${filename}"` : ''}:\n<<<\n${part}\n>>>`,
        maxTokens: 16000,
      });
      if (typeof json.notes === 'string' && json.notes.trim()) notes.push(json.notes.trim());
    }
    source = notes.join('\n\n');
  }

  const userTurn = [
    doc ? `THE OWNER'S DOCUMENT${filename ? ` ("${String(filename).slice(0, 200)}")` : ''}${doc.length > CHUNK_CHARS ? ' (read in parts; these are its notes)' : ''}:\n<<<\n${source}\n>>>` : '',
    qa ? `THE OWNER'S ANSWERS:\n<<<\n${qa}\n>>>` : '',
    'Set ARION up from this now. Return only the JSON object.',
  ].filter(Boolean).join('\n\n');

  const { json } = await ask({
    pool, tenantId, userId, purpose: 'agent_setup_read',
    systemPrefix: setupSystemPrefix({ blankFields, social }), userTurn, maxTokens: 16000,
  });

  const roles = {};
  const missing = plainList(json.missing);
  for (const roleKey of social ? ['arion.social'] : SETUP_ROLES) {
    const r = json.roles?.[roleKey] || {};
    const playbook = typeof r.playbook_md === 'string' ? r.playbook_md.trim().slice(0, 60_000) : '';
    const cleaned = cleanSettings(roleKey, r.settings);
    // A Social plan from the Ask IDA chat never carries the switch, the day or the time.
    const settings = social ? withoutSwitch(cleaned.settings) : cleaned.settings;
    const notes = cleaned.notes;
    missing.push(...notes);
    roles[roleKey] = { playbook_md: playbook, settings };
  }
  return {
    profile: blankProfileOnly(json.profile, brief),
    roles,
    understood: plainList(json.understood),
    missing: missing.slice(0, 40),
  };
}

/** The settings without the switch, the day and the time (IDA never picks them). PURE. */
export function withoutSwitch(settings) {
  const { mode: _m, run_day: _d, run_time: _t, enabled: _e, ...rest } = settings && typeof settings === 'object' ? settings : {};
  return rest;
}

/**
 * The Social plan from an Ask IDA chat (the chat is the "document"): the same
 * reader and the same proposal shape as Set up ARION, for arion.social only,
 * under the plan's headings. Writes nothing. A web read (getida.ai for IA's
 * IDA series) arrives inside `text` as quoted lines; nothing else is read here.
 */
export async function readSocialPlan({ pool, tenantId, userId = null, text = '', filename = null, deps = {} }) {
  return readSetup({ pool, tenantId, userId, text, filename, social: true, deps });
}

export default { SETUP_ROLES, PROPOSABLE_PROFILE, readSocialPlan, withoutSwitch, socialPlanLines, ROLE_SETTING_KEYS, SETUP_WORDS, dayKey, timeKey, cleanSettings, blankProfileOnly, answersText, setupSystemPrefix, readSetup };
