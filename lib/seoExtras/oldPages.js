// lib/seoExtras/oldPages.js - SEO > Search Performance > "Old pages that used
// to earn clicks" (the replacement read-through, 10 Oct 2026, extra 18): a page
// with 300 clicks a year ago that now answers 404, or is sent to the home page,
// lost value a redirect wins back. FREE: Search Console's clicks per page per
// month (arion.metric_monthly gsc_page_clicks, up to 16 months kept) and our
// crawler's fetch of each page today (lib/seoMentions/pageRead.js checkTarget).

import sql from 'mssql';
import { checkTarget as checkTargetImpl } from '../seoMentions/pageRead.js';

/** A page counts when it earned at least this many clicks in the "then" window... */
export const MIN_CLICKS_THEN = 10;
/** ...and the last three months brought at most this share of that. */
export const MAX_SHARE_NOW = 0.2;
/** Pages fetched per read, at most (most clicks lost first). */
export const MAX_CHECKS = 15;

/**
 * The pages whose clicks fell away. Pure.
 * @param {Array<{ page, month: 'YYYY-MM', clicks }>} rows
 * @param {string} nowMonth 'YYYY-MM' (the current month; it is not counted, being partial)
 */
export function fallenPages(rows, nowMonth) {
  const idx = (m) => { const [y, mo] = String(m).split('-').map(Number); return y * 12 + (mo - 1); };
  const cur = idx(nowMonth);
  const by = new Map();
  for (const r of rows) {
    const age = cur - idx(r.month);
    if (age < 1) continue;
    const e = by.get(r.page) || { page: r.page, then: 0, now: 0, bestMonth: null, best: 0 };
    if (age <= 3) e.now += r.clicks;
    else if (age >= 7 && age <= 15) {
      e.then += r.clicks;
      if (r.clicks > e.best) { e.best = r.clicks; e.bestMonth = r.month; }
    }
    by.set(r.page, e);
  }
  return [...by.values()]
    .filter((e) => e.then >= MIN_CLICKS_THEN && e.now <= e.then * MAX_SHARE_NOW)
    .map((e) => ({ page: e.page, clicksThen: Math.round(e.then), clicksLast3Months: Math.round(e.now), bestMonth: e.bestMonth }))
    .sort((a, b) => (b.clicksThen - b.clicksLast3Months) - (a.clicksThen - a.clicksLast3Months));
}

/** What today's answer means, in plain words. Pure. */
export function verdict(check) {
  if (!check) return { state: 'unknown', words: 'Not checked.' };
  if (check.status === null) return { state: 'unreachable', words: 'Could not be reached today.' };
  if (check.status >= 400) return { state: 'gone', words: `Answers ${check.status} today: the page is gone. Add a redirect to the page that replaced it.` };
  if (check.toHome) return { state: 'to_home', words: 'Is sent to the home page today. Send it to the page about the same thing instead.' };
  return { state: 'live', words: 'Still live: it lost its clicks, not its address. Refresh the page or check its search title.' };
}

/**
 * @param {object} pool
 * @param {{ site, now?: Date, checkTarget?: Function }} args
 */
export async function readOldPages(pool, { site, now = new Date(), checkTarget = checkTargetImpl }) {
  const r = await pool.request().input('siteId', sql.UniqueIdentifier, site.site_id).query(`/* oldPages:clicks */
    SELECT dimension_value AS page, period_month, value AS clicks FROM arion.metric_monthly
     WHERE site_id = @siteId AND metric_key = N'gsc_page_clicks' AND dimension = N'page'
       AND period_month >= DATEADD(month, -16, CAST(SYSUTCDATETIME() AS date))`);
  const rows = (r.recordset || []).map((x) => ({ page: x.page, month: new Date(x.period_month).toISOString().slice(0, 7), clicks: Number(x.clicks) || 0 }));
  const months = new Set(rows.map((x) => x.month));
  const nowMonth = now.toISOString().slice(0, 7);
  const fallen = fallenPages(rows, nowMonth);
  const out = [];
  for (const p of fallen.slice(0, MAX_CHECKS)) {
    const check = /^https?:\/\//i.test(p.page) ? await checkTarget(p.page, { domain: site.domain }) : null;
    out.push({ ...p, todayStatus: check?.status ?? null, todayUrl: check?.finalUrl || null, ...(() => { const v = verdict(check); return { state: v.state, whatToDo: v.words }; })() });
  }
  return {
    monthsOfHistory: months.size,
    searchConsoleConnected: months.size > 0,
    pages: out,
    moreNotChecked: Math.max(0, fallen.length - MAX_CHECKS),
    rule: `A page shows here when it earned ${MIN_CLICKS_THEN} or more clicks 7 to 15 months ago and the last three months brought ${Math.round(MAX_SHARE_NOW * 100)}% of that or less.`,
  };
}

export default { fallenPages, verdict, readOldPages, MIN_CLICKS_THEN, MAX_SHARE_NOW, MAX_CHECKS };
