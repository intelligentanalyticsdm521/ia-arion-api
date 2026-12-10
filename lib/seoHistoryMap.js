// lib/seoHistoryMap.js — the history mapping: SE Ranking's readings in
// arion.se_ranking_position_history moved into our own table (arion.seo_position)
// on mapped keyword and engine ids.
//
// Scope SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md section 5.1; Brandon's
// decision 7 (10 Oct 2026): the history stays, keyword and engine ids mapped,
// so the Insights aggregation (which averages a month per keyword id on one
// engine) does not split the switch month.
//
// Two callers share this file (moved here from scripts/_map_seranking_history.mjs
// in run 3, so the script and the timer run the same code):
//   - scripts/_map_seranking_history.mjs, the lead session's hand run: dry run
//     by default, --apply writes; it makes a site's FIRST mapping;
//   - lib/seoHistorySync.js, the nightly copy during the side by side month
//     (arion-func 03:40 UTC): an apply for sites already moved, never a first
//     mapping, never an engine map.
//
// Reads  arion.se_ranking_position_history (never written, never deleted).
// Writes arion.seo_se_ranking_engine, arion.seo_se_ranking_keyword,
//        arion.seo_keyword, arion.seo_competitor, arion.seo_position.
// The mapping rules are written out in db/migrations/079_seo_own_tables.sql
// (the header, "HOW THE TWELVE MONTHS OF SE RANKING HISTORY ARE MAPPED"); this
// file follows them and its tests pin them.
//
// Re-runs insert nothing twice: each map is keyed by (site, SE Ranking id),
// keywords and competitors by their natural keys, and a reading by its
// history_id (unique index UX_seo_position_history_row). A run that stops
// half-way is finished by running it again.
import sql from 'mssql';

/** SE Ranking catalog ids lib/seoOnboarding.js ENGINES created every project with. */
export const SE_RANKING_ENGINE_IDS = Object.freeze({ 200: 'google_desktop', 1540: 'google_mobile', 415: 'bing_desktop' });
/** A keyword or competitor read within this many days of the site's latest history day stays active. */
export const ACTIVE_WINDOW_DAYS = 31;
export const MAX_KEYWORD_LENGTH = 400;
export const MAX_DOMAIN_LENGTH = 300;
export const MAX_PLACE_LENGTH = 200;
export const DEFAULT_BATCH = 50000;
const DAY_MS = 24 * 60 * 60 * 1000;

const trim = (s) => (s === null || s === undefined ? '' : String(s).trim());
const siteKey = (id) => trim(id).toUpperCase();
// The database collation ignores case, so two texts that differ only in case are one keyword.
const textKey = (s) => trim(s).toLowerCase();
const domainKey = (d) => trim(d).toLowerCase();
const dayMs = (d) => (d instanceof Date ? d.getTime() : new Date(d).getTime());

export function parseArgs(argv = []) {
  const out = { apply: false, siteId: null, engineList: false, batch: DEFAULT_BATCH, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply') out.apply = true;
    else if (a === '--engine-list') out.engineList = true;
    else if (a === '--site') out.siteId = argv[++i] || null;
    else if (a === '--batch') out.batch = Math.max(1, Number(argv[++i]) || DEFAULT_BATCH);
    else if (a === '--help' || a === '-h') out.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  if (out.siteId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(out.siteId)) {
    throw new Error(`--site needs a site id (a GUID), got: ${out.siteId}`);
  }
  return out;
}

function siteRequest(pool, siteId, since = null) {
  const r = pool.request();
  if (siteId) r.input('sid', sql.UniqueIdentifier, siteId);
  if (since) r.input('since', sql.Date, since);
  return r;
}

/**
 * Everything the plan needs, in seven reads. Nothing is written.
 *
 * `since` (YYYY-MM-DD, the nightly copy only): the two history reads see only
 * readings recorded on or after that day. Without it they read the site's whole
 * history, which the hand run needs (a FIRST mapping) but the nightly copy does
 * not: on production's 10-DTU database the whole-history competitor read went
 * from about 1 s to past the 30 s request timeout for every site from 8 Dec 2026,
 * so every site's copy failed and no daily reading was copied after 7 Dec
 * (D-SEO-DAILY-RANK-READINGS-STOPPED). The window seeks IX_pos_history_site_date.
 */
export async function readSnapshot(pool, { siteId = null, since = null } = {}) {
  const win = since ? 'h.recorded_for >= @since' : '';
  const hWhere = [siteId ? 'h.site_id = @sid' : '', win].filter(Boolean).join(' AND ');
  const hWhereSql = hWhere ? `WHERE ${hWhere}` : '';
  const sWhere = siteId ? 'WHERE site_id = @sid' : '';
  const q = async (text) => (await siteRequest(pool, siteId, since).query(text)).recordset || [];
  // Windowed reads run for sites of very different sizes: a fresh plan each
  // time (a plan sniffed on the biggest site scanned for every other one).
  const fresh = since ? ' OPTION (RECOMPILE)' : '';

  const groups = await q(`/* map:history_groups */
    SELECT h.tenant_id, h.site_id, h.se_project_id, h.site_engine_id, h.keyword_id,
           COUNT(*) AS rows_total,
           SUM(CASE WHEN h.competitor_domain IS NULL THEN 1 ELSE 0 END) AS own_rows,
           COUNT(p.position_id) AS rows_moved,
           MAX(h.recorded_for) AS last_for,
           MAX(NULLIF(LTRIM(RTRIM(h.keyword)), N'')) AS keyword
      FROM arion.se_ranking_position_history h
      LEFT JOIN arion.seo_position p
        -- source_row_id is set only on source 'se_ranking_history' (079's CK_seo_position_source_row),
        -- so the filtered UX_seo_position_history_row answers this alone: no lookup per reading.
        ON p.source_row_id IS NOT NULL AND p.source_row_id = h.history_id
      ${hWhereSql}
     GROUP BY h.tenant_id, h.site_id, h.se_project_id, h.site_engine_id, h.keyword_id${fresh}`);

  const competitors = await q(`/* map:history_competitors */
    SELECT h.tenant_id, h.site_id, LOWER(LTRIM(RTRIM(h.competitor_domain))) AS domain,
           MAX(h.recorded_for) AS last_for
      FROM arion.se_ranking_position_history h
     WHERE h.competitor_domain IS NOT NULL AND LTRIM(RTRIM(h.competitor_domain)) <> N''
       ${hWhere ? `AND ${hWhere}` : ''}
     GROUP BY h.tenant_id, h.site_id, LOWER(LTRIM(RTRIM(h.competitor_domain)))${fresh}`);

  const engineMap = await q(`/* map:engine_map */
    SELECT site_id, site_engine_id, engine, place_key, mapped_by FROM arion.seo_se_ranking_engine ${sWhere}`);
  const keywordMap = await q(`/* map:keyword_map */
    SELECT site_id, se_keyword_id, seo_keyword_id FROM arion.seo_se_ranking_keyword ${sWhere}`);
  const keywords = await q(`/* map:seo_keywords */
    SELECT seo_keyword_id, site_id, keyword, place_key, se_ranking_keyword_id FROM arion.seo_keyword ${sWhere}`);
  const seoCompetitors = await q(`/* map:seo_competitors */
    SELECT seo_competitor_id, site_id, domain FROM arion.seo_competitor ${sWhere}`);

  return { groups, competitors, engineMap, keywordMap, keywords, seoCompetitors };
}

/**
 * The plan: what would be mapped, created and moved, and what is held and why.
 * Pure: the same snapshot gives the same plan.
 *
 * @param {object} snap  readSnapshot's answer
 * @param {object} [opts]
 * @param {Map<string, Array<object>>|null} [opts.engineLists]  site id (upper case) ->
 *        SE Ranking's engine list for the project ({ site_engine_id, search_engine_id, region_name });
 *        null when --engine-list was not given
 * @param {boolean} [opts.mapEngines]  false: rule 1 makes NO engine map (the
 *        nightly copy, lib/seoHistorySync.js). Keywords and readings are then
 *        planned only on engines already mapped, so no keyword is created for
 *        an engine the hand run left unmapped.
 */
export function buildPlan(snap, { engineLists = null, mapEngines = true } = {}) {
  const sites = new Map();
  for (const g of snap.groups) {
    const sk = siteKey(g.site_id);
    if (!sites.has(sk)) {
      sites.set(sk, { siteId: g.site_id, tenantId: g.tenant_id, latest: 0, engines: new Map(), keywords: new Map(), groups: [] });
    }
    const s = sites.get(sk);
    const last = dayMs(g.last_for);
    if (last > s.latest) s.latest = last;
    const seid = trim(g.site_engine_id);
    const e = s.engines.get(seid) || { siteEngineId: seid, seProjectId: trim(g.se_project_id), own: 0, total: 0 };
    e.own += Number(g.own_rows) || 0;
    e.total += Number(g.rows_total) || 0;
    s.engines.set(seid, e);
    const kid = trim(g.keyword_id);
    const k = s.keywords.get(kid) || { seKeywordId: kid, text: '', lastFor: 0 };
    if (!k.text && trim(g.keyword)) k.text = trim(g.keyword);
    if (last > k.lastFor) k.lastFor = last;
    s.keywords.set(kid, k);
    s.groups.push({ seid, kid, total: Number(g.rows_total) || 0, moved: Number(g.rows_moved) || 0 });
  }

  // ── rule 1: engines ──
  const engineByKey = new Map();
  const googleDesktopSites = new Set();
  for (const m of snap.engineMap) {
    engineByKey.set(`${siteKey(m.site_id)}|${trim(m.site_engine_id)}`, m);
    if (m.engine === 'google_desktop') googleDesktopSites.add(siteKey(m.site_id));
  }
  const engineMaps = [];
  for (const [sk, s] of (mapEngines ? sites : [])) {
    const list = engineLists ? (engineLists.get(sk) || []) : [];
    if (list.length) {
      for (const item of list) {
        const seid = trim(item.site_engine_id ?? item.id);
        if (!s.engines.has(seid) || engineByKey.has(`${sk}|${seid}`)) continue;
        const searchEngineId = Number(item.search_engine_id ?? item.se_id);
        const engine = SE_RANKING_ENGINE_IDS[searchEngineId];
        if (!engine) continue;
        const row = {
          siteId: s.siteId, tenantId: s.tenantId, siteEngineId: seid, seProjectId: s.engines.get(seid).seProjectId,
          engine, placeKey: trim(item.region_name).slice(0, MAX_PLACE_LENGTH), searchEngineId, mappedBy: 'se_ranking_engine_list',
        };
        engineMaps.push(row);
        engineByKey.set(`${sk}|${seid}`, { engine, place_key: row.placeKey });
        if (engine === 'google_desktop') googleDesktopSites.add(sk);
      }
    } else {
      const ranked = [...s.engines.values()].sort((a, b) => (b.own - a.own) || (Number(a.siteEngineId) - Number(b.siteEngineId)) || a.siteEngineId.localeCompare(b.siteEngineId));
      const top = ranked[0];
      if (top && top.own > 0 && !engineByKey.has(`${sk}|${top.siteEngineId}`) && !googleDesktopSites.has(sk)) {
        const row = {
          siteId: s.siteId, tenantId: s.tenantId, siteEngineId: top.siteEngineId, seProjectId: top.seProjectId,
          engine: 'google_desktop', placeKey: '', searchEngineId: null, mappedBy: 'most_rows_rule',
        };
        engineMaps.push(row);
        engineByKey.set(`${sk}|${top.siteEngineId}`, { engine: 'google_desktop', place_key: '' });
        googleDesktopSites.add(sk);
      }
    }
  }
  const engineMapped = (sk, seid) => engineByKey.has(`${sk}|${seid}`);

  // ── rule 2: keywords ──
  const mappedKw = new Map(snap.keywordMap.map((m) => [`${siteKey(m.site_id)}|${trim(m.se_keyword_id)}`, m.seo_keyword_id]));
  const kwById = new Map();
  const kwByText = new Map();
  for (const k of snap.keywords) {
    const sk = siteKey(k.site_id);
    if (trim(k.se_ranking_keyword_id)) kwById.set(`${sk}|${trim(k.se_ranking_keyword_id)}`, k);
    if (trim(k.place_key) === '') kwByText.set(`${sk}|${textKey(k.keyword)}`, k);
  }
  const stampedIds = new Set();
  const plannedByText = new Map();
  const keywordCreates = [];
  const keywordMaps = [];
  const heldKeyword = new Map(); // `${sk}|${kid}` -> reason
  for (const [sk, s] of sites) {
    const cutoff = s.latest - ACTIVE_WINDOW_DAYS * DAY_MS;
    for (const [kid, k] of s.keywords) {
      const key = `${sk}|${kid}`;
      if (mappedKw.has(key)) continue;
      const onMapped = s.groups.some((g) => g.kid === kid && engineMapped(sk, g.seid));
      if (!onMapped) { heldKeyword.set(key, 'engine_not_mapped'); continue; }
      const status = k.lastFor >= cutoff ? 'active' : 'removed';
      const byId = kwById.get(key);
      if (byId) {
        keywordMaps.push({ siteId: s.siteId, seKeywordId: kid, seoKeywordId: byId.seo_keyword_id, mappedBy: 'matched_by_id', stamp: false });
        continue;
      }
      if (!k.text) { heldKeyword.set(key, 'no_keyword_text'); continue; }
      if (k.text.length > MAX_KEYWORD_LENGTH) { heldKeyword.set(key, 'keyword_too_long'); continue; }
      const tk = `${sk}|${textKey(k.text)}`;
      const byText = kwByText.get(tk);
      if (byText) {
        const stamp = !trim(byText.se_ranking_keyword_id) && !stampedIds.has(byText.seo_keyword_id);
        if (stamp) stampedIds.add(byText.seo_keyword_id);
        keywordMaps.push({ siteId: s.siteId, seKeywordId: kid, seoKeywordId: byText.seo_keyword_id, mappedBy: 'matched_by_text', stamp });
        continue;
      }
      const planned = plannedByText.get(tk);
      if (planned) {
        if (status === 'active') planned.status = 'active';
        keywordMaps.push({ siteId: s.siteId, seKeywordId: kid, planned, mappedBy: 'matched_by_text', stamp: false });
        continue;
      }
      const create = { siteId: s.siteId, tenantId: s.tenantId, keyword: k.text, seKeywordId: kid, status };
      plannedByText.set(tk, create);
      keywordCreates.push(create);
      keywordMaps.push({ siteId: s.siteId, seKeywordId: kid, planned: create, mappedBy: 'created', stamp: false });
    }
  }

  // ── rule 3: competitors ──
  const haveCompetitor = new Set(snap.seoCompetitors.map((c) => `${siteKey(c.site_id)}|${domainKey(c.domain)}`));
  const competitorCreates = [];
  let competitorsTooLong = 0;
  for (const c of snap.competitors) {
    const sk = siteKey(c.site_id);
    const d = domainKey(c.domain);
    if (!d || haveCompetitor.has(`${sk}|${d}`)) continue;
    if (d.length > MAX_DOMAIN_LENGTH) { competitorsTooLong++; continue; }
    const s = sites.get(sk);
    const latest = s ? s.latest : dayMs(c.last_for);
    const status = dayMs(c.last_for) >= latest - ACTIVE_WINDOW_DAYS * DAY_MS ? 'active' : 'removed';
    competitorCreates.push({ siteId: c.site_id, tenantId: c.tenant_id, domain: d, status });
    haveCompetitor.add(`${sk}|${d}`);
  }

  // ── rows: what moves and what is held ──
  const counts = {
    sites: sites.size, historyRows: 0, alreadyMoved: 0, toMove: 0,
    held: { engine_not_mapped: 0, no_keyword_text: 0, keyword_too_long: 0 },
    enginesToMap: engineMaps.length, keywordsToCreate: keywordCreates.length,
    keywordsToMatch: keywordMaps.filter((m) => m.mappedBy !== 'created').length,
    competitorsToCreate: competitorCreates.length, competitorsTooLong,
  };
  const perSite = [];
  for (const [sk, s] of sites) {
    const row = { siteId: s.siteId, historyRows: 0, alreadyMoved: 0, toMove: 0, held: 0 };
    for (const g of s.groups) {
      const left = Math.max(0, g.total - g.moved);
      counts.historyRows += g.total; row.historyRows += g.total;
      counts.alreadyMoved += g.moved; row.alreadyMoved += g.moved;
      if (!left) continue;
      let reason = null;
      if (!engineMapped(sk, g.seid)) reason = 'engine_not_mapped';
      else if (heldKeyword.has(`${sk}|${g.kid}`)) reason = heldKeyword.get(`${sk}|${g.kid}`);
      if (reason) { counts.held[reason] += left; row.held += left; } else { counts.toMove += left; row.toMove += left; }
    }
    perSite.push(row);
  }

  return { engineMaps, keywordCreates, keywordMaps, competitorCreates, counts, perSite };
}

/** Write the plan. Every statement is guarded, so a second pass writes nothing. */
export async function applyPlan(pool, plan, { batch = DEFAULT_BATCH, log = () => {}, since = null } = {}) {
  const written = { engineMaps: 0, competitors: 0, keywords: 0, keywordMaps: 0, keywordsStamped: 0, positions: 0 };
  const sum = (r) => (r.rowsAffected || []).reduce((a, b) => a + b, 0);

  for (const m of plan.engineMaps) {
    const r = await pool.request()
      .input('sid', sql.UniqueIdentifier, m.siteId)
      .input('tid', sql.UniqueIdentifier, m.tenantId)
      .input('seid', sql.NVarChar(50), m.siteEngineId)
      .input('proj', sql.NVarChar(50), m.seProjectId)
      .input('eng', sql.NVarChar(20), m.engine)
      .input('place', sql.NVarChar(MAX_PLACE_LENGTH), m.placeKey)
      .input('seng', sql.Int, m.searchEngineId)
      .input('by', sql.NVarChar(30), m.mappedBy)
      .query(`/* map:insert_engine_map */
        INSERT INTO arion.seo_se_ranking_engine (site_id, site_engine_id, tenant_id, se_project_id, engine, place_key, search_engine_id, mapped_by)
        SELECT @sid, @seid, @tid, @proj, @eng, @place, @seng, @by
         WHERE NOT EXISTS (SELECT 1 FROM arion.seo_se_ranking_engine WHERE site_id = @sid AND site_engine_id = @seid)`);
    written.engineMaps += sum(r);
  }

  for (const c of plan.competitorCreates) {
    const r = await pool.request()
      .input('sid', sql.UniqueIdentifier, c.siteId)
      .input('tid', sql.UniqueIdentifier, c.tenantId)
      .input('dom', sql.NVarChar(MAX_DOMAIN_LENGTH), c.domain)
      .input('st', sql.NVarChar(10), c.status)
      .query(`/* map:insert_competitor */
        INSERT INTO arion.seo_competitor (tenant_id, site_id, domain, status, source)
        SELECT @tid, @sid, @dom, @st, N'se_ranking'
         WHERE NOT EXISTS (SELECT 1 FROM arion.seo_competitor WHERE site_id = @sid AND domain = @dom)`);
    written.competitors += sum(r);
  }

  for (const k of plan.keywordCreates) {
    const r = await pool.request()
      .input('sid', sql.UniqueIdentifier, k.siteId)
      .input('tid', sql.UniqueIdentifier, k.tenantId)
      .input('kw', sql.NVarChar(MAX_KEYWORD_LENGTH), k.keyword)
      .input('sek', sql.NVarChar(50), k.seKeywordId)
      .input('st', sql.NVarChar(10), k.status)
      .query(`/* map:create_keyword */
        INSERT INTO arion.seo_keyword (tenant_id, site_id, keyword, place_key, status, source, se_ranking_keyword_id)
        SELECT @tid, @sid, @kw, N'', @st, N'se_ranking',
               CASE WHEN EXISTS (SELECT 1 FROM arion.seo_keyword WHERE site_id = @sid AND se_ranking_keyword_id = @sek) THEN NULL ELSE @sek END
         WHERE NOT EXISTS (SELECT 1 FROM arion.seo_keyword WHERE site_id = @sid AND place_key = N'' AND keyword = @kw);
        SELECT seo_keyword_id FROM arion.seo_keyword WHERE site_id = @sid AND place_key = N'' AND keyword = @kw;`);
    written.keywords += (r.rowsAffected || [0])[0] || 0;
    k.seoKeywordId = r.recordset?.[0]?.seo_keyword_id;
    if (!k.seoKeywordId) throw new Error(`keyword "${k.keyword}" for site ${k.siteId} was not found after its insert`);
  }

  for (const m of plan.keywordMaps) {
    const seoKeywordId = m.seoKeywordId ?? m.planned?.seoKeywordId;
    const r = await pool.request()
      .input('sid', sql.UniqueIdentifier, m.siteId)
      .input('sek', sql.NVarChar(50), m.seKeywordId)
      .input('kid', sql.BigInt, seoKeywordId)
      .input('by', sql.NVarChar(20), m.mappedBy)
      .query(`/* map:map_keyword */
        INSERT INTO arion.seo_se_ranking_keyword (site_id, se_keyword_id, seo_keyword_id, mapped_by)
        SELECT @sid, @sek, @kid, @by
         WHERE NOT EXISTS (SELECT 1 FROM arion.seo_se_ranking_keyword WHERE site_id = @sid AND se_keyword_id = @sek)`);
    written.keywordMaps += sum(r);
    if (m.stamp) {
      const s = await pool.request()
        .input('sid', sql.UniqueIdentifier, m.siteId)
        .input('sek', sql.NVarChar(50), m.seKeywordId)
        .input('kid', sql.BigInt, seoKeywordId)
        .query(`/* map:stamp_keyword */
          UPDATE arion.seo_keyword SET se_ranking_keyword_id = @sek, updated_at = SYSDATETIMEOFFSET()
           WHERE seo_keyword_id = @kid AND se_ranking_keyword_id IS NULL
             AND NOT EXISTS (SELECT 1 FROM arion.seo_keyword WHERE site_id = @sid AND se_ranking_keyword_id = @sek)`);
      written.keywordsStamped += sum(s);
    }
  }

  for (const site of plan.perSite) {
    if (!site.toMove) continue;
    for (;;) {
      const mr = pool.request()
        .input('sid', sql.UniqueIdentifier, site.siteId)
        .input('n', sql.Int, batch);
      // The nightly copy moves only readings inside its window (readSnapshot's `since`).
      if (since) mr.input('since', sql.Date, since);
      const r = await mr
        .query(`/* map:move_positions */
          INSERT INTO arion.seo_position
            (tenant_id, site_id, seo_keyword_id, engine, place_key, competitor_domain, seo_competitor_id,
             checked_for, checked_at, position, source, source_row_id)
          SELECT TOP (@n) h.tenant_id, h.site_id, km.seo_keyword_id, em.engine, em.place_key,
                 LOWER(LTRIM(RTRIM(h.competitor_domain))), c.seo_competitor_id,
                 h.recorded_for, TODATETIMEOFFSET(CAST(h.recorded_for AS datetime2), 0),
                 CASE WHEN h.position > 0 THEN h.position END,
                 N'se_ranking_history', h.history_id
            FROM arion.se_ranking_position_history h
            JOIN arion.seo_se_ranking_engine em ON em.site_id = h.site_id AND em.site_engine_id = h.site_engine_id
            JOIN arion.seo_se_ranking_keyword km ON km.site_id = h.site_id AND km.se_keyword_id = h.keyword_id
            LEFT JOIN arion.seo_competitor c ON c.site_id = h.site_id AND c.domain = LOWER(LTRIM(RTRIM(h.competitor_domain)))
           WHERE h.site_id = @sid${since ? `
             AND h.recorded_for >= @since` : ''}
             AND NOT EXISTS (SELECT 1 FROM arion.seo_position p
                              WHERE p.source_row_id IS NOT NULL AND p.source_row_id = h.history_id)
           ORDER BY h.history_id${since ? '\n          OPTION (RECOMPILE)' : ''}`);
      const n = (r.rowsAffected || [0])[0] || 0;
      written.positions += n;
      log(`site ${site.siteId}: moved ${n} readings`);
      if (n < batch) break;
    }
  }
  return written;
}

/** Default engine-list reader: SE Ranking's project engine list, read-only. */
async function defaultFetchProjectEngines(seProjectId, tenantId) {
  const { listProjectEngines } = await import('./seranking.js');
  return listProjectEngines(seProjectId, tenantId);
}

/**
 * Dry run (default) or apply. Returns { counts, perSite, written|null }.
 * @param {object} pool an mssql pool (or a stand-in with .request())
 */
export async function runMapping(pool, { apply = false, siteId = null, engineList = false, batch = DEFAULT_BATCH,
  fetchProjectEngines = defaultFetchProjectEngines, log = () => {} } = {}) {
  const snap = await readSnapshot(pool, { siteId });
  let engineLists = null;
  if (engineList) {
    engineLists = new Map();
    const projects = new Map();
    for (const g of snap.groups) projects.set(siteKey(g.site_id), { seProjectId: trim(g.se_project_id), tenantId: g.tenant_id });
    for (const [sk, p] of projects) {
      try {
        const list = await fetchProjectEngines(p.seProjectId, p.tenantId);
        engineLists.set(sk, Array.isArray(list) ? list : []);
      } catch (e) {
        log(`site ${sk}: SE Ranking's engine list could not be read (${e.message}); the main-engine rule is used`);
        engineLists.set(sk, []);
      }
    }
  }
  const plan = buildPlan(snap, { engineLists });
  if (!apply) return { counts: plan.counts, perSite: plan.perSite, written: null };
  const written = await applyPlan(pool, plan, { batch, log });
  return { counts: plan.counts, perSite: plan.perSite, written };
}

export function formatReport(result, apply) {
  const c = result.counts;
  const lines = [
    `${apply ? 'APPLIED' : 'DRY RUN (nothing written; --apply writes)'}`,
    `sites with history:          ${c.sites}`,
    `history readings:            ${c.historyRows}`,
    `  already moved:             ${c.alreadyMoved}`,
    `  ${apply ? 'to move now:   ' : 'would move:    '}            ${c.toMove}`,
    `  held, engine not mapped:   ${c.held.engine_not_mapped}`,
    `  held, keyword has no text: ${c.held.no_keyword_text}`,
    `  held, keyword too long:    ${c.held.keyword_too_long}`,
    `engines to map:              ${c.enginesToMap}`,
    `keywords to create:          ${c.keywordsToCreate}`,
    `keywords matched:            ${c.keywordsToMatch}`,
    `competitors to create:       ${c.competitorsToCreate}`,
  ];
  for (const s of result.perSite) lines.push(`  site ${s.siteId}: ${s.historyRows} readings, ${s.alreadyMoved} moved before, ${s.toMove} ${apply ? 'moving' : 'to move'}, ${s.held} held`);
  if (result.written) lines.push(`written: ${JSON.stringify(result.written)}`);
  return lines.join('\n');
}
