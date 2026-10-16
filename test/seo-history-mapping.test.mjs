// The one-time move of SE Ranking's twelve months of history into our own
// table (lib/seoHistoryMap.js, run by scripts/_map_seranking_history.mjs; scope section 5.1, Brandon's
// decision 7 of 10 Oct 2026). Executed against a stateful stand-in for the
// database: every statement the script sends is answered from in-memory
// tables, so the dry run's counts, the apply, and a second apply (which must
// insert nothing) are all run for real. The SQL itself runs against the dev
// database in seo-own-tables-dev-db.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  runMapping, buildPlan, readSnapshot, parseArgs, SE_RANKING_ENGINE_IDS, ACTIVE_WINDOW_DAYS,
} from '../lib/seoHistoryMap.js';

const read = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8');

const TA = 'AAAAAAAA-0000-0000-0000-00000000000A';
const SA = 'AAAAAAAA-1111-1111-1111-00000000000A';
const TB = 'BBBBBBBB-0000-0000-0000-00000000000B';
const SB = 'BBBBBBBB-1111-1111-1111-00000000000B';
const day = (s) => new Date(`${s}T00:00:00Z`);
const tag = (text) => (/\/\* map:(\w+) \*\//.exec(text) || [])[1];
const WRITE_TAGS = new Set(['insert_engine_map', 'insert_competitor', 'create_keyword', 'map_keyword', 'stamp_keyword', 'move_positions']);
const same = (a, b) => String(a ?? '').toUpperCase() === String(b ?? '').toUpperCase();
const ci = (s) => String(s ?? '').trim().toLowerCase();

/** A stand-in pool that answers every tagged statement from in-memory tables. */
function fakeDb(seed = {}) {
  const db = {
    history: seed.history || [],
    engineMap: (seed.engineMap || []).map((r) => ({ ...r })),
    kwMap: [],
    keywords: (seed.keywords || []).map((r) => ({ ...r })),
    competitors: [],
    positions: [],
    calls: [],
    nextId: 1000,
  };
  const bySite = (rows, p) => (p.sid ? rows.filter((r) => same(r.site_id, p.sid)) : rows);
  function run(text, p) {
    const t = tag(text);
    db.calls.push(t);
    switch (t) {
      case 'history_groups': {
        const g = new Map();
        for (const h of bySite(db.history, p)) {
          const k = [h.tenant_id, h.site_id, h.se_project_id, h.site_engine_id, h.keyword_id].join('|');
          const cur = g.get(k) || { tenant_id: h.tenant_id, site_id: h.site_id, se_project_id: h.se_project_id, site_engine_id: h.site_engine_id, keyword_id: h.keyword_id, rows_total: 0, own_rows: 0, rows_moved: 0, last_for: null, keyword: null };
          cur.rows_total++;
          if (h.competitor_domain === null) cur.own_rows++;
          if (db.positions.some((x) => x.source === 'se_ranking_history' && x.source_row_id === h.history_id)) cur.rows_moved++;
          if (!cur.last_for || h.recorded_for > cur.last_for) cur.last_for = h.recorded_for;
          const kw = String(h.keyword ?? '').trim();
          if (kw && (!cur.keyword || kw > cur.keyword)) cur.keyword = kw;
          g.set(k, cur);
        }
        return { recordset: [...g.values()] };
      }
      case 'history_competitors': {
        const g = new Map();
        for (const h of bySite(db.history, p)) {
          if (!String(h.competitor_domain ?? '').trim()) continue;
          const d = ci(h.competitor_domain);
          const k = [h.tenant_id, h.site_id, d].join('|');
          const cur = g.get(k) || { tenant_id: h.tenant_id, site_id: h.site_id, domain: d, last_for: null };
          if (!cur.last_for || h.recorded_for > cur.last_for) cur.last_for = h.recorded_for;
          g.set(k, cur);
        }
        return { recordset: [...g.values()] };
      }
      case 'engine_map': return { recordset: bySite(db.engineMap, p).map((r) => ({ ...r })) };
      case 'keyword_map': return { recordset: bySite(db.kwMap, p).map((r) => ({ ...r })) };
      case 'seo_keywords': return { recordset: bySite(db.keywords, p).map((r) => ({ ...r })) };
      case 'seo_competitors': return { recordset: bySite(db.competitors, p).map((r) => ({ ...r })) };
      case 'insert_engine_map': {
        if (db.engineMap.some((r) => same(r.site_id, p.sid) && r.site_engine_id === p.seid)) return { rowsAffected: [0] };
        db.engineMap.push({ site_id: p.sid, site_engine_id: p.seid, tenant_id: p.tid, se_project_id: p.proj, engine: p.eng, place_key: p.place, search_engine_id: p.seng, mapped_by: p.by });
        return { rowsAffected: [1] };
      }
      case 'insert_competitor': {
        if (db.competitors.some((r) => same(r.site_id, p.sid) && ci(r.domain) === ci(p.dom))) return { rowsAffected: [0] };
        db.competitors.push({ seo_competitor_id: db.nextId++, site_id: p.sid, tenant_id: p.tid, domain: p.dom, status: p.st, source: 'se_ranking' });
        return { rowsAffected: [1] };
      }
      case 'create_keyword': {
        let n = 0;
        const find = () => db.keywords.find((r) => same(r.site_id, p.sid) && r.place_key === '' && ci(r.keyword) === ci(p.kw));
        if (!find()) {
          const taken = db.keywords.some((r) => same(r.site_id, p.sid) && r.se_ranking_keyword_id === p.sek);
          db.keywords.push({ seo_keyword_id: db.nextId++, site_id: p.sid, tenant_id: p.tid, keyword: p.kw, place_key: '', status: p.st, source: 'se_ranking', se_ranking_keyword_id: taken ? null : p.sek });
          n = 1;
        }
        return { rowsAffected: [n, 1], recordset: [{ seo_keyword_id: find().seo_keyword_id }] };
      }
      case 'map_keyword': {
        if (db.kwMap.some((r) => same(r.site_id, p.sid) && r.se_keyword_id === p.sek)) return { rowsAffected: [0] };
        db.kwMap.push({ site_id: p.sid, se_keyword_id: p.sek, seo_keyword_id: p.kid, mapped_by: p.by });
        return { rowsAffected: [1] };
      }
      case 'stamp_keyword': {
        const k = db.keywords.find((r) => r.seo_keyword_id === p.kid);
        const taken = db.keywords.some((r) => same(r.site_id, p.sid) && r.se_ranking_keyword_id === p.sek);
        if (!k || k.se_ranking_keyword_id || taken) return { rowsAffected: [0] };
        k.se_ranking_keyword_id = p.sek;
        return { rowsAffected: [1] };
      }
      case 'move_positions': {
        const rows = db.history
          .filter((h) => same(h.site_id, p.sid))
          .sort((a, b) => a.history_id - b.history_id)
          .filter((h) => !db.positions.some((x) => x.source === 'se_ranking_history' && x.source_row_id === h.history_id))
          .map((h) => ({
            h,
            em: db.engineMap.find((m) => same(m.site_id, h.site_id) && m.site_engine_id === h.site_engine_id),
            km: db.kwMap.find((m) => same(m.site_id, h.site_id) && m.se_keyword_id === h.keyword_id),
          }))
          .filter((x) => x.em && x.km)
          .slice(0, p.n);
        for (const { h, em, km } of rows) {
          const dom = h.competitor_domain === null ? null : ci(h.competitor_domain);
          const comp = dom ? db.competitors.find((c) => same(c.site_id, h.site_id) && c.domain === dom) : null;
          db.positions.push({
            position_id: db.nextId++, tenant_id: h.tenant_id, site_id: h.site_id, seo_keyword_id: km.seo_keyword_id,
            engine: em.engine, place_key: em.place_key, competitor_domain: dom, seo_competitor_id: comp ? comp.seo_competitor_id : null,
            checked_for: h.recorded_for, position: h.position > 0 ? h.position : null, source: 'se_ranking_history', source_row_id: h.history_id,
          });
        }
        return { rowsAffected: [rows.length] };
      }
      default:
        throw new Error(`the stand-in database got a statement it does not know: ${text.slice(0, 80)}`);
    }
  }
  const pool = {
    request() {
      const inputs = {};
      const req = {
        input(name, type, value) { inputs[name] = arguments.length >= 3 ? value : type; return req; },
        async query(text) { return run(text, inputs); },
      };
      return req;
    },
  };
  return { db, pool };
}

/** Site A: three engines, a keyword in two spellings, one with no text, one gone quiet. Site B: a by-hand map and an onboarding keyword. */
function fixture() {
  let id = 1;
  const row = (tenant, site, proj, seid, kid, keyword, comp, position, d) => ({
    history_id: id++, tenant_id: tenant, site_id: site, se_project_id: proj, site_engine_id: seid, keyword_id: kid,
    keyword, competitor_domain: comp, position, recorded_for: day(d), recorded_at: day('2026-10-01'),
  });
  const A = (seid, kid, kw, comp, pos, d) => row(TA, SA, '5001', seid, kid, kw, comp, pos, d);
  const B = (seid, kid, kw, comp, pos, d) => row(TB, SB, '6001', seid, kid, kw, comp, pos, d);
  const history = [
    A('11', '901', 'plumber des moines', null, 5, '2026-09-28'),
    A('11', '901', 'plumber des moines', null, 0, '2026-09-29'),
    A('11', '901', 'plumber des moines', null, 4, '2026-09-30'),
    A('11', '901', 'plumber des moines', ' Rival.com ', 2, '2026-09-29'),
    A('11', '901', 'plumber des moines', ' Rival.com ', 3, '2026-09-30'),
    A('12', '901', 'plumber des moines', null, 7, '2026-09-29'),
    A('12', '901', 'plumber des moines', null, 6, '2026-09-30'),
    A('13', '901', 'plumber des moines', null, 9, '2026-09-30'),
    A('11', '902', null, null, 12, '2026-09-29'),
    A('11', '902', '   ', null, 11, '2026-09-30'),
    A('11', '903', 'water heater repair', null, 15, '2026-07-31'),
    A('11', '904', 'Plumber Des Moines', null, 8, '2026-09-30'),
    B('21', '951', 'Roof Repair', null, 3, '2026-09-29'),
    B('21', '951', 'Roof Repair', null, 3, '2026-09-30'),
    B('22', '951', 'Roof Repair', null, 4, '2026-09-28'),
    B('22', '951', 'Roof Repair', null, 4, '2026-09-29'),
    B('22', '951', 'Roof Repair', null, 5, '2026-09-30'),
  ];
  const engineMap = [{ site_id: SB, site_engine_id: '21', tenant_id: TB, se_project_id: '6001', engine: 'google_mobile', place_key: '', search_engine_id: null, mapped_by: 'by_hand' }];
  const keywords = [{ seo_keyword_id: 77, site_id: SB, tenant_id: TB, keyword: 'roof repair', place_key: '', status: 'active', source: 'onboarding', se_ranking_keyword_id: null }];
  return { history, engineMap, keywords };
}

test('the dry run counts what would move and what is held, and writes nothing', async () => {
  const { db, pool } = fakeDb(fixture());
  const before = JSON.stringify([db.engineMap, db.kwMap, db.keywords, db.competitors, db.positions]);
  const r = await runMapping(pool);
  assert.equal(r.written, null);
  assert.deepEqual(r.counts, {
    sites: 2, historyRows: 17, alreadyMoved: 0,
    toMove: 12,                // A: engine 11 for 901, 903, 904 (7); B: both engines (5)
    held: { engine_not_mapped: 3, no_keyword_text: 2, keyword_too_long: 0 },
    enginesToMap: 2,           // A: 11 by the main-engine rule; B: 22 (21 is already mapped by hand)
    keywordsToCreate: 2,       // A: "plumber des moines", "water heater repair"
    keywordsToMatch: 2,        // A: 904 (same text, other case); B: 951 onto the onboarding keyword
    competitorsToCreate: 1, competitorsTooLong: 0,
  });
  assert.deepEqual(r.perSite.map((s) => [s.siteId, s.historyRows, s.toMove, s.held]), [[SA, 12, 7, 5], [SB, 5, 5, 0]]);
  assert.equal(db.calls.filter((t) => WRITE_TAGS.has(t)).length, 0, 'no write statement was sent');
  assert.equal(JSON.stringify([db.engineMap, db.kwMap, db.keywords, db.competitors, db.positions]), before);
});

test('apply moves the history onto mapped keyword and engine ids, and a second apply inserts nothing', async () => {
  const { db, pool } = fakeDb(fixture());
  const first = await runMapping(pool, { apply: true });
  assert.deepEqual(first.written, { engineMaps: 2, competitors: 1, keywords: 2, keywordMaps: 4, keywordsStamped: 1, positions: 12 });
  assert.equal(db.positions.length, 12);

  // Engines: the main-engine rule made A's engine 11 Google desktop; B's by-hand map stands.
  const em = (site, seid) => db.engineMap.find((m) => same(m.site_id, site) && m.site_engine_id === seid);
  assert.equal(em(SA, '11').engine, 'google_desktop');
  assert.equal(em(SA, '11').mapped_by, 'most_rows_rule');
  assert.equal(em(SA, '12'), undefined, 'no guess for an engine nobody named');
  assert.deepEqual([em(SB, '21').engine, em(SB, '21').mapped_by], ['google_mobile', 'by_hand']);
  assert.equal(em(SB, '22').engine, 'google_desktop');

  // Keywords: the two spellings are one keyword; the quiet one is removed; B's onboarding keyword got the SE Ranking id.
  const kwA = db.keywords.filter((k) => same(k.site_id, SA));
  assert.deepEqual(kwA.map((k) => [k.keyword, k.status, k.se_ranking_keyword_id]).sort(), [
    ['plumber des moines', 'active', '901'],
    ['water heater repair', 'removed', '903'],
  ]);
  const plumber = kwA.find((k) => k.keyword === 'plumber des moines').seo_keyword_id;
  const map = (site, sek) => db.kwMap.find((m) => same(m.site_id, site) && m.se_keyword_id === sek);
  assert.equal(map(SA, '904').seo_keyword_id, plumber);
  assert.equal(map(SA, '904').mapped_by, 'matched_by_text');
  assert.equal(map(SA, '902'), undefined, 'the keyword with no text is held');
  assert.equal(db.keywords.find((k) => k.seo_keyword_id === 77).se_ranking_keyword_id, '951');
  assert.equal(map(SB, '951').seo_keyword_id, 77);

  // Readings: 904's reading sits on the same keyword id as 901's; position 0 is "not ranking"; the competitor is linked.
  const onPlumber = db.positions.filter((x) => x.seo_keyword_id === plumber && x.competitor_domain === null && x.engine === 'google_desktop');
  assert.equal(onPlumber.length, 4);
  assert.equal(onPlumber.filter((x) => x.position === null).length, 1);
  const rival = db.positions.filter((x) => x.competitor_domain === 'rival.com');
  assert.equal(rival.length, 2);
  assert.ok(rival.every((x) => x.seo_competitor_id === db.competitors[0].seo_competitor_id));
  assert.ok(db.positions.every((x) => x.source === 'se_ranking_history' && Number.isInteger(x.source_row_id)));

  // Second pass: nothing new.
  const second = await runMapping(pool, { apply: true });
  assert.equal(second.counts.toMove, 0);
  assert.equal(second.counts.alreadyMoved, 12);
  assert.deepEqual(second.written, { engineMaps: 0, competitors: 0, keywords: 0, keywordMaps: 0, keywordsStamped: 0, positions: 0 });
  assert.equal(db.positions.length, 12);
  assert.equal(new Set(db.positions.map((x) => x.source_row_id)).size, 12, 'no history row moved twice');
  assert.equal(db.keywords.length, 3);
  assert.equal(db.kwMap.length, 4);
  assert.equal(db.engineMap.length, 3);
});

test("with --engine-list every engine SE Ranking names is mapped, with the engine's place", async () => {
  const { db, pool } = fakeDb(fixture());
  const fetchProjectEngines = async (project) => {
    if (project === '6001') throw new Error('no key here');
    return [
      { site_engine_id: 11, search_engine_id: 200, region_name: 'Des Moines, Iowa, United States' },
      { site_engine_id: 12, search_engine_id: 1540, region_name: 'Des Moines, Iowa, United States' },
      { site_engine_id: 13, search_engine_id: 415, region_name: null },
      { site_engine_id: 14, search_engine_id: 999 },  // not one of ours, and no history: left alone
    ];
  };
  const logs = [];
  const r = await runMapping(pool, { apply: true, engineList: true, fetchProjectEngines, log: (m) => logs.push(m) });
  assert.equal(r.counts.toMove, 15);  // A: everything but the two no-text rows (10); B: 5 by the fallback rule
  assert.equal(r.counts.held.engine_not_mapped, 0);
  const engines = db.engineMap.filter((m) => same(m.site_id, SA)).map((m) => [m.site_engine_id, m.engine, m.mapped_by, m.place_key]).sort();
  assert.deepEqual(engines, [
    ['11', 'google_desktop', 'se_ranking_engine_list', 'Des Moines, Iowa, United States'],
    ['12', 'google_mobile', 'se_ranking_engine_list', 'Des Moines, Iowa, United States'],
    ['13', 'bing_desktop', 'se_ranking_engine_list', ''],
  ]);
  assert.ok(logs.some((m) => /could not be read/.test(m)), 'a failed engine-list read is said, and the main-engine rule is used');
  assert.equal(db.engineMap.find((m) => same(m.site_id, SB) && m.site_engine_id === '22').mapped_by, 'most_rows_rule');
  assert.ok(db.positions.filter((x) => same(x.site_id, SA) && x.engine === 'google_mobile').every((x) => x.place_key === 'Des Moines, Iowa, United States'));
  assert.equal(SE_RANKING_ENGINE_IDS[200], 'google_desktop');
});

test('a small batch moves the same readings in several inserts, and --site moves one site only', async () => {
  const { db, pool } = fakeDb(fixture());
  const r = await runMapping(pool, { apply: true, batch: 2, siteId: SA });
  assert.equal(r.written.positions, 7);
  assert.equal(db.calls.filter((t) => t === 'move_positions').length, 4); // 2 + 2 + 2 + 1
  assert.ok(db.positions.every((x) => same(x.site_id, SA)));
  assert.equal(db.engineMap.filter((m) => same(m.site_id, SB)).length, 1, "site B's maps were not touched");
});

test('a keyword read within the active window stays active; one older is removed', () => {
  const g = (kid, kw, d) => ({ tenant_id: TA, site_id: SA, se_project_id: '1', site_engine_id: '1', keyword_id: kid, rows_total: 1, own_rows: 1, rows_moved: 0, last_for: day(d), keyword: kw });
  const latest = day('2026-09-30');
  const edge = new Date(latest.getTime() - ACTIVE_WINDOW_DAYS * 86400000).toISOString().slice(0, 10);
  const plan = buildPlan({
    groups: [g('1', 'a', '2026-09-30'), g('2', 'b', edge), g('3', 'c', '2026-08-29')],
    competitors: [], engineMap: [], keywordMap: [], keywords: [], seoCompetitors: [],
  });
  assert.deepEqual(plan.keywordCreates.map((k) => [k.keyword, k.status]), [['a', 'active'], ['b', 'active'], ['c', 'removed']]);
});

test('the main-engine rule never adds a second Google desktop: a site already mapped keeps its other engines held', () => {
  const g = (seid, own) => ({ tenant_id: TA, site_id: SA, se_project_id: '1', site_engine_id: seid, keyword_id: '7', rows_total: own, own_rows: own, rows_moved: 0, last_for: day('2026-09-30'), keyword: 'gutter cleaning' });
  const plan = buildPlan({
    groups: [g('31', 2), g('32', 9)],
    competitors: [],
    engineMap: [{ site_id: SA, site_engine_id: '31', engine: 'google_desktop', place_key: '', mapped_by: 'by_hand' }],
    keywordMap: [], keywords: [], seoCompetitors: [],
  });
  assert.equal(plan.engineMaps.length, 0);
  assert.equal(plan.counts.toMove, 2);
  assert.equal(plan.counts.held.engine_not_mapped, 9);
});

test("an engine SE Ranking lists with an id that is not one of ours is left unmapped and its rows held", () => {
  const g = (seid, own) => ({ tenant_id: TA, site_id: SA, se_project_id: '1', site_engine_id: seid, keyword_id: '7', rows_total: own, own_rows: own, rows_moved: 0, last_for: day('2026-09-30'), keyword: 'gutter cleaning' });
  const plan = buildPlan(
    { groups: [g('41', 4), g('42', 3)], competitors: [], engineMap: [], keywordMap: [], keywords: [], seoCompetitors: [] },
    { engineLists: new Map([[SA, [{ site_engine_id: '41', search_engine_id: 777 }, { site_engine_id: '42', search_engine_id: 1540 }]]]) },
  );
  assert.deepEqual(plan.engineMaps.map((m) => [m.siteEngineId, m.engine]), [['42', 'google_mobile']]);
  assert.equal(plan.counts.toMove, 3);
  assert.equal(plan.counts.held.engine_not_mapped, 4);
});

test('a keyword already carrying the SE Ranking id is used, not created again', () => {
  const plan = buildPlan({
    groups: [{ tenant_id: TA, site_id: SA, se_project_id: '1', site_engine_id: '1', keyword_id: '42', rows_total: 3, own_rows: 3, rows_moved: 0, last_for: day('2026-09-30'), keyword: 'drain cleaning' }],
    competitors: [], engineMap: [], keywordMap: [],
    keywords: [{ seo_keyword_id: 5, site_id: SA.toLowerCase(), keyword: 'drain cleaning near me', place_key: '', se_ranking_keyword_id: '42' }],
    seoCompetitors: [],
  });
  assert.equal(plan.keywordCreates.length, 0);
  assert.deepEqual(plan.keywordMaps.map((m) => [m.seKeywordId, m.seoKeywordId, m.mappedBy]), [['42', 5, 'matched_by_id']]);
  assert.equal(plan.counts.toMove, 3);
});

test('readSnapshot only reads', async () => {
  const { db, pool } = fakeDb(fixture());
  await readSnapshot(pool, { siteId: SB });
  assert.deepEqual(db.calls, ['history_groups', 'history_competitors', 'engine_map', 'keyword_map', 'seo_keywords', 'seo_competitors']);
});

test('the script is a dry run unless --apply is given', () => {
  assert.equal(parseArgs([]).apply, false);
  assert.equal(parseArgs(['--site', SA]).apply, false);
  assert.equal(parseArgs(['--apply']).apply, true);
  assert.equal(parseArgs(['--engine-list']).engineList, true);
  assert.equal(parseArgs(['--batch', '500']).batch, 500);
  assert.throws(() => parseArgs(['--aply']), /unknown argument/);
  assert.throws(() => parseArgs(['--site', 'not-a-guid']), /needs a site id/);
});

test('the mapping (lib and script) never writes to the SE Ranking history table', () => {
  for (const rel of ['lib/seoHistoryMap.js', 'scripts/_map_seranking_history.mjs']) {
    const src = read(rel);
    assert.doesNotMatch(src, /(INSERT\s+INTO|UPDATE|DELETE\s+FROM|MERGE|TRUNCATE\s+TABLE|DROP\s+TABLE)\s+arion\.se_ranking_position_history/i, rel);
    assert.doesNotMatch(src, /se_ranking_project_id/, `${rel}: nothing about the SE Ranking project is touched`);
  }
  // Moved, not copied: the script is the command line only and runs the lib.
  const script = read('scripts/_map_seranking_history.mjs');
  assert.match(script, /from '\.\.\/lib\/seoHistoryMap\.js'/);
  assert.doesNotMatch(script, /export function buildPlan|INSERT INTO/, 'the mapping is not left behind in the script');
});

test('the migration: guarded, GO-separated, every table named, the mapping rules written in its header', () => {
  const m = read('db/migrations/079_seo_own_tables.sql');
  assert.match(m, /^-- TARGET DB: iadm_services\.$/m);
  for (const t of ['seo_keyword', 'seo_competitor', 'seo_prompt', 'seo_position', 'seo_ai_answer', 'seo_audit_run', 'seo_audit_issue', 'seo_feed_cost', 'seo_se_ranking_engine', 'seo_se_ranking_keyword']) {
    assert.match(m, new RegExp(`IF OBJECT_ID\\('arion\\.${t}', 'U'\\) IS NULL`), `${t} is created only when missing`);
  }
  assert.ok((m.match(/^GO\s*$/gm) || []).length >= 10, 'GO-separated');
  for (const col of ['landing_url', 'volume', 'cpc', 'competition', 'depth', 'checked_at', 'place_key', 'source_row_id']) {
    assert.match(m, new RegExp(`^\\s+${col}\\s`, 'm'), `seo_position.${col}`);
  }
  assert.match(m, /CHECK \(source IN \(N'se_ranking_history', N'feed'\)\)/);
  for (const col of ['provider', 'endpoint', 'units', 'usd', 'checked_at']) assert.match(m, new RegExp(`^\\s+${col}\\s`, 'm'), `seo_feed_cost.${col}`);
  assert.match(m, /HOW THE TWELVE MONTHS OF SE RANKING HISTORY ARE MAPPED/);
  assert.match(m, /most_rows_rule/);
  assert.match(m, /Re-runs insert nothing twice/);
  assert.match(m, /One line through the switch month/);
  assert.doesNotMatch(m, /\bDROP\s+(TABLE|COLUMN)\b/i, 'additive only');
  assert.doesNotMatch(m, /ALTER\s+TABLE\s+arion\.(se_ranking|site)\b/i, 'SE Ranking and arion.site are untouched');
  assert.doesNotMatch(m, /feed spend|directory listing management/i);
});

test('the weekly ceiling and the engine lists are in the CHECKs: no daily cadence, no Perplexity', () => {
  const m = read('db/migrations/079_seo_own_tables.sql');
  const cadenceChecks = m.match(/CHECK \(cadence IN \([^)]*\)\)/g) || [];
  assert.equal(cadenceChecks.length, 2, 'keywords and prompts');
  for (const c of cadenceChecks) {
    assert.match(c, /N'tier', N'weekly', N'monthly'/);
    assert.doesNotMatch(c, /daily/);
  }
  const ai = /CK_seo_ai_answer_engine CHECK \(engine IN \(([^)]*)\)\)/.exec(m)[1];
  assert.equal(ai, "N'google_ai_overview', N'google_ai_mode', N'chatgpt', N'gemini', N'claude'");
  assert.doesNotMatch(ai, /perplexity/);
  const classic = /CK_seo_position_engine CHECK \(engine IN \(([^)]*)\)\)/.exec(m)[1];
  assert.equal(classic, "N'google_desktop', N'google_mobile', N'bing_desktop', N'bing_mobile'");
});
