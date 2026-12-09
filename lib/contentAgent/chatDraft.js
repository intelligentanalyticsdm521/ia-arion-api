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
import { cleanScreens } from '../socialPlan/plan.js';
import { saveReelScreens } from '../socialPlan/reelStore.js';
import { localToUtc, isValidTimeZone, DEFAULT_TZ } from '../businessTimeZone.js';
import { socialPlainText, isSocialType, CAPTION_CHANNELS, withoutLeadingH1 } from './drafting.js';
import { markdownToHtml } from '../websiteBuilder/postComposer.js';
import { dropEmptyBlocksHtml } from './ownerNotes.js';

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

// Migration 103 (27 Oct 2026, SCOPE_DRAFT_PREVIEW_AND_BUILDER_EDIT): a social
// post's caption per channel, the owner's edited blog body, and the WordPress
// draft post the preview was built on. Every read and write of them is guarded
// on the migration, like 102 above.
let _previewReady = null;
/** Is migration 103 on this database? Remembered once true. */
export async function draftPreviewReady(pool) {
  if (_previewReady === true) return true;
  try {
    const r = await pool.request().query(`SELECT CASE WHEN COL_LENGTH('arion.content_agent_output', 'captions_json') IS NOT NULL
      AND COL_LENGTH('arion.content_agent_output', 'body_html') IS NOT NULL
      AND COL_LENGTH('arion.content_agent_output', 'wp_draft_post_id') IS NOT NULL THEN 1 ELSE 0 END AS ready`);
    _previewReady = Number(r.recordset?.[0]?.ready) === 1;
  } catch { _previewReady = false; }
  return _previewReady;
}
/** For tests. */
export function _setDraftPreviewReady(v) { _previewReady = v; }

/** The longest caption kept for one channel (Instagram's own limit is 2,200). */
export const CAPTION_MAX = 3000;

/**
 * A caption per channel, cleaned: plain text, only the three channels, only
 * the non-empty ones. null when none is left. PURE.
 * @param {object} raw  { facebook?, instagram?, linkedin? }
 */
export function cleanCaptions(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  for (const ch of CAPTION_CHANNELS) {
    const v = socialPlainText(raw[ch] == null ? '' : String(raw[ch])).slice(0, CAPTION_MAX);
    if (v) out[ch] = v;
  }
  return Object.keys(out).length ? out : null;
}

/** The model's caption fields (caption_facebook ...) as { facebook, ... }, or null. PURE. */
export function captionsOfDraft(draft) {
  if (!draft || typeof draft !== 'object') return null;
  return cleanCaptions(Object.fromEntries(CAPTION_CHANNELS.map((ch) => [ch, draft[`caption_${ch}`]])));
}

/** The article a blog draft previews and publishes as: the owner's edit, else its markdown as HTML. PURE. */
export function articleHtmlOf(row) {
  if (row?.body_html && String(row.body_html).trim()) return dropEmptyBlocksHtml(String(row.body_html));
  return markdownToHtml(withoutLeadingH1(row?.body_markdown_final || row?.body_markdown || ''));
}

/** captions_json as an object, or null. PURE. */
export function parseCaptions(json) {
  if (!json) return null;
  try { return cleanCaptions(typeof json === 'string' ? JSON.parse(json) : json); } catch { return null; }
}

const clean = (list, max, len) => (Array.isArray(list) ? list : [])
  .map((x) => String(x || '').replace(/^\s*(?:\d+[.)]|[-*•])\s*/, '').trim().slice(0, len))
  .filter(Boolean)
  .filter((x, i, a) => a.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i)
  .slice(0, max);

/**
 * The draft's extras, read from the model's answer. PURE.
 * @returns {{ questions: string[], publishAt: string|null, website: {category, tags}|null,
 *            captions: {facebook?, instagram?, linkedin?}|null }}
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
  // A social post's caption per channel (migration 103); a blog post has none.
  const captions = isSocialType(contentType) ? captionsOfDraft(draft) : null;
  // A reel's words a screen (IDA runs your social media, 16 Nov 2026): checked by code, never the end screen.
  const screens = contentType === 'social_reel' ? cleanScreens(draft?.screens) : null;
  return { questions, publishAt, website, captions, ...(screens && screens.length ? { screens } : {}), ...(draft?.tldr ? { tldr: draft.tldr } : {}) };
}

/** Keep the extras on the draft (after saveOutput, or on a change). Never throws; false when not kept. */
export async function saveDraftExtras(pool, { tenantId, outputId, extras, revised = false }) {
  // A reel's screens (migration 175), on their own guard like the captions.
  if ((Array.isArray(extras?.screens) && extras.screens.length) || extras?.tldr) {
    await saveReelScreens(pool, { tenantId, outputId, screens: extras.screens || [], tldr: extras.tldr || null }).catch((err) => console.warn(`[chat-draft] screens for ${outputId} not kept: ${err.message}`));
  }
  // The captions per channel (migration 103), on their own guard: a change
  // that wrote none keeps the ones the draft had.
  if (extras?.captions) {
    try {
      if (await draftPreviewReady(pool)) {
        await pool.request()
          .input('t', sql.UniqueIdentifier, tenantId)
          .input('o', sql.UniqueIdentifier, outputId)
          .input('cap', sql.NVarChar(sql.MAX), JSON.stringify(extras.captions))
          .query(`UPDATE arion.content_agent_output SET captions_json = @cap
                   WHERE tenant_id = @t AND output_id = @o`);
      }
    } catch (err) {
      console.warn(`[chat-draft] captions for ${outputId} not kept: ${err.message}`);
    }
  }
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
    timeZone: isValidTimeZone(tz) ? tz : DEFAULT_TZ,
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

export default {
  chatDraftReady, draftPreviewReady, extrasOf, saveDraftExtras, extrasView, extrasColumns, chatWhenWords,
  cleanCaptions, captionsOfDraft, parseCaptions, articleHtmlOf,
};
