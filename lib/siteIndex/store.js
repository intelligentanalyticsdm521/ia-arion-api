// lib/siteIndex/store.js - arion.site_index (migration 172): build it at publish, read the chat switch.
//
// rebuildSiteIndex(pool, site)  reads the site's production design and its published posts,
//                               builds the rows (lib/siteIndex/build.js) and replaces the site's
//                               rows in one transaction. NEVER throws: a publish must not fail
//                               because the chat's index could not be written ({ ok:false, error }).
// chatBubbleOn(pool, siteId)    is the website chat switched on for this site? (LUMEN's
//                               lumen.chat_site_config; no row = on, the same rule LUMEN uses).
//                               An unreadable table is off: no bubble is added to the pages.

import sql from 'mssql';
import { buildIndex } from './build.js';

const json = (v) => (v == null ? null : JSON.stringify(v));

/** The design and posts the index is built from. */
export async function loadIndexInputs(pool, siteId) {
  const d = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .query(`SELECT TOP 1 design_json, content_hash FROM arion.site_design WHERE site_id = @siteId AND env = N'production'`);
  const row = d.recordset[0];
  if (!row || !row.design_json) return { design: null, hash: null, posts: [] };
  let design = null;
  try { design = JSON.parse(row.design_json); } catch { design = null; }
  let posts = [];
  try {
    const p = await pool.request()
      .input('siteId', sql.UniqueIdentifier, siteId)
      .query(`SELECT p.title, p.slug, p.excerpt, p.seo_description, p.body_html, l.slug AS landing_slug
                FROM arion.site_post p
                LEFT JOIN arion.site_post_landing l ON l.landing_id = p.landing_id
               WHERE p.site_id = @siteId AND p.status = N'published' AND p.trashed_at IS NULL AND p.noindex = 0
               ORDER BY p.published_at DESC, p.title`);
    posts = p.recordset;
  } catch (e) {
    if (e.number !== 208) throw e;   // posts tables not on this instance: pages only
  }
  return { design, hash: row.content_hash || null, posts };
}

/** Replace a site's rows with these, in one transaction. */
export async function saveIndex(pool, { siteId, tenantId, rows, hash }) {
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    await new sql.Request(tx).input('siteId', sql.UniqueIdentifier, siteId).query('DELETE FROM arion.site_index WHERE site_id = @siteId');
    for (const r of rows) {
      await new sql.Request(tx)
        .input('siteId', sql.UniqueIdentifier, siteId)
        .input('tenantId', sql.UniqueIdentifier, tenantId)
        .input('kind', sql.NVarChar(10), r.kind)
        .input('key', sql.NVarChar(450), String(r.item_key).slice(0, 450))
        .input('url', sql.NVarChar(1000), r.url ? String(r.url).slice(0, 1000) : null)
        .input('pageUrl', sql.NVarChar(1000), r.page_url ? String(r.page_url).slice(0, 1000) : null)
        .input('title', sql.NVarChar(300), r.title || null)
        .input('description', sql.NVarChar(1000), r.description || null)
        .input('headings', sql.NVarChar(sql.MAX), r.headings ? json(r.headings) : null)
        .input('sections', sql.NVarChar(sql.MAX), r.sections ? json(r.sections) : null)
        .input('rank', sql.Int, r.rank ?? null)
        .input('groupTitle', sql.NVarChar(200), r.group_title || null)
        .input('groupUrl', sql.NVarChar(1000), r.group_url ? String(r.group_url).slice(0, 1000) : null)
        .input('hash', sql.NVarChar(64), hash ? String(hash).slice(0, 64) : null)
        .query(`INSERT INTO arion.site_index (site_id, tenant_id, kind, item_key, url, page_url, title, description, headings_json, sections_json, rank, group_title, group_url, source_hash)
                VALUES (@siteId, @tenantId, @kind, @key, @url, @pageUrl, @title, @description, @headings, @sections, @rank, @groupTitle, @groupUrl, @hash)`);
    }
    await tx.commit();
  } catch (e) {
    try { await tx.rollback(); } catch { /* already rolled back */ }
    throw e;
  }
}

/** The site's public address: its own origin, else https://domain. */
export function originOf(site, design) {
  const own = String(design?.origin || '').replace(/\/+$/, '');
  if (/^https?:\/\//i.test(own)) return own;
  return site?.domain ? `https://${String(site.domain).replace(/^https?:\/\//i, '').replace(/\/+$/, '')}` : '';
}

export async function rebuildSiteIndex(pool, site, deps = {}) {
  try {
    const { design, hash, posts } = await (deps.loadIndexInputs || loadIndexInputs)(pool, site.site_id);
    if (!design) return { ok: false, error: 'no design' };
    const rows = buildIndex(design, { origin: originOf(site, design), posts });
    await (deps.saveIndex || saveIndex)(pool, { siteId: site.site_id, tenantId: site.tenant_id, rows, hash });
    return { ok: true, count: rows.length, topics: rows.filter((r) => r.kind === 'topic').length };
  } catch (e) {
    // Migration 172 not applied (208), or the write failed: the publish goes on without it.
    return { ok: false, error: e.message };
  }
}

export async function chatBubbleOn(pool, siteId) {
  try {
    const r = await pool.request()
      .input('siteId', sql.UniqueIdentifier, siteId)
      .query('SELECT TOP 1 enabled FROM lumen.chat_site_config WHERE site_id = @siteId');
    const row = r.recordset[0];
    return !row || row.enabled === true || row.enabled === 1;
  } catch {
    return false;
  }
}

export default { loadIndexInputs, saveIndex, rebuildSiteIndex, chatBubbleOn, originOf };
