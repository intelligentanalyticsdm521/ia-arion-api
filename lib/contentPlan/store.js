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
//   questions the playbook says this piece needs the owner's own words: the
//             first draft and the questions wait for the answers in Needs you
//             (migration 101); answering moves it back to approved
//   drafted   its draft is in Needs you (output_id); after the owner approves,
//             the timed publisher (blog) or Social Studio (social) puts it out
//             and published_at is set
//   failed    it could not be written (error says why in plain words)
//   removed   the owner took it off the plan, or a new plan replaced it

import sql from 'mssql';
import { stripPlaceholders } from '../contentAgent/placeholders.js';
import { seriesOf, seriesTitle } from '../contentAgent/voicePrompt.js';

export const STATUSES = Object.freeze(['proposed', 'approved', 'drafting', 'questions', 'drafted', 'failed', 'removed']);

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

/** The held draft's flags as { words, fix }: the words the check quoted (the evidence) and its own instruction (its last sentence). PURE. */
export function heldOf(json) {
  let flags = [];
  try { flags = JSON.parse(json); } catch { return []; }
  if (!Array.isArray(flags)) return [];
  const seen = new Set();
  const out = [];
  for (const f of flags) {
    const words = String(f?.evidence || '').replace(/\s+/g, ' ').trim().slice(0, 160);
    if (!words || seen.has(words.toLowerCase())) continue;
    seen.add(words.toLowerCase());
    const sentences = String(f?.detail || '').replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+/).filter(Boolean);
    out.push({ words, where: String(f?.where || '').slice(0, 40) || null, fix: (sentences[sentences.length - 1] || '').slice(0, 220) || null });
    if (out.length >= 3) break;
  }
  return out;
}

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
    owner_input: row.owner_input === true || row.owner_input === 1,
    // Read through the placeholder strip: a first draft saved with "[Your answers go here]" shows clean (agent output r3).
    first_draft: stripPlaceholders(row.first_draft_md) || null,
    questions: questionsOf(row.questions_json),
    // The owner's notes on the first draft (ask-ida-pass2-1208): the chat marks them used beside the rewrite.
    notes: notesOf(row.questions_json),
    status: row.status,
    output_id: row.output_id ? String(row.output_id).toLowerCase() : null,
    draft_status: row.review_status || null,
    ...(row.draft_body !== undefined ? { draft_title: row.draft_title || null, draft_body: row.draft_body || null } : {}),
    // A series piece's first draft is titled in the spec's form ("Why Cats Purr: What the Evidence Actually Shows",
    // e2e 9 Dec 2026: it showed the bare topic "why cats purr").
    ...(row.status === 'questions' && seriesOf(row.label) && row.topic ? { draft_title: seriesTitle(row.topic) } : {}),
    // What the writer left out from the owner's notes and why (Ask IDA pass 5): the chat says it beside the new version.
    ...(row.draft_note !== undefined && /^Left out from your notes:/i.test(String(row.draft_note || '')) ? { draft_left_out: String(row.draft_note).slice(0, 400) } : {}),
    // Why a held draft is held (Ask IDA pass 6): the words the check quoted and what it says to change, up to three; only while held.
    ...(row.review_status === 'escalated' && row.draft_flags ? { draft_held: heldOf(row.draft_flags) } : {}),
    error: row.error || null,
    published_at: iso(row.published_at),
    published_url: row.published_url || null,
    wordpress_post_id: row.wordpress_post_id == null ? null : Number(row.wordpress_post_id),
    created_at: iso(row.created_at),
    updated_at: iso(row.updated_at),
  };
}

/** The stored questions as [{ q, a }]: blank answers are null. PURE. */
export function questionsOf(json) {
  const list = parse(json, []);
  return (Array.isArray(list) ? list : [])
    .map((x) => ({ q: String(x?.q || '').trim(), a: typeof x?.a === 'string' && x.a.trim() ? x.a.trim() : null }))
    .filter((x) => x.q);
}

/**
 * The owner's notes on the first draft (ask-ida-owner-words-1208, 8 Dec 2026: "write the articles first for me to
 * read and add notes then send me the questions"). Kept in questions_json as one extra entry { notes } with no q, so
 * every reader of the questions (questionsOf) skips it and no column is added. null when there are none. PURE.
 */
export function notesOf(json) {
  const list = parse(json, []);
  const hit = (Array.isArray(list) ? list : []).find((x) => x && !x.q && typeof x.notes === 'string' && x.notes.trim());
  return hit ? hit.notes.trim() : null;
}

/** The questions with the owner's notes as their extra entry (none when blank), for questions_json. PURE. */
export function withNotes(questions, notes) {
  const n = typeof notes === 'string' ? notes.trim() : '';
  return [...(Array.isArray(questions) ? questions : []), ...(n ? [{ notes: n }] : [])];
}

const ITEM_COLS = `i.item_id, i.tenant_id, i.role_key, i.plan_month, i.planned_at, i.content_type, i.label, i.topic,
  i.keyword, i.brief, i.channels_json, i.website_json, i.status, i.output_id, i.error, i.published_at,
  i.wordpress_post_id, i.published_url, i.created_at, i.updated_at, i.owner_input, i.first_draft_md, i.questions_json`;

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
        .input('at', sql.DateTimeOffset, it.planned_at ? new Date(it.planned_at) : null)
        .input('ct', sql.NVarChar(30), it.content_type)
        .input('label', sql.NVarChar(120), it.label || null)
        .input('topic', sql.NVarChar(300), it.topic)
        .input('kw', sql.NVarChar(200), it.keyword)
        .input('brief', sql.NVarChar(sql.MAX), it.brief || null)
        .input('ch', sql.NVarChar(1000), JSON.stringify(it.channels || []))
        .input('web', sql.NVarChar(4000), it.website ? JSON.stringify(it.website) : null)
        .input('owner', sql.Bit, it.owner_input ? 1 : 0)
        .query(`INSERT INTO arion.content_plan_item
                  (tenant_id, role_key, plan_month, planned_at, content_type, label, topic, keyword, brief, channels_json, website_json, owner_input, status)
                OUTPUT INSERTED.*
                VALUES (@t, @role, @month, @at, @ct, @label, @topic, @kw, @brief, @ch, @web, @owner, 'proposed')`);
      saved.push(publicItem(r.recordset[0]));
    }
    await tx.commit();
    return saved;
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
}

/**
 * Add rows to a month's plan as 'proposed' WITHOUT touching any other row (saveProposedPlan replaces the
 * proposed ones). Used to add a Take-day post to a Social plan that already exists.
 * @returns {Promise<object[]>} the saved rows
 */
export async function addPlanItems(pool, { tenantId, roleKey, month, items }) {
  const saved = [];
  for (const it of items) {
    const r = await pool.request()
      .input('t', sql.UniqueIdentifier, tenantId)
      .input('role', sql.NVarChar(60), roleKey)
      .input('month', sql.Char(7), month)
      .input('at', sql.DateTimeOffset, it.planned_at ? new Date(it.planned_at) : null)
      .input('ct', sql.NVarChar(30), it.content_type)
      .input('label', sql.NVarChar(120), it.label || null)
      .input('topic', sql.NVarChar(300), it.topic)
      .input('kw', sql.NVarChar(200), it.keyword)
      .input('brief', sql.NVarChar(sql.MAX), it.brief || null)
      .input('ch', sql.NVarChar(1000), JSON.stringify(it.channels || []))
      .input('web', sql.NVarChar(4000), it.website ? JSON.stringify(it.website) : null)
      .input('owner', sql.Bit, it.owner_input ? 1 : 0)
      .query(`INSERT INTO arion.content_plan_item
                (tenant_id, role_key, plan_month, planned_at, content_type, label, topic, keyword, brief, channels_json, website_json, owner_input, status)
              OUTPUT INSERTED.*
              VALUES (@t, @role, @month, @at, @ct, @label, @topic, @kw, @brief, @ch, @web, @owner, 'proposed')`);
    saved.push(publicItem(r.recordset[0]));
  }
  return saved;
}

/** A blog row for this topic made in the last `minutes` (a chat ask sent twice gets the same row), or null. */
export async function recentPieceByTopic(pool, { tenantId, topic, minutes = 30, roleKey = 'arion.blog' }) {
  // Only a piece of the SAME role (D-ASK-IDA-SOCIAL-ASK-WROTE-BLOG, DEV 10 Dec 2026: a social ask on a topic asked for as
  // a blog post minutes before got the blog row back, and the card said Nothing was started).
  const r = await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('role', sql.NVarChar(80), roleKey === 'arion.social' ? 'arion.social' : 'arion.blog')
    .input('topic', sql.NVarChar(300), String(topic || '').slice(0, 300))
    .input('m', sql.Int, minutes)
    .query(`SELECT TOP 1 ${ITEM_COLS} FROM arion.content_plan_item i
             WHERE i.tenant_id = @t AND i.role_key = @role AND i.status <> 'removed' AND LOWER(i.topic) = LOWER(@topic)
               AND i.created_at > DATEADD(MINUTE, -@m, SYSDATETIMEOFFSET())
             ORDER BY i.created_at DESC`);
  return r.recordset?.[0] ? publicItem(r.recordset[0]) : null;
}

/**
 * The month's plan for one role (or every role), with each draft's own status. Removed rows are left out.
 * withDrafts: each written row also carries its draft's title and words (draft_title, draft_body), for
 * Ask IDA's chat to show the draft for the owner's yes (D-IDA-CONTENT-PLAN-NOT-IN-CHAT, 20 Nov 2026).
 */
export async function listPlan(pool, { tenantId, month, roleKey = null, withDrafts = false }) {
  const req = pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('month', sql.Char(7), month)
    .input('role', sql.NVarChar(60), roleKey);
  const r = await req.query(`
    SELECT ${ITEM_COLS}, o.review_status${withDrafts ? ', o.title AS draft_title, o.body_markdown AS draft_body, o.confidence_note AS draft_note, o.decision_rule_flags_json AS draft_flags' : ''}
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
    questions: count('questions'),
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
  // The month the row shows under moves with its date (a Nov 26 post moved to
  // Dec 3 is on December's plan).
  if ('plan_month' in fields) put('plan_month', 'month', sql.Char(7), fields.plan_month);
  if ('channels' in fields) put('channels_json', 'ch', sql.NVarChar(1000), JSON.stringify(fields.channels));
  if ('website' in fields) put('website_json', 'web', sql.NVarChar(4000), fields.website ? JSON.stringify(fields.website) : null);
  if ('owner_input' in fields) put('owner_input', 'owner', sql.Bit, fields.owner_input ? 1 : 0);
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

/**
 * A draft the owner approved in the ARGUS AI chat with a time to go out: it
 * joins the plan as written ('drafted', linked both ways), so the timed
 * publisher puts it on the website at that moment and the month's plan shows
 * it. Re-run safe: a draft already on the plan keeps its row (its time moves).
 * @returns {Promise<string|null>} the plan item id
 */
export async function addChatDraftToPlan(pool, { tenantId, outputId, roleKey, contentType, plannedAt, monthKey, title, keyword, website = null, channels = [] }) {
  const r = await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('o', sql.UniqueIdentifier, outputId)
    .input('role', sql.NVarChar(60), roleKey)
    .input('month', sql.Char(7), monthKey)
    .input('at', sql.DateTimeOffset, new Date(plannedAt))
    .input('ct', sql.NVarChar(30), contentType)
    .input('topic', sql.NVarChar(300), String(title || keyword || 'From ARGUS AI').slice(0, 300))
    .input('kw', sql.NVarChar(200), String(keyword || title || '').slice(0, 200) || 'post')
    .input('ch', sql.NVarChar(1000), JSON.stringify(channels))
    .input('web', sql.NVarChar(4000), website ? JSON.stringify(website) : null)
    .query(`
      DECLARE @existing UNIQUEIDENTIFIER = (SELECT plan_item_id FROM arion.content_agent_output WHERE tenant_id = @t AND output_id = @o);
      IF @existing IS NOT NULL
      BEGIN
        UPDATE arion.content_plan_item SET planned_at = @at, plan_month = @month, website_json = COALESCE(@web, website_json),
               updated_at = SYSDATETIMEOFFSET()
         WHERE tenant_id = @t AND item_id = @existing AND published_at IS NULL;
        SELECT @existing AS item_id;
      END
      ELSE
      BEGIN
        DECLARE @ids TABLE (item_id UNIQUEIDENTIFIER);
        INSERT INTO arion.content_plan_item
               (tenant_id, role_key, plan_month, planned_at, content_type, label, topic, keyword, channels_json, website_json, status, output_id)
        OUTPUT INSERTED.item_id INTO @ids
        VALUES (@t, @role, @month, @at, @ct, N'From ARGUS AI', @topic, @kw, @ch, @web, 'drafted', @o);
        UPDATE arion.content_agent_output SET plan_item_id = (SELECT item_id FROM @ids) WHERE tenant_id = @t AND output_id = @o;
        SELECT item_id FROM @ids;
      END`);
  const id = r.recordset?.[0]?.item_id;
  return id ? String(id).toLowerCase() : null;
}

/** The reason the plan screen's "Write it again" leaves on the draft it sets aside (not the owner's words). */
export const REWRITE_FROM_PLAN_REASON = 'Written again from the plan.';

/**
 * "Write it again": the row's draft is set aside (rejected, with the reason)
 * and the row goes back to approved with any new words, to be written again.
 * Only while the draft is still waiting (pending or escalated): never one the
 * owner approved, one on the website, or one Social Studio has scheduled.
 * @returns {Promise<boolean>} whether the row moved
 */
export async function resetForRewrite(pool, { tenantId, itemId, fields = {}, reason }) {
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const req = new sql.Request(tx)
      .input('t', sql.UniqueIdentifier, tenantId)
      .input('id', sql.UniqueIdentifier, itemId)
      .input('why', sql.NVarChar(1000), String(reason || '').slice(0, 1000));
    const sets = [];
    const put = (col, name, type, value) => { sets.push(`i.${col} = @${name}`); req.input(name, type, value); };
    if ('topic' in fields) put('topic', 'topic', sql.NVarChar(300), fields.topic);
    if ('keyword' in fields) put('keyword', 'kw', sql.NVarChar(200), fields.keyword);
    if ('brief' in fields) put('brief', 'brief', sql.NVarChar(sql.MAX), fields.brief);
    if ('owner_input' in fields) put('owner_input', 'owner', sql.Bit, fields.owner_input ? 1 : 0);
    // "Rewrite this post" in the Needs you editor may move its date at the same time.
    if ('planned_at' in fields) put('planned_at', 'at', sql.DateTimeOffset, new Date(fields.planned_at));
    if ('plan_month' in fields) put('plan_month', 'month', sql.Char(7), fields.plan_month);
    const r = await req.query(`
      DECLARE @o UNIQUEIDENTIFIER = (SELECT output_id FROM arion.content_plan_item WHERE tenant_id = @t AND item_id = @id
                                       AND status IN ('drafted','questions','failed') AND published_at IS NULL);
      IF @o IS NOT NULL AND NOT EXISTS (SELECT 1 FROM arion.content_agent_output WHERE tenant_id = @t AND output_id = @o
                                         AND review_status IN ('pending','escalated') AND published_at IS NULL AND approved_at IS NULL
                                         AND (scheduled_social_post_id IS NULL OR scheduled_social_post_id LIKE 'claim:%'))
        SELECT 0 AS affected
      ELSE
      BEGIN
        IF @o IS NOT NULL
          UPDATE arion.content_agent_output SET review_status = 'rejected', review_note = @why
           WHERE tenant_id = @t AND output_id = @o;
        UPDATE i SET ${[...sets, "i.status = 'approved'", 'i.output_id = NULL', 'i.error = NULL', 'i.first_draft_md = NULL', 'i.questions_json = NULL', 'i.updated_at = SYSDATETIMEOFFSET()'].join(', ')}
          FROM arion.content_plan_item i
         WHERE i.tenant_id = @t AND i.item_id = @id AND i.status IN ('drafted','questions','failed') AND i.published_at IS NULL;
        SELECT @@ROWCOUNT AS affected;
      END`);
    const ok = Number(r.recordset?.[0]?.affected) === 1;
    await (ok ? tx.commit() : tx.rollback());
    return ok;
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
}

/**
 * The draft the owner last set aside for this row with their own words
 * ("Rewrite this post" in the Needs you editor leaves the note as its
 * review_note): what it said, and the note. Null when there is none, or when
 * the last one was set aside by the plan screen's "Write it again" (no words
 * of the owner's to follow).
 * @returns {Promise<{ title, body, note } | null>}
 */
export async function setAsideDraftFor(pool, tenantId, itemId) {
  const r = await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('id', sql.UniqueIdentifier, itemId)
    .query(`SELECT TOP 1 title, body_markdown, body_markdown_final, review_note
              FROM arion.content_agent_output
             WHERE tenant_id = @t AND plan_item_id = @id AND review_status = 'rejected'
             ORDER BY created_at DESC`);
  const row = r.recordset?.[0];
  const note = String(row?.review_note || '').trim();
  if (!row || !note || note === REWRITE_FROM_PLAN_REASON) return null;
  return { title: row.title || null, body: row.body_markdown_final || row.body_markdown || '', note };
}

/**
 * "Keep this post, write a new one for this slot" (the Needs you editor): the
 * row's waiting draft keeps its words and moves to `plannedAt`; a NEW row
 * takes the old slot (same role, type, channels and website settings) with
 * the owner's note as what it must do, waiting to be written. One
 * transaction, and only while the draft is still waiting (pending or
 * escalated, not approved, not out, not handed to Social Studio).
 * @returns {Promise<string|null>} the new row's id, or null when nothing moved
 */
export async function splitSlot(pool, { tenantId, itemId, outputId, plannedAt, planMonth, topic, keyword, brief }) {
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const r = await new sql.Request(tx)
      .input('t', sql.UniqueIdentifier, tenantId)
      .input('id', sql.UniqueIdentifier, itemId)
      .input('o', sql.UniqueIdentifier, outputId)
      .input('at', sql.DateTimeOffset, new Date(plannedAt))
      .input('month', sql.Char(7), planMonth)
      .input('topic', sql.NVarChar(300), String(topic || '').slice(0, 300))
      .input('kw', sql.NVarChar(200), String(keyword || '').slice(0, 200))
      .input('brief', sql.NVarChar(sql.MAX), brief || null)
      .query(`
        IF NOT EXISTS (SELECT 1 FROM arion.content_plan_item i
                         JOIN arion.content_agent_output o ON o.tenant_id = i.tenant_id AND o.output_id = i.output_id
                        WHERE i.tenant_id = @t AND i.item_id = @id AND i.output_id = @o AND i.status = 'drafted'
                          AND i.published_at IS NULL AND o.published_at IS NULL AND o.approved_at IS NULL
                          AND o.review_status IN ('pending','escalated')
                          AND (o.scheduled_social_post_id IS NULL OR o.scheduled_social_post_id LIKE 'claim:%'))
          SELECT CAST(NULL AS UNIQUEIDENTIFIER) AS item_id
        ELSE
        BEGIN
          DECLARE @ids TABLE (item_id UNIQUEIDENTIFIER);
          INSERT INTO arion.content_plan_item
                 (tenant_id, role_key, plan_month, planned_at, content_type, label, topic, keyword, brief, channels_json, website_json, owner_input, status)
          OUTPUT INSERTED.item_id INTO @ids
          SELECT tenant_id, role_key, plan_month, planned_at, content_type, NULL, @topic, @kw, @brief, channels_json, website_json, 0, 'approved'
            FROM arion.content_plan_item WHERE tenant_id = @t AND item_id = @id;
          UPDATE arion.content_plan_item SET planned_at = @at, plan_month = @month, updated_at = SYSDATETIMEOFFSET()
           WHERE tenant_id = @t AND item_id = @id AND status = 'drafted';
          SELECT item_id FROM @ids;
        END`);
    const id = r.recordset?.[0]?.item_id;
    await (id ? tx.commit() : tx.rollback());
    return id ? String(id).toLowerCase() : null;
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
}

/** The first draft and the questions are ready: drafting -> questions (Needs you asks the owner). */
export async function markQuestions(pool, { tenantId, itemId, firstDraft, questions }) {
  await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('id', sql.UniqueIdentifier, itemId)
    .input('fd', sql.NVarChar(sql.MAX), firstDraft || null)
    .input('qs', sql.NVarChar(sql.MAX), JSON.stringify((questions || []).map((q) => ({ q, a: null }))))
    .query(`UPDATE arion.content_plan_item SET status = 'questions', first_draft_md = @fd, questions_json = @qs,
                   error = NULL, updated_at = SYSDATETIMEOFFSET()
             WHERE tenant_id = @t AND item_id = @id AND status = 'drafting'`);
}

/**
 * A piece written as the owner that came to be written with none of the owner's answers (9 Dec 2026): it goes back
 * to waiting for them ('questions'), with the words that say why. Its first draft and questions are kept.
 */
export async function backToQuestions(pool, { tenantId, itemId, words }) {
  await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('id', sql.UniqueIdentifier, itemId)
    .input('e', sql.NVarChar(1000), words || null)
    .query(`UPDATE arion.content_plan_item SET status = 'questions', error = @e, updated_at = SYSDATETIMEOFFSET()
             WHERE tenant_id = @t AND item_id = @id AND status = 'drafting'`);
}

/**
 * The owner's answers: questions -> approved, to be written with them.
 * @returns {Promise<boolean>} whether the row moved
 */
export async function saveAnswers(pool, { tenantId, itemId, questions, notes = null }) {
  const r = await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('id', sql.UniqueIdentifier, itemId)
    .input('qs', sql.NVarChar(sql.MAX), JSON.stringify(withNotes(questions, notes)))
    .query(`UPDATE arion.content_plan_item SET status = 'approved', questions_json = @qs, error = NULL, updated_at = SYSDATETIMEOFFSET()
             WHERE tenant_id = @t AND item_id = @id AND status = 'questions' AND output_id IS NULL;
            SELECT @@ROWCOUNT AS affected;`);
  return Number(r.recordset?.[0]?.affected) === 1;
}

/**
 * The owner's answers SAVED while the row keeps waiting (ask-ida-pass2-1208: Ask IDA asks the questions one at a time
 * in the chat; each answer lands in the same questions_json the card's form reads, and nothing is written until the
 * owner presses Send my notes and answers). The row stays 'questions'.
 * @returns {Promise<boolean>} whether the row was still waiting and was saved
 */
export async function keepAnswers(pool, { tenantId, itemId, questions, notes = null }) {
  const r = await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('id', sql.UniqueIdentifier, itemId)
    .input('qs', sql.NVarChar(sql.MAX), JSON.stringify(withNotes(questions, notes)))
    .query(`UPDATE arion.content_plan_item SET questions_json = @qs, updated_at = SYSDATETIMEOFFSET()
             WHERE tenant_id = @t AND item_id = @id AND status = 'questions' AND output_id IS NULL;
            SELECT @@ROWCOUNT AS affected;`);
  return Number(r.recordset?.[0]?.affected) === 1;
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

// ── The plan's notes (migration 191, D-ARION-PLAN-NOTES-HIDDEN, 14 Dec 2026) ──────────────────────────────────
// What ARION said about how it planned a month ("Planned from the standard set (version 1) ...") lived in the Plan
// answer only, so the Plan tab showed it after a Plan press on the tab and never for a plan made from Ask IDA or on a
// later visit. The month's last notes are kept per business, role and month, and GET /content-plan reads them back.
export const MAX_PLAN_NOTES = 12;
let _notesReady = false;
/** Is migration 191 on this database? Remembered once true; without it nothing is kept and nothing more is shown. */
export async function planNotesReady(pool) {
  if (_notesReady) return true;
  try {
    const r = await pool.request().query(`SELECT CASE WHEN OBJECT_ID('arion.content_plan_notes', 'U') IS NOT NULL THEN 1 ELSE 0 END AS ready`);
    _notesReady = Number(r.recordset?.[0]?.ready) === 1;
  } catch { _notesReady = false; }
  return _notesReady;
}
/** For tests. */
export function _setPlanNotesReady(v) { _notesReady = !!v; }

/** The notes as kept: plain non-empty sentences, at most MAX_PLAN_NOTES. PURE. */
export function cleanPlanNotes(notes) {
  return (Array.isArray(notes) ? notes : []).map((n) => String(n ?? '').trim()).filter(Boolean).slice(0, MAX_PLAN_NOTES);
}

/** Keep a month's plan notes for a role (replaces the last plan's). No notes = the row is cleared. */
export async function saveMonthNotes(pool, { tenantId, roleKey, month, notes }) {
  if (!(await planNotesReady(pool))) return false;
  const kept = cleanPlanNotes(notes);
  const req = pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('role', sql.NVarChar(60), roleKey)
    .input('month', sql.Char(7), month);
  if (!kept.length) {
    await req.query(`DELETE FROM arion.content_plan_notes WHERE tenant_id = @t AND role_key = @role AND plan_month = @month`);
    return true;
  }
  await req
    .input('notes', sql.NVarChar(sql.MAX), JSON.stringify(kept))
    .query(`UPDATE arion.content_plan_notes SET notes_json = @notes, updated_at = SYSDATETIMEOFFSET()
             WHERE tenant_id = @t AND role_key = @role AND plan_month = @month;
            IF @@ROWCOUNT = 0
              INSERT INTO arion.content_plan_notes (tenant_id, role_key, plan_month, notes_json) VALUES (@t, @role, @month, @notes);`);
  return true;
}

/** A month's plan notes for a role ([] when none, or before migration 191). */
export async function readMonthNotes(pool, { tenantId, roleKey, month }) {
  if (!(await planNotesReady(pool))) return [];
  const r = await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('role', sql.NVarChar(60), roleKey)
    .input('month', sql.Char(7), month)
    .query(`SELECT notes_json FROM arion.content_plan_notes WHERE tenant_id = @t AND role_key = @role AND plan_month = @month`);
  return cleanPlanNotes(parse(r.recordset?.[0]?.notes_json, []));
}

export default {
  STATUSES, DRAFTING_STALE_MINUTES, PUBLISH_RETRY_MINUTES, planSchemaReady, publicItem, progressOf,
  planNotesReady, cleanPlanNotes, saveMonthNotes, readMonthNotes,
  saveProposedPlan, addPlanItems, listPlan, getItem, itemForOutput, updateItem, approveItems, claimForDrafting,
  markDrafted, markQuestions, saveAnswers, keepAnswers, notesOf, withNotes, recentPieceByTopic, resetForRewrite, REWRITE_FROM_PLAN_REASON, setAsideDraftFor, splitSlot, addChatDraftToPlan, markFailed, questionsOf, waitingToDraft, dueBlogPosts, markPublished, markPublishFailed,
};
