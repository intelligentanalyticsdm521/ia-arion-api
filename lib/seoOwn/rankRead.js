// lib/seoOwn/rankRead.js — the rank readings in OUR tables (arion.seo_keyword,
// arion.seo_competitor, arion.seo_position; migration 079), read in the shape
// the SEO rank routes have always parsed (scope
// SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md sections 3 and 5.3).
//
// THE SHAPE. The routes built their answers from SE Ranking's /positions
// response: engine blocks, each with its keywords and each keyword's daily
// readings ({ date, pos, change }, pos 0 = not in the results) and landing
// pages. positionsToBlocks() builds those same blocks from our rows, so the
// same parser (lib/serankingParse.js parsePositions / computeAggregateStats)
// makes the same response, and the Portal pages read what they always read.
//
// ONE SERIES. A keyword's readings on an engine are one series whatever their
// source: the twelve months moved from SE Ranking (source 'se_ranking_history',
// scripts/_map_seranking_history.mjs) and our own checks (source 'feed') are
// grouped by seo_keyword_id + engine (+ place), never by source. Two readings
// for the same day (the day the two overlap) keep the one checked last.
//
// ENGINES are ours (google_desktop, google_mobile, bing_desktop, bing_mobile,
// and google_local for a keyword checked in a place); a block's
// site_engine_id is the engine key, or "engine@place" for a place-scoped
// reading, so a filter by provider and device reads our labels.
//
// SCOPE: every read is by tenant_id AND site_id, both from the caller's
// resolved business and the site it owns (the route checks the site first).
//
// WHEN A SITE MOVES: when our own checks have read it (a reading with source
// 'feed'). The moved history alone never moves a site: it is copied once (the
// "before" line) while SE Ranking keeps reading the site every day, so a site
// moved on history alone would freeze on the day of the copy. Until the first
// check of ours, every caller keeps its old path and SE Ranking's fresh numbers.
//
// BEFORE MIGRATION 079: the "does the site have rows" checks name the table
// only when it exists, so a database without it reads as "no rows" and every
// caller keeps its old path.

import sql from 'mssql';
import { ctrWeight } from '../serankingParse.js';

const ymd = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : (d ? String(d).slice(0, 10) : null));
const num = (v) => (v == null || v === '' ? null : Number(v));

/** Our engine keys and how a page labels them. */
export const OUR_RANK_ENGINES = Object.freeze({
  google_desktop: { name: 'Google', label: 'Google Desktop', type: 'google', device: 'desktop' },
  google_mobile: { name: 'Google', label: 'Google Mobile', type: 'google_mobile', device: 'mobile' },
  bing_desktop: { name: 'Bing', label: 'Bing', type: 'bing', device: 'desktop' },
  bing_mobile: { name: 'Bing', label: 'Bing Mobile', type: 'bing_mobile', device: 'mobile' },
  google_local: { name: 'Google', label: 'Google Local', type: 'google_local', device: 'desktop' },
});

/** The block id for an engine at a place: the engine key, or "engine@place". */
export function engineBlockId(engine, placeKey) {
  const p = String(placeKey || '').trim();
  return p ? `${engine}@${p}` : String(engine);
}

/** Engine metadata in the shape loadEngineMetaForProject answered (routes/arion.js). */
export function ourEngineMeta(blockId) {
  const [engine, ...rest] = String(blockId).split('@');
  const place = rest.join('@') || null;
  const e = OUR_RANK_ENGINES[engine] || { name: engine, label: engine, type: engine, device: null };
  return {
    id: String(blockId),
    name: e.name,
    catalogName: e.label,
    type: e.type,
    device: e.device,
    region: place,
    city: null,
    lang: null,
    isAi: false,
    label: e.label,
    longLabel: place ? `${e.label} · ${place}` : e.label,
    canonical: false,
    source: 'ours',
  };
}

/**
 * Our reading rows -> SE Ranking-shaped engine blocks. Pure; exported for tests.
 *
 * @param {Array<{ seo_keyword_id, keyword, engine, place_key, checked_for, checked_at, position, landing_url, volume, cpc, competition }>} rows
 * @param {Array<{ seo_keyword_id, keyword }>} [keywords] the site's active keywords: each is listed on every engine
 *        block, with no readings where it has none (SE Ranking listed every project keyword the same way)
 * @returns {{ blocks: Array, engineIds: string[], engineMetaById: Object }}
 */
export function positionsToBlocks(rows, keywords = []) {
  // (blockId -> keywordId -> { kw, days: Map(date -> row) })
  const byEngine = new Map();
  const names = new Map();
  for (const k of keywords || []) names.set(String(k.seo_keyword_id), String(k.keyword || ''));
  for (const r of rows || []) {
    const kwId = String(r.seo_keyword_id ?? '');
    const date = ymd(r.checked_for);
    if (!kwId || !date || !r.engine) continue;
    if (!names.has(kwId) && r.keyword != null) names.set(kwId, String(r.keyword));
    const blockId = engineBlockId(r.engine, r.place_key);
    if (!byEngine.has(blockId)) byEngine.set(blockId, new Map());
    const kws = byEngine.get(blockId);
    if (!kws.has(kwId)) kws.set(kwId, new Map());
    const days = kws.get(kwId);
    const prev = days.get(date);
    // One reading per day: the one checked last (the overlap day of the two sources).
    if (!prev || new Date(r.checked_at || 0).getTime() >= new Date(prev.checked_at || 0).getTime()) days.set(date, r);
  }
  const engineIds = [...byEngine.keys()].sort();
  const blocks = engineIds.map((blockId) => {
    const kws = byEngine.get(blockId);
    for (const k of keywords || []) {
      const id = String(k.seo_keyword_id);
      if (!kws.has(id)) kws.set(id, new Map());
    }
    const out = [];
    for (const [kwId, days] of kws) {
      const series = [...days.entries()].sort((a, b) => a[0].localeCompare(b[0]));
      let volume = null; let cpc = null; let competition = null;
      const landing = [];
      let prevPos = null;
      const positions = series.map(([date, r]) => {
        const pos = r.position == null ? 0 : Number(r.position) || 0;
        const change = prevPos > 0 && pos > 0 ? prevPos - pos : 0;
        prevPos = pos;
        if (r.volume != null) volume = Number(r.volume);
        if (r.cpc != null) cpc = Number(r.cpc);
        if (r.competition != null) competition = Number(r.competition);
        if (r.landing_url) landing.push({ url: String(r.landing_url), date });
        return { date, pos, change };
      });
      out.push({
        id: kwId,
        name: names.get(kwId) || '',
        volume: volume ?? 0,
        cpc: cpc ?? 0,
        competition: competition ?? 0,
        positions,
        landing_pages: landing,
      });
    }
    return { site_engine_id: blockId, keywords: out };
  });
  const engineMetaById = {};
  for (const id of engineIds) engineMetaById[id] = ourEngineMeta(id);
  return { blocks, engineIds, engineMetaById };
}

/** A competitor's address as a link: https:// before a bare domain; null for none. */
export function competitorUrl(domain) {
  const d = String(domain || '').trim();
  if (!d) return null;
  return /^https?:\/\//i.test(d) ? d : `https://${d}`;
}

/** A request with the business and site bound. */
function req(pool, tenantId, siteId) {
  return pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId);
}

/**
 * Have our own checks read the site (a reading of its own with source
 * 'feed')? The moved history alone does not count (see WHEN A SITE MOVES).
 */
export async function hasOwnRankRows(pool, { tenantId, siteId }) {
  const r = await req(pool, tenantId, siteId).query(`
    IF OBJECT_ID(N'arion.seo_position', N'U') IS NOT NULL
      SELECT TOP 1 1 AS has_rows FROM arion.seo_position
       WHERE tenant_id = @tenantId AND site_id = @siteId AND competitor_domain IS NULL
         AND source = N'feed'`);
  return (r.recordset || []).length > 0;
}

/**
 * Do our own checks read the site's competitors: an active competitor in our
 * tables and a competitor reading from our checks (source 'feed')? The
 * competitors and readings the history copy wrote do not count.
 */
export async function hasOwnCompetitors(pool, { tenantId, siteId }) {
  const r = await req(pool, tenantId, siteId).query(`
    IF OBJECT_ID(N'arion.seo_competitor', N'U') IS NOT NULL AND OBJECT_ID(N'arion.seo_position', N'U') IS NOT NULL
      SELECT TOP 1 1 AS has_rows FROM arion.seo_competitor c
       WHERE c.tenant_id = @tenantId AND c.site_id = @siteId AND c.status = N'active'
         AND EXISTS (SELECT 1 FROM arion.seo_position p
                      WHERE p.tenant_id = @tenantId AND p.site_id = @siteId
                        AND p.competitor_domain IS NOT NULL AND p.source = N'feed')`);
  return (r.recordset || []).length > 0;
}

/** The site's active keywords. */
export async function readActiveKeywords(pool, { tenantId, siteId }) {
  const r = await req(pool, tenantId, siteId).query(`
    SELECT seo_keyword_id, keyword FROM arion.seo_keyword
     WHERE tenant_id = @tenantId AND site_id = @siteId AND status = N'active'`);
  return r.recordset || [];
}

/**
 * The site's own readings from `start` to `end` (inclusive days), as blocks.
 * Active keywords only: a keyword the site no longer tracks is not listed, as
 * SE Ranking did not list a keyword taken out of the project.
 * @returns {Promise<{ blocks, engineIds, engineMetaById }>}
 */
export async function readOwnBlocks(pool, { tenantId, siteId, start, end, keywords = null }) {
  const r = await req(pool, tenantId, siteId)
    .input('start', sql.Date, start)
    .input('end', sql.Date, end)
    .query(`
      SELECT p.seo_keyword_id, k.keyword, p.engine, p.place_key, p.checked_for, p.checked_at,
             p.position, p.landing_url, p.volume, p.cpc, p.competition
        FROM arion.seo_position p
        JOIN arion.seo_keyword k
          ON k.seo_keyword_id = p.seo_keyword_id AND k.site_id = p.site_id AND k.tenant_id = p.tenant_id
       WHERE p.tenant_id = @tenantId AND p.site_id = @siteId
         AND k.status = N'active'
         AND p.competitor_domain IS NULL
         AND p.checked_for >= @start AND p.checked_for <= @end`);
  const active = keywords || await readActiveKeywords(pool, { tenantId, siteId });
  return positionsToBlocks(r.recordset || [], active);
}

/** The site's active competitors. */
export async function readCompetitorList(pool, { tenantId, siteId }) {
  const r = await req(pool, tenantId, siteId).query(`
    SELECT seo_competitor_id, domain, display_name, source, created_at
      FROM arion.seo_competitor
     WHERE tenant_id = @tenantId AND site_id = @siteId AND status = N'active'
     ORDER BY domain`);
  return r.recordset || [];
}

/**
 * Readings for the site and its competitors on the site's keywords from
 * `start`: own rows have competitor_domain NULL.
 */
export async function readRankRowsSince(pool, { tenantId, siteId, start }) {
  const r = await req(pool, tenantId, siteId)
    .input('start', sql.Date, start)
    .query(`
      SELECT p.seo_keyword_id, k.keyword, p.engine, p.place_key,
             competitor_domain = LOWER(p.competitor_domain),
             p.checked_for, p.checked_at, p.position, p.volume
        FROM arion.seo_position p
        JOIN arion.seo_keyword k
          ON k.seo_keyword_id = p.seo_keyword_id AND k.site_id = p.site_id AND k.tenant_id = p.tenant_id
       WHERE p.tenant_id = @tenantId AND p.site_id = @siteId AND k.status = N'active'
         AND p.checked_for >= @start`);
  return r.recordset || [];
}

/**
 * A short-lived share of readRankRowsSince between the calls of one page load
 * (D-SEO-PAGES-COLD-LOAD-20S, 12 Dec 2026). Competitors and Market Monitor read the
 * same ~71,000 readings (a 30-day window) in the same second; on the S0 database
 * (CPU-throttled to a fraction of a core) each scan costs 1.5 to 3 s, so the second
 * one waited for the first. Calls for the same business, site and start day share
 * one read: concurrent calls join it, later ones within ttlMs reuse it, a failed
 * read is never kept. Readings are written once a day, so two minutes is safe.
 * ttlMs 0 shares only calls in flight at the same moment.
 */
export function createRankRowsCache({ ttlMs = 120000, max = 8, now = () => Date.now() } = {}) {
  const entries = new Map();
  return {
    async get(key, load) {
      const t = now();
      const hit = entries.get(key);
      if (hit && (hit.pending || t - hit.at < ttlMs)) return hit.promise;
      const entry = { at: t, pending: true, promise: null };
      entry.promise = Promise.resolve().then(load).then(
        (rows) => { entry.pending = false; entry.at = now(); if (ttlMs <= 0) entries.delete(key); return rows; },
        (err) => { if (entries.get(key) === entry) entries.delete(key); throw err; },
      );
      entries.set(key, entry);
      while (entries.size > max) entries.delete(entries.keys().next().value);
      return entry.promise;
    },
    clear() { entries.clear(); },
  };
}
export const sharedRankRowsCache = createRankRowsCache({ ttlMs: Number(process.env.SEO_RANK_ROWS_CACHE_MS ?? 120000) });

/** readRankRowsSince through a cache (the shared one by default). */
export function readRankRowsShared(pool, { tenantId, siteId, start }, cache = sharedRankRowsCache) {
  return cache.get(`${tenantId}|${siteId}|${start}`, () => readRankRowsSince(pool, { tenantId, siteId, start }));
}

/**
 * Market Monitor's moves from readings already in memory: per keyword x
 * competitor x engine place, the first reading in the window against the last,
 * five places or more. Pure; the same answer the SQL window functions gave.
 */
export function movesFromRows(rows) {
  const series = new Map();
  for (const r of rows || []) {
    if (!r.competitor_domain) continue;
    const domain = String(r.competitor_domain).toLowerCase();
    const engineId = engineBlockId(r.engine, r.place_key);
    const key = `${r.seo_keyword_id}|${domain}|${engineId}`;
    const at = { day: ymd(r.checked_for), t: new Date(r.checked_at || 0).getTime(), r };
    const s = series.get(key) || { first: at, last: at, domain, engineId };
    const before = (a, b) => a.day < b.day || (a.day === b.day && a.t < b.t);
    if (before(at, s.first)) s.first = at;
    if (!before(at, s.last)) s.last = at;
    series.set(key, s);
  }
  const out = [];
  for (const s of series.values()) {
    const f = s.first.r; const l = s.last.r;
    const change = (f.position == null ? 0 : Number(f.position)) - (l.position == null ? 0 : Number(l.position));
    if (Math.abs(change) < 5) continue;
    out.push({
      keywordId: f.seo_keyword_id, keyword: f.keyword, competitorDomain: s.domain, engineId: s.engineId,
      firstPosition: f.position, lastPosition: l.position, positionChange: change,
      direction: change > 0 ? 'up' : 'down', firstDate: f.checked_for, lastDate: l.checked_for,
    });
  }
  return out.sort((a, b) => Math.abs(b.positionChange) - Math.abs(a.positionChange));
}

/**
 * Competitor analysis on our tables. Pure; exported for tests.
 *
 * Per keyword, each party's position is its latest reading on each engine in
 * the window, the best of those across engines (null: not found within the
 * depth checked). From that:
 *   keywords      how many of the site's keywords the competitor ranks for
 *   top10         how many it holds on page one
 *   avgPosition   its average position where it ranks
 *   visibility    our CTR-weighted visibility (lib/serankingParse.js ctrWeight,
 *                 the same formula as the Rankings card), over the site's keywords
 *   shareOfTop10  of every page-one place the site and its competitors hold
 *                 across the site's keywords, the share that is this party's (%)
 *   overlap       keywords the site and the competitor both rank for
 *   moves         keywords it moved up or down between its first and last
 *                 reading in the window
 *   positions     its position beside the site's on every keyword
 * contentGap: keywords where a competitor is on page one and the site is not.
 * Link strength is ours and is not filled yet (the link checks, run 3): null,
 * shown as a dash, never a vendor's score.
 *
 * @param {object} p
 * @param {Array} p.rows        readRankRowsSince rows
 * @param {Array} p.competitors readCompetitorList rows
 * @param {Array} p.keywords    the site's active keywords
 */
export function analyseCompetitors({ rows, competitors, keywords }) {
  const kwName = new Map((keywords || []).map((k) => [String(k.seo_keyword_id), String(k.keyword || '')]));
  const volume = new Map();
  // party ('' = the site) -> kw -> engineBlock -> sorted readings
  const series = new Map();
  for (const r of rows || []) {
    const party = r.competitor_domain ? String(r.competitor_domain).toLowerCase() : '';
    const kw = String(r.seo_keyword_id);
    if (!kwName.has(kw) && r.keyword != null) kwName.set(kw, String(r.keyword));
    if (r.volume != null) volume.set(kw, Number(r.volume));
    const eng = engineBlockId(r.engine, r.place_key);
    if (!series.has(party)) series.set(party, new Map());
    const byKw = series.get(party);
    if (!byKw.has(kw)) byKw.set(kw, new Map());
    const byEng = byKw.get(kw);
    if (!byEng.has(eng)) byEng.set(eng, []);
    byEng.get(eng).push({ date: ymd(r.checked_for), at: r.checked_at, pos: num(r.position) });
  }
  const latestBest = (party, kw) => {
    const byEng = series.get(party)?.get(kw);
    if (!byEng) return { pos: null, first: null, last: null, read: false };
    let best = null; let firstBest = null;
    for (const list of byEng.values()) {
      list.sort((a, b) => a.date.localeCompare(b.date) || String(a.at).localeCompare(String(b.at)));
      const last = list[list.length - 1].pos;
      const first = list[0].pos;
      if (last != null && (best == null || last < best)) best = last;
      if (first != null && (firstBest == null || first < firstBest)) firstBest = first;
    }
    return { pos: best, first: firstBest, last: best, read: true };
  };
  const kwIds = [...new Set([...(keywords || []).map((k) => String(k.seo_keyword_id)), ...(series.get('')?.keys() || [])])];
  const own = new Map(kwIds.map((kw) => [kw, latestBest('', kw).pos]));
  const ownTop10 = [...own.values()].filter((p) => p != null && p <= 10).length;

  const compStats = (competitors || []).map((c) => {
    const domain = String(c.domain || '').toLowerCase();
    const engines = new Set();
    for (const byEng of (series.get(domain)?.values() || [])) for (const e of byEng.keys()) engines.add(e);
    let ranked = 0; let top10 = 0; let sum = 0; let overlap = 0; let up = 0; let down = 0; let vis = 0;
    const positions = [];
    for (const kw of kwIds) {
      const lb = latestBest(domain, kw);
      const ours = own.get(kw) ?? null;
      vis += ctrWeight(lb.pos || 0);
      if (lb.pos != null) {
        ranked += 1; sum += lb.pos;
        if (lb.pos <= 10) top10 += 1;
        if (ours != null) overlap += 1;
      }
      if (lb.first != null && lb.last != null && lb.first !== lb.last) {
        if (lb.last < lb.first) up += 1; else down += 1;
      }
      if (lb.read) positions.push({ keywordId: kw, keyword: kwName.get(kw) || '', position: lb.pos, ourPosition: ours });
    }
    return {
      c, domain, engines: [...engines].sort(), ranked, top10, overlap, up, down, positions,
      avgPosition: ranked ? Math.round((sum / ranked) * 10) / 10 : null,
      visibility: kwIds.length ? Math.round((vis / kwIds.length) * 1000) / 10 : null,
      read: series.has(domain),
    };
  });
  const allTop10 = ownTop10 + compStats.reduce((s, x) => s + x.top10, 0);
  const share = (n) => (allTop10 > 0 ? Math.round((n / allTop10) * 1000) / 10 : null);

  const out = compStats.map((x) => ({
    id: x.c.seo_competitor_id == null ? null : Number(x.c.seo_competitor_id),
    domain: x.domain,
    competitor: x.c.display_name || x.domain,
    // A link the page opens: the old answer's url was the address as typed in
    // the tracker; a bare domain here would open as a page of the Portal.
    url: competitorUrl(x.domain),
    engines: x.engines,
    visibility: x.read ? x.visibility : null,
    visibility_score: x.read ? x.visibility : null,
    keywords: x.read ? x.ranked : null,
    traffic: null,
    overlap: x.read ? x.overlap : null,
    // Link strength is ours (run 3 fills it); no vendor's score is carried.
    domainTrust: null,
    linkStrength: null,
    top10: x.read ? x.top10 : null,
    avgPosition: x.avgPosition,
    shareOfTop10: x.read ? share(x.top10) : null,
    moves: { up: x.up, down: x.down },
    positions: x.positions,
    added_at: x.c.created_at ? new Date(x.c.created_at).toISOString() : null,
    source: 'ours',
  }));

  const gap = new Map();
  for (const x of compStats) {
    for (const p of x.positions) {
      if (p.position == null || p.position > 10) continue;
      if (p.ourPosition != null && p.ourPosition <= 10) continue;
      const row = gap.get(p.keywordId) || {
        keywordId: p.keywordId,
        keyword: p.keyword,
        searchVolume: volume.has(p.keywordId) ? volume.get(p.keywordId) : null,
        ourPosition: p.ourPosition,
        competitorPositions: [],
      };
      row.competitorPositions.push({ domain: x.domain, position: p.position });
      gap.set(p.keywordId, row);
    }
  }
  const contentGap = [...gap.values()]
    .map((g) => ({ ...g, competitorPositions: g.competitorPositions.sort((a, b) => a.position - b.position) }))
    .sort((a, b) => (a.competitorPositions[0]?.position ?? 99) - (b.competitorPositions[0]?.position ?? 99))
    .slice(0, 100);

  return {
    competitors: out,
    contentGap,
    shareOfTop10: {
      you: share(ownTop10),
      yourTop10: ownTop10,
      places: allTop10,
      competitors: out.map((c) => ({ domain: c.domain, share: c.shareOfTop10, top10: c.top10 })),
    },
    keywordCount: kwIds.length,
  };
}

/**
 * Market Monitor's competitor moves: the biggest position changes over the
 * window per keyword x competitor x engine, earliest against latest reading,
 * five places or more. From OUR readings (arion.seo_position) when our own
 * checks have read the site's competitors (source 'feed'); else from the old history table, as before
 * (the side by side month). The row shape is the one the page reads.
 *
 * @returns {Promise<{ source: 'ours' | 'se_ranking_history', moves: Array }>}
 */
export async function readCompetitorMoves(pool, { tenantId, siteId, windowDays, rowsCache = sharedRankRowsCache, now = () => new Date() }) {
  const has = await req(pool, tenantId, siteId).query(`
    IF OBJECT_ID(N'arion.seo_position', N'U') IS NOT NULL
      SELECT TOP 1 1 AS has_rows FROM arion.seo_position
       WHERE tenant_id = @tenantId AND site_id = @siteId AND competitor_domain IS NOT NULL
         AND source = N'feed'`);
  const ours = (has.recordset || []).length > 0;
  if (ours) {
    // Our readings: the window's rows come from one shared read (readRankRowsShared),
    // and the first-against-last pairing is done here, not by two window functions
    // over ~71,000 rows on the throttled S0 database (measured: 562 ms CPU / 4.4 s
    // elapsed there against 125 ms CPU / 1.9 s for the plain read).
    const start = new Date(now().getTime() - windowDays * 86400000).toISOString().slice(0, 10);
    const rows = await readRankRowsShared(pool, { tenantId, siteId, start }, rowsCache);
    return { source: 'ours', moves: movesFromRows(rows) };
  }
  const r = await req(pool, tenantId, siteId)
    .input('windowDays', sql.Int, windowDays)
    .query(`
        WITH windowed AS (
          SELECT keyword_id, keyword, competitor_domain, site_engine_id,
                 position, recorded_for,
                 ROW_NUMBER() OVER (PARTITION BY keyword_id, competitor_domain, site_engine_id ORDER BY recorded_for ASC)  AS rn_first,
                 ROW_NUMBER() OVER (PARTITION BY keyword_id, competitor_domain, site_engine_id ORDER BY recorded_for DESC) AS rn_last
          FROM arion.se_ranking_position_history
          WHERE site_id = @siteId
            AND recorded_for >= CAST(DATEADD(DAY, -@windowDays, SYSUTCDATETIME()) AS DATE)
            AND competitor_domain IS NOT NULL
        )
        SELECT f.keyword_id, f.keyword, f.competitor_domain, f.site_engine_id,
               f.position AS first_position, f.recorded_for AS first_date,
               l.position AS last_position, l.recorded_for AS last_date,
               ISNULL(f.position, 0) - ISNULL(l.position, 0) AS position_change
        FROM windowed f
        JOIN windowed l
          ON  l.keyword_id = f.keyword_id
          AND l.competitor_domain = f.competitor_domain
          AND l.site_engine_id = f.site_engine_id
          AND l.rn_last = 1
        WHERE f.rn_first = 1
          AND ABS(ISNULL(f.position, 0) - ISNULL(l.position, 0)) >= 5
        ORDER BY ABS(ISNULL(f.position, 0) - ISNULL(l.position, 0)) DESC`);
  const moves = (r.recordset || []).map((m) => ({
    keywordId: m.keyword_id,
    keyword: m.keyword,
    competitorDomain: m.competitor_domain,
    engineId: m.site_engine_id,
    firstPosition: m.first_position,
    lastPosition: m.last_position,
    positionChange: Number(m.position_change) || 0,
    direction: Number(m.position_change) > 0 ? 'up' : 'down',
    firstDate: m.first_date,
    lastDate: m.last_date,
  }));
  return { source: 'se_ranking_history', moves };
}
