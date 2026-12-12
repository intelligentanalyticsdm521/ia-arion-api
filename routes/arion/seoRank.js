// routes/arion/seoRank.js — the SEO rank routes on OUR tables (scope
// SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md sections 3 and 5.3; tables
// from migration 079, read by lib/seoOwn/rankRead.js).
//
//   GET /seo?siteId=                       the SEO landing numbers
//   GET /seo/rankings?siteId=&range=&provider=&device=
//   GET /seo/overview?siteId=&range=
//   GET /seo/keyword/:keywordId?siteId=&range=
//   GET /seo/competitors?siteId=
//   GET /seo/decay?siteId=
//   GET /seo/diagnostic?siteId=
//
// SAME SHAPE. Each answer is built by the same parser from the same engine
// blocks the SE Ranking reads parsed (lib/seoOwn/rankRead.js positionsToBlocks),
// so the Portal pages read the fields they always read. Every answer from here
// carries dataSource: 'ours'.
//
// SIDE BY SIDE (the month the two run together): a site our own checks have
// read (arion.seo_position, its own rows with source 'feed'; for /competitors,
// an active arion.seo_competitor row and a competitor reading from our checks)
// is answered here, the moved history and our checks as one series. A site
// with only the moved history (copied once, while SE Ranking keeps reading
// the site), or none, or a request with ?source=se_ranking, passes on (next)
// to the SE Ranking reads in routes/arion.js, unchanged. A site switched off SE
// Ranking (arion.site.seo_se_ranking_off_at, migration 085) is answered here
// always, even before a reading of ours, and never passes on. Nothing here
// calls SE Ranking or a paid data provider, and nothing here writes.
//
// Mounted in routes/arion.js after router.use('/seo', requireSeoAddon()), so
// every path keeps its catalog key (middleware/requireSeoAddon.js
// SEO_ROUTE_FEATURES: /rankings and /decay arion_seo_rankings, /keyword
// arion_seo_keywords, /competitors arion_seo_competitors, the rest
// arion_seo_overview), and before the SE Ranking handlers for the same paths.
//
// SCOPE: the site is looked up by req.tenant.tenantId (the resolved business)
// and the siteId; every read after that names both.
//
// buildSeoRankRouter(deps) takes its pool, site lookup and readers as
// arguments so test/seo-rank-routes.test.mjs runs the real routes over HTTP
// with a fake pool; routes/arion.js builds it with the real ones.

import { Router } from 'express';
import sql from 'mssql';
import { getServicesPool } from '../../db/servicesPool.js';
import { parsePositions, computeAggregateStats, resolveRange, computeDecayingKeywords } from '../../lib/serankingParse.js';
import {
  hasOwnRankRows, hasOwnCompetitors, readActiveKeywords, readOwnBlocks,
  readCompetitorList, readRankRowsShared, sharedRankRowsCache, analyseCompetitors, competitorUrl,
} from '../../lib/seoOwn/rankRead.js';
import { buildDistributionSeries, toMoverRow } from '../../lib/seoOwn/rankShape.js';
import { aiEnginesForRung } from '../../lib/seoOwn/engines.js';
import { competitorLimitFor } from '../../lib/seoOwn/limits.js';
import { isSwitchedOff } from '../../lib/seoOwn/switchOff.js';

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad = (res, status, code, message) => res.status(status).json({ error: { code, message, status } });
const DAY_MS = 86400000;
const ymd = (d) => d.toISOString().slice(0, 10);

async function defaultLoadSite(pool, tenantId, siteId) {
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .query('SELECT * FROM arion.site WHERE tenant_id = @tenantId AND site_id = @siteId');
  return r.recordset?.[0] || null;
}

async function defaultReadAiCards(pool, args) {
  const { readAiEngineCards } = await import('../../lib/seoOwn/aiEngineCards.js');
  return readAiEngineCards(pool, args);
}

async function defaultReadLinkStrength(pool, site, competitors) {
  const { withLinkStrength } = await import('../../lib/seoLinks/read.js');
  return withLinkStrength(pool, site, competitors);
}

async function defaultReadOwnLinks(pool, args) {
  const { readOwnLinkSnapshot } = await import('../../lib/seoOwn/linkSnapshot.js');
  return readOwnLinkSnapshot(pool, args);
}

/** The latest finished crawl of ours (score, counts), or null. */
async function readLatestAudit(pool, tenantId, siteId) {
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .query(`
      SELECT TOP 1 score, pages_crawled, errors_found, warnings_found, notices_found, finished_at
        FROM arion.seo_audit_run
       WHERE tenant_id = @tenantId AND site_id = @siteId AND status = N'finished'
       ORDER BY finished_at DESC, audit_run_id DESC`);
  return r.recordset?.[0] || null;
}

/** Counts behind the diagnostic answer. */
async function readOwnCounts(pool, tenantId, siteId, since) {
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('since', sql.Date, since)
    .query(`
      SELECT
        keywords_active = (SELECT COUNT(*) FROM arion.seo_keyword WHERE tenant_id = @tenantId AND site_id = @siteId AND status = N'active'),
        keywords_all = (SELECT COUNT(*) FROM arion.seo_keyword WHERE tenant_id = @tenantId AND site_id = @siteId),
        competitors_active = (SELECT COUNT(*) FROM arion.seo_competitor WHERE tenant_id = @tenantId AND site_id = @siteId AND status = N'active');
      SELECT source, readings = COUNT(*), own_readings = SUM(CASE WHEN competitor_domain IS NULL THEN 1 ELSE 0 END),
             first_day = MIN(checked_for), last_day = MAX(checked_for),
             recent = SUM(CASE WHEN checked_for >= @since THEN 1 ELSE 0 END)
        FROM arion.seo_position
       WHERE tenant_id = @tenantId AND site_id = @siteId
       GROUP BY source;`);
  const sets = r.recordsets || [r.recordset || []];
  return { totals: sets[0]?.[0] || {}, bySource: sets[1] || [] };
}

export function buildSeoRankRouter({
  getPool = getServicesPool,
  loadSite = defaultLoadSite,
  readAiCards = defaultReadAiCards,
  readOwnLinks = defaultReadOwnLinks,
  readLinkStrength = defaultReadLinkStrength,
  now = () => new Date(),
  env = process.env,
  // Competitors shares its 30-day read with Market Monitor (lib/seoOwn/rankRead.js createRankRowsCache).
  rowsCache = sharedRankRowsCache,
  // routes/arion.js passes its toSiteSummary, the site summary GET /seo has always carried.
  toSiteSummary = (row) => ({ siteId: row.site_id, tenantId: row.tenant_id, primaryDomain: row.domain || null, seoAddonTier: row.seo_addon_tier || null }),
} = {}) {
  const router = Router();

  /**
   * The site of a request when our tables answer it; null when the request
   * passes on to the SE Ranking reads (already sent: an error answer).
   * @returns {Promise<{ pool, tenantId, siteId, site } | 'next' | null>}
   */
  async function ours(req, res, { want = 'rank' } = {}) {
    const wantsOld = String(req.query.source || '').toLowerCase() === 'se_ranking';
    const tenantId = req.tenant?.tenantId;
    const siteId = String(req.query.siteId || '');
    if (wantsOld && (!tenantId || !GUID_RE.test(siteId))) return 'next';
    if (!siteId) { bad(res, 400, 'MISSING_PARAM', 'siteId required'); return null; }
    if (!tenantId || !GUID_RE.test(siteId)) return 'next'; // the old handler answers these as it always did
    const pool = await getPool();
    const site = await loadSite(pool, tenantId, siteId);
    if (!site) { bad(res, 404, 'NOT_FOUND', 'Site not found'); return null; }
    // SWITCHED OFF (migration 085, scripts/_seo_switch_off_site.mjs --apply):
    // the site is answered from our tables only, ?source=se_ranking included,
    // and never passes on to the SE Ranking reads again.
    if (isSwitchedOff(site)) return { pool, tenantId, siteId, site };
    if (wantsOld) return 'next';
    const has = want === 'competitors'
      ? await hasOwnCompetitors(pool, { tenantId, siteId })
      : await hasOwnRankRows(pool, { tenantId, siteId });
    if (!has) return 'next';
    return { pool, tenantId, siteId, site };
  }

  const fail = (res, where, err) => {
    console.error(`[arion/seo${where}] (our tables)`, err);
    return bad(res, 500, 'INTERNAL_ERROR', err.message);
  };

  async function blocksFor(ctx, range, keywords) {
    const [cur, prior] = await Promise.all([
      readOwnBlocks(ctx.pool, { tenantId: ctx.tenantId, siteId: ctx.siteId, start: range.current.start, end: range.current.end, keywords }),
      readOwnBlocks(ctx.pool, { tenantId: ctx.tenantId, siteId: ctx.siteId, start: range.prior.start, end: range.prior.end, keywords }),
    ]);
    return { cur, prior };
  }

  // --- GET /seo ---
  router.get('/seo', async (req, res, next) => {
    try {
      const ctx = await ours(req, res);
      if (ctx === 'next') return next();
      if (!ctx) return undefined;
      const { pool, tenantId, siteId, site } = ctx;
      // Without an add-on the old handler answers the upsell payload.
      if (!site.seo_addon_tier) return next();

      const range = resolveRange('30d', now());
      const keywords = await readActiveKeywords(pool, { tenantId, siteId });
      const cur = await readOwnBlocks(pool, { tenantId, siteId, start: range.current.start, end: range.current.end, keywords });
      const keywordsNormalized = parsePositions(cur.blocks, { rangeStart: range.current.start, rangeEnd: range.current.end, engineMetaById: cur.engineMetaById });
      const stats = computeAggregateStats(keywordsNormalized);
      const competitorRows = await readCompetitorList(pool, { tenantId, siteId });
      const audit = await readLatestAudit(pool, tenantId, siteId);

      const snapshot = {
        visibilityScore: stats.visibilityScore,
        auditScore: audit?.score ?? null,
        trackedKeywords: keywords.length,
        trackedCompetitors: competitorRows.length,
        trackedModels: aiEnginesForRung(site.seo_addon_tier).length,
        criticalIssues: audit ? Number(audit.errors_found ?? 0) : null,
        warningIssues: audit ? Number(audit.warnings_found ?? 0) : null,
      };
      try {
        snapshot.ownLinks = await readOwnLinks(pool, { siteId, site });
        snapshot.ourLinkStrength = snapshot.ownLinks?.linkStrength ?? null;
      } catch (e) {
        console.warn('[arion/seo] own link snapshot failed:', e.message);
        snapshot.ownLinksError = 'The link check could not be read just now.';
      }
      snapshot.avgPosition = stats.avgPosition;
      snapshot.searchVisibility = stats.visibilityScore;
      snapshot.top10Count = stats.top10Count;
      snapshot.trafficForecast = stats.trafficForecast;
      if (audit) {
        snapshot.issuesFound = Number(audit.errors_found || 0) + Number(audit.warnings_found || 0);
        snapshot.pagesCrawled = audit.pages_crawled ?? null;
      }

      const aggregatedRankings = keywordsNormalized.map((k) => ({
        keywordId: k.keywordId,
        keyword: k.keyword,
        position: k.currentPosition,
        change: k.positionChange,
        volume: k.searchVolume,
        difficulty: k.difficulty,
        serp_features: [],
        url: k.url ?? null,
        engines: k.perEngine.map((e) => e.engineId),
      }));
      const opportunities = aggregatedRankings
        .filter((k) => typeof k.position === 'number' && k.position >= 11 && k.position <= 20)
        .sort((a, b) => (b.volume || 0) - (a.volume || 0))
        .map((k) => ({
          keyword: k.keyword,
          position: k.position,
          volume: k.volume,
          difficulty: k.difficulty,
          estimatedMonthlyClicks: Math.round((k.volume || 0) * 0.28),
        }));
      const competitors = competitorRows.map((c) => ({
        id: c.seo_competitor_id == null ? null : Number(c.seo_competitor_id),
        name: c.display_name || c.domain,
        url: competitorUrl(c.domain),
      }));

      return res.json({
        site: toSiteSummary(site),
        connected: true,
        integration: null,
        package: { code: site.seo_addon_tier || null, label: null, keywordLimit: null, competitorLimit: null, modelLimit: null, groupLimit: null, aiEnabled: false, dataApiEnabled: false },
        snapshot,
        breakdowns: { rankings: aggregatedRankings, competitors, opportunities },
        dataSource: 'ours',
      });
    } catch (err) {
      return fail(res, '', err);
    }
  });

  // --- GET /seo/rankings ---
  router.get('/seo/rankings', async (req, res, next) => {
    try {
      const ctx = await ours(req, res);
      if (ctx === 'next') return next();
      if (!ctx) return undefined;
      const rangeCode = (req.query.range || '30d').toString().toLowerCase();
      const providerFilter = (req.query.provider || 'all').toString().toLowerCase();
      const deviceFilter = (req.query.device || 'all').toString().toLowerCase();
      const range = resolveRange(rangeCode, now());
      const keywords = await readActiveKeywords(ctx.pool, ctx);
      const { cur, prior } = await blocksFor(ctx, range, keywords);
      const engineIds = cur.engineIds;
      const engineMetaById = { ...prior.engineMetaById, ...cur.engineMetaById };

      const engineFilter = new Set();
      for (const id of engineIds) {
        const meta = engineMetaById[id];
        const matchesProvider = providerFilter === 'all' || (meta?.name && meta.name.toLowerCase().includes(providerFilter));
        const matchesDevice = deviceFilter === 'all' || (meta?.device && meta.device.toLowerCase() === deviceFilter);
        if (matchesProvider && matchesDevice) engineFilter.add(id);
      }
      const effectiveFilter = engineFilter.size ? engineFilter : null;

      const kws = parsePositions(cur.blocks, { rangeStart: range.current.start, rangeEnd: range.current.end, engineFilter: effectiveFilter, engineMetaById })
        .sort((a, b) => (a.currentPosition ?? 9999) - (b.currentPosition ?? 9999));
      const priorKeywords = parsePositions(prior.blocks, { rangeStart: range.prior.start, rangeEnd: range.prior.end, engineFilter: effectiveFilter, engineMetaById });
      const stats = computeAggregateStats(kws);
      const priorStats = computeAggregateStats(priorKeywords);
      const delta = (c, p) => (c == null || p == null ? null : Math.round((c - p) * 10) / 10);
      const filteredCurBlocks = effectiveFilter ? cur.blocks.filter((b) => effectiveFilter.has(String(b.site_engine_id))) : cur.blocks;

      return res.json({
        connected: true,
        projectId: ctx.site.se_ranking_project_id ?? null,
        range: { code: rangeCode, label: range.label, current: range.current, prior: range.prior, days: range.days },
        filters: { provider: providerFilter, device: deviceFilter },
        engines: {
          metadata: Object.values(cur.engineMetaById),
          availableIds: engineIds,
          filteredIds: Array.from(effectiveFilter || engineIds),
        },
        stats: {
          current: stats,
          prior: priorStats,
          delta: {
            avgPosition: delta(stats.avgPosition, priorStats.avgPosition),
            visibilityScore: delta(stats.visibilityScore, priorStats.visibilityScore),
            top10Count: delta(stats.top10Count, priorStats.top10Count),
            trafficForecast: delta(stats.trafficForecast, priorStats.trafficForecast),
            totalKeywords: delta(stats.totalKeywords, priorStats.totalKeywords),
            rankingKeywords: delta(stats.rankingKeywords, priorStats.rankingKeywords),
          },
        },
        keywords: kws,
        distributionSeries: buildDistributionSeries(filteredCurBlocks, range.current.start, range.current.end),
        upstreamError: null,
        dataSource: 'ours',
      });
    } catch (err) {
      return fail(res, '/rankings', err);
    }
  });

  // --- GET /seo/overview ---
  router.get('/seo/overview', async (req, res, next) => {
    try {
      const ctx = await ours(req, res);
      if (ctx === 'next') return next();
      if (!ctx) return undefined;
      const rangeCode = (req.query.range || '30d').toString().toLowerCase();
      const range = resolveRange(rangeCode, now());
      const keywords = await readActiveKeywords(ctx.pool, ctx);
      const { cur, prior } = await blocksFor(ctx, range, keywords);
      const engineIds = cur.engineIds;
      const engineMetaById = { ...prior.engineMetaById, ...cur.engineMetaById };
      const opts = (r, filter) => ({ rangeStart: r.start, rangeEnd: r.end, engineFilter: filter, engineMetaById });

      const curKeywords = parsePositions(cur.blocks, opts(range.current));
      const priorKeywords = parsePositions(prior.blocks, opts(range.prior));
      const stats = computeAggregateStats(curKeywords);
      const priorStats = computeAggregateStats(priorKeywords);

      const standardCards = engineIds.map((engineId) => {
        const meta = engineMetaById[engineId];
        const filter = new Set([engineId]);
        const c = computeAggregateStats(parsePositions(cur.blocks, opts(range.current, filter)));
        const p = computeAggregateStats(parsePositions(prior.blocks, opts(range.prior, filter)));
        return {
          engineId,
          name: meta?.name || engineId,
          label: meta?.label || engineId,
          longLabel: meta?.longLabel || meta?.label || engineId,
          type: meta?.type || null,
          device: meta?.device || null,
          region: meta?.region || null,
          lang: meta?.lang || null,
          current: c,
          prior: p,
          avgPositionDelta: c.avgPosition != null && p.avgPosition != null ? Math.round((p.avgPosition - c.avgPosition) * 10) / 10 : null,
          visibilityDelta: c.visibilityScore - p.visibilityScore,
          top10Delta: c.top10Count - p.top10Count,
        };
      });

      const aiCards = [];
      let aiCardsError = null;
      try {
        aiCards.push(...await readAiCards(ctx.pool, { siteId: ctx.siteId, rung: ctx.site.seo_addon_tier || null, range }));
      } catch (e) {
        console.warn('[arion/seo/overview] AI engine cards (our tables) failed:', e.message);
        aiCardsError = 'The AI search numbers could not be read just now. Reload the page to try again.';
      }

      const sortedByChange = [...curKeywords].sort((a, b) => Number(b.positionChange || 0) - Number(a.positionChange || 0));
      const topJumped = sortedByChange.slice(0, 10).filter((k) => k.positionChange > 0).map(toMoverRow);
      const topDropped = [...sortedByChange].reverse().slice(0, 10).filter((k) => k.positionChange < 0).map(toMoverRow);

      return res.json({
        connected: true,
        projectId: ctx.site.se_ranking_project_id ?? null,
        range: { code: rangeCode, label: range.label, current: range.current, prior: range.prior, days: range.days },
        engines: { metadata: Object.values(cur.engineMetaById), availableIds: engineIds },
        heroCards: { providers: standardCards, standard: standardCards, ai: aiCards, aiError: aiCardsError },
        stats: {
          current: stats,
          prior: priorStats,
          delta: {
            avgPosition: stats.avgPosition != null && priorStats.avgPosition != null ? Math.round((priorStats.avgPosition - stats.avgPosition) * 10) / 10 : null,
            visibilityScore: Math.round((stats.visibilityScore - priorStats.visibilityScore) * 10) / 10,
            top10Count: stats.top10Count - priorStats.top10Count,
            trafficForecast: stats.trafficForecast - priorStats.trafficForecast,
            totalKeywords: stats.totalKeywords - priorStats.totalKeywords,
            rankingKeywords: stats.rankingKeywords - priorStats.rankingKeywords,
          },
        },
        movers: { jumped: topJumped, dropped: topDropped, unchanged: stats.movers.unchanged },
        distributionSeries: buildDistributionSeries(cur.blocks, range.current.start, range.current.end),
        dataSource: 'ours',
      });
    } catch (err) {
      return fail(res, '/overview', err);
    }
  });

  // --- GET /seo/keyword/:keywordId ---
  router.get('/seo/keyword/:keywordId', async (req, res, next) => {
    try {
      const keywordId = String(req.params.keywordId || '');
      const ctx = await ours(req, res);
      if (ctx === 'next') return next();
      if (!ctx) return undefined;
      const rangeCode = (req.query.range || '90d').toString().toLowerCase();
      const range = resolveRange(rangeCode, now());
      const keywords = await readActiveKeywords(ctx.pool, ctx);
      const cur = await readOwnBlocks(ctx.pool, { tenantId: ctx.tenantId, siteId: ctx.siteId, start: range.current.start, end: range.current.end, keywords });
      const record = parsePositions(cur.blocks, { rangeStart: range.current.start, rangeEnd: range.current.end, engineMetaById: cur.engineMetaById })
        .find((k) => String(k.keywordId) === keywordId);
      if (!record) return bad(res, 404, 'NOT_FOUND', 'Keyword not in project');
      return res.json({
        connected: true,
        projectId: ctx.site.se_ranking_project_id ?? null,
        range: { code: rangeCode, label: range.label, current: range.current, days: range.days },
        keyword: record,
        dataSource: 'ours',
      });
    } catch (err) {
      return fail(res, '/keyword', err);
    }
  });

  // --- GET /seo/competitors ---
  router.get('/seo/competitors', async (req, res, next) => {
    try {
      const ctx = await ours(req, res, { want: 'competitors' });
      if (ctx === 'next') return next();
      if (!ctx) return undefined;
      const start = ymd(new Date(now().getTime() - 30 * DAY_MS));
      const [competitors, keywords, rows] = await Promise.all([
        readCompetitorList(ctx.pool, ctx),
        readActiveKeywords(ctx.pool, ctx),
        readRankRowsShared(ctx.pool, { tenantId: ctx.tenantId, siteId: ctx.siteId, start }, rowsCache),
      ]);
      const a = analyseCompetitors({ rows, competitors, keywords });
      // Link strength is ours (lib/seoLinks: the link checks); a dash until a check reads the website.
      let links = { competitors: a.competitors, ourLinkStrength: null, linkStrengthLabel: 'Link strength (ours)', linkStrengthFormula: null };
      try {
        links = await readLinkStrength(ctx.pool, ctx.site, a.competitors);
      } catch (e) {
        console.warn('[arion/seo/competitors] link strength read failed (our tables):', e.message);
      }
      return res.json({
        connected: true,
        projectId: ctx.site.se_ranking_project_id ?? null,
        competitors: links.competitors,
        competitorLimit: competitorLimitFor(ctx.site.seo_addon_tier),
        contentGap: a.contentGap,
        shareOfTop10: a.shareOfTop10,
        ourLinkStrength: links.ourLinkStrength,
        linkStrengthLabel: links.linkStrengthLabel,
        linkStrengthFormula: links.linkStrengthFormula,
        windowDays: 30,
        dataSource: 'ours',
      });
    } catch (err) {
      return fail(res, '/competitors', err);
    }
  });

  // --- GET /seo/decay ---
  router.get('/seo/decay', async (req, res, next) => {
    try {
      const ctx = await ours(req, res);
      if (ctx === 'next') return next();
      if (!ctx) return undefined;
      const today = now();
      const monthAgo = new Date(today.getTime() - 30 * DAY_MS);
      const twoMonthsAgo = new Date(monthAgo.getTime() - 30 * DAY_MS);
      const keywords = await readActiveKeywords(ctx.pool, ctx);
      const [cur, prior] = await Promise.all([
        readOwnBlocks(ctx.pool, { tenantId: ctx.tenantId, siteId: ctx.siteId, start: ymd(monthAgo), end: ymd(today), keywords }),
        readOwnBlocks(ctx.pool, { tenantId: ctx.tenantId, siteId: ctx.siteId, start: ymd(twoMonthsAgo), end: ymd(monthAgo), keywords }),
      ]);
      const metaById = {};
      for (const b of [...cur.blocks, ...prior.blocks]) {
        for (const k of b.keywords) {
          if (!metaById[k.id]) metaById[k.id] = { keyword: k.name, volume: Number(k.volume || 0) };
        }
      }
      return res.json({ connected: true, decaying: computeDecayingKeywords(cur.blocks, prior.blocks, metaById), dataSource: 'ours' });
    } catch (err) {
      return fail(res, '/decay', err);
    }
  });

  // --- GET /seo/diagnostic ---
  // What our tables hold for the site, in the row shape the diagnostic panel
  // prints (label, ok, count, sample). ?source=se_ranking runs the SE Ranking
  // probes as before.
  router.get('/seo/diagnostic', async (req, res, next) => {
    try {
      const ctx = await ours(req, res);
      if (ctx === 'next') return next();
      if (!ctx) return undefined;
      const since = ymd(new Date(now().getTime() - 30 * DAY_MS));
      const counts = await readOwnCounts(ctx.pool, ctx.tenantId, ctx.siteId, since);
      const row = (label, count, sample) => ({ label, url: null, keyConfigured: true, ok: true, httpStatus: 200, errorText: null, dataType: 'array', count, sample });
      const results = {
        ourKeywords: row('Tracked keywords (our tables)', Number(counts.totals.keywords_active || 0), { active: Number(counts.totals.keywords_active || 0), all: Number(counts.totals.keywords_all || 0) }),
        ourCompetitors: row('Watched competitors (our tables)', Number(counts.totals.competitors_active || 0), null),
      };
      for (const s of counts.bySource) {
        const key = s.source === 'feed' ? 'ourChecks' : 'movedHistory';
        const label = s.source === 'feed' ? 'Our own rank checks' : 'History moved from the old rank tracker';
        results[key] = row(label, Number(s.readings || 0), {
          ownReadings: Number(s.own_readings || 0),
          firstDay: s.first_day ? new Date(s.first_day).toISOString().slice(0, 10) : null,
          lastDay: s.last_day ? new Date(s.last_day).toISOString().slice(0, 10) : null,
          last30Days: Number(s.recent || 0),
        });
      }
      const has = (names) => names.some((n) => String(env[n] || '').trim());
      return res.json({
        site: {
          siteId: ctx.site.site_id,
          domain: ctx.site.domain,
          seRankingProjectId: ctx.site.se_ranking_project_id ?? null,
          seRankingAuditId: ctx.site.se_ranking_audit_id || null,
          seoAddonTier: ctx.site.seo_addon_tier,
        },
        env: {
          SERANKING_API_SYSTEM_KEY: has(['SERANKING_API_SYSTEM_KEY', 'SE-RANKING-API-KEY', 'SE_RANKING_API_KEY']) ? 'set' : 'MISSING',
          SERANKING_DATA_API_KEY: has(['SERANKING_DATA_API_KEY', 'SE-RANKING-DATA-API-KEY', 'SE_RANKING_DATA_API_KEY']) ? 'set' : 'MISSING',
          base: 'our tables',
          rankChecksConfigured: has(['DATAFORSEO_LOGIN']),
        },
        results,
        dataSource: 'ours',
      });
    } catch (err) {
      return fail(res, '/diagnostic', err);
    }
  });

  return router;
}
