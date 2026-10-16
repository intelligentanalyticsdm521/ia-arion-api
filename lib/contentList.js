// lib/contentList.js - ARION's latest posts for one business, read only, for
// the platform's other services (LUMEN's ARGUS Research reads ARION's posts
// here instead of reading ARION's tables through its own database connection).
//
//   GET /internal/flow-actions/content?tenant_id=<guid>&limit=<n>
//   behind the flow door's guard (routes/internal/flowActions.js
//   flowActionGuard: x-internal-token = PLATFORM_INTERNAL_TOKEN, fail closed)
//   answer 200 { ok: true, items: [{ output_id, content_type, title,
//                review_status, published_at, created_at }] }   newest first
//          400 { ok: false, error: 'bad_request', message }       not a GUID
//
// Titles, kind, status and dates only: never the post's body.
import sql from 'mssql';

export const LIMIT_DEFAULT = 10;
export const LIMIT_MAX = 50;
const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const WORDS = Object.freeze({
  badBusiness: "tenant_id must be the business's GUID.",
});

/** The limit asked for, within 1..LIMIT_MAX. PURE. */
export function limitOf(raw) {
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 1) return LIMIT_DEFAULT;
  return Math.min(LIMIT_MAX, n);
}

/**
 * @param {object} p  { getPool, query: { tenant_id, limit } }
 * @returns {Promise<{ status: number, body: object }>}
 */
export async function contentList({ getPool, query = {} }) {
  const tenantId = String(query.tenant_id || '').trim();
  if (!GUID_RE.test(tenantId)) return { status: 400, body: { ok: false, error: 'bad_request', message: WORDS.badBusiness } };
  const pool = await getPool();
  const r = await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('n', sql.Int, limitOf(query.limit))
    .query(`SELECT TOP (@n) output_id, content_type, title, review_status, published_at, created_at
              FROM arion.content_agent_output
             WHERE tenant_id = @t
             ORDER BY created_at DESC, output_id DESC`);
  const items = (r.recordset || []).map((p) => ({
    output_id: String(p.output_id),
    content_type: p.content_type ?? null,
    title: p.title ?? null,
    review_status: p.review_status ?? null,
    published_at: p.published_at ?? null,
    created_at: p.created_at ?? null,
  }));
  return { status: 200, body: { ok: true, items } };
}
