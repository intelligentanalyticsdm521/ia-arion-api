#!/usr/bin/env node
// scripts/dev/site-design-versions-check.mjs — the site design store's real SQL
// (lib/siteDesign/store.js: conditional save, versions, merge window, prune,
// restore) against the LOCAL dev database (migration 109). Refuses any server
// that is not loopback. Uses a throwaway site id that no arion.site row has
// (site_design has no foreign key) and removes every row it wrote.
//
//   node scripts/dev/site-design-versions-check.mjs
import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import sql from 'mssql';
import * as D from '../../lib/siteDesign/store.js';

const raw = process.env.SERVICES_SQL_SERVER || process.env.SQL_SERVER || '';
const [host, port] = raw.split(',');
if (!/^(localhost|127\.0\.0\.1)$/i.test(String(host || '').trim())) {
  console.error(`refusing: ${host || '(none)'} is not the local dev database`);
  process.exit(3);
}
const pool = await sql.connect({
  server: host.trim(), port: Number(port || 1433), database: process.env.SERVICES_SQL_DATABASE || 'iadm_services',
  user: process.env.SQL_USER, password: process.env.SQL_PASSWORD, options: { encrypt: false, trustServerCertificate: true },
});

const SITE = crypto.randomUUID();
const design = (n) => JSON.stringify({ schema: 'ia-design-site', version: 1, id: 's', name: `v${n}`, pages: Array.from({ length: (n % 3) + 1 }, (_, i) => ({ id: `p${i}` })) });
const versions = async () => D.listVersions(pool, SITE, 'production');
let failed = 0;
const check = async (name, fn) => {
  try { await fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}: ${e.message}`); }
};

try {
  await check('a first save with baseHash null makes the row and one version', async () => {
    const r = await D.putDesign(pool, { siteId: SITE, env: 'production', text: design(1), by: 'a@x', kind: 'save', baseHash: null });
    assert.equal(r.content_hash, D.hashOf(design(1)));
    const v = await versions();
    assert.equal(v.length, 1);
    assert.equal(v[0].kind, 'save');
    assert.equal(v[0].page_count, 2);
  });

  await check('baseHash null when a design exists: refused, nothing written', async () => {
    const r = await D.putDesign(pool, { siteId: SITE, env: 'production', text: design(2), by: 'a@x', kind: 'autosave', baseHash: null });
    assert.equal(r.conflict, true);
    assert.equal(r.current.content_hash, D.hashOf(design(1)));
    assert.equal((await versions()).length, 1);
  });

  await check('a stale baseHash: refused, the account copy stays', async () => {
    const r = await D.putDesign(pool, { siteId: SITE, env: 'production', text: design(2), by: 'a@x', kind: 'autosave', baseHash: 'f'.repeat(64) });
    assert.equal(r.conflict, true);
    assert.equal((await D.getDesign(pool, SITE, 'production')).content_hash, D.hashOf(design(1)));
  });

  await check('autosaves by one person within five minutes share one version', async () => {
    let base = D.hashOf(design(1));
    for (const n of [2, 3, 4]) {
      const r = await D.putDesign(pool, { siteId: SITE, env: 'production', text: design(n), by: 'a@x', kind: 'autosave', baseHash: base });
      assert.ok(!r.conflict);
      base = r.content_hash;
    }
    const v = await versions();
    assert.equal(v.length, 2, 'the save, then one autosave version');
    assert.equal(v[0].kind, 'autosave');
    assert.equal(v[0].content_hash, D.hashOf(design(4)), 'the autosave version holds the latest');
  });

  await check('an explicit Save is its own version; the same design again adds none', async () => {
    await D.putDesign(pool, { siteId: SITE, env: 'production', text: design(5), by: 'a@x', kind: 'save' });
    await D.putDesign(pool, { siteId: SITE, env: 'production', text: design(5), by: 'a@x', kind: 'save' });
    assert.equal((await versions()).length, 3);
  });

  await check('a kept browser copy is a version and does not change the design', async () => {
    await D.keepVersion(pool, { siteId: SITE, env: 'production', text: design(9), by: 'a@x' });
    const v = await versions();
    assert.equal(v[0].kind, 'browser');
    assert.equal((await D.getDesign(pool, SITE, 'production')).content_hash, D.hashOf(design(5)));
  });

  await check('restore: an older version becomes the design, and is kept as a restore', async () => {
    const v = await versions();
    const first = v[v.length - 1];
    const got = await D.getVersion(pool, SITE, 'production', first.version_id);
    assert.equal(got.design_json, design(1));
    await D.putDesign(pool, { siteId: SITE, env: 'production', text: got.design_json, by: 'a@x', kind: 'restore' });
    assert.equal((await D.getDesign(pool, SITE, 'production')).content_hash, D.hashOf(design(1)));
    assert.equal((await versions())[0].kind, 'restore');
  });

  await check('another site never reads this site\'s version', async () => {
    const v = await versions();
    assert.equal(await D.getVersion(pool, crypto.randomUUID(), 'production', v[0].version_id), null);
    assert.equal(await D.getVersion(pool, SITE, 'staging', v[0].version_id), null);
  });

  await check(`only the newest ${D.KEEP_VERSIONS} are kept`, async () => {
    for (let n = 10; n < 10 + D.KEEP_VERSIONS + 5; n++) await D.putDesign(pool, { siteId: SITE, env: 'production', text: design(n), by: 'a@x', kind: 'save' });
    const v = await versions();
    assert.equal(v.length, D.KEEP_VERSIONS);
    assert.equal(v[0].content_hash, D.hashOf(design(10 + D.KEEP_VERSIONS + 4)));
  });
} finally {
  await pool.request().input('s', sql.UniqueIdentifier, SITE).query('DELETE FROM arion.site_design_version WHERE site_id = @s; DELETE FROM arion.site_design WHERE site_id = @s;');
  const left = await pool.request().input('s', sql.UniqueIdentifier, SITE).query('SELECT (SELECT COUNT(*) FROM arion.site_design_version WHERE site_id = @s) + (SELECT COUNT(*) FROM arion.site_design WHERE site_id = @s) AS n');
  console.log(`cleaned up: ${left.recordset[0].n} rows left for the throwaway site`);
  const bf = await pool.request().query(`SELECT (SELECT COUNT(*) FROM arion.site_design) AS designs,
    (SELECT COUNT(DISTINCT CONCAT(site_id, env)) FROM arion.site_design_version) AS with_versions`);
  console.log(`backfill: ${bf.recordset[0].designs} site design row(s), ${bf.recordset[0].with_versions} with a kept version`);
  await pool.close();
}
if (failed) { console.log(`${failed} FAILED`); process.exit(1); }
console.log('all passed');
