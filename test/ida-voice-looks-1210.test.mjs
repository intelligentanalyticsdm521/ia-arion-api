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
import { makeVoiceLooksRouter, pictureIdeas, PICTURES_VERSION, MISSING_WORDS, wordsKey, currentPictures } from '../routes/arion/voiceLooks.js';
import { backgroundPrompt, pickLibraryPhoto, makeBackground, ABSTRACT_RULES, PICTURE_RULES, seasonsIn } from '../lib/socialPlan/background.js';

const T = 'b2222222-2222-4222-8222-222222222222';
const call = (router, method, url, body) => new Promise((resolve) => {
  const req = { method, url, body, query: {}, tenant: { tenantId: T }, user: { userId: 'u' }, headers: {} };
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(j) { resolve({ status: this.statusCode, json: j }); } };
  router.handle(req, res, () => resolve({ status: 404, json: null }));
});
const VISUAL = { social: [1, 2, 3].map((i) => ({ l1: `Line ${i}`, l2: 'Two', subject: `subject ${i}`, picture: `A roofer fitting vent boot ${i}.` })), blog: [1, 2, 3].map((i) => ({ headline: `Blog head ${i}`, subject: `blog subject ${i}`, picture: `A crew sealing a deck ${i}.` })) };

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

test('D-IDA-VOICE-PICTURE-REUSE: every round and word set has its own pictures, made from that round\'s own words', () => {
  assert.equal(PICTURES_VERSION, 3, 'v 2\'s shared pictures are not reused');
  const r0 = pictureIdeas('service', VISUAL, { set: 'social', round: 0 });
  const r2 = pictureIdeas('service', VISUAL, { set: 'social', round: 2 });
  const b0 = pictureIdeas('service', VISUAL, { set: 'blog', round: 0 });
  assert.deepEqual(r0.map((x) => x.look), ['A', 'B', 'D'], 'your work, abstract, person at work (C diagram and E words need none)');
  assert.match(r0[0].idea, /finished work itself.*vent boot 1\..*"Line 1 Two".*season/);
  assert.match(r2[0].idea, /vent boot 3\./, 'round 3 is drawn from round 3\'s words, never round 1\'s');
  assert.match(b0[2].idea, /doing the work.*sealing a deck 1\..*"Blog head 1"/, 'a blog round never borrows a social picture');
  assert.notEqual(r0[0].key, r2[0].key);
  assert.notEqual(r0[0].key, b0[0].key);
  assert.doesNotMatch(r0[0].match, /finished|natural|light|close/, 'the library match is the subject only, never the look\'s style words');
  assert.deepEqual(pictureIdeas('service', VISUAL, { set: 'social', round: 1, looks: ['D'] }).map((x) => x.look), ['D'], 'the design question asks for its top picture only');
  const sw = pictureIdeas('software', VISUAL, { set: 'social', round: 0 });
  assert.deepEqual(sw.map((x) => `${x.look}${x.own ? '!' : ''}`), ['A!', 'B', 'D'], 'product screens are the business\'s own only');
});

test('D-IDA-VOICE-PICTURE-REUSE: a round\'s pictures are made when it opens, cached by its words; new words mean new pictures', async () => {
  const h = harness({ pictures: { v: 2, businessType: 'service', made: [{ look: 'A', variant: 0, by: 'ai', data: 'old' }], missing: [], calls: 4 } });
  const first = await call(h.router, 'POST', '/voice-looks/pictures', { set: 'social', round: 0 });
  assert.equal(first.status, 200);
  assert.equal(h.calls.length, 3, 'one round: three pictures, the v 2 cache is not reused');
  assert.deepEqual(h.writes, [3]);
  assert.equal(first.json.data.pictures.v, 3);
  assert.deepEqual(first.json.data.pictures.made.map((m) => `${m.set}${m.round}${m.look}`), ['social0A', 'social0B', 'social0D']);
  assert.match(first.json.data.pictures.made[0].data, /^data:image\/jpeg;base64,/);
  assert.equal(first.json.data.kit.colours.primary, '#123456', 'the brand kit the templates draw with');
  assert.equal((await call(h.router, 'POST', '/voice-looks/pictures', { set: 'social', round: 0 })).status, 200);
  assert.equal(h.calls.length, 3, 'cached: no new calls');
  await call(h.router, 'POST', '/voice-looks/pictures', { set: 'blog', round: 0 });
  assert.equal(h.calls.length, 6, 'the blog round gets its own three');
  assert.match(h.calls[3].idea, /sealing a deck 1/);
  const read = await call(h.router, 'GET', '/voice-looks/pictures');
  assert.equal(read.json.data.pictures.made.length, 6);
  // New words (a Re-run): the old pictures do not fit and are not served.
  const changed = { ...VISUAL, social: [{ ...VISUAL.social[0], picture: 'A spring lawn after cleanup.' }, ...VISUAL.social.slice(1)] };
  const fresh = currentPictures(h.stored, 'service', changed);
  assert.deepEqual(fresh.made.map((m) => `${m.set}${m.round}${m.look}`), ['blog0A', 'blog0B', 'blog0D']);
  assert.equal(wordsKey(VISUAL.social[0]) === wordsKey(changed.social[0]), false);
  assert.equal((await call(h.router, 'POST', '/voice-looks/pictures', { set: 'social', round: 3 })).json.error.code, 'round_unknown');
});

test('D-IDA-VOICE-ABSTRACT-REALISTIC: the abstract look is shapes, gradients and light, never a photo of a scene', async () => {
  const [, abstract] = pictureIdeas('service', VISUAL, { set: 'social', round: 0 });
  assert.equal(abstract.kind, 'abstract');
  const p = backgroundPrompt({ idea: abstract.idea, kind: 'abstract', colours: { primary: '#2f6b47' } });
  for (const rule of ABSTRACT_RULES) assert.ok(p.includes(rule));
  for (const rule of PICTURE_RULES) assert.ok(!p.includes(rule), `no photo rule in an abstract prompt: ${rule.slice(0, 40)}`);
  assert.match(p, /not a photograph/);
  assert.match(p, /no landscape, no horizon, no sky/);
  assert.match(p, /#2f6b47/);
  // makeBackground never takes a library photo for it, and sends the abstract prompt to the generator.
  const seen = [];
  const out = await makeBackground({
    pool: {}, tenantId: T, idea: abstract.idea, kind: 'abstract', match: 'lawn',
    deps: { libraryRows: async () => { seen.push('library'); return []; }, meter: async ({ runCall }) => ({ ok: true, result: (await runCall()).data }), generate: async (prompt) => { seen.push(prompt); return { buffer: Buffer.from('z') }; }, crop: async (b) => b },
  });
  assert.equal(out.by, 'ai');
  assert.ok(!seen.includes('library'), 'no library photo for an abstract picture');
  assert.match(seen[0], /ABSTRACT image/);
});

test('D-IDA-VOICE-PICTURE-REUSE: a library photo must fit the subject and season, and is used for one round only', () => {
  const row = (id, name, tags) => ({ asset_id: id, kind: 'image', source: 'upload', mime_type: 'image/jpeg', width_px: 2000, height_px: 1500, filename: `${name}.jpg`, tags, created_at: '2026-01-01' });
  const rows = [row('snow', 'snow plowing driveway', 'winter lawn work'), row('spring', 'spring lawn cleanup', 'lawn work')];
  assert.deepEqual([...seasonsIn('Spring cleanup clears the beds')], ['spring']);
  assert.equal(pickLibraryPhoto(rows, 'A spring lawn after cleanup')?.asset_id, 'spring');
  assert.equal(pickLibraryPhoto([rows[0]], 'A spring lawn after cleanup'), null, 'a winter photo never stands in for a spring post');
  assert.equal(pickLibraryPhoto(rows, 'A lawn after cleanup', { exclude: new Set(['spring']) })?.asset_id, 'snow', 'an excluded (used) photo is skipped');
});

test('a library photo costs nothing; product screens never generate; a failed picture is tried again next time', async () => {
  const h = harness({ type: 'software', made: (a) => (a.deps?.meter ? { ok: false } : a.kind === 'abstract' ? { ok: true, by: 'library', assetId: 'p1', buffer: Buffer.from('y') } : { ok: false, words: 'x' }) });
  const r = await call(h.router, 'POST', '/voice-looks/pictures', { set: 'social', round: 0 });
  assert.equal(r.status, 200);
  const own = h.calls.filter((c) => c.deps?.meter);
  assert.equal(own.length, 1, 'the screen look asks the library only');
  const meter = await own[0].deps.meter();
  assert.equal(meter.ok, false, 'the generator is switched off for product screens');
  assert.deepEqual(h.writes, [0], 'a library photo is not a paid call');
  assert.deepEqual(r.json.data.pictures.missing.map((m) => m.look), ['A', 'D']);
  assert.equal(r.json.data.pictures.missing[0].why, MISSING_WORDS.own);
  assert.equal(r.json.data.pictures.missing[1].why, MISSING_WORDS.failed);
  const before = h.calls.length;
  await call(h.router, 'POST', '/voice-looks/pictures', { set: 'social', round: 0 });
  assert.ok(h.calls.length > before, 'what was missing is tried again');
});

test('words first, interview first; the path is an admin\'s and mounted', async () => {
  const h = harness({ samples: {} });
  assert.equal((await call(h.router, 'POST', '/voice-looks/pictures', {})).json.error.code, 'words_first');
  const src = readFileSync(new URL('../routes/arion.js', import.meta.url), 'utf8');
  assert.match(src, /router\.use\('\/voice-looks', requireArionTenantAdmin\);\s*router\.use\(voiceLooksRouter\);/);
});

test('Gate E 12 Dec: three picture requests for one business run one at a time; no round\'s pictures are lost', async () => {
  const h = harness({ made: () => ({ ok: true, by: 'ai', buffer: Buffer.from('x') }) });
  const all = await Promise.all([0, 1, 2].map((round) => call(h.router, 'POST', '/voice-looks/pictures', { set: 'social', round })));
  assert.ok(all.every((r) => r.status === 200));
  const rounds = new Set(h.stored.made.map((m) => m.round));
  assert.deepEqual([...rounds].sort(), [0, 1, 2], 'every round\'s pictures are kept (a later write never drops an earlier one)');
  assert.equal(h.calls.length, 9, 'three looks a round, each made once');
});
