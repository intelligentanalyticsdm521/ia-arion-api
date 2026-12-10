// lib/contentAgent/revise.js - "no, change this": the owner changes a draft in
// the ARGUS AI chat and the SAME draft is changed (27 Oct 2026).
//
// LUMEN's ARGUS AI hands the owner's words here (POST /internal/content-agent/
// revise) when the chat has a draft still waiting. The draft is written again
// through the drafting pipeline (draftContentUnit: the role's five layers, the
// project's instructions and documents, every NON-NEGOTIABLE RULE, the
// guardrails, the meter) with the draft as it stands and what the owner said.
// The row keeps its id, so the chat's yes (its signed action, tied to the run)
// still approves it, and Needs you shows the changed words.
//
// Only a draft still waiting (pending or escalated, not approved, not out) is
// changed. Every refusal is a plain sentence. Never throws for an expected case.

import sql from 'mssql';
import { draftContentUnit as defaultDraft, bodyToSave, DraftingError } from './drafting.js';
import { RunCostBreaker } from './costBreaker.js';
import { gateJob, briefInputs } from './tick.js';
import { jobsOn as seamJobsOn, briefFor as seamBriefFor } from '../teamSeam.js';
import { readsOf, checkContext, serviceNames, PLATFORM_CHECKS, jobForContentType } from '../jobChecks.js';
import { problemFlags } from './publicWords.js';
import { loadLayers as defaultLoadLayers, roleForType } from '../contentPlan/layers.js';
import { localParts, DEFAULT_TZ } from '../businessTimeZone.js';
import { readVoiceExamples as defaultReadVoiceExamples, seriesOf } from '../contentPlan/voiceExamples.js';
import { chatDraftReady, draftPreviewReady, extrasOf, extrasView, saveDraftExtras, parseCaptions } from './chatDraft.js';

export const REVISE_WORDS = Object.freeze({
  notFound: "I couldn't find that draft. Ask for the piece again and I'll write it.",
  decided: (why) => `That draft is ${why}, so I didn't change it. Ask for a new piece if you want another one.`,
  noWords: 'Tell me what to change.',
  briefUnreadable: "I couldn't read your business details just now, so I didn't change the draft. Try again in a minute.",
  jobUnreadable: "I couldn't check whether this role is switched on, so I didn't change the draft. Try again in a minute.",
  roleOff: 'This role is switched off, so I didn\'t change the draft. Switch it on under ARGUS -> Agents -> ARION.',
  credits: "There aren't enough AI credits left to change this. Add credits and try again.",
  failed: "I couldn't change the draft this time. Nothing was lost; try saying it again.",
  paused: 'ARION is paused right now, so the draft was not changed.',
});

const DECIDED = Object.freeze({ approved: 'already approved', edited: 'already approved', rejected: 'one you said no to' });

/** The month-plan label of the piece this draft was written for (a series such as "Brandon's Take"), or null. */
async function planLabelOf(pool, tenantId, outputId) {
  try {
    const r = await pool.request()
      .input('t', sql.UniqueIdentifier, tenantId)
      .input('o', sql.UniqueIdentifier, outputId)
      .query('SELECT TOP 1 label FROM arion.content_plan_item WHERE tenant_id = @t AND output_id = @o');
    return r.recordset?.[0]?.label || null;
  } catch { return null; }
}

/**
 * Change one waiting draft with the owner's words.
 * @returns {Promise<{ ok: true, outcome: 'revised', output_id, preview, credits }
 *                 | { ok: false, status, error, message }>}
 */
export async function reviseDraft({ pool, tenantId, outputId, instruction, turns = [], project = null, deps = {} }) {
  const say = (status, error, message) => ({ ok: false, status, error, message });
  const words = String(instruction || '').trim();
  if (!words) return say(400, 'no_words', REVISE_WORDS.noWords);
  if ((deps.env || process.env).CONTENT_AGENT_DISABLED === 'true') return say(503, 'paused', REVISE_WORDS.paused);

  const extra = (await chatDraftReady(pool)) ? ', owner_questions_json, publish_at, website_json' : '';
  // Migration 103: the captions per channel and the owner's edited blog body.
  const preview = await draftPreviewReady(pool);
  const r = await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('o', sql.UniqueIdentifier, outputId)
    .query(`SELECT output_id, content_type, review_status, approved_at, published_at, scheduled_social_post_id,
                   primary_keyword, keyword_intent, title, body_markdown, body_markdown_final, meta_description, url_slug, job_key${extra}${preview ? ', captions_json, body_html' : ''}
              FROM arion.content_agent_output WHERE tenant_id = @t AND output_id = @o`);
  const row = r.recordset?.[0];
  if (!row) return say(404, 'not_found', REVISE_WORDS.notFound);
  if (row.published_at) return say(409, 'decided', REVISE_WORDS.decided('already out'));
  if (row.approved_at || DECIDED[row.review_status]) return say(409, 'decided', REVISE_WORDS.decided(DECIDED[row.review_status] || 'already approved'));
  if (row.scheduled_social_post_id && !String(row.scheduled_social_post_id).startsWith('claim:')) return say(409, 'decided', REVISE_WORDS.decided('already in Social Content'));

  const contentType = row.content_type;
  const roleKey = row.job_key || roleForType(contentType);
  const read = await (deps.briefFor || seamBriefFor)(tenantId);
  if (!read || read.ok !== true || !read.brief) return say(503, 'brief_unreadable', REVISE_WORDS.briefUnreadable);
  const brief = read.brief;
  const state = await (deps.jobsOn || seamJobsOn)([roleKey], { tenantId });
  if (!state || state.ok !== true || !(state.on instanceof Map)) return say(503, 'job_unreadable', REVISE_WORDS.jobUnreadable);
  const jobState = state.on.get(String(tenantId).toUpperCase())?.get(roleKey) || null;
  if (!jobState) return say(409, 'role_off', REVISE_WORDS.roleOff);
  const gate = gateJob(roleKey, jobState, brief);
  if (!gate.ok) return say(409, gate.rule || 'gate', gate.words);

  let layers = await (deps.loadLayers || defaultLoadLayers)({ pool, tenantId, roleKey, brief });
  // A piece written as the owner (a "Brandon's Take") is changed in the owner's voice too: the same voice examples the
  // first draft read (D-ARION-TAKE-REVISE-NO-VOICE, 9 Dec 2026). The reading-level check runs in draftContentUnit.
  if (contentType === 'blog_post') {
    const label = await planLabelOf(pool, tenantId, outputId);
    const series = seriesOf(label);
    if (series) {
      const voiceExamples = await (deps.readVoiceExamples || defaultReadVoiceExamples)(pool, tenantId, label).catch(() => []);
      layers = { ...(layers || {}), voiceExamples: Array.isArray(voiceExamples) ? voiceExamples : [], voiceLabel: series };
    }
  }
  const tz = layers?.timeZone || DEFAULT_TZ;
  const reads = readsOf(jobState.playbook?.def);
  const ctx = checkContext(brief, { shippedFeatures: serviceNames(brief) });
  const inputs = briefInputs(brief, reads);
  const now = extrasView(row, tz);
  const today = localParts(new Date(), tz);

  let unit;
  try {
    unit = await (deps.draftContentUnit || defaultDraft)({
      pool, tenantId, contentType,
      topic: { keyword: row.primary_keyword, intent: row.keyword_intent || null, rationale: 'The owner is changing this draft in the chat.' },
      brandVoice: inputs.brandVoice, shippedFeatures: ctx.shippedFeatures,
      protectedClientNames: ctx.namesNeverMention, approvedClientNames: ctx.namesYouMayMention, competitorNames: ctx.competitors,
      breaker: new RunCostBreaker(), brief: inputs, layers, project,
      // The same checks Approve runs, on the changed draft before it is saved.
      selfCheck: { publishBrief: brief, checkNames: PLATFORM_CHECKS[jobForContentType(contentType)] || [], checkCtx: ctx },
      today: `${today.date} (${today.weekday})`,
      revision: {
        instruction: words,
        turns: Array.isArray(turns) ? turns : [],
        current: {
          // The words as the owner last left them: their edit in the post editor
          // (HTML) or in Needs you, else the agent's draft.
          title: row.title, body_markdown: row.body_html || row.body_markdown_final || row.body_markdown, meta_description: row.meta_description,
          captions: parseCaptions(row.captions_json),
          ...(contentType === 'social_reel' ? { screens: await readScreensOf(pool, tenantId, outputId) } : {}),
          questions: now.questions,
          publish_at_local: now.publish_at ? `${localParts(now.publish_at, tz).date} ${localParts(now.publish_at, tz).time}` : '',
        },
      },
      ...(deps.callImpl ? { callImpl: deps.callImpl } : {}),
    });
  } catch (err) {
    const code = err?.code || '';
    console.warn(`[revise] ${outputId}: rule=revise_failed code=${code} detail=${err?.message}`);
    if (code === 'insufficient_credits') return say(402, 'insufficient_credits', REVISE_WORDS.credits);
    if (err instanceof DraftingError || err?.name === 'CostCeilingExceeded') return say(502, 'revise_failed', REVISE_WORDS.failed);
    throw err;
  }

  const d = unit.draft;
  let g = unit.guardrails || {};
  // What the writer's own check could not fix holds the draft, with the sentence named.
  if (unit.selfCheck?.remaining?.length) {
    g = { ...g, escalate: true, verdict: 'escalate', flags: [...(g.flags || []), ...problemFlags(unit.selfCheck.remaining)] };
  }
  await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('o', sql.UniqueIdentifier, outputId)
    .input('title', sql.NVarChar(500), d.title)
    .input('body', sql.NVarChar(sql.MAX), bodyToSave(contentType, d.body_markdown))
    .input('meta', sql.NVarChar(500), d.meta_description)
    .input('slug', sql.NVarChar(400), d.url_slug)
    .input('img', sql.NVarChar(sql.MAX), d.cover_image_prompt || null)
    .input('flags', sql.NVarChar(sql.MAX), JSON.stringify(g.escalate ? g.flags : g.failures))
    .input('note', sql.NVarChar(sql.MAX), d.confidence_note || null)
    .input('review', sql.NVarChar(20), g.escalate ? 'escalated' : 'pending')
    .query(`UPDATE arion.content_agent_output
               SET title = @title, body_markdown = @body, meta_description = @meta, url_slug = @slug,
                   cover_image_prompt = @img, decision_rule_flags_json = @flags, confidence_note = @note,
                   review_status = @review, body_markdown_final = NULL${preview ? ', body_html = NULL' : ''}
             WHERE tenant_id = @t AND output_id = @o AND published_at IS NULL AND approved_at IS NULL
               AND review_status IN ('pending','escalated')`);
  const x = extrasOf(d, { timeZone: tz, contentType });
  // A time the owner gave before stays unless they changed it.
  if (!x.publishAt && now.publish_at) x.publishAt = now.publish_at;
  // Captions the change did not write stay as they were (saveDraftExtras writes only new ones).
  await saveDraftExtras(pool, { tenantId, outputId, extras: x, revised: true });

  const after = extrasView({
    owner_questions_json: x.questions.length ? JSON.stringify(x.questions) : null,
    publish_at: x.publishAt, website_json: x.website ? JSON.stringify(x.website) : row.website_json,
  }, tz);
  return {
    ok: true, outcome: 'revised', output_id: String(outputId).toLowerCase(),
    preview: {
      ref: String(outputId).toLowerCase(), kind: contentType, title: d.title,
      text: String(bodyToSave(contentType, d.body_markdown) || '').slice(0, 4000),
      questions: after.questions, publish_at: after.publish_at, publish_at_words: after.publish_at_words,
      captions: x.captions || parseCaptions(row.captions_json),
    },
    escalated: !!g.escalate,
    credits: Number(unit.audit?.credits_charged) || 0,
  };
}

/** A reel's screens as they stand (migration 175), or none. */
async function readScreensOf(pool, tenantId, outputId) {
  try {
    const { reelReady, parseReel } = await import('../socialPlan/reelStore.js');
    if (!(await reelReady(pool))) return [];
    const r = await pool.request().input('t', sql.UniqueIdentifier, tenantId).input('o', sql.UniqueIdentifier, outputId)
      .query('SELECT reel_json FROM arion.content_agent_output WHERE tenant_id = @t AND output_id = @o');
    return parseReel(r.recordset?.[0]?.reel_json)?.screens || [];
  } catch { return []; }
}

export default { REVISE_WORDS, reviseDraft };
