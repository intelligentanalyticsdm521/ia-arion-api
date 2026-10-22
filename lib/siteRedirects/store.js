// lib/siteRedirects/store.js — a website's redirects and the addresses people
// could not find (SCOPE_ARION_REDESIGN step 5, piece 6, in place of Rank Math's
// redirects and 404 monitor; migration 095). Pure checks first, then the SQL.
//
// A redirect sends an old address on the website to a new one: a site path or
// an https address, 301 (moved for good) or 302 (for now). Every publish writes
// them (lib/sitePublish/transforms.js htaccess on a static host; the IA plugin
// follows them on WordPress). One made automatically when a post's, landing
// page's, category's or tag's address changes never leaves a chain: anything
// that pointed at the old address now points at the new one.

import sql from 'mssql';
import { checkRedirect } from '../sitePublish/transforms.js';

const fail = (code, message, status = 400) => Object.assign(new Error(message), { code, status });

/** "/Old-Page/" -> "/Old-Page": the address without its last slash (the root stays "/"). */
export function bare(path) {
  const s = String(path || '').trim();
  return s.length > 1 ? s.replace(/\/+$/, '') : s;
}

/** A redirect from the screen, checked: { from, to, code }. Throws with a plain sentence. */
export function checkInput(raw = {}) {
  const fromRaw = String(raw.from || '').trim();
  const toRaw = String(raw.to || '').trim();
  if (!fromRaw.startsWith('/')) throw fail('BAD_FROM', 'The old address starts with / (for example /old-page/).');
  const r = checkRedirect({ from: bare(fromRaw), to: toRaw, code: raw.code });
  if (!r) {
    if (bare(fromRaw) === '/') throw fail('BAD_FROM', 'The home page cannot be redirected.');
    if (!/^\/[A-Za-z0-9._~\-/]*$/.test(bare(fromRaw))) throw fail('BAD_FROM', 'The old address can have letters, numbers, dashes, dots and slashes.');
    throw fail('BAD_TO', 'The new address is a page on this website (/new-page/) or a full address starting https://');
  }
  if (bare(r.to) === r.from) throw fail('LOOP', 'A page cannot redirect to itself.');
  return r;
}

/**
 * Is this a not-found address worth showing the owner? Not the noise robots
 * try on every website (WordPress logins, .php, .env, source folders).
 */
export function worthTracking(path) {
  const p = String(path || '');
  if (!p.startsWith('/') || p.length > 400) return false;
  if (/[<>"'\s]/.test(p)) return false;
  return !/(^\/(wp-admin|wp-login|wp-includes|wp-content\/plugins|xmlrpc|cgi-bin|\.well-known|\.git|\.env|vendor|phpmyadmin)\b)|\.(php|asp|aspx|jsp|cgi|env|sql|bak|ini|log|ya?ml)$/i.test(p);
}

/* ── SQL ─────────────────────────────────────────────────────────────────── */

const U = sql.UniqueIdentifier;
const dupe = (e) => !!e && (e.number === 2627 || e.number === 2601);
const view = (r) => ({ redirectId: r.redirect_id, from: r.from_path, to: r.to_url, code: r.code, source: r.source, createdAt: r.created_at, updatedAt: r.updated_at });

export async function list(pool, siteId) {
  const r = await pool.request().input('siteId', U, siteId)
    .query('SELECT redirect_id, from_path, to_url, code, source, created_at, updated_at FROM arion.site_redirect WHERE site_id = @siteId ORDER BY updated_at DESC');
  return r.recordset.map(view);
}

/** What a publish writes: [{ from, to, code }]. */
export async function forPublish(pool, siteId) {
  const r = await pool.request().input('siteId', U, siteId)
    .query('SELECT from_path, to_url, code FROM arion.site_redirect WHERE site_id = @siteId ORDER BY from_path');
  return r.recordset.map((x) => ({ from: x.from_path, to: x.to_url, code: x.code }));
}

export async function create(pool, siteId, r, { by = null, source = 'manual' } = {}) {
  try {
    const q = await pool.request().input('siteId', U, siteId).input('from', sql.NVarChar(400), r.from).input('to', sql.NVarChar(1000), r.to)
      .input('code', sql.SmallInt, r.code).input('source', sql.NVarChar(10), source).input('by', sql.NVarChar(200), by)
      .query('INSERT INTO arion.site_redirect (site_id, from_path, to_url, code, source, created_by) OUTPUT inserted.redirect_id VALUES (@siteId, @from, @to, @code, @source, @by)');
    return q.recordset[0].redirect_id;
  } catch (e) {
    if (dupe(e)) throw fail('ALREADY_REDIRECTED', `${r.from} already redirects somewhere. Change that one instead.`, 409);
    throw e;
  }
}

export async function update(pool, siteId, redirectId, r) {
  try {
    const q = await pool.request().input('siteId', U, siteId).input('id', U, redirectId).input('from', sql.NVarChar(400), r.from)
      .input('to', sql.NVarChar(1000), r.to).input('code', sql.SmallInt, r.code)
      .query('UPDATE arion.site_redirect SET from_path = @from, to_url = @to, code = @code, updated_at = SYSDATETIMEOFFSET() WHERE site_id = @siteId AND redirect_id = @id');
    return q.rowsAffected[0] === 1;
  } catch (e) {
    if (dupe(e)) throw fail('ALREADY_REDIRECTED', `${r.from} already redirects somewhere. Change that one instead.`, 409);
    throw e;
  }
}

export async function remove(pool, siteId, redirectId) {
  const q = await pool.request().input('siteId', U, siteId).input('id', U, redirectId)
    .query('DELETE FROM arion.site_redirect WHERE site_id = @siteId AND redirect_id = @id');
  return q.rowsAffected[0] === 1;
}

/**
 * An address changed (a post, landing page, category or tag): the old one
 * redirects to the new one, 301. No chains: what pointed at the old address
 * points at the new one; a redirect away from the new address goes (it is a
 * real page now); and the old address stops being "not found".
 */
export async function addAuto(pool, siteId, fromPath, toPath, by = null) {
  const from = bare(fromPath);
  const to = toPath;
  if (!from || from === '/' || from === bare(to)) return false;
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const rq = () => new sql.Request(tx).input('siteId', U, siteId).input('from', sql.NVarChar(400), from).input('to', sql.NVarChar(1000), to)
      .input('toBare', sql.NVarChar(400), bare(to)).input('by', sql.NVarChar(200), by);
    await rq().query('DELETE FROM arion.site_redirect WHERE site_id = @siteId AND from_path = @toBare');
    await rq().query(`UPDATE arion.site_redirect SET to_url = @to, updated_at = SYSDATETIMEOFFSET()
                      WHERE site_id = @siteId AND (to_url = @from OR to_url = @from + N'/')`);
    await rq().query(`IF EXISTS (SELECT 1 FROM arion.site_redirect WHERE site_id = @siteId AND from_path = @from)
                        UPDATE arion.site_redirect SET to_url = @to, code = 301, updated_at = SYSDATETIMEOFFSET() WHERE site_id = @siteId AND from_path = @from
                      ELSE
                        INSERT INTO arion.site_redirect (site_id, from_path, to_url, code, source, created_by) VALUES (@siteId, @from, @to, 301, N'auto', @by)`);
    await rq().query('DELETE FROM arion.site_not_found WHERE site_id = @siteId AND (path = @from OR path = @from + N\'/\')');
    await tx.commit();
    return true;
  } catch (e) {
    try { await tx.rollback(); } catch { /* already rolled back */ }
    throw e;
  }
}

/** Someone asked for an address the website does not have. */
export async function recordNotFound(pool, siteId, path, referrer = null) {
  await pool.request().input('siteId', U, siteId).input('path', sql.NVarChar(400), path).input('ref', sql.NVarChar(500), referrer ? String(referrer).slice(0, 500) : null)
    .query(`UPDATE arion.site_not_found SET hits = hits + 1, last_at = SYSDATETIMEOFFSET(), last_referrer = COALESCE(@ref, last_referrer)
              WHERE site_id = @siteId AND path = @path;
            IF @@ROWCOUNT = 0
              INSERT INTO arion.site_not_found (site_id, path, last_referrer) VALUES (@siteId, @path, @ref);`);
}

/** The addresses people could not find, most asked first, without the ones that redirect now. */
export async function listNotFound(pool, siteId, limit = 100) {
  const r = await pool.request().input('siteId', U, siteId).input('limit', sql.Int, limit)
    .query(`SELECT TOP (@limit) n.path, n.hits, n.first_at, n.last_at, n.last_referrer FROM arion.site_not_found n
            WHERE n.site_id = @siteId AND NOT EXISTS (SELECT 1 FROM arion.site_redirect r WHERE r.site_id = n.site_id AND (r.from_path = n.path OR r.from_path + N'/' = n.path))
            ORDER BY n.hits DESC, n.last_at DESC`);
  return r.recordset.map((x) => ({ path: x.path, hits: x.hits, firstAt: x.first_at, lastAt: x.last_at, referrer: x.last_referrer }));
}

export async function clearNotFound(pool, siteId, path) {
  const q = await pool.request().input('siteId', U, siteId).input('path', sql.NVarChar(400), path)
    .query('DELETE FROM arion.site_not_found WHERE site_id = @siteId AND path = @path');
  return q.rowsAffected[0] === 1;
}

export default { bare, checkInput, worthTracking, list, forPublish, create, update, remove, addAuto, recordNotFound, listNotFound, clearNotFound };
