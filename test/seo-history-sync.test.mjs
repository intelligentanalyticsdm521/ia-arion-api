// The nightly copy's door and words (routes/internal/seoHistorySync.js,
// lib/seoHistorySync.js). The SQL runs for real in
// seo-history-sync-dev-db.test.mjs; here: the door's key, one run at a time,
// the plan the night may apply (no engine maps), and the History's words.
//
// MUTATIONS (run by hand 2026-10-16, each RED then restored GREEN):
//   - requireIngestKey dropped from the route     -> "refused without the key" RED
//   - nightlyPlan keeps engineMaps                 -> "drops the engine maps" RED
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createSeoHistorySyncRouter } from '../routes/internal/seoHistorySync.js';
import { nightlyPlan, historyWords } from '../lib/seoHistorySync.js';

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
