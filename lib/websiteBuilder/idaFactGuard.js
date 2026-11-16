/**
 * lib/websiteBuilder/idaFactGuard.js - the words IDA writes for a website are
 * checked by CODE before anyone is asked to approve them (PLAN_IDA_WORK 7.6,
 * 16 Nov 2026).
 *
 * Brandon, production walk 6 Nov 2026 (memory feedback_ai_website_quality_rules):
 *   "we are not going to make up fake reviews" and never invent facts (prices,
 *   lead times, guarantees, counts, credentials, names, free offers).
 * The prompt says so too, but a model does not always listen, so this is the
 * half that has to hold: a fact in the new words must already be somewhere in
 * what we were given (the site's own words, the Business Profile, the owner's
 * request, the business's own price list). Anything else is refused and the
 * change is never shown.
 *
 *   factProblems(newWords, { known, before })  -> [{ kind, token }]   ([] = clean)
 *   problemWords(problems)                     -> the sentence the owner reads
 *
 * What counts as a fact here (each mutation-tested in test/ida-website-changes.test.mjs):
 *   number    any figure: a price, a time, a phone number, a year, a count, a percentage
 *   email     an email address
 *   link      a web address
 *   review    a review, a rating or a testimonial (never written, whatever was given:
 *             only words the slot ALREADY had may stay)
 *   claim     a credential or promise (licensed, insured, certified, guaranteed, award,
 *             number one, years of experience) the business did not make
 *   offer     a free offer (free quote, free estimate, ...) the business did not make
 *
 * PURE.
 */

import { freeOffersIn, ownerFreeOffers } from './ctaWords.js';

const NUMBER_WORDS = Object.freeze(['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'fifteen', 'twenty', 'thirty', 'forty', 'fifty', 'hundred', 'hundreds', 'thousand', 'thousands', 'million', 'dozen', 'dozens']);
const NUMBER_WORD_RE = new RegExp(`\\b(${NUMBER_WORDS.join('|')})\\b`, 'gi');

const REVIEW_RES = Object.freeze([
  /[\u2605\u2606\u2B50]/u, // star characters
  /\b(?:\d|one|two|three|four|five)[- ]?stars?\b/i,
  /\bstar rat(?:ed|ing)\b/i,
  /\btestimonials?\b/i,
  /\b(?:customer|client)s?\s+(?:say|said|says|love|rave|agree)\b/i,
  /\b(?:our|google|yelp|facebook|customer|client|\d+|five)[- ]?(?:star\s+)?reviews?\b/i,
  /\brated\b/i,
  /["\u201C][^"\u201D]{8,}["\u201D]\s*(?:[-\u2013\u2014,]\s*)?[A-Z][a-z]+(?:\s+[A-Z]\.?)?/, // "quote" - Name
]);

const CLAIM_RES = Object.freeze([
  /\blicen[cs]ed\b/i, /\binsured\b/i, /\bbonded\b/i, /\bcertified\b/i, /\baccredited\b/i,
  /\bguarantee[ds]?\b/i, /\bwarrant(?:y|ies|ied)\b/i, /\baward[- ]?winning\b/i, /\bawards?\b/i,
  /(?:#|no\.?\s*|number\s+)1\b/i, /\bnumber one\b/i, /\bbest in\b/i, /\btop[- ]rated\b/i,
  /\byears? of experience\b/i, /\bin business (?:for|since)\b/i, /\bfamily[- ]owned\b/i, /\bsame[- ]day\b/i,
]);

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const LINK_RE = /\b(?:https?:\/\/|www\.)[^\s<>"']+|\b[a-z0-9-]+\.(?:com|net|org|io|co|us|biz|info|ai)\b(?:\/[^\s<>"']*)?/gi;

const lower = (s) => String(s ?? '').toLowerCase();

/** The figures in a text, normalized ("$45.00" -> "45", "7am" -> "7", "555-0100" -> "5550100"). PURE. */
export function figuresIn(text) {
  const t = String(text ?? '');
  const out = new Set();
  // Phone-like runs first (digits with separators, 7 or more digits): kept whole.
  for (const m of t.matchAll(/\+?\d[\d\s().-]{5,}\d/g)) {
    const digits = m[0].replace(/\D/g, '');
    if (digits.length >= 7) out.add(digits);
  }
  for (const m of t.matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
    let n = m[0].replace(/,/g, '');
    if (/\.0+$/.test(n)) n = n.replace(/\.0+$/, '');
    out.add(n);
  }
  return out;
}

function phoneRuns(text) {
  const out = new Set();
  for (const m of String(text ?? '').matchAll(/\+?\d[\d\s().-]{5,}\d/g)) {
    const digits = m[0].replace(/\D/g, '');
    if (digits.length >= 7) out.add(digits);
  }
  return out;
}

/**
 * What in the new words is not backed by what we were given.
 * @param {string} newWords   the words IDA wrote (one slot, or a new page's words)
 * @param {{ known: string, before?: string }} src
 *        known  = the site's words + the Business Profile + the owner's request + the price list
 *        before = the slot's own words before (a review or claim already there may stay)
 * @returns {Array<{ kind: 'number'|'email'|'link'|'review'|'claim'|'offer', token: string }>}
 */
export function factProblems(newWords, { known = '', before = '' } = {}) {
  const text = String(newWords ?? '');
  const knownText = String(known ?? '');
  const beforeText = String(before ?? '');
  const out = [];
  const seen = new Set();
  const add = (kind, token) => { const k = `${kind}|${lower(token)}`; if (!seen.has(k)) { seen.add(k); out.push({ kind, token: String(token).trim() }); } };

  // Figures: each one must be among the known figures (a phone number whole, or a figure inside one).
  const knownFigures = figuresIn(knownText);
  const knownPhones = phoneRuns(knownText);
  const newPhones = phoneRuns(text);
  for (const p of newPhones) if (!knownPhones.has(p)) add('number', p);
  let scrubbed = text;
  for (const m of text.matchAll(/\+?\d[\d\s().-]{5,}\d/g)) if (m[0].replace(/\D/g, '').length >= 7) scrubbed = scrubbed.replace(m[0], ' ');
  for (const f of figuresIn(scrubbed)) {
    if (knownFigures.has(f)) continue;
    if ([...knownPhones].some((p) => p.includes(f))) continue;
    add('number', f);
  }
  for (const m of text.matchAll(NUMBER_WORD_RE)) {
    if (!new RegExp(`\\b${m[1]}\\b`, 'i').test(knownText)) add('number', m[1]);
  }
  for (const m of text.matchAll(EMAIL_RE)) if (!lower(knownText).includes(lower(m[0]))) add('email', m[0]);
  for (const m of text.matchAll(LINK_RE)) {
    const bare = lower(m[0]).replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '');
    if (EMAIL_RE.test(m[0])) { EMAIL_RE.lastIndex = 0; continue; }
    EMAIL_RE.lastIndex = 0;
    if (!lower(knownText).includes(bare)) add('link', m[0]);
  }
  // Reviews: never written. Only a review line the slot already had may stay as it was.
  for (const re of REVIEW_RES) {
    const m = text.match(re);
    if (m && !re.test(beforeText)) add('review', m[0]);
  }
  // Claims: only one the business already makes (on its site, in its profile or in the request).
  for (const re of CLAIM_RES) {
    const m = text.match(re);
    if (m && !re.test(knownText)) add('claim', m[0]);
  }
  // Free offers: only one the business made.
  const made = ownerFreeOffers(knownText);
  for (const o of freeOffersIn(text)) if (!made.has(o)) add('offer', `free ${o}`);
  return out;
}

const KIND_WORDS = Object.freeze({
  number: 'a figure', email: 'an email address', link: 'a web address', review: 'a review or rating', claim: 'a promise or credential', offer: 'a free offer',
});

/** The sentence the owner reads when IDA's words were refused (no em dashes). PURE. */
export function problemWords(problems) {
  const list = (problems || []).slice(0, 4).map((p) => `${KIND_WORDS[p.kind] || 'a fact'} ("${p.token}")`);
  const reviews = (problems || []).some((p) => p.kind === 'review');
  const lead = reviews
    ? 'IDA never writes reviews or ratings for your website, and'
    : 'IDA only uses facts your business already gave, and';
  return `${lead} the new words had ${list.join(', ')} that we could not find in your website, your Business Profile or your request. Nothing was changed. Tell IDA the fact in your request and ask again.`;
}

export default { factProblems, problemWords, figuresIn };
