// test/ida-voice-looks-1210.test.mjs — the look rounds' pictures by IDA's real picture maker (IDA voice phase 2, 10 Dec 2026).
// Brandon, 10 Dec 2026, on the drawn looks: "They look very cheap and clip arty. This cannot be what we put into IDA."
// The pictures come from ARION's own background maker (the Media Library first, else gpt-image-2, metered), made once
// per business (two per picture look) and cached; product screens are the business's own, never generated.
// After IA's own visual round (10 Dec 2026) the pictures are question (a)'s picture types: your work (or your product,
// own screens only), abstract, person at work; a diagram and words only need none. Three rounds at most.
// No network, no database: the maker, the store and the kit are fakes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeVoiceLooksRouter, pictureIdeas, variantOfRound, PICTURES_PER_LOOK, PICTURES_VERSION, MISSING_WORDS } from '../routes/arion/voiceLooks.js';

const T = 'b2222222-2222-4222-8222-222222222222';
const call = (router, method, url, body) => new Promise((resolve) => {
  const req = { method, url, body, query: {}, tenant: { tenantId: T }, user: { userId: 'u' }, headers: {} };
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(j) { resolve({ status: this.statusCode, json: j }); } };
  router.handle(req, res, () => resolve({ status: 404, json: null }));
});
const VISUAL = { social: [1, 2, 3].map((i) => ({ l1: `Line ${i}`, l2: 'Two', subject: `subject ${i}`, picture: `A roofer fitting vent boot ${i}.` })), blog: [] };

function harness({ type = 'service', samples = { visual: VISUAL }, pictures = null, made = (a) => ({ ok: true, by: 'ai', buffer: Buffer.from('x') }) } = {}) {
  const calls = [];
  const writes = [];
  let stored = pictures;
  const router = makeVoiceLooksRouter({
    getPool: async () => ({}),
    deps: {
      readRow: async () => ({ state: { interview: { across: [] }, businessType: type }, samples, pictures: stored }),
      writePictures: async (_p, _t, p, n) => { writes.push(n); stored = p; },
      makeBackground: async (a) => { calls.push(a); return made(a); },
      getBrandKit: async () => ({ colours: { primary: '#123456' } }),
      inlineLogo: async (k) => k,
      knowledgeFor: async () => ({ ok: true, playbookMd: '' }),
      shrink: async (b) => b,
    },
  });
  return { router, calls, writes, get stored() { return stored; } };
}

test('two pictures per picture type, each from the round words; rounds 1 and 3 share one, round 2 the other', () => {
  assert.equal(PICTURES_PER_LOOK, 2);
  assert.equal(PICTURES_VERSION, 2, 'the first look set\'s pictures are not reused');
  const s = pictureIdeas('service', VISUAL);
  assert.deepEqual(s.map((x) => `${x.look}${x.variant}`), ['A0', 'A1', 'B0', 'B1', 'D0', 'D1'], 'your work, abstract, person at work (C diagram and E words need none)');
  assert.match(s[0].idea, /finished work itself.*A roofer fitting vent boot 1\./);
  assert.match(s[2].idea, /calm abstract image/);
  assert.match(s[5].idea, /doing the work.*vent boot 2\./);
  const sw = pictureIdeas('software', VISUAL);
  assert.deepEqual(sw.map((x) => `${x.look}${x.variant}${x.own ? '!' : ''}`), ['A0!', 'A1!', 'B0', 'B1', 'D0', 'D1'], 'product screens are the business\'s own only');
  assert.deepEqual([0, 1, 2].map(variantOfRound), [0, 1, 0]);
});

test('made once per business: six image calls at most for a service business, then served from the cache', async () => {
  const h = harness({ pictures: { v: 1, businessType: 'service', made: [{ look: 'A', variant: 0, by: 'ai', data: 'old' }], missing: [], calls: 4 } });
  const first = await call(h.router, 'POST', '/voice-looks/pictures', {});
  assert.equal(first.status, 200);
  assert.equal(h.calls.length, 6, 'the first look set\'s cache (v 1) is made again for the picture types');
  assert.deepEqual(h.writes, [6], 'the six paid pictures are counted on the calibration');
  assert.equal(first.json.data.pictures.made.length, 6);
  assert.equal(first.json.data.pictures.v, 2);
  assert.match(first.json.data.pictures.made[0].data, /^data:image\/jpeg;base64,/);
  assert.equal(first.json.data.kit.colours.primary, '#123456', 'the brand kit the templates draw with');
  const again = await call(h.router, 'POST', '/voice-looks/pictures', {});
  assert.equal(again.status, 200);
  assert.equal(h.calls.length, 6, 'cached: no new calls');
  const read = await call(h.router, 'GET', '/voice-looks/pictures');
  assert.equal(read.json.data.pictures.made.length, 6);
});

test('a library photo costs nothing; product screens never generate; a failed picture is tried again next time', async () => {
  const h = harness({ type: 'software', made: (a) => (a.deps?.meter ? { ok: false } : a.idea.includes('neural') ? { ok: true, by: 'library', assetId: 'p1', buffer: Buffer.from('y') } : { ok: false, words: 'x' }) });
  const r = await call(h.router, 'POST', '/voice-looks/pictures', {});
  assert.equal(r.status, 200);
  const own = h.calls.filter((c) => c.deps?.meter);
  assert.equal(own.length, 2, 'the screen look asks the library only');
  const meter = await own[0].deps.meter();
  assert.equal(meter.ok, false, 'the generator is switched off for product screens');
  assert.deepEqual(h.writes, [0], 'a library photo is not a paid call');
  assert.deepEqual(r.json.data.pictures.missing.map((m) => m.look), ['A', 'D']);
  assert.equal(r.json.data.pictures.missing[0].why, MISSING_WORDS.own);
  assert.equal(r.json.data.pictures.missing[1].why, MISSING_WORDS.failed);
  const before = h.calls.length;
  await call(h.router, 'POST', '/voice-looks/pictures', {});
  assert.ok(h.calls.length > before, 'what was missing is tried again');
});

test('words first, interview first; the path is an admin\'s and mounted', async () => {
  const h = harness({ samples: {} });
  assert.equal((await call(h.router, 'POST', '/voice-looks/pictures', {})).json.error.code, 'words_first');
  const src = readFileSync(new URL('../routes/arion.js', import.meta.url), 'utf8');
  assert.match(src, /router\.use\('\/voice-looks', requireArionTenantAdmin\);\s*router\.use\(voiceLooksRouter\);/);
});
