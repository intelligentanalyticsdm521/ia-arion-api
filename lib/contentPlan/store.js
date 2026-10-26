// lib/contentPlan/store.js — arion.content_plan_item (migration 100): the month
// plan's rows, and the reads the timed publisher and the background writer make.
//
// Every statement takes the business from its caller (the route's
// req.tenant.tenantId, or the row the tick read), never from a body.
//
// Status words (CK_content_plan_item_status):
//   proposed  the plan ARION suggested, not yet approved
//   approved  "Write these drafts" was pressed: waits to be written
//   drafting  being written now (claimed by one writer)
//   drafted   its draft is in Needs you (output_id); after the owner approves,
//             the timed publisher (blog) or Social Studio (social) puts it out
//             and published_at is set
//   failed    it could not be written (error says why in plain words)
//   removed   the owner took it off the plan, or a new plan replaced it

import sql from 'mssql';

export const STATUSES = Object.freeze(['proposed', 'approved', 'drafting', 'drafted', 'failed', 'removed']);

/** A drafting claim older than this died with its process; it is written again. */
export const DRAFTING_STALE_MINUTES = 30;
/** A planned blog whose publish failed is tried again after this long (never sooner). */
export const PUBLISH_RETRY_MINUTES = 60;

let _ready = false;
/**
 * Is migration 100 on this database? Remembered once true. Code that reads the
 * plan columns asks first, so a release that lands before its migration keeps
 * the old behavior instead of failing every approve and publish.
 */
export async function planSchemaReady(pool) {
  if (_ready) return true;
  try {
    const r = await pool.request().query(`SELECT CASE WHEN OBJECT_ID('arion.content_plan_item', 'U') IS NOT NULL
      AND COL_LENGTH('arion.content_agent_output', 'plan_item_id') IS NOT NULL
      AND COL_LENGTH('arion.content_agent_output', 'featured_image_uri') IS NOT NULL THEN 1 ELSE 0 END AS ready`);
    _ready = Number(r.recordset?.[0]?.ready) === 1;
  } catch { _ready = false; }
  return _ready;
}
/** For tests. */
export function _setPlanSchemaReady(v) { _ready = !!v; }

const parse = (s, fallback) => { try { const v = JSON.parse(s); return v ?? fallback; } catch { return fallback; } };
const iso = (v) => (v == null ? null : new Date(v).toISOString());

/** One row as the Portal reads it. PURE. */
export function publicItem(row) {
  if (!row) return null;
  return {
    id: String(row.item_id).toLowerCase(),
    role_key: row.role_key,
    month: row.plan_month,
    planned_at: iso(row.planned_at),
    content_type: row.content_type,
    label: row.label || null,
    topic: row.topic,
    keyword: row.keyword,
    brief: row.brief || null,
    channels: parse(row.channels_json, []),
    website: parse(row.website_json, null),
    status: row.status,
    output_id: row.output_id ? String(row.output_id).toLowerCase() : null,
    draft_status: row.review_status || null,
    error: row.error || null,
    published_at: iso(row.published_at),
    published_url: row.published_url || null,
    wordpress_post_id: row.wordpress_post_id == null ? null : Number(row.wordpress_post_id),
    created_at: iso(row.created_at),
    updated_at: iso(row.updated_at),
  };
}

const ITEM_COLS = `i.item_id, i.tenant_id, i.role_key, i.plan_month, i.planned_at, i.content_type, i.label, i.topic,
  i.keyword, i.brief, i.channels_json, i.website_json, i.status, i.output_id, i.error, i.published_at,
  i.wordpress_post_id, i.published_url, i.created_at, i.updated_at`;

/**
 * Save a proposed plan. The month's earlier PROPOSED rows for this role are
 * replaced (marked removed); approved, drafted and failed rows are kept.
 * @returns {Promise<object[]>} the saved rows (publicItem)
 */
export async function saveProposedPlan(pool, { tenantId, roleKey, month, items }) {
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    await new sql.Request(tx)
      .input('t', sql.UniqueIdentifier, tenantId)
      .input('role', sql.NVarChar(60), roleKey)
      .input('month', sql.Char(7), month)
      .query(`UPDATE arion.content_plan_item SET status = 'removed', updated_at = SYSDATETIMEOFFSET()
               WHERE tenant_id = @t AND role_key = @role AND plan_month = @month AND status = 'proposed'`);
    const saved = [];
    for (const it of items) {
      const r = await new sql.Request(tx)
        .input('t', sql.UniqueIdentifier, tenantId)
        .input('role', sql.NVarChar(60), roleKey)
        .input('month', sql.Char(7), month)
        .input('at', sql.DateTimeOffset, new Date(it.planned_at))
        .input('ct', sql.NVarChar(30), it.content_type)
        .input('label', sql.NVarChar(120), it.label || null)
        .input('topic', sql.NVarChar(300), it.topic)
        .input('kw', sql.NVarChar(200), it.keyword)
        .input('brief', sql.NVarChar(sql.MAX), it.brief || null)
        .input('ch', sql.NVarChar(1000), JSON.stringify(it.channels || []))
        .input('web', sql.NVarChar(4000), it.website ? JSON.stringify(it.website) : null)
        .query(`INSERT INTO arion.content_plan_item
                  (tenant_id, role_key, plan_month, planned_at, content_type, label, topic, keyword, brief, channels_json, website_json, status)
                OUTPUT INSERTED.*
                VALUES (@t, @role, @month, @at, @ct, @label, @topic, @kw, @brief, @ch, @web, 'proposed')`);
      saved.push(publicItem(r.recordset[0]));
    }
    await tx.commit();
    return saved;
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
}

/** The month's plan for one role (or every role), with each draft's own status. Removed rows are left out. */
export async function listPlan(pool, { tenantId, month, roleKey = null }) {
  const req = pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('month', sql.Char(7), month)
    .input('role', sql.NVarChar(60), roleKey);
  const r = await req.query(`
    SELECT ${ITEM_COLS}, o.review_status
      FROM arion.content_plan_item i
      LEFT JOIN arion.content_agent_output o ON o.tenant_id = i.tenant_id AND o.output_id = i.output_id
     WHERE i.tenant_id = @t AND i.plan_month = @month AND i.status <> 'removed'
       AND (@role IS NULL OR i.role_key = @role)
     ORDER BY i.planned_at ASC, i.created_at ASC`);
  return (r.recordset || []).map(publicItem);
}

/** How far "Write these drafts" has got. PURE. */
export function progressOf(items) {
  const count = (st) => items.filter((i) => i.status === st).length;
  return {
    total: items.length,
    proposed: count('proposed'),
    waiting: count('approved'),
    drafting: count('drafting'),
    drafted: count('drafted'),
    failed: count('failed'),
    published: items.filter((i) => i.published_at).length,
  };
}

export async function getItem(pool, tenantId, itemId) {
  const r = await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('id', sql.UniqueIdentifier, itemId)
    .query(`SELECT ${ITEM_COLS}, o.review_status, o.published_at AS output_published_at, o.scheduled_social_post_id
              FROM arion.content_plan_item i
              LEFT JOIN arion.content_agent_output o ON o.tenant_id = i.tenant_id AND o.output_id = i.output_id
             WHERE i.tenant_id = @t AND i.item_id = @id`);
  return r.recordset[0] || null;
}

/** The plan item a draft was written for (null when it is unplanned or the schema is not there). */
export async function itemForOutput(pool, tenantId, outputId) {
  if (!(await planSchemaReady(pool))) return null;
  const r = await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('o', sql.UniqueIdentifier, outputId)
    .query(`SELECT ${ITEM_COLS}
              FROM arion.content_agent_output o
              JOIN arion.content_plan_item i ON i.tenant_id = o.tenant_id AND i.item_id = o.plan_item_id
             WHERE o.tenant_id = @t AND o.output_id = @o`);
  return r.recordset[0] || null;
}

/**
 * Change one row. `fields` holds only what may change (the route checked it).
 * Guarded on the status that was read, so a row that moved meanwhile is not
 * written over. @returns {Promise<boolean>} whether exactly one row changed
 */
export async function updateItem(pool, { tenantId, itemId, expectedStatus, fields }) {
  const sets = [];
  const req = pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('id', sql.UniqueIdentifier, itemId)
    .input('expected', sql.NVarChar(20), expectedStatus);
  const put = (col, name, type, value) => { sets.push(`${col} = @${name}`); req.input(name, type, value); };
  if ('topic' in fields) put('topic', 'topic', sql.NVarChar(300), fields.topic);
  if ('keyword' in fields) put('keyword', 'kw', sql.NVarChar(200), fields.keyword);
  if ('label' in fields) put('label', 'label', sql.NVarChar(120), fields.label);
  if ('brief' in fields) put('brief', 'brief', sql.NVarChar(sql.MAX), fields.brief);
  if ('planned_at' in fields) put('planned_at', 'at', sql.DateTimeOffset, new Date(fields.planned_at));
  if ('channels' in fields) put('channels_json', 'ch', sql.NVarChar(1000), JSON.stringify(fields.channels));
  if ('website' in fields) put('website_json', 'web', sql.NVarChar(4000), fields.website ? JSON.stringify(fields.website) : null);
  if ('status' in fields) put('status', 'status', sql.NVarChar(20), fields.status);
  if ('error' in fields) put('error', 'err', sql.NVarChar(1000), fields.error);
  if (!sets.length) return false;
  const r = await req.query(`UPDATE arion.content_plan_item SET ${sets.join(', ')}, updated_at = SYSDATETIMEOFFSET()
                              WHERE tenant_id = @t AND item_id = @id AND status = @expected;
                             SELECT @@ROWCOUNT AS affected;`);
  return Number(r.recordset?.[0]?.affected) === 1;
}

/** approve "Write these drafts": proposed (or failed, to try again) -> approved. Returns the ids that moved. */
export async function approveItems(pool, { tenantId, itemIds }) {
  const moved = [];
  for (const id of itemIds) {
    const r = await pool.request()
      .input('t', sql.UniqueIdentifier, tenantId)
      .input('id', sql.UniqueIdentifier, id)
      .query(`UPDATE arion.content_plan_item SET status = 'approved', error = NULL, updated_at = SYSDATETIMEOFFSET()
               WHERE tenant_id = @t AND item_id = @id AND status IN ('proposed','failed') AND output_id IS NULL;
              SELECT @@ROWCOUNT AS affected;`);
    if (Number(r.recordset?.[0]?.affected) === 1) moved.push(String(id).toLowerCase());
  }
  return moved;
}

/** Take one approved row for writing. Must move exactly one row; a stale claim may be taken over. */
export async function claimForDrafting(pool, { tenantId, itemId }) {
  const r = await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('id', sql.UniqueIdentifier, itemId)
    .input('stale', sql.Int, DRAFTING_STALE_MINUTES)
    .query(`UPDATE arion.content_plan_item SET status = 'drafting', updated_at = SYSDATETIMEOFFSET()
             WHERE tenant_id = @t AND item_id = @id AND output_id IS NULL
               AND (status = 'approved'
                    OR (status = 'drafting' AND updated_at < DATEADD(MINUTE, -@stale, SYSDATETIMEOFFSET())));
            SELECT @@ROWCOUNT AS affected;`);
  return Number(r.recordset?.[0]?.affected) === 1;
}

export async function markDrafted(pool, { tenantId, itemId, outputId }) {
  await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('id', sql.UniqueIdentifier, itemId)
    .input('o', sql.UniqueIdentifier, outputId)
    .query(`UPDATE arion.content_plan_item SET status = 'drafted', output_id = @o, error = NULL, updated_at = SYSDATETIMEOFFSET()
             WHERE tenant_id = @t AND item_id = @id AND status = 'drafting'`);
}

export async function markFailed(pool, { tenantId, itemId, words }) {
  await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('id', sql.UniqueIdentifier, itemId)
    .input('err', sql.NVarChar(1000), String(words || '').slice(0, 1000))
    .query(`UPDATE arion.content_plan_item SET status = 'failed', error = @err, updated_at = SYSDATETIMEOFFSET()
             WHERE tenant_id = @t AND item_id = @id AND status = 'drafting'`);
}

/** Rows waiting to be written, every business (the tick resumes what a restart dropped). */
export async function waitingToDraft(pool, { limit = 3 } = {}) {
  const r = await pool.request()
    .input('limit', sql.Int, limit)
    .input('stale', sql.Int, DRAFTING_STALE_MINUTES)
    .query(`SELECT TOP (@limit) item_id, tenant_id FROM arion.content_plan_item
             WHERE output_id IS NULL
               AND (status = 'approved' OR (status = 'drafting' AND updated_at < DATEADD(MINUTE, -@stale, SYSDATETIMEOFFSET())))
             ORDER BY planned_at ASC`);
  return r.recordset || [];
}

/**
 * Planned blog posts whose moment has come: drafted, the draft approved (or
 * edited) and not published, planned_at at or before `now`. A row whose last
 * attempt failed waits PUBLISH_RETRY_MINUTES before it is tried again.
 * NEVER a row whose planned_at is still ahead: that is the guard.
 */
export async function dueBlogPosts(pool, { now = new Date(), limit = 10 } = {}) {
  const r = await pool.request()
    .input('now', sql.DateTimeOffset, now)
    .input('limit', sql.Int, limit)
    .input('retry', sql.Int, PUBLISH_RETRY_MINUTES)
    .query(`SELECT TOP (@limit) i.item_id, i.tenant_id, i.output_id, i.planned_at, i.website_json, i.keyword, i.error
              FROM arion.content_plan_item i
              JOIN arion.content_agent_output o ON o.tenant_id = i.tenant_id AND o.output_id = i.output_id
             WHERE i.status = 'drafted' AND i.content_type = 'blog_post'
               AND i.published_at IS NULL AND i.planned_at <= @now
               AND o.review_status IN ('approved','edited') AND o.approved_at IS NOT NULL AND o.published_at IS NULL
               AND (i.error IS NULL OR i.updated_at < DATEADD(MINUTE, -@retry, @now))
             ORDER BY i.planned_at ASC`);
  return (r.recordset || []).filter((row) => new Date(row.planned_at).getTime() <= now.getTime());
}

export async function markPublished(pool, { tenantId, itemId, wordpressPostId, url, warning = null }) {
  await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('id', sql.UniqueIdentifier, itemId)
    .input('wp', sql.BigInt, wordpressPostId ?? null)
    .input('url', sql.NVarChar(1000), url || null)
    .input('err', sql.NVarChar(1000), warning ? String(warning).slice(0, 1000) : null)
    .query(`UPDATE arion.content_plan_item
               SET published_at = SYSDATETIMEOFFSET(), wordpress_post_id = @wp, published_url = @url,
                   error = @err, updated_at = SYSDATETIMEOFFSET()
             WHERE tenant_id = @t AND item_id = @id AND published_at IS NULL`);
}

/** A publish that did not happen: the reason, and the row stays drafted and approved. */
export async function markPublishFailed(pool, { tenantId, itemId, words }) {
  await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('id', sql.UniqueIdentifier, itemId)
    .input('err', sql.NVarChar(1000), String(words || '').slice(0, 1000))
    .query(`UPDATE arion.content_plan_item SET error = @err, updated_at = SYSDATETIMEOFFSET()
             WHERE tenant_id = @t AND item_id = @id AND published_at IS NULL`);
}

export default {
  STATUSES, DRAFTING_STALE_MINUTES, PUBLISH_RETRY_MINUTES, planSchemaReady, publicItem, progressOf,
  saveProposedPlan, listPlan, getItem, itemForOutput, updateItem, approveItems, claimForDrafting,
  markDrafted, markFailed, waitingToDraft, dueBlogPosts, markPublished, markPublishFailed,
};
