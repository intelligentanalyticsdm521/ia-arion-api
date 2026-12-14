/**
 * Bing Webmaster Tools API Client
 * Base URL: https://ssl.bing.com/webmaster/api.svc/json
 * Auth: API key passed as query param `apikey`
 *
 * Features: retry (3x with exponential backoff), error handling
 */

const BING_WMT_BASE = 'https://ssl.bing.com/webmaster/api.svc/json';

// ---------------------------------------------------------------------------
// Core request helper
// ---------------------------------------------------------------------------

/**
 * Make a request to the Bing Webmaster Tools API with retry logic.
 * @param {string} method   - HTTP method (GET or POST)
 * @param {string} path     - API path (e.g. "/GetQueryStats")
 * @param {string} apiKey   - Bing Webmaster API key
 * @param {object} [params] - Query parameters (added to URL)
 * @param {object} [body]   - JSON body for POST requests
 * @param {number} [attempt=1]
 * @returns {Promise<object|null>}
 */
async function request(method, path, apiKey, params = {}, body = undefined, attempt = 1) {
  if (!apiKey) {
    console.error('[bingWebmaster] No API key provided');
    return null;
  }

  const qs = new URLSearchParams({ ...params, apikey: apiKey });
  const url = `${BING_WMT_BASE}${path}?${qs}`;
  const headers = { 'Content-Type': 'application/json' };

  try {
    const res = await fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
    }

    return await res.json().catch(() => null);
  } catch (err) {
    if (attempt < 3) {
      const delay = 2 ** attempt * 500; // 1s, 2s
      await new Promise((r) => setTimeout(r, delay));
      return request(method, path, apiKey, params, body, attempt + 1);
    }

    console.error(`[bingWebmaster] ${method} ${path} failed after 3 attempts:`, err.message);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Public methods
// ---------------------------------------------------------------------------

/**
 * Get query-level traffic (search analytics) data for a site.
 * @param {string} apiKey  - Bing Webmaster API key
 * @param {string} siteUrl - The site URL registered in Bing Webmaster Tools
 * @param {number} [days=28] - Not used by API directly but kept for interface parity
 * @returns {Promise<object|null>}
 */
export async function getTrafficData(apiKey, siteUrl, days = 28) {
  try {
    return await request('GET', '/GetQueryStats', apiKey, { siteUrl });
  } catch (err) {
    console.error('[bingWebmaster] getTrafficData error:', err.message);
    return null;
  }
}

/**
 * Get page-level traffic stats for a site.
 * @param {string} apiKey  - Bing Webmaster API key
 * @param {string} siteUrl - The site URL
 * @returns {Promise<object|null>}
 */
export async function getPageTrafficData(apiKey, siteUrl) {
  try {
    return await request('GET', '/GetPageStats', apiKey, { siteUrl });
  } catch (err) {
    console.error('[bingWebmaster] getPageTrafficData error:', err.message);
    return null;
  }
}

/**
 * Get sitemaps submitted for a site.
 * @param {string} apiKey  - Bing Webmaster API key
 * @param {string} siteUrl - The site URL
 * @returns {Promise<Array<object>|null>}
 */
export async function getSitemaps(apiKey, siteUrl) {
  try {
    return await request('GET', '/GetSitemaps', apiKey, { siteUrl });
  } catch (err) {
    console.error('[bingWebmaster] getSitemaps error:', err.message);
    return null;
  }
}

/**
 * Submit a URL for indexing.
 * @param {string} apiKey  - Bing Webmaster API key
 * @param {string} siteUrl - The site URL
 * @param {string} url     - The specific URL to submit
 * @returns {Promise<object|null>}
 */
export async function submitUrl(apiKey, siteUrl, url) {
  try {
    return await request('POST', '/SubmitUrl', apiKey, { siteUrl }, { siteUrl, url });
  } catch (err) {
    console.error('[bingWebmaster] submitUrl error:', err.message);
    return null;
  }
}

/**
 * Get URL submission quota for a site.
 * @param {string} apiKey  - Bing Webmaster API key
 * @param {string} siteUrl - The site URL
 * @returns {Promise<object|null>}
 */
export async function getUrlSubmissionQuota(apiKey, siteUrl) {
  try {
    return await request('GET', '/GetUrlSubmissionQuota', apiKey, { siteUrl });
  } catch (err) {
    console.error('[bingWebmaster] getUrlSubmissionQuota error:', err.message);
    return null;
  }
}

/**
 * Get crawl statistics for a site.
 * @param {string} apiKey  - Bing Webmaster API key
 * @param {string} siteUrl - The site URL
 * @returns {Promise<object|null>}
 */
export async function getCrawlStats(apiKey, siteUrl) {
  try {
    return await request('GET', '/GetCrawlStats', apiKey, { siteUrl });
  } catch (err) {
    console.error('[bingWebmaster] getCrawlStats error:', err.message);
    return null;
  }
}

/**
 * The addresses Bing could not crawl properly, with the reason (GetCrawlIssues;
 * free). Each row: { Url, HttpCode, Issues (bit flags), InLinks }.
 * @param {string} apiKey  - Bing Webmaster API key
 * @param {string} siteUrl - The site URL
 * @returns {Promise<object|null>}
 */
export async function getCrawlIssues(apiKey, siteUrl) {
  try {
    return await request('GET', '/GetCrawlIssues', apiKey, { siteUrl });
  } catch (err) {
    console.error('[bingWebmaster] getCrawlIssues error:', err.message);
    return null;
  }
}

/**
 * Get Bing's info about a specific URL — HTTP code, discovered date, last crawl, size.
 * @param {string} apiKey  - Bing Webmaster API key
 * @param {string} siteUrl - The site URL registered in Bing Webmaster Tools
 * @param {string} url     - The specific URL to query
 * @returns {Promise<object|null>}
 */
export async function getUrlInfo(apiKey, siteUrl, url) {
  try {
    return await request('GET', '/GetUrlInfo', apiKey, { siteUrl, url });
  } catch (err) {
    console.error('[bingWebmaster] getUrlInfo error:', err.message);
    return null;
  }
}

/**
 * Verify an API key by listing the sites it has access to.
 * Returns { valid, sites, siteMatches } where siteMatches is the first entry
 * whose Url contains the provided siteHost. Bing accepts url variations
 * (http/https, www/non-www) — we treat any match as success.
 *
 * Instead of using the shared request() helper we call Bing directly so we
 * can distinguish (a) invalid-key errors from (b) network errors, and
 * return a structured result.
 */
export async function verifyKey(apiKey, siteHost) {
  if (!apiKey) return { valid: false, error: 'missing_key' };
  const url = `${BING_WMT_BASE}/GetUserSites?apikey=${encodeURIComponent(apiKey)}`;
  try {
    const res = await fetch(url, { method: 'GET', headers: { 'Content-Type': 'application/json' } });
    const text = await res.text().catch(() => '');
    if (!res.ok) {
      if (text && /InvalidApiKey/i.test(text)) return { valid: false, error: 'invalid_key' };
      return { valid: false, error: `HTTP ${res.status}`, body: text.slice(0, 200) };
    }
    let data = null;
    try { data = JSON.parse(text); } catch { /* non-json */ }
    if (!data) return { valid: false, error: 'invalid_response' };
    // Bing SDK wraps the array under `d` in some cases
    const sites = Array.isArray(data?.d) ? data.d : Array.isArray(data) ? data : (data?.sites || []);
    if (!Array.isArray(sites)) return { valid: false, error: 'no_sites_in_response' };
    const needleHost = (siteHost || '').replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '').toLowerCase();
    const matched = sites.find(s => {
      const u = (s.Url || s.url || '').replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '').toLowerCase();
      return u === needleHost || u.endsWith('.' + needleHost) || needleHost.endsWith('.' + u) || u.includes(needleHost);
    }) || null;
    return { valid: true, sites, siteMatches: matched };
  } catch (err) {
    return { valid: false, error: err.message };
  }
}

/** "/Date(1700000000000)/" or "/Date(1700000000000-0700)/" -> "YYYY-MM-DD", else null. */
export function bingDate(raw) {
  const m = /\/Date\((-?\d+)(?:[+-]\d{4})?\)\//.exec(String(raw || ''));
  return m ? new Date(Number(m[1])).toISOString().slice(0, 10) : null;
}

/**
 * GetRankAndTrafficStats rows -> [{ date, clicks, impressions, ctr, position }],
 * oldest first. Bing returns about six months of daily rows; CTR is computed
 * as (clicks / impressions) * 100 to match the Search Console convention.
 */
export function parseRankAndTraffic(raw) {
  const arr = Array.isArray(raw?.d) ? raw.d : Array.isArray(raw) ? raw : [];
  const rows = arr.map((r) => {
    const clicks = Number(r.Clicks || 0);
    const impressions = Number(r.Impressions || 0);
    const ctr = impressions > 0 ? Number(((clicks / impressions) * 100).toFixed(2)) : 0;
    const position = r.AvgImpressionPosition != null ? Number(Number(r.AvgImpressionPosition).toFixed(2)) : (r.AvgClickPosition != null ? Number(Number(r.AvgClickPosition).toFixed(2)) : null);
    return { date: bingDate(r.Date), clicks, impressions, ctr, position };
  }).filter((r) => r.date);
  rows.sort((a, b) => a.date.localeCompare(b.date));
  return rows;
}

/**
 * Search performance summary + daily breakdown for a site. Uses GetRankAndTrafficStats
 * which returns a daily series of clicks / impressions / position.
 * CTR is computed client-side as (clicks / impressions) * 100 to match the GSC
 * convention (percentage-number). Position is Bing's avgPosition as returned.
 */
export async function getRankAndTrafficStats(apiKey, siteUrl, days = 30) {
  try {
    const raw = await request('GET', '/GetRankAndTrafficStats', apiKey, { siteUrl });
    const rows = parseRankAndTraffic(raw);
    const recent = days > 0 ? rows.slice(-days) : rows;
    const totals = recent.reduce((acc, r) => {
      acc.clicks += r.clicks;
      acc.impressions += r.impressions;
      if (r.position != null) { acc.posSum += r.position; acc.posCount += 1; }
      return acc;
    }, { clicks: 0, impressions: 0, posSum: 0, posCount: 0 });
    const summary = {
      clicks: totals.clicks,
      impressions: totals.impressions,
      ctr: totals.impressions > 0 ? Number(((totals.clicks / totals.impressions) * 100).toFixed(2)) : 0,
      avgPosition: totals.posCount > 0 ? Number((totals.posSum / totals.posCount).toFixed(2)) : null,
    };
    return { summary, dailyBreakdown: recent };
  } catch (err) {
    console.error('[bingWebmaster] getRankAndTrafficStats error:', err.message);
    return null;
  }
}

/**
 * The searches this site already shows up for on Bing (GetQueryStats), summed
 * per query across the weeks Bing returns, busiest first. Position is
 * impression-weighted. This is the site's own query list; keyword research
 * for a word the site does not rank for yet is getKeywordStats below.
 */
export async function getTopQueries(apiKey, siteUrl, limit = 25) {
  try {
    const raw = await request('GET', '/GetQueryStats', apiKey, { siteUrl });
    return summarizeQueryStats(raw, limit);
  } catch (err) {
    console.error('[bingWebmaster] getTopQueries error:', err.message);
    return null;
  }
}

/** GetQueryStats rows -> one row per query: clicks, impressions, CTR %, weighted position. */
export function summarizeQueryStats(raw, limit = 25) {
  const arr = Array.isArray(raw?.d) ? raw.d : Array.isArray(raw) ? raw : [];
  const byQuery = new Map();
  for (const r of arr) {
    const query = String(r.Query || r.Keyword || '').trim();
    if (!query) continue;
    const cur = byQuery.get(query) || { query, clicks: 0, impressions: 0, posWeighted: 0, posImpr: 0 };
    const impressions = Number(r.Impressions || 0);
    cur.clicks += Number(r.Clicks || 0);
    cur.impressions += impressions;
    const pos = r.AvgImpressionPosition ?? r.AvgClickPosition ?? r.Position;
    if (pos != null && Number(pos) > 0) {
      const w = impressions > 0 ? impressions : 1;
      cur.posWeighted += Number(pos) * w;
      cur.posImpr += w;
    }
    byQuery.set(query, cur);
  }
  return [...byQuery.values()]
    .sort((a, b) => b.impressions - a.impressions || b.clicks - a.clicks)
    .slice(0, limit)
    .map((q) => ({
      query: q.query,
      clicks: q.clicks,
      impressions: q.impressions,
      ctr: q.impressions > 0 ? Number(((q.clicks / q.impressions) * 100).toFixed(2)) : 0,
      avgPosition: q.posImpr > 0 ? Number((q.posWeighted / q.posImpr).toFixed(2)) : null,
    }));
}

/**
 * Bing's keyword research for ONE word or phrase (GetKeywordStats): how many
 * times it was searched on Bing, week by week, exact (Impressions) and broad
 * (BroadImpressions). Free with any Bing Webmaster key; the site does not have
 * to rank for the phrase. Returns null when Bing answers nothing, [] when the
 * phrase has no recorded searches.
 *
 * The defect this replaces (scope section 6, item 4): the call was made with
 * q: '' and so never asked Bing about anything, then fell back to the site's
 * own query list. The phrase is required now; an empty one is refused here
 * without a call.
 */
export async function getKeywordStats(apiKey, q, { country = 'us', language = 'en-US' } = {}) {
  const phrase = String(q || '').trim();
  if (!phrase) throw new Error('getKeywordStats needs a word or phrase to look up');
  const raw = await request('GET', '/GetKeywordStats', apiKey, { q: phrase, country, language });
  if (raw == null) return null;
  const arr = Array.isArray(raw?.d) ? raw.d : Array.isArray(raw) ? raw : [];
  return arr.map((r) => ({
    query: String(r.Query || phrase),
    date: bingDate(r.Date),
    impressions: Number(r.Impressions || 0),
    broadImpressions: Number(r.BroadImpressions || 0),
  })).sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
}

/**
 * Bing's related phrases for one word or phrase (GetRelatedKeywords), with
 * their search counts over the window. Free with any Bing Webmaster key.
 */
export async function getRelatedKeywords(apiKey, q, { country = 'us', language = 'en-US', days = 90, limit = 25, now = new Date() } = {}) {
  const phrase = String(q || '').trim();
  if (!phrase) throw new Error('getRelatedKeywords needs a word or phrase to look up');
  const end = new Date(now.getTime());
  const start = new Date(now.getTime() - days * 86400000);
  const raw = await request('GET', '/GetRelatedKeywords', apiKey, {
    q: phrase, country, language,
    startDate: start.toISOString().slice(0, 10),
    endDate: end.toISOString().slice(0, 10),
  });
  if (raw == null) return null;
  const arr = Array.isArray(raw?.d) ? raw.d : Array.isArray(raw) ? raw : [];
  return arr
    .map((r) => ({ query: String(r.Query || '').trim(), impressions: Number(r.Impressions || 0), broadImpressions: Number(r.BroadImpressions || 0) }))
    .filter((r) => r.query)
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, limit);
}

/**
 * Bing's inbound links to a verified site (GetLinkCounts): one page of the
 * site's own pages that other websites link to, each with how many links Bing
 * knows. Free with the site's Bing Webmaster key; the site must be verified in
 * that account. Returns { links: [{ url, count }], totalPages } or null when
 * Bing answers nothing. `page` counts from 0.
 */
export async function getLinkCounts(apiKey, siteUrl, page = 0) {
  if (!siteUrl) throw new Error('getLinkCounts needs the site address');
  const raw = await request('GET', '/GetLinkCounts', apiKey, { siteUrl, page: String(Math.max(0, Number(page) || 0)) });
  if (raw == null) return null;
  const d = raw?.d && typeof raw.d === 'object' ? raw.d : raw;
  const arr = Array.isArray(d?.Links) ? d.Links : [];
  return {
    links: arr.map((l) => ({ url: String(l.Url || '').trim(), count: Math.max(0, Number(l.Count) || 0) })).filter((l) => l.url),
    totalPages: Math.max(0, Number(d?.TotalPages) || 0),
  };
}

/**
 * The links Bing knows to ONE page of a verified site (GetUrlLinks): one page
 * of the linking pages, each with its anchor text. Free with the site's key.
 * Returns { details: [{ url, anchorText }], totalPages } or null when Bing
 * answers nothing. `page` counts from 0.
 */
export async function getUrlLinks(apiKey, siteUrl, link, page = 0) {
  if (!siteUrl || !link) throw new Error('getUrlLinks needs the site address and the page');
  const raw = await request('GET', '/GetUrlLinks', apiKey, { siteUrl, link, page: String(Math.max(0, Number(page) || 0)) });
  if (raw == null) return null;
  const d = raw?.d && typeof raw.d === 'object' ? raw.d : raw;
  const arr = Array.isArray(d?.Details) ? d.Details : [];
  return {
    details: arr.map((x) => ({ url: String(x.Url || '').trim(), anchorText: x.AnchorText == null ? null : String(x.AnchorText) })).filter((x) => x.url),
    totalPages: Math.max(0, Number(d?.TotalPages) || 0),
  };
}

/**
 * Add a site to the authenticated Bing account. Returns ok regardless of whether
 * the site is already present (Bing will return an ErrorCode in that case — we
 * treat "already added" as success for idempotency).
 */
export async function addSite(apiKey, siteUrl) {
  const url = `${BING_WMT_BASE}/AddSite?apikey=${encodeURIComponent(apiKey)}`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ siteUrl }),
    });
    const text = await res.text().catch(() => '');
    if (!res.ok) {
      // Common case: already added. Bing returns 200 with null d in that case, or 400 "SiteAlreadyVerified"
      if (/already|SiteAlreadyVerified|SiteAlreadyExists/i.test(text)) return { ok: true, alreadyAdded: true };
      return { ok: false, error: text.slice(0, 200) || `HTTP ${res.status}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/**
 * Look up a specific site entry in the authenticated account.
 * Returns { Url, AuthenticationCode, DnsVerificationCode, IsVerified } or null.
 * Match is tolerant of http/https and www/non-www.
 */
export async function getSiteEntry(apiKey, siteUrl) {
  try {
    const data = await request('GET', '/GetUserSites', apiKey);
    const sites = Array.isArray(data?.d) ? data.d : Array.isArray(data) ? data : [];
    const norm = (u) => (u || '').replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '').toLowerCase();
    const target = norm(siteUrl);
    return sites.find(s => norm(s.Url) === target) || null;
  } catch (err) {
    console.error('[bingWebmaster] getSiteEntry error:', err.message);
    return null;
  }
}

/**
 * Ask Bing to verify a site already added to the account (VerifySite: what the
 * Verify button in Bing Webmaster Tools does). Bing checks the site for the
 * account's msvalidate.01 tag, BingSiteAuth.xml or DNS record. Free.
 * Returns { ok: true, verified: boolean } or { ok: false, error }.
 * D-SEO-RII-NO-LINK-CHECK (14 Dec 2026): rollinginitllc.com was added to IA's
 * account and carries the right tag, but no one ever pressed Verify, so every
 * link read was refused (ErrorCode 14 NotAuthorized) for seven weeks.
 */
export async function verifySite(apiKey, siteUrl) {
  if (!apiKey || !siteUrl) return { ok: false, error: 'verifySite needs the key and the site address' };
  const url = `${BING_WMT_BASE}/VerifySite?apikey=${encodeURIComponent(apiKey)}`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ siteUrl }),
    });
    const text = await res.text().catch(() => '');
    if (!res.ok) {
      if (/SiteAlreadyVerified/i.test(text)) return { ok: true, verified: true };
      return { ok: false, error: text.slice(0, 200).split(apiKey).join('<key>') || `HTTP ${res.status}` };
    }
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = null; }
    const d = body && typeof body === 'object' && 'd' in body ? body.d : body;
    return { ok: true, verified: d === true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/**
 * Poll GetUserSites until IsVerified becomes true for the given site.
 * Returns true on success, false on timeout. Default: poll every 10 s for up to 2 min.
 */
export async function pollUntilVerified(apiKey, siteUrl, { maxAttempts = 12, delayMs = 10_000 } = {}) {
  for (let i = 0; i < maxAttempts; i++) {
    const entry = await getSiteEntry(apiKey, siteUrl);
    if (entry && entry.IsVerified) return { verified: true, entry };
    if (i < maxAttempts - 1) await new Promise(r => setTimeout(r, delayMs));
  }
  return { verified: false };
}
