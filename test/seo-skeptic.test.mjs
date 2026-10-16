// test/seo-skeptic.test.mjs - the holes the skeptic pass of 16 Oct 2026 found
// in the SEO Phase 1 free sources (scope SCOPE_SEO_TOOLS_WITHOUT_SERANKING
// section 6), executed with the database stubbed.
//
//   CWV  a Core Web Vitals number that falls back to the lab test is labelled
//        lab (from: 'lab'), and "passing" is never claimed off a lab number:
//        before, a site with real-visitor INP and CLS but no field LCP showed
//        the lab LCP under "What real Chrome visitors got" and could "pass".
//
// Mutations: node scripts/dev/seo-skeptic-mutation-check.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strategyCard, readCoreWebVitals } from '../lib/seoOwn/coreWebVitals.js';

const ROW = (o = {}) => ({
  run_date: new Date('2026-10-01T00:00:00Z'), strategy: 'mobile', performance_score: 88,
  lcp_ms: 1900, inp_ms: null, cls_score: 0.01, fcp_ms: 900, tbt_ms: 90,
  crux_url_json: null, crux_origin_json: null, created_at: new Date('2026-10-01T05:00:00Z'), ...o,
});

test('CWV: field data missing one metric labels the lab stand-in and claims no pass', () => {
  // Google has real-visitor INP and CLS for the page, but no LCP.
  const card = strategyCard(ROW({ crux_url_json: JSON.stringify({ inp: { percentile: 120, category: 'FAST' }, cls: { percentile: 2, category: 'FAST' } }) }));
  assert.equal(card.source, 'field_page');
  assert.deepEqual(card.metrics.inp, { p75: 120, rating: 'good', from: 'field' });
  assert.deepEqual(card.metrics.cls, { p75: 0.02, rating: 'good', from: 'field' });
  assert.deepEqual(card.metrics.lcp, { p75: 1900, rating: 'good', from: 'lab' }, 'the LCP shown is the lab test, and says so');
  assert.equal(card.passing, null, 'all three look good, but one is a lab number: no pass is claimed');
});

test('CWV: all three real-visitor numbers good is a pass; one poor is a fail', () => {
  const good = strategyCard(ROW({ crux_url_json: JSON.stringify({ lcp: { percentile: 2000, category: 'FAST' }, inp: { percentile: 100, category: 'FAST' }, cls: { percentile: 1, category: 'FAST' } }) }));
  assert.equal(good.passing, true);
  const poor = strategyCard(ROW({ crux_url_json: JSON.stringify({ lcp: { percentile: 5000, category: 'SLOW' }, inp: { percentile: 100, category: 'FAST' }, cls: { percentile: 1, category: 'FAST' } }) }));
  assert.equal(poor.passing, false);
});

test('CWV: a lab-only test labels every number lab and shows no INP', async () => {
  const pool = { request() { const r = { input() { return r; }, async query() { return { recordset: [ROW()] }; } }; return r; } };
  const out = await readCoreWebVitals(pool, { tenantId: 'T', siteId: 'S' });
  assert.equal(out.source, 'lab');
  assert.equal(out.metrics.lcp.from, 'lab');
  assert.equal(out.metrics.cls.from, 'lab');
  assert.equal(out.metrics.inp, null);
  assert.equal(out.passing, null);
});

test('Market Monitor page changes: a size that was not measured stays null, never 0 % (defect 5, read side)', async () => {
  // The route is inline in routes/arion.js; its row mapping is read from the source.
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../routes/arion.js', import.meta.url), 'utf8');
  assert.match(src, /changeMagnitude: p\.change_magnitude == null \? null : Number\(p\.change_magnitude\),/);
  assert.doesNotMatch(src, /changeMagnitude: Number\(p\.change_magnitude\) \|\| 0/);
});
