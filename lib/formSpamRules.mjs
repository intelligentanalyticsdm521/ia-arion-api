// formSpamRules.mjs — the website-form spam rules. Pure: no database, no
// network of its own (the Turnstile check takes the fetch it should use).
//
// BYTE-IDENTICAL COPY in arion-api lib/formSpamRules.mjs and LUMEN-API
// src/lib/formSpamRules.mjs. Each repo's test compares its copy with the
// other's when both checkouts sit side by side. Change one, copy it to the
// other. (LUMEN is CommonJS; it loads this file with import().)
//
// Scope: SCOPE_ARION_REDESIGN_ONE_BUILDER_STATIC_SITES_2026-10-22.md, work
// step 1, "Spam lockdown on existing sites' forms" (Brandon, 22 Oct 2026).
//
// HOW A VERDICT IS MADE. Every check that fires adds points and one plain
// reason; 5 points or more is spam. Nothing here is a model call: each reason
// says what it saw ("3 links in the message"), so an owner can read why a
// message went to spam and a person can check the arithmetic.
//
//   hidden trap field filled in ........ 10   (only robots fill it in)
//   sent under 3 seconds after load .... 10   (signed time stamp)
//   robot check (ALTCHA) failed ....... 10   (forged or wrong; checked on our server)
//   robot check missing on our form .... 10   (the form showed it, or carries our stamp)
//   robot check used twice .............. 10   (each challenge counts once)
//   robot check expired .................. 3
//   Turnstile failed / missing .......... 10   (an optional extra, only on a site with its own keys)
//   time stamp signature wrong .......... 3   (a cached page after a token
//                                              change can do this; not alone)
//   links: 1 → 1, 2 → 2, 3 or more → 5
//   [url=…] or <a href> in the text ..... 3
//   each known spam phrase .............. 3
//   throwaway email domain .............. 5
//   same message within 24 hours ........ 5
//   too many from one address ........... 5
//   too many for one website in an hour . 5
//   a pattern the owner marked .......... +2 per "Mark as spam",
//                                         -2 per "Not spam", between -6 and +6
//
// A form that never carried a guard field (an older plugin, a hand-written
// embed) is simply not judged on it: a missing stamp or token is "not checked",
// never spam, unless the form says it showed the robot check.

import crypto from 'node:crypto';

export const SPAM_THRESHOLD = 5;
export const MIN_SECONDS = 3;

/** Hidden fields people never see. Any non-empty value is a robot. */
export const TRAP_FIELDS = Object.freeze(['ia_hp', 'ia_website_hp']);
/** "<unix seconds>.<signature>", written when the form was shown. */
export const STAMP_FIELD = 'ia_ts';
/** What the ALTCHA widget adds to the form it sits in (its payload, base64 JSON). */
export const ALTCHA_FIELD = 'altcha';
/** '1' when the page showed the ALTCHA robot check (so a missing payload means a robot). */
export const ALTCHA_SHOWN_FIELD = 'ia_altcha';
/** What Cloudflare's widget adds to the form it sits in (an optional per-site extra). */
export const TURNSTILE_FIELD = 'cf-turnstile-response';
/** '1' when the page showed the robot check (so a missing token means a robot). */
export const TURNSTILE_SHOWN_FIELD = 'ia_turnstile';
/** The visitor's address, as the website saw it (the plugin posts from its server). */
export const CLIENT_IP_FIELD = 'ia_client_ip';

export const GUARD_FIELDS = Object.freeze([
  ...TRAP_FIELDS, STAMP_FIELD, ALTCHA_FIELD, ALTCHA_SHOWN_FIELD, TURNSTILE_FIELD, TURNSTILE_SHOWN_FIELD, CLIENT_IP_FIELD,
  // Elementor posts its own fields as form_fields[...]; ours ride beside them.
  'g-recaptcha-response',
]);

export const POINTS = Object.freeze({
  trap: 10,
  too_fast: 10,
  altcha_failed: 10,
  altcha_missing: 10,
  altcha_replayed: 10,
  altcha_expired: 3,
  turnstile_failed: 10,
  turnstile_missing: 10,
  bad_stamp: 3,
  link_markup: 3,
  phrase: 3,
  throwaway_email: 5,
  duplicate: 5,
  rate_ip: 5,
  rate_site: 5,
  learned_step: 2,
  learned_cap: 6,
});

/** Phrases that, in a contact form, are nearly always a pitch. Lower case. */
export const SPAM_PHRASES = Object.freeze([
  'seo services', 'search engine optimization services', 'first page of google',
  'page 1 of google', 'rank your website', 'ranking your website', 'improve your ranking',
  'increase your traffic', 'boost your traffic', 'more traffic to your website',
  'guest post', 'guest posting', 'backlinks', 'link building', 'high quality links',
  'web design services', 'redesign your website', 'website redesign proposal',
  'app development services', 'outsource', 'virtual assistant services',
  'lead generation services', 'b2b leads', 'email list', 'buy email',
  'crypto', 'bitcoin', 'forex', 'binary options', 'investment opportunity',
  'casino', 'betting', 'viagra', 'cialis', 'payday loan', 'business loan approved',
  'dear sir/madam', 'dear sir or madam', 'dear website owner', 'dear business owner',
  'i was on your website', 'i came across your website', 'noticed your website',
  'whatsapp me', 'contact me on whatsapp', 'telegram', 'unsubscribe here',
  'this is not spam', 'not a spam', 'limited time offer', 'act now',
  'ai chatbot for your website', 'explainer video', 'cheap price',
]);

/** Disposable inbox providers. Lower case, matched on the domain or a subdomain. */
export const THROWAWAY_DOMAINS = Object.freeze([
  'mailinator.com', 'guerrillamail.com', 'guerrillamail.net', 'sharklasers.com',
  '10minutemail.com', '10minutemail.net', 'temp-mail.org', 'tempmail.com', 'tempmail.net',
  'tempmailo.com', 'temp-mail.io', 'yopmail.com', 'yopmail.net', 'trashmail.com',
  'trashmail.de', 'getnada.com', 'nada.email', 'dispostable.com', 'maildrop.cc',
  'throwawaymail.com', 'fakeinbox.com', 'mintemail.com', 'mohmal.com', 'emailondeck.com',
  'moakt.com', 'tempr.email', 'discard.email', 'mailnesia.com', 'mailcatch.com',
  'spamgourmet.com', 'getairmail.com', 'burnermail.io', 'mytemp.email', 'tmpmail.org',
  'tmail.ws', 'emailfake.com', 'fakemail.net', 'inboxkitten.com', 'mail.tm',
]);

/** Everyday mailbox providers: never learned as a spam pattern (one bad
 *  sender on gmail.com must not send every gmail.com customer to spam). */
export const COMMON_MAIL_DOMAINS = Object.freeze([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'ymail.com', 'outlook.com', 'hotmail.com',
  'live.com', 'msn.com', 'icloud.com', 'me.com', 'mac.com', 'aol.com', 'proton.me',
  'protonmail.com', 'comcast.net', 'att.net', 'sbcglobal.net', 'verizon.net',
  'charter.net', 'cox.net', 'mediacombb.net', 'gmx.com', 'mail.com', 'zoho.com',
]);

const str = (v) => (v == null ? '' : String(v));

function hmac(secret, text) {
  return crypto.createHmac('sha256', String(secret)).update(String(text)).digest('hex');
}

/**
 * The time stamp a form carries: when it was shown, signed so a robot cannot
 * write its own. `scope` ties it to one website (its site id) or one form.
 */
export function signStamp(secret, scope, tsSec) {
  const ts = Math.floor(Number(tsSec));
  return `${ts}.${hmac(secret, `${scope}|${ts}`).slice(0, 32)}`;
}

/**
 * @returns {{ state: 'missing'|'bad'|'too_fast'|'ok', seconds: number|null }}
 */
export function checkStamp({ stamp, secret, scope, nowMs = Date.now(), minSeconds = MIN_SECONDS }) {
  const s = str(stamp).trim();
  if (!s) return { state: 'missing', seconds: null };
  const m = /^(\d{9,11})\.([0-9a-f]{32})$/i.exec(s);
  if (!m || !secret) return { state: 'bad', seconds: null };
  const ts = Number(m[1]);
  const want = hmac(secret, `${scope}|${ts}`).slice(0, 32);
  const a = Buffer.from(want, 'utf8');
  const b = Buffer.from(m[2].toLowerCase(), 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { state: 'bad', seconds: null };
  const seconds = Math.floor(nowMs / 1000) - ts;
  if (seconds < minSeconds) return { state: 'too_fast', seconds };
  return { state: 'ok', seconds };
}

/** The answers map a submission carries, whatever it is called. */
export function answersOf(body) {
  const b = body && typeof body === 'object' ? body : {};
  for (const key of ['fields', 'raw_fields', 'custom_fields']) {
    const v = b[key];
    if (v && typeof v === 'object' && !Array.isArray(v)) return v;
    if (typeof v === 'string' && v.trim().startsWith('{')) {
      try { const p = JSON.parse(v); if (p && typeof p === 'object') return p; } catch { /* not JSON */ }
    }
  }
  return {};
}

/** A guard value from the top level or the answers map. */
export function guardValue(body, name) {
  const b = body && typeof body === 'object' ? body : {};
  if (b[name] != null && str(b[name]) !== '') return str(b[name]);
  const answers = answersOf(b);
  if (answers[name] != null && str(answers[name]) !== '') return str(answers[name]);
  return '';
}

/** Was a hidden trap field filled in? */
export function trapFilled(body) {
  return TRAP_FIELDS.some((f) => guardValue(body, f).trim() !== '');
}

/** A copy without our guard fields, so a token never lands in a stored answer. */
export function withoutGuardFields(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return obj;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (GUARD_FIELDS.includes(k)) continue;
    out[k] = v;
  }
  return out;
}

/** All the words a visitor typed, in one string (message first). */
export function textOf({ message, fields } = {}) {
  const parts = [str(message)];
  const answers = fields && typeof fields === 'object' ? fields : {};
  for (const [k, v] of Object.entries(answers)) {
    if (GUARD_FIELDS.includes(k)) continue;
    if (v == null) continue;
    const t = Array.isArray(v) ? v.join(' ') : typeof v === 'object' ? '' : str(v);
    if (t && t !== str(message)) parts.push(t);
  }
  return parts.join('\n').trim();
}

/** Domains of the links in a text, lower case, in order, repeats kept. */
export function linkDomains(text) {
  const out = [];
  const re = /\b(?:https?:\/\/|www\.)([a-z0-9.-]+\.[a-z]{2,})/gi;
  let m;
  while ((m = re.exec(str(text)))) out.push(m[1].toLowerCase().replace(/^www\./, ''));
  return out;
}

export function emailDomain(email) {
  const e = str(email).trim().toLowerCase();
  const at = e.lastIndexOf('@');
  return at > 0 ? e.slice(at + 1) : '';
}

function domainIn(domain, list) {
  return !!domain && list.some((d) => domain === d || domain.endsWith(`.${d}`));
}

export function phrasesIn(text) {
  const t = ` ${str(text).toLowerCase().replace(/\s+/g, ' ')} `;
  return SPAM_PHRASES.filter((p) => t.includes(p));
}

/** Same person, same words: the key for "same message within 24 hours". */
export function contentHash({ email, phone, message, text } = {}) {
  const norm = (v) => str(v).toLowerCase().replace(/\s+/g, ' ').trim();
  const words = norm(text || message);
  if (!words && !norm(email) && !norm(phone)) return null;
  return crypto.createHash('sha256').update(`${norm(email)}|${norm(phone).replace(/\D/g, '')}|${words}`).digest('hex');
}

/**
 * The patterns a submission carries that an owner's mark can teach:
 * the sender's email domain (never an everyday provider), each link's domain,
 * and each known phrase. `{ kind, pattern }`, deduplicated.
 */
export function patternsOf({ email, text } = {}) {
  const seen = new Set();
  const out = [];
  const add = (kind, pattern) => {
    const p = str(pattern).trim().toLowerCase().slice(0, 200);
    if (!p) return;
    const key = `${kind}|${p}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ kind, pattern: p });
  };
  const ed = emailDomain(email);
  if (ed && !domainIn(ed, COMMON_MAIL_DOMAINS)) add('email_domain', ed);
  for (const d of linkDomains(text)) add('link_domain', d);
  for (const p of phrasesIn(text)) add('phrase', p);
  return out;
}

/** What one learned pattern is worth: +2 per spam mark, -2 per not-spam, ±6. */
export function learnedPoints(spamMarks, hamMarks) {
  const raw = POINTS.learned_step * (Number(spamMarks) || 0) - POINTS.learned_step * (Number(hamMarks) || 0);
  return Math.max(-POINTS.learned_cap, Math.min(POINTS.learned_cap, raw));
}

/** How a pattern is named in a reason. */
function patternWords(kind, pattern) {
  if (kind === 'email_domain') return `email from ${pattern}`;
  if (kind === 'link_domain') return `a link to ${pattern}`;
  return `"${pattern}"`;
}

/**
 * The content checks. `learned` maps "kind|pattern" to { spam_marks, ham_marks }.
 * @returns {Array<{code:string, points:number, text:string}>}
 */
export function contentReasons({ email, text, learned = new Map() } = {}) {
  const reasons = [];
  const links = linkDomains(text);
  if (links.length) {
    const points = links.length >= 3 ? 5 : links.length;
    reasons.push({ code: 'links', points, text: `${links.length} link${links.length === 1 ? '' : 's'} in the message` });
  }
  if (/\[url=|<a\s+href/i.test(str(text))) {
    reasons.push({ code: 'link_markup', points: POINTS.link_markup, text: 'Link code in the message' });
  }
  for (const p of phrasesIn(text)) {
    reasons.push({ code: 'phrase', points: POINTS.phrase, text: `Known spam phrase "${p}"` });
  }
  const ed = emailDomain(email);
  if (domainIn(ed, THROWAWAY_DOMAINS)) {
    reasons.push({ code: 'throwaway_email', points: POINTS.throwaway_email, text: `Throwaway email address (${ed})` });
  }
  for (const { kind, pattern } of patternsOf({ email, text })) {
    const row = learned.get(`${kind}|${pattern}`);
    if (!row) continue;
    const points = learnedPoints(row.spam_marks, row.ham_marks);
    if (!points) continue;
    const spam = Number(row.spam_marks) || 0;
    const ham = Number(row.ham_marks) || 0;
    reasons.push({
      code: 'learned',
      points,
      text: points > 0
        ? `You marked messages with ${patternWords(kind, pattern)} as spam (${spam} time${spam === 1 ? '' : 's'})`
        : `You marked messages with ${patternWords(kind, pattern)} as not spam (${ham} time${ham === 1 ? '' : 's'})`,
    });
  }
  return reasons;
}

/**
 * Should this submission carry an ALTCHA solution? Yes when the form says it
 * showed the robot check, or when it carries our time stamp (every form we
 * draw carries both, and a robot that keeps the stamp cannot drop the check).
 */
export function altchaExpected(body) {
  return guardValue(body, ALTCHA_SHOWN_FIELD) === '1' || guardValue(body, STAMP_FIELD).trim() !== '';
}

/**
 * Reasons for the robot checks (trap, stamp, ALTCHA, Turnstile).
 *   altcha.state: 'ok' | 'failed' (forged or wrong) | 'missing' | 'replayed'
 *                 | 'expired' | 'skipped' (no key here) | 'not_checked'
 */
export function robotReasons({ trap, stamp, turnstile, altcha }) {
  const reasons = [];
  if (trap) reasons.push({ code: 'trap', points: POINTS.trap, text: 'A hidden field only robots fill in was filled in' });
  if (stamp?.state === 'too_fast') {
    reasons.push({ code: 'too_fast', points: POINTS.too_fast, text: `Sent ${Math.max(0, stamp.seconds)} second${stamp.seconds === 1 ? '' : 's'} after the page opened` });
  } else if (stamp?.state === 'bad') {
    reasons.push({ code: 'bad_stamp', points: POINTS.bad_stamp, text: "The form's time stamp did not check out" });
  }
  if (altcha?.state === 'failed') {
    reasons.push({ code: 'altcha_failed', points: POINTS.altcha_failed, text: 'The robot check failed (the answer was forged or wrong)' });
  } else if (altcha?.state === 'missing') {
    reasons.push({ code: 'altcha_missing', points: POINTS.altcha_missing, text: 'The robot check was on the form but not completed' });
  } else if (altcha?.state === 'replayed') {
    reasons.push({ code: 'altcha_replayed', points: POINTS.altcha_replayed, text: 'The robot check answer had already been used' });
  } else if (altcha?.state === 'expired') {
    reasons.push({ code: 'altcha_expired', points: POINTS.altcha_expired, text: 'The robot check had expired' });
  }
  if (turnstile?.state === 'failed') {
    reasons.push({ code: 'turnstile_failed', points: POINTS.turnstile_failed, text: 'The robot check failed' });
  } else if (turnstile?.state === 'missing') {
    reasons.push({ code: 'turnstile_missing', points: POINTS.turnstile_missing, text: 'The robot check was shown but not completed' });
  }
  return reasons;
}

/** Points to a verdict. */
export function verdictOf(reasons) {
  const score = (reasons || []).reduce((n, r) => n + (Number(r.points) || 0), 0);
  return { verdict: score >= SPAM_THRESHOLD ? 'spam' : 'clean', score };
}

/**
 * Cloudflare Turnstile, checked on our server.
 *   no secret configured → { state: 'skipped' }   (the caller logs it once)
 *   no token, widget not shown → { state: 'not_checked' }
 *   no token, widget shown → { state: 'missing' }
 *   Cloudflare says no → { state: 'failed', codes }
 *   Cloudflare unreachable → { state: 'unavailable' }  (never spam on our outage)
 */
export async function verifyTurnstile({ secret, token, shown, ip, fetchImpl, timeoutMs = 5000 }) {
  if (!secret) return { state: 'skipped' };
  const t = str(token).trim();
  if (!t) return { state: shown ? 'missing' : 'not_checked' };
  const doFetch = fetchImpl || globalThis.fetch;
  try {
    const form = new URLSearchParams({ secret, response: t });
    if (ip) form.set('remoteip', ip);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let res;
    try {
      res = await doFetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
        signal: ctrl.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    const data = await res.json().catch(() => ({}));
    if (data && data.success === true) return { state: 'ok' };
    const codes = Array.isArray(data?.['error-codes']) ? data['error-codes'] : [];
    // Our own key being wrong is our problem, not the visitor's.
    if (codes.some((c) => /secret/i.test(c))) return { state: 'unavailable', codes };
    return { state: 'failed', codes };
  } catch (e) {
    return { state: 'unavailable', codes: [String(e?.name || 'error')] };
  }
}
