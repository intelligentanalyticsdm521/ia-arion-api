// scripts/dev/site-migration-mutation-check.mjs — Bring your current site over (12 Nov 2026).
//
// A green guard proves nothing until it is made to fail on purpose
// (feedback_mutation_test_your_guards). Each mutation breaks one guard of
// lib/siteMigration or its route, runs the test that must catch it, and
// asserts it goes RED; the file is put back byte for byte (finally) and the
// restore is checked.
//
//   node scripts/dev/site-migration-mutation-check.mjs

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const RUN = 'test/site-migration-run.test.js';
const CONVERT = 'test/site-migration-convert.test.js';

const MUTATIONS = [
  { id: 'M1', what: 'any address may be read, not only the website\'s own', file: 'lib/siteMigration/fetcher.js', find: "if (bareHost(host) !== own) throw fail(", to: "if (false) throw fail(", test: RUN },
  { id: 'M2', what: 'a redirect to another website is followed', file: 'lib/siteMigration/fetcher.js', find: "    if (!allow(cur)) return { status: 0, url: cur, error: 'not this website' };", to: '', test: RUN },
  { id: 'M3', what: 'private network addresses count as public', file: 'lib/siteMigration/fetcher.js', find: "    return a === 10 || a === 127", to: "    return false && a === 10 || a === 127", test: RUN },
  { id: 'M4', what: 'a page the owner changed is replaced without asking', file: 'lib/siteMigration/assemble.js', find: 'if (cur !== t.hash && !allowed) {', to: 'if (false) {', test: RUN },
  { id: 'M5', what: 'an owner\'s page at the same address is replaced without asking', file: 'lib/siteMigration/assemble.js', find: "if (clash >= 0 && !overwrite.has(design.pages[clash].id)) {", to: 'if (false) {', test: RUN },
  { id: 'M6', what: 'a removed page is brought back', file: 'lib/siteMigration/assemble.js', find: "if (!allowed) { outcomes.push({ key, pageId: id, status: 'removed_by_you'", to: "if (false) { outcomes.push({ key, pageId: id, status: 'removed_by_you'", test: RUN },
  { id: 'M7', what: 'an unchanged address does not claim its slug first', file: 'lib/siteMigration/assemble.js', find: 'for (const key of [...keys.filter(exact), ...keys.filter((k) => !exact(k))]) {', to: 'for (const key of keys) {', test: RUN },
  { id: 'M8', what: 'a refreshed library picture address counts as an owner change', file: 'lib/siteMigration/assemble.js', find: "if (skipSrc && k === 'src') continue;", to: '', test: RUN },
  { id: 'M9', what: 'the import writes production', file: 'routes/arion/siteMigration.js', find: "putDesign(pool, { siteId: site.site_id, env: 'staging', text, by, kind: 'import', syncedFrom })", to: "putDesign(pool, { siteId: site.site_id, env: 'production', text, by, kind: 'import', syncedFrom })", test: RUN },
  { id: 'M10', what: 'no plan check (Staging) before an import', file: 'routes/arion/siteMigration.js', find: "    if (await refusePlan(req, res)) return;\n    const pool = await migrationDeps.getPool();\n    const site = await migrationDeps.loadSite(pool, req.tenant.tenantId, req.params.siteId);\n    if (!site) return err(res, 404, 'NOT_FOUND', 'Site not found');\n    let addr;", to: "    const pool = await migrationDeps.getPool();\n    const site = await migrationDeps.loadSite(pool, req.tenant.tenantId, req.params.siteId);\n    if (!site) return err(res, 404, 'NOT_FOUND', 'Site not found');\n    let addr;", test: RUN },
  { id: 'M11', what: 'a picture already copied is copied again', file: 'lib/siteMigration/media.js', find: '    if (k) { moved.set(u, k); reused++; continue; }', to: '', test: RUN },
  { id: 'M12', what: 'a tag-only CSS rule is carried onto the new page', file: 'lib/siteMigration/cssPick.js', find: '  if (!cls.length && !ids.length) return false;', to: '  if (!cls.length && !ids.length) return true;', test: CONVERT },
  { id: 'M13', what: 'a widget with no equivalent is dropped instead of kept as HTML', file: 'lib/siteMigration/elementorJson.js', find: "    default: return asHtmlList(ctx, node, 'Website Studio has no widget like it yet');", to: '    default: return [];', test: CONVERT },
  { id: 'M14', what: 'a page h1 stays an h1 inside rich text', file: 'lib/siteMigration/build.js', find: "    if (tag === 'h1') tag = 'h2';", to: '', test: CONVERT },
  { id: 'M15', what: 'a form\'s trap field becomes a visible field', file: 'lib/siteMigration/flowHtml.js', find: "|| f.attrs.tabindex === '-1') continue;", to: ') continue;', test: CONVERT },
  { id: 'M16', what: 'links to the old website are not made local', file: 'lib/siteMigration/build.js', find: '      if (!sameSite(u.href, opts.origin)) return h;', to: '      return h;', test: CONVERT },
];

const run = (test) => spawnSync(process.execPath, ['--test', test], { cwd: REPO, encoding: 'utf8' });
let caught = 0;
const survivors = [];
for (const m of MUTATIONS) {
  const file = path.join(REPO, m.file);
  const before = fs.readFileSync(file, 'utf8');
  if (!before.includes(m.find)) { console.log(`${m.id} ANCHOR MISSING in ${m.file}: the harness tests nothing`); survivors.push(m.id); continue; }
  try {
    fs.writeFileSync(file, before.replace(m.find, m.to));
    const r = run(m.test);
    if (r.status !== 0) { caught++; console.log(`${m.id} caught   ${m.what}`); } else { survivors.push(m.id); console.log(`${m.id} SURVIVED ${m.what}`); }
  } finally {
    fs.writeFileSync(file, before);
  }
  if (fs.readFileSync(file, 'utf8') !== before) throw new Error(`${m.id}: restore failed for ${m.file}`);
}
for (const t of [RUN, CONVERT]) if (run(t).status !== 0) throw new Error(`${t} is red after the restore`);
console.log(`\n${caught}/${MUTATIONS.length} caught${survivors.length ? `; survivors: ${survivors.join(', ')}` : ''}. Files restored; both tests green again.`);
process.exit(survivors.length ? 1 : 0);
