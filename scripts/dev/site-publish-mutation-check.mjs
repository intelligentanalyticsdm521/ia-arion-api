// scripts/dev/site-publish-mutation-check.mjs
//
// A green guard proves nothing until it is made to fail on purpose
// (feedback_mutation_test_your_guards). Each mutation BREAKS one guard of the
// publish path (lib/sitePublish/*, routes/arion/publish.js), runs the two test
// files and expects RED. The file is put back byte for byte in a finally block.
//
//   node scripts/dev/site-publish-mutation-check.mjs

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TESTS = ['site-publish.test.mjs', 'site-publish-route.test.mjs'].map((f) => path.join(REPO, 'test', f));
const MAN = 'lib/sitePublish/manifest.js';
const SEC = 'lib/sitePublish/secretRef.js';
const SFTP = 'lib/sitePublish/targets/sftp.js';
const PUB = 'lib/sitePublish/publisher.js';
const TR = 'lib/sitePublish/transforms.js';
const ROUTE = 'routes/arion/publish.js';
const WP = 'lib/sitePublish/targets/wordpress.js';
const FOLDER = 'lib/sitePublish/targets/folder.js';

const MUTATIONS = [
  { id: 'P1', what: 'a path with .. or a hidden file is accepted', file: MAN, find: "  if (parts.some((x) => !x || x === '.' || x === '..')) return false;\n  const hidden = parts.find((x) => x.startsWith('.'));\n  if (hidden && !['.htaccess', '.well-known'].includes(hidden)) return false;", to: '' },
  { id: 'P1b', what: 'a hidden file (.env) is accepted', file: MAN, find: "  if (hidden && !['.htaccess', '.well-known'].includes(hidden)) return false;", to: '' },
  { id: 'P2', what: 'every file is sent every time (no diff)', file: MAN, find: '    if (prev[path] && prev[path].sha === f.sha) same.push(path);', to: '    if (false) same.push(path);' },
  { id: 'P3', what: 'files the site no longer has are left on the host', file: MAN, find: '  const remove = Object.keys(prev).filter((p) => !next[p]);', to: '  const remove = [];' },
  { id: 'P4', what: 'a dev credential is read in production', file: SEC, find: "    if (production) throw Object.assign(new Error('This publish target names a development credential, which production never reads.'), { code: 'SECRET_REF_REFUSED' });", to: '' },
  { id: 'P5', what: 'a dev machine reads the production vault', file: SEC, find: "    if (!production && env.SITE_PUBLISH_ALLOW_VAULT !== 'true') {", to: '    if (false) {' },
  { id: 'P6', what: 'pages switch before their CSS', file: SFTP, find: "  return [...paths].sort((a, b) => (a.endsWith('.html') === b.endsWith('.html') ? a.localeCompare(b) : a.endsWith('.html') ? 1 : -1));", to: '  return [...paths].sort((a, b) => b.localeCompare(a));' },
  { id: 'P7', what: 'the host manifest is ignored (drift sends nothing)', file: SFTP, find: '    const { upload, remove, same } = diffManifest(onHost || previous, manifest);', to: '    const { upload, remove, same } = diffManifest(previous, manifest);' },
  { id: 'P8', what: 'the WordPress host is not told what to remove', file: WP, find: '      ...(last ? { manifest, remove, redirects, commit: true } : { commit: false }),', to: '      ...(last ? { manifest, remove: [], redirects, commit: true } : { commit: false }),' },
  { id: 'P9', what: 'the folder target runs in production', file: FOLDER, find: "  if (env.NODE_ENV === 'production') throw", to: '  if (false) throw' },
  { id: 'P10', what: 'a failed publish is left as publishing (no reason recorded)', file: PUB, find: '    await store.finishRelease(pool, { releaseId, siteId: site.site_id, env, ok: false, error: e.message });', to: '' },
  { id: 'P11', what: 'a static site publishes to WordPress', file: PUB, find: "    const fits = mode === 'wordpress' ? row.kind === 'wordpress' : (row.kind === 'sftp' || row.kind === 'folder');", to: '    const fits = true;' },
  { id: 'P12', what: 'two publishes run at once', file: PUB, find: "  if (await store.runningRelease(pool, site.site_id, env)) throw", to: '  if (false) throw' },
  { id: 'P13', what: 'a restore adds tracking a second time', file: PUB, find: '  return publishSite({ pool, site, env: rel.env, files, raw: true,', to: '  return publishSite({ pool, site, env: rel.env, files, raw: false,' },
  { id: 'P14', what: 'an unsafe redirect target is written', file: TR, find: "  if (!(/^\\/[A-Za-z0-9._~\\-/?=&#%]*$/.test(to) || /^https:\\/\\/[A-Za-z0-9.-]+(\\/[A-Za-z0-9._~\\-/?=&#%]*)?$/.test(to))) return null;", to: '' },
  { id: 'P15', what: 'the manifest is readable on the website', file: TR, find: "    '<Files \".ia-manifest.json\">',\n    '  Require all denied',\n    '</Files>',\n", to: '' },
  { id: 'P16', what: 'a bad GA4 id is accepted', file: TR, find: "  if (ga4 && !GA4_RE.test(ga4)) throw", to: '  if (false) throw' },
  { id: 'P17', what: 'the credential reference leaves the server', file: ROUTE, find: '          switchMode: t.switch_mode, credential: describeRef(t.secret_ref),', to: '          switchMode: t.switch_mode, credential: t.secret_ref,' },
  { id: 'P18', what: 'a staging publish skips the plan', file: ROUTE, find: "  if (env !== 'staging') return false;", to: '  return false;' },
  { id: 'P19', what: 'a non-admin can publish', file: ROUTE, find: 'router.use(requireArionTenantAdmin);', to: '' },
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
