// test/seranking-audits-fail-closed.test.mjs: listSiteAudits never returns the whole shared SE Ranking
// account (code sweep 1210 S6). On origin/main 8aaf89d a non-numeric project id returned every audit,
// and crawlDepth / schemaCoverage then used the newest one as this business's audit.
// fetch is stubbed; no network.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SERANKING_DATA_API_KEY = 'test-key-not-real';
process.env.SERANKING_ENABLED = '1'; // the client's own behaviour; SE Ranking is retired by default (lib/seRankingRetired.js)
const ACCOUNT = [
  { id: 1, site_id: 111, status: 'finished', last_update: '2026-12-01' },
  { id: 2, site_id: 222, status: 'finished', last_update: '2026-12-09' },
];
let calls = 0;
globalThis.fetch = async () => { calls += 1; return new Response(JSON.stringify({ items: ACCOUNT }), { status: 200 }); };
const { listSiteAudits } = await import('../lib/seranking.js');

test('a numeric project id returns only that project\'s audits', async () => {
  const r = await listSiteAudits(222, 'tenant-a');
  assert.deepEqual(r.map((a) => a.id), [2]);
});

for (const bad of [undefined, null, '', 'abc', 'site-222', NaN, 0, -5]) {
  test(`project id ${String(bad)} returns no audits, never the whole account`, async () => {
    const r = await listSiteAudits(bad, `tenant-${String(bad)}`);
    assert.deepEqual(r, []);
  });
}

test('an unusable id does not call SE Ranking at all', async () => {
  const before = calls;
  await listSiteAudits('not-a-number', 'tenant-z');
  assert.equal(calls, before);
});
