// Website > Media for a Website Studio site, and the ARION Free grant (8 Dec 2026).
// Brandon, on production: an ARION Free business saw every paid page open (no tier on its
// ARION row) and Website > Media had no pictures and no upload on a Website Studio site.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isStudioSite, sniffImageType, designLibraryRefs, keptMediaUrl, pointKeptMediaHome,
  listStudioMedia, uploadStudioMedia, COPY_PER_LIST,
} from '../lib/sitePublish/studioMedia.js';
import {
  enableServiceForTenant, FREE_SERVICE_INSERT_SQL, PAID_SERVICE_INSERT_SQL, SERVICE_TIER_STAMP_SQL,
} from '../lib/coreTenants.js';

const TID = '48570da6-3d63-47d2-bdc2-eec7aff7d88c';
const OTHER = '11111111-2222-3333-4444-555555555555';
const SITE = 'db2d7970-0d00-449a-9b17-5ed5507b83d0';
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const JPG = Buffer.from('ffd8ffe000104a464946', 'hex');
const lib = (tenant, name, host = 'stexample.blob.core.windows.net') => `https://${host}/ia-brand-assets/tenants/${tenant}/images/${name}?sv=2024&se=2026-12-08&sig=abc%3D`;

test('a site is Website Studio only when its publish mode says static', () => {
  assert.equal(isStudioSite({ publish_mode: 'static' }), true);
  assert.equal(isStudioSite({ publish_mode: ' Static ' }), true);
  assert.equal(isStudioSite({ publish_mode: 'wordpress' }), false);
  assert.equal(isStudioSite({ publish_mode: null }), false);
  assert.equal(isStudioSite(null), false);
});

test('a picture type is read from its bytes, never its name', () => {
  assert.equal(sniffImageType(PNG), 'image/png');
  assert.equal(sniffImageType(JPG), 'image/jpeg');
  assert.equal(sniffImageType(Buffer.from('GIF89a......', 'latin1')), 'image/gif');
  assert.equal(sniffImageType(Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1')), 'image/webp');
  assert.equal(sniffImageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')), null);
  assert.equal(sniffImageType(Buffer.from('MZ executable')), null);
});

test("the design's library pictures: this business's folder only, once each, without the signature", () => {
  const design = JSON.stringify({ pages: [
    { src: lib(TID.toUpperCase(), 'a.png') },
    { src: lib(TID, 'a.png').replace('sig=abc%3D', 'sig=other') },
    { src: lib(OTHER, 'b.png') },
    { src: lib(TID, 'c.png', 'evil.example.com') },
    { src: lib(TID, 'd.png').replace('/ia-brand-assets/', '/other-container/') },
    { src: '/media/0123456789abcdef.png' },
  ] });
  const refs = designLibraryRefs([design, null], TID);
  assert.equal(refs.length, 1);
  assert.equal(refs[0].ref, `tenants/${TID.toUpperCase()}/images/a.png`);
  assert.equal(refs[0].sourceUrl, `https://stexample.blob.core.windows.net/ia-brand-assets/tenants/${TID.toUpperCase()}/images/a.png`);
  assert.deepEqual(designLibraryRefs([design], ''), []);
});

test('a publish points this site\'s kept pictures at /media/, and leaves another site\'s alone', () => {
  const mine = keptMediaUrl('https://api.example.com/', SITE, 'media/0123456789abcdef.png');
  assert.equal(mine, `https://api.example.com/public/site-media/${SITE}/media/0123456789abcdef.png`);
  const theirs = `https://api.example.com/public/site-media/${OTHER}/media/fedcba9876543210.png`;
  const files = new Map([
    ['index.html', Buffer.from(`<img src="${mine}"><img src="${theirs}">`)],
    ['assets/site.css', Buffer.from(`.hero{background:url(${mine.toUpperCase().replace('HTTPS://API.EXAMPLE.COM', 'https://api.example.com')})}`)],
    ['media/0123456789abcdef.png', PNG],
  ]);
  const out = pointKeptMediaHome(files, SITE.toUpperCase());
  assert.notEqual(out, files);
  assert.equal(out.get('index.html').toString(), `<img src="/media/0123456789abcdef.png"><img src="${theirs}">`);
  assert.match(out.get('assets/site.css').toString(), /url\(\/media\//);
  assert.equal(out.get('media/0123456789abcdef.png'), PNG);
  const untouched = new Map([['index.html', Buffer.from('<p>no pictures</p>')]]);
  assert.equal(pointKeptMediaHome(untouched, SITE), untouched);
});

function fakeDeps({ kept = [], designs = [], blobs = {} } = {}) {
  const saved = [];
  const reads = [];
  const deps = {
    rows: async () => [...saved.map((m, i) => ({ path: m.path, content_type: m.type, size_bytes: m.bytes.length, source_url: m.sourceUrl, created_at: `2026-12-08T10:0${i}:00Z` })), ...kept],
    designs: async () => designs,
    readBlob: async (ref) => { reads.push(ref); if (blobs[ref] instanceof Error) throw blobs[ref]; return blobs[ref] ?? null; },
    save: async (_pool, _siteId, m) => { saved.push(m); return { path: m.path }; },
    container: () => 'ia-brand-assets',
  };
  return { deps, saved, reads };
}

test("the list copies the design's library pictures in, once, and shows them beside uploads", async () => {
  const design = JSON.stringify({ a: lib(TID, 'ai-1.png'), b: lib(TID, 'ai-2.jpg'), c: lib(TID, 'gone.png'), d: lib(TID, 'logo.svg') });
  const { deps, saved } = fakeDeps({
    kept: [
      { path: 'media/aaaaaaaaaaaaaaaa.webp', content_type: 'image/webp', size_bytes: 10, source_url: null, created_at: '2026-12-01' },
      { path: 'media/bbbbbbbbbbbbbbbb.svg', content_type: 'image/svg+xml', size_bytes: 10, source_url: null, created_at: '2026-12-01' },
    ],
    designs: [design],
    blobs: {
      [`tenants/${TID}/images/ai-1.png`]: PNG,
      [`tenants/${TID}/images/ai-2.jpg`]: JPG,
      [`tenants/${TID}/images/gone.png`]: new Error('BlobNotFound'),
      [`tenants/${TID}/images/logo.svg`]: Buffer.from('<svg/>'),
    },
  });
  const site = { site_id: SITE, tenant_id: TID, publish_mode: 'static' };
  const r = await listStudioMedia({ pool: {}, site, base: 'https://api.example.com', page: 1, perPage: 24 }, deps);
  assert.equal(r.copied, 2, 'the two readable pictures are copied in; a missing one and an SVG are skipped');
  assert.deepEqual(saved.map((m) => m.type), ['image/png', 'image/jpeg']);
  assert.ok(saved.every((m) => /^media\/[0-9a-f]{16}\.(png|jpg)$/.test(m.path)));
  assert.equal(saved[0].sourceUrl, `https://stexample.blob.core.windows.net/ia-brand-assets/tenants/${TID}/images/ai-1.png`);
  assert.equal(r.total, 3, 'two copied + the upload; the SVG is not a picture the website can serve here');
  assert.ok(r.items.every((i) => i.url.startsWith(`https://api.example.com/public/site-media/${SITE}/media/`)));
  assert.deepEqual(r.items.map((i) => i.from).sort(), ['design', 'design', 'upload']);
  assert.ok(r.items.every((i) => i.attachmentId === null));

  // Asked again: nothing is copied twice.
  const again = await listStudioMedia({ pool: {}, site, base: 'https://api.example.com' }, deps);
  assert.equal(again.copied, 0);
  assert.equal(saved.length, 2);
});

test('the list copies at most COPY_PER_LIST pictures in one call, and pages and searches', async () => {
  const names = Array.from({ length: COPY_PER_LIST + 5 }, (_, i) => `p${i}.png`);
  const blobs = Object.fromEntries(names.map((n, i) => [`tenants/${TID}/images/${n}`, Buffer.concat([PNG, Buffer.from([i])])]));
  const { deps, reads } = fakeDeps({ designs: [names.map((n) => lib(TID, n)).join(' ')], blobs });
  const site = { site_id: SITE, tenant_id: TID, publish_mode: 'static' };
  const r = await listStudioMedia({ pool: {}, site, base: 'https://api.example.com', page: 2, perPage: 15 }, deps);
  assert.equal(reads.length, COPY_PER_LIST);
  assert.equal(r.total, COPY_PER_LIST);
  assert.equal(r.page, 2);
  assert.equal(r.items.length, 15);
  assert.equal(r.totalPages, Math.ceil(COPY_PER_LIST / 15));
  const found = await listStudioMedia({ pool: {}, site, base: 'https://api.example.com', search: 'zzz-nothing' }, deps);
  assert.equal(found.total, 0);
});

test('an upload is kept by its bytes, and anything that is not a picture is refused', async () => {
  const { deps, saved } = fakeDeps();
  const site = { site_id: SITE, tenant_id: TID, publish_mode: 'static' };
  const ok = await uploadStudioMedia({ pool: {}, site, base: 'https://api.example.com', dataBase64: `data:image/png;base64,${PNG.toString('base64')}` }, deps);
  assert.equal(ok.ok, true);
  assert.match(ok.data.url, new RegExp(`^https://api\\.example\\.com/public/site-media/${SITE}/media/[0-9a-f]{16}\\.png$`));
  assert.equal(ok.data.attachmentId, null);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].sourceUrl, null);

  const svg = await uploadStudioMedia({ pool: {}, site, base: 'x', dataBase64: Buffer.from('<svg/>').toString('base64') }, deps);
  assert.deepEqual([svg.ok, svg.status, svg.code], [false, 400, 'BAD_IMAGE_TYPE']);
  const none = await uploadStudioMedia({ pool: {}, site, base: 'x', dataBase64: '' }, deps);
  assert.equal(none.code, 'NO_IMAGE');
  const big = await uploadStudioMedia({ pool: {}, site, base: 'x', dataBase64: 'A'.repeat(14 * 1024 * 1024) }, deps);
  assert.equal(big.code, 'IMAGE_TOO_BIG');
  assert.equal(saved.length, 1, 'nothing refused is kept');
});

/* ── the ARION Free grant ─────────────────────────────────────────────────── */

function pool({ stampFails = false } = {}) {
  const ran = [];
  return {
    ran,
    request() {
      const inputs = {};
      const rq = {
        input(k, _t, v) { inputs[k] = v; return rq; },
        async query(text) {
          ran.push({ text, inputs: { ...inputs } });
          if (/FROM core\.services/.test(text)) return { recordset: [{ service_id: '44444444-4444-4444-4444-444444444444' }] };
          if (text === SERVICE_TIER_STAMP_SQL && stampFails) throw new Error('timeout');
          return { rowsAffected: [1] };
        },
      };
      return rq;
    },
  };
}

test("an ARION Free sign-up's row is on, 'manual' and Free (lite) from the start", async () => {
  assert.match(FREE_SERVICE_INSERT_SQL, /billing_source, tier\) VALUES \(@tid, @sid, 1, 'manual', 'lite'\)/);
  const p = pool();
  const r = await enableServiceForTenant(TID, 'arion', { platformPool: p, tier: 'lite', free: true });
  assert.equal(r.enabled, true);
  assert.ok(p.ran.some((x) => x.text === FREE_SERVICE_INSERT_SQL));
  assert.ok(!p.ran.some((x) => x.text === PAID_SERVICE_INSERT_SQL));
  const stamp = p.ran.find((x) => x.text === SERVICE_TIER_STAMP_SQL);
  assert.equal(stamp.inputs.tier, 'lite');
  assert.match(SERVICE_TIER_STAMP_SQL, /AND tier IS NULL/, 'a tier Stripe or a founder set is never overwritten');
});

test("a paid sign-up stays 'stripe' and gets its purchased tier while the row has none", async () => {
  const p = pool();
  await enableServiceForTenant(TID, 'arion', { platformPool: p, tier: 'Pro' });
  assert.ok(p.ran.some((x) => x.text === PAID_SERVICE_INSERT_SQL));
  assert.equal(p.ran.find((x) => x.text === SERVICE_TIER_STAMP_SQL).inputs.tier, 'pro');
});

test('no tier, or a word that is not a tier, stamps nothing; a failed stamp never fails the grant', async () => {
  for (const tier of [null, '', 'starter', 'premium']) {
    const p = pool();
    const r = await enableServiceForTenant(TID, 'arion', { platformPool: p, tier });
    assert.equal(r.enabled, true);
    assert.equal(r.tierStamped, false);
    assert.ok(!p.ran.some((x) => x.text === SERVICE_TIER_STAMP_SQL));
  }
  const p = pool({ stampFails: true });
  const r = await enableServiceForTenant(TID, 'arion', { platformPool: p, tier: 'lite', free: true });
  assert.equal(r.enabled, true);
  assert.equal(r.tierStamped, false);
});
