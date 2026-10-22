// scripts/dev/site-posts-mutation-check.mjs
//
// Each mutation BREAKS one guard of posts on the platform (piece 5:
// lib/sitePosts/*, routes/arion/sitePosts.js, lib/sitePublish/media.js and the
// publisher's media step, the targets' empty folders), runs the tests and
// expects RED; the file is restored.
//
//   node scripts/dev/site-posts-mutation-check.mjs

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TESTS = ['site-posts.test.mjs', 'site-publish.test.mjs'].map((f) => path.join(REPO, 'test', f));
const HTML = 'lib/sitePosts/html.js';
const STORE = 'lib/sitePosts/store.js';
const WP = 'lib/sitePosts/wordpressImport.js';
const MEDIA = 'lib/sitePublish/media.js';
const ROUTE = 'routes/arion/sitePosts.js';
const PUB = 'lib/sitePublish/publisher.js';
const MANIFEST = 'lib/sitePublish/manifest.js';

const MUTATIONS = [
  { id: 'S1', what: 'any tag is kept in a post body', file: HTML, find: "    if (!KEEP.has(tag)) return '';", to: "    if (false) return '';" },
  { id: 'S2', what: 'script blocks stay in a post body', file: HTML, find: ".slice(0, MAX_BODY).replace(DROP_BLOCKS, '')", to: '.slice(0, MAX_BODY)' },
  { id: 'S3', what: 'a javascript: link is kept', file: HTML, find: '  if (!s || /^(javascript|data|vbscript|file):/.test(flat)) return null;', to: '  if (!s) return null;' },
  { id: 'S4', what: 'a protocol-relative picture is kept', file: HTML, find: " && !/^\\/\\//.test(s) ? s : null;", to: ' ? s : null;' },
  { id: 'S5', what: 'the landing page limit is never reached', file: STORE, find: '  if (limit == null || count < limit) return null;', to: '  return null;' },
  { id: 'S6', what: "a landing page takes the website's own address", file: STORE, find: '  if (RESERVED_SLUGS.has(slug)) throw', to: '  if (false) throw' },
  { id: 'S7', what: 'a future-dated post is on the website now', file: STORE, find: '(!post.published_at || new Date(post.published_at) <= now)', to: 'true' },
  { id: 'S8', what: 'a post in the trash is on the website', file: STORE, find: "  return post.status === 'published' && !post.trashed_at &&", to: "  return post.status === 'published' &&" },
  { id: 'S9', what: 'who edited a post reaches the website', file: STORE, find: '      const { termIds: _t, trashed: _x, trashedAt: _y, updatedBy: _u, ...rest } = p;', to: '      const { termIds: _t, trashed: _x, trashedAt: _y, ...rest } = p;' },
  { id: 'S10', what: 'a bad picture address is saved', file: STORE, find: "    if (!/^(https?:\\/\\/|\\/)[^\\s\"'<>]*$/i.test(src) || src.startsWith('//')) throw", to: '    if (false) throw' },
  { id: 'S11', what: 'the import reads a loopback host without the dev setting', file: WP, find: "  if (isLoopbackHost(host) && env.SITE_POSTS_IMPORT_ALLOW_LOOPBACK === 'true')", to: '  if (isLoopbackHost(host))' },
  { id: 'S12', what: 'the import reads any address', file: WP, find: "  if (ownHost && wwwLess(host) === wwwLess(ownHost) && u.protocol === 'https:') return", to: '  if (true) return' },
  { id: 'S13', what: 'importing twice brings posts twice', file: WP, find: '    if (have.has(sourceRef)) { skipped++; continue; }', to: '' },
  { id: 'S14', what: 'a clashing address is not renamed', file: WP, find: '    for (let n = 2; taken.has(slug); n++) slug =', to: '    for (let n = 2; false; n++) slug =' },
  { id: 'S15', what: "any host's picture is copied on import", file: WP, find: "  return u.protocol === 'https:' && WP_CDN.test(u.hostname);", to: '  return true;' },
  { id: 'S16', what: 'an unsigned storage address is copied', file: MEDIA, find: "  if (!u.searchParams.get('sig')) return false;", to: '' },
  { id: 'S17', what: 'any https host is fetched at publish', file: MEDIA, find: "  if (u.protocol === 'https:' && /^[a-z0-9]{3,24}\\.blob\\.core\\.windows\\.net$/i.test(u.hostname)) return true;", to: "  if (u.protocol === 'https:') return true;" },
  { id: 'S18', what: 'a loopback storage host is fetched without the dev setting', file: MEDIA, find: "  return env.SITE_MEDIA_COPY_ALLOW_LOOPBACK === 'true' && isLoopbackHost(u.host);", to: '  return isLoopbackHost(u.host);' },
  { id: 'S19', what: 'a picture fetch follows redirects', file: MEDIA, find: "redirect: 'error'", to: "redirect: 'follow'" },
  { id: 'S20', what: 'a fetch that is not a picture is kept', file: MEDIA, find: "    if (!EXT[type] || (type === 'image/svg+xml' && !allowSvg)) return null;", to: "    if (type === 'image/svg+xml' && !allowSvg) return null;" },
  { id: 'S21', what: 'a read-only member can change posts', file: ROUTE, find: "  if (write && !req.isFounderActingOnClient && req.tenantRole === 'read_only') {", to: '  if (false) {' },
  { id: 'S22', what: "a saved post's library pictures are left to expire", file: ROUTE, find: 'accept: (u) => isSignedStorageUrl(u, postsDeps.env)', to: 'accept: () => false' },
  { id: 'S23', what: "the import takes another site's landing page", file: ROUTE, find: '    if (!all.landings.some((l) => String(l.landingId).toLowerCase() === String(landingId).toLowerCase())) {', to: '    if (false) {' },
  { id: 'S24', what: 'the publisher leaves library pictures to expire', file: PUB, find: '    out = copied.files;', to: '' },
  { id: 'S25', what: 'kept pictures do not go with a publish', file: PUB, find: '    if (kept.size) { out = new Map(out); for (const [p, b] of kept) out.set(p, b); }', to: '' },
  { id: 'S27', what: "a page can send something else at a kept picture's path", file: PUB, find: '    if (kept.size) { out = new Map(out); for (const [p, b] of kept) out.set(p, b); }', to: '    if (kept.size) { out = new Map(out); for (const [p, b] of kept) if (!out.has(p)) out.set(p, b); }' },
  { id: 'S26', what: 'a folder with files left in it is counted as empty', file: MANIFEST, find: '    .filter((d) => !kept.some((k) => k.startsWith(`${d}/`)))', to: '' },
];

function runTests() {
  const r = spawnSync(process.execPath, ['--test', '--test-timeout=30000', ...TESTS], { cwd: REPO, encoding: 'utf8', timeout: 240_000 });
  return r.status === 0;
}

let survivors = 0;
if (!runTests()) { console.error('BASELINE IS RED: fix the tests before checking mutations.'); process.exit(2); }
for (const m of MUTATIONS) {
  const abs = path.join(REPO, m.file);
  const before = fs.readFileSync(abs, 'utf8');
  if (!before.includes(m.find)) { console.error(`${m.id} ${m.what}: the line to mutate is not in ${m.file} (the check is stale)`); survivors += 1; continue; }
  try {
    fs.writeFileSync(abs, before.replace(m.find, m.to));
    const green = runTests();
    if (green) { survivors += 1; console.log(`SURVIVED ${m.id} ${m.what}`); } else console.log(`killed   ${m.id} ${m.what}`);
  } finally {
    fs.writeFileSync(abs, before);
    if (fs.readFileSync(abs, 'utf8') !== before) { console.error(`RESTORE FAILED for ${m.file}`); process.exit(3); }
  }
}
console.log(survivors ? `${survivors} of ${MUTATIONS.length} mutations SURVIVED` : `all ${MUTATIONS.length} mutations killed`);
process.exit(survivors ? 1 : 0);
