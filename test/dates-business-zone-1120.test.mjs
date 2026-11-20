// Dates people read are the BUSINESS's day, not the server's UTC day (systemic sweep, 20 Nov 2026).
// Found twice on 19 Nov in OLIVER (a deletion "requested on 2026-11-20" at 6:19 PM in Iowa; "Map
// saved 20 Nov" for a 6:30 PM CST map run); this file covers ARION's places. The clock is fixed at
// 2026-11-20T00:30Z = 6:30 PM Thursday 19 Nov in America/Chicago: every line must say the 19th.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { dayWordsIn, momentWordsIn } from '../lib/businessTimeZone.js';
import { renderHostingAlert, sendHostingAlert } from '../lib/hosting/alerts.js';
import { approvedInAdvanceWords, dayWords } from '../lib/jobChecks.js';
import { readCrawlPage } from '../lib/seoPageCheck.js';
import { buildSeoReport } from '../lib/seoReport/build.js';
import { madeDayWords } from '../lib/seoReport/paint.js';
import { pageDates } from '../lib/sitePublish/pageDates.js';

const AT = '2026-11-20T00:30:00Z';
const CHICAGO = 'America/Chicago';

test('the shared helper: the day and the time are the business clock', () => {
  assert.equal(dayWordsIn(AT, CHICAGO), 'November 19, 2026');
  assert.equal(dayWordsIn(AT, CHICAGO, 'dmy'), '19 November 2026');
  assert.equal(dayWordsIn(AT, CHICAGO, 'dmyShort'), '19 Nov 2026');
  assert.equal(dayWordsIn(AT, 'Europe/Berlin'), 'November 20, 2026', 'east of Greenwich it is the 20th');
  assert.equal(momentWordsIn(AT, CHICAGO), 'November 19, 2026 at 6:30 PM CST');
  assert.equal(dayWordsIn(null, CHICAGO), null);
  assert.equal(dayWordsIn('nonsense', CHICAGO), null);
});

test('D-DATE-UTC-ARION-HOSTING: the site-down, certificate and domain emails say the business day and time', () => {
  const down = renderHostingAlert({ kind: 'site_down', domain: 'acme.example', timeZone: CHICAGO, detail: { since: AT } }, 'owner');
  assert.match(down.text, /stopped answering at November 19, 2026 at 6:30 PM CST\./);
  assert.doesNotMatch(down.text, /GMT|Nov 2026 00:30/);
  const cert = renderHostingAlert({ kind: 'cert_expiry', domain: 'acme.example', timeZone: CHICAGO, detail: { step: 'expired', endsAt: AT } }, 'owner');
  assert.match(cert.text, /November 19, 2026/);
  const dom = renderHostingAlert({ kind: 'domain_renewal', domain: 'acme.example', timeZone: CHICAGO, detail: { step: 'expired', endsAt: AT } }, 'owner');
  assert.match(dom.text, /November 19, 2026/);
});

test('D-DATE-UTC-ARION-HOSTING: sendHostingAlert reads the business zone and words both copies on it', async () => {
  const sent = [];
  await sendHostingAlert({
    pool: {}, tenantId: 'T1', siteId: 'S1', alertKey: 'down:1', ownerEmail: 'owner@acme.example', businessName: 'Acme',
    alert: { kind: 'site_down', domain: 'acme.example', detail: { since: AT } },
    env: { HOSTING_ALERT_IA_EMAIL: 'ia@example.com' },
    queue: async (m) => { sent.push(m); return { status: 'queued' }; },
    brandKeyOf: async () => 'ia', timeZoneOf: async () => CHICAGO,
  });
  assert.equal(sent.length, 2);
  for (const m of sent) assert.match(m.bodyText, /November 19, 2026 at 6:30 PM CST/);
});

test('D-DATE-UTC-ARION-ROLES: "Approved in advance ... on" and the halted line are the business day', () => {
  assert.equal(approvedInAdvanceWords({ modeSetBy: 'Dana Ruiz', modeSetAt: AT }, CHICAGO), 'Approved in advance by Dana Ruiz on 19 Nov 2026');
  assert.equal(dayWords(AT, CHICAGO), '19 Nov 2026');
  // Every caller hands the business zone over.
  assert.match(fs.readFileSync('lib/contentAgent/tick.js', 'utf8'), /approvedInAdvanceWords\(job\.state, layers\?\.timeZone\)/);
  assert.match(fs.readFileSync('lib/gbpReplyRunner.js', 'utf8'), /approvedInAdvanceWords\(js, await \(deps\.timeZoneOf \|\| businessTimeZone\)\(pool, tenantId\)/);
  assert.match(fs.readFileSync('lib/roles/contentRoles.js', 'utf8'), /approvedInAdvanceWords\(state, await tzOf\(ctx\.pool, ctx\.tenantId\)/);
  assert.match(fs.readFileSync('routes/arion/agents.js', 'utf8'), /dayWords\(row\.halted_at, await businessTimeZone\(pool, tenantId\)\)/);
});

test('D-DATE-UTC-ARION-PAGE-CHECK: "From our crawl of the site on" names the business day', async () => {
  const query = async (text) => (/seo_audit_run/.test(text)
    ? [{ audit_run_id: 1, finished_at: new Date(AT), score: 80, summary_json: null }]
    : []);
  const r = await readCrawlPage({ tenantId: 'T1', siteId: 'S1', url: 'https://acme.example/' }, { query, timeZone: CHICAGO });
  assert.match(r.line, /November 19, 2026/, r.line);
  assert.match(fs.readFileSync('routes/arion/seoPageCheck.js', 'utf8'), /keyword \}, \{ \.\.\.d, timeZone \}\)/);
});

test('D-DATE-UTC-ARION-SEO-REPORT: the report PDF says it was made on the business day', () => {
  const m = buildSeoReport({ site: { domain: 'acme.example' }, period: { start: '2026-11-01', end: '2026-11-19' }, ai: [], aiEngines: [], now: new Date(AT), timeZone: CHICAGO });
  assert.equal(m.timeZone, CHICAGO);
  assert.equal(madeDayWords(m), '19 November 2026');
  assert.match(fs.readFileSync('lib/seoReport/runner.js', 'utf8'), /buildSeoReport\(\{[^)]*now, timeZone \}\)/);
});

test('D-DATE-UTC-ARION-PAGE-DATES: a post saved on the last evening of a month is dated that month on the website', () => {
  const html = (t) => Buffer.from(`<html><main>${t}</main></html>`);
  const files = new Map([['blog/spring-cleanup/index.html', html('post')], ['index.html', html('home')]]);
  const content = { landings: [{ landingId: 'L1', slug: 'blog' }], posts: [{ landingId: 'L1', slug: 'spring-cleanup', updatedAt: '2026-12-01T00:30:00Z' }] };
  const d = pageDates(files, { previous: null, content, today: '2026-11-30', timeZone: CHICAGO });
  assert.equal(d.get('blog/spring-cleanup/index.html').mod, '2026-11-30', 'Nov 30 at 6:30 PM in Chicago, not Dec 1');
  const src = fs.readFileSync('lib/sitePublish/publisher.js', 'utf8');
  assert.match(src, /localParts\(new Date\(\), timeZone \|\| undefined\)\.date/, "the publish's today is the business day");
  assert.doesNotMatch(src, /new Date\(\)\.toISOString\(\)\.slice\(0, 10\)/);
});
