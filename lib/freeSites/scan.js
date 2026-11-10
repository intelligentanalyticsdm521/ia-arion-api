// lib/freeSites/scan.js — the content scan every free website passes before
// it is published (PLAN_IDA_WORK 5.5; SCOPE_ARION_CATALOG_2026-11-10 evening
// amendment: "an automatic scan of every published page (login/password
// forms, known bad links)").
//
// Each page's markup is read for:
//   credential forms   a password box; boxes for a card number, its code, a
//                      social security number, a bank login, a wallet's
//                      recovery words; a form that sends to anywhere but us
//   bad links          a link to a host IDA has listed as bad (arion.
//                      free_site_bad_host, a taken-down free site, the
//                      FREE_SITE_BAD_HOSTS setting); a page that sends the
//                      visitor straight on to another site
//   phishing words     "verify your account", "your account has been
//                      suspended", "enter your password" ...
//   crypto and pharmacy spam
//   impersonation      another company's name in the page title or main
//                      heading, worse when the page also asks for sign-in
//                      details
//
// VERDICT: 'block' (not published; the owner reads why), 'review' (published,
// and it waits in IDA's review list), 'pass'. Clear phishing blocks; a single
// suspicious phrase only asks for a person to look. Pure: the bad hosts come in.

import { BRANDS_ANYWHERE, BRAND_WORDS } from './rules.js';

const PHISHING_PHRASES = [
  /verify (?:your|the) (?:account|identity|email|login|information)/i,
  /(?:your )?account (?:has been|was|is|will be) (?:suspended|locked|limited|disabled|closed|restricted)/i,
  /confirm (?:your|the) (?:identity|account|password|billing|card)/i,
  /unusual (?:sign[- ]?in )?activity/i,
  /update (?:your|the) (?:payment|billing|card) (?:details|information|method)/i,
  /enter (?:your|the) (?:password|passcode|pin|login)/i,
  /(?:log|sign) ?in to (?:continue|restore|unlock|verify)/i,
  /(?:seed|recovery|secret) phrase/i,
  /private key/i,
  /claim (?:your|the) (?:reward|prize|refund|gift)/i,
  /you(?:'ve| have) (?:won|been selected)/i,
  /(?:re)?activate your account/i,
];
const CRYPTO_PHRASES = [
  /\bair ?drop\b/i, /double your (?:bitcoin|btc|eth|crypto|money)/i, /guaranteed (?:returns|profit|income)/i,
  /send (?:btc|eth|usdt|bitcoin|crypto)/i, /\bwallet ?connect\b/i, /crypto (?:investment|mining) (?:plan|platform|opportunity)/i,
  /\b(?:\d+)x (?:your|returns)/i, /connect (?:your )?wallet/i, /\bnft (?:mint|giveaway)\b/i,
];
const PHARMA_WORDS = [
  /\bviagra\b/i, /\bcialis\b/i, /\blevitra\b/i, /\btramadol\b/i, /\boxycodone\b/i, /\bxanax\b/i, /\bphentermine\b/i,
  /\bambien\b/i, /\bvalium\b/i, /online pharmacy/i, /(?:no|without(?: a)?) prescription/i, /\bkamagra\b/i,
];
const SENSITIVE_FIELD = /(?:card.?(?:number|no)|cc.?num|credit.?card|cvv|cvc|security.?code|expir|ssn|social.?security|routing.?number|account.?number|bank.?(?:login|user|pass)|seed.?(?:phrase|words)|mnemonic|recovery.?(?:phrase|words)|private.?key|passcode|\bpin\b)/i;

/** Text a person reads on the page (scripts, styles and tags out). */
export function visibleText(html) {
  return String(html || '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&#39;|&apos;/gi, "'").replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

/** "https://Sub.Example.com:443/x" -> "sub.example.com"; null when it is not an address with a host. */
export function hostOf(url) {
  const m = /^(?:https?:)?\/\/([^/?#:\s]+)/i.exec(String(url || '').trim());
  return m ? m[1].toLowerCase().replace(/\.$/, '') : null;
}

/** Is this host (or a parent of it) on the list? */
export function hostListed(host, list) {
  if (!host || !list) return false;
  const parts = host.split('.');
  for (let i = 0; i < parts.length - 1; i++) if (list.has(parts.slice(i).join('.'))) return true;
  return false;
}

const attr = (tag, name) => {
  const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return m ? (m[2] ?? m[3] ?? m[4] ?? '') : null;
};

const brandIn = (text) => {
  const flat = String(text || '').toLowerCase();
  const words = flat.split(/[^a-z0-9]+/).filter(Boolean);
  const any = BRANDS_ANYWHERE.find((b) => flat.replace(/[^a-z0-9]/g, '').includes(b));
  if (any) return any;
  return words.find((w) => BRAND_WORDS.has(w) && w.length >= 4 && !['live', 'office', 'steam', 'meta'].includes(w)) || null;
};

/**
 * Scan one page. Pure.
 * @param {string} html
 * @param {{ path?: string, allowedFormHosts?: Set<string>, badHosts?: Set<string>, ownHost?: string|null }} o
 * @returns {{ path: string, findings: {level: 'block'|'review', code: string, detail: string}[] }}
 */
export function scanPage(html, { path = 'index.html', allowedFormHosts = new Set(), badHosts = new Set(), ownHost = null } = {}) {
  const findings = [];
  const add = (level, code, detail) => findings.push({ level, code, detail });
  const src = String(html || '');

  // Credential and payment boxes.
  let credential = false;
  for (const m of src.matchAll(/<input\b[^>]*>/gi)) {
    const tag = m[0];
    const type = String(attr(tag, 'type') || 'text').toLowerCase();
    const label = [attr(tag, 'name'), attr(tag, 'id'), attr(tag, 'placeholder'), attr(tag, 'autocomplete'), attr(tag, 'aria-label')].filter(Boolean).join(' ');
    if (type === 'hidden') continue;
    if (type === 'password') { credential = true; add('block', 'password_box', 'a box that asks for a password'); continue; }
    if (SENSITIVE_FIELD.test(label)) { credential = true; add('block', 'sensitive_box', `a box that asks for "${label.slice(0, 40)}"`); }
  }
  // Forms that send somewhere else.
  for (const m of src.matchAll(/<form\b[^>]*>/gi)) {
    const action = attr(m[0], 'action');
    const host = hostOf(action);
    if (host && host !== ownHost && !hostListed(host, allowedFormHosts)) add('block', 'form_elsewhere', `a form that sends to ${host}`);
    if (action && /^\s*(?:javascript|data):/i.test(action)) add('block', 'form_script', 'a form that runs code instead of sending');
  }
  // Links.
  for (const m of src.matchAll(/\b(?:href|src|action)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    const url = m[2] ?? m[3] ?? m[4] ?? '';
    const host = hostOf(url);
    if (host && hostListed(host, badHosts)) add('block', 'bad_host', `a link to ${host}, which is on the list of bad sites`);
    if (/^\s*data:text\/html/i.test(url)) add('block', 'data_page', 'a link that opens a hidden page');
    if (host && /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) add('review', 'ip_link', `a link to a bare server address (${host})`);
  }
  // A page that sends the visitor straight on.
  const refresh = /<meta\b[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*>/i.exec(src);
  if (refresh) {
    const target = /url\s*=\s*['"]?([^'">\s]+)/i.exec(attr(refresh[0], 'content') || '');
    const host = target ? hostOf(target[1]) : null;
    if (host && host !== ownHost) add('block', 'redirect_away', `the page sends visitors straight on to ${host}`);
  }
  for (const m of src.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)) {
    const js = m[1];
    const go = /(?:window\.|document\.|top\.)?location(?:\.href)?\s*=\s*["'](https?:\/\/[^"']+)/i.exec(js) || /location\.(?:replace|assign)\(\s*["'](https?:\/\/[^"']+)/i.exec(js);
    const host = go ? hostOf(go[1]) : null;
    if (host && host !== ownHost) add('review', 'script_redirect', `a script that sends visitors to ${host}`);
    if (/\batob\s*\(/.test(js) && /document\.write|innerHTML\s*=/.test(js)) add('review', 'hidden_code', 'a script that writes hidden content onto the page');
  }

  // Words.
  const text = visibleText(src);
  const phishing = PHISHING_PHRASES.filter((re) => re.test(text)).length;
  if (phishing >= 2) add('block', 'phishing_words', 'several sign-in or account warnings (the wording phishing pages use)');
  else if (phishing === 1) add('review', 'phishing_words', 'a sign-in or account warning (the wording phishing pages use)');
  const crypto = CRYPTO_PHRASES.filter((re) => re.test(text)).length;
  if (crypto >= 2) add('block', 'crypto_spam', 'crypto giveaway or investment wording');
  else if (crypto === 1) add('review', 'crypto_spam', 'crypto giveaway or investment wording');
  const pharma = PHARMA_WORDS.filter((re) => re.test(text)).length;
  if (pharma >= 2) add('block', 'pharma_spam', 'medicine sales wording (the wording pharmacy spam uses)');
  else if (pharma === 1) add('review', 'pharma_spam', 'a prescription medicine name');

  // Another company's name where the page says who it is.
  const title = (/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(src) || [])[1] || '';
  const h1 = visibleText((/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(src) || [])[1] || '');
  const brand = brandIn(`${visibleText(title)} ${h1}`);
  if (brand) {
    if (credential || phishing) add('block', 'impersonation', `the page is titled with another company's name (${brand}) and asks for sign-in details`);
    else add('review', 'impersonation', `the page is titled with another company's name (${brand})`);
  }
  return { path, findings };
}

/**
 * Scan every page of a website.
 * @param {Map<string, Buffer>} files
 * @param {{ allowedFormHosts?: Set<string>, badHosts?: Set<string>, ownHost?: string|null }} o
 * @returns {{ verdict: 'pass'|'review'|'block', findings: {path, level, code, detail}[] }}
 */
export function scanSite(files, o = {}) {
  const findings = [];
  for (const [path, buf] of files) {
    if (!/\.html?$/i.test(path)) continue;
    const r = scanPage(buf.toString('utf8'), { ...o, path });
    for (const f of r.findings) findings.push({ path, ...f });
  }
  const verdict = findings.some((f) => f.level === 'block') ? 'block' : findings.length ? 'review' : 'pass';
  return { verdict, findings };
}

/** The owner's sentence for a blocked publish (what was found, where). Pure. */
export function blockWords(result) {
  const blocks = result.findings.filter((f) => f.level === 'block');
  const where = (p) => (p === 'index.html' ? 'the home page' : p.replace(/\/?index\.html$/, '') || p);
  const lines = blocks.slice(0, 3).map((f) => `${where(f.path)}: ${f.detail}`);
  const more = blocks.length > 3 ? ` and ${blocks.length - 3} more` : '';
  return `This website was not published: free websites cannot ask for passwords or payment details, send forms elsewhere, or carry wording or links used for scams. Found ${lines.join('; ')}${more}. Change these and publish again, or ask us to look at it.`;
}

export default { scanSite, scanPage, visibleText, hostOf, hostListed, blockWords };
