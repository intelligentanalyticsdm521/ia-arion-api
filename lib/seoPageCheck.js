// lib/seoPageCheck.js
//
// The on-page checker (scope SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md,
// section 3, "On-page checker (one page against one keyword)"). One page of a
// site, one keyword, four sources joined into one report:
//
//   1. the website itself, through the IA plugin: the page's title, its
//      description and focus keyword from the site's SEO settings, its
//      heading counts and its word count (the plugin's /content/seo-detail
//      row, whose word count comes from ia_content_text and so reads
//      Elementor copy too, and its /seo-meta/{post_id} answer);
//   2. our crawler's view of the page as served, when a crawl of the site
//      exists (arion.seo_audit_run, arion.seo_audit_issue, migration 079);
//   3. Google's speed test (PageSpeed Insights) for the URL, on a phone;
//   4. the page's own Search Console queries over the last 28 days.
//
// Plus what our own keyword table already says about the keyword
// (arion.seo_keyword: its search intent and the page meant to rank for it).
//
// THE RULE OF THIS FILE: an absent source is an honest line, never a crash.
// Every source is read inside its own try/catch and its own time limit, and
// comes back as { state, line, ... }. A check that needs a source we could
// not read says so (status 'unknown') instead of guessing a pass or a fail.
//
// Words on screen: plain, American spelling, no vendor's name or score. The
// one score here is ours and is labelled ours. Nothing in this file belongs to
// one business.

import { resolveSiteBaseUrl, resolveSiteHost } from './pluginClient.js';
import { dayWordsIn } from './businessTimeZone.js';

export const KEYWORD_MIN = 2;
export const KEYWORD_MAX = 120;
export const GSC_DAYS = 28;
export const GSC_ROWS = 25;
export const PSI_TIMEOUT_MS = 45_000;
export const SOURCE_TIMEOUT_MS = 20_000;
export const PSI_CACHE_MS = 30 * 60 * 1000;
export const OUR_SCORE_LABEL = 'Our score for this page';

export const SOURCE_WORDS = Object.freeze({
  pluginOk: 'Read from your website just now.',
  pluginNoDomain: 'This site has no web address on file, so its pages could not be read.',
  pluginUnreachable: (why) => `We could not reach your website's plugin (${why}), so the title, description, headings and word count were not read.`,
  pluginNotFound: 'This address is not one of the published pages or posts your website reports on (it reports the newest 500), so the title, description, headings and word count were not read.',
  crawlNone: 'Our crawler has not crawled this site yet, so the page as served was not checked.',
  crawlOk: (day) => `From our crawl of the site on ${day}.`,
  crawlNotReached: (day) => `Our crawl of the site on ${day} did not reach this page.`,
  crawlUnsure: (day) => `From our crawl of the site on ${day}. It recorded no problems at this address (or did not reach it).`,
  crawlBlocked: (day) => `Our crawl of the site on ${day} did not read this page: your site's robots.txt file tells search engines not to.`,
  crawlCouldNotOpen: (day, why) => `Our crawl of the site on ${day} could not open this page${why ? ` (${why})` : ''}.`,
  crawlFailed: 'Our crawl results could not be read just now.',
  speedOk: 'From Google\'s speed test, on a phone.',
  speedMissing: 'Google\'s speed test did not answer for this page. It can take up to a minute; try again.',
  gscOk: (days) => `Search Console, the last ${days} days.`,
  gscNotConnected: 'Search Console is not connected for this site, so the searches this page shows up for were not read.',
  gscUnreadable: 'The Search Console sign-in for this site can no longer be read. Reconnect Google for this site.',
  gscRefreshFailed: 'Google did not accept the saved Search Console sign-in. Reconnect Google for this site.',
  gscFailed: 'Search Console did not answer just now.',
  intentNone: 'No search intent is recorded for this keyword yet.',
  intentFailed: 'Our keyword list could not be read just now.',
});

const STATUS = Object.freeze({ PASS: 'pass', WARN: 'warn', FAIL: 'fail', UNKNOWN: 'unknown' });

/**
 * Title length: Google shows about 60 characters; a title under TITLE_MIN
 * characters says too little to rank for anything ("Home" is 4), so it reads
 * Improve, not Good (found by the dev click of 16 Oct 2026: a four-character
 * title was marked Good). 30 to 60 is Good, 61 to 70 Improve, longer Fix.
 */
export const TITLE_MIN = 30;
export function titleLengthStatus(n) {
  if (n < TITLE_MIN) return STATUS.WARN;
  return n <= 60 ? STATUS.PASS : n <= 70 ? STATUS.WARN : STATUS.FAIL;
}
export function titleLengthWords(n, tail = '') {
  if (n < TITLE_MIN) return `${n} characters${tail}. Google shows about 60, and a title this short says too little; aim for 30 to 60 characters that name the service and the place.`;
  if (n <= 60) return `${n} characters${tail}. Google shows about 60.`;
  return `${n} characters${tail}. Google cuts titles at about 60, so the end will not show.`;
}
export { STATUS };

// ── Inputs ─────────────────────────────────────────────────────────────────

/** Trimmed keyword with single spaces, or null when it is not 2-120 characters. */
export function normalizeKeyword(input) {
  const k = String(input ?? '').replace(/\s+/g, ' ').trim();
  if (k.length < KEYWORD_MIN || k.length > KEYWORD_MAX) return null;
  return k;
}

const bareHost = (h) => String(h || '').toLowerCase().replace(/^www\./, '');

/**
 * The page a person typed ("/services", "example.com/services",
 * "https://www.example.com/services/#top") -> the full URL, on THIS site only.
 * A URL on another host is refused: the checker never reads or speed-tests a
 * page that is not the site's own.
 * @returns {{ ok: true, url: string } | { ok: false, code: string, message: string }}
 */
export function normalizeTargetUrl(site, input) {
  const base = resolveSiteBaseUrl(site);
  const siteHost = resolveSiteHost(site);
  if (!base || !siteHost) return { ok: false, code: 'NO_DOMAIN', message: SOURCE_WORDS.pluginNoDomain };
  let raw = String(input ?? '').trim();
  if (!raw) return { ok: false, code: 'MISSING_PARAM', message: 'Type the address of a page on this site.' };
  let u;
  try {
    if (raw.startsWith('/')) u = new URL(raw, base);
    else {
      if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `https://${raw}`;
      u = new URL(raw);
    }
  } catch {
    return { ok: false, code: 'BAD_URL', message: 'That is not a web address.' };
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, code: 'BAD_URL', message: 'That is not a web address.' };
  if (bareHost(u.host) !== bareHost(siteHost)) {
    return { ok: false, code: 'NOT_THIS_SITE', message: `That page is not on ${bareHost(siteHost)}. Type the address of a page on this site.` };
  }
  // The site's own scheme and host, so every source sees one spelling.
  const out = new URL(u.pathname || '/', base);
  return { ok: true, url: out.href };
}

/** host-without-www + path without the trailing slash, lower case: two spellings of one page compare equal. */
export function pageKey(url) {
  try {
    const u = new URL(url);
    const path = (u.pathname || '/').replace(/\/+$/, '') || '/';
    return `${bareHost(u.host)}${path.toLowerCase()}`;
  } catch {
    return null;
  }
}

export function samePage(a, b) {
  const ka = pageKey(a);
  return ka !== null && ka === pageKey(b);
}

/** The spellings a stored URL may carry for one page: http/https, www or not, with or without the trailing slash. */
export function urlSpellings(url) {
  const u = new URL(url);
  const host = bareHost(u.host);
  const path = (u.pathname || '/').replace(/\/+$/, '');
  const out = new Set();
  for (const scheme of ['https', 'http']) {
    for (const h of [host, `www.${host}`]) {
      out.add(`${scheme}://${h}${path || ''}/`);
      if (path) out.add(`${scheme}://${h}${path}`);
    }
  }
  return [...out];
}

// ── Keyword matching ───────────────────────────────────────────────────────

/** Lower case, accents off, punctuation to spaces, single spaces. */
export function foldText(s) {
  return String(s ?? '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Is the keyword in this text? 'exact' (the phrase, in order), 'words' (every
 * word, not as one phrase), or 'none'. null when there is no text to look in.
 */
export function keywordMatch(text, keyword) {
  if (text === null || text === undefined) return null;
  const t = ` ${foldText(text)} `;
  const k = foldText(keyword);
  if (!k) return 'none';
  if (t.includes(` ${k} `)) return 'exact';
  const words = k.split(' ').filter(Boolean);
  return words.every((w) => t.includes(` ${w} `)) ? 'words' : 'none';
}

/**
 * The page's title as the site's SEO settings write it: %title% is the post
 * title, %sep% a dash; other variables (the site name and the like) are left
 * out, so a length check on this counts only the page's own words.
 */
export function expandTitleTemplate(template, postTitle) {
  const t = String(template ?? '').trim();
  if (!t) return { title: postTitle ? String(postTitle) : null, from: 'page_title' };
  const title = t
    .replace(/%title%/gi, String(postTitle ?? ''))
    .replace(/%sep%/gi, '-')
    .replace(/%[a-z_]+%/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-|·]+|[\s\-|·]+$/g, '')
    .trim();
  return { title: title || (postTitle ? String(postTitle) : null), from: 'seo_settings' };
}

// ── Source readers (each never throws) ─────────────────────────────────────

/** Promise with a time limit; a late answer is treated as no answer. */
export function withTimeout(promise, ms, label = 'source') {
  let t;
  const timer = new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`${label} took longer than ${Math.round(ms / 1000)} seconds`)), ms); });
  return Promise.race([Promise.resolve(promise), timer]).finally(() => clearTimeout(t));
}

const PLUGIN_STATUS_WORDS = {
  token_invalid: 'the website did not accept our key',
  timeout: 'it did not answer in time',
  unreachable: 'it could not be reached',
  error: 'it answered with an error',
};

/**
 * The website's own answers for this page.
 * deps.plugin: { contentSeoDetail(site), seoMeta(site, postId) } (lib/pluginClient.js `plugin`).
 */
export async function readPluginPage(site, url, { plugin, timeoutMs = SOURCE_TIMEOUT_MS } = {}) {
  if (!resolveSiteHost(site)) return { state: 'missing', line: SOURCE_WORDS.pluginNoDomain, page: null };
  try {
    const detail = await withTimeout(plugin.contentSeoDetail(site), timeoutMs, 'the website');
    if (!detail || !detail.ok) {
      const why = PLUGIN_STATUS_WORDS[detail?.pluginStatus] || 'it did not answer';
      return { state: 'missing', line: SOURCE_WORDS.pluginUnreachable(why), page: null };
    }
    const rows = Array.isArray(detail.data?.rows) ? detail.data.rows : [];
    const row = rows.find((r) => r && r.permalink && samePage(r.permalink, url));
    if (!row) return { state: 'not_found', line: SOURCE_WORDS.pluginNotFound, page: null };

    let meta = null;
    try {
      const m = await withTimeout(plugin.seoMeta(site, row.post_id), timeoutMs, 'the website');
      if (m && m.ok && m.data && typeof m.data === 'object') meta = m.data;
    } catch { meta = null; }

    const t = expandTitleTemplate(meta?.rank_math_title, row.title);
    const description = meta ? String(meta.rank_math_description ?? '').trim() : null;
    const focusRaw = meta ? String(meta.rank_math_focus_keyword ?? '') : String(row.focus_keyword ?? '');
    const robots = meta && Array.isArray(meta.rank_math_robots) ? meta.rank_math_robots : null;
    const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
    return {
      state: meta ? 'ok' : 'partial',
      line: meta ? SOURCE_WORDS.pluginOk : `${SOURCE_WORDS.pluginOk} The description could not be read.`,
      page: {
        postId: row.post_id ?? null,
        permalink: row.permalink,
        type: row.type || null,
        postTitle: row.title ?? null,
        title: t.title,
        titleFrom: t.from,
        description: meta ? description : null,
        descriptionLength: meta ? description.length : num(row.meta_desc_len),
        focusKeywords: focusRaw.split(',').map((s) => s.trim()).filter(Boolean),
        h1: num(row.h1_count),
        h2: num(row.h2_count),
        h3: num(row.h3_count),
        words: num(row.word_count),
        noindex: robots ? robots.includes('noindex') : Boolean(row.is_noindex),
        lastModified: row.last_modified || null,
      },
    };
  } catch (err) {
    return { state: 'missing', line: SOURCE_WORDS.pluginUnreachable(err?.message || 'it did not answer'), page: null };
  }
}

// The crawl's day on the business's clock (D-DATE-UTC-ARION-PAGE-CHECK, 20 Nov 2026: it was the UTC day).
const dayWords = (d, tz) => dayWordsIn(d, tz || undefined) || String(d);

/** The URLs a crawl's summary says it read, when it says (summary_json.pages: strings or { url }). null = it does not say. */
export function crawledPages(summaryJson) {
  if (!summaryJson) return null;
  let s;
  try { s = typeof summaryJson === 'string' ? JSON.parse(summaryJson) : summaryJson; } catch { return null; }
  if (!s || !Array.isArray(s.pages)) return null;
  return s.pages.map((p) => (typeof p === 'string' ? p : p?.url)).filter(Boolean);
}

/**
 * Our crawler's view of this page: the latest finished crawl of the site and
 * the problems it recorded at this address.
 * deps.query(sqlText, params) -> rows (the route binds it to the services pool).
 */
export async function readCrawlPage({ tenantId, siteId, url }, { query, timeoutMs = SOURCE_TIMEOUT_MS, timeZone = null } = {}) {
  try {
    const runs = await withTimeout(query(
      `SELECT TOP 1 audit_run_id, finished_at, score, summary_json
         FROM arion.seo_audit_run
        WHERE tenant_id = @tenantId AND site_id = @siteId AND status = N'finished'
        ORDER BY finished_at DESC, audit_run_id DESC`,
      { tenantId, siteId },
    ), timeoutMs, 'the crawl results');
    const run = Array.isArray(runs) ? runs[0] : null;
    if (!run) return { state: 'none', line: SOURCE_WORDS.crawlNone, run: null, issues: [] };

    const day = dayWords(run.finished_at, timeZone);
    const spellings = urlSpellings(url);
    const params = { runId: run.audit_run_id, siteId };
    spellings.forEach((s, i) => { params[`u${i}`] = s; });
    const rows = await withTimeout(query(
      `SELECT url, issue_key, category, severity, http_status, detail_plain
         FROM arion.seo_audit_issue
        WHERE audit_run_id = @runId AND site_id = @siteId
          AND url IN (${spellings.map((_, i) => `@u${i}`).join(', ')})
        ORDER BY CASE severity WHEN N'error' THEN 0 WHEN N'warning' THEN 1 ELSE 2 END, issue_key`,
      params,
    ), timeoutMs, 'the crawl results');
    const issues = (Array.isArray(rows) ? rows : []).map((r) => ({
      key: r.issue_key,
      category: r.category,
      severity: r.severity,
      httpStatus: r.http_status ?? null,
      detail: r.detail_plain || null,
    }));
    // The page as our crawler was served it (arion.seo_audit_page, migration
    // 080). Before 080 is on a database the table is not there and the run's
    // summary (summary_json.pages) is all that says whether the page was read.
    const pageRows = await withTimeout(query(
      `IF OBJECT_ID(N'arion.seo_audit_page', N'U') IS NULL
         SELECT CAST(NULL AS INT) AS no_table
       ELSE
         SELECT TOP 1 url, fetch_state, http_status, final_url, final_status, title, description,
                h1_count, word_count, canonical_url, noindex, load_ms, blocked_robots, fetch_error
           FROM arion.seo_audit_page
          WHERE audit_run_id = @runId AND site_id = @siteId AND kind = N'page'
            AND url IN (${spellings.map((_, i) => `@u${i}`).join(', ')})
          ORDER BY CASE fetch_state WHEN N'fetched' THEN 0 ELSE 1 END, audit_page_id`,
      params,
    ), timeoutMs, 'the crawl results');
    const served = servedPage(pageRows);
    let reached;
    if (served === undefined) {
      const pages = crawledPages(run.summary_json);
      reached = pages === null ? null : pages.some((p) => samePage(p, url));
    } else {
      reached = Boolean(served && served.fetched);
    }
    // A page the crawl did not read is never lost as "not reached": robots.txt
    // keeping search engines out is a finding of its own, and a page the
    // crawler could not open says why.
    const blocked = Boolean(served && served.blocked);
    let line;
    if (blocked) line = SOURCE_WORDS.crawlBlocked(day);
    else if (issues.length) line = SOURCE_WORDS.crawlOk(day);
    else if (served && served.fetchState === 'failed') line = SOURCE_WORDS.crawlCouldNotOpen(day, served.fetchError);
    else if (reached === false) line = SOURCE_WORDS.crawlNotReached(day);
    else if (reached === true) line = SOURCE_WORDS.crawlOk(day);
    else line = SOURCE_WORDS.crawlUnsure(day);
    return {
      state: blocked ? 'blocked' : reached === false && !issues.length ? 'not_reached' : 'ok',
      line,
      run: { id: Number(run.audit_run_id), finishedAt: run.finished_at, ourScore: run.score ?? null },
      reached,
      blocked,
      served: served && served.fetched ? served : null,
      issues,
    };
  } catch {
    return { state: 'missing', line: SOURCE_WORDS.crawlFailed, run: null, issues: [] };
  }
}

/**
 * The crawler's row for the page -> what it was served. undefined: the table
 * is not on this database (before migration 080); null: the crawl has no row
 * for this address; otherwise the page as served.
 */
export function servedPage(rows) {
  if (!Array.isArray(rows)) return null;
  if (rows.length === 1 && rows[0] && Object.prototype.hasOwnProperty.call(rows[0], 'no_table')) return undefined;
  const r = rows[0];
  if (!r) return null;
  const n = (v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
  return {
    fetched: r.fetch_state === 'fetched',
    fetchState: r.fetch_state || null,
    blocked: r.fetch_state === 'blocked' || r.blocked_robots === true || r.blocked_robots === 1,
    fetchError: r.fetch_error ? String(r.fetch_error).slice(0, 120) : null,
    httpStatus: n(r.http_status),
    finalUrl: r.final_url || null,
    finalStatus: n(r.final_status),
    title: r.title ?? null,
    description: r.description ?? null,
    h1: n(r.h1_count),
    words: n(r.word_count),
    canonicalUrl: r.canonical_url || null,
    noindex: r.noindex === true || r.noindex === 1,
    loadMs: n(r.load_ms),
  };
}

const _psiCache = new Map();
export const PSI_CACHE_MAX = 500;
export function _clearPsiCache() { _psiCache.clear(); }
/** Keep one answer; the cache never grows past PSI_CACHE_MAX (stale answers go first, then the oldest). */
function keepPsi(url, entry, at) {
  _psiCache.delete(url);
  if (_psiCache.size >= PSI_CACHE_MAX) {
    for (const [k, v] of _psiCache) if (at - v.at >= PSI_CACHE_MS) _psiCache.delete(k);
    while (_psiCache.size >= PSI_CACHE_MAX) _psiCache.delete(_psiCache.keys().next().value);
  }
  _psiCache.set(url, entry);
}
export function _psiCacheSize() { return _psiCache.size; }

/**
 * Google's speed test for the URL, on a phone. One answer per URL is kept for
 * 30 minutes so pressing the button twice does not run it twice.
 * deps.runPageSpeedTest(url, strategy) -> the lib/pagespeed.js shape or null.
 */
export async function readSpeed(url, { runPageSpeedTest, timeoutMs = PSI_TIMEOUT_MS, now = Date.now } = {}) {
  const hit = _psiCache.get(url);
  if (hit && now() - hit.at < PSI_CACHE_MS) return hit.value;
  try {
    const r = await withTimeout(runPageSpeedTest(url, 'mobile'), timeoutMs, 'the speed test');
    if (!r || !r.scores) return { state: 'missing', line: SOURCE_WORDS.speedMissing, speed: null };
    const ms = (m) => (m && Number.isFinite(Number(m.value)) ? Math.round(Number(m.value)) : null);
    const value = {
      state: 'ok',
      line: SOURCE_WORDS.speedOk,
      speed: {
        performance: r.scores.performance ?? null,
        lcpMs: ms(r.metrics?.lcp),
        cls: r.metrics?.cls && Number.isFinite(Number(r.metrics.cls.value)) ? Number(Number(r.metrics.cls.value).toFixed(3)) : null,
        tbtMs: ms(r.metrics?.tbt),
        realVisitors: r.field_url?.overall_category || null, // FAST / AVERAGE / SLOW, from real Chrome visitors to this page
        testedAt: r.fetchedAt || null,
      },
    };
    keepPsi(url, { at: now(), value }, now());
    return value;
  } catch {
    return { state: 'missing', line: SOURCE_WORDS.speedMissing, speed: null };
  }
}

const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * The searches this page showed up for in Google over the last 28 days.
 * deps: openToken(site) -> refresh token or null (may throw when unreadable),
 *       getAccessToken(refresh) -> { access_token } | null,
 *       resolveProperty(accessToken, domain) -> property string,
 *       fetch, now.
 */
export async function readSearchConsole(site, url, { openToken, getAccessToken, resolveProperty, fetch: fetchImpl = fetch, now = Date.now, timeoutMs = SOURCE_TIMEOUT_MS } = {}) {
  let refresh;
  try { refresh = openToken(site); } catch { return { state: 'missing', line: SOURCE_WORDS.gscUnreadable, rows: null }; }
  if (!refresh) return { state: 'missing', line: SOURCE_WORDS.gscNotConnected, rows: null };
  try {
    const tok = await withTimeout(getAccessToken(refresh), timeoutMs, 'Google');
    if (!tok?.access_token) return { state: 'missing', line: SOURCE_WORDS.gscRefreshFailed, rows: null };
    const property = site.gsc_site_url || await withTimeout(resolveProperty(tok.access_token, resolveSiteHost(site)), timeoutMs, 'Search Console');
    if (!property) return { state: 'missing', line: SOURCE_WORDS.gscNotConnected, rows: null };
    const endpoint = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(property)}/searchAnalytics/query`;
    const t = now();
    const ask = async (pageUrl) => {
      const res = await withTimeout(fetchImpl(endpoint, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tok.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          startDate: isoDay(t - GSC_DAYS * 86_400_000),
          endDate: isoDay(t - 86_400_000),
          dimensions: ['query'],
          dimensionFilterGroups: [{ filters: [{ dimension: 'page', operator: 'equals', expression: pageUrl }] }],
          rowLimit: GSC_ROWS,
        }),
      }), timeoutMs, 'Search Console');
      if (!res.ok) throw new Error(`Search Console answered ${res.status}`);
      const j = await res.json();
      return Array.isArray(j?.rows) ? j.rows : [];
    };
    let rows = await ask(url);
    if (!rows.length) {
      // Search Console keeps the page's own spelling; try the other trailing slash once.
      const other = url.endsWith('/') ? url.replace(/\/+$/, '') : `${url}/`;
      if (other !== url) rows = await ask(other);
    }
    const out = rows.map((r) => ({
      query: String(r.keys?.[0] ?? ''),
      clicks: Number(r.clicks) || 0,
      impressions: Number(r.impressions) || 0,
      ctrPct: r.ctr != null ? Number((Number(r.ctr) * 100).toFixed(2)) : null,
      position: r.position != null ? Number(Number(r.position).toFixed(1)) : null,
    })).filter((r) => r.query).sort((a, b) => b.impressions - a.impressions);
    return { state: 'ok', line: SOURCE_WORDS.gscOk(GSC_DAYS), rows: out };
  } catch {
    return { state: 'missing', line: SOURCE_WORDS.gscFailed, rows: null };
  }
}

/**
 * What our own keyword list says about the keyword on this site: its search
 * intent and the page meant to rank for it (arion.seo_keyword, migration 079).
 */
export async function readOurKeyword({ siteId, keyword }, { query, timeoutMs = SOURCE_TIMEOUT_MS } = {}) {
  try {
    const rows = await withTimeout(query(
      `SELECT TOP 1 search_intent, intended_url
         FROM arion.seo_keyword
        WHERE site_id = @siteId AND keyword = @keyword AND status <> N'removed'
        ORDER BY CASE WHEN place_key = N'' THEN 0 ELSE 1 END, seo_keyword_id`,
      { siteId, keyword },
    ), timeoutMs, 'our keyword list');
    const r = Array.isArray(rows) ? rows[0] : null;
    return {
      state: 'ok',
      tracked: Boolean(r),
      intent: r?.search_intent || null,
      intendedUrl: r?.intended_url || null,
      line: r?.search_intent ? null : SOURCE_WORDS.intentNone,
    };
  } catch {
    return { state: 'missing', tracked: null, intent: null, intendedUrl: null, line: SOURCE_WORDS.intentFailed };
  }
}

// ── The checks (pure) ──────────────────────────────────────────────────────

const check = (key, label, status, detail) => ({ key, label, status, detail });
const UNREAD_SITE = 'Your website could not be read, so this was not checked.';
const UNREAD_BOTH = 'Neither your website nor our crawl could tell us this, so it was not checked.';

const MATCH_WORDS = {
  exact: (what, kw) => `"${kw}" is in the ${what}.`,
  words: (what, kw) => `Every word of "${kw}" is in the ${what}, but not as one phrase.`,
  none: (what, kw) => `"${kw}" is not in the ${what}.`,
};
const matchStatus = (m) => (m === 'exact' ? STATUS.PASS : m === 'words' ? STATUS.WARN : STATUS.FAIL);

const INTENT_WORDS = {
  informational: 'looking for information',
  navigational: 'looking for one business or site',
  commercial: 'comparing before they buy',
  transactional: 'ready to buy or book',
  local: 'looking for a business nearby',
};

/** Every check, from the joined sources. Pure; the tests pin it. */
export function buildChecks({ url, keyword, plugin, crawl, speed, gsc, ours }) {
  const p = plugin?.page || null;
  // What our crawler was served, when a crawl read this page: the title and
  // description Google sees (theme and plugins included), preferred over the
  // settings when both are there.
  const sv = crawl?.served || null;
  const out = [];

  // Title
  const title = sv && sv.title !== null ? { text: sv.title, from: 'served' } : p ? { text: p.title, from: p.titleFrom } : null;
  if (!title) out.push(check('keyword_in_title', 'Keyword in the title', STATUS.UNKNOWN, UNREAD_BOTH));
  else if (!title.text) out.push(check('keyword_in_title', 'Keyword in the title', STATUS.FAIL, 'This page has no title.'));
  else {
    const m = keywordMatch(title.text, keyword);
    out.push(check('keyword_in_title', 'Keyword in the title', matchStatus(m), MATCH_WORDS[m]('title', keyword)));
  }
  if (!title) out.push(check('title_length', 'Title length', STATUS.UNKNOWN, UNREAD_BOTH));
  else if (title.text) {
    const n = title.text.length;
    const status = titleLengthStatus(n);
    const tail = title.from === 'seo_settings' ? ' (not counting your site name, if your settings add it)' : '';
    out.push(check('title_length', 'Title length', status, titleLengthWords(n, tail)));
  }

  // Description
  const description = sv && sv.description !== null ? sv.description : p ? p.description : null;
  if (description === null) {
    out.push(check('keyword_in_description', 'Keyword in the description', STATUS.UNKNOWN, p ? 'The description could not be read, so this was not checked.' : UNREAD_BOTH));
  } else if (!description) {
    out.push(check('keyword_in_description', 'Keyword in the description', STATUS.FAIL, 'This page has no description, so Google writes its own from the page.'));
  } else {
    const m = keywordMatch(description, keyword);
    out.push(check('keyword_in_description', 'Keyword in the description', matchStatus(m), MATCH_WORDS[m]('description', keyword)));
    const n = description.length;
    const status = n >= 120 && n <= 160 ? STATUS.PASS : (n >= 50 && n < 120) || (n > 160 && n <= 200) ? STATUS.WARN : STATUS.FAIL;
    out.push(check('description_length', 'Description length', status,
      status === STATUS.PASS ? `${n} characters. Between 120 and 160 reads well in Google.`
        : n > 160 ? `${n} characters. Google cuts descriptions at about 160, so the end will not show.`
          : `${n} characters. Between 120 and 160 gives searchers more reason to click.`));
  }

  // Focus keyword in the site's SEO settings
  if (!p) out.push(check('focus_keyword', 'The page is aimed at this keyword', STATUS.UNKNOWN, UNREAD_SITE));
  else if (!p.focusKeywords.length) out.push(check('focus_keyword', 'The page is aimed at this keyword', STATUS.WARN, 'No focus keyword is set for this page in your website\'s SEO settings.'));
  else {
    const hit = p.focusKeywords.some((f) => foldText(f) === foldText(keyword));
    out.push(check('focus_keyword', 'The page is aimed at this keyword', hit ? STATUS.PASS : STATUS.WARN,
      hit ? `Your website's SEO settings aim this page at "${keyword}".` : `Your website's SEO settings aim this page at "${p.focusKeywords[0]}", not "${keyword}".`));
  }

  // Headings
  // The page as served counts the theme's headings too, so it is preferred.
  const h1 = sv && sv.h1 !== null ? sv.h1 : p ? p.h1 : null;
  if (h1 === null) out.push(check('one_main_heading', 'One main heading', STATUS.UNKNOWN, UNREAD_BOTH));
  else if (h1 === 1) out.push(check('one_main_heading', 'One main heading', STATUS.PASS, 'The page has one main heading.'));
  else if (h1 === 0) out.push(check('one_main_heading', 'One main heading', STATUS.FAIL, 'The page has no main heading. Give it one that says what the page is about.'));
  else out.push(check('one_main_heading', 'One main heading', STATUS.WARN, `The page has ${h1} main headings. One is clearer to Google.`));
  if (p && p.h2 !== null) {
    out.push(check('subheadings', 'Subheadings', p.h2 > 0 ? STATUS.PASS : STATUS.WARN,
      p.h2 > 0 ? `${p.h2} subheading${p.h2 === 1 ? '' : 's'} break the page up.` : 'No subheadings. Breaking the page into sections helps readers and Google.'));
  }

  // Words
  // The website's own count reads the page's copy (menus and footers left
  // out), so it is preferred over the crawler's count of the whole page.
  const words = p && p.words !== null ? p.words : sv ? sv.words : null;
  if (words === null) out.push(check('word_count', 'Enough words', STATUS.UNKNOWN, UNREAD_BOTH));
  else {
    const w = words;
    const status = w >= 500 ? STATUS.PASS : w >= 300 ? STATUS.WARN : STATUS.FAIL;
    out.push(check('word_count', 'Enough words', status,
      status === STATUS.PASS ? `${w.toLocaleString('en-US')} words.` : `${w.toLocaleString('en-US')} words. Pages under 500 words often rank below fuller pages.`));
  }

  // Address
  let path = '/';
  try { path = new URL(url).pathname; } catch { /* checked upstream */ }
  if (path === '/' || path === '') out.push(check('keyword_in_address', 'Keyword in the address', STATUS.PASS, 'This is the home page; its address does not need the keyword.'));
  else {
    const m = keywordMatch(decodeURIComponent(path).replace(/[-_/]+/g, ' '), keyword);
    out.push(check('keyword_in_address', 'Keyword in the address', m === 'exact' ? STATUS.PASS : STATUS.WARN, MATCH_WORDS[m]('address', keyword)));
  }

  // Can Google index it?
  const noindexIssue = (crawl?.issues || []).find((i) => /noindex/i.test(String(i.key)));
  if (p?.noindex || sv?.noindex || noindexIssue) {
    out.push(check('indexable', 'Google may list this page', STATUS.FAIL, 'This page tells search engines not to list it, so it cannot rank for anything.'));
  } else if (crawl?.blocked) {
    out.push(check('indexable', 'Google may list this page', STATUS.FAIL, "Your site's robots.txt file tells search engines not to read this page, so it cannot rank for what it says."));
  } else if (p || crawl?.reached === true) {
    out.push(check('indexable', 'Google may list this page', STATUS.PASS, 'Nothing on this page tells search engines not to list it.'));
  } else {
    out.push(check('indexable', 'Google may list this page', STATUS.UNKNOWN, UNREAD_BOTH));
  }

  // As served: does the address answer, and does it name itself as the main address?
  if (sv) {
    const st = sv.httpStatus;
    if (st !== null && st >= 400) {
      out.push(check('answers', 'The page opens', STATUS.FAIL, `The page answered with an error (${st}) when our crawler asked for it.`));
    } else if (st !== null && st >= 300) {
      const to = sv.finalUrl ? ` to ${sv.finalUrl}` : '';
      out.push(check('answers', 'The page opens', STATUS.WARN, `This address sends visitors on${to}. Check the address it ends at instead.`));
    } else if (st !== null) {
      out.push(check('answers', 'The page opens', STATUS.PASS, 'The page opened for our crawler without a redirect.'));
    }
    if (sv.canonicalUrl && !samePage(sv.canonicalUrl, url)) {
      out.push(check('main_address', 'The page names itself as the main address', STATUS.WARN, `The page tells Google its main address is ${sv.canonicalUrl}, so Google may rank that address instead.`));
    } else if (sv.canonicalUrl) {
      out.push(check('main_address', 'The page names itself as the main address', STATUS.PASS, 'The page names itself as its main address.'));
    }
  }

  // Search Console: does Google already show this page for the keyword?
  if (!gsc || gsc.rows === null) out.push(check('shows_for_keyword', 'Google shows this page for the keyword', STATUS.UNKNOWN, gsc?.line || SOURCE_WORDS.gscFailed));
  else {
    const hit = gsc.rows.find((r) => foldText(r.query) === foldText(keyword));
    if (hit) {
      const status = hit.position !== null && hit.position <= 10 ? STATUS.PASS : STATUS.WARN;
      out.push(check('shows_for_keyword', 'Google shows this page for the keyword', status,
        `Google showed this page for "${keyword}" ${hit.impressions.toLocaleString('en-US')} times in the last ${GSC_DAYS} days, at about position ${hit.position}${status === STATUS.WARN ? ' (past the first page)' : ''}.`));
    } else {
      out.push(check('shows_for_keyword', 'Google shows this page for the keyword', STATUS.WARN,
        gsc.rows.length ? `Google did not show this page for "${keyword}" in the last ${GSC_DAYS} days. The searches it did show for are listed below.` : `Google did not show this page for any search in the last ${GSC_DAYS} days.`));
    }
  }

  // Another page meant to rank for it?
  if (ours?.intendedUrl && !samePage(ours.intendedUrl, url)) {
    out.push(check('right_page', 'The page meant to rank for it', STATUS.WARN, `Your keyword list says ${ours.intendedUrl} is the page meant to rank for "${keyword}". Two pages aiming at one keyword compete with each other.`));
  }

  // Speed
  const s = speed?.speed;
  if (!s || s.performance === null) out.push(check('speed', 'Speed on a phone', STATUS.UNKNOWN, speed?.line || SOURCE_WORDS.speedMissing));
  else {
    const status = s.performance >= 90 ? STATUS.PASS : s.performance >= 50 ? STATUS.WARN : STATUS.FAIL;
    const lcp = s.lcpMs !== null ? ` The main content appears in ${(s.lcpMs / 1000).toFixed(1)} seconds.` : '';
    out.push(check('speed', 'Speed on a phone', status, `Google's speed test gives this page ${s.performance} of 100 on a phone.${lcp}`));
  }

  // Our crawler
  // "No problems" is said only of a page the crawl is known to have read.
  if (!crawl || ['none', 'missing', 'not_reached', 'blocked'].includes(crawl.state) || (!crawl.issues.length && crawl.reached !== true)) {
    out.push(check('crawl_problems', 'Problems found as served', STATUS.UNKNOWN, crawl?.line || SOURCE_WORDS.crawlFailed));
  } else {
    const errors = crawl.issues.filter((i) => i.severity === 'error').length;
    const warnings = crawl.issues.filter((i) => i.severity === 'warning').length;
    const status = errors ? STATUS.FAIL : warnings ? STATUS.WARN : STATUS.PASS;
    out.push(check('crawl_problems', 'Problems found as served', status,
      crawl.issues.length ? `Our crawl found ${crawl.issues.length} problem${crawl.issues.length === 1 ? '' : 's'} at this address (listed below).` : 'Our crawl found no problems at this address.'));
  }

  return out;
}

/** Our score for this page: passes count 1, warnings 0.5, out of the checks we could run. null under 3 checks. */
export function ourPageScore(checks) {
  const ran = checks.filter((c) => c.status !== STATUS.UNKNOWN);
  if (ran.length < 3) return null;
  const pts = ran.reduce((n, c) => n + (c.status === STATUS.PASS ? 1 : c.status === STATUS.WARN ? 0.5 : 0), 0);
  return Math.round((100 * pts) / ran.length);
}

export function intentWords(intent) {
  return intent && INTENT_WORDS[intent] ? `People searching this are ${INTENT_WORDS[intent]}.` : null;
}

/**
 * The whole report. The website is read first (its spelling of the address is
 * used for the rest); the crawl, the speed test, Search Console and our keyword
 * list then run at once. No source can stop the others.
 * deps: { plugin, query, runPageSpeedTest, openToken, getAccessToken, resolveProperty, fetch, now }
 */
export async function buildPageCheck({ site, tenantId, siteId, url: typedUrl, keyword }, deps) {
  // The website first: when it knows the page, its own spelling of the address
  // (the trailing slash) is the one the speed test and Search Console are
  // asked about, so neither measures a redirect or misses the page's rows.
  const plugin = await readPluginPage(site, typedUrl, deps);
  let url = typedUrl;
  if (plugin.page?.permalink && samePage(plugin.page.permalink, typedUrl)) {
    const own = normalizeTargetUrl(site, plugin.page.permalink);
    if (own.ok) url = own.url;
  }
  const [crawl, speed, gsc, ours] = await Promise.all([
    readCrawlPage({ tenantId, siteId, url }, deps),
    readSpeed(url, deps),
    readSearchConsole(site, url, deps),
    readOurKeyword({ siteId, keyword }, deps),
  ]);
  const checks = buildChecks({ url, keyword, plugin, crawl, speed, gsc, ours });
  const counts = { pass: 0, warn: 0, fail: 0, unknown: 0 };
  for (const c of checks) counts[c.status] += 1;
  return {
    url,
    keyword,
    checkedAt: new Date((deps.now || Date.now)()).toISOString(),
    ourScore: { label: OUR_SCORE_LABEL, value: ourPageScore(checks) },
    counts,
    checks,
    page: plugin.page,
    intent: { value: ours.intent, words: intentWords(ours.intent), line: ours.line, tracked: ours.tracked },
    searches: gsc.rows,
    crawl: { run: crawl.run, reached: crawl.reached ?? null, blocked: Boolean(crawl.blocked), served: crawl.served ?? null, issues: crawl.issues },
    speed: speed.speed,
    sources: {
      website: { state: plugin.state, line: plugin.line },
      crawl: { state: crawl.state, line: crawl.line },
      speed: { state: speed.state, line: speed.line },
      searchConsole: { state: gsc.state, line: gsc.line },
    },
  };
}

export default {
  normalizeKeyword, normalizeTargetUrl, pageKey, samePage, urlSpellings, foldText, keywordMatch, expandTitleTemplate,
  readPluginPage, readCrawlPage, readSpeed, readSearchConsole, readOurKeyword, crawledPages, buildChecks, ourPageScore,
  intentWords, buildPageCheck, withTimeout, SOURCE_WORDS, STATUS, OUR_SCORE_LABEL,
};
