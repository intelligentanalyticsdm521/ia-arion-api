// lib/seoOwn/coreWebVitals.js — the Search > Core Web Vitals page, from the
// PageSpeed results we already store.
//
// The defect (scope section 6, item 2): the page printed "--" for LCP, INP and
// CLS on every site, and its only route asked Google's separate Chrome UX
// Report API with a key that is not configured, while every PageSpeed run
// (monthly, on onboarding, and on demand from Website > Performance) already
// saves the real-visitor numbers (CrUX field data) beside the lab numbers in
// arion.site_pagespeed_snapshot. This reads those rows; it calls nothing.
//
// Which number is shown, per strategy (mobile, desktop), best first:
//   1. field data for the page itself (crux_url_json): real Chrome visitors to
//      the home page over the last 28 days, 75th percentile;
//   2. field data for the whole site (crux_origin_json) when the page alone has
//      too few visitors;
//   3. the lab test (lcp_ms, cls_score, and total blocking time standing in for
//      INP, which a lab test cannot measure), labelled as a lab test.
// Ratings use Google's published thresholds (good / needs improvement / poor).

import sql from 'mssql';

export const THRESHOLDS = Object.freeze({
  lcp: { good: 2500, poor: 4000 },   // milliseconds
  inp: { good: 200, poor: 500 },     // milliseconds
  cls: { good: 0.1, poor: 0.25 },    // unitless
  tbt: { good: 200, poor: 600 },     // milliseconds, the lab stand-in for INP
});

const CATEGORY_TO_RATING = { FAST: 'good', AVERAGE: 'needs_improvement', SLOW: 'poor' };

/** good | needs_improvement | poor for a value against a metric's thresholds; null for no value. */
export function rateValue(metric, value) {
  const t = THRESHOLDS[metric];
  if (!t || value == null || !Number.isFinite(Number(value))) return null;
  const v = Number(value);
  if (v <= t.good) return 'good';
  if (v <= t.poor) return 'needs_improvement';
  return 'poor';
}

function parseJson(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(raw); } catch { return null; }
}

/**
 * One stored CrUX blob (lib/pagespeed.js extractCrux) -> { lcp, inp, cls } with
 * p75 in display units, or null when the blob holds none of the three.
 * PSI reports CLS as the score x 100 (10 means 0.10), so it is divided back.
 */
export function fieldMetrics(blob) {
  const b = parseJson(blob);
  if (!b) return null;
  const one = (m, scale = 1) => {
    const v = b[m];
    if (!v || v.percentile == null) return null;
    const p75 = Number(v.percentile) / scale;
    if (!Number.isFinite(p75)) return null;
    return { p75: scale === 1 ? Math.round(p75) : Number(p75.toFixed(2)), rating: CATEGORY_TO_RATING[String(v.category || '').toUpperCase()] || rateValue(m, p75) };
  };
  const out = { lcp: one('lcp'), inp: one('inp'), cls: one('cls', 100) };
  return out.lcp || out.inp || out.cls ? out : null;
}

/** The lab numbers of one snapshot row in display units. */
export function labMetrics(row) {
  const lcp = row.lcp_ms != null ? Number(row.lcp_ms) : null;
  const cls = row.cls_score != null ? Number(row.cls_score) : null;
  const inp = row.inp_ms != null ? Number(row.inp_ms) : null;
  const tbt = row.tbt_ms != null ? Number(row.tbt_ms) : null;
  return {
    lcp: lcp != null ? { p75: lcp, rating: rateValue('lcp', lcp) } : null,
    inp: inp != null ? { p75: inp, rating: rateValue('inp', inp) } : null,
    cls: cls != null ? { p75: Number(cls.toFixed(3)), rating: rateValue('cls', cls) } : null,
    tbt: tbt != null ? { value: tbt, rating: rateValue('tbt', tbt) } : null,
  };
}

const ymd = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d || '').slice(0, 10) || null);

/** One strategy's card from its newest snapshot row. */
export function strategyCard(row) {
  if (!row) return null;
  const page = fieldMetrics(row.crux_url_json);
  const site = page ? null : fieldMetrics(row.crux_origin_json);
  const lab = labMetrics(row);
  const field = page || site;
  const source = page ? 'field_page' : site ? 'field_site' : 'lab';
  // Each number says where it came from (from: 'field' | 'lab'): when Google
  // has real-visitor data for some metrics but not all, the missing ones fall
  // back to the lab test and are labelled so, never shown as real visitors'.
  const pick = (k) => {
    if (field && field[k]) return { ...field[k], from: 'field' };
    if (k !== 'inp' && lab[k]) return { ...lab[k], from: 'lab' };
    return null;
  };
  const metrics = { lcp: pick('lcp'), inp: pick('inp'), cls: pick('cls') };
  const all = [metrics.lcp, metrics.inp, metrics.cls];
  // "Passing" is Google's own rule: all three FIELD numbers good. A lab number
  // cannot pass or fail Core Web Vitals, so any lab stand-in says null rather
  // than a guess.
  const passing = all.every((m) => m && m.from === 'field')
    ? all.every((m) => m.rating === 'good')
    : null;
  return {
    strategy: row.strategy || null,
    testedOn: ymd(row.run_date),
    source,
    metrics,
    lab,
    passing,
    performanceScore: row.performance_score ?? null,
  };
}

/**
 * Everything the page shows for one site, from stored PageSpeed rows only.
 * @param {object} pool  mssql pool (or a fake with request().input().query())
 * @param {{ tenantId: string, siteId: string }} who
 */
export async function readCoreWebVitals(pool, { tenantId, siteId }) {
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .query(`
      SELECT TOP 24 run_date, strategy, performance_score, lcp_ms, inp_ms, cls_score, fcp_ms, tbt_ms,
             crux_url_json, crux_origin_json, created_at
        FROM arion.site_pagespeed_snapshot
       WHERE tenant_id = @tenantId AND site_id = @siteId
       ORDER BY run_date DESC, created_at DESC`);
  const rows = r.recordset || [];
  if (!rows.length) {
    return {
      status: 'no_test',
      message: 'No speed test has been run for this website yet. Run one from Website > Performance; the results show here when it finishes.',
      strategies: { mobile: null, desktop: null },
      metrics: { lcp: null, inp: null, cls: null },
      history: [],
    };
  }
  const newest = (s) => rows.find((x) => String(x.strategy || 'desktop').toLowerCase() === s) || null;
  const mobile = strategyCard(newest('mobile'));
  const desktop = strategyCard(newest('desktop'));
  // The headline row: mobile first (Google ranks on mobile), real visitors before lab.
  const headline = [mobile, desktop].filter(Boolean).sort((a, b) => (a.source === 'lab') - (b.source === 'lab'))[0];
  return {
    status: 'ok',
    testedOn: headline.testedOn,
    headlineStrategy: headline.strategy,
    source: headline.source,
    metrics: headline.metrics,
    passing: headline.passing,
    strategies: { mobile, desktop },
    history: rows.map((x) => ({
      runDate: ymd(x.run_date),
      strategy: x.strategy || null,
      performanceScore: x.performance_score ?? null,
      lcpMs: x.lcp_ms ?? null,
      clsScore: x.cls_score != null ? Number(x.cls_score) : null,
      tbtMs: x.tbt_ms ?? null,
    })),
  };
}
