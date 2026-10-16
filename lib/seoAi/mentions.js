// lib/seoAi/mentions.js — the brand and competitor mention finder (scope
// sections 3 and 5.5: "stores the answer, finds the brand and competitors").
// Pure: text in, findings out. No database, no network.
//
// WHAT COUNTS AS A MENTION
//   The business: its recorded name (from the business identity; the runner
//   passes it in, nothing here is anyone's name), the same name without a
//   legal ending ("LLC", "Inc", "Co" ...) or a leading "The", and the site's
//   own address ("example.com" written in the text).
//   A competitor: its display name when one is recorded, and its address.
//   Matching ignores case, accents, apostrophes and punctuation, and needs
//   whole words, so "Acme" never matches inside "Acmeville".
//
// POSITION is where the business is named among the businesses the answer
// names (the business and the tracked competitors), by first mention: 1 when
// it is named first. null when the business is not named.
//
// SENTIMENT is our own word rule on the sentences that name the business
// (positive, neutral or negative). null when the business is not named.

const LEGAL_ENDINGS = new Set(['llc', 'inc', 'incorporated', 'co', 'corp', 'corporation', 'company', 'ltd', 'limited', 'pllc', 'pc', 'lp', 'llp', 'plc']);
const MIN_VARIANT_LENGTH = 3;

/** Lower case, no accents, no apostrophes, "&" -> "and", every other mark -> one space. Pure. */
export function normalizeText(s) {
  return String(s || '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['‘’ʼ`]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** "https://www.Example.com/x" -> "example.com". Pure. */
export function bareHost(value) {
  let s = String(value || '').trim().toLowerCase();
  if (!s) return '';
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').split(/[/?#]/)[0].split('@').pop().split(':')[0];
  return s.replace(/^www\./, '').replace(/\.$/, '');
}

/** The ways a business name is written: the name, without a legal ending, without a leading "The". Pure. */
export function nameVariants(name) {
  const base = normalizeText(name);
  if (!base) return [];
  const out = new Set([base]);
  let words = base.split(' ');
  while (words.length > 1 && LEGAL_ENDINGS.has(words[words.length - 1])) {
    words = words.slice(0, -1);
    out.add(words.join(' '));
  }
  for (const v of [...out]) {
    if (v.startsWith('the ') && v.length > 4) out.add(v.slice(4));
  }
  return [...out].filter((v) => v.length >= MIN_VARIANT_LENGTH);
}

/** The ways an address is written in prose: "example.com" (as normalized words "example com"). Pure. */
export function domainVariants(domain) {
  const host = bareHost(domain);
  if (!host || !host.includes('.')) return [];
  const v = normalizeText(host);
  return v.length >= MIN_VARIANT_LENGTH ? [v] : [];
}

/** Every start index of the whole-word phrase `variant` in normalized `hay`. Pure. */
function indexesOf(hay, variant) {
  const out = [];
  if (!variant) return out;
  const padded = ` ${hay} `;
  const needle = ` ${variant} `;
  let from = 0;
  for (;;) {
    const i = padded.indexOf(needle, from);
    if (i < 0) break;
    out.push(i); // the leading space's index in `padded` is the phrase's index in `hay`
    from = i + needle.length - 1;
  }
  return out;
}

function findOne(hay, variants) {
  let first = null;
  let count = 0;
  let matched = null;
  for (const v of variants) {
    const hits = indexesOf(hay, v);
    count += hits.length;
    if (hits.length && (first == null || hits[0] < first)) {
      first = hits[0];
      matched = v;
    }
  }
  return { mentioned: first != null, firstIndex: first, count, matched };
}

/** The variants the business is matched by, from the same inputs findMentions takes. Pure. */
export function brandVariantsOf(brand = {}) {
  return [...new Set([
    ...nameVariants(brand?.name),
    ...(Array.isArray(brand?.domains) ? brand.domains : []).flatMap(domainVariants),
  ])];
}

/**
 * Find the business and the competitors in one answer. Pure.
 * @param {string} text  the answer text
 * @param {{ brand: { name?: string|null, domains?: string[] },
 *           competitors?: Array<{ domain: string, name?: string|null }> }} who
 * @returns {{ brand: { mentioned, firstIndex, count, matched },
 *             competitors: Array<{ domain, name, mentioned, firstIndex, count }>,
 *             position: number|null }}
 */
export function findMentions(text, who = {}) {
  const hay = normalizeText(text);
  const brandVariants = brandVariantsOf(who?.brand);
  const brand = findOne(hay, brandVariants);
  const brandHosts = new Set((who?.brand?.domains || []).map(bareHost).filter(Boolean));
  const seen = new Set();
  const competitors = [];
  for (const c of Array.isArray(who?.competitors) ? who.competitors : []) {
    const domain = bareHost(c?.domain);
    if (!domain || seen.has(domain) || brandHosts.has(domain)) continue;
    seen.add(domain);
    const variants = [...new Set([...nameVariants(c?.name), ...domainVariants(domain)])]
      // words that are also the business's own never count for a competitor
      .filter((v) => !brandVariants.includes(v));
    const f = findOne(hay, variants);
    competitors.push({ domain, name: c?.name ? String(c.name) : null, mentioned: f.mentioned, firstIndex: f.firstIndex, count: f.count });
  }
  let position = null;
  if (brand.mentioned) {
    const ahead = competitors.filter((c) => c.mentioned && c.firstIndex < brand.firstIndex).length;
    position = ahead + 1;
  }
  return { brand, competitors, position };
}

const POSITIVE = ['best', 'top', 'top rated', 'highly rated', 'highly recommended', 'recommended', 'trusted', 'reliable', 'excellent', 'great', 'outstanding', 'reputable', 'praised', 'popular', 'award winning', 'five star', '5 star', 'leading', 'favorite', 'well reviewed', 'positive reviews'];
const NEGATIVE = ['avoid', 'complaint', 'complaints', 'poor', 'worst', 'bad', 'negative reviews', 'bad reviews', 'scam', 'unreliable', 'overpriced', 'rude', 'lawsuit', 'not recommended', 'mixed reviews', 'out of business', 'beware'];

/**
 * Our word rule for how an answer speaks of the business: the sentences that
 * name it are read for words of praise and words of warning. Pure.
 * @returns {'positive'|'neutral'|'negative'|null} null when no sentence names the business
 */
export function sentimentOf(text, variants) {
  const vs = (Array.isArray(variants) ? variants : []).filter(Boolean);
  if (!vs.length) return null;
  const sentences = String(text || '').split(/(?<=[.!?])\s+|\n+/).map(normalizeText).filter(Boolean);
  const about = sentences.filter((s) => vs.some((v) => indexesOf(s, v).length));
  if (!about.length) return null;
  let pos = 0;
  let neg = 0;
  for (const s of about) {
    for (const w of POSITIVE) pos += indexesOf(s, w).length;
    for (const w of NEGATIVE) neg += indexesOf(s, w).length;
  }
  if (neg > pos) return 'negative';
  if (pos > neg) return 'positive';
  return 'neutral';
}
