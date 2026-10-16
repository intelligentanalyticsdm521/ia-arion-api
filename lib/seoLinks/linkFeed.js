// lib/seoLinks/linkFeed.js - one website's links from the data feed
// (DataForSEO Backlinks; Brandon, 10 and 11 Oct 2026), purpose 'backlinks':
//   /v3/backlinks/summary/live            how many websites link to it and how
//                                         many links in all (one row)
//   /v3/backlinks/referring_domains/live  the linking websites, most links
//                                         first, at most 1,000 rows
// Each request goes through lib/seoFeedLive.js buyLive: with the account not
// set up nothing is called (feed_not_configured), and every bought answer has
// its arion.seo_feed_cost row written BEFORE it is used.
//
// The provider's own authority score ("rank") in these answers is never read
// or kept: link strength is ours (lib/seoLinks/strength.js).

import { buyLive } from '../seoFeedLive.js';
import { backlinkRequestUsd, REFERRING_DOMAINS_LIMIT } from './plan.js';
import { bareDomain } from './diff.js';

export const SUMMARY_ENDPOINT = '/v3/backlinks/summary/live';
export const REFERRING_DOMAINS_ENDPOINT = '/v3/backlinks/referring_domains/live';

const whole = (n) => (Number.isFinite(Number(n)) && Number(n) >= 0 ? Math.round(Number(n)) : null);

/** The summary answer -> { referringDomains, links }. Pure. */
export function parseSummary(result) {
  return { referringDomains: whole(result?.referring_domains), links: whole(result?.backlinks) };
}

/** The referring domains answer -> { domains, total, complete }. Pure. */
export function parseReferringDomains(result) {
  const items = Array.isArray(result?.items) ? result.items : [];
  const domains = items
    .map((it) => ({ domain: bareDomain(it?.domain), links: whole(it?.backlinks), firstSeen: it?.first_seen ? String(it.first_seen).slice(0, 10) : null }))
    .filter((d) => d.domain);
  const total = whole(result?.total_count);
  return { domains, total, complete: total != null && total <= domains.length };
}

/**
 * Buy one website's link check. Answers
 *   { ok: true, referringDomains, links, domains|null, complete, usd, costIds, partialMessage? }
 *   { ok: false, code, message, usd, costIds }   (usd > 0 when something was bought and recorded)
 * @param {{ domain, tenantId, siteId }} spec
 * @param {{ env, fetchImpl, recordCost, log }} deps
 */
export async function buyWebsiteLinks(spec, deps = {}) {
  const target = bareDomain(spec?.domain);
  if (!target) return { ok: false, code: 'bad_request', message: 'No website address to check.', usd: 0, costIds: [] };
  const base = { purpose: 'backlinks', tenantId: spec.tenantId, siteId: spec.siteId };

  const sum = await buyLive({
    ...base, endpoint: SUMMARY_ENDPOINT,
    body: { target, include_subdomains: true },
    usdFor: () => backlinkRequestUsd(1),
  }, deps);
  if (!sum.ok) return { ...sum, usd: 0, costIds: [] };
  const counts = parseSummary(sum.result);

  const refs = await buyLive({
    ...base, endpoint: REFERRING_DOMAINS_ENDPOINT,
    body: { target, include_subdomains: true, exclude_internal_backlinks: true, limit: REFERRING_DOMAINS_LIMIT, order_by: ['backlinks,desc'] },
    usdFor: (task) => {
      const r = Array.isArray(task?.result) ? task.result[0] : null;
      const rows = Number.isFinite(Number(r?.items_count)) ? Number(r.items_count) : (Array.isArray(r?.items) ? r.items.length : REFERRING_DOMAINS_LIMIT);
      return backlinkRequestUsd(rows);
    },
  }, deps);
  if (!refs.ok) {
    // The summary was bought and recorded: it is used; the list is not there.
    return {
      ok: true, referringDomains: counts.referringDomains, links: counts.links, domains: null, complete: false,
      usd: sum.usd, costIds: [sum.costId], partialMessage: refs.message, partialCode: refs.code,
    };
  }
  const list = parseReferringDomains(refs.result);
  return {
    ok: true,
    referringDomains: counts.referringDomains ?? list.total ?? list.domains.length,
    links: counts.links,
    domains: list.domains,
    complete: list.complete,
    usd: Math.round((sum.usd + refs.usd) * 1e6) / 1e6,
    costIds: [sum.costId, refs.costId],
  };
}

export default { SUMMARY_ENDPOINT, REFERRING_DOMAINS_ENDPOINT, parseSummary, parseReferringDomains, buyWebsiteLinks };
