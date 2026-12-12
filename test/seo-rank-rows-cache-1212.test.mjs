// D-SEO-PAGES-COLD-LOAD-20S: Competitors and Market Monitor share one read of the 30-day window.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRankRowsCache, movesFromRows, readRankRowsShared } from '../lib/seoOwn/rankRead.js';

test('concurrent calls for one key share one read; a failed read is not kept', async () => {
  const cache = createRankRowsCache({ ttlMs: 0 });
  let n = 0; let release;
  const gate = new Promise((r) => { release = r; });
  const load = async () => { n += 1; await gate; return [1, 2, 3]; };
  const a = cache.get('k', load); const b = cache.get('k', load);
  release();
  assert.deepEqual(await a, [1, 2, 3]); assert.deepEqual(await b, [1, 2, 3]);
  assert.equal(n, 1);
  await cache.get('k', async () => { n += 1; return []; });
  assert.equal(n, 2, 'ttl 0 keeps nothing once the read is done');
  await assert.rejects(cache.get('bad', async () => { throw new Error('boom'); }), /boom/);
  assert.deepEqual(await cache.get('bad', async () => ['ok']), ['ok'], 'the failure was not cached');
});

test('within the ttl a later call reuses the rows; after it, it reads again', async () => {
  let t = 1000; const cache = createRankRowsCache({ ttlMs: 120000, now: () => t });
  let n = 0; const load = async () => { n += 1; return [n]; };
  assert.deepEqual(await cache.get('k', load), [1]);
  t += 60000; assert.deepEqual(await cache.get('k', load), [1]);
  t += 61000; assert.deepEqual(await cache.get('k', load), [2]);
});

test('readRankRowsShared keys by business, site and start day', async () => {
  const cache = createRankRowsCache({ ttlMs: 120000 }); const starts = [];
  const pool = { request() { const r = { input(n, t, v) { if (n === 'start') starts.push(v); return r; }, async query() { return { recordset: [{ x: 1 }] }; } }; return r; } };
  await readRankRowsShared(pool, { tenantId: 't', siteId: 's', start: '2026-11-12' }, cache);
  await readRankRowsShared(pool, { tenantId: 't', siteId: 's', start: '2026-11-12' }, cache);
  await readRankRowsShared(pool, { tenantId: 't', siteId: 'other', start: '2026-11-12' }, cache);
  assert.equal(starts.length, 2);
});

test('movesFromRows: first against last reading per series, five places or more, own rows ignored', () => {
  const row = (kw, dom, day, h, pos, eng = 'google_desktop', place = '') => ({ seo_keyword_id: kw, keyword: `k${kw}`, engine: eng, place_key: place, competitor_domain: dom, checked_for: new Date(`${day}T00:00:00Z`), checked_at: new Date(`${day}T0${h}:00:00Z`), position: pos });
  const rows = [
    row(1, 'Rival.test', '2026-10-15', 6, 4), row(1, 'rival.test', '2026-10-01', 6, 12), row(1, 'rival.test', '2026-10-08', 6, 9),
    row(1, 'small.test', '2026-10-01', 6, 5), row(1, 'small.test', '2026-10-15', 6, 3),
    row(2, 'drop.test', '2026-10-01', 6, 3), row(2, 'drop.test', '2026-10-15', 6, null),
    row(1, null, '2026-10-01', 6, 50), row(1, null, '2026-10-15', 6, 1),
    row(3, 'rival.test', '2026-10-01', 6, 20, 'google_local', 'Ames, IA'), row(3, 'rival.test', '2026-10-15', 6, 8, 'google_local', 'Ames, IA'),
  ];
  const moves = movesFromRows(rows);
  assert.deepEqual(moves.map((m) => [m.keywordId, m.competitorDomain, m.engineId, m.positionChange, m.direction]),
    [[3, 'rival.test', 'google_local@Ames, IA', 12, 'up'], [1, 'rival.test', 'google_desktop', 8, 'up'], [2, 'drop.test', 'google_desktop', -3, 'down']].filter((m) => Math.abs(m[3]) >= 5));
  assert.equal(moves.length, 2);
});
