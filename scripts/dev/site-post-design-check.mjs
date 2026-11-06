// scripts/dev/site-post-design-check.mjs — the post Studio body's real SQL
// against the LOCAL dev database only (migration 111_site_post_design):
// savePostDesign writes design_json, getPost reads it back whole, the Posts
// list (readAll without bodies) carries only the post's own header and
// footer, the publish view (forPublish) carries the whole body, a post on
// another site is not changed, and a post saved by the words editor keeps
// its Studio body. A throwaway site id; every row it makes is removed.
//
//   node scripts/dev/site-post-design-check.mjs
import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import sql from 'mssql';
import * as P from '../../lib/sitePosts/store.js';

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
const OTHER = crypto.randomUUID();
let failed = 0;
const check = async (name, fn) => {
  try { await fn(); console.log(`ok   ${name}`); } catch (e) { failed += 1; console.log(`FAIL ${name}: ${e.message}`); }
};
const design = { sections: [{ id: 's1', columns: [{ id: 's1-c1', widgets: [{ id: 'w1', type: 'text', content: { body: '<p>STUDIO</p>' } }] }] }], parts: { header: 'none', footer: 'main-footer' } };

try {
  const landing = await P.createLanding(pool, SITE, { name: 'Blog', slug: 'blog', kind: 'blog', intro: null });
  const post = await P.savePost(pool, SITE, P.checkPost({ landingId: landing, title: 'Aerate', status: 'published', bodyHtml: '<p>words</p>' }, { now: new Date('2026-11-01T00:00:00Z') }));

  await check('savePostDesign keeps the body on the post', async () => {
    const r = await P.savePostDesign(pool, SITE, post, P.checkPostDesign(design).json, 'dev@check');
    assert.ok(r?.updatedAt);
  });
  await check('getPost reads it back whole', async () => {
    assert.deepEqual((await P.getPost(pool, SITE, post)).design, design);
  });
  await check('the Posts list carries only its own header and footer', async () => {
    const all = await P.readAll(pool, SITE);
    assert.deepEqual(all.posts[0].design, { sections: [], parts: design.parts, partsOnly: true });
  });
  await check('the publish view carries the whole body', async () => {
    const v = await P.forPublish(pool, SITE, new Date('2026-11-06T00:00:00Z'));
    assert.deepEqual(v.posts[0].design, design);
  });
  await check('a post on another site is not changed', async () => {
    assert.equal(await P.savePostDesign(pool, OTHER, post, '{"sections":[]}'), null);
    assert.deepEqual((await P.getPost(pool, SITE, post)).design, design);
  });
  await check('the words editor saving the post keeps its Studio body', async () => {
    await P.savePost(pool, SITE, P.checkPost({ landingId: landing, title: 'Aerate 2', status: 'published', bodyHtml: '<p>new words</p>' }), { postId: post });
    const p = await P.getPost(pool, SITE, post);
    assert.equal(p.title, 'Aerate 2');
    assert.deepEqual(p.design, design);
  });
  await check('a post never built in the Studio reads null', async () => {
    const plain = await P.savePost(pool, SITE, P.checkPost({ landingId: landing, title: 'Plain', status: 'draft', bodyHtml: '<p>x</p>' }));
    assert.equal((await P.getPost(pool, SITE, plain)).design, null);
    assert.equal((await P.readAll(pool, SITE)).posts.find((x) => String(x.postId).toLowerCase() === String(plain).toLowerCase()).design, null);
  });
} finally {
  await pool.request().input('s', sql.UniqueIdentifier, SITE).query('DELETE FROM arion.site_post WHERE site_id = @s; DELETE FROM arion.site_post_landing WHERE site_id = @s;');
  const left = await pool.request().input('s', sql.UniqueIdentifier, SITE).query('SELECT COUNT(*) AS n FROM arion.site_post WHERE site_id = @s');
  console.log(`throwaway site removed (${left.recordset[0].n} rows left)`);
  await pool.close();
}
console.log(failed ? `${failed} FAILED` : 'all passed');
process.exit(failed ? 1 : 0);
