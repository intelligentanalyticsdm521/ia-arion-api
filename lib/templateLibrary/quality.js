/**
 * lib/templateLibrary/quality.js - the checks every template-built website
 * passes, in code ($0): IDA Basic's on-brand grade (Brandon, 11 Nov 2026:
 * "They can access the insights and grade content to make sure it's on
 * brand"), reading level, no sentence said twice, no leftover {variable}, no
 * review or rating words, no em dashes, American spelling, and never
 * "tenant" or "credits" on a page (SCOPE_ARION_TEMPLATE_CONTENT_LIBRARY
 * 2026-11-11, "Quality checks").
 *
 * The library checks (lintText) run on the library's OWN words in the test
 * suite, so a variant that claims what a business never said (a guarantee, a
 * license, "family owned", a time) cannot be added. PURE.
 */

import { REVIEW_RE } from './fill.js';
import { normSentence, sentencesIn } from './select.js';

/**
 * Claims the library's own words may never make: each is a fact only the
 * business can give (memory feedback_ai_website_quality_rules: prices, lead
 * times, guarantees, counts, credentials, names). The business's own words
 * may say them, through a {variable}.
 */
export const CLAIM_RES = Object.freeze([
  /\bguarantee/i, /\bwarrant(y|ies)\b/i, /\b(licensed|insured|bonded|certified|accredited)\b/i,
  /\bfamily[- ](owned|run)\b/i, /\blocally owned\b/i, /\bveteran[- ]owned\b/i,
  /\b24\s*\/\s*7\b/i, /\bsame[- ]day\b/i, /\bnext[- ]day\b/i, /\bwithin \d+\b/i, /\b\d+\s*(hours?|days?|weeks?|minutes?)\b/i,
  /\bfree (estimate|quote|inspection|consult)/i, /\$\s*\d/, /\b\d+\s*%/, /\b(cheapest|lowest price|best price|affordable)\b/i,
  /\b(#1|number one|best in|top[- ]rated|award)/i, /\baward[- ]winning\b/i, /\byears of experience\b/i,
  /\beco[- ]friendly\b/i, /\b(green|non[- ]toxic|organic) (products|cleaning|methods)\b/i, /\bemergency\b/i,
  /\bsatisfaction\b/i, /\bhundreds of\b/i, /\bthousands of\b/i, /\bevery (time|job)\b/i,
]);

/** British spellings the library must not use (American spelling only). */
export const BRITISH = Object.freeze(['colour', 'favour', 'neighbour', 'organise', 'organisation', 'realise', 'centre', 'metre', 'licence', 'practise', 'cheque', 'tyre', 'kerb', 'aluminium', 'programme', 'catalogue', 'mould', 'grey', 'labour', 'honour', 'behaviour', 'apologise', 'specialise', 'travelled', 'cancelled', 'enrol']);

/** Words never on a customer's page. */
export const NEVER_WORDS = Object.freeze([/\btenants?\b/i, /\bcredits?\b/i]);

const DASH_RE = /[—–]/;
const BRACE_RE = /[{}]|\[\[|\]\]/;

/** What is wrong with one piece of the library's own words (or a page's). Pure. */
export function lintText(text, { library = false } = {}) {
  const t = String(text || '');
  const out = [];
  if (DASH_RE.test(t)) out.push('em or en dash');
  if (REVIEW_RE.test(t)) out.push('review or rating words');
  for (const re of NEVER_WORDS) if (re.test(t)) out.push(`never on a page: ${re.source}`);
  const low = t.toLowerCase();
  for (const b of BRITISH) if (new RegExp(`\\b${b}`, 'i').test(low)) out.push(`British spelling: ${b}`);
  if (library) for (const re of CLAIM_RES) if (re.test(t)) out.push(`a claim only the business can make: ${re.source}`);
  if (!library && BRACE_RE.test(t)) out.push('a variable left unfilled');
  return out;
}

/** Syllables in a word (the usual vowel-group count, good enough for a grade). Pure. */
export function syllables(word) {
  const w = String(word).toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return 0;
  if (w.length <= 3) return 1;
  const trimmed = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  const groups = trimmed.match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups ? groups.length : 1);
}

/** Flesch-Kincaid grade of a text, or null when it has no words. Pure. */
export function readingGrade(text) {
  const sentences = sentencesIn(text).filter((s) => /[a-z]/i.test(s));
  const words = String(text || '').match(/[A-Za-z][A-Za-z'-]*/g) || [];
  if (!sentences.length || !words.length) return null;
  const syl = words.reduce((n, w) => n + syllables(w), 0);
  return Math.round((0.39 * (words.length / sentences.length) + 11.8 * (syl / words.length) - 15.59) * 10) / 10;
}

const stripTags = (html) => String(html || '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();

/** Every piece of words on a website's pages and parts, with where it is. Pure. */
export function siteWords(site) {
  const out = [];
  const visitWidget = (where, w) => {
    const c = w.content || {};
    const push = (kind, v) => { const t = stripTags(v); if (t) out.push({ where, widget: w.id, type: w.type, kind, text: t }); };
    if (c.text) push('heading', c.text);
    if (c.body) push('body', c.body);
    if (c.title) push('title', c.title);
    if (c.label) push('button', c.label);
    if (c.quote) push('quote', c.quote);
    for (const it of c.items || []) { if (it.title) push('title', it.title); if (it.body) push('body', it.body); if (it.text) push('item', it.text); if (it.label) push('button', it.label); }
  };
  const visitSections = (where, sections) => {
    for (const s of sections || []) for (const col of s.columns || []) for (const w of col.widgets || []) visitWidget(where, w);
  };
  for (const p of site.pages || []) visitSections(p.title, p.sections);
  for (const part of site.parts || []) visitSections(part.name, part.sections);
  return out;
}

/**
 * Sentences said more than once on the website's pages (headings and words;
 * buttons, card titles, menus and the header and footer repeat on purpose). Pure.
 */
export function repeatedSentences(site) {
  const seen = new Map();
  const out = [];
  for (const p of site.pages || []) {
    for (const x of siteWords({ pages: [p] })) {
      // Card titles are labels: a service's name is on its Home card and its Services card on purpose ("Toilet And
      // Faucet Repair" was counted as said twice, 16 Nov 2026). Headings and words are checked.
      if (x.kind === 'button' || x.kind === 'item' || x.kind === 'title') continue;
      for (const s of sentencesIn(x.text)) {
        const k = normSentence(s);
        if (k.split(' ').length < 4) continue; // short headings ("Contact", "Our services") may repeat
        if (seen.has(k)) out.push({ sentence: s, first: seen.get(k), again: p.title });
        else seen.set(k, p.title);
      }
    }
  }
  return out;
}

/** The content checks of one website. Pure. */
export function checkContent(site) {
  const words = siteWords(site);
  const problems = [];
  for (const x of words) for (const p of lintText(x.text)) problems.push({ where: x.where, widget: x.widget, problem: p, text: x.text.slice(0, 120) });
  for (const p of site.pages || []) for (const s of p.sections || []) for (const c of s.columns || []) for (const w of c.widgets || []) {
    if (w.type === 'testimonial' || w.type === 'star-rating' || w.type === 'reviews') problems.push({ where: p.title, widget: w.id, problem: 'a review widget' });
  }
  const repeats = repeatedSentences(site);
  const bodies = words.filter((x) => x.kind === 'body').map((x) => x.text).join(' ');
  return { problems, repeats, grade: readingGrade(bodies) };
}

/**
 * IDA Basic's on-brand grade of a template-built website, in code. Each check
 * passes or not; the score is the share that pass (0-100). Pure.
 * @param {object} a  { site, facts, voice, picks: [{ variant }], library-variant voices by id: voices }
 */
export function gradeOnBrand({ site, facts = {}, voice = null, picks = [], voices = {} }) {
  const content = checkContent(site);
  const all = siteWords(site);
  const home = (site.pages || [])[0];
  const homeWords = home ? siteWords({ pages: [home] }).map((x) => x.text).join(' ') : '';
  const checks = [];
  const add = (id, pass, note) => checks.push({ id, pass: !!pass, note });
  add('name_on_home', !facts.business_name || homeWords.includes(facts.business_name), 'The business name is on the Home page.');
  add('phone_shown', !facts.phone || all.some((x) => x.text.includes(facts.phone)), 'The phone the owner gave is on the website.');
  add('no_unfilled', !content.problems.some((p) => p.problem === 'a variable left unfilled'), 'No {variable} is left on a page.');
  add('no_reviews', !content.problems.some((p) => p.problem === 'review or rating words' || p.problem === 'a review widget'), 'No reviews, ratings or testimonials are written.');
  add('no_dashes', !content.problems.some((p) => p.problem === 'em or en dash'), 'No em dashes.');
  add('no_never_words', !content.problems.some((p) => p.problem.startsWith('never on a page')), 'No platform words on a page.');
  add('no_repeats', content.repeats.length === 0, 'No sentence is said twice.');
  add('reading_level', content.grade == null || content.grade <= 9, `Easy to read (grade ${content.grade ?? 'n/a'}, at most 9).`);
  const shouting = all.some((x) => x.kind !== 'button' && /\b[A-Z]{4,}\b(?:\s+\b[A-Z]{4,}\b){2,}/.test(x.text)) || all.some((x) => /!{2,}/.test(x.text));
  add('calm_voice', !shouting, 'No shouting (all capitals) and no piles of exclamation marks.');
  if (voice) {
    const matched = picks.filter((p) => (voices[p.variant] || []).includes(voice)).length;
    add('voice_match', picks.length === 0 || matched / picks.length >= 0.5, `Written in the owner's voice (${voice}) in ${matched} of ${picks.length} sections.`);
  }
  const passed = checks.filter((c) => c.pass).length;
  return { score: Math.round((passed / checks.length) * 100), checks, grade: content.grade, problems: content.problems, repeats: content.repeats };
}

export default { lintText, readingGrade, syllables, siteWords, repeatedSentences, checkContent, gradeOnBrand, CLAIM_RES, BRITISH, NEVER_WORDS };
