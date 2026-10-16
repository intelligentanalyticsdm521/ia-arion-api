/**
 * The monthly rank numbers (lib/insightsSnapshot.js aggregateSeRankingMonthly
 * and lib/seoOwn/rankMetricsMonthly.js readRankMetricsMonthly) read OUR
 * readings (arion.seo_position) when the site has any, grouped by keyword id
 * and never by source, and the old history table when it has none (the side
 * by side month). Database stubbed: the statements sent are checked. The real
 * SQL across the switch month runs in test/seo-rank-aggregation-dev-db.test.mjs.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aggregateSeRankingMonthly } from '../lib/insightsSnapshot.js';
import { readRankMetricsMonthly } from '../lib/seoOwn/rankMetricsMonthly.js';

const SITE = { site_id: '11111111-2222-4333-8444-555555555555', tenant_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' };

function pool({ ownEngine = null, oldEngine = null } = {}) {
  const sent = [];
  return {
    sent,
    request() {
      const inputs = {};
      const r = {
        input(n, _t, v) { inputs[n] = v; return r; },
        async query(q) {
          sent.push({ q: String(q), inputs: { ...inputs } });
          if (/SELECT TOP 1 engine FROM arion\.seo_position/.test(q)) return { recordset: ownEngine ? [{ engine: ownEngine }] : undefined };
          if (/SELECT TOP 1 site_engine_id FROM arion\.se_ranking_position_history/.test(q)) return { recordset: oldEngine ? [{ site_engine_id: oldEngine }] : [] };
          return { recordset: [], rowsAffected: [3] };
        },
      };
      return r;
    },
  };
}

const groupBy = (q) => (q.match(/GROUP BY([^)]*\)[^\n]*)/g) || []).join(' | ');

test('aggregation: a site with our readings is counted from them by keyword id on its main engine, never by source', async () => {
  const p = pool({ ownEngine: 'google_desktop', oldEngine: '11' });
  const n = await aggregateSeRankingMonthly(p, SITE);
  assert.equal(n, 3);
  const merge = p.sent.find((s) => /MERGE arion\.metric_monthly/.test(s.q));
  assert.match(merge.q, /FROM arion\.seo_position p/);
  assert.doesNotMatch(merge.q, /se_ranking_position_history/, 'the old table is not read');
  assert.equal(merge.inputs.eng, 'google_desktop');
  assert.match(merge.q, /GROUP BY DATEFROMPARTS\(YEAR\(p\.checked_for\), MONTH\(p\.checked_for\), 1\), p\.seo_keyword_id\n/);
  assert.doesNotMatch(groupBy(merge.q), /source/, 'one line per keyword whatever the source');
  assert.match(merge.q, /'ours' src/);
  assert.equal(merge.inputs.tid, SITE.tenant_id);
  assert.ok(!p.sent.some((s) => /se_ranking_position_history/.test(s.q)), 'no statement names the old table');
});

test('aggregation: a site with no readings of ours is counted from the old history table as before', async () => {
  const p = pool({ ownEngine: null, oldEngine: '11' });
  await aggregateSeRankingMonthly(p, SITE);
  const merge = p.sent.find((s) => /MERGE arion\.metric_monthly/.test(s.q));
  assert.match(merge.q, /FROM arion\.se_ranking_position_history/);
  assert.equal(merge.inputs.eng, '11');
  assert.match(merge.q, /'seranking' src/);
});

test('aggregation: no readings anywhere writes nothing', async () => {
  const p = pool();
  assert.equal(await aggregateSeRankingMonthly(p, SITE), 0);
  assert.ok(!p.sent.some((s) => /MERGE/.test(s.q)));
});

test('aggregation: the "do we have readings" check names our table only when it exists (before migration 079 it reads as none)', async () => {
  const p = pool();
  await aggregateSeRankingMonthly(p, SITE);
  assert.match(p.sent[0].q, /IF OBJECT_ID\(N'arion\.seo_position', N'U'\) IS NOT NULL/);
});

test('rank metrics (visibility, share of top 10, gap): our readings by keyword id when the site has them, else the old table', async () => {
  const ours = pool({ ownEngine: 'google_desktop' });
  await readRankMetricsMonthly(ours, SITE);
  const q = ours.sent[1].q;
  assert.match(q, /FROM arion\.seo_position/);
  assert.match(q, /keyword_id = seo_keyword_id/);
  assert.doesNotMatch(groupBy(q), /source/);
  const old = pool({ ownEngine: null, oldEngine: '11' });
  await readRankMetricsMonthly(old, SITE);
  assert.match(old.sent[2].q, /FROM arion\.se_ranking_position_history/);
});
