// test/spam-monitor.test.mjs — is the robot check enough? (lib/spamMonitor.js,
// routes/internal/spamMonitorTick.js; Brandon, 22 Oct 2026): the counts per
// site and overall, the reasons, what got through (passed, later marked spam
// by the business or IA), the leak rate, the flag at the settings, and the
// weekly summary to IA (once a week, a kill switch, IA only).
import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize, groupOf, flagged, thresholds, allSites, renderWeekly, FLAG_WORDS } from '../lib/spamMonitor.js';
import { runSpamWeekly, isoWeek } from '../routes/internal/spamMonitorTick.js';

const R = (codes) => JSON.stringify(codes.map((code) => ({ code, points: 5, text: code })));
const row = (o) => ({ site_id: 'S1', tenant_id: 'T1', spam_score: 0, spam_verdict: 'clean', spam_by: 'auto', spam_reasons: '[]', ...o });

test('received, stopped by reason, passed, got through, leak rate', () => {
  const rows = [
    row({ spam_score: 10, spam_verdict: 'spam', spam_reasons: R(['altcha_missing']) }),
    row({ spam_score: 20, spam_verdict: 'spam', spam_reasons: R(['trap', 'too_fast']) }),
    row({ spam_score: 10, spam_verdict: 'spam', spam_reasons: R(['too_fast']) }),
    row({ spam_score: 5, spam_verdict: 'spam', spam_reasons: R(['rate_ip']) }),
    row({ spam_score: 6, spam_verdict: 'spam', spam_reasons: R(['phrase', 'link_markup']) }),
    row({ spam_score: 2 }),
    row({ spam_score: 0 }),
    row({ spam_score: 3, spam_verdict: 'spam', spam_by: 'owner' }), // passed, then marked: got through
    row({ spam_score: 9, spam_verdict: 'clean', spam_by: 'owner', spam_reasons: R(['phrase']) }), // held, owner said not spam: still stopped by the checks
    row({ spam_score: null, spam_verdict: null }), // before the checks: never counted
  ];
  const s = summarize(rows);
  assert.equal(s.received, 9);
  assert.equal(s.stopped, 6);
  assert.deepEqual(s.byReason, { robot: 1, trap: 1, tooFast: 1, rate: 1, content: 2 });
  assert.equal(s.passed, 3);
  assert.equal(s.leaked, 1);
  assert.equal(s.leakRate, 0.3333);
  assert.equal(summarize([]).leakRate, null);
  assert.equal(groupOf([{ code: 'altcha_replayed' }, { code: 'trap' }]), 'robot', 'the robot check counts first');
});

test('the flag: more than 3 got through in a month, or a leak rate over 5% once 20 have passed; all are settings', () => {
  const t = thresholds({});
  assert.deepEqual(t, { maxLeaksPerMonth: 3, maxLeakRate: 0.05, minPassedForRate: 20 });
  assert.equal(flagged({ leaked: 3, leakRate: 0.03, passed: 100 }, t), false);
  assert.equal(flagged({ leaked: 4, leakRate: 0.01, passed: 400 }, t), true);
  assert.equal(flagged({ leaked: 4, leakRate: 0.5, passed: 8 }, t), true, 'the count counts at any volume');
  assert.equal(flagged({ leaked: 2, leakRate: 0.08, passed: 25 }, t), true);
  assert.equal(flagged({ leaked: 1, leakRate: 0.5, passed: 2 }, t), false, '1 of 2 is not a rate worth a flag');
  assert.equal(flagged({ leaked: 1, leakRate: 0.05, passed: 20 }, t), false, 'at the line is not over it');
  const strict = thresholds({ SPAM_LEAK_MAX_PER_MONTH: '0', SPAM_LEAK_RATE_MAX: '0.01', SPAM_LEAK_RATE_MIN_PASSED: '0' });
  assert.equal(flagged({ leaked: 0, leakRate: 0.02, passed: 1 }, strict), true);
  assert.equal(flagged({ leaked: 1, leakRate: 0.001, passed: 1000 }, thresholds({ SPAM_LEAK_MAX_PER_MONTH: '0' })), true, 'the count is a setting on its own');
  assert.equal(flagged({ leaked: 1, leakRate: 0.5, passed: 2 }, thresholds({ SPAM_LEAK_RATE_MIN_PASSED: '2' })), true, 'the minimum is a setting');
  assert.deepEqual(thresholds({ SPAM_LEAK_MAX_PER_MONTH: 'x', SPAM_LEAK_RATE_MAX: '7', SPAM_LEAK_RATE_MIN_PASSED: '-1' }), { maxLeaksPerMonth: 3, maxLeakRate: 0.05, minPassedForRate: 20 }, 'a bad setting falls back');
});

test('every site and overall; flagged sites first', async () => {
  const month = [
    ...Array.from({ length: 10 }, () => row({ site_id: 'A', spam_score: 1 })),
    ...Array.from({ length: 5 }, () => row({ site_id: 'B', spam_score: 1, spam_verdict: 'spam', spam_by: 'owner' })),
    row({ site_id: 'B', spam_score: 12, spam_verdict: 'spam', spam_reasons: R(['trap']) }),
  ];
  // a fixed mid-month day: in the first 8 days of a month the month start is also within the week (failed 1-8 Dec 2026)
  const nowMs = Date.UTC(2026, 9, 20, 12);
  const report = await allSites({}, { nowMs, read: async (pool, { since }) => (since.getTime() > nowMs - 8 * 86400000 ? month.slice(0, 3) : month), env: {} });
  assert.equal(report.sites[0].siteId, 'B');
  assert.equal(report.sites[0].flagged, true);
  assert.equal(report.sites[1].flagged, false);
  assert.equal(report.overall.month.received, 16);
  assert.equal(report.overall.month.leaked, 5);
  const words = renderWeekly(report, new Map([['b', 'Acme Lawn, acme.org']]));
  assert.match(words.text, /Acme Lawn, acme\.org: 5 got through of 5 passed/);
  assert.match(words.text, new RegExp(FLAG_WORDS));
  assert.match(words.subject, /1 site to look at/);
  assert.doesNotMatch(words.text, /tenant|\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/);
});

test('the weekly summary: to IA once a week, through the outbox; the kill switch; no address, no mail', async () => {
  const queued = [];
  const deps = {
    allSites: async () => ({ overall: { week: summarize([]), month: summarize([]) }, sites: [], thresholds: thresholds({}) }),
    labels: async () => ({ domains: new Map(), names: new Map() }),
    queue: async (m) => { queued.push(m); return { status: 'queued' }; },
  };
  const now = Date.parse('2026-10-26T13:00:00Z');
  const r = await runSpamWeekly({}, { env: { SPAM_MONITOR_IA_EMAIL: 'ops@ia.example' }, nowMs: now, deps });
  assert.equal(r.sent, true);
  assert.equal(queued[0].to, 'ops@ia.example');
  assert.equal(queued[0].categoryKey, 'owner_alerts');
  assert.equal(queued[0].dedupeKey, `once:spam-weekly:${isoWeek(now)}`);
  assert.equal(isoWeek(now), '2026-W44');
  assert.match(queued[0].subject, /holding/);
  const off = await runSpamWeekly({}, { env: { SPAM_MONITOR_IA_EMAIL: 'ops@ia.example', SPAM_MONITOR_WEEKLY_DISABLED: 'true' }, nowMs: now, deps });
  assert.equal(off.sent, false);
  const none = await runSpamWeekly({}, { env: {}, nowMs: now, deps });
  assert.equal(none.sent, false);
  assert.equal(queued.length, 1);
});
