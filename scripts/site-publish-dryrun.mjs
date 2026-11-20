// scripts/site-publish-dryrun.mjs - what a scheduled publish of a Website Studio site WOULD send, compared with
// what is live now. Nothing is written, nothing is uploaded (D-NEWSLETTER-STUDIO-POST-WAITS-FOR-PUBLISH, 20 Nov 2026).
//
//   node scripts/site-publish-dryrun.mjs <siteId> [--at 2026-11-26T14:00:00Z] [--show path,path]
//
// The server compile (lib/sitePublish/serverCompile.js: the last live release's snapshot, else the account's
// design when unchanged since) goes through publisher.publishSite with every write replaced (no release row, no
// blobs, no storage number, no site index, no IndexNow key saved) and a target that only catches the files. The
// files are then compared with the last live release's manifest: the same file, a changed one, a new one, one
// that would come off. --at compiles as of that moment (posts due by then count as live).
//
// Production: PROD_SQL via _prodsql.mjs (Brandon's Entra token), refused unless assertProd says PROD.

import { prodPool } from './_prodsql.mjs';
import { assertProd } from './_diag_prod_guard.mjs';
import * as S from '../lib/sitePublish/store.js';
import * as SN from '../lib/sitePublish/searchNotice.js';
import * as SI from '../lib/siteIndex/store.js';
import { publishSite } from '../lib/sitePublish/publisher.js';
import { compileForSchedule } from '../lib/sitePublish/serverCompile.js';

const siteId = process.argv[2];
const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; };
if (!/^[0-9a-f-]{36}$/i.test(String(siteId || ''))) { console.error('usage: node scripts/site-publish-dryrun.mjs <siteId> [--at ISO] [--show a,b]'); process.exit(1); }
const at = arg('--at') ? new Date(arg('--at')) : new Date();
const show = (arg('--show') || '').split(',').filter(Boolean);

const pool = await prodPool();
await assertProd(pool);
const site = (await pool.request().input('id', siteId).query('SELECT * FROM arion.site WHERE site_id = @id')).recordset[0];
if (!site) { console.error('no such site'); process.exit(1); }
console.log(`site ${site.site_id} ${site.domain} mode=${site.publish_mode} scheduled_publish=${site.scheduled_publish ?? '(no column)'}; as of ${at.toISOString()}`);

const env = { ...process.env, PORTAL_BASE_URL: process.env.PORTAL_BASE_URL || 'https://portal.intelligentanalyticsdm.com', ARION_PUBLIC_BASE_URL: process.env.ARION_PUBLIC_BASE_URL || 'https://app-arion-api-prod-e6fuc9gzd8f3hqfe.centralus-01.azurewebsites.net', LUMEN_API_BASE_URL: process.env.LUMEN_API_BASE_URL || 'https://app-lumen-api-prod-c6afftekgua4axh9.centralus-01.azurewebsites.net', WEBSITE_SITE_NAME: 'dryrun' };
const built = await compileForSchedule({ pool, site, now: at, env });
console.log(`compiled ${built.files.size} files from the ${built.from} (last live: version ${built.release?.version}, ${built.release?.started_at?.toISOString?.() || built.release?.started_at})`);

const STOP = new Error('dry run: nothing uploaded');
let caught = null;
const store = {
  ...S,
  startRelease: async () => ({ releaseId: '00000000-0000-0000-0000-000000000000', version: 0 }),
  saveBlobs: async () => {},
  finishRelease: async () => {},
  saveStorage: async () => {},
};
try {
  await publishSite({ pool, site, env: 'production', files: built.files, note: 'dry run', by: 'dry run' }, {
    store, env,
    targets: { sftp: async (p) => { caught = p; throw STOP; }, folder: async (p) => { caught = p; throw STOP; }, wordpress: async () => { throw new Error('WordPress target refused in a dry run'); } },
    siteIndex: { chatBubbleOn: (p, id) => SI.chatBubbleOn(p, id) },
    searchNotice: { ...SN.defaults, saveKey: async () => {} },
    resolveSecret: async () => null,
  });
} catch (e) { if (e.message !== `The website could not be published: ${STOP.message}` && e !== STOP) throw e; }
if (!caught) { console.error('the publisher stopped before the target'); process.exit(1); }

const live = JSON.parse(built.release.manifest_json || '{}');
const next = caught.manifest;
const same = []; const changed = []; const added = []; const removed = [];
for (const [p, f] of Object.entries(next)) { if (!live[p]) added.push(p); else if (live[p].sha === f.sha) same.push(p); else changed.push(p); }
for (const p of Object.keys(live)) if (!next[p]) removed.push(p);
console.log(`vs live version ${built.release.version}: ${same.length} same, ${changed.length} changed, ${added.length} new, ${removed.length} would come off`);
const list = (name, xs) => { if (xs.length) console.log(`  ${name}: ${xs.slice(0, 40).join(', ')}${xs.length > 40 ? ` ... (+${xs.length - 40})` : ''}`); };
list('changed', changed); list('new', added); list('off', removed);

// Changed pages again with the structured data taken out (it carries the business's facts, read from the platform
// database, which a dev machine may not reach): what is left is the compiler's own difference.
if (changed.length) {
  const strip = (t) => t.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g, '');
  const liveFiles = await S.loadFiles(pool, Object.fromEntries(changed.map((p) => [p, live[p]])));
  const still = changed.filter((p) => !p.endsWith('.html') || strip(liveFiles.get(p)?.toString('utf8') || '') !== strip(caught.files.get(p)?.toString('utf8') || ''));
  console.log(`  without structured data: ${changed.length - still.length} of the changed are the same; still different: ${still.length}`);
  list('still different', still);
}

if (show.length) {
  const live2 = await S.loadFiles(pool, Object.fromEntries(show.filter((p) => live[p]).map((p) => [p, live[p]])));
  for (const p of show) {
    const a = live2.get(p)?.toString('utf8') || ''; const b = caught.files.get(p)?.toString('utf8') || '';
    let i = 0; while (i < a.length && a[i] === b[i]) i += 1;
    console.log(`\n--- ${p}: live ${a.length} chars, next ${b.length}; first difference at ${i}`);
    console.log(`live: ...${a.slice(Math.max(0, i - 120), i + 200)}`);
    console.log(`next: ...${b.slice(Math.max(0, i - 120), i + 200)}`);
  }
}
await pool.close();
