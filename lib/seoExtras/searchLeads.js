// lib/seoExtras/searchLeads.js - SEO > Search Performance > "Searches that
// brought leads and bookings" (the replacement read-through, 10 Oct 2026,
// extra 4): "Searches for 'emergency plumber' brought 14 visits, 3 form fills
// and 1 booking last month." Read only; free.
//
// WHAT IS COUNTED (our own rows, nothing bought):
//   - a VISIT from search: a lumen.attribution_touchpoint with channel
//     'organic' on this site (its page address on the site's domain); the
//     landing page is the page it arrived on, the engine is its referrer;
//   - a LEAD from search: a website form (lumen.lead source 'website_form')
//     whose contact arrived from search on this site within 30 days before
//     the form; a BOOKING the same with source 'website_booking'.
// WHICH SEARCH: Google and Bing do not pass the words searched, so the words
// are ESTIMATED and labelled so: each landing page's visits, leads and
// bookings are shared among the searches that page earned clicks for, in
// proportion to those clicks (Search Console page + search pairs,
// arion.metric_monthly gsc_pagequery_clicks, the months of the window).

import sql from 'mssql';
import { sameSite } from '../serpFeed.js';

const ATTRIBUTION_DAYS = 30;
const round1 = (n) => Math.round(Number(n) * 10) / 10;

/** "https://x.com/a/b/?q#f" -> "/a/b". Pure. */
export function pathOf(url) {
  try {
    const p = new URL(url).pathname.replace(/\/+$/, '');
    return p || '/';
  } catch { return null; }
}

function engineOf(referrer) {
  const r = String(referrer || '').toLowerCase();
  if (r.includes('bing.')) return 'bing';
  if (r.includes('google.')) return 'google';
  if (r.includes('yahoo.') || r.includes('duckduckgo.')) return 'other';
  return 'google';
}

/**
 * Share a page's numbers among its searches by clicks. Pure.
 * @param {Array<{ path, visits, leads, bookings }>} pages
 * @param {Map<string, Array<{ query, clicks }>>} queriesByPath
 */
export function estimateByQuery(pages, queriesByPath) {
  const by = new Map();
  for (const p of pages) {
    const qs = (queriesByPath.get(p.path) || []).filter((q) => q.clicks > 0);
    const total = qs.reduce((s, q) => s + q.clicks, 0);
    if (!total) {
      const k = `(searches not known) ${p.path}`;
      const e = by.get(k) || { query: null, landingPage: p.path, visits: 0, leads: 0, bookings: 0, searchClicks: 0 };
      e.visits += p.visits; e.leads += p.leads; e.bookings += p.bookings;
      by.set(k, e);
      continue;
    }
    for (const q of qs) {
      const share = q.clicks / total;
      const e = by.get(q.query) || { query: q.query, landingPage: p.path, visits: 0, leads: 0, bookings: 0, searchClicks: 0 };
      e.visits += p.visits * share; e.leads += p.leads * share; e.bookings += p.bookings * share; e.searchClicks += q.clicks;
      by.set(q.query, e);
    }
  }
  return [...by.values()]
    .map((e) => ({ ...e, visits: round1(e.visits), leads: round1(e.leads), bookings: round1(e.bookings) }))
    .sort((a, b) => (b.leads + b.bookings) - (a.leads + a.bookings) || b.visits - a.visits);
}

/**
 * @param {object} pool
 * @param {{ site: { site_id, tenant_id, domain }, days?: number, now?: Date }} args
 */
export async function readSearchLeads(pool, { site, days = 30, now = new Date() }) {
  const span = [30, 90, 180].includes(Number(days)) ? Number(days) : 30;
  const from = new Date(now.getTime() - span * 86400000);
  const tid = String(site.tenant_id).toLowerCase();
  const t = await pool.request()
    .input('tid', sql.NVarChar(100), tid).input('from', sql.DateTime2, from)
    .query(`/* searchLeads:touches */
      SELECT page_url, referrer, visitor_id, contact_id, occurred_at
        FROM lumen.attribution_touchpoint
       WHERE LOWER(tenant_id) = @tid AND channel = N'organic' AND occurred_at >= DATEADD(day, -${ATTRIBUTION_DAYS}, @from)`);
  const touches = (t.recordset || []).filter((x) => {
    try { return sameSite(new URL(x.page_url).hostname, site.domain); } catch { return false; }
  });
  const l = await pool.request()
    .input('tid', sql.NVarChar(100), tid).input('from', sql.DateTime2, from)
    .query(`/* searchLeads:leads */
      SELECT id, source, contact_id, visitor_id, created_at FROM lumen.lead
       WHERE LOWER(tenant_id) = @tid AND source IN (N'website_form', N'website_booking') AND created_at >= @from`);
  const pages = new Map();
  const page = (path) => {
    if (!pages.has(path)) pages.set(path, { path, visits: 0, leads: 0, bookings: 0, visitors: new Set(), google: 0, bing: 0 });
    return pages.get(path);
  };
  for (const x of touches) {
    if (new Date(x.occurred_at) < from) continue;
    const path = pathOf(x.page_url);
    if (!path) continue;
    const p = page(path);
    const who = x.visitor_id || (x.contact_id ? `c${x.contact_id}` : null);
    if (who && p.visitors.has(who)) continue;
    if (who) p.visitors.add(who);
    p.visits += 1;
    const e = engineOf(x.referrer);
    if (e === 'bing') p.bing += 1; else p.google += 1;
  }
  let leads = 0;
  let bookings = 0;
  for (const lead of l.recordset || []) {
    const at = new Date(lead.created_at).getTime();
    const arrival = touches
      .filter((x) => (lead.contact_id && x.contact_id === lead.contact_id) || (lead.visitor_id && x.visitor_id === lead.visitor_id))
      .filter((x) => { const tt = new Date(x.occurred_at).getTime(); return tt <= at && at - tt <= ATTRIBUTION_DAYS * 86400000; })
      .sort((a, b) => new Date(a.occurred_at) - new Date(b.occurred_at))[0];
    if (!arrival) continue;
    const path = pathOf(arrival.page_url);
    if (!path) continue;
    const p = page(path);
    if (lead.source === 'website_booking') { p.bookings += 1; bookings += 1; } else { p.leads += 1; leads += 1; }
  }
  // Search Console page + search pairs for the window's months.
  const firstMonth = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1));
  const q = await pool.request()
    .input('siteId', sql.UniqueIdentifier, site.site_id).input('m', sql.Date, firstMonth)
    .query(`/* searchLeads:gsc */
      SELECT dimension_value, clicks = SUM(value) FROM arion.metric_monthly
       WHERE site_id = @siteId AND metric_key = N'gsc_pagequery_clicks' AND period_month >= @m
       GROUP BY dimension_value`);
  const queriesByPath = new Map();
  for (const r of q.recordset || []) {
    const [pageUrl, query] = String(r.dimension_value || '').split(' :: ');
    const path = pathOf(pageUrl);
    if (!path || !query) continue;
    const list = queriesByPath.get(path) || [];
    list.push({ query, clicks: Number(r.clicks) || 0 });
    queriesByPath.set(path, list);
  }
  const pageRows = [...pages.values()].map(({ visitors, ...p }) => p).sort((a, b) => (b.leads + b.bookings) - (a.leads + a.bookings) || b.visits - a.visits);
  return {
    days: span,
    totals: { visits: pageRows.reduce((s, p) => s + p.visits, 0), leads, bookings },
    searchConsoleConnected: (q.recordset || []).length > 0,
    pages: pageRows.slice(0, 25),
    searches: estimateByQuery(pageRows, queriesByPath).slice(0, 25),
    note: 'Search engines do not pass the words searched. The searches are estimated from Search Console: each landing page\'s visits, leads and bookings are shared among the searches that page earned clicks for.',
  };
}

export default { readSearchLeads, estimateByQuery, pathOf };
