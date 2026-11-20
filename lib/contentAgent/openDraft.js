// lib/contentAgent/openDraft.js - the ARGUS AI chat sees the business's
// waiting drafts (D-CHAT-CANT-SEE-DRAFTS, 27 Oct 2026).
//
// Until now a chat could only change a draft it had written itself: the 25
// drafts the content roles wrote from the month plan sat in Needs you and no
// chat could find them. Two doors, both behind the internal token
// (routes/internal/contentAgentRevise.js):
//
//   waitingDrafts  every draft of this business still waiting for the owner
//                  (pending or escalated, not approved, not out, not handed to
//                  Social Content), with its plan row (label, planned time,
//                  channels), so LUMEN can find "the Halloween post" or "my
//                  Brandon's Take on X" by its words or its date.
//   openDraft      one waiting draft brought into a chat: its words, its
//                  questions for the owner, its planned time, and a chat hold
//                  (arion.flow_role_hold, node CHAT_NODE, status pending, the
//                  draft as its one ref) for the chat's run, so the chat's yes
//                  approves it through the SAME door a chat-made draft uses
//                  (run-role config.chat_yes -> runner.yes). A hold already
//                  pending for this draft is reused, never doubled.
//
// Neither changes the draft. Changing it is the revise door (revise.js), the
// one code path for the owner's answers and changes.

import sql from 'mssql';
import { CHAT_NODE, claimHold, readHold, markPending } from '../roles/holds.js';
import { roleForType } from '../contentPlan/layers.js';
import { businessTimeZone } from '../businessTimeZone.js';
import { chatDraftReady, chatWhenWords, extrasView, parseCaptions, draftPreviewReady } from './chatDraft.js';

export const OPEN_WORDS = Object.freeze({
  notFound: "I couldn't find that draft. It may have been approved, turned down or put out already.",
  decided: (why) => `That draft is ${why}, so there is nothing waiting to open.`,
});

const DECIDED = Object.freeze({ approved: 'already approved', edited: 'already approved', rejected: 'one you said no to' });
const PREVIEW_MAX = 4000;
const WAITING_MAX = 80;

/**
 * The piece needs the owner's own words before it is final: the Playbook said
 * so on the plan row (owner_input), the agent asked questions, or the plan's
 * label or brief names a co-authored piece, an owner's Take or questions to
 * the owner. PURE.
 */
export function needsOwnerWords({ owner_input: ownerInput = false, questions = [], label = '', brief = '' } = {}) {
  if (ownerInput === true || ownerInput === 1) return true;
  if (Array.isArray(questions) && questions.length) return true;
  // The label names the kind of piece; a brief can name a Take only as a source ("built from a Brandon's Take").
  if (/\btake[- ]?day\b/i.test(String(label || ''))) return false; // a post ABOUT a Take is not a Take
  if (/co-?author|'s take\b/i.test(String(label || ''))) return true;
  return /co-?author|\bquestions? (?:to|for)\b|owner'?s (?:own )?words/i.test(String(brief || ''));
}

/** When it goes out: the owner's time on the draft, else the plan's slot, while still ahead. PURE. */
export function goesOutAt(row, now = Date.now()) {
  for (const v of [row?.publish_at, row?.planned_at]) {
    const t = v ? new Date(v).getTime() : NaN;
    if (Number.isFinite(t) && t > now) return new Date(t).toISOString();
  }
  return null;
}

function channelsOf(json) {
  try { const v = JSON.parse(json || '[]'); return Array.isArray(v) ? v.map(String) : []; } catch { return []; }
}

/** A draft still waiting for the owner (the posts notification counts the same drafts: lib/contentAgent/postsPush.js). */
export const WAITING_WHERE = `o.tenant_id = @t AND o.review_status IN ('pending','escalated') AND o.approved_at IS NULL AND o.published_at IS NULL
               AND (o.scheduled_social_post_id IS NULL OR o.scheduled_social_post_id LIKE 'claim:%')`;

/** The plan row's columns, read beside the draft (LEFT JOIN: a chat-made draft has none). */
const PLAN_COLS = 'p.label, p.planned_at, p.channels_json, p.owner_input, p.brief, p.topic AS plan_topic';

/**
 * Every draft of this business still waiting for the owner, soonest first.
 * @returns {Promise<Array<{ output_id, role_key, content_type, title, label, topic, keyword, planned_at, planned_words,
 *                          channels, review_status, needs_owner_words, questions }>>}
 */
export async function waitingDrafts(pool, { tenantId, deps = {} }) {
  const extra = (await chatDraftReady(pool)) ? ', o.owner_questions_json, o.publish_at' : '';
  const r = await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('n', sql.Int, WAITING_MAX)
    .query(`SELECT TOP (@n) o.output_id, o.content_type, o.job_key, o.review_status, o.title, o.primary_keyword, o.created_at${extra}, ${PLAN_COLS}
              FROM arion.content_agent_output o
              LEFT JOIN arion.content_plan_item p ON p.tenant_id = o.tenant_id AND p.item_id = o.plan_item_id
             WHERE ${WAITING_WHERE}
             ORDER BY COALESCE(o.publish_at, p.planned_at, o.created_at)`);
  const tz = await (deps.businessTimeZone || businessTimeZone)(pool, tenantId).catch(() => null);
  return (r.recordset || []).map((row) => {
    const x = extrasView(row, tz);
    const at = goesOutAt(row, deps.now ? deps.now() : Date.now()) || (row.planned_at ? new Date(row.planned_at).toISOString() : null);
    return {
      output_id: String(row.output_id).toLowerCase(),
      role_key: row.job_key || roleForType(row.content_type),
      content_type: row.content_type,
      title: row.title || null,
      label: row.label || null,
      topic: row.plan_topic || null,
      keyword: row.primary_keyword || null,
      planned_at: at,
      planned_words: at ? chatWhenWords(at, tz) : null,
      channels: channelsOf(row.channels_json),
      review_status: row.review_status,
      needs_owner_words: needsOwnerWords({ owner_input: row.owner_input, questions: x.questions, label: row.label, brief: row.brief }),
      questions: x.questions,
    };
  });
}

/** The chat hold already pending for this one draft, or null. */
async function pendingChatHold(pool, tenantId, outputId) {
  const r = await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('node', sql.NVarChar(80), CHAT_NODE)
    .input('refs', sql.NVarChar(200), JSON.stringify([String(outputId).toLowerCase()]))
    .query(`SELECT TOP 1 flow_run_id FROM arion.flow_role_hold
             WHERE tenant_id = @t AND node_id = @node AND status = N'pending' AND LOWER(draft_refs_json) = @refs
             ORDER BY hold_id DESC`);
  const run = r.recordset?.[0]?.flow_run_id;
  return run ? String(run).toLowerCase() : null;
}

/**
 * Bring one waiting draft into a chat (see the head). The draft is not changed.
 * @param {{ pool, tenantId, outputId, runId, deps? }} p runId: the chat's new run id (a GUID), used when no chat hold waits
 * @returns {Promise<{ ok: true, outcome: 'opened', output_id, run_id, role_key, preview }
 *                 | { ok: false, status, error, message }>}
 */
export async function openDraft({ pool, tenantId, outputId, runId, deps = {} }) {
  const say = (status, error, message) => ({ ok: false, status, error, message });
  const extra = (await chatDraftReady(pool)) ? ', o.owner_questions_json, o.publish_at' : '';
  const preview = await draftPreviewReady(pool);
  const r = await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('o', sql.UniqueIdentifier, outputId)
    .query(`SELECT o.output_id, o.content_type, o.job_key, o.review_status, o.approved_at, o.published_at, o.scheduled_social_post_id,
                   o.title, o.body_markdown, o.body_markdown_final${preview ? ', o.captions_json, o.body_html' : ''}${extra}, ${PLAN_COLS}
              FROM arion.content_agent_output o
              LEFT JOIN arion.content_plan_item p ON p.tenant_id = o.tenant_id AND p.item_id = o.plan_item_id
             WHERE o.tenant_id = @t AND o.output_id = @o`);
  const row = r.recordset?.[0];
  if (!row) return say(404, 'not_found', OPEN_WORDS.notFound);
  if (row.published_at) return say(409, 'decided', OPEN_WORDS.decided('already out'));
  if (row.approved_at || DECIDED[row.review_status]) return say(409, 'decided', OPEN_WORDS.decided(DECIDED[row.review_status] || 'already approved'));
  if (row.scheduled_social_post_id && !String(row.scheduled_social_post_id).startsWith('claim:')) return say(409, 'decided', OPEN_WORDS.decided('already in Social Content'));

  const roleKey = row.job_key || roleForType(row.content_type);
  const ref = String(row.output_id).toLowerCase();
  // The chat's hold: the one already waiting on this draft, else a new one for this run.
  let run = await pendingChatHold(pool, tenantId, ref);
  if (!run) {
    const claimed = await claimHold(pool, { flowRunId: runId, nodeId: CHAT_NODE, tenantId, flowId: null }, { roleKey });
    const hold = await readHold(pool, runId, CHAT_NODE);
    if (!hold || String(hold.tenant_id).toLowerCase() !== String(tenantId).toLowerCase()) return say(409, 'run_taken', OPEN_WORDS.notFound);
    if (claimed || hold.status === 'drafting') await markPending(pool, hold.hold_id, { refs: [ref], credits: 0 });
    run = String(runId).toLowerCase();
  }

  const tz = await (deps.businessTimeZone || businessTimeZone)(pool, tenantId).catch(() => null);
  const x = extrasView(row, tz);
  const at = goesOutAt(row, deps.now ? deps.now() : Date.now());
  return {
    ok: true, outcome: 'opened', output_id: ref, run_id: run, role_key: roleKey,
    preview: {
      ref, kind: row.content_type, title: row.title || null,
      // The words as the owner last left them (their edit), else the agent's draft.
      text: String(row.body_markdown_final || row.body_markdown || '').slice(0, PREVIEW_MAX),
      questions: x.questions,
      publish_at: at,
      publish_at_words: at ? chatWhenWords(at, tz) : null,
      captions: parseCaptions(row.captions_json),
      label: row.label || null,
      channels: channelsOf(row.channels_json),
      needs_owner_words: needsOwnerWords({ owner_input: row.owner_input, questions: x.questions, label: row.label, brief: row.brief }),
      review_status: row.review_status,
    },
    credits: 0,
  };
}

export default { waitingDrafts, openDraft, needsOwnerWords, goesOutAt, OPEN_WORDS };
