// test/free-sites.test.mjs — ARION Free on idasites.com and its anti-spam
// (PLAN_IDA_WORK 7.8 and 5.5; lib/freeSites/*, routes/freeSites.js, the
// publisher's free rules, the build's Free rules).
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import * as R from '../lib/freeSites/rules.js';
import * as G from '../lib/freeSites/gates.js';
import * as S from '../lib/freeSites/scan.js';
import * as O from '../lib/freeSites/overlay.js';
import * as P from '../lib/freeSites/policy.js';
import * as Life from '../lib/freeSites/lifecycle.js';
import * as Signup from '../lib/freeSites/signup.js';
import * as M from '../lib/sitePublish/manifest.js';
import { incomingProblem } from '../lib/sitePublish/fileGuard.js';
import { publishSite, PublishError } from '../lib/sitePublish/publisher.js';
import { freePolicy } from '../lib/freeSites/policy.js';
import { allowedFormHosts } from '../lib/freeSites/publishRules.js';
import { freeBuildInputs } from '../routes/websiteBuild.js';
import { freeLabelFor, freeDomain } from '../lib/websiteBuilder/staticHost.js';
import FR, { freeSiteDeps, createFreeSitesPublicRouter, freeSiteOwnerSeen, _resetOwnerSeen, labelFromSite } from '../routes/freeSites.js';

const files = (o) => new Map(Object.entries(o).map(([k, v]) => [k, Buffer.from(v)]));
const page = (body, title = 'Summit Lawn') => `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`;
const PAGE = page('<main><h1>Summit Lawn</h1><p>Weekly mowing in Des Moines.</p></main>');

/* ── Address rules ────────────────────────────────────────────────────────── */

test('the free sites domain is idasites.com, never a brand domain; a setting can move it', () => {
  assert.equal(R.freeSitesDomain({}), 'idasites.com');
  assert.equal(freeDomain({}), 'idasites.com');
  assert.equal(R.freeSitesDomain({ ARION_FREE_SITE_DOMAIN: 'Sites.Example.org' }), 'sites.example.org');
});

test('labels: good names pass; shape, reserved words, swear words, other companies and sign-in pages are refused', () => {
  for (const ok of ['summitlawn', 'summit-lawn', 'pineapple-bakery', 'purchase-point', 'hope-recovery-center', 'secure-storage', 'grapes-and-vines', 'classy-cuts', 'abc']) {
    assert.equal(R.labelIssue(ok), null, ok);
  }
  const code = (l) => R.labelIssue(l)?.code;
  for (const l of ['ab', '-abc', 'abc-', 'a_b', 'x'.repeat(41), 'ABC!']) assert.equal(code(l), 'bad_shape', l);
  for (const l of ['www', 'mail', 'admin', 'login', 'ida', 'idasites', 'unsubscribe', 'sh0p']) assert.equal(code(l), 'reserved', l);
  for (const l of ['fuckyeah', 'sh1t-happens', 'big-dick', 'xxx-videos']) assert.equal(code(l), 'not_allowed', l);
  for (const l of ['paypal-help', 'paypa1-help', 'my-microsoft', 'apple-support', 'chase-alerts', 'coinbasewallet', 'usps-tracking']) assert.equal(code(l), 'brand', l);
  for (const l of ['secure-login', 'verify-now', 'account-update-billing', 'mypasswordreset', 'wallet-support']) assert.equal(code(l), 'looks_like_sign_in', l);
  assert.match(R.labelProblem('admin'), /not available/);
  assert.match(R.labelProblem('ab'), /3 to 40/);
});

test('labels made from a business name are repaired, never refused', () => {
  assert.equal(freeLabelFor('Summit Lawn & Landscape'), 'summitlawnandlandscape');
  assert.equal(freeLabelFor('IA'), 'siteia');
  assert.equal(freeLabelFor('Book'), 'booksite');
  const paypal = freeLabelFor('PayPal Repairs');
  assert.match(paypal, /^site[0-9a-f]{6}$/);
  assert.equal(R.labelIssue(paypal), null);
  assert.equal(freeLabelFor('PayPal Repairs'), paypal, 'pure: the same name, the same label');
});

/* ── File gates ───────────────────────────────────────────────────────────── */

test('every site: server code and host settings are refused by the one guard (lib/sitePublish/fileGuard.js), not a free-sites copy', () => {
  for (const bad of ['x.php', 'a/shell.phtml', 'a/.htaccess', '.user.ini', 'web.config', 'run.cgi', '.htpasswd']) {
    assert.match(incomingProblem(files({ 'index.html': PAGE, [bad]: 'x' }))?.message || '', /cannot be on a website/, bad);
  }
  assert.equal(incomingProblem(files({ 'index.html': PAGE, 'assets/p-1.css': 'b{}', 'assets/p-1.js': 'x', 'logo.svg': '<svg/>' })), null);
  assert.equal(G.incomingProblems, undefined, 'one guard: lib/freeSites/gates.js does not repeat it');
  assert.equal(G.SERVER_CODE_RE, undefined, 'one guard: lib/freeSites/gates.js does not repeat it');
  // A program is a download, and downloads are not on Free (the free-site rule, on top of the one guard).
  assert.match(G.freeFileProblems(files({ 'index.html': PAGE, 'go.exe': 'x' })).join(' '), /Files to download are not on the Free plan \(go\.exe\)/);
});

test('free plan: no Raw HTML block, no downloads, no download links, at most 200 pages a publish', () => {
  assert.deepEqual(G.freeFileProblems(files({ 'index.html': PAGE, 'assets/a.css': 'x', 'pic.webp': 'x', '.htaccess': 'x' })), []);
  const raw = G.freeFileProblems(files({ 'index.html': page('<div class="ds-raw" data-x>hi</div>') }));
  assert.match(raw.join(' '), /Raw HTML blocks are not on the Free plan \(home page\)/);
  assert.match(G.freeFileProblems(files({ 'index.html': PAGE, 'menu.pdf': 'x' })).join(' '), /Files to download .*menu\.pdf/);
  assert.match(G.freeFileProblems(files({ 'index.html': page('<a href="https://x.example/app.apk">Get</a>') })).join(' '), /Links that download/);
  assert.match(G.freeFileProblems(files({ 'index.html': page('<a href="/a.png" download>Get</a>') })).join(' '), /Links that download/);
  assert.deepEqual(G.freeFileProblems(files({ 'index.html': page('<a href="/menu/">Menu</a><a href="https://x.example/pdf-guide/">Guide</a>') })), []);
  const many = { 'index.html': PAGE };
  for (let i = 0; i < 200; i++) many[`p${i}/index.html`] = PAGE;
  assert.match(G.freeFileProblems(files(many)).join(' '), /at most 200/);
});

test('designs: a Raw HTML widget anywhere is found; the page plan is cut to 5 with the required pages kept', () => {
  assert.equal(G.designHasRawHtml({ schema: 'ia-design-site', pages: [{ sections: [{ columns: [{ widgets: [{ id: 'w1', type: 'heading', content: {} }] }] }] }] }), false);
  assert.equal(G.designHasRawHtml({ schema: 'ia-design-site', pages: [{ sections: [{ columns: [{ widgets: [{ id: 'w1', type: 'group', children: [{ id: 'w2', type: 'html', content: { code: '<script>' } }] }] }] }] }] }), true);
  const plan = [
    { id: 'home' }, { id: 'services' }, { id: 'service-a', parent: 'services' }, { id: 'service-b', parent: 'services' },
    { id: 'about' }, { id: 'blog' }, { id: 'reviews' }, { id: 'contact' },
  ];
  const cut = G.capPagePlan(plan, 5);
  assert.deepEqual(cut.map((p) => p.id), ['home', 'services', 'about', 'blog', 'contact']);
  assert.deepEqual(G.capPagePlan(plan.slice(0, 4), 5).map((p) => p.id), ['home', 'services', 'service-a', 'service-b']);
});

/* ── Content scan ─────────────────────────────────────────────────────────── */

const scan = (html, o = {}) => S.scanSite(files({ 'index.html': html }), { allowedFormHosts: allowedFormHosts('https://api.example.test'), ownHost: 'summitlawn.idasites.com', ...o });

test('scan: a clean page and our own contact form pass', () => {
  assert.equal(scan(PAGE).verdict, 'pass');
  const form = page('<form class="ds-form" action="https://api.example.test/public/forms/site/S1" method="post"><input name="name"><input type="email" name="email"><textarea name="message"></textarea><input type="hidden" name="_hp"></form>');
  assert.equal(scan(form).verdict, 'pass');
});

test('scan blocks: password boxes, card and bank boxes, forms that send elsewhere, bad hosts, pages that send visitors away', () => {
  const codes = (html, o) => scan(html, o).findings.filter((f) => f.level === 'block').map((f) => f.code);
  assert.deepEqual(codes(page('<form><input type="password" name="p"></form>')), ['password_box']);
  assert.ok(codes(page('<form><input name="card_number"><input placeholder="CVV"></form>')).includes('sensitive_box'));
  assert.ok(codes(page('<form><input name="seed_phrase"></form>')).includes('sensitive_box'));
  assert.ok(codes(page('<form action="https://collect.example.net/x"><input name="email"></form>')).includes('form_elsewhere'));
  assert.ok(codes(page('<a href="https://evil.example.com/x">x</a>'), { badHosts: new Set(['example.com']) }).includes('bad_host'));
  assert.ok(codes(page('<meta http-equiv="refresh" content="0;url=https://elsewhere.example/">'), {}).includes('redirect_away'));
  assert.equal(scan(page('<input type="text" name="seed_type" placeholder="Grass seed mix">')).verdict, 'pass', 'a lawn company may ask about grass seed');
});

test('scan words: one phishing phrase asks for review, two block; crypto and pharmacy spam; another company in the title', () => {
  assert.equal(scan(page('<p>Please verify your account today.</p>')).verdict, 'review');
  assert.equal(scan(page('<p>Your account has been suspended. Verify your account to restore it.</p>')).verdict, 'block');
  assert.equal(scan(page('<p>Join our airdrop and double your bitcoin.</p>')).verdict, 'block');
  assert.equal(scan(page('<p>Buy viagra with no prescription.</p>')).verdict, 'block');
  assert.equal(scan(page('<p>Ask us about tramadol side effects.</p>')).verdict, 'review');
  assert.equal(scan(page('<h1>PayPal</h1><p>Hello</p>', 'PayPal')).verdict, 'review');
  const fake = scan(page('<h1>PayPal Security</h1><form><input type="password" name="pw"></form>', 'PayPal'));
  assert.ok(fake.findings.some((f) => f.code === 'impersonation' && f.level === 'block'));
  assert.match(S.blockWords(fake), /was not published.*the home page: a box that asks for a password/);
});

/* ── Overlay ──────────────────────────────────────────────────────────────── */

test('badge, ping and host rules go on once, come off when the badge is off, and the CSP keeps forms home', () => {
  const ht = '# Published by ARION.\nOptions -Indexes\n';
  const base = 'https://api.example.test';
  const a = O.withFreeOverlay(files({ 'index.html': PAGE, '.htaccess': ht, 'a.css': 'x' }), { badge: true, ping: true, siteId: 'S1', label: 'summitlawn', base, env: {} });
  const html = a.get('index.html').toString();
  assert.match(html, /Built with IDA<\/a>.*report-site\?site=summitlawn.*Report this site/s);
  assert.match(html, /public\/free-sites\/visit\/S1/);
  assert.ok(html.indexOf('<!--ida-free-->') < html.lastIndexOf('</body>'));
  const twice = O.withFreeOverlay(a, { badge: true, ping: true, siteId: 'S1', label: 'summitlawn', base, env: {} });
  assert.equal(twice.get('index.html').toString(), html, 'the same in, the same out');
  assert.equal(twice.get('.htaccess').toString(), a.get('.htaccess').toString());
  const csp = a.get('.htaccess').toString();
  assert.match(csp, /form-action 'self' https:\/\/api\.example\.test https:\/\/duckduckgo\.com/);
  assert.match(csp, /connect-src 'self' https:\/\/api\.example\.test/);
  assert.match(csp, /object-src 'none'/);
  assert.equal(a.get('a.css').toString(), 'x');
  const off = O.withFreeOverlay(a, { badge: false, ping: false, siteId: 'S1', label: 'summitlawn', base, env: {} });
  assert.equal(off.get('index.html').toString(), PAGE);
  assert.doesNotMatch(off.get('index.html').toString(), /Built with/);
});

test('a hold keeps every file, adds the hold page and answers every address with it', () => {
  const f = files({ 'index.html': PAGE, 'about/index.html': PAGE, '.htaccess': 'x' });
  const held = O.withHold(f, 'sleeping');
  assert.equal(held.get('index.html').toString(), PAGE, 'nothing deleted');
  assert.ok(held.has('about/index.html'));
  assert.match(held.get(O.HOLD_FILE).toString(), /This website is resting/);
  assert.match(held.get('.htaccess').toString(), /RewriteRule \^ - \[R=503,L\]/);
  assert.match(O.withHold(f, 'taken_down').get(O.HOLD_FILE).toString(), /not available/);
  assert.equal(O.isHoldManifest(M.buildManifest(held)), true);
  assert.equal(O.isHoldManifest(M.buildManifest(f)), false);
  const back = O.withFreeOverlay(held, { badge: false, ping: false, siteId: 'S1', label: 'x', base: '', env: {} });
  assert.equal(back.has(O.HOLD_FILE), false, 'the hold page is never carried over');
});

/* ── Policy ───────────────────────────────────────────────────────────────── */

const FREE = { site_id: 'S1', tenant_id: 'T1', free_site: true, arion_tier: 'lite', free_state: 'active', free_address: 'summitlawn', publish_mode: 'static' };
const decided = (extra = {}) => ({ decided: true, features: { arion_pages_limit: { limit: 5, allowed: true }, arion_no_badge: { allowed: false } }, addons: {}, ...extra });

test('policy: only the free sign-up\'s sites; a paid Lite site and an upgraded site are not free', () => {
  assert.equal(freePolicy({ ...FREE, free_site: false }, decided()), null, 'grandfathered Lite');
  assert.equal(freePolicy({ ...FREE, arion_tier: 'standard' }, decided()), null);
  const p = freePolicy(FREE, decided());
  assert.deepEqual([p.badge, p.sleeps, p.pageLimit, p.customCode, p.downloads, p.state], [true, true, 5, false, false, 'active']);
  const domain = freePolicy(FREE, decided({ addons: { custom_domain: { active: true } } }));
  assert.deepEqual([domain.badge, domain.sleeps], [false, false], 'custom domain add-on: no badge, no sleep');
  const unread = freePolicy(FREE, null);
  assert.deepEqual([unread.badge, unread.sleeps], [false, false], 'undecided: allow the feature, never put to sleep');
});

/* ── The publisher with the free rules ────────────────────────────────────── */

function fakeStore() {
  const releases = [];
  const blobs = new Map();
  return {
    releases, blobs,
    getTarget: async () => ({ kind: 'sftp', secret_ref: 'env:PW', public_url: 'https://summitlawn.idasites.com/' }),
    runningRelease: async () => null,
    lastLive: async () => null,
    startRelease: async (pool, a) => { const v = releases.length + 1; releases.push({ release_id: `R${v}`, version: v, status: 'publishing', manifest_json: JSON.stringify(a.manifest), env: a.env }); return { releaseId: `R${v}`, version: v }; },
    finishRelease: async (pool, { releaseId, ok }) => { releases.find((r) => r.release_id === releaseId).status = ok ? 'live' : 'failed'; },
    saveBlobs: async (pool, f, m) => { for (const [p, b] of f) blobs.set(m[p].sha, b); },
    loadFiles: async (pool, m) => new Map(Object.entries(m).map(([p, x]) => [p, blobs.get(x.sha)])),
    saveStorage: async () => {},
  };
}
function freeStore() {
  const events = [];
  const states = [];
  return { events, states, recordEvent: async (pool, e) => { events.push(e); }, setState: async (pool, s) => { states.push(s); return true; } };
}
function freeDeps(site, payload = decided(), extra = {}) {
  const store = fakeStore();
  const fs = freeStore();
  const sent = [];
  return {
    store, fs, sent,
    deps: {
      store, env: { ARION_PUBLIC_BASE_URL: 'https://api.example.test' }, resolveSecret: async () => ({ password: 'p' }),
      targets: { sftp: async (p) => { sent.push(p.files); return { uploaded: p.files.size, removed: 0, skipped: 0 }; } },
      freeContext: async () => { const policy = freePolicy(site, payload); return policy ? { policy, base: 'https://api.example.test', domain: 'idasites.com', badHosts: new Set(extra.badHosts || []), ownHost: 'summitlawn.idasites.com' } : null; },
      freeDeps: { store: fs },
    },
  };
}

test('a free publish: badge, ping and host rules on; the owner\'s own code left off; the measurement ID kept', async () => {
  const site = { ...FREE, tracking_json: JSON.stringify({ ga4: 'G-ABC1234', headHtml: '<script>evil()</script>' }) };
  const t = freeDeps(site);
  const out = await publishSite({ pool: {}, site, env: 'production', files: files({ 'index.html': PAGE }) }, t.deps);
  assert.equal(out.status, 'live');
  const html = t.sent[0].get('index.html').toString();
  assert.match(html, /Built with IDA/);
  assert.match(html, /G-ABC1234/);
  assert.doesNotMatch(html, /evil\(\)/);
  assert.match(t.sent[0].get('.htaccess').toString(), /Content-Security-Policy/);
});

test('a free publish is refused for Raw HTML, a download, a scam page (kept on the audit trail), and when taken down', async () => {
  const t = freeDeps(FREE);
  await assert.rejects(() => publishSite({ pool: {}, site: FREE, env: 'production', files: files({ 'index.html': page('<div class="ds-raw">x</div>') }) }, t.deps), (e) => e instanceof PublishError && e.code === 'FREE_PLAN_LIMIT' && e.status === 403);
  await assert.rejects(() => publishSite({ pool: {}, site: FREE, env: 'production', files: files({ 'index.html': PAGE, 'free.zip': 'x' }) }, t.deps), (e) => e.code === 'FREE_PLAN_LIMIT');
  await assert.rejects(() => publishSite({ pool: {}, site: FREE, env: 'production', files: files({ 'index.html': page('<form><input type="password" name="p"></form>') }) }, t.deps), (e) => e.code === 'CONTENT_HELD' && e.status === 422);
  assert.equal(t.fs.events.at(-1).kind, 'scan_blocked');
  assert.equal(t.store.releases.length, 0, 'nothing was written');
  const down = { ...FREE, free_state: 'taken_down' };
  const td = freeDeps(down);
  await assert.rejects(() => publishSite({ pool: {}, site: down, env: 'production', files: files({ 'index.html': PAGE }) }, td.deps), (e) => e.code === 'SITE_TAKEN_DOWN' && e.status === 423);
});

test('a flagged page still publishes and waits in the review list; the owner publishing a resting site wakes it', async () => {
  const t = freeDeps(FREE);
  await publishSite({ pool: {}, site: FREE, env: 'production', files: files({ 'index.html': page('<p>Please verify your account today.</p>') }) }, t.deps);
  assert.equal(t.fs.events[0].kind, 'scan_review');
  const resting = { ...FREE, free_state: 'sleeping' };
  const r = freeDeps(resting);
  await publishSite({ pool: {}, site: resting, env: 'production', files: files({ 'index.html': PAGE }), by: 'owner@x.test' }, r.deps);
  assert.deepEqual(r.fs.states[0], { siteId: 'S1', from: 'sleeping', to: 'active' });
  assert.equal(r.fs.events.at(-1).kind, 'woke');
});

test('a paid site: no free rules, but server code is refused for it too', async () => {
  const paid = { site_id: 'S2', tenant_id: 'T2', arion_tier: 'pro', publish_mode: 'static' };
  const t = freeDeps(paid);
  await publishSite({ pool: {}, site: paid, env: 'production', files: files({ 'index.html': page('<div class="ds-raw">x</div>'), 'menu.pdf': 'x' }) }, t.deps);
  assert.doesNotMatch(t.sent[0].get('index.html').toString(), /Built with/);
  await assert.rejects(() => publishSite({ pool: {}, site: paid, env: 'production', files: files({ 'index.html': PAGE, 'x.php': '<?php ?>' }) }, t.deps), (e) => e.code === 'FILE_NOT_ALLOWED');
});

test('a hold publish keeps the files, puts the hold page up and never wakes the site', async () => {
  const resting = { ...FREE, free_state: 'sleeping' };
  const t = freeDeps(resting);
  await publishSite({ pool: {}, site: resting, env: 'production', files: files({ 'index.html': PAGE, '.htaccess': 'x' }), raw: true, hold: 'sleeping' }, t.deps);
  assert.ok(t.sent[0].has(O.HOLD_FILE));
  assert.equal(t.sent[0].has('index.html'), true);
  assert.equal(t.fs.states.length, 0);
  const paid = { site_id: 'S2', tenant_id: 'T2', arion_tier: 'pro' };
  await assert.rejects(() => publishSite({ pool: {}, site: paid, env: 'production', files: files({ 'index.html': PAGE }), raw: true, hold: 'sleeping' }, freeDeps(paid).deps), (e) => e.code === 'NOT_FREE');
});

/* ── Lifecycle ────────────────────────────────────────────────────────────── */

function lifeDeps({ candidates = [], sleeping = [], signIns = [], payload = decided(), publishFails = false } = {}) {
  const events = [];
  const states = [];
  const published = [];
  const closed = [];
  const emailed = [];
  const deps = {
    store: {
      sleepCandidates: async () => candidates,
      sleepingSites: async () => sleeping,
      setState: async (pool, s) => { states.push(s); return true; },
      recordEvent: async (pool, e) => { events.push(e); },
      lastContentRelease: async () => ({ release_id: 'R1', version: 3, manifest: { 'index.html': { sha: 'a', size: 1 } } }),
      closeReports: async (pool, a) => { closed.push(a); return 2; },
    },
    publishStore: { loadFiles: async () => files({ 'index.html': PAGE }) },
    publishSite: async (a, d) => { if (publishFails) throw new Error('host said no'); published.push({ hold: a.hold, raw: a.raw, ctx: await d.freeContext({}) }); return { version: 4 }; },
    freeContext: async () => ({ policy: { state: 'x' } }),
    entitlements: async () => payload,
    emailOwner: async (pool, site, kind) => { emailed.push({ siteId: site.site_id, kind }); return { sent: true, to: 'owner@summitlawn.com', templateKey: kind }; },
    getPlatformPool: async () => ({ request: () => ({ input() { return this; }, query: async () => ({ recordset: signIns }) }) }),
    now: () => Date.parse('2027-06-01T00:00:00Z'),
    log: () => {},
  };
  return { deps, events, states, published, closed, emailed };
}
const OLD = '2027-01-01T00:00:00Z';
// The owner was told 10 days before "now" (2027-06-01), after the site's last sign of life (OLD).
const TOLD = '2027-05-22T00:00:00Z';

test('the daily check: a quiet free site rests 7 days after its owner was told (hold up, audited); a signed-in business, a custom domain and an unread plan keep theirs', async () => {
  const quiet = { ...FREE, tenant_id: 'T1', last_visit_at: OLD, owner_seen_at: OLD, created_at: OLD, rest_warned_at: TOLD };
  const t = lifeDeps({ candidates: [quiet] });
  const out = await Life.tick({}, {}, t.deps);
  assert.deepEqual(out.slept, ['S1']);
  assert.deepEqual(t.states[0], { siteId: 'S1', from: 'active', to: 'sleeping' });
  assert.equal(t.published[0].hold, 'sleeping');
  assert.equal(t.events[0].kind, 'slept');

  const signed = lifeDeps({ candidates: [quiet], signIns: [{ tenant_id: 'T1', last_sign_in_at: '2027-05-30T00:00:00Z' }] });
  assert.deepEqual((await Life.tick({}, {}, signed.deps)).slept, []);
  const domain = lifeDeps({ candidates: [quiet], payload: decided({ addons: { custom_domain: { active: true } } }) });
  assert.deepEqual((await Life.tick({}, {}, domain.deps)).slept, []);
  const unread = lifeDeps({ candidates: [quiet], payload: null });
  assert.deepEqual((await Life.tick({}, {}, unread.deps)).slept, []);
  const dry = lifeDeps({ candidates: [quiet] });
  assert.deepEqual((await Life.tick({}, { dryRun: true }, dry.deps)).slept, ['S1']);
  assert.equal(dry.states.length, 0, 'a dry run changes nothing');
});

test('wake: a resting site whose business came back goes back up from its last real release', async () => {
  const resting = { ...FREE, free_state: 'sleeping', free_state_at: '2027-03-01T00:00:00Z', owner_seen_at: '2027-05-01T00:00:00Z' };
  const t = lifeDeps({ sleeping: [resting] });
  const out = await Life.tick({}, {}, t.deps);
  assert.deepEqual(out.woke, ['S1']);
  assert.deepEqual(t.states[0], { siteId: 'S1', from: 'sleeping', to: 'active' });
  assert.equal(t.published[0].hold, null);
  assert.equal(t.published[0].raw, true);
  const still = lifeDeps({ sleeping: [{ ...resting, owner_seen_at: '2027-02-01T00:00:00Z' }] });
  assert.deepEqual((await Life.tick({}, {}, still.deps)).woke, []);
});

test('take down closes the reports and holds the site; put back skips the scan; a host failure undoes the state', async () => {
  const t = lifeDeps();
  assert.equal((await Life.takeDown({}, FREE, { by: 'staff@ida', reason: '' }, t.deps)).ok, false, 'a reason is required');
  const down = await Life.takeDown({}, FREE, { by: 'staff@ida', reason: 'phishing page' }, t.deps);
  assert.equal(down.ok, true);
  assert.equal(down.reportsClosed, 2);
  assert.equal(t.published[0].hold, 'taken_down');
  assert.deepEqual([t.events[0].kind, t.events[0].by, t.events[0].reason], ['taken_down', 'staff@ida', 'phishing page']);
  assert.equal(t.closed[0].status, 'actioned');
  const back = await Life.restore({}, { ...FREE, free_state: 'taken_down' }, { by: 'staff@ida', note: 'fixed' }, t.deps);
  assert.equal(back.ok, true);
  assert.equal(t.published[1].ctx.skipScan, true);
  assert.equal((await Life.restore({}, FREE, { by: 'x', note: 'y' }, t.deps)).ok, false, 'only a taken-down site is put back');
  const fail = lifeDeps({ publishFails: true });
  const r = await Life.takeDown({}, FREE, { by: 'staff', reason: 'scam' }, fail.deps);
  assert.equal(r.ok, false);
  assert.deepEqual(fail.states.map((s) => s.to), ['taken_down', 'active'], 'the state goes back when the host did not take it');
});

/* ── Sign-up ──────────────────────────────────────────────────────────────── */

function signupDeps({ robot = 'ok', counts = { emailCreated: 0, sourceHour: 0, sourceDay: 0 }, hasSite = false, taken = false } = {}) {
  const calls = { checkout: null, marked: null, recorded: [], claimed: null };
  return {
    calls,
    deps: {
      store: {
        signupCounts: async () => counts,
        recordSignup: async (pool, a) => { calls.recorded.push(a); },
        emailHasArionSite: async () => hasSite,
        markFreeSite: async (pool, id) => { calls.marked = id; },
        recordEvent: async () => {},
      },
      checkRobot: async () => ({ state: robot }),
      onceStore: () => async () => true,
      handleCheckoutCompleted: async (pool, s) => { calls.checkout = s; },
      readSignupSession: async () => ({ tenant_id: 'T9', site_id: 'S9' }),
      claimLabel: async (pool, siteId, label) => { calls.claimed = label; return true; },
      labelTaken: async () => taken,
      newSessionId: () => 'free_abc',
    },
  };
}
const PROD = { NODE_ENV: 'production', ALTCHA_HMAC_KEY: 'k' };

test('free sign-up: the robot check is required; throwaway inboxes, repeat emails and busy sources are refused', async () => {
  const go = (input, o) => Signup.freeSignup({}, { email: 'owner@summitlawn.com', ip: '1.2.3.4', altcha: 'x', ...input }, { env: PROD }, signupDeps(o).deps);
  assert.equal((await go({}, { robot: 'failed' })).code, 'ROBOT_CHECK_FAILED');
  assert.equal((await go({}, { robot: 'replayed' })).code, 'ROBOT_CHECK_FAILED');
  assert.equal((await go({}, { robot: 'skipped' })).code, 'SIGNUP_CLOSED', 'no key in production: closed, never unchecked');
  assert.equal((await go({ email: 'x@mailinator.com' })).code, 'EMAIL_THROWAWAY');
  assert.equal((await go({ email: 'not an email' })).code, 'VALIDATION_ERROR');
  assert.equal((await go({}, { counts: { emailCreated: 1, sourceHour: 0, sourceDay: 0 } })).code, 'ALREADY_HAS_SITE');
  assert.equal((await go({}, { hasSite: true })).code, 'ALREADY_HAS_SITE');
  assert.equal((await go({}, { counts: { emailCreated: 0, sourceHour: 5, sourceDay: 0 } })).status, 429);
  assert.equal((await go({}, { counts: { emailCreated: 0, sourceHour: 0, sourceDay: 3 } })).status, 429);
  assert.equal((await go({ label: 'paypal-help' })).code, 'ADDRESS_NOT_ALLOWED');
  assert.equal((await go({ label: 'summitlawn' }, { taken: true })).code, 'ADDRESS_TAKEN');
});

test('free sign-up: the paid sign-up\'s set-up with the Free plan, then the site is marked free and the address claimed', async () => {
  const t = signupDeps();
  const out = await Signup.freeSignup({}, { email: 'Owner@SummitLawn.com', ip: '1.2.3.4', altcha: 'x', label: 'summitlawn', businessName: 'Summit Lawn' }, { env: PROD }, t.deps);
  assert.deepEqual([out.ok, out.sessionId, out.siteId, out.label], [true, 'free_abc', 'S9', 'summitlawn']);
  assert.equal(t.calls.checkout.id, 'free_abc');
  assert.deepEqual([t.calls.checkout.metadata.product, t.calls.checkout.metadata.arion_plan, t.calls.checkout.customer_email], ['arion', 'lite', 'owner@summitlawn.com']);
  assert.equal(t.calls.checkout.subscription, null);
  assert.equal(t.calls.marked, 'S9');
  assert.equal(t.calls.recorded.at(-1).outcome, 'created');
  assert.notEqual(t.calls.recorded.at(-1).sourceHash, '1.2.3.4', 'the address is never kept as it is');
});

/* ── The build on Free ────────────────────────────────────────────────────── */

test('the build on Free: a static site on the free address with the plan\'s pages; the custom domain add-on may use its domain', () => {
  const inputs = { siteType: 'wordpress', address: { kind: 'buy', domain: 'summitlawn.com', label: '' }, pages: [] };
  const p = freePolicy(FREE, decided());
  assert.deepEqual(freeBuildInputs(inputs, p), { siteType: 'static', pageLimit: 5, address: { kind: 'free', domain: '', label: '' }, pages: [] });
  const withDomain = freePolicy(FREE, decided({ addons: { custom_domain: { active: true } } }));
  assert.equal(freeBuildInputs(inputs, withDomain).address.kind, 'buy');
  assert.equal(freeBuildInputs(inputs, null), inputs, 'not a free website: unchanged');
});

/* ── Routes ───────────────────────────────────────────────────────────────── */

test('report: the address in any shape; a reason from the list; the robot check; IDA is told; one a day per site from one place', async () => {
  assert.equal(labelFromSite('https://Acme.IDASites.com/about', 'idasites.com'), 'acme');
  assert.equal(labelFromSite('acme', 'idasites.com'), 'acme');
  assert.equal(labelFromSite('not a site', 'idasites.com'), null);

  const saved = { ...freeSiteDeps };
  const inserted = [];
  const told = [];
  let recent = 0;
  let robot = 'ok';
  Object.assign(freeSiteDeps, {
    getPool: async () => ({}),
    env: () => ({ NODE_ENV: 'production', ALTCHA_HMAC_KEY: 'k', FREE_SITE_REPORTS_EMAIL: 'abuse@ida.test' }),
    checkRobot: async () => ({ state: robot }),
    onceStore: () => async () => true,
    notify: async (a) => { told.push(a); return { status: 'queued' }; },
    background: (fn) => fn(),
    store: {
      ...saved.store,
      recentReportsFrom: async () => recent,
      findFreeSiteByLabel: async () => ({ site_id: 'S1', tenant_id: 'T1' }),
      insertReport: async (pool, r) => { inserted.push(r); return 'REP1'; },
      recordEvent: async () => {},
    },
  });
  const app = express();
  app.use('/public/free-sites', createFreeSitesPublicRouter());
  const server = app.listen(0);
  const url = `http://127.0.0.1:${server.address().port}/public/free-sites/report`;
  const post = (body, ip = '9.9.9.1') => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(body) });
  try {
    assert.equal((await post({ site: 'acme.idasites.com', reason: 'nonsense', altcha: 'x' })).status, 400);
    assert.equal((await post({ site: '', reason: 'phishing', altcha: 'x' })).status, 400);
    robot = 'failed';
    assert.equal((await post({ site: 'acme.idasites.com', reason: 'phishing', altcha: 'x' })).status, 400);
    robot = 'ok';
    const ok = await post({ site: 'https://acme.idasites.com/', reason: 'phishing', details: 'asks for my bank password', altcha: 'x' });
    assert.equal(ok.status, 202);
    assert.deepEqual([inserted[0].label, inserted[0].reason, inserted[0].siteId], ['acme', 'phishing', 'S1']);
    assert.match(told[0].subject, /acme\.idasites\.com \(phishing\)/);
    recent = 1;
    assert.equal((await post({ site: 'acme', reason: 'spam', altcha: 'x' })).status, 202);
    assert.equal(inserted.length, 1, 'the same place reporting the same site again the same day is one report');
    for (let i = 0; i < 6; i++) await post({ site: 'acme', reason: 'spam', altcha: 'x' }, '7.7.7.7');
    assert.equal((await post({ site: 'acme', reason: 'spam', altcha: 'x' }, '7.7.7.7')).status, 429);
  } finally {
    server.close();
    Object.assign(freeSiteDeps, saved);
  }
});

test('owner activity: a signed-in request stamps the business and wakes its resting site; IDA\'s view-as never does', async () => {
  _resetOwnerSeen();
  const saved = { ...freeSiteDeps };
  const woke = [];
  const stamped = [];
  Object.assign(freeSiteDeps, {
    getPool: async () => ({}),
    background: (fn) => fn(),
    store: { ...saved.store, stampOwnerSeen: async (pool, t) => { stamped.push(t); return ['S1']; }, getSite: async () => ({ ...FREE, free_state: 'sleeping' }) },
    life: { ...saved.life, wake: async (pool, site) => { woke.push(site.site_id); return { ok: true }; } },
  });
  try {
    const mw = freeSiteOwnerSeen();
    let nexts = 0;
    mw({ tenant: { tenantId: 'T-view' }, viewAsReadOnly: true }, {}, () => { nexts += 1; });
    mw({ tenant: { tenantId: 'T1' }, user: { email: 'owner@x.test' } }, {}, () => { nexts += 1; });
    await new Promise((r) => setImmediate(r));
    assert.equal(nexts, 2, 'never holds the request');
    assert.deepEqual(stamped, ['T1']);
    assert.deepEqual(woke, ['S1']);
    mw({ tenant: { tenantId: 'T1' } }, {}, () => {});
    await new Promise((r) => setImmediate(r));
    assert.equal(stamped.length, 1, 'once every ten minutes per business');
  } finally {
    Object.assign(freeSiteDeps, saved);
    _resetOwnerSeen();
  }
});

test('the router module exports every door', () => {
  for (const k of ['createFreeSitesPublicRouter', 'createFreeSiteSignupRouter', 'createFreeSitesAdminRouter', 'createFreeSitesInternalRouter', 'freeSiteOwnerSeen']) assert.equal(typeof FR[k], 'function', k);
  assert.match(Life.LAST_SIGN_IN_SQL, /COL_LENGTH\('core\.users', 'last_sign_in_at'\) IS NULL/);
  assert.equal(P.SLEEP_AFTER_DAYS, 90);
});

test('the daily check door: needs the ingest key, answers the summary the arion-func timer reads, has a switch', async () => {
  const saved = { ...freeSiteDeps };
  const before = process.env.ARION_INGEST_KEY;
  process.env.ARION_INGEST_KEY = 'ingest-test';
  let off = false;
  Object.assign(freeSiteDeps, {
    getPool: async () => ({}),
    env: () => (off ? { FREE_SITES_SLEEP_DISABLED: 'true' } : {}),
    life: { ...saved.life, tick: async (pool, o) => ({ slept: ['S1'], woke: [], kept: [], failed: [], dryRun: o.dryRun }) },
  });
  const app = express();
  app.use(express.json());
  app.use('/internal/free-sites', FR.createFreeSitesInternalRouter());
  const server = app.listen(0);
  const url = `http://127.0.0.1:${server.address().port}/internal/free-sites/tick`;
  const ring = (key, body = {}) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-arion-ingest-key': key }, body: JSON.stringify(body) });
  try {
    assert.equal((await ring('wrong')).status, 401);
    const r = await (await ring('ingest-test', { dryRun: true })).json();
    assert.deepEqual(r.summary, { slept: 1, woke: 0, warned: 0, failed: 0, dryRun: true, more: false });
    off = true;
    assert.equal((await (await ring('ingest-test')).json()).data.skipped, true);
  } finally {
    server.close();
    Object.assign(freeSiteDeps, saved);
    if (before === undefined) delete process.env.ARION_INGEST_KEY; else process.env.ARION_INGEST_KEY = before;
  }
});

test('free site CSP lets our Portal frame the site and drops X-Frame-Options (1208)', () => {
  const csp = O.freeCsp({ env: { FREE_SITE_FRAME_ANCESTORS: 'https://uat.example.com http://bad.example.com https://x.example.com;evil' } });
  const fa = csp.split('; ').find((d) => d.startsWith('frame-ancestors'));
  assert.equal(fa, "frame-ancestors 'self' https://app.getida.ai https://portal.intelligentanalyticsdm.com https://uat.example.com");
  const ht = O.htaccessBlock({ env: {} });
  assert.ok(!/X-Frame-Options/i.test(ht));
  assert.ok(/frame-ancestors 'self' https:\/\/app\.getida\.ai/.test(ht));
});
