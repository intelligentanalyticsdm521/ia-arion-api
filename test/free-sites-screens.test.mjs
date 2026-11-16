// test/free-sites-screens.test.mjs — the backend of the five approved ARION Free
// screens (MOCKUP_FREE_SITES_2026-11-10, approved 16 Nov 2026): the hidden field on
// the sign-up and the report, one free website per email, the report's rate limit,
// a person always decides (no automatic take down), the owner's two emails, the
// founder review list, and <label>.idasites.com made and removed on IA's Hostinger
// (fake Hostinger client: nothing here calls a real one).
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import * as Life from '../lib/freeSites/lifecycle.js';
import * as Signup from '../lib/freeSites/signup.js';
import * as Owner from '../lib/freeSites/ownerEmails.js';
import { makeFreeSubdomain, removeFreeAddress, setUpFreeAddress, freeDirectoryFor } from '../lib/websiteBuilder/staticHost.js';
import { freeSiteDeps, createFreeSitesPublicRouter, createFreeSiteSignupRouter, reviewRow } from '../routes/freeSites.js';

const FREE = { site_id: 'S1', tenant_id: 'T1', free_site: true, arion_tier: 'lite', free_state: 'active', free_address: 'summitlawn', publish_mode: 'static' };
const decided = (extra = {}) => ({ decided: true, features: { arion_pages_limit: { limit: 5, allowed: true }, arion_no_badge: { allowed: false } }, addons: {}, ...extra });
const PROD = { NODE_ENV: 'production', ALTCHA_HMAC_KEY: 'k' };

/* ── Sign-up: person check, hidden field, one site per email ─────────────── */

function signupDeps({ robot = 'ok', counts = { emailCreated: 0, sourceHour: 0, sourceDay: 0 }, hasSite = false } = {}) {
  const calls = { checkout: 0, recorded: [], robotAsked: 0 };
  return {
    calls,
    deps: {
      store: {
        signupCounts: async () => counts,
        recordSignup: async (pool, a) => { calls.recorded.push(a); },
        emailHasArionSite: async () => hasSite,
        markFreeSite: async () => {},
        recordEvent: async () => {},
      },
      checkRobot: async () => { calls.robotAsked += 1; return { state: robot }; },
      onceStore: () => async () => true,
      handleCheckoutCompleted: async () => { calls.checkout += 1; },
      readSignupSession: async () => ({ tenant_id: 'T9', site_id: 'S9' }),
      claimLabel: async () => true,
      labelTaken: async () => false,
      newSessionId: () => 'free_abc',
    },
  };
}
const go = (input, o) => {
  const t = signupDeps(o);
  return Signup.freeSignup({}, { email: 'owner@summitlawn.com', ip: '1.2.3.4', altcha: 'x', ...input }, { env: PROD }, t.deps).then((out) => ({ out, calls: t.calls }));
};

test('free sign-up refuses without the person check: no answer, a wrong answer and no key on production', async () => {
  for (const robot of ['missing', 'failed', 'expired', 'replayed']) {
    const { out, calls } = await go({ altcha: robot === 'missing' ? null : 'x' }, { robot });
    assert.equal(out.code, 'ROBOT_CHECK_FAILED', robot);
    assert.equal(calls.checkout, 0, `${robot}: nothing is made`);
  }
  const closed = await go({}, { robot: 'skipped' });
  assert.equal(closed.out.code, 'SIGNUP_CLOSED', 'no robot-check key on production: closed, never unchecked');
  assert.equal(closed.calls.checkout, 0);
  const ok = await go({}, { robot: 'ok' });
  assert.equal(ok.out.ok, true);
  assert.equal(ok.calls.checkout, 1);
});

test('free sign-up refuses a filled hidden field before anything else, and keeps nothing', async () => {
  assert.equal(Signup.TRAP_FIELD, 'company_website');
  for (const trap of ['https://spam.example', 'x', ' a ']) {
    const { out, calls } = await go({ trap }, { robot: 'ok' });
    assert.deepEqual([out.ok, out.status, out.code], [false, 400, 'ROBOT_CHECK_FAILED'], `trap ${JSON.stringify(trap)}`);
    assert.equal(calls.checkout, 0, 'nothing made');
    assert.equal(calls.recorded.length, 0, 'nothing kept');
    assert.equal(calls.robotAsked, 0, 'refused before the robot check spends its answer');
  }
  for (const trap of [undefined, null, '', '   ']) assert.equal((await go({ trap })).out.ok, true, `empty hidden field ${JSON.stringify(trap)} is a person`);
});

test('free sign-up: one free website per email, ever (a free one made before, or any ARION website)', async () => {
  const before = await go({}, { counts: { emailCreated: 1, sourceHour: 0, sourceDay: 0 } });
  assert.deepEqual([before.out.status, before.out.code, before.out.message], [409, 'ALREADY_HAS_SITE', 'This email already has a website with us. Sign in to see it.']);
  assert.equal(before.calls.checkout, 0);
  const paid = await go({}, { hasSite: true });
  assert.equal(paid.out.code, 'ALREADY_HAS_SITE');
  assert.equal(paid.calls.recorded.at(-1).outcome, 'refused', 'the refusal is kept for the hourly limits');
});

test('the sign-up door passes the hidden field through: a robot gets 400, a person gets the onboarding link', async () => {
  const saved = { ...freeSiteDeps };
  const inputs = [];
  Object.assign(freeSiteDeps, {
    getPool: async () => ({}),
    env: () => ({}),
    signup: async (pool, input) => { inputs.push(input); return Signup.freeSignup(pool, input, { env: PROD }, signupDeps().deps); },
  });
  const app = express();
  app.use(express.json());
  app.use('/onboarding/free-site', createFreeSiteSignupRouter());
  const server = app.listen(0);
  const url = `http://127.0.0.1:${server.address().port}/onboarding/free-site`;
  const post = (body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  try {
    const robot = await post({ email: 'owner@summitlawn.com', label: 'summitlawn', altcha: 'x', company_website: 'http://spam.example' });
    assert.equal(robot.status, 400);
    assert.equal((await robot.json()).error.code, 'ROBOT_CHECK_FAILED');
    assert.equal(inputs[0].trap, 'http://spam.example');
    const person = await post({ email: 'owner@summitlawn.com', label: 'summitlawn', altcha: 'x', company_website: '' });
    assert.equal(person.status, 201);
    const j = await person.json();
    assert.equal(j.data.next, '/pricing/onboarding?session_id=free_abc&product=arion', 'the Portal opens the ARION website steps, never the OLIVER form');
    assert.equal(j.data.verifyEmail, true);
  } finally {
    server.close();
    Object.assign(freeSiteDeps, saved);
  }
});

/* ── Report this site ─────────────────────────────────────────────────────── */

function reportApp({ robot = 'ok' } = {}) {
  const saved = { ...freeSiteDeps };
  const seen = { inserted: [], told: [], takeDowns: 0, states: 0 };
  Object.assign(freeSiteDeps, {
    getPool: async () => ({}),
    env: () => ({ NODE_ENV: 'production', ALTCHA_HMAC_KEY: 'k', FREE_SITE_REPORTS_EMAIL: 'abuse@ida.test' }),
    checkRobot: async () => ({ state: robot }),
    onceStore: () => async () => true,
    notify: async (a) => { seen.told.push(a); return { status: 'queued' }; },
    background: (fn) => fn(),
    life: { ...saved.life, takeDown: async () => { seen.takeDowns += 1; return { ok: true }; }, sleep: async () => { seen.takeDowns += 1; return { ok: true }; } },
    store: {
      ...saved.store,
      recentReportsFrom: async () => 0,
      findFreeSiteByLabel: async () => ({ site_id: 'S1', tenant_id: 'T1', free_state: 'active' }),
      insertReport: async (pool, r) => { seen.inserted.push(r); return `REP${seen.inserted.length}`; },
      recordEvent: async () => {},
      setState: async () => { seen.states += 1; return true; },
    },
  });
  const app = express();
  app.use('/public/free-sites', createFreeSitesPublicRouter());
  const server = app.listen(0);
  const url = `http://127.0.0.1:${server.address().port}/public/free-sites/report`;
  const post = (body, ip) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(body) });
  return { seen, post, close: () => { server.close(); Object.assign(freeSiteDeps, saved); } };
}

test('the public doors answer the dev Portal preflight (its sign-in stand-in adds x-dev-tenant to localhost calls)', async () => {
  const app = express();
  app.use('/public/free-sites', createFreeSitesPublicRouter());
  const server = app.listen(0);
  try {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/public/free-sites/challenge?scope=signup`, { method: 'OPTIONS', headers: { origin: 'http://localhost:5183', 'access-control-request-method': 'GET', 'access-control-request-headers': 'x-dev-tenant' } });
    assert.equal(r.status, 204);
    assert.match(r.headers.get('access-control-allow-headers'), /x-dev-tenant/i);
    assert.match(r.headers.get('access-control-allow-headers'), /content-type/i);
  } finally { server.close(); }
});

test('report: a filled hidden field is thanked, never stored, nobody told', async () => {
  const r = reportApp();
  try {
    const res = await r.post({ site: 'summitlawn.idasites.com', reason: 'phishing', altcha: 'x', company_website: 'http://x.example' }, '10.0.0.1');
    assert.equal(res.status, 202);
    assert.deepEqual((await res.json()).data, { received: true });
    assert.equal(r.seen.inserted.length, 0);
    assert.equal(r.seen.told.length, 0);
    const person = await r.post({ site: 'summitlawn.idasites.com', reason: 'phishing', altcha: 'x', company_website: '' }, '10.0.0.2');
    assert.equal(person.status, 202);
    assert.equal(r.seen.inserted.length, 1, 'an empty hidden field is a person');
  } finally { r.close(); }
});

test('report: 5 an hour from one place, then 429 with Retry-After; another place is not held up', async () => {
  const r = reportApp();
  try {
    const ip = '10.1.1.1';
    for (let i = 0; i < 5; i++) assert.equal((await r.post({ site: `site${i}a.idasites.com`, reason: 'spam', altcha: 'x' }, ip)).status, 202, `report ${i + 1}`);
    const sixth = await r.post({ site: 'site6a.idasites.com', reason: 'spam', altcha: 'x' }, ip);
    assert.equal(sixth.status, 429);
    assert.ok(Number(sixth.headers.get('retry-after')) > 0);
    assert.equal(r.seen.inserted.length, 5);
    assert.equal((await r.post({ site: 'site7a.idasites.com', reason: 'spam', altcha: 'x' }, '10.1.1.2')).status, 202);
  } finally { r.close(); }
});

test('report: a person always decides; many reports from many places never take a site down or rest it', async () => {
  const r = reportApp();
  try {
    for (let i = 0; i < 12; i++) assert.equal((await r.post({ site: 'secure-bank-help.idasites.com', reason: 'phishing', altcha: 'x' }, `10.2.0.${i + 1}`)).status, 202);
    assert.equal(r.seen.inserted.length, 12, 'every report is kept for IDA to read');
    assert.equal(r.seen.takeDowns, 0, 'no automatic take down');
    assert.equal(r.seen.states, 0, 'the site state is never moved by a report');
  } finally { r.close(); }
});

/* ── The owner's two emails ───────────────────────────────────────────────── */

function lifeDeps({ candidates = [], signIns = [], payload = decided(), mailOk = true } = {}) {
  const t = { events: [], states: [], published: [], emailed: [] };
  t.deps = {
    store: {
      sleepCandidates: async (pool, a) => { t.asked = a; return candidates; },
      sleepingSites: async () => [],
      setState: async (pool, s) => { t.states.push(s); return true; },
      recordEvent: async (pool, e) => { t.events.push(e); },
      lastContentRelease: async () => ({ release_id: 'R1', version: 3, manifest: { 'index.html': { sha: 'a', size: 1 } } }),
      closeReports: async () => 1,
    },
    publishStore: { loadFiles: async () => new Map([['index.html', Buffer.from('<html><body>x</body></html>')]]) },
    publishSite: async (a) => { t.published.push(a.hold); return { version: 4 }; },
    freeContext: async () => ({ policy: { state: 'x' } }),
    entitlements: async () => payload,
    emailOwner: async (pool, site, kind) => { t.emailed.push(kind); return mailOk ? { sent: true, to: 'owner@summitlawn.com', templateKey: Owner.OWNER_TEMPLATES[kind] } : { sent: false, error: 'LUMEN down' }; },
    getPlatformPool: async () => ({ request: () => ({ input() { return this; }, query: async () => ({ recordset: signIns }) }) }),
    now: () => Date.parse('2027-06-01T00:00:00Z'),
    log: () => {},
  };
  return t;
}
const Q85 = '2027-03-08T00:00:00Z'; // 85 days before now: past the 83-day notice line, not the 90
const Q100 = '2027-02-21T00:00:00Z'; // 100 days before now

test('7 days before a quiet free website rests, its owner is emailed and it is NOT rested yet', async () => {
  const site = { ...FREE, last_visit_at: Q85, owner_seen_at: Q85, created_at: '2026-12-01T00:00:00Z', rest_warned_at: null };
  const t = lifeDeps({ candidates: [site] });
  const out = await Life.tick({}, {}, t.deps);
  assert.equal(t.asked.days, 83, 'the candidates are quiet for 90 - 7 days');
  assert.deepEqual(out.warned, ['S1']);
  assert.deepEqual(out.slept, []);
  assert.deepEqual(t.emailed, ['restingSoon']);
  assert.equal(t.events[0].kind, 'rest_warned');
  assert.equal(t.states.length, 0, 'not rested on the day the owner is told');
  // A site 100 days quiet that was never told is told first too (never rested without notice).
  const never = lifeDeps({ candidates: [{ ...site, last_visit_at: Q100, owner_seen_at: Q100 }] });
  assert.deepEqual((await Life.tick({}, {}, never.deps)).warned, ['S1']);
  assert.equal(never.states.length, 0);
});

test('a told owner gets the full 7 days; then the site rests; a sign of life after the email starts over', async () => {
  const quiet = { ...FREE, last_visit_at: Q100, owner_seen_at: Q100, created_at: '2026-12-01T00:00:00Z' };
  const three = lifeDeps({ candidates: [{ ...quiet, rest_warned_at: '2027-05-29T00:00:00Z' }] });
  const o3 = await Life.tick({}, {}, three.deps);
  assert.deepEqual([o3.slept, o3.warned, o3.kept[0]?.why], [[], [], 'notice given']);
  const eight = lifeDeps({ candidates: [{ ...quiet, rest_warned_at: '2027-05-24T00:00:00Z' }] });
  const o8 = await Life.tick({}, {}, eight.deps);
  assert.deepEqual(o8.slept, ['S1']);
  assert.equal(eight.published[0], 'sleeping');
  assert.equal(eight.emailed.length, 0, 'told once, not again on the day it rests');
  // The email went before a visit: it no longer counts, so the owner is told again.
  const visited = lifeDeps({ candidates: [{ ...quiet, rest_warned_at: '2027-02-20T00:00:00Z' }] });
  assert.deepEqual((await Life.tick({}, {}, visited.deps)).warned, ['S1']);
});

test('an email that did not go leaves no rest_warned row, so the site is not rested on a notice nobody got', async () => {
  const t = lifeDeps({ candidates: [{ ...FREE, last_visit_at: Q85, owner_seen_at: Q85, created_at: '2026-12-01T00:00:00Z' }], mailOk: false });
  const out = await Life.tick({}, {}, t.deps);
  assert.deepEqual([out.warned, out.slept], [[], []]);
  assert.match(out.failed[0].reason, /resting-soon email not sent/);
  assert.equal(t.events.length, 0);
  const dry = lifeDeps({ candidates: [{ ...FREE, last_visit_at: Q85, owner_seen_at: Q85, created_at: '2026-12-01T00:00:00Z' }] });
  assert.deepEqual((await Life.tick({}, { dryRun: true }, dry.deps)).warned, ['S1']);
  assert.equal(dry.emailed.length, 0, 'a dry run sends nothing');
});

test('when IDA takes a website down, its owner is emailed (the reason stays on the history)', async () => {
  const t = lifeDeps();
  const out = await Life.takeDown({}, FREE, { by: 'staff@ida', reason: 'phishing page' }, t.deps);
  assert.equal(out.ok, true);
  assert.equal(out.ownerEmailed, true);
  assert.deepEqual(t.emailed, ['takenDown']);
  const failed = lifeDeps({ mailOk: false });
  const o2 = await Life.takeDown({}, FREE, { by: 'staff@ida', reason: 'phishing page' }, failed.deps);
  assert.deepEqual([o2.ok, o2.ownerEmailed], [true, false], 'the take down stands when the email cannot go');
});

test('the owner email goes through LUMEN\'s system template door with the free address and the sign-in link', async () => {
  const sent = [];
  const deps = { ownerOf: async () => ({ email: 'owner@summitlawn.com', businessName: 'Summit Lawn' }), send: async (a) => { sent.push(a); return { ok: true }; } };
  const out = await Owner.emailOwner({}, FREE, 'restingSoon', { env: {} }, deps);
  assert.deepEqual([out.sent, out.templateKey, out.to], [true, 'free_site_resting_soon', 'owner@summitlawn.com']);
  assert.equal(sent[0].templateKey, 'free_site_resting_soon');
  assert.equal(sent[0].tenantId, 'T1');
  assert.equal(sent[0].brandKey, 'ida');
  assert.deepEqual(sent[0].extraContext.vars, { preview_link: 'https://summitlawn.idasites.com/', welcome_link: 'https://app.getida.ai/app' });
  assert.equal((await Owner.emailOwner({}, FREE, 'takenDown', { env: {} }, deps)).templateKey, 'free_site_taken_down');
  assert.equal((await Owner.emailOwner({}, FREE, 'restingSoon', { env: {} }, { ...deps, ownerOf: async () => ({ email: null }) })).sent, false);
  assert.equal((await Owner.emailOwner({}, FREE, 'restingSoon', { env: {} }, { ...deps, send: async () => { throw new Error('boom'); } })).sent, false, 'never throws');
});

/* ── Founder > Free websites ──────────────────────────────────────────────── */

test('the review list: one row per website, in the mockup\'s words and buttons', () => {
  const base = { site_id: 'S1', tenant_id: 'T1', free_address: 'secure-bank-help', free_state: 'active', free_state_at: '2026-11-01T00:00:00Z' };
  const rep = reviewRow({ ...base, open_reports: 3, report_reason: 'phishing', report_details: "It looks like my bank's sign-in page.", reported_at: '2026-11-10T21:14:00Z', report_id: 'REP1' });
  assert.deepEqual([rep.kind, rep.action, rep.openReports, rep.reportId], ['reported', 'report', 3, 'REP1']);
  assert.equal(rep.why, `Reported: phishing. "It looks like my bank's sign-in page."`);
  const flagged = reviewRow({ ...base, free_address: 'summitlawn', scan_kind: 'scan_review', scan_reason: 'a sign-in or account warning', scan_at: '2026-11-10T18:02:00Z', published_since_scan: 1 });
  assert.deepEqual([flagged.kind, flagged.action, flagged.why], ['flagged', 'flagged', 'Flagged by the scan: a sign-in or account warning']);
  const held = reviewRow({ ...base, free_address: 'cheap-pills', scan_kind: 'scan_blocked', scan_reason: 'medicine sales wording', published_since_scan: 0 });
  assert.deepEqual([held.kind, held.state, held.why], ['held', 'not_published', 'Held by the scan: medicine sales wording']);
  assert.equal(reviewRow({ ...base, scan_kind: 'scan_blocked', published_since_scan: 2 }), null, 'a publish after the hold went live: nothing left to look at');
  const resting = reviewRow({ ...base, free_address: 'oldbakery', free_state: 'sleeping' });
  assert.deepEqual([resting.kind, resting.why], ['resting', 'Resting: no visits and no sign-in for 90 days']);
  const down = reviewRow({ ...base, free_state: 'taken_down', taken_down_reason: 'phishing page', taken_down_by: 'staff@ida', open_reports: 0 });
  assert.deepEqual([down.kind, down.action, down.why], ['taken_down', 'taken_down', 'Taken down by staff@ida: phishing page']);
  assert.equal(reviewRow({ ...base, scan_kind: 'review_cleared' }), null, 'Looks fine took it off the list');
});

/* ── <label>.idasites.com on IA's Hostinger ───────────────────────────────── */

function fakeHostinger({ existing = [], sslSeq = ['installing', 'active'], createOk = true, listedAfter = 1, zone = [] } = {}) {
  const calls = [];
  const subs = [...existing];
  let lists = 0;
  let ssl = 0;
  const hostinger = {
    findWebsite: async (d) => { calls.push(['findWebsite', d]); return { ok: true, data: { data: [{ domain: 'idasites.com', username: 'u142423944', root_directory: '/home/u142423944/domains/idasites.com/public_html' }] } }; },
    listSubdomains: async (u, d) => {
      calls.push(['list', u, d]);
      lists += 1;
      const created = calls.some((c) => c[0] === 'create');
      return { ok: true, data: (created && lists > listedAfter) || !created ? subs : subs.filter((s) => !s.fresh) };
    },
    createSubdomain: async (u, d, p, o) => {
      calls.push(['create', u, d, p, o]);
      if (!createOk) return { ok: false, error: 'refused', body: { message: 'Subdomain limit reached' } };
      subs.push({ domain: `${p}.${d}`, root_directory: `/home/${u}/domains/${d}/public_html/${o.directory}`, fresh: true });
      return { ok: true, data: { message: 'Request accepted' } };
    },
    deleteSubdomain: async (u, d, p) => { calls.push(['deleteSub', u, d, p]); return { ok: true }; },
    sslStatus: async (u, d) => { calls.push(['ssl', d]); const st = sslSeq[Math.min(ssl, sslSeq.length - 1)]; ssl += 1; return { ok: true, data: { status: st } }; },
    sslSetup: async (u, d) => { calls.push(['sslSetup', d]); return { ok: true }; },
    zone: async (d) => { calls.push(['zone', d]); return { ok: true, data: zone }; },
    deleteRecords: async (d, recs) => { calls.push(['deleteRecords', d, recs]); return { ok: true }; },
  };
  return { calls, deps: { hostinger, sleep: async () => {}, listWaits: [0, 1, 1, 1], sslWaits: [0, 1, 1, 1] } };
}

test('a free address is made on Hostinger: the subdomain in its own folder, listed, then its certificate', async () => {
  const h = fakeHostinger();
  const out = await makeFreeSubdomain('summitlawn', { env: {} }, h.deps);
  assert.deepEqual(out, { username: 'u142423944', root: '/home/u142423944/domains/idasites.com/public_html/summitlawn', https: 'on', made: true });
  const create = h.calls.find((c) => c[0] === 'create');
  assert.deepEqual(create, ['create', 'u142423944', 'idasites.com', 'summitlawn', { directory: 'summitlawn' }]);
  assert.ok(h.calls.some((c) => c[0] === 'ssl' && c[1] === 'summitlawn.idasites.com'), 'the subdomain\'s certificate is checked');
  assert.equal(h.calls.some((c) => c[0] === 'sslSetup'), false, 'Hostinger started the certificate by itself: not asked twice');
  assert.equal(freeDirectoryFor('summitlawn', { ARION_FREE_SITE_DIRECTORY: 'sites/{label}' }), 'sites/summitlawn');
  assert.equal(freeDirectoryFor('summitlawn', { ARION_FREE_SITE_DIRECTORY: '../etc' }), 'summitlawn', 'a bad folder setting falls back to the label');
});

test('the certificate is asked for once when Hostinger has not started it; a refused subdomain makes nothing', async () => {
  const slow = fakeHostinger({ sslSeq: ['not_installed', 'not_installed', 'installing', 'installing'] });
  const out = await makeFreeSubdomain('summitlawn', { env: {} }, slow.deps);
  assert.equal(out.https, 'starting');
  assert.equal(slow.calls.filter((c) => c[0] === 'sslSetup').length, 1);
  const refused = fakeHostinger({ createOk: false });
  await assert.rejects(() => makeFreeSubdomain('summitlawn', { env: {} }, refused.deps), (e) => e.code === 'SUBDOMAIN_NOT_MADE' && /Subdomain limit reached/.test(e.message));
  const taken = fakeHostinger({ existing: [{ domain: 'summitlawn.idasites.com', root_directory: '/home/u142423944/domains/idasites.com/public_html/other' }] });
  await assert.rejects(() => makeFreeSubdomain('summitlawn', { env: {} }, taken.deps), (e) => e.code === 'ADDRESS_IN_USE');
  assert.equal(taken.calls.some((c) => c[0] === 'create'), false);
  const retry = fakeHostinger({ existing: [{ domain: 'summitlawn.idasites.com', root_directory: '/home/u142423944/domains/idasites.com/public_html/summitlawn' }] });
  assert.equal((await makeFreeSubdomain('summitlawn', { env: {} }, retry.deps)).made, false, 'a Retry reuses its own subdomain');
});

test('removing a free address deletes the subdomain AND only the DNS records named exactly its label', async () => {
  const zone = [
    { name: '*', type: 'A' }, { name: '@', type: 'ALIAS' }, { name: 'www', type: 'CNAME' },
    { name: 'summitlawn', type: 'A' }, { name: 'summitlawn', type: 'AAAA' }, { name: 'summitlawn2', type: 'A' },
  ];
  const h = fakeHostinger({ existing: [{ domain: 'summitlawn.idasites.com', root_directory: '/home/u142423944/domains/idasites.com/public_html/summitlawn' }], zone });
  const out = await removeFreeAddress('summitlawn', { env: {} }, h.deps);
  assert.equal(out.removed, true);
  assert.deepEqual(h.calls.find((c) => c[0] === 'deleteSub'), ['deleteSub', 'u142423944', 'idasites.com', 'summitlawn']);
  assert.deepEqual(h.calls.find((c) => c[0] === 'deleteRecords'), ['deleteRecords', 'idasites.com', [{ name: 'summitlawn', type: 'A' }, { name: 'summitlawn', type: 'AAAA' }]]);
  assert.deepEqual(out.problems, []);
  await assert.rejects(() => removeFreeAddress('*', { env: {} }, h.deps), (e) => e.code === 'VALIDATION_ERROR', 'the wildcard is never a label');
});

test('setUpFreeAddress on production makes the subdomain and publishes to the folder Hostinger made; dev never calls Hostinger', async () => {
  const pool = { request: () => ({ input() { return this; }, query: async () => ({ recordset: [] }) }) };
  const targets = [];
  const made = [];
  const deps = {
    upsertTarget: async (p, t) => { targets.push(t); },
    setPublishMode: async () => {},
    ensureFormToken: async () => {},
    makeSubdomain: async (label) => { made.push(label); return { username: 'u142423944', root: `/home/u142423944/domains/idasites.com/public_html/${label}`, https: 'on', made: true }; },
    removeSubdomain: async () => {},
  };
  const env = { NODE_ENV: 'production', SQL_SERVER: 'prod.database.windows.net', ARION_FREE_SITE_SFTP_HOST: 'h', ARION_FREE_SITE_SFTP_USER: 'u142423944', ARION_FREE_SITE_SFTP_SECRET: 'kv:ARION-HOSTINGER-SSH-PRIVATE-KEY-PEM' };
  const out = await setUpFreeAddress(pool, { site_id: 'S1', domain: null }, { wanted: 'summitlawn', env }, deps);
  assert.deepEqual(made, ['summitlawn']);
  assert.equal(targets[0].rootPath, '/home/u142423944/domains/idasites.com/public_html/summitlawn');
  assert.deepEqual([out.url, out.https], ['https://summitlawn.idasites.com/', 'on']);
  const devMade = [];
  const dev = await setUpFreeAddress(pool, { site_id: 'S2' }, { wanted: 'summitlawn', env: { SQL_SERVER: 'localhost,1433' } }, { ...deps, makeSubdomain: async (l) => { devMade.push(l); return {}; } });
  assert.equal(dev.kind, 'folder');
  assert.deepEqual(devMade, [], 'development uses the folder target, never Hostinger');
  // The target could not be saved: the subdomain this run made comes off again.
  const removed = [];
  await assert.rejects(() => setUpFreeAddress(pool, { site_id: 'S3' }, { wanted: 'summitlawn', env }, { ...deps, upsertTarget: async () => { throw new Error('db down'); }, removeSubdomain: async (l) => { removed.push(l); } }));
  assert.deepEqual(removed, ['summitlawn']);
});

/* ── Founder > Free websites: the staff person's name goes on the history ── */

test('take down, put back, dismiss and Looks fine record the signed-in person from req.auth, not IDA staff', async () => {
  const { who } = await import('../routes/freeSites.js');
  assert.equal(who({ auth: { email: 'staff@getida.ai', oid: 'o1' } }), 'staff@getida.ai', 'production sign-in: req.auth carries the email');
  assert.equal(who({ auth: { emails: ['ciam@getida.ai'] } }), 'ciam@getida.ai', 'CIAM puts the address in emails[]');
  assert.equal(who({ auth: { preferred_username: 'pu@getida.ai' } }), 'pu@getida.ai');
  assert.equal(who({ user: { email: 'dev@local.test' } }), 'dev@local.test', 'dev sign-in still works');
  assert.equal(who({}), 'IDA staff', 'nobody known: the plain fallback');
});
