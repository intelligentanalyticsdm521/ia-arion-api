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
