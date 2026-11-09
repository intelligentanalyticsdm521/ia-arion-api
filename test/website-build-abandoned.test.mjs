// A build left "running" by a process that stopped (a deploy, a restart, a crash)
// is closed as failed after ABANDONED_AFTER_MS without progress, so the business
// can build again (dev 9 Nov 2026: the build sat at "Writing your Services pages
// (0 of 5)" forever and every later start reused it).
import test from 'node:test';
import assert from 'node:assert/strict';
import { isAbandoned, settleAbandoned, ABANDONED_AFTER_MS, ABANDONED_WORDS } from '../lib/websiteBuilder/buildStore.js';

const NOW = Date.parse('2026-11-09T14:00:00Z');
const ago = (ms) => new Date(NOW - ms).toISOString();

test('only a queued or running build with no progress for the window is abandoned', () => {
  assert.equal(isAbandoned({ status: 'running', updated_at: ago(ABANDONED_AFTER_MS + 1000) }, NOW), true);
  assert.equal(isAbandoned({ status: 'queued', updated_at: ago(ABANDONED_AFTER_MS + 1000) }, NOW), true);
  assert.equal(isAbandoned({ status: 'running', updated_at: ago(60 * 1000) }, NOW), false, 'a build saving progress is left alone');
  assert.equal(isAbandoned({ status: 'ready', updated_at: ago(ABANDONED_AFTER_MS * 10) }, NOW), false);
  assert.equal(isAbandoned({ status: 'failed', updated_at: ago(ABANDONED_AFTER_MS * 10) }, NOW), false);
  assert.equal(isAbandoned({ status: 'running' }, NOW), false, 'no time read: never guessed abandoned');
  assert.equal(isAbandoned(null, NOW), false);
  assert.ok(ABANDONED_AFTER_MS >= 10 * 60 * 1000, 'well past the 3-5 minute build');
});

function pool() {
  const writes = [];
  return {
    writes,
    request() {
      const inputs = {};
      const r = { input(n, _t, v) { inputs[n] = v; return r; }, async query(q) { writes.push({ q, inputs: { ...inputs } }); return { recordset: [] }; } };
      return r;
    },
  };
}

test('settleAbandoned marks it failed with the words and the working step failed; a live build is not touched', async () => {
  const p = pool();
  const row = { build_id: 'b1', status: 'running', updated_at: ago(ABANDONED_AFTER_MS + 5000), steps_json: JSON.stringify([{ id: 'home', state: 'done' }, { id: 'services', state: 'working' }, { id: 'about', state: 'todo' }]) };
  const out = await settleAbandoned(p, row, NOW);
  assert.equal(out.status, 'failed');
  assert.equal(out.error, ABANDONED_WORDS);
  assert.deepEqual(JSON.parse(out.steps_json).map((s) => s.state), ['done', 'failed', 'todo']);
  assert.equal(p.writes.length, 1, 'one UPDATE');
  assert.equal(p.writes[0].inputs.status, 'failed');
  assert.equal(p.writes[0].inputs.finished, 1);
  assert.match(p.writes[0].q, /UPDATE arion\.site_build/);

  const q = pool();
  const live = { build_id: 'b2', status: 'running', updated_at: ago(30 * 1000), steps_json: '[]' };
  assert.equal(await settleAbandoned(q, live, NOW), live);
  assert.equal(q.writes.length, 0, 'nothing written for a build still running');
});

test('the start and status routes settle a left-behind build before they read it (source)', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../routes/websiteBuild.js', import.meta.url), 'utf8');
  const start = src.slice(src.indexOf("router.post('/start'"), src.indexOf("router.post('/start'") + 600);
  const status = src.slice(src.indexOf("router.get('/status'"), src.indexOf("router.get('/status'") + 700);
  assert.match(start, /settleAbandoned/, '/start settles before deciding to reuse');
  assert.ok(start.indexOf('settleAbandoned') < start.indexOf("['queued', 'running'].includes(latest.status)"));
  assert.match(status, /settleAbandoned/, '/status settles before answering');
  const state = src.slice(src.indexOf('latestBuild: Store.viewOf(latest)') - 2500, src.indexOf('latestBuild: Store.viewOf(latest)'));
  assert.match(state, /settleAbandoned\)\(c\.pool, foundBuild\)/, 'the setup state the page opens on settles it too');
});
