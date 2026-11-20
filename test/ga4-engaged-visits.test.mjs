// test/ga4-engaged-visits.test.mjs - "Yes, engaged only" (Brandon, 20 Nov 2026): every visits number the owner sees is
// GA4 engagedSessions; the raw count is kept as ga_all_sessions / ga_channel_all_sessions.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pullGa4Monthly } from '../lib/insightsSnapshot.js';

const RAW = { sessions: 1000, engagedSessions: 200, totalUsers: 900, activeUsers: 180, newUsers: 700, engagementRate: 0.2, averageSessionDuration: 12, screenPageViews: 1500, keyEvents: 1, bounceRate: 0.8 };

/** A GA4 that answers each request with the metrics it was asked for, for one month. */
function fakeGa4(seen) {
  return async (body) => {
    seen.push(body);
    const dims = body.dimensions.map((d) => d.name);
    const dimVals = dims.map((d) => (d === 'yearMonth' ? '202611' : d === 'sessionDefaultChannelGroup' ? 'Direct' : d === 'deviceCategory' ? 'mobile' : d === 'eventName' ? 'form_submit' : 'x'));
    return { rows: [{ dimensionValues: dimVals.map((value) => ({ value })), metricValues: body.metrics.map((m) => ({ value: String(RAW[m.name] ?? 7) })) }] };
  };
}
const find = (rows, key, dimv) => rows.find((r) => r.key === key && (dimv === undefined || r.dimv === dimv));

test('ga_sessions and every *_sessions row hold ENGAGED sessions; the raw count is kept apart', async () => {
  const seen = [];
  const { rows } = await pullGa4Monthly({ ga4_property_id: '1' }, { run: fakeGa4(seen) });
  assert.equal(find(rows, 'ga_sessions').value, 200);
  assert.equal(find(rows, 'ga_all_sessions').value, 1000);
  assert.equal(find(rows, 'ga_channel_sessions', 'Direct').value, 200);
  assert.equal(find(rows, 'ga_channel_all_sessions', 'Direct').value, 1000);
  assert.equal(find(rows, 'ga_device_sessions', 'mobile').value, 200);
  assert.equal(find(rows, 'ga_source_sessions').value, 200);
  assert.equal(find(rows, 'ga_page_sessions').value, 200);
  assert.equal(find(rows, 'ga_country_sessions').value, 200);
  assert.equal(find(rows, 'ga_users').value, 180, 'users who had an engaged session');
  assert.ok(find(rows, 'ga_new_users').value <= find(rows, 'ga_sessions').value, 'new people who stayed never outnumber the engaged visits');
});

test('the conversion rate is per engaged visit, and no request still asks for plain sessions as THE visits number', async () => {
  const seen = [];
  const { rows } = await pullGa4Monthly({ ga4_property_id: '1' }, { run: fakeGa4(seen) });
  const conv = find(rows, 'ga_conversions').value;
  assert.equal(find(rows, 'ga_conversion_rate').value, Number(((conv / 200) * 100).toFixed(2)));
  for (const b of seen) {
    const names = b.metrics.map((m) => m.name);
    if (names.includes('sessions')) assert.ok(names.includes('engagedSessions'), `a request for sessions also asks engagedSessions: ${names}`);
  }
});

test('the live GA4 analytics route asks for engagedSessions wherever it asked for sessions', () => {
  const src = fs.readFileSync(new URL('../routes/arion.js', import.meta.url), 'utf8');
  assert.match(src, /const asEngaged = /);
  assert.match(src, /body: JSON\.stringify\(asEngaged\(body\)\)/);
  assert.match(src, /orderBys: body\.orderBys\.map/, 'an order-by on sessions follows the metric, or GA4 refuses the request');
});

test('owner-facing report labels say Visits, not Sessions', () => {
  const m = fs.readFileSync(new URL('../lib/arionMetrics.js', import.meta.url), 'utf8');
  assert.ok(!/primaryLabel: 'Sessions'/.test(m));
  assert.ok(!/Sessions by (Device|City)/.test(m));
});
