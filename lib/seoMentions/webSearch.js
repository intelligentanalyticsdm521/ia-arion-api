// lib/seoMentions/webSearch.js - one web search of the pages that name a
// business, from the data feed (DataForSEO Content Analysis "search": the
// list of web pages citing a phrase, with each page's title and snippet),
// purpose 'mentions'. Through lib/seoFeedLive.js buyLive: with the account not
// set up nothing is called (feed_not_configured), and the cost row is written
// BEFORE the answer is used.

import { buyLive } from '../seoFeedLive.js';
import { bareHost } from '../seoAi/mentions.js';
import { sameSite } from '../serpFeed.js';
import { SEARCH_LIMIT, SKIP_HOSTS, webSearchUsd } from './plan.js';

export const WEB_SEARCH_ENDPOINT = '/v3/content_analysis/search/live';

/** The search answer -> [{ url, domain, title, snippet }], our own site and the skip list dropped. Pure. */
export function parseWebSearch(result, { domain = null, skip = SKIP_HOSTS } = {}) {
  const items = Array.isArray(result?.items) ? result.items : [];
  const seen = new Set();
  const out = [];
  for (const it of items) {
    const url = String(it?.url || '').trim();
    if (!/^https?:\/\//i.test(url)) continue;
    const host = bareHost(it?.domain || url);
    if (!host || (domain && sameSite(host, domain)) || skip.some((s) => sameSite(host, s))) continue;
    const key = url.toLowerCase().replace(/#.*$/, '');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      url: url.slice(0, 1000),
      domain: host,
      title: it?.content_info?.title || it?.content_info?.main_title || null,
      snippet: it?.content_info?.snippet ? String(it.content_info.snippet).slice(0, 1000) : null,
    });
  }
  return out;
}

/**
 * Buy one search for a phrase. Answers { ok: true, pages, usd, costId } or { ok: false, code, message }.
 * @param {{ phrase, domain, tenantId, siteId, limit? }} spec
 * @param {{ env, fetchImpl, recordCost, log }} deps
 */
export async function searchPhrase(spec, deps = {}) {
  const phrase = String(spec?.phrase || '').trim();
  if (phrase.length < 3) return { ok: false, code: 'bad_request', message: 'No name to search for.' };
  const limit = Math.max(1, Math.min(SEARCH_LIMIT, Number(spec.limit) || SEARCH_LIMIT));
  const bought = await buyLive({
    endpoint: WEB_SEARCH_ENDPOINT,
    purpose: 'mentions',
    tenantId: spec.tenantId,
    siteId: spec.siteId,
    body: { keyword: phrase.slice(0, 200), search_mode: 'as_is', limit },
    usdFor: (task) => {
      const r = Array.isArray(task?.result) ? task.result[0] : null;
      const rows = Number.isFinite(Number(r?.items_count)) ? Number(r.items_count) : (Array.isArray(r?.items) ? r.items.length : limit);
      return webSearchUsd(rows);
    },
  }, deps);
  if (!bought.ok) return bought;
  return { ok: true, pages: parseWebSearch(bought.result, { domain: spec.domain }), usd: bought.usd, costId: bought.costId };
}

export default { WEB_SEARCH_ENDPOINT, parseWebSearch, searchPhrase };
