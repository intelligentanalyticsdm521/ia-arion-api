// lib/freeSites/rules.js — the address rules for a free website,
// <label>.idasites.com (PLAN_IDA_WORK 7.8 and 5.5; SCOPE_ARION_CATALOG_2026-11-10,
// amendments of 10 Nov: "free sites only on idasites.com", a SEPARATE domain
// from getida.ai "so a bad free site can never get getida.ai blocklisted").
//
// A label is one DNS label under the free sites domain. It is refused when it
//   * is not 3 to 40 lowercase letters, digits or dashes (starts and ends with
//     a letter or digit), the shape lib/websiteBuilder/staticHost.js already used;
//   * is a word IDA keeps for itself (mail, www, admin, login, our product names,
//     every path segment in lib/reserved-slugs.json);
//   * carries a swear word or a slur;
//   * names another company (paypal-help, apple-id-check): the commonest
//     phishing trick on a free subdomain;
//   * reads like a sign-in or account page (secure-login, verify-account).
//
// Matching is done on a "flattened" copy: lowercased, look-alike digits and
// symbols turned back into letters (0->o, 1->i, 3->e, 4->a, 5->s, 7->t, @->a,
// $->s), dashes removed. Short or ordinary words (apple, chase, ups, sex) only
// count as a WHOLE dash-separated word, so "pineapple-bakery" and "purchase-
// point" are fine; distinctive ones (paypal, microsoft, coinbase) count
// anywhere in the label.
//
// TWO ANSWERS, as in lib/reservedSlugs.js: a label somebody TYPED is refused
// with a sentence they can read (checkLabel); a label we DERIVED from a
// business name is repaired so a sign-up never fails over a name
// (repairLabel). Pure.

import { RESERVED_SEGMENTS } from '../reservedSlugs.js';

/** The free sites' own domain. Never a brand domain (getida.ai, the agency's). */
export const FREE_SITES_DOMAIN = 'idasites.com';

/** The domain free labels live under: ARION_FREE_SITE_DOMAIN when set, else idasites.com. */
export function freeSitesDomain(env = process.env) {
  return String(env.ARION_FREE_SITE_DOMAIN || FREE_SITES_DOMAIN).trim().toLowerCase();
}

export const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;

/** Words IDA keeps (hosting, mail, sign-in, our own names). Whole label only. */
export const RESERVED_WORDS = Object.freeze(new Set([
  // the labels staticHost.js kept before
  'www', 'app', 'api', 'mail', 'send', 'book', 'crew', 'customer', 'portal', 'admin', 'staging', 'dev', 'test',
  'ia', 'arion', 'oliver', 'spark', 'stella', 'lumen',
  // Brandon's own apps on idasites.com (7 Dec 2026). 'lifeiq' freed 8 Dec: the app moved to app.lifeiq.idasites.com and the Life IQ website takes lifeiq
  'fatebound',
  // hosting and mail
  'smtp', 'imap', 'pop', 'pop3', 'ftp', 'sftp', 'ssh', 'ns', 'ns1', 'ns2', 'ns3', 'ns4', 'mx', 'dns',
  'autodiscover', 'autoconfig', 'webmail', 'email', 'cpanel', 'whm', 'hpanel', 'cdn', 'static', 'assets', 'media',
  'img', 'images', 'files', 'file', 'download', 'downloads', 'upload', 'uploads', 'origin', 'server', 'host', 'proxy',
  // sign-in, money, the platform's own pages
  'login', 'signin', 'signup', 'register', 'auth', 'oauth', 'sso', 'id', 'my', 'me', 'account', 'accounts',
  'billing', 'pay', 'payment', 'payments', 'checkout', 'wallet', 'secure', 'security', 'verify',
  'help', 'support', 'status', 'docs', 'blog', 'news', 'shop', 'store', 'home', 'about', 'legal', 'privacy', 'terms',
  'abuse', 'report', 'postmaster', 'hostmaster', 'webmaster', 'root', 'administrator', 'sysadmin', 'system',
  // our names
  'ida', 'getida', 'idasites', 'site', 'sites', 'argus', 'forge', 'hestia', 'insights',
  // nonsense values
  'example', 'demo', 'sample', 'null', 'undefined', 'localhost', 'none', 'default',
  // the app path segments (lib/reserved-slugs.json), the dotted ones cannot be labels anyway
  ...RESERVED_SEGMENTS.filter((s) => LABEL_RE.test(s)),
]));

/** Swear words and slurs that count anywhere in a label (distinctive enough). */
export const PROFANE_ANYWHERE = Object.freeze([
  'fuck', 'shit', 'cunt', 'nigger', 'nigga', 'faggot', 'asshole', 'bitch', 'bastard', 'whore', 'slut', 'porn',
  'hentai', 'milf', 'pussy', 'motherf', 'dickhead', 'jizz', 'wank',
]);
/** Ones that only count as a whole word (too many innocent words contain them). */
export const PROFANE_WORDS = Object.freeze(new Set([
  'fag', 'fags', 'cock', 'cocks', 'dick', 'dicks', 'cum', 'sex', 'sexy', 'xxx', 'nazi', 'kkk', 'retard', 'retards',
  'spic', 'chink', 'kike', 'tranny', 'tits', 'tit', 'ass', 'nude', 'nudes', 'rape', 'escort', 'escorts', 'anal',
]));

/** Other companies' names that count anywhere (distinctive). */
export const BRANDS_ANYWHERE = Object.freeze([
  'paypal', 'microsoft', 'office365', 'coinbase', 'binance', 'metamask', 'netflix', 'wellsfargo', 'bankofamerica',
  'americanexpress', 'capitalone', 'citibank', 'docusign', 'dropbox', 'instagram', 'facebook', 'whatsapp', 'linkedin',
  'icloud', 'appleid', 'gmail', 'hotmail', 'youtube', 'tiktok', 'snapchat', 'roblox', 'socialsecurity', 'cashapp',
  'venmo', 'blockchain', 'trustwallet', 'walletconnect', 'getida', 'idasites', 'intelligentanalytics', 'hostinger',
  'godaddy', 'cloudflare', 'squarespace', 'shopify', 'quickbooks', 'intuit', 'turbotax', 'robinhood', 'ledgerlive',
]);
/** Other companies' names that only count as a whole word. */
export const BRAND_WORDS = Object.freeze(new Set([
  'apple', 'google', 'amazon', 'chase', 'ups', 'usps', 'fedex', 'dhl', 'irs', 'ebay', 'att', 'verizon', 'tmobile',
  'comcast', 'xfinity', 'adobe', 'outlook', 'live', 'meta', 'steam', 'stripe', 'wix', 'amex', 'zelle', 'kraken',
  'trezor', 'medicare', 'medicaid', 'dmv', 'walmart', 'costco', 'twitter', 'yahoo', 'aol', 'office', 'ida', 'irsgov',
]));

/** Words that make a label read like a sign-in or account page. */
export const PHISHING_WORDS = Object.freeze(new Set([
  'login', 'logon', 'signin', 'password', 'passwd', 'verify', 'verification', 'verified', '2fa', 'mfa', 'otp',
  'unlock', 'suspended', 'reactivate', 'seedphrase', 'airdrop', 'giveaway', 'refund',
]));
/** The few that count anywhere in a label (nothing innocent contains them). */
export const PHISHING_ANYWHERE = Object.freeze(['password', 'passwd', 'signin', 'seedphrase', 'walletconnect', 'verification']);
/** Ordinary words that only count when two of them, or one with a phishing word, are together. */
export const ACCOUNT_WORDS = Object.freeze(new Set([
  'secure', 'security', 'account', 'accounts', 'support', 'billing', 'update', 'wallet', 'bank', 'banking', 'helpdesk',
  'service', 'customer', 'confirm', 'alert', 'notice', 'claim', 'reward',
]));

const LOOKALIKE = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', '@': 'a', $: 's', '!': 'i', '|': 'l' };

/** "PayPa1-Support" -> "paypalsupport" (look-alikes back to letters, dashes out). Pure. */
export function flatten(s) {
  return String(s || '').toLowerCase().replace(/[0-9@$!|]/g, (c) => LOOKALIKE[c] || c).replace(/[^a-z0-9]/g, '');
}

/** The dash-separated words, each flattened. Pure. */
export function wordsOf(label) {
  return String(label || '').toLowerCase().split(/-+/).map(flatten).filter(Boolean);
}

/**
 * What is wrong with a label, as a code and a sentence, or null when it can be given.
 * @returns {{ code: string, reason: string } | null}
 */
export function labelIssue(label) {
  const l = String(label || '').trim().toLowerCase();
  if (!LABEL_RE.test(l)) return { code: 'bad_shape', reason: 'Use 3 to 40 letters, digits or dashes, starting and ending with a letter or digit.' };
  for (const variant of l.includes('1') ? [l, l.replace(/1/g, 'l')] : [l]) {
    const issue = issueOf(l, variant);
    if (issue) return issue;
  }
  return null;
}

function issueOf(l, variant) {
  const words = wordsOf(variant);
  const flat = flatten(variant);
  if (RESERVED_WORDS.has(l) || RESERVED_WORDS.has(flat)) return { code: 'reserved', reason: 'That address is kept for our own use. Try one closer to your business name.' };
  if (PROFANE_ANYWHERE.some((w) => flat.includes(w)) || words.some((w) => PROFANE_WORDS.has(w)) || PROFANE_WORDS.has(flat)) {
    return { code: 'not_allowed', reason: 'That address uses a word we do not allow. Try another.' };
  }
  if (BRANDS_ANYWHERE.some((b) => flat.includes(b)) || words.some((w) => BRAND_WORDS.has(w)) || BRAND_WORDS.has(flat)) {
    return { code: 'brand', reason: 'That address uses another company\'s name. Use your own business name.' };
  }
  const phishing = words.filter((w) => PHISHING_WORDS.has(w)).length + PHISHING_ANYWHERE.filter((p) => flat.includes(p)).length;
  const account = words.filter((w) => ACCOUNT_WORDS.has(w)).length;
  if (phishing > 0 || account >= 2) {
    return { code: 'looks_like_sign_in', reason: 'That address reads like a sign-in or account page. Use your business name instead.' };
  }
  return null;
}

/** The sentence for a typed label, or null when it is fine (the shape staticHost.js returned). */
export function labelProblem(label) {
  const i = labelIssue(label);
  return i ? i.reason : null;
}

/**
 * A label made from a business name, made safe without failing: a reserved
 * word gets "site" on the end, anything else that is refused becomes
 * "site" + a short random part (the caller passes it, so this stays pure).
 */
export function repairLabel(derived, randomPart = '') {
  let l = String(derived || '').toLowerCase().replace(/[^a-z0-9-]/g, '').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  if (l.length < 3) l = `site${l}`;
  const issue = labelIssue(l);
  if (!issue) return l;
  if (issue.code === 'reserved' || issue.code === 'bad_shape') {
    const withSite = `${l.slice(0, 36)}site`;
    if (!labelIssue(withSite)) return withSite;
  }
  const r = String(randomPart || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) || '0';
  return `site${r}`;
}

export default { FREE_SITES_DOMAIN, freeSitesDomain, LABEL_RE, labelIssue, labelProblem, repairLabel, flatten, wordsOf };
