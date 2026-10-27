// lib/contentAgent/chatDraft.js - what a draft keeps for content work in an
// ARGUS AI project chat (27 Oct 2026; migration 102).
//
// The owner asks for a piece in the chat; the draft comes back there with the
// agent's questions (when the Playbook says this kind of piece needs the
// owner's own words) and when it goes out (when the owner said). The owner
// says what to change and the SAME draft is changed (lib/contentAgent/revise.js);
// their yes approves it and, when it has a time, puts it on the calendar
// (lib/roles/contentRoles.js yes -> scheduleChatDraft).
//
// Every write here is guarded on migration 102 being on the database: before
// it, a draft is saved exactly as it always was.

import sql from 'mssql';
import { localToUtc, isValidTimeZone } from '../businessTimeZone.js';

let _ready = null;
/** Is migration 102 on this database? Remembered once true. */
export async function chatDraftReady(pool) {
  if (_ready === true) return true;
  try {
    const r = await pool.request().query(`SELECT CASE WHEN COL_LENGTH('arion.content_agent_output', 'owner_questions_json') IS NOT NULL
      AND COL_LENGTH('arion.content_agent_output', 'publish_at') IS NOT NULL
      AND COL_LENGTH('arion.content_agent_output', 'revised_count') IS NOT NULL THEN 1 ELSE 0 END AS ready`);
    _ready = Number(r.recordset?.[0]?.ready) === 1;
  } catch { _ready = false; }
  return _ready;
}
/** For tests. */
export function _setChatDraftReady(v) { _ready = v; }

const clean = (list, max, len) => (Array.isArray(list) ? list : [])
  .map((x) => String(x || '').replace(/^\s*(?:\d+[.)]|[-*•])\s*/, '').trim().slice(0, len))
  .filter(Boolean)
  .filter((x, i, a) => a.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i)
  .slice(0, max);

/**
 * The draft's extras, read from the model's answer. PURE.
 * @returns {{ questions: string[], publishAt: string|null, website: {category, tags}|null }}
 */
export function extrasOf(draft, { timeZone, contentType, now = Date.now() } = {}) {
  const questions = clean(draft?.questions_for_owner, 8, 600);
  let publishAt = null;
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}:\d{2})/.exec(String(draft?.publish_at_local || '').trim());
  if (m) {
    const at = localToUtc(timeZone, m[1], m[2].padStart(5, '0'));
    // A time already past is not a plan: it is left for the owner to say again.
    if (at && Date.parse(at) > now) publishAt = at;
  }
  let website = null;
  if (contentType === 'blog_post') {
    const category = String(draft?.website_category || '').trim().slice(0, 100) || null;
    const tags = clean(draft?.website_tags, 12, 60);
    if (category || tags.length) website = { category, tags };
  }
  return { questions, publishAt, website };
}

/** Keep the extras on the draft (after saveOutput, or on a change). Never throws; false when not kept. */
export async function saveDraftExtras(pool, { tenantId, outputId, extras, revised = false }) {
  try {
    if (!(await chatDraftReady(pool))) return false;
    await pool.request()
      .input('t', sql.UniqueIdentifier, tenantId)
      .input('o', sql.UniqueIdentifier, outputId)
      .input('q', sql.NVarChar(sql.MAX), extras.questions?.length ? JSON.stringify(extras.questions) : null)
      .input('at', sql.DateTimeOffset, extras.publishAt ? new Date(extras.publishAt) : null)
      .input('web', sql.NVarChar(4000), extras.website ? JSON.stringify(extras.website) : null)
      .input('rev', sql.Int, revised ? 1 : 0)
      .query(`UPDATE arion.content_agent_output
                 SET owner_questions_json = @q, publish_at = @at,
                     website_json = COALESCE(@web, website_json), revised_count = revised_count + @rev
               WHERE tenant_id = @t AND output_id = @o`);
    return true;
  } catch (err) {
    console.warn(`[chat-draft] extras for ${outputId} not kept: ${err.message}`);
    return false;
  }
}

/** "Fri, Nov 27, 9:00 AM" on the business's clock. PURE. */
export function chatWhenWords(at, tz) {
  const d = at ? new Date(at) : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  return d.toLocaleString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
    timeZone: isValidTimeZone(tz) ? tz : 'America/Chicago',
  });
}

/** A draft's extras as the chat shows them. PURE over the row. */
export function extrasView(row, timeZone) {
  let questions = [];
  try { const q = JSON.parse(row?.owner_questions_json || '[]'); questions = Array.isArray(q) ? q.map(String) : []; } catch { questions = []; }
  let website = null;
  try { website = row?.website_json ? JSON.parse(row.website_json) : null; } catch { website = null; }
  const publishAt = row?.publish_at ? new Date(row.publish_at).toISOString() : null;
  return { questions, publish_at: publishAt, publish_at_words: publishAt ? chatWhenWords(publishAt, timeZone) : null, website };
}

/** The draft's extras columns (with migration 102), else none. */
export async function extrasColumns(pool) {
  return (await chatDraftReady(pool)) ? ', owner_questions_json, publish_at, website_json, revised_count' : '';
}

export default { chatDraftReady, extrasOf, saveDraftExtras, extrasView, extrasColumns, chatWhenWords };
