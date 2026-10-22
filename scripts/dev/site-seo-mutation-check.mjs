// scripts/dev/site-seo-mutation-check.mjs
//
// Each mutation BREAKS one guard of the in-house SEO checker's server side
// (piece 6: lib/siteRedirects/store.js, lib/sitePosts/moves.js,
// routes/arion/seoRedirects.js, routes/publicSite404.js, routes/arion/sitePosts.js'
// automatic redirects, lib/sitePublish/transforms.js forStaging and
// withNotFoundPage, lib/sitePublish/structuredData.js), runs the tests and
// expects RED; the file is restored.
//
//   node scripts/dev/site-seo-mutation-check.mjs

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TESTS = ['site-redirects.test.mjs', 'site-structured-data.test.mjs', 'site-export.test.mjs'].map((f) => path.join(REPO, 'test', f));
const WXR = 'lib/sitePosts/wxr.js';
const EXP = 'routes/arion/siteExport.js';
const ZIP = 'lib/sitePublish/zip.js';
const RS = 'lib/siteRedirects/store.js';
const MOVES = 'lib/sitePosts/moves.js';
const RR = 'routes/arion/seoRedirects.js';
const P404 = 'routes/publicSite404.js';
const POSTS = 'routes/arion/sitePosts.js';
const T = 'lib/sitePublish/transforms.js';
const SD = 'lib/sitePublish/structuredData.js';

const MUTATIONS = [
  { id: 'E1', what: 'a page can redirect to itself', file: RS, find: "  if (bare(r.to) === r.from) throw fail('LOOP',", to: "  if (false) throw fail('LOOP'," },
  { id: 'E2', what: "an old address need not start with /", file: RS, find: "  if (!fromRaw.startsWith('/')) throw fail('BAD_FROM',", to: "  if (false) throw fail('BAD_FROM'," },
  { id: 'E3', what: "the robots' noise is kept as not found", file: RS, find: '  return !/(^\\/(wp-admin|wp-login|wp-includes|wp-content\\/plugins|xmlrpc|cgi-bin|\\.well-known|\\.git|\\.env|vendor|phpmyadmin)\\b)|\\.(php|asp|aspx|jsp|cgi|env|sql|bak|ini|log|ya?ml)$/i.test(p);', to: '  return true;' },
  { id: 'E4', what: 'a draft that moved makes a redirect', file: MOVES, find: '  if (!before || !beforeLanding || !afterLanding || !live(before, now)) return [];', to: '  if (!before || !beforeLanding || !afterLanding) return [];' },
  { id: 'E5', what: "a landing page's posts are not redirected with it", file: MOVES, find: '  return [{ from: `/${oldSlug}`, to: `/${newSlug}/` }, ...mine.map((p) => ({ from: `/${oldSlug}/${p.slug}`, to: `/${newSlug}/${p.slug}/` }))];', to: '  return [{ from: `/${oldSlug}`, to: `/${newSlug}/` }];' },
  { id: 'E6', what: 'a read-only member can change redirects', file: RR, find: "  if (write && !req.isFounderActingOnClient && req.tenantRole === 'read_only') {", to: '  if (false) {' },
  { id: 'E7', what: 'a redirect from a 404 is not marked as one', file: RR, find: "source: req.body?.fromNotFound ? '404' : 'manual'", to: "source: 'manual'" },
  { id: 'E8', what: 'any site id is kept as not found', file: P404, find: '    if (!(await site404Deps.siteExists(pool, siteId))) return res.status(204).end();', to: '' },
  { id: 'E9', what: 'one visitor can send any number', file: P404, find: '  if (!underLimit(`${visitor}|${siteId}`, site404Deps.now())) return res.status(204).end();', to: '' },
  { id: 'E10', what: 'a javascript: referrer is kept', file: P404, find: "      ref = u && (u.protocol === 'https:' || u.protocol === 'http:') ? u.toString().slice(0, 500) : null;", to: '      ref = u ? u.toString().slice(0, 500) : null;' },
  { id: 'E11', what: "a post's new address makes no redirect", file: POSTS, find: '      for (const m of postMoves(was, was && landing(was.landingId), saved, landing(saved.landingId), postsDeps.now())) await postsDeps.redirect(pool, site.site_id, m.from, m.to, who(req));', to: '' },
  { id: 'E12', what: "a renamed category's page makes no redirect", file: POSTS, find: '    if (old && old.posts > 0) for (const m of termMoves(old.kind, old.slug, t.slug)) await postsDeps.redirect(pool, site.site_id, m.from, m.to, who(req));', to: '' },
  { id: 'E13', what: 'staging keeps a sitemap', file: T, find: "    if (path === 'sitemap.xml' || path === 'robots.txt') continue;", to: "    if (path === 'robots.txt') continue;" },
  { id: 'E14', what: 'staging pages are not noindex', file: T, find: "'<meta name=\"robots\" content=\"noindex, nofollow\">'), 'utf8'));", to: "''), 'utf8'));" },
  { id: 'E15', what: 'staging has no noindex header on a static host', file: T, find: "    ...(staging ? ['  Header always set X-Robots-Tag \"noindex, nofollow\"'] : []),", to: '' },
  { id: 'E16', what: 'the 404 page has no base (its links break at a deep address)', file: T, find: "  const extra = '<base href=\"/\"><meta name=\"robots\" content=\"noindex\">';", to: "  const extra = '<meta name=\"robots\" content=\"noindex\">';" },
  { id: 'E17', what: 'the 404 page never reports', file: T, find: '  if (siteId && base) {\n    const url = JSON.stringify(`${base}/public/site-404/${siteId}`);', to: '  if (false) {\n    const url = JSON.stringify(`${base}/public/site-404/${siteId}`);' },
  { id: 'E18', what: 'structured data can break out of its script tag', file: SD, find: ".replace(/</g, '\\\\u003c')", to: '' },
  { id: 'E19', what: 'a business with no recorded name gets one made up', file: SD, find: "  const name = brand.business_name_status === 'not_set' ? '' : String(brand.business_name || '').trim();", to: "  const name = String(brand.business_name || '').trim();" },
  // Piece 7: take your website with you.
  { id: 'X1', what: 'a post in the trash is exported to WordPress', file: WXR, find: '  const live = posts.filter((p) => !p.trashed);', to: '  const live = posts;' },
  { id: 'X2', what: 'words can end the CDATA block early', file: WXR, find: ".replace(/]]>/g, ']]]]><![CDATA[>')", to: '' },
  { id: 'X3', what: 'a draft is exported as published', file: WXR, find: "(p.status === 'published' ? (p.publishedAt && new Date(p.publishedAt) > now ? 'future' : 'publish') : 'draft')", to: "'publish'" },
  { id: 'X4', what: 'pictures keep their site-relative address (the importer cannot fetch them)', file: WXR, find: String.raw`    const body = String(p.bodyHtml || '').replace(/(<img[^>]*\bsrc=")(\/[^"]*)"/g, (m, a, src) => ` + '`${a}${esc(absolute(o, src))}"`);', to: "    const body = String(p.bodyHtml || '');" },
  { id: 'X5', what: 'nothing published sends an empty zip', file: EXP, find: "    if (!live) return err(res, 404, 'NOTHING_PUBLISHED',", to: "    if (false) return err(res, 404, 'NOTHING_PUBLISHED'," },
  { id: 'X6', what: 'a stored file is written with the wrong checksum', file: ZIP, find: '    const crc = crc32(data);', to: '    const crc = 0;' },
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
