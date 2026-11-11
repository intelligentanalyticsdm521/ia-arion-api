// lib/websiteBuilder/ctaWords.js: the words on the AI website build's buttons never make an offer the
// business did not make (DEFECT, MASTER_DEFECT_REGISTER 2026-11-11 00:59Z; fixed 11 Nov 2026 on Brandon's
// word: "the AI website build labels buttons 'Get a free quote' for every business, an offer the business
// never made").
//
//   DEFAULT_CTA_LABEL   "Request a quote": the header button and every service page's button when the owner
//                       did not offer anything free (studioAdapter.js defaults).
//   ctaLabelFor         "Get a free quote" only when the owner's own words offer free quotes; otherwise the
//                       default.
//   cleanCtaWords       a button's words with any free offer the owner never made taken out ("Get a free
//                       quote" -> "Request a quote", "Book a free consultation" -> "Book a consultation").
//   cleanBlockCtas      the same for a written block's button fields (hero cta_text, the call-to-action's
//                       primary and secondary button), so a model that still writes "free" cannot put it on
//                       a button.
//
// What counts as the owner's word: everything the owner gave (the Business Profile and the interview
// answers, interview.js ownerSource). "Free" on its own is not an offer; "free <offer>" is (quote,
// estimate, consultation, inspection, ...), and so is "<offer>s are free". Memory rule
// feedback_ai_website_quality_rules: no invented facts or offers.
//
// PURE: no I/O.

export const DEFAULT_CTA_LABEL = 'Request a quote';
export const FREE_QUOTE_LABEL = 'Get a free quote';

/** The offers a business might make for free (singular stems). */
export const FREE_OFFER_NOUNS = Object.freeze([
  'quote', 'estimate', 'consultation', 'consult', 'inspection', 'assessment', 'evaluation', 'appraisal',
  'call', 'trial', 'demo', 'session', 'lesson', 'class', 'visit', 'audit', 'check', 'checkup', 'walkthrough',
  'measure', 'design', 'sample', 'review', 'analysis', 'diagnostic', 'diagnosis',
]);

const NOUNS = FREE_OFFER_NOUNS.join('|');
// "free quote", "FREE in-home estimate", "free, no-obligation consultation", "free 15-minute call"
const QUALIFIERS = String.raw`(?:(?:no[- ]obligation|in[- ]home|on[- ]site|onsite|in[- ]person|virtual|online|phone|initial|first|intro|introductory|discovery|\d+[- ]?(?:minute|min|hour)s?)\s+){0,3}`;
const FREE_X = new RegExp(String.raw`\bfree\s+${QUALIFIERS}(${NOUNS})(?:s|es)?\b`, 'gi');
// "quotes are free", "estimates are always free", "the consultation is free"
const X_FREE = new RegExp(String.raw`\b(${NOUNS})(?:s|es)?\s+(?:is|are)\s+(?:always\s+|100%\s+|completely\s+|totally\s+)?free\b`, 'gi');
// "at no charge", "no cost to you", "complimentary": the same offer said another way
const NO_CHARGE = /\b(?:at\s+)?no\s+(?:charge|cost)\b|\bcomplimentary\b/i;

const norm = (n) => {
  const s = String(n || '').toLowerCase();
  if (s === 'consult') return 'consultation';
  if (s === 'checkup') return 'check';
  if (s === 'diagnosis') return 'diagnostic';
  return s;
};

/** The free offers a text makes ("quote", "estimate", ...). PURE. */
export function freeOffersIn(text) {
  const t = String(text || '');
  const out = new Set();
  for (const m of t.matchAll(FREE_X)) out.add(norm(m[1]));
  for (const m of t.matchAll(X_FREE)) out.add(norm(m[1]));
  return out;
}

/** The free offers the owner made, in their own words (the form and the interview). PURE. */
export function ownerFreeOffers(ownerText) {
  return freeOffersIn(ownerText);
}

/** The header and service-page button: the owner's free quotes when they offer them, else "Request a quote". PURE. */
export function ctaLabelFor(ownerText) {
  return ownerFreeOffers(ownerText).has('quote') ? FREE_QUOTE_LABEL : DEFAULT_CTA_LABEL;
}

function tidy(s) {
  return s.replace(/\s{2,}/g, ' ').replace(/\s+([,.!?])/g, '$1').replace(/^[\s,]+|[\s,]+$/g, '');
}

/**
 * A button's words without a free offer the owner never made. Words the owner did offer stay as written.
 * "Get a free quote" -> "Request a quote"; "Book your free consultation" -> "Book your consultation";
 * "Call for a free estimate" -> "Call for an estimate". Empty after cleaning -> the fallback. PURE.
 */
export function cleanCtaWords(text, ownerText = '', fallback = DEFAULT_CTA_LABEL) {
  const raw = String(text ?? '');
  if (!raw.trim()) return raw;
  const owned = ownerFreeOffers(ownerText);
  let out = raw.replace(FREE_X, (whole, noun) => {
    if (owned.has(norm(noun))) return whole;
    // keep the noun as written (and its plural); drop "free" and "no-obligation" (part of the same offer)
    return whole.replace(/^free\s+/i, '').replace(/no[- ]obligation\s+/gi, '');
  });
  out = out.replace(X_FREE, (whole, noun) => (owned.has(norm(noun)) ? whole : whole.replace(/\s+(?:is|are)\s+.*free$/i, '')));
  if (NO_CHARGE.test(out) && !NO_CHARGE.test(String(ownerText || ''))) out = out.replace(/\s*\b(?:at\s+)?no\s+(?:charge|cost)\b|\s*\bcomplimentary\b/gi, '');
  // "a estimate" after "free" left -> "an estimate"
  out = out.replace(/\b([Aa])\s+(?=[aeiou])/g, (m, a) => `${a}n `);
  // "Get a quote" is the build's own default wording, said as the business would: "Request a quote".
  out = out.replace(/^get\s+(a|an|your)\s+(quote|estimate)\b/i, (m, art, noun) => `Request ${art.toLowerCase()} ${noun.toLowerCase()}`);
  out = tidy(out);
  // A bare offer left on its own ("Free estimate" -> "estimate") reads as a request for it.
  const bare = new RegExp(String.raw`^(${NOUNS})(?:s|es)?$`, 'i').exec(out);
  if (bare) { const noun = bare[1].toLowerCase(); out = `Request ${/^[aeiou]/.test(noun) ? 'an' : 'a'} ${noun}`; }
  return out || fallback;
}

/** Button-word fields of the written blocks (emitters/heroEmitter.js, emitters/ctaEmitter.js). */
export const BLOCK_CTA_FIELDS = Object.freeze(['cta_text', 'primary_cta_text', 'secondary_cta_text']);

/** A written block with its button words cleaned (a copy; the input is not changed). PURE. */
export function cleanBlockCtas(block, ownerText = '') {
  if (!block || typeof block !== 'object') return block;
  let copy = null;
  for (const f of BLOCK_CTA_FIELDS) {
    if (typeof block[f] !== 'string' || !block[f].trim()) continue;
    const next = cleanCtaWords(block[f], ownerText, f === 'secondary_cta_text' ? '' : DEFAULT_CTA_LABEL);
    if (next !== block[f]) { copy = copy || { ...block }; copy[f] = next; }
  }
  return copy || block;
}

export default { DEFAULT_CTA_LABEL, FREE_QUOTE_LABEL, FREE_OFFER_NOUNS, freeOffersIn, ownerFreeOffers, ctaLabelFor, cleanCtaWords, cleanBlockCtas, BLOCK_CTA_FIELDS };
