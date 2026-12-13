// UAT 12 Dec: the demo Website Analytics answer had no summary.avgSessionDuration,
// so the Overview's Avg Duration card read NaN:NaN. The demo summary must carry
// every field the live GA4 summary carries (routes/arion.js).
import test from "node:test";
import assert from "node:assert/strict";
import { demoAnalytics } from "../lib/demoData.js";

test("demo analytics summary has the live GA4 summary fields, all numbers", async () => {
  const day = (n) => { const d = new Date(); d.setUTCDate(d.getUTCDate() - n); return d; };
  const rows = [];
  for (let n = 1; n <= 30; n++) for (const p of ["/", "/services"]) rows.push({ day_utc: day(n), page_path: p, view_count: 40, unique_visitors: 30 });
  const pool = { request: () => ({ input() { return this; }, query: async () => ({ recordset: rows }) }) };
  const out = await demoAnalytics(pool, { site_id: "S1", domain: "example.com" }, 30);
  for (const k of ["totalSessions", "totalUsers", "totalPageviews", "bounceRate", "avgSessionDuration"]) {
    assert.ok(Number.isFinite(out.summary[k]), `summary.${k} is a number (${out.summary[k]})`);
  }
  for (const k of ["totalSessions", "totalUsers", "totalPageviews", "bounceRate", "avgSessionDuration"]) {
    assert.ok(Number.isFinite(out.comparison.summary[k]), `comparison.summary.${k} is a number`);
  }
  assert.equal(out.summary.avgSessionDuration, out.engagement.avgSessionDuration);
});

// UAT 13 Dec: Search Performance read "CTR 0.03%" for 279 clicks / 8,560 impressions: the demo sent
// the fraction, the live Google payload sends a percentage number (3.26) the screen prints as-is.
test("demo search performance CTR is a percentage number, like the live payload", async () => {
  const { demoSearchPerformance } = await import("../lib/demoData.js");
  const rows = [
    { query: "roof repair", page: "https://example.com/", device: "MOBILE", clicks: 200, impressions: 6000, ctr: 0.0333, position: 9.5, report_date: new Date() },
    { query: "roofer near me", page: "https://example.com/services", device: "DESKTOP", clicks: 79, impressions: 2560, ctr: 0.0309, position: 14.25, report_date: new Date() },
  ];
  const pool = { request: () => ({ input() { return this; }, query: async () => ({ recordset: rows }) }) };
  const out = await demoSearchPerformance(pool, { site_id: "S1" }, 30);
  assert.equal(out.summary.ctr, 3.26);
  assert.equal(out.breakdowns.queries[0].ctr, 3.33);
  assert.ok(Number.isInteger(out.summary.avgPosition * 100), "position rounded to 2 places");
});
