// lib/auditSeoRead.js
//
// Our own site audit, read for the Site Audit page and the SEO Overview's
// audit card (scope SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md sections 3
// and 5.4). The crawl, the rules and our score live in arion-func
// (src/shared/seoAudit*.js); they write arion.seo_audit_run (with the summary
// the page needs, summary_json), arion.seo_audit_page and arion.seo_audit_issue
// (migrations 079 and 080). This file only READS those tables and puts them in
// the shapes GET /arion/seo/audit and GET /arion/seo/audit/page have always
// answered, so the Portal page changes only where it printed the old vendor's
// name. Pure functions over rows, and one repository over the services pool.
//
// Our score is labelled ours (healthScoreSource 'ours', scoreLabel "Our score",
// the published formula in scoreFormula). No other company's name or score is
// in any answer here.
//
// RULES THIS FILE KEEPS
//   - Reading never starts anything: no crawl, no paid call. A run is queued
//     only by the daily schedule (arion-func) or by POST /seo/audit/recheck.
//   - Every query is scoped by the RESOLVED business (req.tenant.tenantId) and
//     the site, joined in SQL, never taken from a page id alone.

import sql from 'mssql';

/** Days between scheduled audits by SEO add-on rung (arion-func seoAuditRunner.js AUDIT_CADENCE_DAYS). */
export const AUDIT_CADENCE_DAYS = Object.freeze({ starter: 30, essentials: 30, growth: 7, authority: 7 });
/** A by-hand recheck is allowed once an hour per site. */
export const RECHECK_GAP_MINUTES = 60;
export const PAGES_IN_ANSWER = 500;

const parseJson = (s, fallback = null) => { if (s == null) return fallback; try { return JSON.parse(s); } catch { return fallback; } };
const iso = (d) => (d ? new Date(d).toISOString() : null);
const num = (v) => (v == null ? 0 : Number(v) || 0);
const weight = (p) => num(p.errors_found) * 2 + num(p.warnings_found) + num(p.notices_found) * 0.25;

/** The next scheduled audit: the last finished one plus the rung's cadence. */
export function nextScheduled(lastFinishedAt, tier) {
  if (!lastFinishedAt) return null;
  const days = AUDIT_CADENCE_DAYS[String(tier || '').toLowerCase()] ?? 30;
  return new Date(new Date(lastFinishedAt).getTime() + days * 86400_000).toISOString();
}

/** One issue type as the page's issue tables read it. */
function issueRow(t) {
  return { slug: t.key, name: t.name, severity: t.severity, count: t.count, category: t.categoryUid, categoryName: t.categoryName, pages: t.pages, fix: t.fix || null };
}

/** One page row as the page's "Crawled Pages" table reads it (SeoAuditPage). */
export function pageListRow(p) {
  const headings = parseJson(p.headings_json, {}) || {};
  const links = num(p.links_internal) + num(p.links_external);
  return {
    id: Number(p.audit_page_id),
    url: p.url,
    status: num(p.http_status),
    depth: num(p.depth),
    loadMs: num(p.load_ms),
    size: num(p.size_bytes),
    title: p.title || null,
    titleLen: p.title ? String(p.title).length : 0,
    description: p.description || null,
    descriptionLen: p.description ? String(p.description).length : 0,
    h1: Array.isArray(headings.h1) && headings.h1.length ? headings.h1[0] : null,
    wordsCount: num(p.word_count),
    indexable: Boolean(p.indexable),
    noindex: Boolean(p.noindex),
    blockedRobots: Boolean(p.blocked_robots),
    canonical: p.canonical_url || null,
    errors: num(p.errors_found),
    warnings: num(p.warnings_found),
    notices: num(p.notices_found),
    imgCount: num(p.img_count),
    cssSize: num(p.css_size),
    jsSize: num(p.js_size),
    imgSize: num(p.img_size),
    totalLinks: links + num(p.inlinks),
    outlinksInternal: num(p.links_internal),
    outlinksExternal: num(p.links_external),
    inlinks: num(p.inlinks),
    inlinksFollow: num(p.inlinks_follow),
    inlinksNofollow: num(p.inlinks_nofollow),
    redirectCount: num(p.redirect_count),
    redirectUrl: p.final_url || null,
  };
}

/** A history snapshot (current / weekly / monthly / quarterly) from one finished run. */
function snapshot(run, date) {
  if (!run) return undefined;
  const s = parseJson(run.summary_json, {}) || {};
  const counts = {};
  for (const t of s.issueTypes || []) counts[t.key] = t.count;
  return {
    date,
    auditTime: iso(run.finished_at),
    auditRunId: String(run.audit_run_id),
    score: run.score ?? null,
    pagesCrawled: run.pages_crawled ?? null,
    errors: run.errors_found ?? null,
    warnings: run.warnings_found ?? null,
    notices: run.notices_found ?? null,
    passed: s.issues?.passed ?? null,
    issueCounts: counts,
  };
}

/**
 * GET /seo/audit, from our tables.
 *
 * @param {object} o
 * @param {object[]} o.runs   this site's runs, newest first (audit_run_id DESC), at most ~60
 * @param {object[]} o.pages  page rows of the latest finished run (kind 'page'), heaviest first
 * @param {object} o.site     { domain, seo_addon_tier }
 * @param {Date} [o.now]
 */
export function shapeAudit({ runs = [], pages = [], site = {}, now = new Date() }) {
  const open = runs.find((r) => r.status === 'queued' || r.status === 'running') || null;
  const finished = runs.filter((r) => r.status === 'finished');
  const latest = finished[0] || null;
  const latestAny = runs[0] || null;
  const lastFailure = latestAny && latestAny.status === 'failed' && (!latest || Number(latestAny.audit_run_id) > Number(latest.audit_run_id))
    ? { auditRunId: String(latestAny.audit_run_id), at: iso(latestAny.finished_at || latestAny.queued_at), message: latestAny.error_plain || "The last site audit could not be done." }
    : null;
  const recheck = open ? { running: true, auditRunId: String(open.audit_run_id), status: open.status, phase: open.phase || null, queuedAt: iso(open.queued_at), startedBy: open.started_by } : { running: false };

  if (!latest) {
    if (open) {
      return { connected: true, status: 'running', auditId: String(open.audit_run_id), projectId: null, message: 'Your first site audit is running. Check back in a few minutes; a big site takes longer.', recheck, lastFailure };
    }
    return {
      connected: true,
      status: 'unavailable',
      auditId: null,
      projectId: null,
      message: lastFailure ? lastFailure.message : 'No site audit has run yet. The first one starts with the next scheduled check, or press Recheck to start it now.',
      recheck,
      lastFailure,
      canRecheck: true,
    };
  }

  const s = parseJson(latest.summary_json, {}) || {};
  const prev = finished[1] || null;
  const prevSummary = prev ? parseJson(prev.summary_json, {}) || {} : null;
  const deltas = prev ? {
    healthScore: num(latest.score) - num(prev.score),
    errors: num(latest.errors_found) - num(prev.errors_found),
    warnings: num(latest.warnings_found) - num(prev.warnings_found),
    notices: num(latest.notices_found) - num(prev.notices_found),
    crawled: num(latest.pages_crawled) - num(prev.pages_crawled),
    passed: num(s.issues?.passed) - num(prevSummary?.issues?.passed),
  } : null;

  const day = (n) => new Date(now.getTime() - n * 86400_000);
  const asOf = (d) => finished.find((r) => r.finished_at && new Date(r.finished_at) <= d) || null;
  const history = { current: snapshot(latest, iso(latest.finished_at)?.slice(0, 10)) };
  for (const [key, days] of [['weekly', 7], ['monthly', 30], ['quarterly', 90]]) {
    const r = asOf(day(days));
    if (r) history[key] = snapshot(r, day(days).toISOString().slice(0, 10));
  }

  const types = Array.isArray(s.issueTypes) ? s.issueTypes : [];
  const list = pages.map(pageListRow);
  const topPagesByIssues = [...pages].filter((p) => weight(p) > 0).sort((a, b) => weight(b) - weight(a)).slice(0, 10)
    .map((p) => ({ id: Number(p.audit_page_id), url: p.url, errors: num(p.errors_found), warnings: num(p.warnings_found), notices: num(p.notices_found) }));

  return {
    connected: true,
    status: 'complete',
    projectId: null,
    auditId: String(latest.audit_run_id),
    healthScore: latest.score ?? 0,
    healthScoreSource: 'ours',
    scoreLabel: s.scoreLabel || 'Our score',
    scoreFormula: { version: latest.score_formula || s.formula || null, words: s.scoreWords || null, deductions: s.deductions || [] },
    pagesCrawled: latest.pages_crawled ?? s.pagesCrawled ?? 0,
    pagesWithIssues: s.pagesWithIssues ?? 0,
    pagesHealthy: s.pagesHealthy ?? 0,
    lastAuditDate: iso(latest.finished_at),
    nextScheduledDate: nextScheduled(latest.finished_at, site.seo_addon_tier),
    issues: s.issues || { errors: num(latest.errors_found), warnings: num(latest.warnings_found), notices: num(latest.notices_found), passed: 0, total: num(latest.errors_found) + num(latest.warnings_found) + num(latest.notices_found) },
    deltas,
    history,
    topIssues: types.slice(0, 10).map(issueRow),
    allIssues: types.map(issueRow),
    pages: list,
    pagesTotal: s.pagesFound ?? list.length,
    topPagesByIssues,
    issueCategories: s.categories || [],
    indexability: s.indexability || null,
    httpStatus: s.httpStatus || null,
    domain: null,
    coreWebVitals: s.coreWebVitals || null,
    speedTests: s.psi || [],
    useCases: s.useCases || null,
    pageDistribution: s.pageDistribution || null,
    foundResources: s.foundResources || null,
    foundLinks: s.foundLinks || null,
    comparison: s.comparison || null,
    robots: s.robots || null,
    sitemap: s.sitemap || null,
    stoppedEarly: Boolean(s.stoppedEarly),
    capReached: Boolean(s.capReached),
    recheck,
    lastFailure,
  };
}

/**
 * GET /seo/audit/page, from our tables: the page drawer's fields under the
 * names it reads (url, status, title_len, canonical_url, xrobots, h1..h6,
 * img/css/js lists, outlinks, inlinks_list, broken_links ...).
 */
export function shapePage({ page, issues = [], run }) {
  const s = parseJson(run?.summary_json, {}) || {};
  const names = new Map((s.issueTypes || []).map((t) => [t.key, t]));
  const headings = parseJson(page.headings_json, {}) || {};
  const assets = parseJson(page.assets_json, {}) || {};
  const outlinks = parseJson(page.outlinks_json, []) || [];
  const facts = parseJson(page.facts_json, {}) || {};
  const asItem = (x) => (typeof x === 'string' ? { url: x, size: null } : { url: x.u || x.url || null, size: x.size ?? null, ...(x.alt !== undefined ? { alt: x.alt } : {}) });
  const img = (assets.img || []).map((x) => ({ url: x.u || x.url || null, alt: x.alt ?? null, size: x.size ?? null }));
  const css = (assets.css || []).map(asItem);
  const js = (assets.js || []).map(asItem);
  return {
    connected: true,
    status: 'complete',
    projectId: null,
    auditId: String(page.audit_run_id),
    pageId: String(page.audit_page_id),
    page: {
      id: Number(page.audit_page_id),
      url: page.url,
      status: page.http_status ?? null,
      depth: page.depth ?? null,
      in_sitemap: Boolean(page.in_sitemap),
      found_via: page.found_via || null,
      title: page.title || null,
      title_len: page.title ? String(page.title).length : null,
      title_count: page.title_count ?? null,
      description: page.description || null,
      description_len: page.description ? String(page.description).length : null,
      canonical_url: page.canonical_url || null,
      size: page.size_bytes ?? null,
      load_ms: page.load_ms ?? null,
      word_count: page.word_count ?? null,
      redirect_count: page.redirect_count ?? 0,
      redirect_url: page.final_url || null,
      redirect_chain: parseJson(page.redirect_chain_json, []) || [],
      redirect_loop: Boolean(page.redirect_loop),
      indexable: Boolean(page.indexable),
      noindex: Boolean(page.noindex),
      nofollow: Boolean(page.nofollow),
      blocked_robots: Boolean(page.blocked_robots),
      meta_robots: page.meta_robots || null,
      xrobots: page.x_robots || null,
      duplicate_content: page.duplicate_content == null ? null : Boolean(page.duplicate_content),
      lang: page.lang || null,
      hreflang: parseJson(page.hreflang_json, []) || [],
      viewport: facts.viewport ?? null,
      h1: headings.h1 || [], h2: headings.h2 || [], h3: headings.h3 || [], h4: headings.h4 || [], h5: headings.h5 || [], h6: headings.h6 || [],
      schema: page.schema_types ? String(page.schema_types).split(',').map((x) => x.trim()).filter(Boolean) : [],
      img,
      img_count: page.img_count ?? img.length,
      img_no_alt: page.img_no_alt ?? img.filter((x) => x.alt == null).length,
      img_size: page.img_size ?? null,
      css,
      css_count: page.css_count ?? css.length,
      css_size: page.css_size ?? null,
      js,
      js_count: page.js_count ?? js.length,
      js_size: page.js_size ?? null,
      total_links: num(page.links_internal) + num(page.links_external) + num(page.inlinks),
      outlinks_internal: page.links_internal ?? null,
      outlinks_external: page.links_external ?? null,
      outlinks_nofollow: page.links_nofollow ?? null,
      inlinks: page.inlinks ?? null,
      inlinks_follow: page.inlinks_follow ?? null,
      inlinks_nofollow: page.inlinks_nofollow ?? null,
      outlinks: outlinks.map((o) => ({ url: o.u, anchor: o.t || '', nofollow: Boolean(o.nf), external: Boolean(o.ext) })),
      inlinks_list: parseJson(page.inlinks_json, []) || [],
      broken_links: parseJson(page.broken_links_json, []) || [],
      speed: parseJson(page.psi_json, null),
      errors: page.errors_found ?? 0,
      warnings: page.warnings_found ?? 0,
      notices: page.notices_found ?? 0,
      fetch_error: page.fetch_error || null,
      fetched_at: iso(page.fetched_at),
    },
    issues: issues.map((i) => {
      const t = names.get(i.issue_key);
      return {
        slug: i.issue_key,
        name: t?.name || i.issue_key,
        severity: i.severity,
        count: 1,
        category: i.category,
        categoryName: t?.categoryName || null,
        description: i.detail_plain || null,
        fix: t?.fix || null,
        isNew: i.first_seen_run_id != null && String(i.first_seen_run_id) === String(page.audit_run_id),
      };
    }),
  };
}

/** One run in the site's audit history. */
export function runListRow(r) {
  return {
    auditRunId: String(r.audit_run_id),
    status: r.status,
    phase: r.phase || null,
    startedBy: r.started_by,
    queuedAt: iso(r.queued_at),
    startedAt: iso(r.started_at),
    finishedAt: iso(r.finished_at),
    score: r.score ?? null,
    scoreFormula: r.score_formula || null,
    pagesCrawled: r.pages_crawled ?? null,
    errors: r.errors_found ?? null,
    warnings: r.warnings_found ?? null,
    notices: r.notices_found ?? null,
    message: r.status === 'failed' ? (r.error_plain || 'The site audit could not be done.') : null,
  };
}

const RUN_COLUMNS = 'audit_run_id, status, phase, started_by, queued_at, started_at, finished_at, score, score_formula, pages_found, pages_crawled, errors_found, warnings_found, notices_found, error_plain';
const PAGE_COLUMNS = 'audit_page_id, audit_run_id, url, http_status, depth, load_ms, size_bytes, title, description, headings_json, word_count, indexable, noindex, blocked_robots, canonical_url, errors_found, warnings_found, notices_found, img_count, css_size, js_size, img_size, links_internal, links_external, inlinks, inlinks_follow, inlinks_nofollow, redirect_count, final_url';

/** The SQL reads and the one write (queueing a recheck), over a pool getter. */
export function createAuditSeoRepo(getPool) {
  return {
    async site(tenantId, siteId) {
      const pool = await getPool();
      const r = await pool.request()
        .input('tenantId', sql.UniqueIdentifier, tenantId)
        .input('siteId', sql.UniqueIdentifier, siteId)
        .query('SELECT TOP 1 site_id, tenant_id, domain, seo_addon_tier, seo_se_ranking_off_at FROM arion.site WHERE tenant_id = @tenantId AND site_id = @siteId');
      return r.recordset[0] || null;
    },
    /** This site's runs, newest first, with the summary of each finished run. */
    async runs(tenantId, siteId, limit = 60) {
      const pool = await getPool();
      const r = await pool.request()
        .input('tenantId', sql.UniqueIdentifier, tenantId)
        .input('siteId', sql.UniqueIdentifier, siteId)
        .input('limit', sql.Int, limit)
        .query(`SELECT TOP (@limit) ${RUN_COLUMNS}, summary_json
                FROM arion.seo_audit_run
                WHERE tenant_id = @tenantId AND site_id = @siteId
                ORDER BY audit_run_id DESC`);
      return r.recordset || [];
    },
    /** The latest finished run's pages, heaviest first, capped. */
    async pages(tenantId, siteId, runId, limit = PAGES_IN_ANSWER) {
      const pool = await getPool();
      const r = await pool.request()
        .input('tenantId', sql.UniqueIdentifier, tenantId)
        .input('siteId', sql.UniqueIdentifier, siteId)
        .input('runId', sql.BigInt, runId)
        .input('limit', sql.Int, limit)
        .query(`SELECT TOP (@limit) ${PAGE_COLUMNS}
                FROM arion.seo_audit_page
                WHERE audit_run_id = @runId AND tenant_id = @tenantId AND site_id = @siteId AND kind = N'page'
                  AND fetch_state <> N'queued'
                ORDER BY (ISNULL(errors_found, 0) * 2 + ISNULL(warnings_found, 0) + ISNULL(notices_found, 0) * 0.25) DESC, audit_page_id`);
      return r.recordset || [];
    },
    /** One page of this site (any of its runs), with its issues and its run's summary. */
    async page(tenantId, siteId, pageId) {
      const pool = await getPool();
      const p = await pool.request()
        .input('tenantId', sql.UniqueIdentifier, tenantId)
        .input('siteId', sql.UniqueIdentifier, siteId)
        .input('pageId', sql.BigInt, pageId)
        .query(`SELECT TOP 1 * FROM arion.seo_audit_page
                WHERE audit_page_id = @pageId AND tenant_id = @tenantId AND site_id = @siteId AND kind = N'page'`);
      const page = p.recordset[0];
      if (!page) return null;
      const [issues, run] = await Promise.all([
        pool.request().input('runId', sql.BigInt, page.audit_run_id).input('url', sql.NVarChar(1000), String(page.url).slice(0, 1000))
          .query(`SELECT issue_key, category, severity, http_status, detail_plain, first_seen_run_id
                  FROM arion.seo_audit_issue WHERE audit_run_id = @runId AND url = @url
                  ORDER BY CASE severity WHEN N'error' THEN 0 WHEN N'warning' THEN 1 ELSE 2 END, issue_key`),
        pool.request().input('runId', sql.BigInt, page.audit_run_id).query('SELECT audit_run_id, summary_json FROM arion.seo_audit_run WHERE audit_run_id = @runId'),
      ]);
      return { page, issues: issues.recordset || [], run: run.recordset[0] || null };
    },
    /** One run of this site with its issues (for comparing audits). */
    async run(tenantId, siteId, runId, issueLimit = 2000) {
      const pool = await getPool();
      const r = await pool.request()
        .input('tenantId', sql.UniqueIdentifier, tenantId)
        .input('siteId', sql.UniqueIdentifier, siteId)
        .input('runId', sql.BigInt, runId)
        .query(`SELECT ${RUN_COLUMNS}, summary_json FROM arion.seo_audit_run
                WHERE audit_run_id = @runId AND tenant_id = @tenantId AND site_id = @siteId`);
      const run = r.recordset[0];
      if (!run) return null;
      const i = await pool.request()
        .input('runId', sql.BigInt, runId)
        .input('limit', sql.Int, issueLimit)
        .query(`SELECT TOP (@limit) url, issue_key, category, severity, http_status, detail_plain, first_seen_run_id
                FROM arion.seo_audit_issue WHERE audit_run_id = @runId
                ORDER BY CASE severity WHEN N'error' THEN 0 WHEN N'warning' THEN 1 ELSE 2 END, issue_key, url`);
      return { run, issues: i.recordset || [] };
    },
    /**
     * Queue a by-hand recheck: none queued or running for the site, and no
     * by-hand run queued in the last RECHECK_GAP_MINUTES. One transaction.
     * @returns {Promise<{ outcome: 'queued'|'running'|'too_soon', auditRunId?: string, retryAt?: string }>}
     */
    async queueRecheck(tenantId, siteId, userId) {
      const pool = await getPool();
      const r = await pool.request()
        .input('tenantId', sql.UniqueIdentifier, tenantId)
        .input('siteId', sql.UniqueIdentifier, siteId)
        .input('userId', sql.UniqueIdentifier, userId)
        .input('gap', sql.Int, RECHECK_GAP_MINUTES)
        .query(`
          SET XACT_ABORT ON;
          BEGIN TRAN;
          DECLARE @open BIGINT = (SELECT TOP 1 audit_run_id FROM arion.seo_audit_run WITH (UPDLOCK, HOLDLOCK)
                                   WHERE site_id = @siteId AND status IN (N'queued', N'running') ORDER BY audit_run_id DESC);
          DECLARE @lastHand DATETIMEOFFSET = (SELECT MAX(queued_at) FROM arion.seo_audit_run
                                   WHERE site_id = @siteId AND started_by = N'by_hand');
          IF @open IS NOT NULL
            SELECT N'running' AS outcome, @open AS audit_run_id, CAST(NULL AS DATETIMEOFFSET) AS retry_at;
          ELSE IF @lastHand IS NOT NULL AND @lastHand > DATEADD(MINUTE, -@gap, SYSDATETIMEOFFSET())
            SELECT N'too_soon' AS outcome, CAST(NULL AS BIGINT) AS audit_run_id, DATEADD(MINUTE, @gap, @lastHand) AS retry_at;
          ELSE
          BEGIN
            INSERT INTO arion.seo_audit_run (tenant_id, site_id, status, started_by, started_by_user_id)
            VALUES (@tenantId, @siteId, N'queued', N'by_hand', @userId);
            SELECT N'queued' AS outcome, CAST(SCOPE_IDENTITY() AS BIGINT) AS audit_run_id, CAST(NULL AS DATETIMEOFFSET) AS retry_at;
          END
          COMMIT;`);
      const row = r.recordset[0];
      return { outcome: row.outcome, auditRunId: row.audit_run_id == null ? undefined : String(row.audit_run_id), retryAt: iso(row.retry_at) || undefined };
    },
  };
}

export default { shapeAudit, shapePage, runListRow, pageListRow, nextScheduled, createAuditSeoRepo, AUDIT_CADENCE_DAYS, RECHECK_GAP_MINUTES };
