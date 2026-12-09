// lib/contentAgent/heldRecheck.js - a held draft is checked again against the words it has NOW
// (8 Dec 2026, Brandon: "I tried to fix it myself and re-word it and it wouldn't take the fix").
//
// A draft is held ('escalated') by checks run when it was written, on the words as they were then.
// When the owner changes the words in the builder (saved, not yet approved), or when the rules
// themselves were corrected, the hold is stale. This runs the same checks on the published words
// as they stand and either clears the hold (the draft goes back to waiting for a plain Approve) or
// rewrites the hold to name exactly the sentences that still fail. It never approves anything,
// never touches a draft held for a reason it cannot re-run (a founder's rule, a missing keyword,
// a story slot), and never throws.

import sql from 'mssql';
import { findProblems, problemFlags } from './publicWords.js';
import { checksToRerun } from './decisions.js';
import { checkContext, serviceNames, jobForContentType } from '../jobChecks.js';
import { parseCaptions } from './chatDraft.js';
import { parseReel } from '../socialPlan/reelStore.js';
import { articleText } from '../websiteBuilder/postComposer.js';
import { roleKeyOf } from '../team/roles.js';
import { checkQuality, QUALITY_FAIL } from './guardrails.js';
import { holdFlagsOf } from './ownerNotes.js';

const OWN = /^(guardrail:|check:|regulated_advice$|claims_unshipped_feature$)/;
const ESCALATION = /^(regulated_advice|claims_unshipped_feature)$/;

/** The draft's published words as the checks read them. PURE over the row. */
export function draftOfRow(row) {
  const social = /^social_/.test(String(row.content_type || ''));
  const caps = parseCaptions(row.captions_json) || {};
  const html = row.body_html && String(row.body_html).trim() ? articleText(row.body_html) : null;
  return {
    title: row.title, meta_description: row.meta_description,
    body_markdown: html ?? row.body_markdown_final ?? row.body_markdown ?? '',
    ...(social ? { caption_facebook: caps.facebook, caption_instagram: caps.instagram, caption_linkedin: caps.linkedin, screens: parseReel(row.reel_json)?.screens || null } : {}),
  };
}

/**
 * @returns {Promise<{ changed: boolean, cleared?: boolean, flags?: object[] }>}
 */
export async function recheckHeld(pool, { tenantId, row, brief }) {
  try {
    if (!row || row.review_status !== 'escalated' || row.approved_at || row.published_at || !brief) return { changed: false };
    let flags = [];
    try { flags = JSON.parse(row.decision_rule_flags_json || '[]'); } catch { flags = []; }
    if (!Array.isArray(flags) || !flags.length || !flags.every((f) => OWN.test(String(f?.rule || '')))) return { changed: false };

    const jobKey = roleKeyOf(row.job_key) || jobForContentType(row.content_type);
    const ctx = checkContext(brief, { shippedFeatures: serviceNames(brief) });
    const hasCheck = flags.some((f) => String(f.rule).startsWith('check:'));
    const problems = findProblems(draftOfRow(row), {
      contentType: row.content_type, brief,
      checkNames: hasCheck ? checksToRerun(jobKey, row.checks_json) : [], checkCtx: ctx,
      escalationCtx: flags.some((f) => ESCALATION.test(String(f.rule)))
        ? { protectedClientNames: ctx.namesNeverMention || [], approvedClientNames: ctx.namesYouMayMention || [], competitorNames: ctx.competitors || [], shippedFeatures: ctx.shippedFeatures || [] }
        : null,
    });

    const req = pool.request()
      .input('t', sql.UniqueIdentifier, tenantId)
      .input('o', sql.UniqueIdentifier, row.output_id);
    if (!problems.length) {
      const upd = await req.query(`UPDATE arion.content_agent_output
           SET review_status = 'pending', decision_rule_flags_json = '[]', held_reason = 'send_me_first'
         WHERE tenant_id = @t AND output_id = @o AND review_status = 'escalated' AND approved_at IS NULL AND published_at IS NULL;
        SELECT @@ROWCOUNT AS affected;`);
      return Number(upd.recordset?.[0]?.affected) === 1 ? { changed: true, cleared: true, flags: [] } : { changed: false };
    }
    const next = problemFlags(problems);
    const json = JSON.stringify(next);
    if (json === String(row.decision_rule_flags_json || '')) return { changed: false };
    await req.input('f', sql.NVarChar(sql.MAX), json).query(`UPDATE arion.content_agent_output SET decision_rule_flags_json = @f
         WHERE tenant_id = @t AND output_id = @o AND review_status = 'escalated' AND approved_at IS NULL AND published_at IS NULL`);
    return { changed: true, cleared: false, flags: next };
  } catch (err) {
    console.warn(`[held-recheck] ${row?.output_id}: ${err?.message}`);
    return { changed: false };
  }
}

/**
 * A draft waiting for its owner with NO hold is checked against the same rules before it is shown (9 Dec 2026, Codex r7
 * agent-suggestions: a social post written on 19 Oct, before the writer checked its own words, still offered a "free
 * spring yard check" that is not in the business's allowed offers, and nothing on it said so). The writer already
 * rewrites such a sentence before it saves (drafting.js fixDraft); a draft saved before that, or under rules since
 * corrected, is held here with the exact sentence named, so Approve says why it will not go, and the owner is never
 * shown an offer, price or claim the business has not allowed as if it were fine. It never approves, never touches a
 * draft that is approved, published, scheduled or already held, and never throws.
 * @returns {Promise<{ changed: boolean, flags?: object[] }>}
 */
export async function recheckPending(pool, { tenantId, row, brief }) {
  try {
    if (!row || row.review_status !== 'pending' || row.approved_at || row.published_at || row.scheduled_social_post_id || !brief) return { changed: false };
    const jobKey = roleKeyOf(row.job_key) || jobForContentType(row.content_type);
    const ctx = checkContext(brief, { shippedFeatures: serviceNames(brief) });
    const problems = findProblems(draftOfRow(row), {
      contentType: row.content_type, brief,
      checkNames: checksToRerun(jobKey, row.checks_json), checkCtx: ctx,
    });
    if (!problems.length) return { changed: false };
    const next = problemFlags(problems);
    const upd = await pool.request()
      .input('t', sql.UniqueIdentifier, tenantId)
      .input('o', sql.UniqueIdentifier, row.output_id)
      .input('f', sql.NVarChar(sql.MAX), JSON.stringify(next))
      .query(`UPDATE arion.content_agent_output
           SET review_status = 'escalated', decision_rule_flags_json = @f, held_reason = NULL
         WHERE tenant_id = @t AND output_id = @o AND review_status = 'pending' AND approved_at IS NULL AND published_at IS NULL;
        SELECT @@ROWCOUNT AS affected;`);
    return Number(upd.recordset?.[0]?.affected) === 1 ? { changed: true, flags: next } : { changed: false };
  } catch (err) {
    console.warn(`[held-recheck] pending ${row?.output_id}: ${err?.message}`);
    return { changed: false };
  }
}

const QUALITY_RULES = new Set(Object.values(QUALITY_FAIL));

/**
 * A draft held by its OWN quality check (pending, held_reason 'quality') is checked again on the words it has now, so an owner who
 * adds the missing paragraph or takes out the filler phrase and saves sees the hold clear (agent output r4, 9 Dec 2026, Codex r10
 * edit-clears-hold: nothing said saving would). Only the checks it can run again: a hold whose flags include anything else (the
 * owner's own story slot, say) is left as it is. It clears to waiting for a plain Approve, or names what still fails. Never
 * approves anything and never throws.
 * @returns {Promise<{ changed: boolean, cleared?: boolean, flags?: object[] }>}
 */
export async function recheckQuality(pool, { tenantId, row }) {
  try {
    if (!row || row.review_status !== 'pending' || row.held_reason !== 'quality' || row.approved_at || row.published_at || row.scheduled_social_post_id) return { changed: false };
    let all = [];
    try { all = JSON.parse(row.decision_rule_flags_json || '[]'); } catch { all = []; }
    if (!Array.isArray(all)) return { changed: false };
    const holds = holdFlagsOf(all);
    if (!holds.length || !holds.every((f) => QUALITY_RULES.has(String(f?.rule || '')))) return { changed: false };
    const notes = all.filter((f) => !holds.includes(f));
    const q = checkQuality(draftOfRow(row).body_markdown, { contentType: row.content_type });
    const nextHolds = q.failures.map((f) => ({ rule: f.rule, detail: f.detail, evidence: f.evidence ?? null }));
    const json = JSON.stringify([...nextHolds, ...notes]);
    if (json === String(row.decision_rule_flags_json || '')) return { changed: false };
    const req = pool.request()
      .input('t', sql.UniqueIdentifier, tenantId)
      .input('o', sql.UniqueIdentifier, row.output_id)
      .input('f', sql.NVarChar(sql.MAX), json);
    const cleared = nextHolds.length === 0;
    const upd = await req.query(`UPDATE arion.content_agent_output
         SET decision_rule_flags_json = @f${cleared ? ", held_reason = 'send_me_first'" : ''}
       WHERE tenant_id = @t AND output_id = @o AND review_status = 'pending' AND held_reason = 'quality' AND approved_at IS NULL AND published_at IS NULL;
      SELECT @@ROWCOUNT AS affected;`);
    return Number(upd.recordset?.[0]?.affected) === 1 ? { changed: true, cleared, flags: [...nextHolds, ...notes] } : { changed: false };
  } catch (err) {
    console.warn(`[held-recheck] quality ${row?.output_id}: ${err?.message}`);
    return { changed: false };
  }
}

export default { draftOfRow, recheckHeld, recheckPending, recheckQuality };
