// lib/contentAgent/decisions.js — the ONE writer of a content draft's decision.
//
// ARGUS employees, phase 1 (CONTRACT_ARGUS_EMPLOYEES_PHASE1 §G.3, §G.7). The
// review route (routes/arion/contentAgent.js) and the Automatic path in the
// runner both approve through approveOutput, so a draft approved by a person
// and a draft approved in advance cannot be written two different ways.
//
// THE STATUS MOVE IS GUARDED (finding F2). The UPDATE carries
// `AND review_status = @expected` (the status that was read) and must move
// exactly one row; two approvals racing each other cannot both win.
//
// ESCALATED IS NEVER APPROVED AS WRITTEN (AC2). Approving an escalated draft
// needs edits, and the edited text runs every check again; a check that fires
// refuses with its sentence. The Automatic path never approves an escalated
// draft at all.
//
// THE GUARDRAIL LIBRARY RUNS BEFORE EVERY APPROVAL (platform agents phase B):
// lib/team/guardrails.js, the four hard rules, on the final title, meta and
// body. A rule that fires refuses with its sentence (GUARDRAIL); the words
// are changed and approved again. The publisher and the social hand-off run
// it again before anything leaves (belt and braces).
//
// AN APPROVAL IN ADVANCE TEACHES NOTHING (§G.7). recordSignal is a person's
// reading of a draft; a standing approval read nothing. So `inAdvance` writes
// approved_in_advance = 1 and records no signal.

import sql from 'mssql';
import { recordSignal, SIGNAL_KIND } from './styleProfile.js';
import { learnFromDecision } from '../voice/voicePicks.js';
import { publishApproved, PublishRefused } from './publisher.js';
import { checkEscalation } from './guardrails.js';
import { runChecks, PLATFORM_CHECKS, HELD_WORDS, RUN_WORDS, jobForContentType, canonicalCheck, heldWordsForCheck } from '../jobChecks.js';
import { hasOwnerStorySlot, OWNER_STORY_SLOT_RE, OWNER_VOICE_WORDS, ownerStorySlot } from './ownerVoice.js';
import { roleKeyOf } from '../team/roles.js';
import { guardBeforePublish, onlyWording } from '../team/guardrails.js';
import { publicParts, partWords, WORDING_OVERRIDE_NOTE } from './publicWords.js';
import { parseReel, reelColumns } from '../socialPlan/reelStore.js';
import { briefFor as seamBriefFor } from '../teamSeam.js';
import { draftPreviewReady, parseCaptions, cleanCaptions } from './chatDraft.js';
import { cleanArticleHtml, articleText } from '../websiteBuilder/postComposer.js';
import { isSocialType } from './drafting.js';
import { recordApprovedFinal, campaignWords } from '../argus/textOrigin.js';

/** Record why a pending draft waits (see migration 071 held_reason). */
export async function markHeldReason(pool, { tenantId, outputId, reason }) {
  await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('id', sql.UniqueIdentifier, outputId)
    .input('reason', sql.NVarChar(40), reason)
    .query(`UPDATE arion.content_agent_output SET held_reason = @reason
             WHERE tenant_id = @tenantId AND output_id = @id AND review_status = 'pending'`);
}

/**
 * The checks an edited draft runs again: the job's platform checks PLUS the
 * ones its pinned job description added when it was written (stored on the
 * row as checks_json). A row from before checks_json reads the platform list.
 */
export function checksToRerun(jobKey, storedJson) {
  let stored = [];
  // An old check name stored before migration 060 runs as its new one.
  try { const v = JSON.parse(storedJson || 'null'); if (Array.isArray(v)) stored = v.map(canonicalCheck); } catch { stored = []; }
  return [...new Set([...(PLATFORM_CHECKS[jobKey] || []), ...stored])];
}

/** A refusal with an HTTP status and a sentence an owner can read. */
export class DecisionRefused extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'DecisionRefused';
    this.status = status;
    this.code = code;
  }
}

const parseJson = (s, fallback) => { try { return JSON.parse(s); } catch { return fallback; } };

/** One flag's sentence (null when the flag names nothing). */
function flagSentence(f) {
  const rule = String(f?.rule || '');
  // A flag the writer's own check wrote names the sentence (where + detail); an older one is the check's general words.
  if (rule.startsWith('check:')) return (f.where && typeof f.detail === 'string' && f.detail) || heldWordsForCheck(rule.slice(6)) || HELD_WORDS.held_subject;
  if (rule.startsWith('guardrail:')) return (typeof f.detail === 'string' && f.detail) || HELD_WORDS.held_subject;
  if (rule === 'real_client_named_without_approval') return HELD_WORDS.customers_are_confidential;
  if (rule === 'competitor_named_critically') return HELD_WORDS.no_competitor_names;
  return null;
}

const HELD_LEAD = 'Held before it went out. ';

/**
 * The held sentence for an escalated draft, from its stored flags: EVERY flag, not the first (agent output r3, 9 Dec 2026,
 * Codex edit-clears-hold: the hold named one paragraph, the owner fixed it, and the next save named another, so one hold
 * took three rounds). A reason shared by several sentences is said once, with the first; the rest are named by their words.
 */
export function heldWordsFromFlags(flags) {
  const list = Array.isArray(flags) ? flags : [];
  const sentences = [];
  for (const f of list) {
    const s = flagSentence(f);
    if (s && !sentences.includes(s)) sentences.push(s);
  }
  if (!sentences.length) return list.length ? HELD_WORDS.held_subject : null;
  if (sentences.length === 1) return sentences[0];
  const reasons = new Set();
  const out = sentences.map((s, i) => {
    const body = i === 0 ? s : s.startsWith(HELD_LEAD) ? s.slice(HELD_LEAD.length) : s;
    // "In the post, "...": it states a fact ..." -> the words, then the reason once.
    const m = /^(.*?["”’'])(:\s.+)$/s.exec(body);
    if (!m) return body;
    if (reasons.has(m[2])) return `${m[1]}.`;
    reasons.add(m[2]);
    return body;
  });
  return out.join(' ');
}

/**
 * Every check this draft's job runs, plus the content agent's own escalation
 * rules, on `text`. Returns the first sentence that fires, or null.
 */
export function recheck(text, { jobKey, checkCtx, names = PLATFORM_CHECKS[jobKey] || [] }) {
  const named = runChecks(text, names, checkCtx);
  if (!named.ok) return RUN_WORDS.unknownCheck(named.unknown[0]);
  if (named.fired.length) return named.fired[0].words;
  // The retired never-mention list, when a business still has one, is extra
  // protected names; the confidentiality rule above runs whether or not it does.
  const esc = checkEscalation(text, {
    protectedClientNames: checkCtx.namesNeverMention || [],
    approvedClientNames: checkCtx.namesYouMayMention || [],
    competitorNames: checkCtx.competitors || [],
    shippedFeatures: checkCtx.shippedFeatures || [],
  });
  if (esc.escalate) return heldWordsFromFlags(esc.flags);
  return null;
}

/**
 * Flags a fresh read of the public words can settle on its own: the guardrail library's, the job's
 * named checks and the escalation rules all re-run on approve, so an owner who fixed the words in
 * the builder (saved, not yet approved) needs no second "change" to approve. A founder's governance
 * rule, a missing keyword or anything else is not re-run here, so it still needs an edit.
 */
export const RECHECKABLE_FLAG = /^(guardrail:|check:|regulated_advice$|claims_unshipped_feature$|real_client_named_without_approval$|competitor_named_critically$)/;
export function flagsRecheckable(flags) {
  const list = Array.isArray(flags) ? flags : [];
  return list.length > 0 && list.every((f) => RECHECKABLE_FLAG.test(String(f?.rule || '')));
}

async function readRow(pool, tenantId, outputId, preview = false) {
  const reel = preview ? await reelColumns(pool).catch(() => '') : '';
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('id', sql.UniqueIdentifier, outputId)
    .query(`
      SELECT output_id, content_type, job_key, title, body_markdown, body_markdown_final, meta_description,
             review_status, decision_rule_flags_json, checks_json${preview ? ', captions_json, body_html' : ''}${reel}
        FROM arion.content_agent_output
       WHERE tenant_id = @tenantId AND output_id = @id`);
  return r.recordset[0] || null;
}

/**
 * The public words of a draft as they will go out, for the checks and the
 * guardrails: the article's text (the owner's post-editor edit when there is
 * one) and every caption per channel. PURE.
 */
export function finalWords({ body, html = null, captions = null }) {
  const text = html ? articleText(html) : String(body || '');
  const caps = captions && typeof captions === 'object' ? Object.values(captions).filter(Boolean) : [];
  return caps.length ? `${text}\n${caps.join('\n')}` : text;
}

/**
 * Approve one draft.
 *
 * @param {object} p
 * @param {object} p.edits      { title?, body_markdown?, meta_description? }
 * @param {string} p.actor      the person, or "Approved in advance by …"
 * @param {boolean} p.inAdvance true only on the Automatic path
 * @param {Function} p.loadCheckCtx  async () => the Brief's check lists; only
 *        called when an escalated draft is approved with edits
 * @returns {Promise<{ output_id, review_status, content_type, job_key, was_edited }>}
 * @throws {DecisionRefused}
 */
export async function approveOutput(pool, {
  tenantId, outputId, edits = {}, note: noteIn = null, actor = null, inAdvance = false,
  loadCheckCtx = null, signal = recordSignal, learn = learnFromDecision,
  // The guardrail library (lib/team/guardrails.js), run on the final words
  // before the approval is written: a post, a carousel and a blog post are
  // public words. Approved in advance (Automatic) needs the Brief to be read;
  // a person's approval runs the platform rules when it cannot be.
  guard = guardBeforePublish, briefFor = seamBriefFor,
  // Test seam: is migration 103 on the database?
  previewReady = null,
  // The owner read the held WORDING (not a factual or safety rule) and approves it as written.
  approveAnyway = false,
}) {
  // Migration 103: the caption per channel and the owner's post-editor edit.
  const preview = await (previewReady || draftPreviewReady)(pool);
  const row = await readRow(pool, tenantId, outputId, preview);
  if (!row) throw new DecisionRefused(404, 'NOT_FOUND', "That draft isn't waiting for you any more.");
  const expected = row.review_status;
  if (expected !== 'pending' && expected !== 'escalated') {
    throw new DecisionRefused(409, 'ALREADY_REVIEWED', `That draft was already decided (${expected}).`);
  }
  const wantsPreviewFields = edits.body_html != null || edits.captions !== undefined;
  if (wantsPreviewFields && !preview) {
    throw new DecisionRefused(503, 'NOT_READY', "Saving this kind of change isn't switched on for your account yet. Nothing was approved.");
  }

  const changed = (a, b) => b != null && String(a || '').trim() !== String(b).trim();
  // The owner's saved edit (PATCH /output/:id) is the base the approval starts
  // from; the agent's draft (body_markdown) stays the "before" for learning.
  const finalBody = edits.body_markdown ?? row.body_markdown_final ?? row.body_markdown;
  const bodyChanged = changed(row.body_markdown, finalBody);
  const titleChanged = changed(row.title, edits.title);
  const metaChanged = changed(row.meta_description, edits.meta_description);
  let finalHtml = row.body_html || null;
  if (edits.body_html != null) {
    if (row.content_type !== 'blog_post') throw new DecisionRefused(400, 'BAD_REQUEST', 'Only a blog post is edited in the post editor.');
    finalHtml = cleanArticleHtml(edits.body_html);
    if (!finalHtml) throw new DecisionRefused(400, 'BAD_REQUEST', "The post can't be empty.");
  }
  const storedCaptions = parseCaptions(row.captions_json);
  let finalCaptions = storedCaptions;
  if (edits.captions !== undefined) {
    if (!isSocialType(row.content_type)) throw new DecisionRefused(400, 'BAD_REQUEST', 'Only a social post has a caption for each channel.');
    finalCaptions = cleanCaptions(edits.captions);
  }
  // The agent never writes body_html: any is the owner's edit in the post editor.
  const htmlChanged = !!finalHtml;
  const captionsChanged = JSON.stringify(finalCaptions || null) !== JSON.stringify(storedCaptions || null);
  const wasEdited = bodyChanged || titleChanged || metaChanged || htmlChanged || captionsChanged;
  const finalTitle = edits.title ?? row.title;
  const finalMeta = edits.meta_description ?? row.meta_description;
  // What the checks read: the words as they will go out.
  // A social post publishes its captions (and a reel's screens), not its working body text.
  const articleOnly = finalHtml ? articleText(finalHtml) : String(finalBody || '');
  const parts = publicParts({
    contentType: row.content_type, title: finalTitle, meta: finalMeta, body: finalBody, articleBody: articleOnly,
    captions: finalCaptions, screens: parseReel(row.reel_json)?.screens || null,
  });
  const finalText = parts.map((p) => p.content.body).join('\n');

  // An unfilled "[<name>: add your story here]" slot (lib/contentAgent/ownerVoice.js,
  // D-AI-INVENTED-FIRST-PERSON): only the person can write their own story, so
  // nothing is approved (by a person or in advance) while one is there.
  const slotIn = [finalTitle, finalMeta, finalText].map((t) => String(t || '')).find((t) => hasOwnerStorySlot(t));
  if (slotIn) {
    const slot = (OWNER_STORY_SLOT_RE.exec(slotIn) || [])[0] || ownerStorySlot(null);
    throw new DecisionRefused(409, 'OWNER_STORY_NEEDED', OWNER_VOICE_WORDS.refused(slot));
  }

  if (expected === 'escalated') {
    const held = heldWordsFromFlags(parseJson(row.decision_rule_flags_json, [])) || HELD_WORDS.held_subject;
    if (inAdvance) throw new DecisionRefused(409, 'ESCALATED', `This one waits for you: ${held}`);
    const heldFlags = parseJson(row.decision_rule_flags_json, []);
    // Words saved in the builder are already in the row, so "no change since the row was read" is not
    // "nothing changed": when every flag is one this approve re-runs, the re-run below decides.
    if (!wasEdited && !flagsRecheckable(heldFlags)) throw new DecisionRefused(409, 'ESCALATED', `Change the words first: ${held}`);
    if (typeof loadCheckCtx !== 'function') {
      throw new DecisionRefused(503, 'CHECKS_UNAVAILABLE', "I couldn't check your changes just now, so nothing was approved. Try again in a minute.");
    }
    const checkCtx = await loadCheckCtx();
    if (!checkCtx) {
      throw new DecisionRefused(503, 'BRIEF_UNREADABLE', "I couldn't read your business details to check your changes, so nothing was approved. Try again in a minute.");
    }
    // A draft written under an old job key reads as its role (deploy window, phase B deletes roleKeyOf here).
    const jobKey = roleKeyOf(row.job_key) || jobForContentType(row.content_type);
    const social = isSocialType(row.content_type);
    const fired = recheck(`${social ? '' : `${finalTitle || ''}\n${finalMeta || ''}\n`}${finalText || ''}`, {
      jobKey, checkCtx, names: checksToRerun(jobKey, row.checks_json),
    });
    if (fired) throw new DecisionRefused(409, 'CHECK_FIRED', fired);
  }

  // The guardrails read each public text on its own: the article (with its
  // title and summary) and each channel's caption go out separately, so one
  // "Happy Thanksgiving!" per caption is not a pile of exclamation marks
  // (Brandon's Thanksgiving post, 2 Nov 2026). The first text that fails holds it.
  let guarded = { ok: true };
  const failed = [];
  for (const part of parts) {
    const g = await guard({ tenantId, content: part.content, extra: { audience: 'public' }, requireBrief: !!inAdvance, briefFor });
    if (g.ok) continue;
    if (g.reason === 'brief_unreadable') { guarded = g; break; }
    failed.push({ part, g });
    guarded = g;
  }
  let overridden = false;
  if (failed.length) {
    const hits = failed.flatMap(({ part, g }) => (g.hits || []).map((h) => ({ ...h, where: part.where })));
    const words = failed.map(({ part, g }) => (g.hits?.length ? partWords(part.where, g.hits) : g.words)).join(' ');
    // The owner read the held wording and approves it as written: wording rules only, a person only, a social post only.
    if (approveAnyway && !inAdvance && isSocialType(row.content_type) && hits.length && onlyWording(hits)) {
      overridden = true;
      guarded = { ok: true };
    } else {
      guarded = { ok: false, reason: 'guardrail', words, hits };
    }
  }
  if (!guarded.ok) {
    if (guarded.reason === 'brief_unreadable') throw new DecisionRefused(503, 'BRIEF_UNREADABLE', guarded.words);
    throw Object.assign(new DecisionRefused(409, 'GUARDRAIL', guarded.words), { hits: guarded.hits, wording_only: onlyWording(guarded.hits) });
  }
  const note = overridden ? [noteIn, WORDING_OVERRIDE_NOTE].filter(Boolean).join(' ') : noteIn;

  const status = wasEdited ? 'edited' : 'approved';
  const upd = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('id', sql.UniqueIdentifier, outputId)
    .input('expected', sql.NVarChar(20), expected)
    .input('finalBody', sql.NVarChar(sql.MAX), finalBody)
    .input('title', sql.NVarChar(500), finalTitle)
    .input('meta', sql.NVarChar(500), finalMeta)
    .input('status', sql.NVarChar(20), status)
    .input('note', sql.NVarChar(sql.MAX), note)
    .input('by', sql.NVarChar(256), actor)
    .input('inAdvance', sql.Bit, inAdvance ? 1 : 0)
    .input('html', sql.NVarChar(sql.MAX), finalHtml)
    .input('cap', sql.NVarChar(sql.MAX), finalCaptions ? JSON.stringify(finalCaptions) : null)
    .query(`
      UPDATE arion.content_agent_output
         SET body_markdown_final = @finalBody, title = @title, meta_description = @meta,
             review_status = @status, review_note = @note, reviewed_by = @by,
             approved_at = SYSDATETIMEOFFSET(), approved_in_advance = @inAdvance${preview ? `,
             body_html = @html, captions_json = @cap` : ''}
       WHERE tenant_id = @tenantId AND output_id = @id AND review_status = @expected;
      SELECT @@ROWCOUNT AS affected;`);
  if (Number(upd.recordset?.[0]?.affected) !== 1) {
    throw new DecisionRefused(409, 'RACE', 'That draft was decided somewhere else just now, so nothing changed.');
  }

  // Who wrote the words that go out (LUMEN migration 342): the approved final beside the model's draft, and
  // whether the person changed anything first (the same call the status above makes). Never throws.
  await recordApprovedFinal(pool, {
    tenantId, kind: `agent_${row.content_type}`, humanEdited: wasEdited, approvedBy: actor,
    text: campaignWords(finalTitle, finalHtml ? articleText(finalHtml) : finalBody),
    refTable: 'arion.content_agent_output', refId: outputId, matchByText: false, noDraft: 'skip',
  });

  // The learning loop: a person's reading only. An approval in advance read nothing.
  if (!inAdvance) {
    if (wasEdited) {
      const fields = [
        // The post as it goes out: its text from the post editor when edited there.
        ['body', row.body_markdown, finalHtml ? articleText(finalHtml) : finalBody, bodyChanged || htmlChanged],
        ['title', row.title, edits.title, titleChanged],
        ['meta_description', row.meta_description, edits.meta_description, metaChanged],
        ['caption', JSON.stringify(storedCaptions || {}), JSON.stringify(finalCaptions || {}), captionsChanged],
      ];
      for (const [name, before, after, didChange] of fields) {
        if (!didChange) continue;
        await signal(pool, {
          tenantId, outputId, signalKind: SIGNAL_KIND.EDITED, fieldName: name,
          beforeText: before, afterText: after, reviewerNote: note,
        });
      }
    } else {
      await signal(pool, { tenantId, outputId, signalKind: SIGNAL_KIND.APPROVED_AS_IS, reviewerNote: note });
    }
    // IDA voice phase 2: the style, picture type and design this draft picked move with the owner's decision.
    await learn(pool, { tenantId, outputId, outcome: wasEdited ? 'edited' : 'approved' });
  }

  return {
    output_id: outputId, review_status: status, content_type: row.content_type,
    job_key: roleKeyOf(row.job_key) || jobForContentType(row.content_type), was_edited: wasEdited,
  };
}

/** Skip (reject) one draft. The reason is optional; the signal is recorded either way. */
export async function rejectOutput(pool, { tenantId, outputId, reason = null, actor = null, signal = recordSignal, learn = learnFromDecision }) {
  const why = reason && String(reason).trim() ? String(reason).trim() : null;
  const upd = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('id', sql.UniqueIdentifier, outputId)
    .input('reason', sql.NVarChar(sql.MAX), why)
    .input('by', sql.NVarChar(256), actor)
    .query(`
      UPDATE arion.content_agent_output
         SET review_status = 'rejected', review_note = @reason,
             reviewed_by = @by, approved_at = NULL
       WHERE tenant_id = @tenantId AND output_id = @id
         AND review_status IN ('pending','escalated');
      SELECT @@ROWCOUNT AS affected;`);
  if (Number(upd.recordset?.[0]?.affected) !== 1) {
    throw new DecisionRefused(404, 'NOT_FOUND', "That draft isn't waiting for you any more.");
  }
  await signal(pool, { tenantId, outputId, signalKind: SIGNAL_KIND.REJECTED, reviewerNote: why });
  await learn(pool, { tenantId, outputId, outcome: 'rejected' });
  return { output_id: outputId, review_status: 'rejected' };
}

/**
 * Put an approved blog post on the website. Never reports success it did not
 * have: a refusal throws PublishRefused; a website failure returns ok:false
 * with the alert, and the row stays approved-not-published (F5).
 */
export async function publishOutput(pool, { tenantId, outputId, status = 'publish', publishAt = null, publish = publishApproved, inAdvance = false }) {
  return publish({ pool, tenantId, outputId, status, publishAt, inAdvance });
}

export { PublishRefused };
export default { DecisionRefused, heldWordsFromFlags, recheck, checksToRerun, markHeldReason, approveOutput, rejectOutput, publishOutput };
