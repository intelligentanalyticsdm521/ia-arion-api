// The nightly copy's door and words (routes/internal/seoHistorySync.js,
// lib/seoHistorySync.js). The SQL runs for real in
// seo-history-sync-dev-db.test.mjs; here: the door's key, one run at a time,
// the plan the night may apply (no engine maps), and the History's words.
//
// MUTATIONS (run by hand 2026-10-16, each RED then restored GREEN):
//   - requireIngestKey dropped from the route     -> "refused without the key" RED
//   - nightlyPlan keeps engineMaps                 -> "drops the engine maps" RED
//   - the switched-off check removed               -> "left out of the nightly copy" RED
//   - buildPlan ignores mapEngines: false          -> "plans keywords only on mapped engines" RED (skeptic pass)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createSeoHistorySyncRouter } from '../routes/internal/seoHistorySync.js';
import { nightlyPlan, historyWords, runNightlyHistorySync } from '../lib/seoHistorySync.js';
import { buildPlan } from '../lib/seoHistoryMap.js';

async function call(app, { key } = {}) {
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/internal/seo-history-sync/tick`, {
      method: 'POST', headers: key ? { 'x-arion-ingest-key': key } : {},
    });
    return { status: res.status, body: await res.json() };
  } finally { server.close(); }
}

function appWith(run) {
  const app = express();
  app.use('/internal/seo-history-sync', createSeoHistorySyncRouter({ getPool: async () => ({}), run }));
  return app;
}

test('the door is refused without the key, and runs the copy with it', async () => {
  const before = process.env.ARION_INGEST_KEY;
  process.env.ARION_INGEST_KEY = 'secret-for-test';
  try {
    let ran = 0;
    const app = appWith(async () => { ran++; return { sites: 1, copied: 3 }; });
    assert.equal((await call(app)).status, 401, 'refused without the key');
    assert.equal((await call(app, { key: 'wrong' })).status, 401);
    assert.equal(ran, 0);
    const ok = await call(app, { key: 'secret-for-test' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.summary.copied, 3);
    assert.equal(ran, 1);
    delete process.env.ARION_INGEST_KEY;
    assert.equal((await call(app, { key: 'secret-for-test' })).status, 503, 'with no key set, every call is refused');
  } finally {
    if (before === undefined) delete process.env.ARION_INGEST_KEY; else process.env.ARION_INGEST_KEY = before;
  }
});

test('the night drops the engine maps (only the hand run makes a first mapping)', () => {
  const plan = { engineMaps: [{ siteId: 's', engine: 'google_desktop' }], keywordCreates: [], keywordMaps: [], competitorCreates: [], counts: { enginesToMap: 1, held: {} }, perSite: [] };
  const night = nightlyPlan(plan);
  assert.deepEqual(night.engineMaps, [], 'drops the engine maps');
  assert.equal(night.counts.enginesToMap, 0);
  assert.equal(plan.engineMaps.length, 1, 'the plan it was given is not changed');
});

test('the History words are plain and name no vendor', () => {
  assert.equal(historyWords({ positions: 0 }), 'Nightly copy from the earlier tracker: nothing new to copy.');
  assert.equal(historyWords({ positions: 1 }), 'Nightly copy from the earlier tracker: 1 new reading copied in.');
  assert.match(historyWords({ positions: 12, keywords: 2 }), /12 new readings copied in\. 2 keywords added from it\.$/);
  for (const w of [historyWords({ positions: 5, keywords: 1 }), historyWords({})]) {
    assert.doesNotMatch(w, /SE Ranking|seranking|tenant|feed/i);
  }
});

test('a site switched off SE Ranking is left out of the nightly copy', async () => {
  const asked = [];
  const pool = {
    request() {
      const r = {
        input() { return r; },
        async query(text) {
          const tag = (/\/\* (\w+:\w+) \*\//.exec(text) || [])[1];
          asked.push(tag);
          if (tag === 'historySync:moved_sites') return { recordset: [{ site_id: 'S1', tenant_id: 'T1' }] };
          if (tag === 'historySync:site') return { recordset: [{ site_id: 'S1', seo_se_ranking_off_at: new Date('2026-11-20T00:00:00Z') }] };
          throw new Error(`a switched-off site must not be copied for: ${tag || text.slice(0, 60)}`);
        },
      };
      return r;
    },
  };
  const s = await runNightlyHistorySync(pool, {});
  assert.equal(s.switchedOff, 1);
  assert.equal(s.copied, 0);
  assert.equal(s.failed, 0);
  assert.deepEqual(asked, ['historySync:moved_sites', 'historySync:site']);
});

test('without engine mapping the plan holds a keyword read only on an unmapped engine (never created)', () => {
  // The hand run mapped engine 12 by hand; engine 11 now has the most rows, so
  // the main-engine rule would map it as Google desktop. Keyword 503 is read
  // only on engine 11.
  const snap = {
    groups: [
      { tenant_id: 'T', site_id: 'S', se_project_id: 'P', site_engine_id: '12', keyword_id: '501', rows_total: 1, own_rows: 1, rows_moved: 1, last_for: '2026-10-01', keyword: 'gutter cleaning' },
      { tenant_id: 'T', site_id: 'S', se_project_id: 'P', site_engine_id: '11', keyword_id: '501', rows_total: 3, own_rows: 3, rows_moved: 0, last_for: '2026-10-03', keyword: 'gutter cleaning' },
      { tenant_id: 'T', site_id: 'S', se_project_id: 'P', site_engine_id: '11', keyword_id: '503', rows_total: 2, own_rows: 2, rows_moved: 0, last_for: '2026-10-02', keyword: 'gutter repair' },
    ],
    competitors: [],
    engineMap: [{ site_id: 'S', site_engine_id: '12', engine: 'google_mobile', place_key: '', mapped_by: 'by_hand' }],
    keywordMap: [{ site_id: 'S', se_keyword_id: '501', seo_keyword_id: 1 }],
    keywords: [{ seo_keyword_id: 1, site_id: 'S', keyword: 'gutter cleaning', place_key: '', se_ranking_keyword_id: '501' }],
    seoCompetitors: [],
  };
  const hand = buildPlan(snap, { engineLists: null });
  assert.equal(hand.engineMaps.length, 1, 'the hand run would map the main engine');
  assert.equal(hand.keywordCreates.length, 1, 'and create keyword 503 on it');
  const night = buildPlan(snap, { engineLists: null, mapEngines: false });
  assert.equal(night.engineMaps.length, 0);
  assert.equal(night.keywordCreates.length, 0, 'plans keywords only on mapped engines');
  assert.equal(night.counts.held.engine_not_mapped, 5, 'the readings on the unmapped engine are held');
  assert.equal(night.counts.toMove, 0);
});
