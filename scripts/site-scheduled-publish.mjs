// scripts/site-scheduled-publish.mjs - turn Scheduled posts on or off for one Website Studio site
// (arion.site.scheduled_publish, migration 180; D-NEWSLETTER-STUDIO-POST-WAITS-FOR-PUBLISH, 20 Nov 2026).
// With it on, the site publishes itself (lib/sitePublish/scheduledPosts.js) when a post's date comes:
// a newsletter issue at its website time, a planned blog post at its moment.
//
//   node scripts/site-scheduled-publish.mjs <siteId>            show it (and what is due, and the last publishes)
//   node scripts/site-scheduled-publish.mjs <siteId> on|off     change it (prints before and after)
//
// Production through _prodsql.mjs (Brandon's Entra token), refused unless assertProd says PROD. Only a site whose
// publish_mode is 'static' can be turned on.

import { prodPool } from './_prodsql.mjs';
import { assertProd } from './_diag_prod_guard.mjs';

const [siteId, want] = process.argv.slice(2);
if (!/^[0-9a-f-]{36}$/i.test(String(siteId || '')) || (want && !['on', 'off'].includes(want))) {
  console.error('usage: node scripts/site-scheduled-publish.mjs <siteId> [on|off]');
  process.exit(1);
}
const pool = await prodPool();
await assertProd(pool);
const read = async () => (await pool.request().input('id', siteId)
  .query('SELECT site_id, tenant_id, domain, publish_mode, scheduled_publish FROM arion.site WHERE site_id = @id')).recordset[0];
const before = await read();
if (!before) { console.error('no such site'); process.exit(1); }
console.log('before:', JSON.stringify(before));
if (want) {
  if (want === 'on' && before.publish_mode !== 'static') { console.error('Only a Website Studio site (publish_mode static) publishes itself.'); process.exit(1); }
  await pool.request().input('id', siteId).input('on', want === 'on' ? 1 : 0)
    .query('UPDATE arion.site SET scheduled_publish = @on, updated_at = SYSDATETIMEOFFSET() WHERE site_id = @id');
  console.log('after: ', JSON.stringify(await read()));
}
const claims = await pool.request().input('id', siteId)
  .query('SELECT TOP 5 due_key, status, attempts, version, error, claimed_at, finished_at FROM arion.site_scheduled_publish WHERE site_id = @id ORDER BY claimed_at DESC');
console.log('last scheduled publishes:', JSON.stringify(claims.recordset, null, 1));
const next = await pool.request().input('id', siteId)
  .query(`SELECT TOP 10 p.title, p.status, p.published_at, p.source, l.slug AS landing FROM arion.site_post p JOIN arion.site_post_landing l ON l.landing_id = p.landing_id
           WHERE p.site_id = @id AND p.status = N'published' AND p.trashed_at IS NULL AND p.published_at > SYSDATETIMEOFFSET() ORDER BY p.published_at`);
console.log('scheduled posts ahead:', JSON.stringify(next.recordset, null, 1));
await pool.close();
