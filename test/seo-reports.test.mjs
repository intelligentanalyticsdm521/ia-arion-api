// SEO > Reports (scope SEO sections 3 "Reports" and 5.7): the report builder
// (pure, from stubbed rows), the schedule and the send path (stubbed mail),
// the PDF (painted for real, and the route's PDF call with the painter
// stubbed), and the Reports routes over HTTP with a fake store.
//
// MUTATIONS (run by hand 2026-10-16; each RED on the named test, restored, GREEN):
//   M1 lib/seoReport/build.js rankingsSection label REPORT_WORDS.visibilityLabel
//      -> 'Search visibility (SE Ranking)'           -> "B1 ... labelled ours" RED
//   M2 lib/seoReport/send.js `if (emailDisabled(env)) return ...` removed
//                                                     -> "S1 the gates" RED
//   M3 lib/seoReport/runner.js `if (!made.claimed) {` -> `if (false) {`
//                                                     -> "R2 a report already claimed" RED
//   M4 lib/seoReport/paint.js PDF info Producer: maker -> undefined
//                                                     -> "P1 the PDF" RED
// Skeptic pass (2026-10-16; each RED on the named test, restored, GREEN):
//   M5 lib/seoReport/store.js claim's failed-row reclaim skipped (fake store
//      mirrors it) -> "R5" RED: the failed period was taken and moved on unsent
//   M6 lib/seoReport/runner.js the refused schedule's advance removed -> "R6" RED
//   M7 lib/seoReport/paint.js linkMoves back to `${n || 0} new` -> "L1" RED
//   M8 lib/seoReport/read.js the earlier tracker's fallback put back -> "L1" RED
import "./helpers/closePools.mjs";
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';

import { buildSeoReport, periodFor, periodWords, nextDueAfter, firstDueOn, REPORT_WORDS } from '../lib/seoReport/build.js';
import { renderSeoReportPdf, renderSeoReportEmail, reportRows } from '../lib/seoReport/paint.js';
import { sendSeoReport, cleanRecipients, REPORT_EMAIL_CATEGORY } from '../lib/seoReport/send.js';
import { runSeoReportTick, makeReport } from '../lib/seoReport/runner.js';
import { createSeoReportsRouter, pdfFileName, SCHEDULE_WORDS } from '../routes/arion/seoReports.js';
import { GateUnavailable } from '../lib/notificationGate.js';

const VENDOR = /se ?ranking|seranking|dataforseo|domain trust|domain authority|\bmoz\b|ahrefs|semrush|majestic|pdfkit/i;
const SITE_ID = '5a7e0000-0000-4000-8000-0000000000c1';
const TENANT = '7e000000-0000-4000-8000-0000000000c1';

const kw = (keyword, cur, prev) => ({ keywordId: keyword, keyword, currentPosition: cur, previousPosition: prev, positionChange: prev && cur ? prev - cur : 0, searchVolume: 100 });
const stats = (visibilityScore, avgPosition, top10Count, totalKeywords, jumped = 0, dropped = 0) => ({
  visibilityScore, avgPosition, top10Count, totalKeywords, rankingKeywords: totalKeywords, buckets: { top1: 1 }, movers: { jumped, dropped, unchanged: 0 },
});

function inputs() {
  return {
    rank: {
      current: { keywords: [kw('emergency plumber', 3, 9), kw('drain repair', 12, 8), kw('water heater', 5, 5)], stats: stats(42.5, 7, 2, 3, 1, 1) },
      prior: { keywords: [kw('emergency plumber', 9, 9)], stats: stats(30, 9, 1, 3) },
    },
    audit: {
      latest: { score: 81, pages_crawled: 40, errors_found: 2, warnings_found: 5, notices_found: 9, finished_at: '2026-09-28T04:00:00Z',
        summary_json: JSON.stringify({ issueTypes: [{ key: 'title_missing', name: 'Pages with no title', severity: 'error', pages: 2 }, { key: 'slow', name: 'Slow pages', severity: 'warning', pages: 4 }] }) },
      previous: { score: 75, summary_json: JSON.stringify({ issueTypes: [{ key: 'title_missing', name: 'Pages with no title', severity: 'error', pages: 3 }, { key: 'broken_links', name: 'Broken links', severity: 'error', pages: 1 }] }) },
    },
    links: { snapshot: { checkedOn: '2026-09-20', referringDomains: 31, newDomains: 3, lostDomains: 1 }, strength: { score: 44, priorScore: 40, checkedOn: '2026-09-20' } },
    ai: [
      { engineId: 'google_ai_overview', label: 'Google AI Overviews', current: { answers: 10, mentions: 4, linked: 2, visibility: 35 }, prior: { answers: 10, visibility: 30 } },
      { engineId: 'google_ai_mode', label: 'Google AI Mode', current: { answers: 0, mentions: 0, linked: 0, visibility: null }, prior: { answers: 0 } },
      { engineId: 'chatgpt', label: 'ChatGPT', current: { answers: 5, mentions: 5, linked: 0, visibility: 90 }, prior: { answers: 0 } },
    ],
    aiEngines: ['google_ai_overview', 'google_ai_mode'],
    keywordsAdded: 2,
  };
}

const AGENCY = { name: 'Northfield Marketing', phone: '555-0100', website: 'https://northfield.example', logoUrl: null, colours: { primary: '#123456' } };
const PERIOD = periodFor('monthly', new Date('2026-10-16T12:00:00Z'));
const model = () => buildSeoReport({ site: { domain: 'https://www.client.example/', seo_addon_tier: 'growth' }, businessName: 'Client Plumbing', agency: AGENCY, period: PERIOD, ...inputs(), now: new Date('2026-10-16T12:00:00Z') });

// ── the builder ─────────────────────────────────────────────────────────────

test('B0 the periods: last full month, last full week (Monday to Sunday), the 30 days to yesterday, and the next due days', () => {
  assert.deepEqual(PERIOD, { start: '2026-09-01', end: '2026-09-30', priorStart: '2026-08-01', priorEnd: '2026-08-31', label: '1 to 30 September 2026' });
  const w = periodFor('weekly', new Date('2026-10-16T12:00:00Z')); // a Friday
  assert.equal(w.start, '2026-10-05');
  assert.equal(w.end, '2026-10-11');
  assert.equal(w.priorStart, '2026-09-28');
  assert.equal(w.label, '5 to 11 October 2026');
  const h = periodFor('last30', new Date('2026-10-16T12:00:00Z'));
  assert.equal(h.end, '2026-10-15');
  assert.equal(h.start, '2026-09-16');
  assert.equal(periodWords('2026-12-28', '2027-01-03'), '28 December 2026 to 3 January 2027');
  // D-SEO-REPORT-CADENCE-NOT-BY-TIER: reports go out on Mondays; monthly is the
  // first Monday of the month (1 Nov 2026 is a Sunday).
  assert.equal(nextDueAfter('monthly', '2026-09-30'), '2026-11-02');
  assert.equal(nextDueAfter('weekly', '2026-10-11'), '2026-10-19');
  assert.equal(firstDueOn('monthly', new Date('2026-10-16T00:00:00Z')), '2026-11-02');
  assert.equal(firstDueOn('weekly', new Date('2026-10-16T00:00:00Z')), '2026-10-19');
  assert.equal(firstDueOn('weekly', new Date('2026-10-19T00:00:00Z')), '2026-10-26', 'a schedule made on a Monday starts next Monday');
});

test('B1 every section comes from our rows and is labelled ours; the agency and the client are named; no vendor anywhere', () => {
  const m = model();
  assert.equal(m.title, 'SEO report for Client Plumbing');
  assert.equal(m.site.domain, 'www.client.example');
  assert.equal(m.agency.name, 'Northfield Marketing');
  assert.equal(m.rankings.label, 'Search visibility (ours)');
  assert.equal(m.rankings.visibility, 42.5);
  assert.equal(m.rankings.visibilityChange, 12.5);
  assert.equal(m.rankings.avgPositionChange, 2, 'average position 9 -> 7 is up 2');
  assert.equal(m.rankings.top10Change, 1);
  assert.equal(m.audit.label, 'Our audit score');
  assert.equal(m.audit.score, 81);
  assert.equal(m.audit.scoreChange, 6);
  assert.deepEqual(m.audit.topIssues.map((t) => t.name), ['Pages with no title', 'Slow pages']);
  assert.deepEqual(m.audit.newIssues.map((t) => t.name), ['Slow pages']);
  assert.deepEqual(m.audit.fixedIssues.map((t) => t.name), ['Broken links']);
  assert.equal(m.links.label, 'Link strength (ours)');
  assert.equal(m.links.strength, 44);
  assert.equal(m.links.strengthChange, 4);
  assert.equal(m.ai.label, 'AI visibility (ours)');
  assert.deepEqual(m.ai.engines.map((e) => e.label), ['Google AI Overviews'], 'an engine never checked has no row; an engine the plan does not include is left out');
  assert.equal(m.ai.overall, 35);
  assert.equal(m.movers.up[0].keyword, 'emergency plumber');
  assert.equal(m.movers.down[0].keyword, 'drain repair');
  assert.ok(m.changes.some((s) => /Search visibility \(ours\) went up 12.5 points to 42.5/.test(s)), m.changes.join(' | '));
  assert.ok(m.changes.includes('1 more keyword reached page one.'));
  assert.ok(m.changes.includes('2 new keywords started being tracked.'));
  assert.ok(m.changes.includes('3 new websites started linking to yours.'));
  assert.ok(m.changes.includes('1 kind of issue found before is fixed.'));
  assert.doesNotMatch(JSON.stringify(m), VENDOR);
});

test('B2 a section with nothing behind it says so in words, never a made-up zero', () => {
  const m = buildSeoReport({ site: { domain: 'empty.example', seo_addon_tier: 'starter' }, businessName: '', agency: {}, period: PERIOD, rank: { current: { keywords: [], stats: stats(0, null, 0, 0) }, prior: null }, audit: { latest: null }, links: { snapshot: null, strength: null }, ai: [], aiEngines: [] });
  assert.equal(m.title, 'SEO report for empty.example');
  assert.equal(m.rankings.available, false);
  assert.equal(m.rankings.words, REPORT_WORDS.noRankings);
  assert.equal(m.rankings.visibility, undefined);
  assert.equal(m.audit.words, REPORT_WORDS.noAudit);
  assert.equal(m.links.words, REPORT_WORDS.noLinks);
  assert.equal(m.ai.words, REPORT_WORDS.aiNotOnRung);
  assert.deepEqual(m.changes, [REPORT_WORDS.noChanges]);
  const growth = buildSeoReport({ site: { domain: 'g.example', seo_addon_tier: 'growth' }, period: PERIOD, ai: [], aiEngines: ['google_ai_overview'] });
  assert.equal(growth.ai.words, REPORT_WORDS.noAi);
  const noStrength = buildSeoReport({ site: { domain: 'g.example' }, period: PERIOD, links: { snapshot: { referringDomains: 4, newDomains: 0, lostDomains: 0, checkedOn: '2026-09-01' }, strength: null } });
  assert.equal(noStrength.links.strength, null);
  assert.equal(noStrength.links.strengthWords, REPORT_WORDS.noLinkStrength);
  assert.throws(() => buildSeoReport({ site: {} }), /period/);
});

// ── the email and the PDF ───────────────────────────────────────────────────

test('E1 the email is in the agency\'s name, says what changed, links to the Reports page and carries no file', () => {
  const m = model();
  const e = renderSeoReportEmail(m, { reportsUrl: 'https://portal.example/app/services/arion_seo_reports' });
  assert.equal(e.subject, 'SEO report for Client Plumbing, 1 to 30 September 2026');
  assert.match(e.html, /Northfield Marketing/);
  assert.match(e.html, /Prepared by <strong[^>]*>Northfield Marketing<\/strong>/);
  assert.match(e.html, /href="https:\/\/portal\.example\/app\/services\/arion_seo_reports"/);
  assert.match(e.text, /Search visibility \(ours\): 42.5 \(up 12.5 points\)/);
  assert.doesNotMatch(e.html + e.text + e.subject, VENDOR);
  const noLink = renderSeoReportEmail(m, { reportsUrl: null });
  assert.doesNotMatch(noLink.html, /href=/);
  assert.match(noLink.text, /Reports page under SEO in your portal/);
  assert.ok(reportRows(m).length >= 6);
});

test('P1 the PDF is a real PDF that signs itself with the agency\'s name, never a tool\'s, and names no vendor', async () => {
  const pdf = await renderSeoReportPdf(model());
  assert.equal(pdf.subarray(0, 5).toString('latin1'), '%PDF-');
  const raw = pdf.toString('latin1');
  // pdfkit writes each info field as its own object: /Producer 11 0 R ... 11 0 obj (text) endobj
  const info = (field) => {
    const ref = new RegExp(`/${field} (\\d+) 0 R`).exec(raw);
    if (!ref) return null;
    return new RegExp(`\\n${ref[1]} 0 obj\\n\\(([^)]*)\\)`).exec(raw)?.[1] ?? null;
  };
  assert.equal(info('Producer'), 'Northfield Marketing');
  assert.equal(info('Author'), 'Northfield Marketing');
  assert.equal(info('Creator'), 'Northfield Marketing');
  assert.doesNotMatch(raw, /PDFKit/);
  await assert.rejects(() => renderSeoReportPdf(null), /report model/);
  assert.equal(pdfFileName(model()), 'seo-report-www-client-example-2026-09-01-to-2026-09-30.pdf');
});

// ── the send path (stubbed mail) ────────────────────────────────────────────

const EMAIL = { subject: 's', html: '<p>h</p>', text: 't' };
const allow = async () => ({ allowed: true });

test('S1 the gates, in the Insights review\'s order, each answered in words; nothing is sent past a refusal', async () => {
  const sent = [];
  const send = async (m) => { sent.push(m); };
  const base = { tenantId: TENANT.toUpperCase(), recipients: [], businessEmail: 'owner@client.example', email: EMAIL, fromName: 'Northfield Marketing', correlationId: 'c' };
  assert.equal((await sendSeoReport(base, { env: { SEO_REPORT_EMAIL_DISABLED: 'true' }, canSend: allow, send })).status, 'not_attempted:disabled');
  assert.equal((await sendSeoReport(base, { env: { SEO_REPORT_EMAIL_TENANTS: 'someone-else' }, canSend: allow, send })).status, 'not_attempted:not_in_allowlist');
  assert.equal((await sendSeoReport({ ...base, businessEmail: null }, { env: {}, canSend: allow, send })).status, 'not_attempted:no_email_on_file');
  assert.equal((await sendSeoReport(base, { env: {}, canSend: async () => ({ allowed: false, reason: 'unsubscribed' }), send })).status, 'suppressed:unsubscribed');
  assert.equal((await sendSeoReport(base, { env: {}, canSend: async () => { throw new GateUnavailable('gate_unreachable'); }, send, log: {} })).status, 'not_attempted:gate_unavailable');
  assert.equal(sent.length, 0, 'nothing was sent past a refusal');

  const asked = [];
  const ok = await sendSeoReport({ ...base, recipients: ['A@Client.example', 'b@client.example'] }, { env: { SEO_REPORT_EMAIL_TENANTS: TENANT }, canSend: async (q) => { asked.push(q); return { allowed: true }; }, send });
  assert.equal(ok.status, 'sent');
  assert.deepEqual(ok.to, ['a@client.example', 'b@client.example'], "the schedule's addresses win over the business's own");
  assert.equal(asked[0].categoryKey, REPORT_EMAIL_CATEGORY);
  assert.equal(asked[0].categoryKey, 'marketing', "the category LUMEN's reports use");
  assert.equal(sent[0].fromName, 'Northfield Marketing');
});

test('S2 the sender: not configured is said, never sent; the iadm-webhooks door and key are used when it is', async () => {
  const base = { tenantId: TENANT, businessEmail: 'owner@client.example', email: EMAIL, fromName: 'Northfield Marketing', correlationId: 'seo-report-x' };
  assert.equal((await sendSeoReport(base, { env: {}, canSend: allow })).status, 'not_attempted:sender_not_configured');
  const calls = [];
  const fetchImpl = async (url, opts) => { calls.push({ url, opts }); return { ok: true, status: 200, json: async () => ({ messageId: 'm1' }) }; };
  const { sendViaWebhook } = await import('../lib/seoReport/send.js');
  const r = await sendViaWebhook({ to: ['a@b.example'], subject: 's', html: 'h', text: 't', tenantId: TENANT, fromName: 'Northfield Marketing', correlationId: 'c' },
    { env: { WEBHOOKS_BASE_URL: 'https://hooks.example/', IADM_WEBHOOK_KEY: 'k' }, fetchImpl });
  assert.equal(r.messageId, 'm1');
  assert.equal(calls[0].url, 'https://hooks.example/api/acs/email/send');
  assert.equal(calls[0].opts.headers['x-iadm-webhook-key'], 'k');
  const body = JSON.parse(calls[0].opts.body);
  assert.equal(body.fromName, 'Northfield Marketing');
  assert.equal(body.source, 'seo-report');
  const refused = await sendSeoReport(base, { env: {}, canSend: allow, send: async () => { const e = new Error('nope'); e.code = 'http_500'; throw e; }, log: {} });
  assert.equal(refused.status, 'failed:http_500');
  assert.deepEqual(cleanRecipients(['x', 'A@b.example', 'a@b.example', 'c@d.example', 'e@f.example', 'g@h.example', 'i@j.example', 'k@l.example']), ['a@b.example', 'c@d.example', 'e@f.example', 'g@h.example', 'i@j.example']);
});

// ── the scheduled run (stubbed store, mail and gate) ────────────────────────

function fakeStore() {
  const s = { reports: [], claims: new Set(), advanced: [], emailed: [], failed: [] };
  return {
    s,
    // As lib/seoReport/store.js: a failed scheduled report is claimed again;
    // any other report already claimed for the schedule and period is not.
    async claim(tid, sid, { scheduleId, kind, period }) {
      const key = `${scheduleId}|${period.start}`;
      if (scheduleId) {
        const again = s.reports.find((x) => x.key === key && x.state === 'failed');
        if (again) { again.state = 'claimed'; return again.id; }
      }
      if (scheduleId && s.claims.has(key)) return null;
      s.claims.add(key);
      const id = String(s.reports.length + 1);
      s.reports.push({ id, key, kind, period, state: 'claimed' });
      return id;
    },
    async built(tid, sid, id, m) { const r = s.reports.find((x) => x.id === id); r.state = 'built'; r.model = m; },
    async failed(tid, sid, id, plain) { s.failed.push({ id, plain }); const r = s.reports.find((x) => x.id === id); if (r) r.state = 'failed'; },
    async emailed(tid, sid, id, result) { s.emailed.push({ id, ...result }); },
    async advance(tid, sid, scheduleId, a) { s.advanced.push({ scheduleId, ...a }); },
  };
}
const DUE = [{ schedule_id: 9, tenant_id: TENANT, site_id: SITE_ID, cadence: 'monthly', recipients_json: null, next_due_on: '2026-10-01', domain: 'client.example', seo_addon_tier: 'growth' }];
const runDeps = (store, extra = {}) => ({
  // startOn null: these runs are in October 2026, before the first send day
  // (REPORTS_START_ON), which seo-report-cadence-by-tier.test.mjs pins.
  env: {}, now: () => new Date('2026-10-16T06:00:00Z'), startOn: null, store, dueSchedules: async () => DUE,
  ensureDefaultSchedules: async () => 0, alignDefaultSchedules: async () => 0,
  featureDecision: async () => ({ action: 'run' }),
  readReportInputs: async () => inputs(),
  readBranding: async () => ({ businessName: 'Client Plumbing', businessEmail: 'owner@client.example', agency: AGENCY }),
  canSend: allow, log: () => {}, ...extra,
});

test('R1 a due schedule: the report is claimed, made from our rows, sent through the gates, and the schedule moves on', async () => {
  const store = fakeStore();
  const sent = [];
  const sum = await runSeoReportTick({}, runDeps(store, { send: async (m) => { sent.push(m); } }));
  assert.equal(sum.made, 1);
  assert.equal(sum.sent, 1);
  assert.equal(store.s.reports[0].kind, 'scheduled');
  assert.deepEqual(store.s.reports[0].period, PERIOD);
  assert.equal(store.s.emailed[0].status, 'sent');
  assert.deepEqual(store.s.emailed[0].to, ['owner@client.example']);
  assert.equal(sent[0].fromName, 'Northfield Marketing');
  assert.equal(sent[0].correlationId, `seo-report-${SITE_ID}-2026-09-01`);
  assert.deepEqual(store.s.advanced, [{ scheduleId: 9, nextDueOn: '2026-11-02', reportId: '1' }]);
});

test('R2 a report already claimed for the period is never made or sent twice; the schedule just moves on', async () => {
  const store = fakeStore();
  store.s.claims.add(`9|${PERIOD.start}`);
  const sent = [];
  const sum = await runSeoReportTick({}, runDeps(store, { send: async (m) => { sent.push(m); } }));
  assert.equal(sum.already, 1);
  assert.equal(sum.made, 0);
  assert.equal(sent.length, 0);
  assert.equal(store.s.reports.length, 0);
  assert.deepEqual(store.s.advanced, [{ scheduleId: 9, nextDueOn: '2026-11-02', reportId: null }]);
});

test('R3 a plan without SEO reports makes nothing; an unreadable plan holds; a report that cannot be made keeps the schedule where it is', async () => {
  const a = fakeStore();
  const refused = await runSeoReportTick({}, runDeps(a, { featureDecision: async () => ({ action: 'refuse' }) }));
  assert.equal(refused.refused, 1);
  assert.equal(a.s.reports.length, 0);
  const b = fakeStore();
  const held = await runSeoReportTick({}, runDeps(b, { featureDecision: async () => ({ action: 'hold', reason: 'plan unreadable' }) }));
  assert.equal(held.held, 1);
  assert.equal(b.s.advanced.length, 0);
  const c = fakeStore();
  const broke = await runSeoReportTick({}, runDeps(c, { readReportInputs: async () => { throw new Error('db down'); } }));
  assert.equal(broke.failed, 1);
  assert.equal(c.s.failed[0].plain, 'The report could not be made this time.');
  assert.equal(c.s.advanced.length, 0, 'the next run asks again');
  assert.equal(c.s.emailed.length, 0, 'nothing is sent for a report that was not made');
  const d = fakeStore();
  const off = await runSeoReportTick({}, runDeps(d, { env: { SEO_REPORT_EMAIL_DISABLED: 'true' }, send: async () => { throw new Error('must not send'); } }));
  assert.equal(off.notSent, 1);
  assert.equal(d.s.emailed[0].status, 'not_attempted:disabled');
  assert.equal(d.s.advanced.length, 1, 'a made report whose email was held is in the history; the schedule moves on');
});

test('R5 (skeptic) a report that could not be made is made by the next run, sent once, and only then does the schedule move on', async () => {
  const store = fakeStore();
  const sent = [];
  const first = await runSeoReportTick({}, runDeps(store, { readReportInputs: async () => { throw new Error('db down'); }, send: async (m) => { sent.push(m); } }));
  assert.equal(first.failed, 1);
  assert.equal(store.s.advanced.length, 0);
  const second = await runSeoReportTick({}, runDeps(store, { send: async (m) => { sent.push(m); } }));
  assert.equal(second.already, 0, 'the failed period is not taken: the next run asks again');
  assert.equal(second.made, 1);
  assert.equal(second.sent, 1);
  assert.equal(sent.length, 1);
  assert.equal(store.s.reports.length, 1, 'the same history row is made again, not a second one');
  assert.equal(store.s.reports[0].state, 'built');
  assert.deepEqual(store.s.advanced, [{ scheduleId: 9, nextDueOn: '2026-11-02', reportId: '1' }]);
  const third = await runSeoReportTick({}, runDeps(store, { send: async (m) => { sent.push(m); } }));
  assert.equal(third.already, 1);
  assert.equal(sent.length, 1, 'never sent twice');
});

test('R6 (skeptic) a schedule whose plan no longer includes reports moves on to the next period with nothing made, so it never blocks the due list', async () => {
  const store = fakeStore();
  const sum = await runSeoReportTick({}, runDeps(store, { featureDecision: async () => ({ action: 'refuse' }), send: async () => { throw new Error('must not send'); } }));
  assert.equal(sum.refused, 1);
  assert.equal(store.s.reports.length, 0);
  assert.deepEqual(store.s.advanced, [{ scheduleId: 9, nextDueOn: '2026-11-02', reportId: null }]);
});

test('L1 (skeptic) a link count the check could not know is said in words, never printed as 0; the report reads only our link check', async () => {
  const m = buildSeoReport({ site: { domain: 'client.example', seo_addon_tier: 'growth' }, businessName: 'Client', agency: AGENCY, period: PERIOD,
    ...inputs(), links: { snapshot: { checkedOn: '2026-09-20', referringDomains: 31, newDomains: null, lostDomains: null }, strength: null } });
  const row = reportRows(m).find((r) => r.label === 'Websites linking to yours');
  assert.ok(row, 'the row is there');
  assert.doesNotMatch(row.note, /\b0 new|\b0 lost/);
  assert.match(row.note, /not known/);
  const known = buildSeoReport({ site: { domain: 'client.example', seo_addon_tier: 'growth' }, businessName: 'Client', agency: AGENCY, period: PERIOD, ...inputs() });
  assert.equal(reportRows(known).find((r) => r.label === 'Websites linking to yours').note, '3 new, 1 lost');
  const { readOwnLinkCheck } = await import('../lib/seoReport/read.js');
  const queries = [];
  const pool = { request() { const q = { input() { return q; }, async query(t) { queries.push(t); return { recordset: [] }; } }; return q; } };
  const none = await readOwnLinkCheck(pool, { tenantId: TENANT, siteId: SITE_ID, period: PERIOD });
  assert.equal(none, null, 'no check of ours: null, said in words on the report');
  assert.equal(queries.length, 1);
  assert.doesNotMatch(queries.join(' '), /se_ranking/i, 'never the earlier tracker table');
});

test('R4 a report made by hand is kept with who made it and is never emailed', async () => {
  const store = fakeStore();
  const made = await makeReport({}, { site_id: SITE_ID, tenant_id: TENANT, domain: 'client.example', seo_addon_tier: 'growth' }, {
    kind: 'by_hand', period: periodFor('last30', new Date('2026-10-16T00:00:00Z')), byLabel: 'Pat Doe', store,
    deps: { readReportInputs: async () => inputs(), readBranding: async () => ({ businessName: 'Client Plumbing', agency: AGENCY }) },
  });
  assert.equal(made.claimed, true);
  assert.equal(store.s.reports[0].kind, 'by_hand');
  assert.equal(store.s.reports[0].state, 'built');
  assert.equal(store.s.emailed.length, 0);
});

// ── the routes over HTTP ────────────────────────────────────────────────────

function routeStore() {
  const st = { schedule: null, reports: [], saved: [], claims: 0 };
  return {
    st,
    async schedule() { return st.schedule; },
    async saveSchedule(tid, sid, a) {
      st.saved.push(a);
      st.schedule = { schedule_id: 1, cadence: a.cadence, enabled: a.enabled, recipients_json: a.recipients?.length ? JSON.stringify(a.recipients) : null, next_due_on: a.nextDueOn, set_by_label: a.byLabel, updated_at: new Date() };
      return st.schedule;
    },
    async list() { return st.reports; },
    async get(tid, sid, id) { return st.reports.find((r) => String(r.report_id) === String(id)) || null; },
    async claim() { st.claims += 1; return String(st.claims); },
    async built(tid, sid, id, m) { st.reports.unshift({ report_id: id, kind: 'by_hand', state: 'built', title: m.title, period_start: m.period.start, period_end: m.period.end, model_json: JSON.stringify(m), made_by_label: 'Pat Doe', created_at: new Date() }); },
    async failed() {},
  };
}

async function server(store, extra = {}) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.tenant = { tenantId: TENANT }; req.platformUser = { displayName: 'Pat Doe', userId: '0b000000-0000-4000-8000-000000000001' }; req.seoFeature = { key: 'arion_seo_reports' }; next(); });
  const painted = [];
  app.use('/seo/reports', createSeoReportsRouter({
    getPool: async () => ({}), store: () => store,
    loadSite: async (pool, tid, sid) => (sid.toLowerCase() === SITE_ID ? { site_id: SITE_ID, tenant_id: TENANT, domain: 'client.example', seo_addon_tier: 'growth' } : null),
    readInputs: async () => inputs(), readBrand: async () => ({ businessName: 'Client Plumbing', agency: AGENCY }),
    paintPdf: async (m, o) => { painted.push({ m, o }); return Buffer.from('%PDF-1.3 stub'); },
    fetchLogo: async () => null, agencyContext: (req, res, next) => next(),
    now: () => new Date('2026-10-16T12:00:00Z'), log: { error() {} }, ...extra,
  }));
  const srv = http.createServer(app);
  await new Promise((r) => srv.listen(0, r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const buf = Buffer.from(await res.arrayBuffer());
    let json = null;
    try { json = JSON.parse(buf.toString('utf8')); } catch { /* a PDF */ }
    return { status: res.status, headers: res.headers, json, buf };
  };
  return { call, painted, close: () => new Promise((r) => srv.close(r)) };
}

test('H1 the page\'s list, the live report, a report made now, and the schedule saved with who set it', async () => {
  const store = routeStore();
  const s = await server(store);
  try {
    const empty = await s.call('GET', `/seo/reports?siteId=${SITE_ID}`);
    assert.equal(empty.status, 200);
    assert.equal(empty.json.schedule, null);
    assert.equal(empty.json.scheduleWords, SCHEDULE_WORDS.off);
    assert.deepEqual(empty.json.reports, []);

    const preview = await s.call('GET', `/seo/reports/preview?siteId=${SITE_ID}`);
    assert.equal(preview.json.model.title, 'SEO report for Client Plumbing');
    assert.equal(preview.json.model.period.end, '2026-10-15');
    assert.ok(preview.json.rows.some((r) => r.label === 'Search visibility (ours)' && r.value === '42.5'), 'the number rows the PDF prints come with it');
    assert.equal(store.st.claims, 0, 'the live report keeps nothing');

    const made = await s.call('POST', '/seo/reports', { siteId: SITE_ID });
    assert.equal(made.status, 200);
    assert.equal(made.json.reports.length, 1);
    assert.equal(made.json.reports[0].madeBy, 'Pat Doe');

    const weekly = await s.call('PUT', '/seo/reports/schedule', { siteId: SITE_ID, cadence: 'weekly', recipients: ['Owner@Client.example'] });
    assert.equal(weekly.status, 200);
    assert.equal(weekly.json.schedule.cadence, 'weekly');
    assert.equal(weekly.json.schedule.nextDueOn, '2026-12-21', 'next Monday, but never before the first send day (REPORTS_START_ON)');
    assert.deepEqual(weekly.json.schedule.recipients, ['owner@client.example']);
    assert.equal(weekly.json.schedule.setBy, 'Pat Doe');
    assert.equal(weekly.json.scheduleWords, SCHEDULE_WORDS.weekly);

    const off = await s.call('PUT', '/seo/reports/schedule', { siteId: SITE_ID, cadence: 'off' });
    assert.equal(off.json.schedule.enabled, false);
    assert.equal(off.json.scheduleWords, SCHEDULE_WORDS.off);

    assert.equal((await s.call('PUT', '/seo/reports/schedule', { siteId: SITE_ID, cadence: 'daily' })).status, 400, 'never daily');
    const badAddr = await s.call('PUT', '/seo/reports/schedule', { siteId: SITE_ID, cadence: 'weekly', recipients: ['not an address'] });
    assert.equal(badAddr.status, 400);
    assert.equal(badAddr.json.error.message, SCHEDULE_WORDS.badAddress);
    const tooMany = await s.call('PUT', '/seo/reports/schedule', { siteId: SITE_ID, cadence: 'weekly', recipients: ['a@b.co', 'c@d.co', 'e@f.co', 'g@h.co', 'i@j.co', 'k@l.co'] });
    assert.equal(tooMany.status, 400);
    assert.equal((await s.call('GET', '/seo/reports?siteId=5a7e0000-0000-4000-8000-0000000000ff')).status, 404, "another business's site is not found");
    assert.equal((await s.call('GET', '/seo/reports')).status, 400);
  } finally { await s.close(); }
});

test('H2 the PDF call paints the kept model as an attachment the person downloads; a report not made has no PDF', async () => {
  const store = routeStore();
  const s = await server(store);
  try {
    await s.call('POST', '/seo/reports', { siteId: SITE_ID });
    const pdf = await s.call('GET', `/seo/reports/1/pdf?siteId=${SITE_ID}`);
    assert.equal(pdf.status, 200);
    assert.equal(pdf.headers.get('content-type'), 'application/pdf');
    assert.match(pdf.headers.get('content-disposition'), /^attachment; filename="seo-report-client-example-2026-09-16-to-2026-10-15\.pdf"$/);
    assert.equal(pdf.headers.get('cache-control'), 'private, no-store');
    assert.equal(pdf.buf.toString('latin1'), '%PDF-1.3 stub');
    assert.equal(s.painted.length, 1);
    assert.equal(s.painted[0].m.title, 'SEO report for Client Plumbing', 'the KEPT model is painted');
    assert.equal((await s.call('GET', `/seo/reports/99/pdf?siteId=${SITE_ID}`)).status, 404);
    store.st.reports.push({ report_id: 7, state: 'failed', model_json: null });
    assert.equal((await s.call('GET', `/seo/reports/7/pdf?siteId=${SITE_ID}`)).status, 409);
    assert.equal((await s.call('GET', `/seo/reports/x/pdf?siteId=${SITE_ID}`)).status, 400);
  } finally { await s.close(); }
});
