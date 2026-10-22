// routes/publicSite404.js — a published website's 404 page tells us which
// address someone could not find (piece 6: 404 tracking, in place of Rank
// Math's 404 monitor). ARION SEO > Redirects lists them with "Redirect it".
//
//   POST /public/site-404/:siteId   { path, ref }   -> 204
//
// Called from any website (open CORS, mounted before the Portal's CORS rule).
// Nothing comes back; the robots' usual noise is not kept; at most 30 a
// minute from one visitor; only a website we know.

import express, { Router } from 'express';
import { worthTracking, recordNotFound } from '../lib/siteRedirects/store.js';

export const site404Deps = {
  getPool: async () => (await import('../db/servicesPool.js')).getServicesPool(),
  siteExists: async (pool, siteId) => {
    const sql = (await import('mssql')).default;
    const r = await pool.request().input('siteId', sql.UniqueIdentifier, siteId).query('SELECT 1 AS ok FROM arion.site WHERE site_id = @siteId');
    return r.recordset.length > 0;
  },
  record: recordNotFound,
  now: () => Date.now(),
};

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIMIT = 30;
const seen = new Map(); // visitor -> [minute, count]

export function underLimit(visitor, nowMs = Date.now()) {
  const minute = Math.floor(nowMs / 60_000);
  const v = seen.get(visitor);
  if (!v || v[0] !== minute) { seen.set(visitor, [minute, 1]); if (seen.size > 50_000) seen.clear(); return true; }
  v[1] += 1;
  return v[1] <= LIMIT;
}

const router = Router();
router.use((req, res, next) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.set('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  return next();
});
// A beacon sends text/plain; a fetch sends JSON. Both are read, small.
router.use(express.text({ type: ['text/plain', 'application/json'], limit: '4kb' }));

router.post('/:siteId', async (req, res) => {
  const { siteId } = req.params;
  if (!GUID.test(siteId)) return res.status(204).end();
  let body = {};
  try { body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {}); } catch { return res.status(204).end(); }
  const path = String(body.path || '').split('?')[0].split('#')[0];
  if (!worthTracking(path)) return res.status(204).end();
  const visitor = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
  if (!underLimit(`${visitor}|${siteId}`, site404Deps.now())) return res.status(204).end();
  try {
    const pool = await site404Deps.getPool();
    if (!(await site404Deps.siteExists(pool, siteId))) return res.status(204).end();
    let ref = null;
    try {
      const u = body.ref ? new URL(String(body.ref)) : null;
      ref = u && (u.protocol === 'https:' || u.protocol === 'http:') ? u.toString().slice(0, 500) : null;
    } catch { ref = null; }
    await site404Deps.record(pool, siteId, path, ref);
  } catch (e) {
    console.error('[public/site-404]', e.message);
  }
  return res.status(204).end();
});

export default router;
