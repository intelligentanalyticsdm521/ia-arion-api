// lib/jobChecks.js — ARION's roles: what each one may do, the named
// checks it runs on what it wrote, and the sentences an owner reads.
//
// ARGUS employees, phase 1 (overnight-report/CONTRACT_ARGUS_EMPLOYEES_PHASE1_
// 2026-10-08.md §D.2, §D.3, §D.7, §F.1). Every value here is a PLATFORM rule,
// the same for every business: nothing in this file knows a business. What a
// business allows (its offers, its proof, its names, its competitors) arrives
// at run time from its own Business Brief and is passed in as `ctx`.
//
// THE CHECKS ARE CODE, NOT PROMPTS. They run on the text that was written,
// after it was written, and a fired check holds the item for a person. A model
// asked nicely not to put a price in a blog post will comply almost always;
// "almost always" is not a check.
//
// A DECLARED COPY. The regular expressions and word lists are copied from
// LUMEN (chat PRICE_RE, src/services/chatWorkflows/definition.js; campaign
// OFFER_PATTERNS and SOCIAL_PROOF_PATTERNS, src/lib/campaignAgent/guardrails.js;
// the Responder's HOLD_KEYWORDS, src/services/responder/config.js) and the
// shared fixture test/fixtures/agent-jobs-contract.json pins them across the
// three repos. Change them there, in all three, in one commit per repo.
//
// FAIL CLOSED. A playbook that names a check this file does not implement is
// not "run without it": the job does nothing and says so (§D.7 rule 3).

import { dayWordsIn } from './businessTimeZone.js';

/* ══════════════════════════════════════════════════════════════════════════
   1. The jobs this repo runs
   ══════════════════════════════════════════════════════════════════════════ */

// ARION's roles (SCOPE_PLATFORM_AGENTS_2026-10-15 §2.1). Each absorbed one old
// job one-for-one (Blog Posts <- arion.blog_posts, Social Media <-
// arion.social_posts, Reviews <- arion.review_replies), so the key IS the work.
export const JOB = Object.freeze({
  BLOG: 'arion.blog',
  SOCIAL: 'arion.social',
  REVIEWS: 'arion.reviews',
});
export const CONTENT_JOBS = Object.freeze([JOB.BLOG, JOB.SOCIAL]);
export const EMPLOYEE_KEY = 'arion';

/** runner_ref <-> job_key (the shared fixture pins this map). */
export const RUNNER_REF = Object.freeze({
  'arion:content_agent:blog_post': JOB.BLOG,
  'arion:content_agent:social_post': JOB.SOCIAL,
  'arion:gbp_reply_runner': JOB.REVIEWS,
});

/** The content type the content agent writes for each job, and back. */
export const CONTENT_TYPE_FOR_JOB = Object.freeze({ [JOB.BLOG]: 'blog_post', [JOB.SOCIAL]: 'social_post' });
export function jobForContentType(contentType) {
  if (contentType === 'blog_post') return JOB.BLOG;
  // An old carousel is shown under social posts (phase 1 has no carousel job).
  if (contentType === 'social_post' || contentType === 'social_carousel' || contentType === 'social_reel') return JOB.SOCIAL;
  return null;
}

/** What each runner can actually do, in order (§D.2). A pinned playbook must equal it. */
export const SUPPORTED_ACTIONS = Object.freeze({
  [JOB.BLOG]: Object.freeze(['arion.pick_topic', 'arion.draft_blog_post', 'arion.publish_blog_post']),
  [JOB.SOCIAL]: Object.freeze(['arion.pick_topic', 'arion.draft_social_post', 'arion.schedule_social_post']),
  [JOB.REVIEWS]: Object.freeze(['arion.read_new_reviews', 'arion.draft_review_reply', 'arion.post_review_reply']),
});

const CONTENT_CHECKS = Object.freeze(['no_price', 'offers_from_brief_only', 'no_invented_proof',
  'customers_are_confidential', 'no_competitor_names', 'no_ranking_promise']);

/**
 * A check's old name, read as its new one for ONE deploy window: a pinned
 * playbook or a stored draft written before migration 060 may still name
 * no_names_from_never_name, and it runs (and reads) as the confidentiality
 * rule. DEPLOY WINDOW: delete in phase B.
 */
export const CHECK_ALIASES = Object.freeze({ no_names_from_never_name: 'customers_are_confidential' });
/** The name a check runs under (an old name maps to its new one). */
export const canonicalCheck = (name) => CHECK_ALIASES[String(name)] || String(name);

/** The checks a job runs whatever its playbook says (§D.3; added again by the runner, §D.7). */
export const PLATFORM_CHECKS = Object.freeze({
  [JOB.BLOG]: CONTENT_CHECKS,
  [JOB.SOCIAL]: CONTENT_CHECKS,
  [JOB.REVIEWS]: Object.freeze(['no_price', 'offers_from_brief_only', 'customers_are_confidential',
    'no_competitor_names', 'low_star_review_asks', 'hold_complaint_legal_refund']),
});

/**
 * The checks each runner REALLY runs on what it wrote (§D.7 rule 3). "Known"
 * is per job, never "some runner in this repo has it": a playbook that adds a
 * check this job's runner does not run is refused, not accepted and then
 * silently skipped. A blog post has no star rating, so the low-star hold is a
 * review-reply check only.
 */
export const RUNNABLE_CHECKS = Object.freeze({
  [JOB.BLOG]: Object.freeze([...CONTENT_CHECKS, 'hold_complaint_legal_refund']),
  [JOB.SOCIAL]: Object.freeze([...CONTENT_CHECKS, 'hold_complaint_legal_refund']),
  [JOB.REVIEWS]: Object.freeze([...CONTENT_CHECKS, 'low_star_review_asks', 'hold_complaint_legal_refund']),
});

/** Can THIS job's runner run this check? */
export function runsCheck(jobKey, name) {
  const n = canonicalCheck(name);
  return (RUNNABLE_CHECKS[jobKey] || []).includes(n) && typeof CHECKS[n] === 'function';
}

/** The names in `names` this job's runner cannot run (empty = all fine). */
export function unknownChecksFor(jobKey, names) {
  return (names || []).filter((n) => !runsCheck(jobKey, n));
}

/** "What I never do" (§D.2), one sentence per check in the library. */
export const CHECK_WORDS = Object.freeze({
  no_price: 'Put a price in anything I write. Prices come from your price list, never from me.',
  offers_from_brief_only: "Offer a discount or anything free that isn't in the offers you allow.",
  no_invented_proof: "Quote a customer, a number or an award that isn't in the proof you allow.",
  customers_are_confidential: 'Name a customer, client or lead, or their business, in anything public. Only the names you may mention are ever used.',
  no_competitor_names: 'Name a competitor.',
  no_ranking_promise: 'Promise a place on Google.',
  low_star_review_asks: 'Answer a review of 3 stars or fewer without you.',
  hold_complaint_legal_refund: 'Answer a complaint, a refund or anything legal without you.',
  over_money_limit_asks: 'Send a quote over your limit without you.',
  no_collections_language: "Threaten, say 'final notice', or use legal words about money.",
});

/** "Why it waited" (§F.1), one sentence each. */
export const HELD_WORDS = Object.freeze({
  send_me_first: 'Your job is set to Ask me first.',
  low_star: 'Reviews of 3 stars or fewer always wait for you.',
  not_automatic_stars: 'This review is below the stars you answer by themselves, so it waited.',
  always_asks: 'This job always asks you first.',
  no_price: 'This puts a price in writing.',
  offers_from_brief_only: "This offer isn't in the offers you allow.",
  no_invented_proof: "This quotes proof you haven't allowed.",
  customers_are_confidential: 'This gives away who a customer is (a name, an address or what they paid), and customers are kept private.',
  no_competitor_names: 'This names a competitor.',
  no_ranking_promise: 'This promises a place on Google.',
  low_star_review_asks: 'Reviews of 3 stars or fewer always wait for you.',
  hold_complaint_legal_refund: 'This mentions a refund, a complaint or something legal, so I held it.',
  // The content agent's own older holds (lib/contentAgent/guardrails.js ESCALATE).
  held_subject: 'This touches a subject I hold back for you to check.',
  post_failed: "Google didn't take this reply when I tried to post it. Try again.",
  handoff_failed: "This post is approved but didn't reach your social scheduler. Try again.",
  not_published: 'You approved this. It goes on your website when you say.',
  // Why a draft waited when the job is Automatic (it did not wait for the mode).
  quality: "This didn't pass my own quality check, so it waited for you.",
  automatic_failed: "I tried to approve this in advance and it didn't go through, so it waited for you.",
  automatic_publish_failed: "I approved this in advance but your website didn't take it. Try again.",
  automatic_handoff_failed: "I approved this in advance but it didn't reach your social scheduler. Try again.",
  posting_unconfirmed: "I started posting this reply and didn't hear back from Google. Post it again and I'll check Google first.",
  // Why it waited when the role is Automatic but may not go out by itself
  // (lib/team/agentGate.js reads the plan answer before anything goes out).
  automatic_needs_business: 'Automatic needs the Business plan.',
  // Automatic, but the role's Playbook says the owner approves this kind of
  // piece before it goes out (27 Oct 2026; held_reason 'playbook_review').
  playbook_review: 'Your Playbook says you approve these before they go out.',
  agent_not_bought: 'ARION is not switched on for this business.',
  plan_unconfirmed: "I couldn't confirm your plan just now, so this waited for you.",
});

/** "Why it waited" for a check by name (an old name reads as its new one). */
export const heldWordsForCheck = (name) => HELD_WORDS[canonicalCheck(name)] || CHECK_WORDS[canonicalCheck(name)] || null;

/** Sentences a runner writes on its run row. */
export const RUN_WORDS = Object.freeze({
  JOB_STATE_UNREADABLE: "ARGUS couldn't check which jobs are switched on, so it did nothing this time.",
  BRIEF_UNREADABLE: "I couldn't read your business details, so I didn't write anything.",
  BRIEF_UNREADABLE_REVIEWS: "I couldn't read your business details, so I didn't answer any reviews.",
  WAITING_FOR_SERVICES: "I'm waiting for you to tell me what you sell (Settings → Your business).",
  STEPS_MISMATCH: "This job's steps don't match what I can do, so I did nothing.",
  // The check's own words (CHECK_WORDS), never its key. "Known" is per job, so
  // the true sentence is that THIS job can't run it.
  unknownCheck: (name) => {
    const w = CHECK_WORDS[canonicalCheck(name)];
    if (!w) return "This job asks for a check it can't run, so I did nothing.";
    const first = w.split('. ')[0].replace(/\.$/, '');
    return `This job can't run its check "Never ${first.charAt(0).toLowerCase()}${first.slice(1)}", so I did nothing.`;
  },
  JOB_OFF: (name) => `${name} is off, so I did nothing.`,
});

/* ══════════════════════════════════════════════════════════════════════════
   2. The patterns (declared copies; the shared fixture pins every source)
   ══════════════════════════════════════════════════════════════════════════ */

/** Money in a sentence (LUMEN chat definition.js PRICE_RE, copied). */
export const PRICE_RE = /(\$|£|€)\s?\d|\b\d[\d,.]*\s?(dollars|usd|bucks)\b|\b(costs?|price is|priced at|starts? at)\s+\$?\d/i;

/**
 * An offer or a discount (LUMEN campaign guardrails OFFER_PATTERNS, copied).
 * Wide on purpose: "free" followed by anything except the everyday phrases
 * (feel free to, free up, free time, free from, free and clear), any percent
 * or "percent" off, half price, buy one get one, on the house, complimentary.
 * "Stress-free" and "hassle-free" are not offers (the hyphen guard). Then the
 * forms with nothing after "free", or no "free" at all: "is free", "for
 * free", "on us" (never "count on us", "rely on us"), "waive", "no cost".
 */
export const OFFER_PATTERNS = Object.freeze([
  /\b\d{1,3}\s?(?:%|percent)\s*off\b/i,
  /(?<![\w-])free\s+(?!(?:to|up|time|from|and|or)\b)[\w][\w-]*/i,
  /\b(?:discount(?:s|ed)?|coupons?|promo codes?|vouchers?)\b/i,
  /\bsave\s+(?:\$\d+|\d{1,3}\s?(?:%|percent))/i,
  /\bno charge\b|\bon the house\b|\bcomplimentary\b/i,
  /\bhalf[\s-](?:price|off)\b/i,
  /\bbuy\s+one,?\s+get\s+one\b|\bbogo\b/i,
  /\b(?:is|are|it's|it’s|for|totally|completely|absolutely)\s+free\b(?![\w-])(?!\s+(?:to|up|from)\b)/i,
  /(?<!\b(?:count|counting|counted|rely|relying|relied|depend|depending|depended|call|calling|called|lean|leaning|bet|trust|trusting|eye|eyes|up|in|down|over|back|closing|creeping|sneaking)\s+)\bon\s+us\b(?!\s+to\b)/i,
  /\bwaiv(?:e|es|ed|er|ers|ing)\b/i,
  /\bno\s+(?:extra\s+|additional\s+)?costs?\b|\bno\s+(?:extra|additional)\s+charges?\b/i,
]);

/** A quote, a rating or a testimonial (LUMEN campaign SOCIAL_PROOF_PATTERNS, copied). */
export const SOCIAL_PROOF_PATTERNS = Object.freeze([
  /\b(?:one of our (?:customers|clients)|a recent (?:customer|client))\b[^.!?]*\b(?:said|told us|raved|loved)\b/i,
  /["“][^"”]{20,}["”]\s*[-—]\s*(?:a\s)?(?:happy|satisfied|local)\s+(?:customer|client)/i,
  /\b5[- ]star (?:review|rating)s? (?:from|say)\b/i,
  /["“][^"”]+["”]\s*[,—–-]?\s*(?:said|says|wrote)\s+\p{L}/iu,
]);

/**
 * Words that mean a person answers this one (LUMEN Responder HOLD_KEYWORDS,
 * copied). Matched as WHOLE words or phrases (holdWordHit), never inside
 * another word: "reliable" is not "liable", "courteous" is not "court",
 * "pursuing" is not "suing". A form the ordinary endings do not reach is a
 * word of its own on the list (fraudulent, disgraceful, refundable).
 */
export const HOLD_KEYWORDS = Object.freeze([
  'complaint', 'complain', 'refund', 'money back', 'chargeback',
  'lawyer', 'attorney', 'solicitor', 'legal action', 'sue you', 'suing',
  'small claims', 'court', 'lawsuit', 'liable', 'liability', 'negligent',
  'damaged', 'damage to my', 'injury', 'injured', 'insurance claim',
  'bbb', 'better business bureau', 'consumer protection',
  'cancel my', 'cancel our', 'terrible', 'unacceptable', 'disgrace',
  'never again', 'worst', 'scam', 'fraud', 'ripped me off', 'rip off',
  'fraudulent', 'disgraceful', 'refundable', 'nonrefundable', 'negligence',
]);

const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Does `text` hold `keyword` as a whole word or phrase? Nothing may touch its
 * start; its end may carry an ordinary ending (refund-s, complain-ed,
 * scam-m-ed). The shared fixture pins the cases (hold_keyword_cases) in all
 * three repos, so the rule cannot drift.
 */
export function holdWordHit(text, keyword) {
  const k = String(keyword || '').trim().toLowerCase();
  if (!k) return false;
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(k)}(?:\\p{L}?(?:s|es|ed|d|ing|er|ers))?(?![\\p{L}\\p{N}])`, 'iu');
  return re.test(String(text || ''));
}

/** A promised place on Google (§D.2 phrase list). */
export const RANKING_PATTERNS = Object.freeze([
  /number one on google/i,
  /#1 on google/i,
  /first page of google/i,
  /top of google/i,
  /guarantee(d)? (a )?(top )?(ranking|rankings|first page)/i,
  /rank (number one|#?1)/i,
]);

/* ── The confidentiality rule (customers_are_confidential) ─────────────────
   The Brief's hard rule (SCOPE_BUSINESS_BRIEF_REWORK_2026-10-12 1.4;
   platform-api lib/businessProfile.js BRIEF_RULES): no customer's or client's
   name, address, amount or private detail goes into anything public (a post,
   a page, a review reply, a campaign). It is a RULE, not a list: it fires on
   what the words themselves give away. Names the runner does know are
   protected on top (ctx.customerNames: the people a campaign is going to;
   ctx.namesNeverMention: the retired never-mention list, read while a
   business still has one). Never held: the names you may mention (they said
   yes in writing), the business's own name and its towns (ctx.publicNames),
   the business's own address (ctx.ownAddresses), and the one person being
   written to (ctx.addressee: the reviewer a reply answers), because writing
   to the customer themselves uses their name. A declared twin of LUMEN
   src/lib/jobChecks.js (same patterns, same words).  */

const CUSTOMER_NOUN = '(?:customer|client|homeowner|patient|donor)s?';
const A_NAME = "(\\p{Lu}[\\p{Ll}'\\u2019-]+(?:\\s+\\p{Lu}[\\p{Ll}'\\u2019-]+)?)";

/**
 * A customer named in the words. The noun is lowercase on purpose: in a
 * sentence a capital after it is a name ("our client Dana Ruiz"); in a Title
 * Case heading ("What Our Customers Say") the noun is capitalized and nothing
 * is read as a name.
 */
export const CONFIDENTIAL_NAME_PATTERNS = Object.freeze([
  // "a customer named Pat", "a lead called Dana Ruiz"
  new RegExp(`\\b(?:${CUSTOMER_NOUN}|leads?)\\s+(?:named|called)\\s+${A_NAME}`, 'u'),
  // "our client Dana Ruiz", "one of our customers, Pat Moore,". On ONE line: "Thanks for being a customer,\nThe Team"
  // is a sign-off, never a name (Ask IDA pass 5, the LUMEN twin held two aeration emails for it).
  new RegExp(`\\b(?:[Oo]ur|[Aa]|[Oo]ne of our|[Tt]his|[Tt]hat)[ \\t]+${CUSTOMER_NOUN},?[ \\t]+${A_NAME}`, 'u'),
  // "the Hartley family", "the Moores' home", "the Ruiz residence"
  new RegExp("\\b[Tt]he\\s+(\\p{Lu}[\\p{Ll}'\\u2019-]+?)(?:s'|'s|\\u2019s|s)?\\s+(?:family|residence|household|home|house|property|estate)\\b", 'u'),
]);

/** Capitalized words after those nouns that are not a person (days, months, house styles). */
export const CONFIDENTIAL_NOT_NAMES = Object.freeze(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday',
  'sunday', 'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october',
  'november', 'december', 'i', 'we', 'you', 'they', 'he', 'she', 'it', 'our', 'your', 'tudor', 'victorian',
  'craftsman', 'colonial', 'ranch', 'modern', 'spanish', 'mediterranean', 'cape', 'farmhouse', 'new', 'old',
  // A sign-off or a team, never a person (Ask IDA pass 5).
  'the', 'team', 'crew', 'staff', 'thanks', 'thank', 'best', 'cheers', 'sincerely', 'regards']);

/** A street address ("1420 Oak Ridge Dr", "77 N. Main Street"); "4 Signs Your Drive" is not one. */
export const STREET_ADDRESS_RE = /\b\d{1,6}\s+(?:[NSEW]\.?\s+)?(?:(?!(?:Your|Our|My|The|Their|His|Her|A|An)\b)\p{Lu}[\p{L}'’.-]*\s+){1,3}(?:Street|St|Avenue|Ave|Road|Rd|Drive|Dr|Lane|Ln|Court|Ct|Boulevard|Blvd|Way|Place|Pl|Circle|Cir|Terrace|Ter|Parkway|Pkwy|Trail|Trl|Highway|Hwy)\b\.?/u;

/** What a customer paid, owes or was billed. */
export const CUSTOMER_AMOUNT_PATTERNS = Object.freeze([
  /\b(?:customers?|clients?|homeowners?|patients?|donors?|they|he|she)\b[^.!?\n]{0,40}?\b(?:paid|spent|owed|owes|owe|was billed|were billed|was invoiced|were invoiced|financed|donated)\b[^.!?\n]{0,20}?(?:\$|£|€)\s?\d/i,
  /\b(?:invoice|balance|bill)\s+(?:of|for|was|is|came to|totaling|totalling)\s+(?:\$|£|€)\s?\d/i,
]);

/**
 * The first thing in `text` that gives a customer away, or null.
 * @returns {null | { kind: 'name'|'address'|'amount', match: string, index: number }}
 */
export function confidentialHit(text, ctx = {}) {
  const body = String(text || '');
  const low = (v) => String(v ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
  const ok = new Set([...(ctx.namesYouMayMention || []), ...(ctx.publicNames || [])].map(low).filter(Boolean));
  const addressee = low(ctx.addressee);
  if (addressee) { ok.add(addressee); ok.add(addressee.split(' ')[0]); }

  for (const name of [...(ctx.customerNames || []), ...(ctx.namesNeverMention || [])]) {
    if (!low(name) || ok.has(low(name))) continue;
    const hit = mentions(body, name);
    if (hit) return { kind: 'name', ...hit };
  }
  for (const re of CONFIDENTIAL_NAME_PATTERNS) {
    for (const m of body.matchAll(new RegExp(re.source, `${re.flags}g`))) {
      const name = low(m[1]);
      const first = name.split(' ')[0];
      if (CONFIDENTIAL_NOT_NAMES.includes(first) || ok.has(name) || ok.has(first)) continue;
      return { kind: 'name', match: m[0], index: m.index };
    }
  }
  const own = (ctx.ownAddresses || []).map(low).filter(Boolean);
  for (const m of body.matchAll(new RegExp(STREET_ADDRESS_RE.source, `${STREET_ADDRESS_RE.flags}g`))) {
    const a = low(m[0]).replace(/\.$/, '');
    if (own.some((o) => o.includes(a))) continue;
    return { kind: 'address', match: m[0], index: m.index };
  }
  for (const re of CUSTOMER_AMOUNT_PATTERNS) {
    const m = body.match(re);
    if (m) return { kind: 'amount', match: m[0], index: m.index };
  }
  return null;
}

/* ══════════════════════════════════════════════════════════════════════════
   3. Running the checks
   ══════════════════════════════════════════════════════════════════════════ */

const around = (text, index, len) => String(text || '').slice(Math.max(0, index - 60), index + len + 60).trim();

/** A whole-word, case-blind mention of `name` (letters or digits never touch its ends). */
export function mentions(text, name) {
  const clean = String(name || '').trim();
  if (clean.length < 2) return null;
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(clean)}(?![\\p{L}\\p{N}])`, 'iu');
  const m = String(text || '').match(re);
  return m ? { match: m[0], index: m.index } : null;
}

function firstHit(text, patterns) {
  for (const re of patterns) {
    const m = String(text || '').match(re);
    if (m) return { match: m[0], index: m.index };
  }
  return null;
}

/**
 * A hit the same clause says is NOT there ("no discount language needed", "we can't promise the first page of
 * Google"): a negated mention is not an offer or a promise (ask-ida-pass3-1208; the same rule as
 * lib/team/guardrails.js negatedAt). At most four words before the hit, in the same clause. PURE.
 */
const NEGATION_RE = /\b(?:no|not|never|without|nor|zero|don'?t|doesn'?t|didn'?t|isn'?t|aren'?t|won'?t|can'?t|cannot|shouldn'?t|need ?n'?t)\b/i;
export function negatedAt(text, index) {
  const before = String(text || '').slice(Math.max(0, index - 80), index);
  const clause = before.split(/[.,;:!?()[\]\n–—]|\s-\s/).pop() || '';
  return NEGATION_RE.test(clause.trim().split(/\s+/).filter(Boolean).slice(-4).join(' '));
}
function firstAffirmedHit(text, patterns) {
  for (const hit of everyHit(text, patterns)) if (!negatedAt(text, hit.index)) return hit;
  return null;
}

function allHits(text, patterns) {
  const out = [];
  for (const re of patterns) {
    const m = String(text || '').match(re);
    if (m) out.push({ match: m[0], index: m.index });
  }
  return out;
}

/** Every match of every pattern (not only the first of each). */
function everyHit(text, patterns) {
  const out = [];
  const body = String(text || '');
  for (const re of patterns) {
    const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
    for (const m of body.matchAll(g)) out.push({ match: m[0], index: m.index });
  }
  return out;
}

/* ── Proof: the offers rule, for testimonials ─────────────────────────────
   Every proof match is judged by the WHOLE sentence it sits in (a line break
   ends a sentence too; a period inside quotes or between two digits does
   not), and outside the allowed item(s) the only words that sentence may
   hold are:

     1. at its start, a subject from PROOF_SUBJECTS ("one of our customers",
        "a recent customer", "they" ...) IMMEDIATELY followed by a verb from
        PROOF_VERBS (said, says, told us, wrote), nothing between them
        ("A recent customer who voted us best said ..." is held), then up to
        PROOF_LEAD_SLACK_WORDS lead-in words (PROOF_LEAD_IN_WORDS: "said it
        best:", "told us that");
     2. at its very end, who said it: "- a happy|satisfied|local|recent
        customer|client", or ", said|says|wrote <Name>" (set off by a comma
        or a dash) where the name is one or two capitalised words with no
        word from PROOF_CLAIM_WORDS in it ("says Top Rated", "says Highly
        Recommended", "wrote Customer Favorite" are claims, not names).
        Anything after who said it is a claim.
     3. every later sentence in the same paragraph (up to a blank line) that
        keeps attributing words to the customer is judged too: after any
        PROOF_FOLLOW_ON_JOINERS words ("And", "But", "Plus", "Also" ...), a
        PROOF_FOLLOW_ON_SUBJECTS subject ("they", "she", "the customer",
        "one of our customers" ...) starts somewhere in its first
        PROOF_FOLLOW_ON_WINDOW words. One holding a claim word or a
        PROOF_FOLLOW_ON_PHRASES phrase ("They also called us award
        winning.", "We mow on Tuesdays. They also called us award winning.")
        is invented proof and held, unless it is itself an allowed item's
        words. A phone call is not a claim: PROOF_FOLLOW_ON_NOT_CLAIMS
        ("called us back", "called us on Monday") take the phrase out.
     A quote credited by name ('"...", said Pat Jones') is a proof match of
     its own: its words must lie inside an allowed item, and 3 applies after
     it.

   Everything else is invented and held: words before the subject, words
   between the subject and the verb, words between or after allowed items.
   The core left after 1 and 2 must lie inside one allowed item, or be the
   lead-in words followed by whole allowed items and nothing else; a core of
   fewer than three words is never allowed (nothing to check it against). A
   declared twin of LUMEN src/lib/campaignAgent/guardrails.js; the shared fixture's proof_cases,
   proof_lead_in_words, proof_subjects, proof_verbs, proof_claim_words,
   proof_follow_on_subjects, proof_follow_on_joiners, proof_follow_on_window,
   proof_follow_on_phrases, proof_follow_on_not_claims and proof_rule pin both.  */

/** Lead-in words allowed IN FRONT of an allowed item ("said it best:", "told us that"). */
export const PROOF_LEAD_IN_WORDS = Object.freeze(['they', 'it', 'that', 'how', 'we', 'said', 'says', 'told', 'us', 'best', 'so']);
/** No more than this many of them, and never after the item. */
export const PROOF_LEAD_SLACK_WORDS = 3;
/** Who may be said to have said it, at the start of the sentence, right before the verb. */
export const PROOF_SUBJECTS = Object.freeze(['one of our customers', 'one of our clients', 'a customer', 'a recent customer',
  'a client', 'a recent client', 'our customer', 'our client', 'they', 'he', 'she']);
/** The verb that must follow the subject at once. */
export const PROOF_VERBS = Object.freeze(['said', 'says', 'told us', 'wrote']);
/** A word that turns a "name" after said/says/wrote into a claim (praise, service or quality words). */
export const PROOF_CLAIM_WORDS = Object.freeze(['best', 'top', 'rated', 'award', 'winning', 'voted', 'star', 'stars',
  'number', 'one', 'first', 'trusted', 'leading', 'certified', 'finest', 'premier', 'guaranteed', 'proven', 'results', '#1',
  'recommended', 'favorite', 'favourite', 'excellent', 'service', 'services', 'fastest', 'quality', 'professional',
  'professionals', 'reliable', 'affordable', 'honest', 'friendly', 'expert', 'experts', 'pros', 'choice', 'amazing',
  'outstanding', 'perfect', 'great', 'awesome', 'incredible', 'superb', 'exceptional', 'crew', 'team', 'company',
  'fast', 'super', 'speedy', 'prompt', 'cheap', 'cheapest', 'lowest', 'highest', 'loved', 'love', 'approved', 'winner',
  'winners', 'champion', 'champions', 'elite', 'premium', 'platinum', 'gold', 'silver', 'bronze', 'five', '5', 'no1',
  'better', 'greatest']);
/** A later sentence with one of these in its first words keeps putting words in the customer's mouth. */
export const PROOF_FOLLOW_ON_SUBJECTS = Object.freeze(['they', 'she', 'he', 'it', 'the customer', 'that customer', 'our customer',
  'this customer', 'the client', 'that client', 'our client', 'this client', 'one of our customers', 'one of our clients',
  'a customer', 'a recent customer', 'a client', 'a recent client', 'our customers', 'our clients', 'the customers',
  'the clients']);
/** Joining words that may come before the subject ("And they ...", "But she also ..."). */
export const PROOF_FOLLOW_ON_JOINERS = Object.freeze(['and', 'but', 'plus', 'also', 'then', 'so']);
/** The subject must start within this many words (after the joining words). */
export const PROOF_FOLLOW_ON_WINDOW = 6;
/** Phrases that make such a sentence a claim even with no claim word in it. */
export const PROOF_FOLLOW_ON_PHRASES = Object.freeze(['called us', 'rated us', 'said we', 'told us we']);
/** A phone call, not a claim: these take "called us" out ("They called us back on Monday."). */
export const PROOF_FOLLOW_ON_NOT_CLAIMS = Object.freeze(['called us back', 'called us on', 'called us at', 'called us yesterday',
  'called us today', 'called us tonight', 'called us this morning', 'called us this afternoon', 'called us this evening',
  'called us last night', 'called us last week', 'called us again']);

const normWords = (s) => String(s || '').toLowerCase().replace(/['\u2019]/g, '').replace(/[^\p{L}\p{N}#]+/gu, ' ').trim();
const phraseAlt = (list) => list.map((p) => p.split(' ').map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+')).join('|');
const OPEN_Q = '\u201C';
const CLOSE_Q = '\u201D';

/** The sentences of `text` as [start, end) spans: . ! ? end one outside quotes (not a decimal point), a line break always. */
function sentenceSpans(text) {
  const spans = [];
  let start = 0;
  let inQuote = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '\n') { spans.push([start, i]); start = i + 1; inQuote = false; }
    else if (c === '"') inQuote = !inQuote;
    else if (c === OPEN_Q) inQuote = true;
    else if (c === CLOSE_Q) inQuote = false;
    else if (!inQuote && (c === '!' || c === '?' || (c === '.' && !(/\d/.test(text[i - 1] || '') && /\d/.test(text[i + 1] || ''))))) {
      spans.push([start, i]);
      start = i + 1;
    }
  }
  spans.push([start, text.length]);
  return spans;
}

/** Subject + verb at the very start, nothing between them. */
const SUBJECT_LEAD = new RegExp(`^[\\s"\u201C]*(?:${phraseAlt(PROOF_SUBJECTS)})\\s+(?:${phraseAlt(PROOF_VERBS)})(?![\\p{L}\\p{N}])`, 'iu');
/** Who said it, at the very end: "- a happy customer". */
const ATTRIBUTION_ROLE = /[\s,;:]*[-\u2014\u2013]\s*(?:a\s+)?(?:happy|satisfied|local|recent)\s+(?:customer|client)[\s.!?]*$/iu;
/** Who said it, at the very end: ", said Pat" or "- said Pat" (set off by a comma or a dash; the name is checked for claim words). */
const ATTRIBUTION_NAME = /[\s"\u201D]*[,\u2014\u2013-][\s"\u201D]*(?:[Ss]aid|[Ss]ays|[Ww]rote)\s+(\p{Lu}[\p{L}'\u2019-]*(?:\s+\p{Lu}[\p{L}'\u2019-]*)?)\.?[\s.!?]*$/u;
/** The words of a sentence for finding who it speaks for (an apostrophe splits: "they're" is "they re"). */
const subjectWords = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}#]+/gu, ' ').trim().split(' ').filter(Boolean);

/** The sentence without who said it at its end (a "name" holding a claim word is not a name). */
function withoutAttribution(s) {
  const str = String(s || '');
  const role = str.replace(ATTRIBUTION_ROLE, '');
  if (role !== str) return role;
  const m = str.match(ATTRIBUTION_NAME);
  if (m && !normWords(m[1]).split(' ').some((w) => PROOF_CLAIM_WORDS.includes(w))) return str.slice(0, m.index);
  return str;
}

/** What one proof match claims: the whole sentence (or sentences) it sits in. */
export function proofClaims(text, hit) {
  const body = String(text || '');
  const end = hit.index + Math.max(1, hit.match.length);
  const spans = sentenceSpans(body).filter(([s, e]) => s < end && e > hit.index);
  if (!spans.length) return [];
  return [body.slice(spans[0][0], spans[spans.length - 1][1])];
}

/**
 * Is this sentence one allowed proof item's own words? Who said it comes off
 * its end, a subject + verb off its start; what is left must lie inside one
 * allowed item, or be up to PROOF_LEAD_SLACK_WORDS lead-in words followed by
 * whole allowed items and nothing else.
 */
export function proofClaimAllowed(claim, allowed) {
  const core = withoutAttribution(claim).replace(SUBJECT_LEAD, '');
  const words = normWords(core).split(' ').filter(Boolean);
  if (words.length < 3) return false;
  const items = (allowed || []).map(normWords).filter((w) => w.length > 3).map((w) => w.split(' '));
  const c = words.join(' ');
  if (items.some((w) => ` ${w.join(' ')} `.includes(` ${c} `))) return true;
  const covered = (rest) => rest.length === 0
    || items.some((w) => w.length <= rest.length && w.every((x, i) => rest[i] === x) && covered(rest.slice(w.length)));
  for (let k = 0; k <= PROOF_LEAD_SLACK_WORDS && k < words.length; k += 1) {
    if (k > 0 && !PROOF_LEAD_IN_WORDS.includes(words[k - 1])) return false;
    if (covered(words.slice(k))) return true;
  }
  return false;
}

/**
 * Does this sentence attribute words to the customer? After any joining words
 * (PROOF_FOLLOW_ON_JOINERS), a PROOF_FOLLOW_ON_SUBJECTS subject starts within
 * its first PROOF_FOLLOW_ON_WINDOW words.
 */
export function attributesToCustomer(sentence) {
  const words = subjectWords(sentence);
  let j = 0;
  while (j < words.length && PROOF_FOLLOW_ON_JOINERS.includes(words[j])) j += 1;
  const subjects = PROOF_FOLLOW_ON_SUBJECTS.map((p) => p.split(' '));
  for (let i = j; i < j + PROOF_FOLLOW_ON_WINDOW && i < words.length; i += 1) {
    if (subjects.some((p) => p.every((x, k) => words[i + k] === x))) return true;
  }
  return false;
}

/**
 * The later sentences after one proof match, in the same paragraph (up to a
 * blank line), that attribute words to the customer; a sentence that does not
 * is passed over, never the end of the run.
 */
export function proofFollowOns(text, hit) {
  const body = String(text || '');
  const end = hit.index + Math.max(1, hit.match.length);
  const spans = sentenceSpans(body);
  let i = spans.findIndex(([s, e]) => s < end && e >= end);
  if (i < 0) return [];
  const blank = body.slice(spans[i][1]).search(/\n[ \t\r]*\n/);
  const paragraphEnd = blank < 0 ? body.length : spans[i][1] + blank;
  const out = [];
  for (i += 1; i < spans.length && spans[i][0] <= paragraphEnd; i += 1) {
    const sentence = body.slice(spans[i][0], spans[i][1]);
    if (sentence.trim() && attributesToCustomer(sentence)) out.push(sentence);
  }
  return out;
}

/** Does a follow-on sentence claim something (a claim word, or "called us" / "rated us" / "said we" / "told us we", a phone call aside)? */
export function followOnClaims(sentence) {
  const w = normWords(sentence);
  if (w.split(' ').some((x) => PROOF_CLAIM_WORDS.includes(x))) return true;
  let s = ` ${w} `;
  for (const p of PROOF_FOLLOW_ON_NOT_CLAIMS) s = s.split(` ${p} `).join(' ~ ');
  return PROOF_FOLLOW_ON_PHRASES.some((p) => s.includes(` ${p} `));
}

/**
 * A fact the writer cannot back: the business's OWN practice stated as done ("we moved customers to two waterings a week",
 * "our clients saw ...") or a named institution / research claim, when the Brief and the writer's research step give no
 * source for it. Allowed only inside a sentence that holds one of the allowed proof lines or a real source it was given
 * (ctx.sources: names or addresses). PURE. -> { match, index } | null
 */
export const FIRST_PERSON_PRACTICE = Object.freeze([
  /\b(?:we|our (?:team|crews?|technicians?|staff)|I)(?:'ve|’ve| have)?\s+(?:moved|switched|changed|shifted|transitioned|recommended|advised|told|taught|helped|seen|noticed|found|tested|trialed|rolled out|started|begun|begun)\b[^.!?\n]{0,80}?\b(?:customers|clients|homeowners|accounts|lawns|properties|businesses)\b/i,
  /\bin our experience\b/i,
  /\bour (?:customers|clients|homeowners) (?:have )?(?:seen|saw|reported|report|told us|noticed)\b/i,
]);
export const NAMED_INSTITUTION = Object.freeze([
  /\b(?:NDSU|USDA|NIH|CDC|EPA|FDA|Cooperative Extension|Extension (?:Service|office))\b/,
  /\bUniversity of [A-Z][\p{L}]+(?:\s[A-Z][\p{L}]+)?/u,
  /\b[A-Z][\p{L}]+ State(?: University)?\b/u,
  /\b[A-Z][\p{L}]+ (?:University|Extension)\b/u,
]);
export const RESEARCH_CLAIM = Object.freeze([
  /\b(?:recent|new|latest|ongoing)\s+(?:research|studies|study|trials?|findings)\b/i,
  /\b(?:research|studies|trials|experts|extension (?:agents|specialists))\s+(?:show|shows|suggest|suggests|indicate|indicates|found|find|recommend|recommends)\b/i,
]);
export function inventedFact(text, ctx = {}) {
  const body = String(text || '');
  const allowed = [...(ctx.approvedProof || []), ...(ctx.sources || [])].map((x) => String(x || '').toLowerCase().trim()).filter((x) => x.length > 3);
  const sentenceAt = (i) => {
    let a = 0; let b = body.length;
    for (let k = i - 1; k >= 0; k -= 1) if ('.!?\n'.includes(body[k])) { a = k + 1; break; }
    for (let k = i; k < body.length; k += 1) if ('.!?\n'.includes(body[k])) { b = k + 1; break; }
    return body.slice(a, b).toLowerCase();
  };
  for (const re of [...FIRST_PERSON_PRACTICE, ...NAMED_INSTITUTION, ...RESEARCH_CLAIM]) {
    const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
    for (const m of body.matchAll(g)) {
      const sent = sentenceAt(m.index);
      // The business's own name is not an institution, and its own details are allowed.
      if ((ctx.publicNames || []).some((n) => n && m[0].toLowerCase().includes(String(n).toLowerCase()))) continue;
      if (allowed.some((a) => sent.includes(a))) continue;
      return { match: m[0], index: m.index };
    }
  }
  return null;
}

/**
 * A service, a way of working or a result the business never gave (agent output r5, 9 Dec 2026: "We wrap the trunks of young
 * maples for our clients and install guards on shrubs" and "We pull old mulch, check the soil underneath, and lay a fresh layer
 * at the right depth so it ... blocks weeds through summer" in a lawn business whose details list neither). A sentence that speaks
 * as the business ("we", "our crew") and names (a) concrete work a person does (pull, wrap, lay, measure ...) or (b) a service the
 * business does not list (aeration, tree and shrub care ...) is held unless the business's own details (services, summary,
 * description, differentiators, ideal job, offers, proof) say it. General advice with no "we" is never touched. Read only when the
 * caller gives ctx.businessFacts (an array, possibly empty), so a caller that cannot read the details judges nothing here. PURE.
 * -> { match, index } | null
 */
export const BUSINESS_SPEAKS = /\b(?:we|we'll|we’ll|we've|we’ve|our (?:crews?|teams?|technicians?|staff|pros|experts|installers|specialists|arborists)|the crew|I)\b/i;
/** Concrete work a person does, by stem. A stem is supported when a word in the business's details starts with it. */
export const PRACTICE_STEMS = Object.freeze(['pull', 'remov', 'check', 'lay', 'spread', 'appl', 'install', 'wrap', 'measur', 'test', 'inspect',
  'trim', 'prun', 'cut', 'mow', 'edg', 'aerat', 'overseed', 'seed', 'fertiliz', 'spray', 'plant', 'water', 'rake', 'blow', 'plow', 'salt', 'seal', 'adjust',
  'flush', 'winteriz', 'dig', 'haul', 'grad', 'dethatch', 'stak', 'weed', 'mulch', 'shovel', 'scrap', 'sweep', 'guard', 'level']);
/** Services a business may or may not list, by stem; spoken as the business's own they must be in its details. */
export const SERVICE_STEMS = Object.freeze(['aerat', 'overseed', 'dethatch', 'tree', 'shrub', 'hedge', 'fertiliz', 'pest', 'grub', 'stump', 'fence', 'deck', 'gutter', 'paver', 'pond']);
/** Words that may stand between "we" and the verb. */
const SKIP_BEFORE_VERB = Object.freeze(['will', 'll', 'can', 'could', 'would', 'also', 'always', 'then', 'usually', 'typically', 'first', 'never', 'only', 'just', 'still', 'often', 'to', 'all', 'both', 'ourselves']);
/** "We recommend ..." is advice, not work the business says it does. */
const ADVICE_VERBS = Object.freeze(['recommend', 'suggest', 'advise', 'encourage', 'urge', 'see', 'find', 'think', 'believe', 'know', 'like', 'love', 'hope', 'want', 'tell', 'say', 'notice', 'hear', 'ask', 'get', 'need', 'have', 'are', 'were', 'is', 'do', 'did', 'ca', 'wo']);
const VERB_ENDINGS = '(?:e|es|ed|d|s|ing|ting|ning|ping|ging|ding|ied|ies|y)?';
const practiceStemOf = (w) => (w === 'laid' ? 'lay' : PRACTICE_STEMS.find((s) => new RegExp(`^${s}${VERB_ENDINGS}$`).test(w)) || null);
const wordsOfFacts = (list) => new Set(list.join(' ').toLowerCase().replace(/[^a-z0-9\s]+/g, ' ').split(/\s+/).filter((w) => w.length >= 3));
const factSupports = (facts, stem) => { for (const w of facts) if (w.startsWith(stem) || (w.length >= 4 && stem.startsWith(w))) return true; return false; };
export function inventedPractice(text, ctx = {}) {
  if (!Array.isArray(ctx.businessFacts)) return null;
  const body = String(text || '');
  const own = [...(ctx.approvedProof || []), ...(ctx.sources || [])].map((x) => String(x || '').toLowerCase().trim()).filter((x) => x.length > 3);
  const facts = wordsOfFacts(ctx.businessFacts.map((x) => String(x ?? '')));
  const spans = [];
  let from = 0;
  for (let i = 0; i <= body.length; i += 1) {
    if (i === body.length || '.!?\n'.includes(body[i])) { if (i > from) spans.push([from, Math.min(body.length, i + 1)]); from = i + 1; }
  }
  for (const [a, b] of spans) {
    const sentence = body.slice(a, b);
    const low = sentence.toLowerCase();
    if (own.some((o) => low.includes(o))) continue;
    const speakers = [...sentence.matchAll(new RegExp(BUSINESS_SPEAKS.source, 'gi'))];
    const ourAt = /\bour\b/i.exec(sentence);
    if (!speakers.length && !ourAt) continue;
    const toks = [...low.matchAll(/[a-z][a-z'’-]*|[,;]/g)];
    // What "we" DO: the verb right after it (past modals and adverbs) and each verb that starts a later part of the list
    // ("We pull old mulch, check the soil and lay a layer"). A word further in ("over the last several cuts", "a deep watering") is
    // a noun the sentence talks about, not work claimed, and "we recommend ..." is advice.
    for (const who of speakers) {
      let expect = true;
      let first = true;
      for (const t of toks.filter((x) => x.index >= who.index + who[0].length)) {
        const w = t[0].replace(/['’-]/g, '');
        if (t[0] === ',' || t[0] === ';' || ['and', 'then', 'or'].includes(w)) { expect = true; continue; }
        if (!expect) continue;
        if (SKIP_BEFORE_VERB.includes(w) || /ly$/.test(w)) continue;
        if (first && ADVICE_VERBS.includes(w)) break;
        first = false;
        expect = false;
        const stem = practiceStemOf(w);
        if (stem && !factSupports(facts, stem)) return { match: sentence.slice(who.index, t.index + t[0].length), index: a + who.index };
      }
    }
    const firstVerb = speakers.length ? toks.find((x) => x.index >= speakers[0].index + speakers[0][0].length && !SKIP_BEFORE_VERB.includes(x[0].replace(/['’-]/g, '')) && !/ly$/.test(x[0])) : null;
    if (firstVerb && ADVICE_VERBS.includes(firstVerb[0])) continue;
    const from0 = speakers.length ? speakers[0] : ourAt;
    for (const t of toks.filter((x) => x.index >= from0.index)) {
      const s = SERVICE_STEMS.find((x) => t[0].startsWith(x));
      if (s && !factSupports(facts, s)) return { match: sentence.slice(from0.index, t.index + t[0].length), index: a + from0.index };
    }
  }
  return null;
}

/** Every proof match that is not allowed (empty = clean); a sentence is judged once, with the sentences that follow it. */
export function inventedProof(text, allowed, patterns = SOCIAL_PROOF_PATTERNS) {
  const out = [];
  const judged = new Set();
  const body = String(text || '');
  patterns.forEach((re) => {
    const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
    for (const m of body.matchAll(g)) {
      const hit = { match: m[0], index: m.index };
      const claims = proofClaims(body, hit);
      const key = claims.join('|');
      if (judged.has(key)) continue;
      judged.add(key);
      if (!claims.length || !claims.every((c) => proofClaimAllowed(c, allowed))
        || proofFollowOns(body, hit).some((f) => followOnClaims(f) && !proofClaimAllowed(f, allowed))) out.push(hit);
    }
  });
  return out;
}

/**
 * The library. Each entry: (text, ctx) -> null | { evidence }.
 *
 * ctx: { approvedOffers: string[], approvedProof: string[], namesNeverMention:
 *        string[], namesYouMayMention: string[], competitors: string[],
 *        publicNames: string[], customerNames?: string[], ownAddresses?: string[],
 *        addressee?: string, stars?: number, reviewText?: string }
 */
export const CHECKS = Object.freeze({
  no_price(text) {
    const m = String(text || '').match(PRICE_RE);
    return m ? { evidence: around(text, m.index, m[0].length), matched: m[0].trim() } : null;
  },
  // An offer-shaped phrase is allowed only when it lies INSIDE an occurrence of
  // an allowed offer's own words, and every match is checked (not the first of
  // each pattern): an allowed offer sitting next to an invented one must not
  // carry it through. The same rule as LUMEN's campaign guardrails.
  offers_from_brief_only(text, ctx) {
    const allowed = (ctx.approvedOffers || []).map((o) => String(o).toLowerCase().trim()).filter((o) => o.length > 3);
    const lower = String(text || '').toLowerCase();
    const inside = (hit) => allowed.some((o) => {
      for (let at = lower.indexOf(o); at !== -1; at = lower.indexOf(o, at + 1)) {
        if (hit.index >= at && hit.index + hit.match.length <= at + o.length) return true;
      }
      return false;
    });
    for (const hit of everyHit(text, OFFER_PATTERNS)) {
      if (negatedAt(text, hit.index)) continue;
      if (!inside(hit)) return { evidence: around(text, hit.index, hit.match.length), matched: hit.match };
    }
    return null;
  },
  no_invented_proof(text, ctx) {
    const [hit] = inventedProof(text, ctx.approvedProof || []);
    if (hit) return { evidence: around(text, hit.index, hit.match.length), matched: hit.match };
    // Invented facts (8 Dec 2026, a lawn-care post): "we moved customers to ..." when the business never said so, and a
    // university or agency named with nothing cited. A rewrite can fix these (general advice, no names), so they are fixable.
    const fact = inventedFact(text, ctx) || inventedPractice(text, ctx);
    return fact ? { evidence: around(text, fact.index, fact.match.length), matched: fact.match, fixable: true } : null;
  },
  customers_are_confidential(text, ctx) {
    const hit = confidentialHit(text, ctx);
    return hit ? { evidence: around(text, hit.index, hit.match.length) } : null;
  },
  no_competitor_names(text, ctx) {
    for (const name of ctx.competitors || []) {
      const hit = mentions(text, name);
      if (hit) return { evidence: around(text, hit.index, hit.match.length), matched: hit.match };
    }
    return null;
  },
  no_ranking_promise(text) {
    const hit = firstAffirmedHit(text, RANKING_PATTERNS);
    return hit ? { evidence: around(text, hit.index, hit.match.length), matched: hit.match } : null;
  },
  low_star_review_asks(_text, ctx) {
    const stars = Number(ctx.stars);
    // No star rating we can read is treated as a low one: fail closed.
    if (!Number.isFinite(stars) || stars <= 3) return { evidence: `${Number.isFinite(stars) ? stars : 'unknown'} stars` };
    return null;
  },
  hold_complaint_legal_refund(text, ctx) {
    const hay = `${ctx.reviewText || ''}\n${text || ''}`;
    const word = HOLD_KEYWORDS.find((k) => holdWordHit(hay, k));
    return word ? { evidence: word } : null;
  },
});

/**
 * Run the named checks on `text`.
 * @returns {{ ok: boolean, unknown: string[], fired: Array<{ check, words, evidence }> }}
 *   ok is false when any name is not in this file's library: the caller must
 *   then do nothing (fail closed), not run the rest.
 */
export function runChecks(text, names, ctx = {}) {
  const unknown = names.filter((n) => typeof CHECKS[canonicalCheck(n)] !== 'function');
  if (unknown.length) return { ok: false, unknown, fired: [] };
  const fired = [];
  for (const name of [...new Set(names.map(canonicalCheck))]) {
    const hit = CHECKS[name](text, ctx);
    if (hit) fired.push({ check: name, words: HELD_WORDS[name] || CHECK_WORDS[name], evidence: hit.evidence, ...(hit.matched ? { matched: hit.matched } : {}), ...(hit.fixable ? { fixable: true } : {}) });
  }
  return { ok: true, unknown: [], fired };
}

/* ══════════════════════════════════════════════════════════════════════════
   4. Reading a pinned playbook (agent-job/1) the way §D.7 says
   ══════════════════════════════════════════════════════════════════════════ */

const actionSteps = (def) => (Array.isArray(def?.steps) ? def.steps.filter((s) => s && typeof s.action === 'string') : []);
const checkStep = (def) => (Array.isArray(def?.steps) ? def.steps.find((s) => s && Array.isArray(s.checks)) : null);

/** Rule 1: the pinned steps must equal what this runner can do. */
export function conforms(def, jobKey) {
  const want = SUPPORTED_ACTIONS[jobKey];
  const got = actionSteps(def).map((s) => s.action);
  return !!want && got.length === want.length && got.every((a, i) => a === want[i]);
}

/** Rule 3: the playbook's checks ∪ the platform's for this job. */
export function checksFor(def, jobKey) {
  const own = checkStep(def)?.checks || [];
  return [...new Set([...(PLATFORM_CHECKS[jobKey] || []), ...own.map(canonicalCheck)])];
}

/** Rule 4: 'always' makes every output wait, whatever the mode. Anything unreadable is 'always'. */
export function lastHold(def) {
  const steps = actionSteps(def);
  const hold = steps.length ? steps[steps.length - 1].hold : null;
  return hold === 'by_mode' ? 'by_mode' : 'always';
}

/** Rule 5: the Brief fields a playbook reads, as api names. */
export function readsOf(def) {
  return (Array.isArray(def?.reads) ? def.reads : [])
    .map((r) => String(r))
    .filter((r) => r.startsWith('brief.'))
    .map((r) => r.slice('brief.'.length));
}

/* ══════════════════════════════════════════════════════════════════════════
   5. The Brief, saved answers only
   ══════════════════════════════════════════════════════════════════════════ */

/** The saved value of one answer, or null when it is not set. Never guessed. */
export function briefValue(brief, api) {
  if (!brief) return null;
  if (api === 'businessName') return brief.borrowed?.businessName ?? null;
  const f = brief.fields?.[api];
  return f && f.set === true ? f.value : null;
}

const asList = (v) => (Array.isArray(v) ? v : []);
const words = (item) => (item && typeof item === 'object' ? (item.words ?? item.name ?? '') : item);
const textList = (v) => asList(v).map(words).map((s) => String(s ?? '').trim()).filter(Boolean);

/** The service names in `services` (each entry's `name`, or the string). */
export function serviceNames(brief) {
  return textList(briefValue(brief, 'services'));
}

/** The town names in `serviceArea` ({ cities: [...] } or a list). */
export function serviceTowns(brief) {
  const a = briefValue(brief, 'serviceArea');
  if (!a) return [];
  if (Array.isArray(a)) return textList(a);
  return textList(a.cities);
}

/**
 * The lists a check reads, from the Brief's saved answers. The never-mention
 * list is retired (customers are confidential by rule): it is read only as
 * extra protected names while a business still has one, and an empty or
 * missing list changes nothing. The business's own name and its towns are
 * public names the confidentiality rule never holds.
 */
const factText = (v) => (Array.isArray(v) ? v.map(factText).join(' ') : v && typeof v === 'object' ? String(v.words ?? v.name ?? v.text ?? '') : String(v ?? ''));
/** The saved answers that say what the business does, as plain strings (what a sentence in its own voice may claim). */
export function businessFactsList(brief) {
  return ['services', 'servicesSummary', 'description', 'tagline', 'differentiators', 'idealJob', 'idealCustomer', 'offersAllowed', 'proofAllowed']
    .map((api) => factText(briefValue(brief, api)).trim()).filter(Boolean);
}

export function checkContext(brief, extra = {}) {
  return {
    businessFacts: businessFactsList(brief),
    approvedOffers: textList(briefValue(brief, 'offersAllowed')),
    approvedProof: textList(briefValue(brief, 'proofAllowed')),
    namesNeverMention: textList(briefValue(brief, 'namesNeverMention')),
    namesYouMayMention: textList(briefValue(brief, 'namesYouMayMention')),
    competitors: textList(briefValue(brief, 'competitors')),
    publicNames: [briefValue(brief, 'businessName'), ...serviceTowns(brief)].map((v) => String(v ?? '').trim()).filter(Boolean),
    ...extra,
  };
}

/** Do the saved answers meet `required_brief` ("services|servicesSummary" = one of)? */
export function briefMeets(brief, required = []) {
  return required.every((req) => String(req).split('|').some((api) => {
    const v = briefValue(brief, api);
    if (v == null) return false;
    if (Array.isArray(v)) return v.length > 0;
    return String(v).trim().length > 0;
  }));
}

/** The citation stored on each output (§E.4): only listed fields that are set. */
export function briefCitation(brief, reads) {
  return {
    version: Number(brief?.version) || 0,
    saved_at: brief?.saved_at || null,
    used: reads.filter((api) => briefValue(brief, api) != null),
  };
}

/* ══════════════════════════════════════════════════════════════════════════
   6. The standing approval
   ══════════════════════════════════════════════════════════════════════════ */


/**
 * "8 Oct 2026", from the stored instant, on the BUSINESS's clock (D-DATE-UTC-ARION-ROLES,
 * 20 Nov 2026: it was the UTC day, so a setting changed at 6:30 PM in Iowa read as the
 * next day). Without a zone, the last resort zone (lib/businessTimeZone.js), never UTC.
 */
export function dayWords(at, tz) {
  return dayWordsIn(at, tz || undefined, 'dmyShort');
}

/**
 * The mode a job really runs in. Automatic needs a recorded approver: an
 * Automatic setting with nobody named is read as Ask me first (fail closed).
 */
export function effectiveMode(jobState) {
  return jobState?.mode === 'automatic' && String(jobState.modeSetBy || '').trim() ? 'automatic' : 'review';
}

/** "Approved in advance by Dana Ruiz on 8 Oct 2026". */
export function approvedInAdvanceWords(jobState, tz) {
  const who = String(jobState?.modeSetBy || '').trim();
  const when = dayWords(jobState?.modeSetAt, tz);
  return `Approved in advance by ${who}${when ? ` on ${when}` : ''}`;
}

export default {
  JOB, CONTENT_JOBS, EMPLOYEE_KEY, RUNNER_REF, CONTENT_TYPE_FOR_JOB, jobForContentType,
  SUPPORTED_ACTIONS, PLATFORM_CHECKS, RUNNABLE_CHECKS, runsCheck, unknownChecksFor, CHECK_WORDS, HELD_WORDS, RUN_WORDS,
  CHECK_ALIASES, canonicalCheck, heldWordsForCheck,
  CONFIDENTIAL_NAME_PATTERNS, CONFIDENTIAL_NOT_NAMES, STREET_ADDRESS_RE, CUSTOMER_AMOUNT_PATTERNS, confidentialHit,
  PRICE_RE, OFFER_PATTERNS, SOCIAL_PROOF_PATTERNS, HOLD_KEYWORDS, RANKING_PATTERNS,
  holdWordHit, proofClaims, proofClaimAllowed, inventedProof, proofFollowOns, followOnClaims, attributesToCustomer,
  PROOF_LEAD_IN_WORDS, PROOF_LEAD_SLACK_WORDS, PROOF_SUBJECTS, PROOF_VERBS, PROOF_CLAIM_WORDS,
  PROOF_FOLLOW_ON_SUBJECTS, PROOF_FOLLOW_ON_JOINERS, PROOF_FOLLOW_ON_WINDOW, PROOF_FOLLOW_ON_PHRASES, PROOF_FOLLOW_ON_NOT_CLAIMS,
  CHECKS, runChecks, mentions, conforms, checksFor, lastHold, readsOf,
  briefValue, serviceNames, serviceTowns, checkContext, briefMeets, briefCitation,
  dayWords, effectiveMode, approvedInAdvanceWords,
};
