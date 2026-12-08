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

export default { draftOfRow, recheckHeld };
