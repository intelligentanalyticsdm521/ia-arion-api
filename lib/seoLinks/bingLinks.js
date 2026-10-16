// lib/seoLinks/bingLinks.js - a connected site's OWN inbound links from Bing
// Webmaster Tools (free; scope section 3, Backlinks: "Bing inbound links (free)
// for the client"). Bing answers in two steps:
//   GetLinkCounts  the site's pages other websites link to, with a count each
//                  (summed: the links Bing knows);
//   GetUrlLinks    the linking pages for one of those pages (their websites:
//                  the referring domains).
// Bing lists links page by page; a site with many links is read up to the caps
// below, and the answer says whether the list is whole (`complete`), so the
// diffs never call a website lost when it only fell outside what was read.

import { getLinkCounts as bingLinkCounts, getUrlLinks as bingUrlLinks } from '../bingWebmaster.js';
import { bareDomain } from './diff.js';

export const BING_MAX_COUNT_PAGES = 10;
export const BING_MAX_TARGETS = 25;
export const BING_MAX_DETAIL_PAGES = 2;

/**
 * @param {{ apiKey, siteUrl, ownDomain, deps?: { getLinkCounts, getUrlLinks } }} args
 * @returns {Promise<{ ok: true, links, referringDomains, domains: Array<{domain, links}>, complete: boolean }
 *                  | { ok: false, code, message }>}
 */
export async function readBingOwnLinks({ apiKey, siteUrl, ownDomain, deps = {} }) {
  if (!apiKey || !siteUrl) return { ok: false, code: 'bing_not_connected', message: 'Bing Webmaster Tools is not connected for this website.' };
  const counts = deps.getLinkCounts || bingLinkCounts;
  const urlLinks = deps.getUrlLinks || bingUrlLinks;
  const own = bareDomain(ownDomain || siteUrl);

  const targets = [];
  let complete = true;
  let page = 0;
  let totalPages = 1;
  while (page < totalPages) {
    if (page >= BING_MAX_COUNT_PAGES) { complete = false; break; }
    const got = await counts(apiKey, siteUrl, page);
    if (!got) {
      if (page === 0) return { ok: false, code: 'bing_no_answer', message: 'Bing did not answer the link read just now.' };
      complete = false;
      break;
    }
    targets.push(...got.links);
    totalPages = Math.max(1, got.totalPages || 1);
    page += 1;
  }
  const links = targets.reduce((s, t) => s + t.count, 0);

  const byDomain = new Map();
  const ranked = [...targets].sort((a, b) => b.count - a.count);
  if (ranked.length > BING_MAX_TARGETS) complete = false;
  for (const t of ranked.slice(0, BING_MAX_TARGETS)) {
    let p = 0;
    let pages = 1;
    while (p < pages) {
      if (p >= BING_MAX_DETAIL_PAGES) { complete = false; break; }
      const got = await urlLinks(apiKey, siteUrl, t.url, p);
      if (!got) { complete = false; break; }
      for (const x of got.details) {
        const d = bareDomain(x.url);
        if (!d || d === own || d.endsWith(`.${own}`)) continue;
        byDomain.set(d, (byDomain.get(d) || 0) + 1);
      }
      pages = Math.max(1, got.totalPages || 1);
      p += 1;
    }
  }
  const domains = [...byDomain.entries()].map(([domain, n]) => ({ domain, links: n })).sort((a, b) => b.links - a.links || a.domain.localeCompare(b.domain));
  return { ok: true, links, referringDomains: domains.length, domains, complete };
}

export default { readBingOwnLinks, BING_MAX_COUNT_PAGES, BING_MAX_TARGETS, BING_MAX_DETAIL_PAGES };
