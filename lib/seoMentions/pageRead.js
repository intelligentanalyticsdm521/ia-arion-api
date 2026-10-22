// lib/seoMentions/pageRead.js - read one page on the web for the mention
// finder (SEO > Links & Mentions). Pure functions plus one fetch through our
// crawler's SSRF-safe fetch (lib/audit/safeFetch.js: public addresses only,
// every redirect checked, 8 s, 2 MB, HTML only).
//
// What a page tells us:
//   - does it NAME the business (its name, without a legal ending or "The",
//     or its web address written out), and which tracked competitors it names
//     (lib/seoAi/mentions.js findMentions, the same rule as the AI answers);
//   - every link on it to the business's website (any subdomain, http or
//     https, and any old address the business has used);
//   - the phone numbers printed on it (US style, digits only) and whether
//     the business's own number is among them;
//   - how to reach the page's owner: the first mailto: address, else a link
//     that looks like a contact page.

import { safeFetch } from '../audit/safeFetch.js';
import { anchorsOf, decodeEntities } from '../audit/checks.js';
import { findMentions, bareHost } from '../seoAi/mentions.js';
import { sameSite } from '../serpFeed.js';
import { markdownToHtml } from '../youContents.js';

const PHONE_RE = /(?:\+?1[\s.-]?)?\(?([2-9]\d{2})\)?[\s.-]?(\d{3})[\s.-]?(\d{4})\b/g;
const EMAIL_RE = /^mailto:([^?]+)/i;
const CONTACT_HREF = /contact|get-in-touch|reach-us|about-us/i;
const MAX_TEXT = 300_000;

/** The visible words of a page (scripts, styles and tags removed). Pure. */
export function visibleText(html) {
  const s = String(html || '').slice(0, 2 * MAX_TEXT)
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ');
  return decodeEntities(s).replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
}

/** The page's <title>, or null. Pure. */
export function titleOf(html) {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(String(html || ''));
  return m ? decodeEntities(m[1]).replace(/\s+/g, ' ').trim().slice(0, 400) || null : null;
}

/** "(515) 555-0100" -> "5155550100". Every US phone number in a text. Pure. */
export function phonesIn(text) {
  const out = new Set();
  for (const m of String(text || '').matchAll(PHONE_RE)) out.add(`${m[1]}${m[2]}${m[3]}`);
  return [...out];
}

/** A phone number as ten digits, or null. Pure. */
export function phoneDigits(phone) {
  const d = String(phone || '').replace(/\D/g, '');
  const ten = d.length === 11 && d.startsWith('1') ? d.slice(1) : d;
  return ten.length === 10 ? ten : null;
}

/** "5155550100" -> "(515) 555-0100". Pure. */
export function phoneWords(digits) {
  const d = String(digits || '');
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : d;
}

/**
 * What one page says about the business. Pure.
 * @param {string} html
 * @param {{ pageUrl, brandName, domain, oldDomains?: string[], phone?: string|null,
 *           competitors?: Array<{ domain, name }> }} who
 */
export function analyzePage(html, who = {}) {
  const text = visibleText(html);
  const found = findMentions(text, {
    brand: { name: who.brandName || null, domains: [who.domain, ...(who.oldDomains || [])].filter(Boolean) },
    competitors: who.competitors || [],
  });
  const ourHosts = [who.domain, ...(who.oldDomains || [])].map(bareHost).filter(Boolean);
  const links = [];
  let contactEmail = null;
  let contactUrl = null;
  for (const a of anchorsOf(html)) {
    const href = String(a.href || '').trim();
    const mail = EMAIL_RE.exec(href);
    if (mail && !contactEmail) { contactEmail = decodeURIComponent(mail[1]).trim().slice(0, 320) || null; continue; }
    let abs = null;
    try { abs = new URL(href, who.pageUrl).href; } catch { continue; }
    if (!/^https?:/i.test(abs)) continue;
    const host = bareHost(abs);
    const ours = ourHosts.find((h) => sameSite(host, h));
    if (ours) links.push({ href: abs.slice(0, 1000), text: String(a.text || '').slice(0, 200), oldDomain: bareHost(who.domain) !== ours && !sameSite(host, who.domain) });
    else if (!contactUrl && sameSite(host, bareHost(who.pageUrl)) && (CONTACT_HREF.test(abs) || /contact/i.test(a.text || ''))) contactUrl = abs.slice(0, 1000);
  }
  const phones = phonesIn(text);
  const ownPhone = phoneDigits(who.phone);
  return {
    title: titleOf(html),
    textChars: text.length,
    namesUs: found.brand.mentioned,
    competitorsNamed: found.competitors.filter((c) => c.mentioned).map((c) => c.name || c.domain),
    links,
    phones,
    hasOwnPhone: ownPhone ? phones.includes(ownPhone) : null,
    otherPhones: ownPhone ? phones.filter((p) => p !== ownPhone) : [],
    contactEmail,
    contactUrl,
  };
}

/**
 * Fetch one page and analyze it. Never throws: { ok: true, ...analysis, finalUrl }
 * or { ok: false, reason }.
 */
export async function readPage(url, who, { fetchImpl = safeFetch, env = process.env } = {}) {
  try {
    const res = await fetchImpl(url, { htmlOnly: true, env, timeoutMs: 8000, maxBytes: 2 * 1024 * 1024 });
    if (!res || res.status >= 400) return { ok: false, status: res?.status ?? null, reason: `the page answered ${res?.status || 'nothing'}` };
    const html = Buffer.isBuffer(res.body) ? res.body.toString('utf8') : String(res.body || '');
    return { ok: true, finalUrl: res.url || url, ...analyzePage(html, { ...who, pageUrl: res.url || url }) };
  } catch (err) {
    return { ok: false, reason: err?.message || 'the page could not be read' };
  }
}

/**
 * A page read by the fallback reader (lib/youContents.js: markdown), analyzed
 * the same way as one we read ourselves. Pure.
 */
export function pageFromContents(p, who) {
  const html = p.html || markdownToHtml(p.markdown, p.title);
  const a = analyzePage(html, { ...who, pageUrl: p.url });
  return { ok: true, finalUrl: p.url, ...a, title: a.title || p.title || null, via: 'fallback' };
}

/**
 * Where a link to us goes, checked: the status after redirects. Never throws.
 * { status, finalUrl, toHome, insecure }
 */
export async function checkTarget(href, { domain, fetchImpl = safeFetch, env = process.env } = {}) {
  let status = null;
  let finalUrl = href;
  try {
    const res = await fetchImpl(href, { method: 'GET', env, timeoutMs: 8000, maxBytes: 512 * 1024 });
    status = res?.status ?? null;
    finalUrl = res?.url || href;
  } catch (err) {
    return { status: null, finalUrl: href, toHome: false, insecure: /^http:/i.test(href), error: err?.message || 'unreachable' };
  }
  let toHome = false;
  try {
    const from = new URL(href);
    const to = new URL(finalUrl);
    toHome = from.pathname.replace(/\/+$/, '') !== '' && to.pathname.replace(/\/+$/, '') === '' && sameSite(to.hostname, domain);
  } catch { toHome = false; }
  return { status, finalUrl, toHome, insecure: /^http:/i.test(href) };
}

/** The list key of a page: no scheme, no www, no trailing slash, no fragment, lower case. Pure. */
export function urlKey(url) {
  const s = String(url || '').trim().toLowerCase().replace(/#.*$/, '').replace(/^[a-z]+:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '');
  return s.slice(0, 400);
}

export default { visibleText, titleOf, phonesIn, phoneDigits, phoneWords, analyzePage, readPage, pageFromContents, checkTarget, urlKey };
