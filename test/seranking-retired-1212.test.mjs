// test/seranking-retired-1212.test.mjs: SE Ranking is retired (Brandon 12 Dec 2026:
// "yes, no one should be on SE Ranking"). With the keys still set, no SE Ranking
// HTTP call leaves this service unless a hand run sets SERANKING_ENABLED=1.
// On origin/main cfaab3d the content agent's probe, the onboarding writer and the
// client helpers all called SE Ranking for any business. fetch is stubbed; no
// network, no database.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Keys set, so only the retired gate can stop the calls.
process.env.SERANKING_API_SYSTEM_KEY = 'test-project-key-not-real';
process.env.SERANKING_DATA_API_KEY = 'test-data-key-not-real';
delete process.env.SERANKING_ENABLED;

const seen = [];
globalThis.fetch = async (url) => {
  seen.push(String(url));
  return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
};
const seRankingCalls = () => seen.filter((u) => /seranking\.com/i.test(u));

const { seRankingRetired } = await import('../lib/seRankingRetired.js');
const sr = await import('../lib/seranking.js');
const srData = await import('../lib/serankingData.js');
const { probeDataApi, HEALTH } = await import('../lib/contentAgent/serankingHealth.js');
const { configureForTier } = await import('../lib/seoOnboarding.js');
const { resolveProvider, PROVIDERS } = await import('../lib/contentAgent/keywordProviders.js');
const { competitorPageSuggestions } = await import('../lib/seoOwn/competitorPageSuggestions.js');

test('retired unless SERANKING_ENABLED is exactly 1', () => {
  assert.equal(seRankingRetired({}), true);
  assert.equal(seRankingRetired({ SERANKING_ENABLED: '0' }), true);
  assert.equal(seRankingRetired({ SERANKING_ENABLED: 'true' }), true);
  assert.equal(seRankingRetired({ SERANKING_ENABLED: '1' }), false);
});

test('the SE Ranking client helpers make no call', async () => {
  const before = seRankingCalls().length;
  assert.deepEqual(await sr.getPositionsHistory('2465230', '2026-12-01', '2026-12-12', 't1'), []);
  await sr.getKeywordPositions('2465230', 't1');
  await sr.listProjectEngines('2465230', 't1');
  await sr.listSiteAudits(2465230, 't1');
  const raw = await sr.rawRequest('GET', '/sites');
  assert.equal(raw.ok, false);
  assert.match(raw.errorText, /retired/);
  await srData.getKeywordData(['drain cleaning'], 'us');
  await srData.getKeywordSuggestions('drain cleaning', 'us', 10);
  assert.equal(seRankingCalls().length, before, `SE Ranking was called: ${seRankingCalls().slice(before).join(', ')}`);
});

test('the content agent probe says not configured and makes no call', async () => {
  let probed = 0;
  const r = await probeDataApi({ fetchImpl: async () => { probed++; return { status: 200, ok: true, json: async () => [] }; } });
  assert.equal(r.verdict, HEALTH.NOT_CONFIGURED);
  assert.match(r.detail, /retired/);
  assert.equal(probed, 0);
});

test('a business whose agent settings name SE Ranking gets the automatic choice, not SE Ranking', async () => {
  const pool = { request: () => ({ input() { return this; }, query: async () => ({ recordset: [{ n: 0 }] }) }) };
  const env = { SERANKING_DATA_API_KEY: 'k' }; // no data feed account, so "ours" is not chosen
  const r = await resolveProvider(pool, 'tenant-1', { configured: PROVIDERS.SE_RANKING, env, probe: probeDataApi });
  assert.notEqual(r.provider, PROVIDERS.SE_RANKING);
  assert.equal(r.provider, PROVIDERS.NONE);
  const kept = await resolveProvider(pool, 'tenant-1', { configured: PROVIDERS.RANKMATH, env });
  assert.equal(kept.provider, PROVIDERS.RANKMATH, 'other chosen providers are untouched');
});

test('onboarding writes nothing to SE Ranking for a site still holding a project id', async () => {
  const before = seRankingCalls().length;
  const site = { domain: 'example.com', primary_url: 'https://example.com', se_ranking_project_id: '123', seo_se_ranking_off_at: null };
  const r = await configureForTier(site, 'essentials');
  assert.equal(r.ok, true);
  assert.equal(r.skipped, 'se_ranking_retired');
  assert.equal(r.projectId, null);
  assert.equal(seRankingCalls().length, before);
  const unknown = await configureForTier(site, 'platinum');
  assert.equal(unknown.ok, false, 'an unknown tier is still refused');
});

test('Market Monitor suggestions never ask the old tracker for a site not switched off', async () => {
  const fetched = [];
  const fetchImpl = async (url) => { fetched.push(String(url)); return { ok: false }; };
  const oldRaw = async () => assert.fail('the old tracker was asked');
  const site = { site_id: 's1', tenant_id: 't1', domain: 'example.com', se_ranking_project_id: '123', seo_se_ranking_off_at: null };
  const out = await competitorPageSuggestions({ pool: {}, site, tenantId: 't1', siteId: 's1', deps: { readOurs: { hasOwnCompetitors: async () => false }, oldRaw, fetchImpl, env: { SERANKING_DATA_API_KEY: 'k' }, log: { warn: () => {} } } });
  assert.deepEqual(out, []);
  assert.equal(fetched.filter((u) => /seranking\.com/.test(u)).length, 0);
});

test('a hand run with SERANKING_ENABLED=1 does reach SE Ranking (the gate is what stops it)', async () => {
  process.env.SERANKING_ENABLED = '1';
  try {
    const before = seRankingCalls().length;
    await sr.rawRequest('GET', '/sites');
    assert.equal(seRankingCalls().length, before + 1);
  } finally {
    delete process.env.SERANKING_ENABLED; // unset at the top of this file
  }
});

test('every file holding an SE Ranking address goes through the gate', () => {
  // routes/arion.js holds the address only as diagnostic text (the key report).
  const TEXT_ONLY = new Set(['routes/arion.js']);
  const hits = [];
  for (const dir of ['lib', 'routes', 'workers']) {
    const walk = (d) => {
      for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
        const rel = `${d}/${e.name}`;
        if (e.isDirectory()) walk(rel);
        else if (/\.(m?js)$/.test(e.name) && /https:\/\/api4?\.seranking\.com/.test(fs.readFileSync(path.join(ROOT, rel), 'utf8'))) hits.push(rel);
      }
    };
    if (fs.existsSync(path.join(ROOT, dir))) walk(dir);
  }
  for (const rel of hits) {
    if (TEXT_ONLY.has(rel)) continue;
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.match(src, /seRankingRetired/, `${rel} holds an SE Ranking address and does not check seRankingRetired()`);
  }
  assert.ok(hits.length >= 5, `expected the five SE Ranking senders, found ${hits.join(', ')}`);
});
