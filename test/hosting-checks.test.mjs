// test/hosting-checks.test.mjs — the hosting checks (lib/hosting/*,
// routes/arion/hosting.js; SCOPE_ARION_REDESIGN step 5): warning steps, DNS
// verdicts, managed records, the runner's down/up, once-per-step alerts, the
// kill switches, the owner's "renews by itself", and the health answer.
import "./helpers/closePools.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../lib/hosting/checks.js';
import { runHostingTick, checkable } from '../lib/hosting/runner.js';
import { renderHostingAlert, sendHostingAlert, iaRecipient } from '../lib/hosting/alerts.js';
import { buildHealth } from '../routes/arion/hosting.js';

const DAY = C.DAY;
const NOW = Date.parse('2026-10-22T12:00:00Z');

test('dueStep picks the smallest step reached, expired after the end, null before 60 days', () => {
  assert.equal(C.dueStep(new Date(NOW + 61 * DAY).toISOString(), NOW, C.RENEWAL_STEPS), null);
  assert.equal(C.dueStep(new Date(NOW + 59 * DAY).toISOString(), NOW, C.RENEWAL_STEPS).key, '60d');
  assert.equal(C.dueStep(new Date(NOW + 29 * DAY).toISOString(), NOW, C.RENEWAL_STEPS).key, '30d');
  assert.equal(C.dueStep(new Date(NOW + 14 * DAY).toISOString(), NOW, C.RENEWAL_STEPS).key, '15d');
  assert.equal(C.dueStep(new Date(NOW + 6 * DAY).toISOString(), NOW, C.RENEWAL_STEPS).key, '7d');
  assert.equal(C.dueStep(new Date(NOW + 47 * C.HOUR).toISOString(), NOW, C.RENEWAL_STEPS).key, '48h');
  assert.equal(C.dueStep(new Date(NOW + 23 * C.HOUR).toISOString(), NOW, C.RENEWAL_STEPS).key, '24h');
  assert.equal(C.dueStep(new Date(NOW - 1000).toISOString(), NOW, C.RENEWAL_STEPS).key, 'expired');
  assert.equal(C.dueStep(null, NOW, C.RENEWAL_STEPS), null);
  assert.deepEqual(C.RENEWAL_STEPS.map((s) => s.key), ['60d', '30d', '15d', '7d', '48h', '24h']);
  assert.equal(C.dueStep(new Date(NOW + 20 * DAY).toISOString(), NOW, C.CERT_STEPS), null);
  assert.equal(C.dueStep(new Date(NOW + 13 * DAY).toISOString(), NOW, C.CERT_STEPS).key, '14d');
});

test('hosts, registrable domains and the uptime address', () => {
  assert.equal(C.hostOf('https://WWW.Example.org/path'), 'www.example.org');
  assert.equal(C.registrableDomain('www.shop.example.org'), 'example.org');
  assert.equal(C.registrableDomain('www.example.co.uk'), 'example.co.uk');
  assert.equal(C.uptimeUrl({ domain: 'example.org' }), 'https://example.org/');
  assert.equal(C.uptimeUrl({ domain: 'localhost:8084' }), 'http://localhost:8084/');
  assert.equal(C.uptimeUrl({ domain: 'example.org', uptime_url: 'https://example.org/health' }), 'https://example.org/health');
  assert.equal(checkable({ domain: 'shop.example.com' }), false, 'a fixture domain is never checked');
  assert.equal(checkable({ domain: 'site.invalid' }), false);
  assert.equal(checkable({ domain: 'example.org' }), true, 'the bare public test domain answers and is checked');
  assert.equal(checkable({ domain: 'localhost:8084' }), true);
  assert.equal(checkable({ domain: 'realbusiness.org' }), true);
});

test('RDAP: expiration date and registrar name', () => {
  const r = C.parseRdap({
    events: [{ eventAction: 'registration', eventDate: '2020-01-01T00:00:00Z' }, { eventAction: 'expiration', eventDate: '2027-01-05T00:00:00Z' }],
    entities: [{ roles: ['registrar'], vcardArray: ['vcard', [['version', {}, 'text', '4.0'], ['fn', {}, 'text', 'Example Registrar, Inc.']]] }],
  });
  assert.equal(r.expiresAt, '2027-01-05T00:00:00.000Z');
  assert.equal(r.registrar, 'Example Registrar, Inc.');
  assert.deepEqual(C.parseRdap({}), { expiresAt: null, registrar: null });
});

test('rdapLookup asks rdap.org for the registrable domain and says unknown on failure', async () => {
  let asked = null;
  const ok = await C.rdapLookup('www.example.org', { fetchImpl: async (u) => { asked = u; return { ok: true, status: 200, json: async () => ({ events: [{ eventAction: 'expiration', eventDate: '2027-01-05T00:00:00Z' }] }) }; } });
  assert.equal(asked, 'https://rdap.org/domain/example.org');
  assert.equal(ok.expiresAt, '2027-01-05T00:00:00.000Z');
  assert.equal(ok.autoRenew, null, 'RDAP never claims a domain renews by itself');
  const bad = await C.rdapLookup('example.org', { fetchImpl: async () => { throw new Error('offline'); } });
  assert.equal(bad.expiresAt, null);
  assert.match(bad.error, /could not be reached/);
});

test('uptime probe: below 500 is up, 500 and no answer are down; the CDN is read from the headers', async () => {
  const h = (o) => ({ get: (k) => o[k] ?? null });
  const up = await C.probeUptime('https://x.org/', { fetchImpl: async () => ({ status: 200, headers: h({ 'cf-ray': 'abc' }), arrayBuffer: async () => new ArrayBuffer(0) }) });
  assert.equal(up.up, true);
  assert.equal(up.cdn, 'Cloudflare');
  const notFound = await C.probeUptime('https://x.org/', { fetchImpl: async () => ({ status: 404, headers: h({}), arrayBuffer: async () => new ArrayBuffer(0) }) });
  assert.equal(notFound.up, true, 'a 404 home page is answering');
  const err = await C.probeUptime('https://x.org/', { fetchImpl: async () => ({ status: 503, headers: h({}), arrayBuffer: async () => new ArrayBuffer(0) }) });
  assert.equal(err.up, false);
  const dead = await C.probeUptime('https://x.org/', { fetchImpl: async () => { throw new Error('ECONNREFUSED'); } });
  assert.equal(dead.up, false);
  assert.equal(dead.status, null);
  assert.equal(C.detectCdn(h({ 'x-hcdn-request-id': '1' })), 'Hostinger CDN');
  assert.equal(C.detectCdn(h({ server: 'LiteSpeed', 'x-litespeed-cache': 'hit' })), null, 'a page cache is not a CDN');
});

const GOOD = { host: 'example.org', apexA: ['1.2.3.4'], wwwA: [], wwwCname: ['example.org'], txt: ['v=spf1 include:_spf.example.net ~all'], dmarc: ['v=DMARC1; p=quarantine'], mx: ['mx.example.org'], dkimSelectors: ['default'] };

test('DNS verdicts: all good, wrong server, missing records, two SPF, p=none', () => {
  const ok = C.judgeDns(GOOD, { ips: ['1.2.3.4'] });
  assert.equal(ok.problems, 0);
  assert.deepEqual(ok.website.map((r) => r.state), ['ok', 'ok']);
  assert.deepEqual(ok.email.map((r) => r.state), ['ok', 'ok', 'ok']);

  const wrong = C.judgeDns({ ...GOOD, apexA: ['9.9.9.9'] }, { ips: ['1.2.3.4'] });
  assert.equal(wrong.website[0].state, 'fail');
  assert.match(wrong.website[0].text, /not at your website's server/);

  const unknown = C.judgeDns(GOOD, {});
  assert.equal(unknown.website[0].state, 'unknown', 'with no expected server we never call it wrong');

  const bare = C.judgeDns({ ...GOOD, apexA: [], wwwCname: [], txt: [], dmarc: [], dkimSelectors: [] }, { ips: ['1.2.3.4'] });
  assert.equal(bare.website[0].state, 'fail');
  assert.equal(bare.website[1].state, 'warn');
  assert.deepEqual(bare.email.map((r) => r.state), ['fail', 'warn', 'fail']);
  assert.equal(bare.problems, 3);

  const twoSpf = C.judgeDns({ ...GOOD, txt: ['v=spf1 a ~all', 'v=spf1 mx ~all'] }, { ips: ['1.2.3.4'] });
  assert.equal(twoSpf.email[0].state, 'fail');
  const watching = C.judgeDns({ ...GOOD, dmarc: ['v=DMARC1; p=none'] }, { ips: ['1.2.3.4'] });
  assert.equal(watching.email[2].state, 'warn');
});

test('readDns reads through the resolver it is given (no network)', async () => {
  const resolver = {
    resolve4: async (n) => (n === 'example.org' ? ['1.2.3.4'] : (() => { const e = new Error('x'); e.code = 'ENODATA'; throw e; })()),
    resolveCname: async (n) => (n === 'www.example.org' ? ['example.org'] : (() => { throw Object.assign(new Error('x'), { code: 'ENODATA' }); })()),
    resolveTxt: async (n) => (n === 'example.org' ? [['v=spf1 ~all']] : n === '_dmarc.example.org' ? [['v=DMARC1; p=reject']] : n === 'default._domainkey.example.org' ? [['v=DKIM1; k=rsa; p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQ']] : (() => { throw Object.assign(new Error('x'), { code: 'ENOTFOUND' }); })()),
    resolveMx: async () => [{ exchange: 'mx.example.org', priority: 10 }],
  };
  const rec = await C.readDns('www.example.org', { resolver, dkimSelectors: ['default', 'google'] });
  assert.deepEqual(rec.apexA, ['1.2.3.4']);
  assert.deepEqual(rec.wwwCname, ['example.org']);
  assert.deepEqual(rec.dkimSelectors, ['default']);
  assert.equal(C.judgeDns(rec, { ips: ['1.2.3.4'] }).problems, 0);
});

test('managed records: the website A/www and mail authentication; other records are not', () => {
  const host = 'example.org';
  assert.equal(C.isManagedRecord({ type: 'A', name: '@' }, host), true);
  assert.equal(C.isManagedRecord({ type: 'CNAME', name: 'www' }, host), true);
  assert.equal(C.isManagedRecord({ type: 'TXT', name: '@', content: 'v=spf1 include:x ~all' }, host), true);
  assert.equal(C.isManagedRecord({ type: 'TXT', name: '_dmarc', content: 'v=DMARC1' }, host), true);
  assert.equal(C.isManagedRecord({ type: 'TXT', name: 'default._domainkey', content: 'v=DKIM1' }, host), true);
  assert.equal(C.isManagedRecord({ type: 'TXT', name: '@', content: 'google-site-verification=abc' }, host), false);
  assert.equal(C.isManagedRecord({ type: 'A', name: 'shop' }, host), false);
  assert.equal(C.isManagedRecord({ type: 'MX', name: '@' }, host), false);
});

test('alert words: plain, no tenant, no setting names; IA copy names the business', () => {
  const kinds = [
    { kind: 'site_down', domain: 'example.org', detail: { since: '2026-10-22T10:00:00Z', reason: 'No answer within 10 seconds' } },
    { kind: 'site_up', domain: 'example.org', detail: { downMinutes: 7 } },
    { kind: 'cert_expiry', domain: 'example.org', detail: { step: '7d', words: '7 days', endsAt: '2026-10-29T00:00:00Z' } },
    { kind: 'domain_renewal', domain: 'example.org', detail: { step: '30d', words: '30 days', endsAt: '2026-11-21T00:00:00Z', registrar: 'Example Registrar' } },
    { kind: 'domain_renewal', domain: 'example.org', detail: { step: 'expired', endsAt: '2026-10-20T00:00:00Z' } },
  ];
  for (const k of kinds) {
    const o = renderHostingAlert({ ...k, businessName: 'Acme Lawn' }, 'owner');
    const i = renderHostingAlert({ ...k, businessName: 'Acme Lawn' }, 'ia');
    assert.ok(o.subject && o.html && o.text);
    assert.doesNotMatch(o.text, /tenant|\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/);
    assert.doesNotMatch(o.text, /Acme Lawn/, 'the owner is not told their own name');
    assert.match(i.text, /Acme Lawn/);
  }
  assert.equal(renderHostingAlert(kinds[3]).subject, 'example.org expires in 30 days');
  assert.throws(() => renderHostingAlert({ kind: 'nope' }));
});

test('sendHostingAlert queues to the owner and to IA, once-keyed per audience, category owner_alerts', async () => {
  const queued = [];
  const out = await sendHostingAlert({
    pool: {}, tenantId: 't1', siteId: 'S1', alertKey: 'domain:2026-11-21:30d',
    alert: { kind: 'domain_renewal', domain: 'example.org', detail: { step: '30d', words: '30 days', endsAt: '2026-11-21T00:00:00Z' } },
    ownerEmail: 'owner@example.org', businessName: 'Acme', env: { HOSTING_ALERT_IA_EMAIL: 'ops@example.net' },
    queue: async (m) => { queued.push(m); return { status: 'queued' }; },
  });
  assert.deepEqual(out, { owner: 'queued', ia: 'queued' });
  assert.deepEqual(queued.map((q) => q.to), ['owner@example.org', 'ops@example.net']);
  assert.ok(queued.every((q) => q.categoryKey === 'owner_alerts'));
  assert.deepEqual(queued.map((q) => q.dedupeKey), ['once:hosting:s1:domain:2026-11-21:30d:owner', 'once:hosting:s1:domain:2026-11-21:30d:ia']);
  assert.equal(iaRecipient({}), null, 'no address configured, no IA copy (never a literal)');
  const none = await sendHostingAlert({ pool: {}, tenantId: 't1', siteId: 'S1', alertKey: 'k', alert: { kind: 'site_up', domain: 'x.org', detail: {} }, ownerEmail: null, env: {}, queue: async () => { throw new Error('should not be called'); } });
  assert.deepEqual(none, { owner: 'no_recipient', ia: 'no_recipient' });
});

/* ── The runner, on a fake store ─────────────────────────────────────────── */

function fakeWorld(sites) {
  const checks = new Map(); // siteId -> [{up, checked_at}]
  const alerts = []; // {alert_id, site_id, kind, alert_key, opened_at, resolved_at}
  let t = NOW;
  let id = 0;
  const store = {
    sitesToCheck: async () => sites,
    recordUptime: async (pool, siteId, p) => { const list = checks.get(siteId) || []; list.unshift({ up: p.up, checked_at: new Date(t).toISOString(), ms: p.ms, status_code: p.status }); checks.set(siteId, list); },
    saveCdn: async () => {},
    recentChecks: async (pool, siteId, n) => (checks.get(siteId) || []).slice(0, n),
    openAlert: async (pool, siteId, kind) => alerts.find((a) => a.site_id === siteId && a.kind === kind && !a.resolved_at) || null,
    claimAlert: async (pool, a) => {
      if (alerts.some((x) => x.site_id === a.siteId && x.alert_key === a.alertKey)) return false;
      alerts.push({ alert_id: ++id, site_id: a.siteId, kind: a.kind, alert_key: a.alertKey, opened_at: new Date(t).toISOString(), resolved_at: a.resolved ? new Date(t).toISOString() : null });
      return true;
    },
    resolveAlert: async (pool, alertId) => { const a = alerts.find((x) => x.alert_id === alertId); if (a) a.resolved_at = new Date(t).toISOString(); },
    recordAlertOutcome: async () => {},
    resolveAlertsOfKind: async () => {},
    saveCertificate: async () => {},
    saveDomain: async () => {},
    saveDnsHealth: async () => {},
    ownerEmail: async () => 'owner@example.org',
  };
  return { store, checks, alerts, tick: (ms) => { t += ms; }, now: () => t };
}

const SITE = { site_id: 'S1', tenant_id: 'T1', domain: 'acmelawn.org', ssl_checked_at: new Date(NOW).toISOString(), domain_checked_at: new Date(NOW).toISOString(), dns_checked_at: new Date(NOW).toISOString() };

function probes(upSeq) {
  let i = 0;
  return {
    uptime: async () => { const up = upSeq[Math.min(i, upSeq.length - 1)]; i += 1; return { up, status: up ? 200 : null, ms: 50, error: up ? null : 'No answer' }; },
    cert: async () => ({ validTo: null }),
    domain: async () => ({ expiresAt: null }),
    dns: async () => ({ ...GOOD }),
  };
}

test('runner: one failed check is not an outage; two are; told once; told again when back', async () => {
  const w = fakeWorld([SITE]);
  const sent = [];
  const opts = { env: {}, store: w.store, now: w.now, probes: probes([false, false, false, true, true]), send: async (a) => { sent.push(a.alert.kind); return { owner: 'queued', ia: 'queued' }; }, resolveName: async () => 'Acme' };
  await runHostingTick({}, opts); // 1st fail
  assert.deepEqual(sent, []);
  w.tick(5 * C.MINUTE);
  await runHostingTick({}, opts); // 2nd fail -> down
  assert.deepEqual(sent, ['site_down']);
  w.tick(5 * C.MINUTE);
  await runHostingTick({}, opts); // 3rd fail -> nothing new
  assert.deepEqual(sent, ['site_down']);
  w.tick(5 * C.MINUTE);
  await runHostingTick({}, opts); // up -> back
  assert.deepEqual(sent, ['site_down', 'site_up']);
  w.tick(5 * C.MINUTE);
  await runHostingTick({}, opts); // still up
  assert.deepEqual(sent, ['site_down', 'site_up']);
  assert.equal(w.alerts.filter((a) => a.kind === 'site_down' && !a.resolved_at).length, 0);
});

test('runner: a domain that does not renew by itself is told once per step; renews-by-itself is never told', async () => {
  const site = { ...SITE, domain_checked_at: null };
  const w = fakeWorld([site]);
  const sent = [];
  const p = { ...probes([true]), domain: async () => ({ expiresAt: new Date(NOW + 29 * DAY).toISOString(), registrar: 'Example Registrar', autoRenew: null }) };
  const opts = { env: {}, store: w.store, now: w.now, probes: p, send: async (a) => { sent.push(a.alertKey); return {}; }, resolveName: async () => 'Acme' };
  await runHostingTick({}, opts);
  await runHostingTick({}, { ...opts, forceDaily: true });
  assert.deepEqual(sent, [`domain:${new Date(NOW + 29 * DAY).toISOString().slice(0, 10)}:30d`], 'the 30-day step is sent once');

  const w2 = fakeWorld([{ ...site, domain_auto_renew: 1, domain_auto_renew_by: 'owner' }]);
  const sent2 = [];
  await runHostingTick({}, { ...opts, store: w2.store, send: async (a) => { sent2.push(a.alertKey); return {}; } });
  assert.deepEqual(sent2, [], 'the owner said it renews by itself');
});

test('runner: the kill switch stops everything; alerts-off checks but queues nothing', async () => {
  const w = fakeWorld([SITE]);
  let probed = 0;
  const p = { ...probes([false]), uptime: async () => { probed += 1; return { up: false, status: null, ms: 1, error: 'x' }; } };
  const off = await runHostingTick({}, { env: { HOSTING_CHECKS_DISABLED: 'true' }, store: w.store, now: w.now, probes: p, send: async () => { throw new Error('no'); } });
  assert.equal(probed, 0);
  assert.match(off.notes[0], /switched off/);

  const sent = [];
  const opts = { env: { HOSTING_ALERTS_DISABLED: 'true' }, store: w.store, now: w.now, probes: p, send: async (a) => { sent.push(a); return {}; } };
  await runHostingTick({}, opts);
  await runHostingTick({}, opts);
  assert.equal(probed, 2);
  assert.equal(sent.length, 0);
  assert.equal(w.alerts.length, 1, 'the outage is still recorded');
});

test('runner: fixture domains are skipped, not probed', async () => {
  const w = fakeWorld([{ ...SITE, domain: 'fixture.example.com' }]);
  let probed = 0;
  const s = await runHostingTick({}, { env: {}, store: w.store, now: w.now, probes: { ...probes([true]), uptime: async () => { probed += 1; return { up: true }; } } });
  assert.equal(probed, 0);
  assert.equal(s.skipped, 1);
});

test('the health answer lists problems only when there are problems', () => {
  const base = { site_id: 'S1', domain: 'example.org', ssl_expiry: new Date(NOW + 80 * DAY).toISOString(), domain_expires_at: new Date(NOW + 200 * DAY).toISOString(), cdn_on: 1, dns_health_json: JSON.stringify({ problems: 0, website: [], email: [] }) };
  const fine = buildHealth({ site: base, recent: [{ up: 1, checked_at: 'x', ms: 80 }], month: { total: 100, up: 99 }, open: [], nowMs: NOW });
  assert.deepEqual(fine.problems, []);
  assert.equal(fine.status, 'up');
  assert.equal(fine.uptimeMonth.percent, 99);
  assert.equal(fine.cdn.on, true);
  assert.equal(fine.site.platform, 'wordpress');

  const bad = buildHealth({
    site: { ...base, ssl_expiry: new Date(NOW + 5 * DAY).toISOString(), domain_expires_at: new Date(NOW + 20 * DAY).toISOString(), domain_auto_renew: 0, dns_health_json: JSON.stringify({ problems: 2 }) },
    recent: [{ up: 0 }], month: { total: 0, up: 0 }, open: [{ kind: 'site_down', opened_at: new Date(NOW).toISOString() }], nowMs: NOW,
  });
  assert.deepEqual(bad.problems.map((p) => p.kind), ['site_down', 'cert_expiring', 'domain_expiring', 'dns']);
  assert.equal(bad.status, 'down');
  assert.equal(bad.uptimeMonth.percent, null);

  const renews = buildHealth({ site: { ...base, domain_expires_at: new Date(NOW + 20 * DAY).toISOString(), domain_auto_renew: 1 }, recent: [], month: { total: 0, up: 0 }, open: [], nowMs: NOW });
  assert.deepEqual(renews.problems, [], 'a domain that renews by itself is not a problem');
  assert.equal(renews.status, 'unknown');
});

test("a host's temporary address has no domain to renew: never sent to RDAP, never warned about", async () => {
  assert.equal(C.onHostPlatform('azure-coyote-1.hostingersite.com'), true);
  assert.equal(C.onHostPlatform('acmelawn.org'), false);
  const w = fakeWorld([{ ...SITE, domain: 'green-lion-1.hostingersite.com', domain_checked_at: null }]);
  let asked = 0;
  const sent = [];
  await runHostingTick({}, { env: {}, store: w.store, now: w.now, probes: { ...probes([true]), domain: async () => { asked += 1; return { expiresAt: new Date(NOW + 3 * DAY).toISOString() }; } }, send: async (a) => { sent.push(a.alertKey); return {}; }, resolveName: async () => 'Acme' });
  assert.equal(asked, 0);
  assert.deepEqual(sent, []);
  const h = buildHealth({ site: { site_id: 'S1', domain: 'green-lion-1.hostingersite.com', domain_expires_at: new Date(NOW + 3 * DAY).toISOString() }, recent: [], month: { total: 0, up: 0 }, open: [], nowMs: NOW });
  assert.equal(h.domain.onHostAddress, true);
  assert.equal(h.domain.name, null);
  assert.deepEqual(h.problems, []);
});

test('a machine limited to some sites never checks another, even on "Check now"', async () => {
  const { checkSiteNow } = await import('../lib/hosting/runner.js');
  let probed = 0;
  const r = await checkSiteNow({}, { site_id: 'S9', domain: 'acmelawn.org' }, { env: { HOSTING_CHECK_ONLY_SITES: 'S1' }, probes: { uptime: async () => { probed += 1; return { up: true }; } } });
  assert.equal(probed, 0);
  assert.equal(r.skipped, 1);
});

test('DNS over HTTPS: answers, no-such-record, and a resolver that cannot be asked is "unknown", never "points nowhere"', async () => {
  const answers = {
    'example.org|A': { Status: 0, Answer: [{ type: 1, data: '1.2.3.4' }] },
    'www.example.org|CNAME': { Status: 0, Answer: [{ type: 5, data: 'example.org.' }] },
    'example.org|TXT': { Status: 0, Answer: [{ type: 16, data: '"v=spf1 ~all"' }] },
    '_dmarc.example.org|TXT': { Status: 0, Answer: [{ type: 16, data: '"v=DMARC1; p=reject"' }] },
    'example.org|MX': { Status: 0, Answer: [{ type: 15, data: '10 mx.example.org.' }] },
  };
  const fetchImpl = async (url) => {
    const u = new URL(url);
    const a = answers[`${u.searchParams.get('name')}|${u.searchParams.get('type')}`] || { Status: 3 };
    return { ok: true, status: 200, json: async () => a };
  };
  const r = C.dohResolver({ fetchImpl });
  assert.deepEqual(await r.resolve4('example.org'), ['1.2.3.4']);
  assert.deepEqual(await r.resolveCname('www.example.org'), ['example.org']);
  assert.deepEqual(await r.resolveTxt('example.org'), [['v=spf1 ~all']]);
  assert.deepEqual(await r.resolveMx('example.org'), [{ priority: 10, exchange: 'mx.example.org' }]);
  await assert.rejects(() => r.resolve4('nope.example.org'), (e) => e.code === 'ENOTFOUND');
  const rec = await C.readDns('example.org', { resolver: r, dkimSelectors: ['default'] });
  assert.equal(rec.unreachable, false);
  assert.equal(C.judgeDns(rec, { ips: ['1.2.3.4'] }).website[0].state, 'ok');

  const down = C.dohResolver({ fetchImpl: async () => { throw new Error('offline'); } });
  const none = await C.readDns('example.org', { resolver: down, dkimSelectors: ['default'] });
  assert.equal(none.unreachable, true);
  const v = C.judgeDns(none, { ips: ['1.2.3.4'] });
  assert.equal(v.problems, 0);
  assert.ok([...v.website, ...v.email].every((x) => x.state === 'unknown'));
  assert.match(v.website[0].text, /could not be read/);
});

test('DKIM: a wildcard answer is not a confirmed key; an empty key means unsigned mail', async () => {
  const mk = (txtFor) => ({
    resolve4: async () => ['1.2.3.4'], resolveCname: async () => { throw Object.assign(new Error('x'), { code: 'ENODATA' }); },
    resolveTxt: async (n) => { const v = txtFor(n); if (!v) throw Object.assign(new Error('x'), { code: 'ENOTFOUND' }); return [[v]]; },
    resolveMx: async () => [],
  });
  const wild = await C.readDns('example.org', { resolver: mk((n) => (n.includes('._domainkey.') ? 'v=DKIM1; k=rsa; p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQ' : null)), dkimSelectors: ['default'] });
  assert.equal(wild.dkimWildcard, true);
  assert.equal(C.judgeDns(wild, {}).email[1].state, 'unknown');
  const empty = await C.readDns('example.org', { resolver: mk((n) => (n.includes('._domainkey.') ? 'v=DKIM1; p=' : null)), dkimSelectors: ['default'] });
  assert.equal(empty.dkimWildcard, false);
  assert.deepEqual(empty.dkimSelectors, []);
  assert.equal(empty.dkimEmpty, true);
  assert.match(C.judgeDns(empty, {}).email[1].text, /published empty/);
  const real = await C.readDns('example.org', { resolver: mk((n) => (n === 'google._domainkey.example.org' ? 'v=DKIM1; k=rsa; p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQ' : null)), dkimSelectors: ['default', 'google'] });
  assert.deepEqual(real.dkimSelectors, ['google']);
  assert.equal(C.judgeDns(real, {}).email[1].state, 'ok');
});

test("HOSTING_ALERTS_IA_ONLY=1: only IA is told, the owner's copy is held (the first week after release)", async () => {
  const { sendHostingAlert } = await import("../lib/hosting/alerts.js");
  const sent = [];
  const queue = async (m) => { sent.push(m.to); return { status: "queued" }; };
  const alert = { kind: "site_down", domain: "example.test", detail: "no answer" };
  const held = await sendHostingAlert({ pool: null, tenantId: "t", siteId: "s", alertKey: "k1", alert, ownerEmail: "owner@example.test", businessName: "B", env: { HOSTING_ALERTS_IA_ONLY: "1", HOSTING_ALERT_IA_EMAIL: "ia@example.test" }, queue });
  assert.deepEqual(sent, ["ia@example.test"]);
  assert.equal(held.owner, "held_ia_only");
  sent.length = 0;
  await sendHostingAlert({ pool: null, tenantId: "t", siteId: "s", alertKey: "k2", alert, ownerEmail: "owner@example.test", businessName: "B", env: { HOSTING_ALERT_IA_EMAIL: "ia@example.test" }, queue });
  assert.deepEqual(sent.sort(), ["ia@example.test", "owner@example.test"]);
});
