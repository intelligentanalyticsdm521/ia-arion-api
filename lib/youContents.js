// lib/youContents.js - the FALLBACK page reader for the SEO features that read
// OTHER websites (the mention finder's page reads, the competitor content
// gap). Brandon, 22 Oct 2026: our own reader (lib/audit/safeFetch.js, free)
// always goes first; only a page it could not read (blocked, JavaScript-only,
// no answer in time) is sent here.
//
// You.com Contents API (you.com/docs/api-reference/contents/contents, read
// 22 Oct 2026):
//   POST https://ydc-index.io/v1/contents   header X-API-Key: <key>
//   body { urls: [...], formats: ['markdown'], crawl_timeout }
//   answer [ { url, title, markdown, html } ]   (a page it cannot read may be left out)
// Price (Brandon, 22 Oct 2026): $1 per 1,000 pages. At most 10 addresses a request.
//
// Money rules, the same as every paid pull (lib/seoFeedLive.js):
//   - nothing is called without YOU_CONTENTS_API_KEY (a Key Vault reference in
//     the App Service settings); unset = 'not_configured', no network call;
//   - the caller checks the site's month cap BEFORE the request
//     (lib/seoPageFallback.js);
//   - the cost row (arion.seo_feed_cost, provider 'you.com', purpose
//     'page_read', units = pages sent) is written BEFORE the answer is used;
//     a cost row that cannot be written means the answer is dropped.
// Tests use a fake fetch; dev never calls the live API (the key is not in the
// dev .env).

export const CONTENTS_ENDPOINT = 'https://ydc-index.io/v1/contents';
export const CONTENTS_PROVIDER = 'you.com';
export const CONTENTS_PURPOSE = 'page_read';
export const CONTENTS_MAX_URLS = 10;
/** Dollars per page sent ($1 per 1,000). */
export const CONTENTS_USD_PER_PAGE = 0.001;
const TIMEOUT_MS = 45_000;

/** Is the fallback reader set up? Pure. */
export function contentsConfig(env = process.env) {
  const key = String(env.YOU_CONTENTS_API_KEY || '').trim();
  return key ? { ok: true, key } : { ok: false };
}

/** Dollars for n pages, rounded to the cost column's six places. Pure. */
export function contentsUsd(n) {
  return Math.round(Math.max(0, Number(n) || 0) * CONTENTS_USD_PER_PAGE * 1e6) / 1e6;
}

const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * The markdown You.com gives back, as just enough HTML for our page analysis
 * (lib/seoMentions/pageRead.js analyzePage): the title, the words, and every
 * [text](address) as a link (mailto: included). Pure.
 */
export function markdownToHtml(markdown, title = null) {
  const md = String(markdown || '');
  const parts = [];
  let last = 0;
  const LINK = /!?\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
  let m;
  while ((m = LINK.exec(md))) {
    parts.push(escapeHtml(md.slice(last, m.index)));
    if (m[0].startsWith('!')) parts.push(escapeHtml(m[1]));
    else parts.push(`<a href="${escapeHtml(m[2])}">${escapeHtml(m[1])}</a>`);
    last = m.index + m[0].length;
  }
  parts.push(escapeHtml(md.slice(last)));
  const body = parts.join('').split(/\n{2,}/).map((p) => `<p>${p}</p>`).join('\n');
  return `<html><head><title>${escapeHtml(title || '')}</title></head><body>${body}</body></html>`;
}

/**
 * Read up to 10 pages. Never throws. Answers
 *   { ok: true, pages: [{ url, title, markdown, html }], usd, costId, units }
 *   { ok: false, code: 'not_configured' | 'bad_request' | 'unreachable' | 'refused' | 'cost_not_recorded', message, maybeBilled? }
 * @param {string[]} urls
 * @param {{ tenantId, siteId }} who  for the cost row
 * @param {{ env, fetchImpl, recordCost(row) -> costId }} deps
 */
export async function readContents(urls, who, deps = {}) {
  const env = deps.env || process.env;
  const cfg = contentsConfig(env);
  if (!cfg.ok) return { ok: false, code: 'not_configured', message: 'The fallback page reader is not set up (YOU_CONTENTS_API_KEY).' };
  if (typeof deps.recordCost !== 'function') throw new Error('readContents needs deps.recordCost: every call records its cost first');
  const list = [...new Set((urls || []).map((u) => String(u || '').trim()).filter((u) => /^https?:\/\//i.test(u)))];
  if (!list.length) return { ok: false, code: 'bad_request', message: 'No addresses to read.' };
  if (list.length > CONTENTS_MAX_URLS) return { ok: false, code: 'bad_request', message: `At most ${CONTENTS_MAX_URLS} addresses a request.` };
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), deps.timeoutMs || TIMEOUT_MS);
  let res;
  let payload;
  try {
    res = await fetchImpl(CONTENTS_ENDPOINT, {
      method: 'POST',
      headers: { 'X-API-Key': cfg.key, 'Content-Type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ urls: list, formats: ['markdown'], crawl_timeout: 20 }),
      signal: ctl.signal,
    });
    payload = await res.json().catch(() => null);
  } catch (err) {
    clearTimeout(timer);
    // No answer: we cannot tell whether it was billed, so the cost is recorded
    // anyway (the cap must never under-count).
    try { await deps.recordCost(costRow(list.length, who, 'no answer')); } catch { /* the answer is not used either way */ }
    return { ok: false, code: 'unreachable', maybeBilled: true, message: `The fallback page reader could not be reached (${err?.name === 'AbortError' ? 'no answer in time' : err?.message || 'network error'}).` };
  }
  clearTimeout(timer);
  if (!res || !res.ok) {
    const detail = payload?.detail || payload?.error || `status ${res?.status ?? 'none'}`;
    return { ok: false, code: 'refused', message: `The fallback page reader refused the request (${String(detail).slice(0, 200)}).` };
  }
  let costId;
  try {
    costId = await deps.recordCost(costRow(list.length, who));
  } catch (err) {
    return { ok: false, code: 'cost_not_recorded', maybeBilled: true, message: `The pages were read but their cost could not be recorded, so they will not be used (${err.message}).` };
  }
  const rows = Array.isArray(payload) ? payload : (Array.isArray(payload?.results) ? payload.results : []);
  const pages = rows
    .filter((r) => r && r.url && (r.markdown || r.html))
    .map((r) => ({ url: String(r.url), title: r.title ? String(r.title) : null, markdown: r.markdown ? String(r.markdown) : null, html: r.html ? String(r.html) : null }));
  return { ok: true, pages, usd: contentsUsd(list.length), costId, units: list.length };

  function costRow(units, w, note = null) {
    return {
      tenantId: w?.tenantId, siteId: w?.siteId, provider: CONTENTS_PROVIDER, endpoint: '/v1/contents',
      purpose: CONTENTS_PURPOSE, units, usd: contentsUsd(units), requestRef: note,
    };
  }
}

export default { CONTENTS_ENDPOINT, CONTENTS_PROVIDER, CONTENTS_PURPOSE, CONTENTS_MAX_URLS, CONTENTS_USD_PER_PAGE, contentsConfig, contentsUsd, markdownToHtml, readContents };
