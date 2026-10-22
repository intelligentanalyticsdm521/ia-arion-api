// lib/seoPageFallback.js - when our own reader cannot read another website's
// page, read it through the paid fallback (lib/youContents.js), inside the
// site's month cap. Brandon, 22 Oct 2026: our reader stays first (free); the
// fallback only for a page that was blocked, JavaScript-only or too slow.
//
// Used by the mention finder (lib/seoMentions/runner.js) and the competitor
// content gap (lib/seoExtras/contentGap.js). Only for a site whose paid pulls
// are switched on (arion.site.seo_feed_on = 1): the same switch and the same
// cap as every other paid pull.
//
// The failure rate is countable: every page sent is a cost row (provider
// 'you.com', purpose 'page_read', units = pages), and each caller says how
// many pages our reader tried; the counts come back in `counts`.

import { readContents, contentsConfig, contentsUsd, CONTENTS_MAX_URLS } from './youContents.js';
import { monthCapFor, monthCostUsd, wouldPassCap, recordFeedCost } from './seoFeedCost.js';

/** Our reader's answer is worth a fallback: blocked, too slow, unreachable, or a page with almost no words (JavaScript-only). Not a page that is gone. Pure. */
export const JS_ONLY_TEXT_CHARS = 200;
export function wantsFallback(page) {
  if (!page) return true;
  if (page.ok) return Number.isFinite(page.textChars) && page.textChars < JS_ONLY_TEXT_CHARS;
  if (page.status === 404 || page.status === 410) return false;
  return true;
}

const isOn = (v) => v === true || Number(v) === 1;

/**
 * Read `urls` through the fallback, at most 10 a request, each request priced
 * against the month's cap first. Never throws for the provider; a database
 * error reading the month's bill is thrown (nothing is bought without it).
 * @returns {{ pages: Map<string, { url, title, markdown, html }>, counts: { sent, read, usd, requests, skippedCap, notConfigured, switchedOff, failed }, notes: string[] }}
 */
export async function fallbackRead(pool, site, urls, deps = {}) {
  const env = deps.env || process.env;
  const now = deps.now || (() => new Date());
  const recordCost = deps.recordCost || ((row) => recordFeedCost(pool, row));
  const monthUsdOf = deps.monthCostUsd || ((siteId, at) => monthCostUsd(pool, siteId, at));
  const pages = new Map();
  const counts = { sent: 0, read: 0, usd: 0, requests: 0, skippedCap: 0, notConfigured: 0, switchedOff: 0, failed: 0 };
  const notes = [];
  const list = [...new Set((urls || []).filter(Boolean))];
  if (!list.length) return { pages, counts, notes };
  if (!isOn(site?.seo_feed_on)) { counts.switchedOff = list.length; return { pages, counts, notes }; }
  if (!contentsConfig(env).ok) { counts.notConfigured = list.length; return { pages, counts, notes }; }
  const { capUsd } = monthCapFor(site);
  for (let i = 0; i < list.length; i += CONTENTS_MAX_URLS) {
    const chunk = list.slice(i, i + CONTENTS_MAX_URLS);
    const monthUsd = await monthUsdOf(site.site_id, now());
    if (wouldPassCap(monthUsd, contentsUsd(chunk.length), capUsd)) {
      counts.skippedCap += list.length - i;
      notes.push(`The fallback page reader stopped: ${list.length - i} page(s) could take this month's data bill past the site's cap of $${Number(capUsd).toFixed(2)}. Nothing more was bought.`);
      break;
    }
    const got = await readContents(chunk, { tenantId: site.tenant_id, siteId: site.site_id }, { env, fetchImpl: deps.fetchImpl, recordCost });
    counts.requests += 1;
    if (!got.ok) {
      counts.failed += chunk.length;
      if (got.maybeBilled) { counts.sent += chunk.length; counts.usd = Math.round((counts.usd + contentsUsd(chunk.length)) * 1e6) / 1e6; }
      notes.push(got.message);
      if (got.code === 'refused' || got.code === 'unreachable') break; // a bad key or a down service fails every chunk
      continue;
    }
    counts.sent += got.units;
    counts.usd = Math.round((counts.usd + got.usd) * 1e6) / 1e6;
    for (const p of got.pages) {
      const asked = chunk.find((u) => u === p.url) || chunk.find((u) => u.replace(/\/+$/, '').toLowerCase() === p.url.replace(/\/+$/, '').toLowerCase()) || p.url;
      pages.set(asked, p);
    }
    counts.read += got.pages.length;
  }
  return { pages, counts, notes };
}

export default { JS_ONLY_TEXT_CHARS, wantsFallback, fallbackRead };
