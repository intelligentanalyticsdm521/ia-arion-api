// test/seo-rii-bing-verify-1214.test.mjs
//
// D-SEO-RII-NO-LINK-CHECK (14 Dec 2026). Cause found on production (read
// only): Bing's GetUserSites lists https://rollinginitllc.com/ in IA's account
// with IsVerified=false, and GetLinkCounts answers 400 {"ErrorCode":14,
// "Message":"ERROR!!! NotAuthorized"}. The site's home page carries the right
// msvalidate.01 tag (equal to the account's code), so Bing would verify it,
// but nothing ever asked Bing to (no VerifySite call anywhere in arion).
// Fix: a refused Bing read checks the site's entry; added but not verified ->
// VerifySite, then the read runs once more the same day. When Bing still says
// no, the History says exactly that (not "check it is added").
//
// Mutation check: remove the verify step in lib/seoLinks/runner.js -> V1 RED.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runSeoLinkTick, bingFailedLine, verifyBingSite, LINK_FEATURE_KEY } from '../lib/seoLinks/runner.js';
import { verifySite } from '../lib/bingWebmaster.js';
import { planSaying, entry } from './helpers/feature-fakes.mjs';
import { fakeDb, fakeStore, fakeFeed, site, summaryResult, refDomainsResult, FEED_ENV, SITE } from './helpers/seo-links-fakes.mjs';

const ALLOWED = planSaying({ [LINK_FEATURE_KEY]: entry(true, { addon: 'seo', addon_min_tier: null }) });
const NOW = () => new Date('2026-12-15T05:07:00Z');
const okFeed = () => fakeFeed((path, body) => (path.includes('summary')
  ? { result: summaryResult(body[0].target, 3, 9) }
  : { result: refDomainsResult(body[0].target, [{ domain: 'a.com' }]) }));
const deps = (store, bing, over = {}) => ({ env: { ...FEED_ENV, BING_WMT_API_KEY: 'master' }, fetchImpl: okFeed().fetchImpl, getEntitlements: ALLOWED, log: () => {}, now: NOW, store, recordCost: async () => 1, bing, ...over });
const rii = () => site({ seo_addon_tier: 'essentials', bing_api_key: null, bing_site_url: 'https://rollinginitllc.com/', domain: 'rollinginitllc.com' });

/** A Bing that refuses link reads until the site is verified (as production on 14 Dec). */
function bingLike({ added = true, verifiedAtStart = false, verifyAnswers = true } = {}) {
  const state = { verified: verifiedAtStart, verifyCalls: [], reads: 0 };
  return {
    state,
    getLinkCounts: async () => { state.reads += 1; return state.verified ? { links: [{ url: 'https://rollinginitllc.com/', count: 3 }], totalPages: 1 } : null; },
    getUrlLinks: async () => (state.verified ? { details: [{ url: 'https://localpaper.com/story' }, { url: 'https://rollinginitllc.com/about' }], totalPages: 1 } : null),
    getSiteEntry: async () => (added ? { Url: 'https://rollinginitllc.com/', IsVerified: state.verified } : null),
    verifySite: async (_key, url) => { state.verifyCalls.push(url); if (verifyAnswers) state.verified = true; return { ok: true, verified: state.verified }; },
  };
}

test('V1 a site added to the account but never verified is verified, and its link check runs the same day', async () => {
  const bing = bingLike();
  const store = fakeStore();
  const logs = [];
  const s = await runSeoLinkTick(fakeDb({ sites: [rii()] }), deps(store, bing, { log: (m) => logs.push(m) }));
  assert.deepEqual(bing.state.verifyCalls, ['https://rollinginitllc.com/'], 'Bing was asked to verify the site once');
  assert.equal(s.bingRead, 1, 'the link check ran after the verify');
  assert.equal(s.bingSkipped, 0);
  assert.deepEqual(store.rows.map((r) => [r.source, r.domain, r.referringDomains, r.links]), [['bing', 'rollinginitllc.com', 1, 3]]);
  assert.ok(store.history.some((h) => h.siteId === SITE && /verified https:\/\/rollinginitllc\.com\/ today/.test(h.detail)), `History says it was verified: ${JSON.stringify(store.history)}`);
  assert.ok(!store.history.some((h) => h.kind === 'checks_failed'), 'no failed line once the check ran');
  assert.ok(logs.some((m) => /verified/.test(m)));
});

test('V2 Bing will not verify it: the History says the site is in the account but not verified, and names the tag', async () => {
  const bing = bingLike({ verifyAnswers: false });
  const store = fakeStore();
  const s = await runSeoLinkTick(fakeDb({ sites: [rii()] }), deps(store, bing));
  assert.equal(s.bingRead, 0);
  assert.equal(s.bingSkipped, 1);
  assert.equal(store.rows.length, 0);
  assert.equal(store.history.length, 1);
  assert.equal(store.history[0].kind, 'checks_failed');
  assert.equal(store.history[0].oncePerDay, true);
  assert.match(store.history[0].detail, /^Link check from Bing did not run: Bing Webmaster Tools has https:\/\/rollinginitllc\.com\/ but has not verified it/);
  assert.match(store.history[0].detail, /msvalidate\.01/);
});

test('V3 not in the account at all: no verify call, the History says to add it', async () => {
  const bing = bingLike({ added: false });
  const store = fakeStore();
  await runSeoLinkTick(fakeDb({ sites: [rii()] }), deps(store, bing));
  assert.deepEqual(bing.state.verifyCalls, []);
  assert.match(store.history[0].detail, /is not in IA's Bing Webmaster Tools account/);
});

test('V4 already verified and still no answer: no verify call, the old wording stays', async () => {
  const bing = { ...bingLike({ verifiedAtStart: true }), getLinkCounts: async () => null };
  const store = fakeStore();
  await runSeoLinkTick(fakeDb({ sites: [rii()] }), deps(store, bing));
  assert.deepEqual(bing.state.verifyCalls, []);
  assert.match(store.history[0].detail, /did not answer the link read for https:\/\/rollinginitllc\.com\/\. Check that this address is added and verified/);
});

test('V5 verifyBingSite and bingFailedLine answer plainly; a test Bing with no verify functions gets no verify step', async () => {
  assert.deepEqual(await verifyBingSite({ apiKey: 'k', siteUrl: 'https://x.com/', bing: { getLinkCounts: async () => null } }), { state: 'unknown' });
  assert.equal(bingFailedLine('https://x.com/', { ok: false, code: 'bing_no_answer' }, { state: 'unknown' }),
    'Link check from Bing did not run: Bing Webmaster Tools did not answer the link read for https://x.com/. Check that this address is added and verified in Bing Webmaster Tools. It is tried again tomorrow.');
});

test('V6 verifySite posts the site to VerifySite and reads Bing\'s true/false; the key never appears in an error', async () => {
  const realFetch = globalThis.fetch;
  const calls = [];
  try {
    globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return new Response(JSON.stringify({ d: true }), { status: 200 }); };
    assert.deepEqual(await verifySite('SECRETKEY', 'https://rollinginitllc.com/'), { ok: true, verified: true });
    assert.match(calls[0].url, /\/VerifySite\?apikey=SECRETKEY$/);
    assert.equal(calls[0].init.method, 'POST');
    assert.deepEqual(JSON.parse(calls[0].init.body), { siteUrl: 'https://rollinginitllc.com/' });
    globalThis.fetch = async () => new Response('{"ErrorCode":14,"Message":"NotAuthorized SECRETKEY"}', { status: 400 });
    const bad = await verifySite('SECRETKEY', 'https://rollinginitllc.com/');
    assert.equal(bad.ok, false);
    assert.doesNotMatch(bad.error, /SECRETKEY/);
    globalThis.fetch = async () => new Response(JSON.stringify({ d: false }), { status: 200 });
    assert.deepEqual(await verifySite('k', 'https://x.com/'), { ok: true, verified: false });
  } finally {
    globalThis.fetch = realFetch;
  }
});
