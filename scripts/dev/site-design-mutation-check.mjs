// scripts/dev/site-design-mutation-check.mjs
//
// Each mutation BREAKS one guard of staging on our own data
// (lib/siteDesign/store.js, routes/arion/siteDesign.js), runs
// test/site-design-staging.test.mjs and expects RED; the file is restored.
//
//   node scripts/dev/site-design-mutation-check.mjs

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TESTS = [path.join(REPO, 'test', 'site-design-staging.test.mjs')];
const STORE = 'lib/siteDesign/store.js';
const ROUTE = 'routes/arion/siteDesign.js';

const MUTATIONS = [
  { id: 'D1', what: 'a non-builder design is accepted', file: STORE, find: "  if (design.schema !== 'ia-design-site') throw", to: '  if (false) throw' },
  { id: 'D2', what: 'a huge design is accepted', file: STORE, find: '  if (Buffer.byteLength(text, \'utf8\') > MAX_DESIGN_BYTES) throw', to: '  if (false) throw' },
  { id: 'D3', what: 'out of sync is never shown', file: STORE, find: '  const outOfSync = !!(exists && prodAt != null && (syncedAt == null || prodAt > syncedAt + 1000));', to: '  const outOfSync = false;' },
  { id: 'D4', what: 'out of sync is always shown', file: STORE, find: '  const outOfSync = !!(exists && prodAt != null && (syncedAt == null || prodAt > syncedAt + 1000));', to: '  const outOfSync = exists;' },
  { id: 'D5', what: 'the staging design skips the plan', file: ROUTE, find: "  if (env !== 'staging') return false;", to: '  return false;' },
  { id: 'D6', what: 'a non-admin can write', file: ROUTE, find: 'router.use(requireArionTenantAdmin);', to: '' },
  { id: 'D7', what: 'a push leaves staging counted as behind', file: ROUTE, find: "    await designDeps.store.putDesign(c.pool, { siteId: c.site.site_id, env: 'staging', text: stg.design_json, by: stg.updated_by, syncedFrom: prod.updated_at });", to: '' },
  { id: 'D8', what: 'sync does not record when the copy was taken', file: ROUTE, find: "    await designDeps.store.putDesign(c.pool, { siteId: c.site.site_id, env: 'staging', text: prod.design_json, by: who(req), syncedFrom: prod.updated_at });\n    const out = await status(c.pool, c.site);\n    res.json({ data: { ...out, design: parse(prod.design_json) } });", to: "    await designDeps.store.putDesign(c.pool, { siteId: c.site.site_id, env: 'staging', text: prod.design_json, by: who(req) });\n    const out = await status(c.pool, c.site);\n    res.json({ data: { ...out, design: parse(prod.design_json) } });" },
  { id: 'D9', what: 'staging is written before it exists', file: ROUTE, find: "    if (env === 'staging' && !c.site.staging_created_at) return err(res, 409, 'NO_STAGING',", to: "    if (false) return err(res, 409, 'NO_STAGING'," },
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
