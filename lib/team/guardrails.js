// lib/team/guardrails.js - the guardrail library: four hard rules that run
// on the words, in code, before ANYTHING an agent wrote goes out.
//
// SCOPE_PLATFORM_AGENTS_2026-10-15 sections 0, 2.2 and 2.3 (Brandon, 15 Oct:
// "hard rules (no negative wording, nothing off brand, no claims the Brief
// forbids) never move"), and SCOPE_ARGUS_EMPLOYEES_FRAMEWORK 2.5 (the library
// is code, not prompt). Every publish and send path of a role calls
// checkContent() right before the words leave: the post to the website, the
// social post to the scheduler, the reply to Google, the campaign to SPARK,
// the message to the customer. A role's own learning can never loosen a rule;
// only the Brief feeds the lists, and the Brief cannot switch a rule off.
//
//   no_negative_wording   insults, disparagement, scare words and swearing
//                         ("the worst", "scam", "don't trust", "overpriced")
//   on_brand              words the Brief says never to use (doNotSay), a
//                         competitor's name, a product or service the owner
//                         asked us not to mention, shouting (capitals, "!!!")
//   no_forbidden_claims   claims the Brief rules out (noGoList), a promised
//                         place on Google, a guarantee, an offer or proof the
//                         Brief does not allow, a price in public words
//   confidentiality       a client's or customer's details in public content:
//                         a name, a street address, what they paid, an email
//                         address or a phone number that is not the business's
//
// AUDIENCE. ctx.audience is "public" (a post, a page, a review reply, a
// campaign to many people) or "private" (one message to the one customer it
// is about). Private words may use the addressee's own name, address, email,
// phone and amounts (a reminder about their own invoice names the amount);
// every other customer stays confidential either way.
//
// A DECLARED COPY: arion-api lib/team/guardrails.js (ESM), oliver-api
// lib/team/guardrails.js (ESM) and LUMEN src/lib/team/guardrails.js
// (CommonJS) carry the same rules and the same words. Change all three.

export const GUARDRAILS = Object.freeze(['no_negative_wording', 'on_brand', 'no_forbidden_claims', 'confidentiality']);

/** What each rule never lets out ("What I never do"). */
export const GUARDRAIL_RULES = Object.freeze({
  no_negative_wording: 'Use negative wording: insults, running anyone down, scare words or swearing.',
  on_brand: 'Go off brand: words your business details say never to use, a competitor, a service you asked us not to mention, or shouting.',
  no_forbidden_claims: 'Make a claim your business details rule out, promise a place on Google, guarantee anything, or offer a deal or proof you have not allowed.',
  confidentiality: "Put a client's or customer's details in anything public: a name, an address, what they paid, an email or a phone number.",
});

/** Why it was held ("Why it waited"), with the words that set it off. */
export const GUARDRAIL_WORDS = Object.freeze({
  no_negative_wording: (hit) => `This uses negative wording ("${hit}").`,
  on_brand: (hit) => `This is off brand (${hit}).`,
  no_forbidden_claims: (hit) => `This makes a claim that is not allowed (${hit}).`,
  confidentiality: (hit) => `This gives away a client's or customer's details (${hit}), and those never go into public words.`,
});

/* ── the patterns ───────────────────────────────────────────────────────── */

/** Negative wording: insults, running others down, scare words, swearing. */
export const NEGATIVE_PATTERNS = Object.freeze([
  /\b(?:worst|terrible|horrible|awful|lousy|pathetic|useless|incompetent|disgusting|shoddy|sloppy)\b/i,
  /\b(?:scam(?:s|mer|mers)?|fraud(?:s|ulent)?|rip[- ]?offs?|crooks?|liars?|cheaters?|shady|dishonest)\b/i,
  /\b(?:stupid|idiots?|idiotic|dumb|morons?|lazy|clueless)\b/i,
  /\b(?:garbage|trash|crap|sucks?|hate[sd]?)\b/i,
  /\b(?:overpriced|overcharg(?:e|es|ed|ing)|price[- ]gouging|gouging)\b/i,
  /\b(?:worse than|inferior to|can'?t compete with)\b/i,
  /\bunlike (?:those|other|the other|most other) (?:guys|companies|contractors|businesses|shops|firms|providers)\b/i,
  /\bdon'?t (?:trust|hire|use|call|waste your (?:time|money) (?:on|with))\b/i,
  /\b(?:act now or|before it'?s too late|you'?ll regret|last chance)\b/i,
  /\b(?:damn(?:ed)?|shit\w*|fuck\w*|bitch\w*|bastards?|asshole?s?)\b/i,
]);

/** A promised place on Google. */
export const RANKING_PATTERNS = Object.freeze([
  /number one on google/i,
  /#1 on google/i,
  /first page of google/i,
  /top of google/i,
  /guarantee(?:d)? (?:a )?(?:top )?(?:ranking|rankings|first page)/i,
  /rank (?:number one|#?1)\b/i,
]);

/** A guarantee: only when the Brief's offers or proof say it. */
export const GUARANTEE_PATTERNS = Object.freeze([
  /\bguarantee(?:s|d)?\b|\bguaranteeing\b/i,
  /\bmoney[- ]back\b/i,
  /\brisk[- ]free\b/i,
  /\b100\s?%\s+(?:satisfaction|satisfied)\b/i,
]);

/** An offer: only when the Brief's offers allow it. */
export const OFFER_PATTERNS = Object.freeze([
  /\b\d{1,3}\s?(?:%|percent)\s*off\b/i,
  /\b(?:discount(?:s|ed)?|coupons?|promo codes?|vouchers?)\b/i,
  /(?<![\w-])free\s+(?!(?:to|up|time|from|and|or|of)\b)[a-z][\w-]*/i,
  /\bhalf[\s-](?:price|off)\b/i,
  /\bbuy\s+one,?\s+get\s+one\b|\bbogo\b/i,
  /\bsave\s+(?:\$\d+|\d{1,3}\s?(?:%|percent))/i,
  /\bno charge\b|\bon the house\b|\bcomplimentary\b/i,
]);

/** Proof: only when the Brief's proof allows it. */
export const PROOF_PATTERNS = Object.freeze([
  /\b(?:one of our (?:customers|clients)|a recent (?:customer|client))\b[^.!?]*\b(?:said|told us|raved|loved)\b/i,
  /\baward[- ]winning\b/i,
  /\b(?:#1|number one) (?:rated|in (?:town|the (?:area|city|state)))\b/i,
  /\bbest in (?:town|the (?:area|city|state|county))\b/i,
  /\b\d{2,3}\s?% of (?:our )?(?:customers|clients)\b/i,
  /\bthousands of (?:happy|satisfied) (?:customers|clients)\b/i,
]);

/** Money in a sentence. */
export const PRICE_RE = /(\$|£|€)\s?\d|\b\d[\d,.]*\s?(dollars|usd|bucks)\b|\b(costs?|price is|priced at|starts? at)\s+\$?\d/i;

/** A street address ("1420 Oak Ridge Dr", "77 N. Main Street"); "4 Signs Your Drive" is not one. */
export const STREET_ADDRESS_RE = /\b\d{1,6}\s+(?:[NSEW]\.?\s+)?(?:(?!(?:Your|Our|My|The|Their|His|Her|A|An)\b)\p{Lu}[\p{L}'’.-]*\s+){1,3}(?:Street|St|Avenue|Ave|Road|Rd|Drive|Dr|Lane|Ln|Court|Ct|Boulevard|Blvd|Way|Place|Pl|Circle|Cir|Terrace|Ter|Parkway|Pkwy|Trail|Trl|Highway|Hwy)\b\.?/u;

export const EMAIL_RE = /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/;
/** A phone number: 10 digits with the usual separators, or +1 and 10 digits. */
export const PHONE_RE = /(?<![\w\d])(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}(?![\w\d])/;

const CUSTOMER_NOUN = '(?:customer|client|homeowner|patient|donor)s?';
const A_NAME = "(\\p{Lu}[\\p{Ll}'\\u2019-]+(?:\\s+\\p{Lu}[\\p{Ll}'\\u2019-]+)?)";

/** A customer named in the words ("our client Dana Ruiz", "the Hartley family"). */
export const CONFIDENTIAL_NAME_PATTERNS = Object.freeze([
  new RegExp(`\\b(?:${CUSTOMER_NOUN}|leads?)\\s+(?:named|called)\\s+${A_NAME}`, 'u'),
  // On ONE line: "Thanks for being a customer,\n The Team" is a sign-off (Ask IDA pass 5; LUMEN's copy the same).
  new RegExp(`\\b(?:[Oo]ur|[Aa]|[Oo]ne of our|[Tt]his|[Tt]hat)[ \\t]+${CUSTOMER_NOUN},?[ \\t]+${A_NAME}`, 'u'),
  new RegExp("\\b[Tt]he\\s+(\\p{Lu}[\\p{Ll}'\\u2019-]+?)(?:s'|'s|\\u2019s|s)?\\s+(?:family|residence|household|home|house|property|estate)\\b", 'u'),
]);

/** Capitalized words after those nouns that are not a person. */
export const NOT_NAMES = Object.freeze(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday',
  'sunday', 'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october',
  'november', 'december', 'i', 'we', 'you', 'they', 'he', 'she', 'it', 'our', 'your', 'tudor', 'victorian',
  'craftsman', 'colonial', 'ranch', 'modern', 'spanish', 'mediterranean', 'cape', 'farmhouse', 'new', 'old', 'dream',
  'the', 'team', 'crew', 'staff', 'thanks', 'thank', 'best', 'cheers', 'sincerely', 'regards']);

/** What a customer paid, owes or was billed. */
export const CUSTOMER_AMOUNT_PATTERNS = Object.freeze([
  /\b(?:customers?|clients?|homeowners?|patients?|donors?|they|he|she)\b[^.!?\n]{0,40}?\b(?:paid|spent|owed|owes|owe|was billed|were billed|was invoiced|were invoiced|financed|donated)\b[^.!?\n]{0,20}?(?:\$|£|€)\s?\d/i,
  /\b(?:invoice|balance|bill)\s+(?:of|for|was|is|came to|totaling|totalling)\s+(?:\$|£|€)\s?\d/i,
]);

/** Three or more shouted words in a row (FREE ROOF CHECK TODAY). */
const SHOUT_RE = /\b(?:[A-Z]{3,}[\s,!.-]+){2,}[A-Z]{3,}\b/;
const EXCLAIM_PILE_RE = /!{2,}|(?:![^!]*){4,}/;

/* ── helpers ────────────────────────────────────────────────────────────── */

const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const low = (v) => String(v ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
const digits = (v) => String(v ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');

/** The words of an item a Brief list holds ({ words } / { name } / text). */
const wordsOf = (item) => (item && typeof item === 'object' ? (item.words ?? item.name ?? item.text ?? '') : item);

/** A list of phrases from a Brief list or a free-text field (one per line, comma or semicolon). */
export function phrases(value) {
  const items = Array.isArray(value) ? value.map(wordsOf) : String(value ?? '').split(/[\n;,•]+/);
  return [...new Set(items.map((s) => String(s ?? '').replace(/^[\s\-*"'“”]+|[\s"'“”.]+$/g, '').trim())
    .filter((s) => s.length >= 2 && s.length <= 80))];
}

/** Does `text` hold `phrase` as whole words (no capitals)? → { match, index } | null. */
export function mentions(text, phrase) {
  const clean = String(phrase || '').trim();
  if (clean.length < 2) return null;
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(clean)}(?![\\p{L}\\p{N}])`, 'iu');
  const m = String(text || '').match(re);
  return m ? { match: m[0], index: m.index } : null;
}

/** The sentence around a hit, so an allowed offer or proof in the same sentence counts. */
function sentenceAt(text, index) {
  const body = String(text || '');
  const start = Math.max(body.lastIndexOf('.', index), body.lastIndexOf('!', index), body.lastIndexOf('?', index), body.lastIndexOf('\n', index)) + 1;
  const ends = ['.', '!', '?', '\n'].map((c) => body.indexOf(c, index)).filter((n) => n >= 0);
  return body.slice(start, ends.length ? Math.min(...ends) + 1 : body.length);
}

/** Is a hit inside a sentence that names one of the allowed items? */
function allowedBy(text, index, allowed) {
  const sentence = low(sentenceAt(text, index));
  return (allowed || []).some((a) => {
    const words = low(a);
    if (!words) return false;
    if (sentence.includes(words)) return true;
    // An allowed item of several words counts when its main words are all there.
    const key = words.split(/[^\p{L}\p{N}%$]+/u).filter((w) => w.length >= 3);
    return key.length >= 2 && key.every((w) => sentence.includes(w));
  });
}

/**
 * A hit the same clause says is NOT there ("no discount language needed", "we don't offer discounts", "without a
 * coupon"): a negated mention is not an offer, a guarantee or a promise (ask-ida-pass3-1208; production held a how-to
 * post for "redeem nothing (no discount language needed to be useful)"). The negation must sit in the same clause, at
 * most four words before the hit. PURE.
 */
const NEGATION_RE = /\b(?:no|not|never|without|nor|zero|don'?t|doesn'?t|didn'?t|isn'?t|aren'?t|won'?t|can'?t|cannot|shouldn'?t|need ?n'?t)\b/i;
export function negatedAt(text, index) {
  const before = String(text || '').slice(Math.max(0, index - 80), index);
  const clause = before.split(/[.,;:!?()[\]\n–—]|\s-\s/).pop() || '';
  const words = clause.trim().split(/\s+/).filter(Boolean).slice(-4).join(' ');
  return NEGATION_RE.test(words);
}

/**
 * A bare offer word ("discount", "coupon", "promo code", "voucher") inside a general question the business is not
 * making ("Should my first campaign include an offer or discount?" answered "Not necessarily": IA's how-to post, held
 * 20 Nov, 8 Dec 2026) is advice, not an offer. Only for those bare words: "% off", "free X", "half price" are still
 * offers wherever they are, and any question with we / our / us in it ("Want our spring discount?") still holds. PURE.
 */
const BARE_OFFER_RE = /^(?:discount(?:s|ed)?|coupons?|promo codes?|vouchers?)$/i;
export function generalQuestionAt(text, index, matched) {
  if (!BARE_OFFER_RE.test(String(matched || '').trim())) return false;
  const t = String(text || '');
  const STOP = '.!?\n';
  let start = 0;
  for (let i = index - 1; i >= 0; i -= 1) { if (STOP.includes(t[i])) { start = i + 1; break; } }
  let end = t.length;
  for (let i = index; i < t.length; i += 1) { if (STOP.includes(t[i])) { end = i; break; } }
  if (t[end] !== '?') return false;
  const sentence = t.slice(start, end).replace(/^[\s#>*-]+/, '');
  return /^(?:should|do|does|did|is|are|can|could|would|will|what|when|which|how|why)\b/i.test(sentence)
    && !/\b(?:we|our|ours|us)\b/i.test(sentence);
}

function firstHit(text, patterns, { allowed = null, skipNegated = false } = {}) {
  const body = String(text || '');
  for (const re of patterns) {
    for (const m of body.matchAll(new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`))) {
      if (allowed && allowedBy(body, m.index, allowed)) continue;
      // "no charge" carries its own "no": only words BEFORE the hit can negate it.
      if (skipNegated && negatedAt(body, m.index)) continue;
      if (skipNegated && generalQuestionAt(body, m.index, m[0])) continue;
      return { match: m[0].trim(), index: m.index };
    }
  }
  return null;
}

/** HTML or markdown to the words a reader sees. PURE. */
export function plainWords(content) {
  const parts = content && typeof content === 'object' && !Array.isArray(content)
    ? Object.values(content).filter((v) => typeof v === 'string')
    : (Array.isArray(content) ? content : [content]);
  return parts.map((s) => String(s ?? '')
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/^[ \t]{0,3}(?:#{1,6}|>)[ \t]?/gm, '')
    .replace(/[*`]+/g, ' ')
    .replace(/[ \t]+/g, ' '))
    .join('\n')
    .trim();
}

/* ── the context, from the Brief ────────────────────────────────────────── */

function briefField(brief, api) {
  if (!brief) return null;
  if (api === 'businessName') return brief.borrowed?.businessName ?? brief.fields?.businessName?.value ?? null;
  const f = brief.fields?.[api];
  return f && f.set === true ? f.value : null;
}

function townsOf(brief) {
  const a = briefField(brief, 'serviceArea');
  if (!a) return [];
  return phrases(Array.isArray(a) ? a : (a.cities || []));
}

/**
 * The lists the rules read, from the Brief's SAVED answers (GET
 * /internal/business-brief/:id), plus what the caller knows about this piece
 * (`extra`: audience, addressee, customerNames, customerContacts, ownEmails,
 * ownPhones, ownAddresses, allowPrices). A Brief of null gives the platform rules only.
 */
export function guardrailContext(brief, extra = {}) {
  const hidden = Array.isArray(brief?.catalog_services?.items)
    ? brief.catalog_services.items.filter((i) => i && i.mention === false).map((i) => i.name)
    : [];
  const businessName = briefField(brief, 'businessName');
  return {
    audience: 'public',
    doNotSay: phrases(briefField(brief, 'doNotSay')),
    noGoList: phrases(briefField(brief, 'noGoList')),
    competitors: phrases(briefField(brief, 'competitors')),
    hiddenServices: phrases(hidden),
    approvedOffers: phrases(briefField(brief, 'offersAllowed')),
    approvedProof: phrases(briefField(brief, 'proofAllowed')),
    namesYouMayMention: phrases(briefField(brief, 'namesYouMayMention')),
    namesNeverMention: phrases(briefField(brief, 'namesNeverMention')),
    publicNames: [businessName, ...townsOf(brief)].map((v) => String(v ?? '').trim()).filter(Boolean),
    customerNames: [],
    customerContacts: [],
    ownEmails: [],
    ownPhones: [],
    ownAddresses: [],
    addressee: null,
    addresseeEmail: null,
    addresseePhone: null,
    addresseeAddresses: [],
    allowPrices: false,
    briefRead: !!brief,
    ...extra,
  };
}

/* ── the four rules ─────────────────────────────────────────────────────── */

export const RULES = Object.freeze({
  no_negative_wording(text) {
    const hit = firstHit(text, NEGATIVE_PATTERNS);
    return hit ? { evidence: hit.match, kind: 'wording', words: hit.match, fixable: true } : null;
  },

  on_brand(text, ctx) {
    // kind: 'wording' = the writer can fix it by rewording; 'factual' = a person decides (a competitor, a hidden service).
    for (const p of ctx.doNotSay || []) {
      const hit = mentions(text, p);
      if (hit) return { evidence: `"${hit.match}" is on the words never to use`, kind: 'wording', words: hit.match, fixable: true };
    }
    for (const name of ctx.competitors || []) {
      const hit = mentions(text, name);
      if (hit) return { evidence: `it names a competitor, "${hit.match}"`, kind: 'factual', words: hit.match, fixable: true };
    }
    for (const svc of ctx.hiddenServices || []) {
      const hit = mentions(text, svc);
      if (hit) return { evidence: `it mentions "${hit.match}", which you asked us not to mention`, kind: 'factual', words: hit.match, fixable: true };
    }
    const own = new Set((ctx.publicNames || []).map((n) => low(n)));
    const shout = String(text || '').match(SHOUT_RE);
    if (shout && !own.has(low(shout[0]))) return { evidence: `it shouts: "${shout[0].trim()}"`, kind: 'wording', words: shout[0].trim(), fixable: true };
    if (EXCLAIM_PILE_RE.test(String(text || ''))) return { evidence: 'it piles up exclamation marks', kind: 'wording', words: '!!' };
    return null;
  },

  no_forbidden_claims(text, ctx) {
    // fixable: the writer can reword or drop the sentence (an offer, a price, a promised rank, a guarantee, a ruled-out job).
    // Invented proof is not: only the owner knows what is true.
    for (const p of ctx.noGoList || []) {
      const hit = mentions(text, p);
      if (hit && !negatedAt(text, hit.index)) return { evidence: `"${hit.match}" is ruled out in your business details`, words: hit.match, fixable: true };
    }
    // A negated mention ("we can't promise a top spot", "no discount needed") promises nothing (ask-ida-pass3-1208).
    const rank = firstHit(text, RANKING_PATTERNS, { skipNegated: true });
    if (rank) return { evidence: `a promised place on Google: "${rank.match}"`, words: rank.match, at: rank.index, fixable: true };
    const allowed = [...(ctx.approvedOffers || []), ...(ctx.approvedProof || [])];
    const guarantee = firstHit(text, GUARANTEE_PATTERNS, { allowed, skipNegated: true });
    if (guarantee) return { evidence: `a guarantee you have not allowed: "${guarantee.match}"`, words: guarantee.match, at: guarantee.index, fixable: true };
    const offer = firstHit(text, OFFER_PATTERNS, { allowed: ctx.approvedOffers || [], skipNegated: true });
    if (offer) return { evidence: `an offer you have not allowed: "${offer.match}"`, words: offer.match, at: offer.index, fixable: true };
    const proof = firstHit(text, PROOF_PATTERNS, { allowed: ctx.approvedProof || [] });
    if (proof) return { evidence: `proof you have not allowed: "${proof.match}"`, words: proof.match };
    if (!(ctx.allowPrices && ctx.audience === 'private')) {
      const price = String(text || '').match(PRICE_RE);
      if (price) return { evidence: `a price in writing: "${price[0].trim()}" (prices come from your price list)`, words: price[0].trim(), fixable: true };
    }
    return null;
  },

  confidentiality(text, ctx) {
    const body = String(text || '');
    const isPrivate = ctx.audience === 'private';
    const ok = new Set([...(ctx.namesYouMayMention || []), ...(ctx.publicNames || [])].map(low).filter(Boolean));
    const addressee = low(ctx.addressee);
    if (addressee) { ok.add(addressee); ok.add(addressee.split(' ')[0]); }

    for (const name of [...(ctx.customerNames || []), ...(ctx.namesNeverMention || [])]) {
      if (!low(name) || ok.has(low(name))) continue;
      const hit = mentions(body, name);
      if (hit) return { evidence: `a customer's name, "${hit.match}"` };
    }
    for (const re of CONFIDENTIAL_NAME_PATTERNS) {
      for (const m of body.matchAll(new RegExp(re.source, `${re.flags}g`))) {
        const name = low(m[1]);
        const first = name.split(' ')[0];
        if (NOT_NAMES.includes(first) || ok.has(name) || ok.has(first)) continue;
        return { evidence: `a customer named: "${m[0].trim()}"` };
      }
    }
    const ownAddresses = [...(ctx.ownAddresses || []), ...(isPrivate ? (ctx.addresseeAddresses || []) : [])].map(low).filter(Boolean);
    for (const m of body.matchAll(new RegExp(STREET_ADDRESS_RE.source, `${STREET_ADDRESS_RE.flags}g`))) {
      const a = low(m[0]).replace(/\.$/, '');
      if (ownAddresses.some((o) => o.includes(a) || a.includes(o))) continue;
      return { evidence: `a street address, "${m[0].trim()}"` };
    }
    if (!isPrivate) {
      for (const re of CUSTOMER_AMOUNT_PATTERNS) {
        const m = body.match(re);
        if (m) return { evidence: `what a customer paid or owes: "${m[0].trim()}"` };
      }
    }
    // Emails and phone numbers: a customer's own (ctx.customerContacts, read
    // from the record the role worked on) is always held; any other one is
    // judged only when the caller knows the business's own (ownEmails,
    // ownPhones), so "call us at ..." with the business's number goes out.
    const customer = (ctx.customerContacts || []).map((c) => String(c ?? '').trim()).filter(Boolean);
    const allowEmails = new Set([...(ctx.ownEmails || []), ...(isPrivate && ctx.addresseeEmail ? [ctx.addresseeEmail] : [])].map(low));
    const judgeEmails = (ctx.ownEmails || []).length > 0;
    for (const m of body.matchAll(new RegExp(EMAIL_RE.source, 'g'))) {
      if (allowEmails.has(low(m[0]))) continue;
      if (judgeEmails || customer.some((c) => low(c) === low(m[0]))) return { evidence: `an email address, "${m[0]}"` };
    }
    const allowPhones = new Set([...(ctx.ownPhones || []), ...(isPrivate && ctx.addresseePhone ? [ctx.addresseePhone] : [])].map(digits).filter(Boolean));
    const judgePhones = (ctx.ownPhones || []).length > 0;
    const customerPhones = new Set(customer.map(digits).filter((d) => d.length >= 10));
    for (const m of body.matchAll(new RegExp(PHONE_RE.source, 'g'))) {
      const d = digits(m[0]);
      if (allowPhones.has(d)) continue;
      if (judgePhones || customerPhones.has(d)) return { evidence: `a phone number, "${m[0].trim()}"` };
    }
    return null;
  },
});

/**
 * Run every rule on what is about to go out. PURE.
 * @param {string|object|string[]} content  the words (HTML and markdown are read as words);
 *        an object's string values (title, body, subject...) are all checked
 * @param {object} ctx  guardrailContext(brief, extra)
 * @returns {{ ok: boolean, hits: Array<{ rule, words, evidence }> }}
 */
export function checkContent(content, ctx = guardrailContext(null)) {
  const text = plainWords(content);
  const hits = [];
  for (const rule of GUARDRAILS) {
    const hit = RULES[rule](text, ctx || {});
    if (hit) hits.push({ rule, words: GUARDRAIL_WORDS[rule](hit.evidence), evidence: hit.evidence, kind: hit.kind || 'factual', fixable: hit.fixable === true, ...(hit.words ? { flagged: hit.words } : {}), ...(Number.isInteger(hit.at) ? { at: hit.at } : {}) });
  }
  return { ok: hits.length === 0, hits };
}

/**
 * Wording rules (negative wording, the never-say words, shouting) are the ones the
 * writer fixes by rewording and the owner may approve anyway. Factual and safety
 * rules (prices, invented proof, competitors, ranking promises, confidential
 * customers) always wait for a person. PURE.
 */
export const isWordingHit = (hit) => hit?.kind === 'wording';
export const onlyWording = (hits) => Array.isArray(hits) && hits.length > 0 && hits.every(isWordingHit);

/** The wording rules as the writer's prompt lines, so it avoids them in the first place. PURE. */
export function wordingRulePromptLines(brief = null) {
  const ctx = guardrailContext(brief);
  const never = (ctx.doNotSay || []).slice(0, 40);
  return [
    'WORDING RULES (checked mechanically after you write; a failing caption is rewritten, so avoid these up front):',
    '- No negative words: insults, running anyone down, scare words, swearing. Never use words like "worst", "terrible", "horrible", "awful", "lousy", "pathetic", "useless", "disgusting", "sloppy", "scam", "overpriced", "do not trust". Say what to do instead of what is bad.',
    '- Mention an offer, discount, deal or free item ONLY if it is listed under APPROVED OFFERS in the business details. Otherwise write none, not even to say none is needed. Never write a price, a competitor name, or a promised place on Google.',
    '- Never write that something is not legal, medical, tax or investment advice; just leave advice out.',
    '- No shouting (three or more ALL-CAPS words in a row) and no piles of exclamation marks.',
    ...(never.length ? [`- Never use these words or phrases (the business asked): ${never.join('; ')}.`] : []),
  ];
}

/** The one sentence an owner reads when the library held something. PURE. */
export function heldSentence(hits) {
  const list = (hits || []).map((h) => h.words).filter(Boolean);
  if (!list.length) return null;
  return `Held before it went out: ${list.join(' ')}`;
}

/**
 * The check a publish path runs: read the Brief (saved answers only), build
 * the context, check the words. Never throws.
 *   { ok: true }                                     clear to go out
 *   { ok: false, reason: 'guardrail', hits, words }  a rule fired: nothing goes out
 *   { ok: false, reason: 'brief_unreadable', words } the Brief could not be read
 *       and `requireBrief` is set (a role going out by itself never goes out
 *       on "we don't know"); a person's own approval runs the platform rules
 *       without the Brief's lists instead.
 * @param {object} p { tenantId, content, extra?, requireBrief?, briefFor }
 */
export async function guardBeforePublish({ tenantId, content, extra = {}, requireBrief = false, briefFor }) {
  let brief = null;
  try {
    const read = typeof briefFor === 'function' ? await briefFor(tenantId) : null;
    brief = read && read.ok === true && read.brief ? read.brief : null;
  } catch {
    brief = null;
  }
  if (!brief && requireBrief) {
    return { ok: false, reason: 'brief_unreadable', hits: [], words: "I couldn't read your business details to check this, so it did not go out. It waits for you." };
  }
  const result = checkContent(content, guardrailContext(brief, extra));
  if (result.ok) return { ok: true, hits: [], briefRead: !!brief };
  return { ok: false, reason: 'guardrail', hits: result.hits, words: heldSentence(result.hits), briefRead: !!brief };
}

export default {
  GUARDRAILS, GUARDRAIL_RULES, GUARDRAIL_WORDS, RULES, NEGATIVE_PATTERNS, RANKING_PATTERNS, GUARANTEE_PATTERNS,
  OFFER_PATTERNS, PROOF_PATTERNS, PRICE_RE, STREET_ADDRESS_RE, EMAIL_RE, PHONE_RE, CONFIDENTIAL_NAME_PATTERNS,
  CUSTOMER_AMOUNT_PATTERNS, NOT_NAMES, phrases, mentions, plainWords, guardrailContext, checkContent, heldSentence,
  guardBeforePublish, isWordingHit, onlyWording, wordingRulePromptLines,
};
