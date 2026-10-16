// lib/searchConsoleSync.js — the runner that keeps arion.gsc_data current for
// EVERY website with a Search Console connection.
//
// The defect (scope section 6, item 8): arion.gsc_data was written only by
// scripts/sync-data.js, a script run by hand for one hard-coded business,
// which wrote 28-day totals under "today's" date (so a second run doubled
// them). Every reader of the table (Search Console summary, the website
// overview, Market Monitor suggestions, and now SEO > Opportunities) was
// stale or empty for everyone else.
//
// What one run does, per site (ARION owners only, lib/productOwnership.js):
//   1. opens the site's Search Console token (siteSearchToken: the Search
//      Console token, else the Business Profile one) and asks Google for the
//      property that token can actually read (stored gsc_site_url first);
//   2. pulls the last `days` days (default 30; Search Console's own numbers
//      settle over two or three days, so each run re-reads the window):
//        - one TOTAL row per day: query NULL, page NULL (the true daily
//          totals, which include the searches Google keeps anonymous);
//        - one row per day, search and landing page: query and page set;
//   3. replaces that window for the site (delete, then insert), so a re-run
//      never doubles a number;
//   4. drops rows older than RETAIN_DAYS (Search Console itself keeps 16 months).
//
// Readers tell the two kinds apart: a summary prefers the TOTAL rows (both
// NULL) and falls back to summing everything for data written before this
// runner (the dev demo rows carry query and page both); a per-search or
// per-page list sums the rows that carry that column.
//
// Rung by POST /internal/search-console-sync-tick (routes/internal.js) and by
// the monthly IA Insights tick, so it runs at least monthly with no new timer;
// a daily bell in arion-func (like subscriptionConfigSync.js) is the intended
// schedule.

import sql from 'mssql';
import { getAccessToken } from './googleBusiness.js';
import { resolveGscProperty } from './googleServices.js';
import { siteSearchToken, hasSearchToken, tokenColumnsSql } from './gbpTokenAtRest.js';
import { checkOwnership, ownershipSummary } from './productOwnership.js';

export const DEFAULT_DAYS = 30;
export const RETAIN_DAYS = 480;
export const PAGE_ROWS = 25000;     // Search Console's most rows per request
export const MAX_DETAIL_ROWS = 100000;
const INSERT_BATCH = 100;           // 9 parameters a row: 900 per statement, under SQL Server's 2,100

const ymd = (d) => d.toISOString().slice(0, 10);

/** The window: `days` days ending yesterday (UTC). */
export function syncWindow(days = DEFAULT_DAYS, now = new Date()) {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1));
  const start = new Date(end.getTime() - (Math.max(1, days) - 1) * 86400000);
  return { start: ymd(start), end: ymd(end) };
}

async function gscQuery(fetchImpl, accessToken, property, body) {
  const res = await fetchImpl(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(property)}/searchAnalytics/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`Search Console ${res.status}: ${(json?.error?.message || '').slice(0, 160)}`);
    err.status = res.status;
    throw err;
  }
  return json;
}

/** Search Console rows -> gsc_data rows. Pure; exported for tests. */
export function toGscRows(totals, detail) {
  const out = [];
  for (const r of totals || []) {
    const date = String(r.keys?.[0] || '').slice(0, 10);
    if (!date) continue;
    out.push({ date, query: null, page: null, clicks: r.clicks || 0, impressions: r.impressions || 0, ctr: r.ctr ?? null, position: r.position ?? null });
  }
  for (const r of detail || []) {
    const [date, query, page] = r.keys || [];
    if (!date || !query) continue;
    out.push({
      date: String(date).slice(0, 10),
      query: String(query).slice(0, 500),
      page: page ? String(page).slice(0, 1000) : null,
      clicks: r.clicks || 0,
      impressions: r.impressions || 0,
      ctr: r.ctr ?? null,
      position: r.position ?? null,
    });
  }
  return out;
}

async function insertRows(pool, site, rows) {
  let inserted = 0;
  for (let i = 0; i < rows.length; i += INSERT_BATCH) {
    const chunk = rows.slice(i, i + INSERT_BATCH);
    const req = pool.request()
      .input('tenantId', sql.UniqueIdentifier, site.tenant_id)
      .input('siteId', sql.UniqueIdentifier, site.site_id);
    const values = chunk.map((r, j) => {
      req.input(`d${j}`, sql.Date, r.date);
      req.input(`q${j}`, sql.NVarChar(500), r.query);
      req.input(`p${j}`, sql.NVarChar(1000), r.page);
      req.input(`c${j}`, sql.Int, Math.round(r.clicks));
      req.input(`i${j}`, sql.Int, Math.round(r.impressions));
      req.input(`r${j}`, sql.Decimal(8, 6), r.ctr == null ? null : Math.min(1, Math.max(0, Number(r.ctr))));
      req.input(`o${j}`, sql.Decimal(8, 2), r.position == null ? null : Number(Number(r.position).toFixed(2)));
      return `(@tenantId, @siteId, @d${j}, @q${j}, @p${j}, @c${j}, @i${j}, @r${j}, @o${j})`;
    }).join(',');
    const res = await req.query(`INSERT INTO arion.gsc_data (tenant_id, site_id, report_date, query, page, clicks, impressions, ctr, position) VALUES ${values}`);
    inserted += res.rowsAffected?.[0] ?? chunk.length;
  }
  return inserted;
}

/**
 * One site. Never throws for a Google answer: returns { status, reason } so the
 * tick's summary says what happened to every site.
 * @param {object} deps { fetchImpl, getAccessTokenImpl, resolvePropertyImpl, now }
 */
export async function syncSiteSearchConsole(pool, site, { days = DEFAULT_DAYS, log = () => {}, deps = {} } = {}) {
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const getTok = deps.getAccessTokenImpl || getAccessToken;
  const resolveProp = deps.resolvePropertyImpl || resolveGscProperty;
  if (!site?.domain) return { status: 'skipped', reason: 'no_domain' };
  if (!hasSearchToken(site)) return { status: 'skipped', reason: 'not_connected' };
  let refresh;
  try { refresh = siteSearchToken(site); } catch (e) { return { status: 'failed', reason: e.message.slice(0, 160) }; }
  const tok = await getTok(refresh).catch(() => null);
  if (!tok?.access_token) return { status: 'failed', reason: 'token_refresh_failed' };
  const property = await resolveProp(tok.access_token, site.domain, site.gsc_site_url || null);
  const win = syncWindow(days, deps.now || new Date());

  let totals;
  try {
    totals = (await gscQuery(fetchImpl, tok.access_token, property, { startDate: win.start, endDate: win.end, dimensions: ['date'], rowLimit: PAGE_ROWS })).rows || [];
  } catch (e) {
    return { status: 'failed', reason: e.message.slice(0, 160), property };
  }
  const detail = [];
  for (let startRow = 0; startRow < MAX_DETAIL_ROWS; startRow += PAGE_ROWS) {
    let page;
    try {
      page = (await gscQuery(fetchImpl, tok.access_token, property, { startDate: win.start, endDate: win.end, dimensions: ['date', 'query', 'page'], rowLimit: PAGE_ROWS, startRow })).rows || [];
    } catch (e) {
      return { status: 'failed', reason: e.message.slice(0, 160), property };
    }
    detail.push(...page);
    if (page.length < PAGE_ROWS) break;
  }

  const rows = toGscRows(totals, detail);
  await pool.request()
    .input('siteId', sql.UniqueIdentifier, site.site_id)
    .input('start', sql.Date, win.start)
    .input('end', sql.Date, win.end)
    .input('keepFrom', sql.Int, RETAIN_DAYS)
    .query(`DELETE FROM arion.gsc_data WHERE site_id = @siteId AND report_date BETWEEN @start AND @end;
            DELETE FROM arion.gsc_data WHERE site_id = @siteId AND report_date < DATEADD(day, -@keepFrom, CAST(SYSUTCDATETIME() AS date));`);
  const inserted = rows.length ? await insertRows(pool, site, rows) : 0;
  log(`${site.domain}: ${property} ${win.start}..${win.end} totals=${totals.length} detail=${detail.length} inserted=${inserted}`);
  return { status: 'ok', property, window: win, totalsRows: totals.length, detailRows: detail.length, inserted };
}

/**
 * Every connected site of every business that owns ARION.
 * @param {object} deps { ownership, site deps for syncSiteSearchConsole }
 */
export async function runSearchConsoleSync(pool, log = () => {}, deps = {}) {
  const ownership = deps.ownership || checkOwnership;
  const all = (await pool.request().query(`
    SELECT site_id, tenant_id, domain, gsc_site_url, ${tokenColumnsSql()}
      FROM arion.site
     WHERE domain IS NOT NULL`)).recordset || [];
  const connected = all.filter(hasSearchToken);
  const tenantIds = [...new Set(connected.map((s) => String(s.tenant_id)))];
  const verdict = tenantIds.length ? await ownership('arion', tenantIds) : { product: 'arion', owned: [], off: [], held: [] };
  const runFor = new Set((verdict.owned || []).map((id) => String(id).toUpperCase()));
  const sites = connected.filter((s) => runFor.has(String(s.tenant_id).toUpperCase()));
  const summary = {
    sites: sites.length,
    notConnected: all.length - connected.length,
    leftOut: connected.length - sites.length,
    productOff: ownershipSummary(verdict, 'Search Console data was not refreshed'),
    ok: 0, failed: 0, skipped: 0, inserted: 0, results: {},
  };
  for (const site of sites) {
    let r;
    try {
      r = await syncSiteSearchConsole(pool, site, { days: deps.days || DEFAULT_DAYS, log, deps });
    } catch (e) {
      r = { status: 'failed', reason: e.message.slice(0, 160) };
    }
    summary.results[site.domain] = r;
    summary[r.status] = (summary[r.status] || 0) + 1;
    summary.inserted += r.inserted || 0;
    if (r.status !== 'ok') log(`${site.domain}: ${r.status} (${r.reason})`);
  }
  return summary;
}

/**
 * The SQL for a site's Search Console summary over the last @days days
 * (inputs @tenantId, @siteId): the TOTAL rows (query and page both NULL) when
 * the runner has written them, else the sum of every row (rows written before
 * the runner). CTR is a 0-1 ratio from the sums; position is impression-weighted.
 */
export function gscSummarySql(days) {
  const n = Math.max(1, Math.min(480, Number(days) || 28));
  return `
    WITH w AS (
      SELECT query, page, clicks, impressions, position
        FROM arion.gsc_data
       WHERE tenant_id = @tenantId AND site_id = @siteId
         AND report_date >= DATEADD(day, -${n}, CAST(SYSUTCDATETIME() AS date))
    ), pick AS (
      SELECT * FROM w
       WHERE (query IS NULL AND page IS NULL)
          OR NOT EXISTS (SELECT 1 FROM w t WHERE t.query IS NULL AND t.page IS NULL)
    )
    SELECT clicks = SUM(clicks), impressions = SUM(impressions),
           ctr = CAST(SUM(clicks) AS float) / NULLIF(SUM(impressions), 0),
           avgPosition = SUM(CAST(position AS float) * impressions) / NULLIF(SUM(impressions), 0)
      FROM pick`;
}
