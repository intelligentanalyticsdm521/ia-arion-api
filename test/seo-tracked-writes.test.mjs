// The tracked keywords and AI prompts written to OUR tables and SE Ranking
// side by side (routes/arion/seoTracked.js; SEO without SE Ranking, run 3).
// Every route runs for real over HTTP with stand-ins for the database writes
// (lib/seoOwn/keywordWrite.js, recorded) and for SE Ranking (failing on
// demand). The SQL itself runs for real in seo-tracked-writes-dev-db.test.mjs.
//
// MUTATIONS (run by hand 2026-10-16 with scripts in the session scratchpad;
// each RED, restored, GREEN):
//   - the add's write to ours removed                      -> "ours is written even when SE Ranking fails" RED
//   - the add's SE Ranking error rethrown (fails the add)  -> same test RED
//   - the removal's write to ours removed                  -> "removal: ours first" RED
//   - the list never reads ours (always SE Ranking)        -> "the list reads ours once it has rows" RED
//   - the list's fallback removed (ours only)              -> "falls back to SE Ranking's list" RED
//   - the prompt's write to ours removed                   -> "prompt: ours is written" RED
//   - vendorProjectId ignores the switch-off               -> "switched off SE Ranking" RED
// Skeptic pass 2026-10-16:
//   - the list drops the keywords only SE Ranking has once ours has rows -> "stays on the page" RED
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createSeoTrackedRouter, keywordCapForTier, NOT_SET_UP_WORDS } from '../routes/arion/seoTracked.js';
import { planRemoval, cleanKeyword, toTrackedKeywordRow } from '../lib/seoOwn/keywordWrite.js';

const TENANT = 'aaaaaaaa-0000-4000-8000-00000000000a';
const SITE = 'aaaaaaaa-1111-4111-8111-00000000000a';

function fakeKw({ listRows = [], space = { keywords: [], maps: [] }, failList = false } = {}) {
  const calls = [];
  return {
    calls,
    cleanKeyword,
    planRemoval,
    countActiveKeywords: async () => { calls.push(['count']); return 0; },
    addOurKeywords: async (pool, p) => { calls.push(['add', p.keywords, p.source, p.cap]); return { added: p.keywords, reactivated: [], exists: [], full: [], keptRemoved: [], ids: {} }; },
    stampVendorKeywordIds: async (pool, p) => { calls.push(['stamp', p.vendorKeywords.length]); return 0; },
    readKeywordIdSpace: async () => { calls.push(['space']); return space; },
    markKeywordsRemoved: async (pool, p) => { calls.push(['remove', p.ourIds]); return p.ourIds.length; },
    readTrackedKeywordList: async () => { calls.push(['list']); if (failList) throw new Error('db down'); return listRows; },
    addOurPrompt: async (pool, p) => { calls.push(['prompt', p.text, p.cap]); return { outcome: 'added', promptId: '77' }; },
    removeOurPromptByVendorRef: async (pool, p) => { calls.push(['prompt_remove', p.ref]); return 1; },
  };
}

function fakeVendor({ fail = false } = {}) {
  const calls = [];
  const boom = (name) => async () => { calls.push([name]); throw new Error('the earlier tracker is down'); };
  if (fail) {
    return { calls, getProjectKeywords: boom('list'), addKeywords: boom('add'), removeKeywords: boom('remove'), listAIEngines: boom('engines'), getAIPrompts: boom('prompts'), addAIPrompt: boom('addPrompt'), removeAIPrompt: boom('removePrompt') };
  }
  return {
    calls,
    getProjectKeywords: async () => { calls.push(['list']); return [{ id: '501', name: 'drain cleaning' }]; },
    addKeywords: async (pid, kws) => { calls.push(['add', kws]); return { added: kws, errors: [] }; },
    removeKeywords: async (pid, ids) => { calls.push(['remove', ids]); return true; },
    listAIEngines: async () => { calls.push(['engines']); return [{ base_name: 'google_ai_mode', llm_id: 9 }]; },
    getAIPrompts: async () => { calls.push(['prompts']); return []; },
    addAIPrompt: async () => { calls.push(['addPrompt']); return { added: 1 }; },
    removeAIPrompt: async () => { calls.push(['removePrompt']); return true; },
  };
}

function appWith({ site, kw, seranking }) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.tenant = { tenantId: TENANT }; req.user = { userId: null }; next(); });
  app.use('/arion', createSeoTrackedRouter({ getPool: async () => ({}), loadSite: async () => site, kw, seranking }));
  return app;
}

async function call(app, method, path, body) {
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/arion${path}`, {
      method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  } finally { server.close(); }
}

const growthSite = (extra = {}) => ({ site_id: SITE, tenant_id: TENANT, seo_addon_tier: 'growth', se_ranking_project_id: '2465230', ...extra });

test('add: ours is written even when SE Ranking fails, and the answer says so', async () => {
  const kw = fakeKw();
  const seranking = fakeVendor({ fail: true });
  const r = await call(appWith({ site: growthSite(), kw, seranking }), 'POST', '/seo/keywords/add', { siteId: SITE, keywords: ['  drain   cleaning ', 'water heater repair', 'drain cleaning'] });
  assert.equal(r.status, 200);
  const add = kw.calls.find((c) => c[0] === 'add');
  assert.ok(add, 'ours is written');
  assert.deepEqual(add[1], ['drain cleaning', 'water heater repair'], 'cleaned and deduplicated');
  assert.equal(add[2], 'by_hand');
  assert.equal(add[3], keywordCapForTier('growth'));
  assert.equal(r.body.ours.ok, true);
  assert.equal(r.body.ours.added, 2);
  assert.equal(r.body.vendor.ok, false);
  assert.ok(seranking.calls.some((c) => c[0] === 'add'), 'SE Ranking was asked too');
});

test('add: ours first, then SE Ranking, then the SE Ranking ids stamped on ours', async () => {
  const kw = fakeKw();
  const seranking = fakeVendor();
  const r = await call(appWith({ site: growthSite(), kw, seranking }), 'POST', '/seo/keywords/add', { siteId: SITE, keywords: ['drain cleaning'] });
  assert.equal(r.status, 200);
  assert.equal(r.body.vendor.ok, true);
  const order = kw.calls.map((c) => c[0]);
  assert.ok(order.indexOf('add') < order.indexOf('stamp'), 'stamped after both writes');
});

test('add: a site with no SE Ranking project still gets ours; the cap is the larger count', async () => {
  const kw = fakeKw();
  const r = await call(appWith({ site: growthSite({ se_ranking_project_id: null }), kw, seranking: fakeVendor() }), 'POST', '/seo/keywords/add', { siteId: SITE, keywords: ['drain cleaning'] });
  assert.equal(r.status, 200);
  assert.equal(r.body.vendor.skipped, 'no_project');
  assert.ok(kw.calls.some((c) => c[0] === 'add'));
  const over = await call(appWith({ site: growthSite({ seo_addon_tier: 'starter' }), kw: fakeKw(), seranking: fakeVendor() }), 'POST', '/seo/keywords/add', { siteId: SITE, keywords: Array.from({ length: 11 }, (_, i) => `kw ${i}`) });
  assert.equal(over.status, 400);
  assert.equal(over.body.error.code, 'TIER_CAP_EXCEEDED');
  const none = await call(appWith({ site: growthSite({ seo_addon_tier: null, se_ranking_project_id: null }), kw: fakeKw(), seranking: fakeVendor() }), 'POST', '/seo/keywords/add', { siteId: SITE, keywords: ['x y'] });
  assert.equal(none.status, 400);
  assert.equal(none.body.error.message, NOT_SET_UP_WORDS);
  assert.doesNotMatch(none.body.error.message, /SE Ranking/);
});

test('removal: ours first and on its own, even when SE Ranking fails; ids read in both spaces', async () => {
  const space = {
    keywords: [
      { seo_keyword_id: 11, keyword: 'drain cleaning', se_ranking_keyword_id: '501', status: 'active' },
      { seo_keyword_id: 12, keyword: 'water heater repair', se_ranking_keyword_id: null, status: 'active' },
    ],
    maps: [{ se_keyword_id: '499', seo_keyword_id: 11 }],
  };
  const kw = fakeKw({ space });
  const r = await call(appWith({ site: growthSite(), kw, seranking: fakeVendor({ fail: true }) }), 'DELETE', '/seo/keywords', { siteId: SITE, keywordIds: [501, 12] });
  assert.equal(r.status, 200);
  const rm = kw.calls.find((c) => c[0] === 'remove');
  assert.ok(rm, 'ours is marked removed');
  assert.deepEqual(rm[1].sort(), ['11', '12']);
  assert.equal(r.body.ours.ok, true);
  assert.equal(r.body.vendor.ok, false);
  assert.equal(r.body.ok, true);

  // with SE Ranking up: its ids plus the one found by text
  const kw2 = fakeKw({ space });
  const sr = fakeVendor();
  sr.getProjectKeywords = async () => { sr.calls.push(['list']); return [{ id: '777', name: 'Water heater repair' }]; };
  await call(appWith({ site: growthSite(), kw: kw2, seranking: sr }), 'DELETE', '/seo/keywords', { siteId: SITE, keywordIds: [501, 12] });
  const removed = sr.calls.find((c) => c[0] === 'remove');
  assert.deepEqual(removed[1].sort(), ['501', '777']);
});

test('planRemoval: an SE Ranking id first, then ours, then a keyword only SE Ranking has', () => {
  const space = {
    keywords: [
      { seo_keyword_id: 5, keyword: 'a', se_ranking_keyword_id: '9001' },
      { seo_keyword_id: 9001, keyword: 'b', se_ranking_keyword_id: null },
      { seo_keyword_id: 6, keyword: 'c', se_ranking_keyword_id: null },
    ],
    maps: [{ se_keyword_id: '42', seo_keyword_id: 5 }],
  };
  const p = planRemoval(['9001', '42', '6', '31337', 'not-a-number'], space);
  assert.deepEqual(p.ourIds.sort(), ['5', '6']);
  assert.deepEqual(p.vendorIds.sort(), ['31337', '42', '9001']);
  assert.deepEqual(p.textsToMatch, ['c']);
});

test('the list reads ours once it has rows, and falls back to SE Ranking\'s list', async () => {
  const row = toTrackedKeywordRow({ seo_keyword_id: 11, keyword: 'drain cleaning', se_ranking_keyword_id: '501', tags_json: '["local"]', first_check: new Date('2026-10-01T00:00:00Z'), latest: 4 });
  assert.deepEqual(row, { id: '501', keywordId: '11', name: 'drain cleaning', group_id: null, group: null, link: null, first_check_date: '2026-10-01', tags: ['local'], position: 4, source: 'ours' });
  assert.equal(toTrackedKeywordRow({ seo_keyword_id: 12, keyword: 'x', se_ranking_keyword_id: null }).id, '12', 'our own id when SE Ranking has none');

  const sr = fakeVendor();
  const ours = await call(appWith({ site: growthSite(), kw: fakeKw({ listRows: [row] }), seranking: sr }), 'GET', `/seo/keywords?siteId=${SITE}`);
  assert.equal(ours.body.source, 'ours');
  assert.deepEqual(ours.body.data, [row], 'a keyword both lists have is listed once (ours)');
  assert.equal(ours.body.project_id, '2465230');

  // Side by side: a keyword only SE Ranking has stays on the page (skeptic pass).
  const more = { ...fakeVendor(), getProjectKeywords: async () => [{ id: '501', name: 'drain cleaning' }, { id: '777', name: 'Water  Heater repair' }, { id: '888', name: 'sump pump' }] };
  const ourTwo = toTrackedKeywordRow({ seo_keyword_id: 12, keyword: 'water heater repair', se_ranking_keyword_id: null });
  const merged = await call(appWith({ site: growthSite(), kw: fakeKw({ listRows: [row, ourTwo] }), seranking: more }), 'GET', `/seo/keywords?siteId=${SITE}`);
  assert.deepEqual(merged.body.data.map((k) => k.id), ['501', '12', '888'], 'ours, then the keyword only SE Ranking has; none listed twice (by id or text)');
  const vendorDown = await call(appWith({ site: growthSite(), kw: fakeKw({ listRows: [row] }), seranking: fakeVendor({ fail: true }) }), 'GET', `/seo/keywords?siteId=${SITE}`);
  assert.equal(vendorDown.status, 200);
  assert.deepEqual(vendorDown.body.data, [row], 'a failed earlier list leaves ours alone');

  const oursOnly = await call(appWith({ site: growthSite({ se_ranking_project_id: null }), kw: fakeKw({ listRows: [row] }), seranking: sr }), 'GET', `/seo/keywords?siteId=${SITE}`);
  assert.equal(oursOnly.body.project_id, 'ours', 'the page lists them without an SE Ranking project');

  const fallback = await call(appWith({ site: growthSite(), kw: fakeKw({ listRows: [] }), seranking: sr }), 'GET', `/seo/keywords?siteId=${SITE}`);
  assert.equal(fallback.body.source, 'se_ranking');
  assert.deepEqual(fallback.body.data, [{ id: '501', name: 'drain cleaning' }]);

  const broken = await call(appWith({ site: growthSite(), kw: fakeKw({ failList: true }), seranking: fakeVendor() }), 'GET', `/seo/keywords?siteId=${SITE}`);
  assert.equal(broken.body.source, 'se_ranking', 'a failed read of ours falls back');

  const neither = await call(appWith({ site: growthSite({ se_ranking_project_id: null }), kw: fakeKw(), seranking: sr }), 'GET', `/seo/keywords?siteId=${SITE}`);
  assert.deepEqual(neither.body, { data: [], project_id: null });
});

test('prompt: ours is written even when SE Ranking fails; the tier check comes first', async () => {
  const kw = fakeKw();
  const r = await call(appWith({ site: growthSite(), kw, seranking: fakeVendor({ fail: true }) }), 'POST', '/seo/ai-prompts', { siteId: SITE, prompt: '  best plumber   near me ', engine: 'ai_mode' });
  assert.equal(r.status, 200);
  const p = kw.calls.find((c) => c[0] === 'prompt');
  assert.ok(p, 'ours is written');
  assert.equal(p[1], 'best plumber near me');
  assert.equal(p[2], 5, 'the plan\'s prompt count');
  assert.equal(r.body.ours.promptId, '77');
  assert.equal(r.body.vendor.ok, false);

  const noProject = await call(appWith({ site: growthSite({ se_ranking_project_id: null }), kw: fakeKw(), seranking: fakeVendor() }), 'POST', '/seo/ai-prompts', { siteId: SITE, prompt: 'best plumber', engine: 'ai_mode' });
  assert.equal(noProject.status, 200);
  assert.equal(noProject.body.vendor.skipped, 'no_project');

  const kw3 = fakeKw();
  const starter = await call(appWith({ site: growthSite({ seo_addon_tier: 'starter' }), kw: kw3, seranking: fakeVendor() }), 'POST', '/seo/ai-prompts', { siteId: SITE, prompt: 'best plumber', engine: 'ai_mode' });
  assert.equal(starter.status, 403);
  assert.equal(kw3.calls.length, 0, 'nothing written on a request the tier cannot satisfy');
});

test('prompt removal: ours first, then SE Ranking', async () => {
  const kw = fakeKw();
  const r = await call(appWith({ site: growthSite(), kw, seranking: fakeVendor({ fail: true }) }), 'DELETE', `/seo/ai-prompts/123?siteId=${SITE}&llmId=9`);
  assert.equal(r.status, 200);
  assert.deepEqual(kw.calls.find((c) => c[0] === 'prompt_remove'), ['prompt_remove', '123']);
  assert.equal(r.body.ok, true);
  assert.equal(r.body.vendor.ok, false);
});

test('switched off SE Ranking: nothing is written to or read from it; ours still answers', async () => {
  const off = growthSite({ seo_se_ranking_off_at: new Date('2026-11-20T00:00:00Z') });
  const sr = fakeVendor();
  const kw = fakeKw();
  const add = await call(appWith({ site: off, kw, seranking: sr }), 'POST', '/seo/keywords/add', { siteId: SITE, keywords: ['drain cleaning'] });
  assert.equal(add.status, 200);
  assert.ok(kw.calls.some((c) => c[0] === 'add'), 'ours is written');
  assert.equal(add.body.vendor.skipped, 'no_project');
  const list = await call(appWith({ site: off, kw: fakeKw({ listRows: [] }), seranking: sr }), 'GET', `/seo/keywords?siteId=${SITE}`);
  assert.equal(list.body.source, 'ours');
  assert.deepEqual(list.body.data, []);
  const ourRow = toTrackedKeywordRow({ seo_keyword_id: 11, keyword: 'drain cleaning', se_ranking_keyword_id: '501' });
  const listed = await call(appWith({ site: off, kw: fakeKw({ listRows: [ourRow] }), seranking: sr }), 'GET', `/seo/keywords?siteId=${SITE}`);
  assert.deepEqual(listed.body.data, [ourRow], 'switched off: ours only');
  const space = { keywords: [{ seo_keyword_id: 11, keyword: 'drain cleaning', se_ranking_keyword_id: '501', status: 'active' }], maps: [] };
  const rm = await call(appWith({ site: off, kw: fakeKw({ space }), seranking: sr }), 'DELETE', '/seo/keywords', { siteId: SITE, keywordIds: [501] });
  assert.equal(rm.body.ours.removed, 1);
  const prompt = await call(appWith({ site: off, kw: fakeKw(), seranking: sr }), 'POST', '/seo/ai-prompts', { siteId: SITE, prompt: 'best plumber', engine: 'ai_mode' });
  assert.equal(prompt.body.vendor.skipped, 'no_project');
  assert.deepEqual(sr.calls, [], 'SE Ranking is never called for a switched-off site');
});

test('the words these routes answer name no vendor', () => {
  assert.doesNotMatch(NOT_SET_UP_WORDS, /SE Ranking|tenant/i);
});
