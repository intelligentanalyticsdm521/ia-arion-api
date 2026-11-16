// lib/socialPlan/weekStore.js - the week's social drafts read and decided (IDA
// runs your social media, approved 16 Nov 2026, questions 4, 7, 8, 10, 11).
//
//   readWeek       the month plan's Social Media rows in one week with their drafts
//                  (Social Hub > Drafts; Ask IDA > Needs you; Home)
//   approveDrafts  "Approve the week" / one Approve: the SAME approval and hand-off
//                  as Needs you's Approve (lib/contentAgent/decisions.js approveOutput,
//                  lib/contentAgent/socialHandoff.js handoffSocial): each goes out at
//                  its planned time, on its planned accounts
//   skipDraft      "Skip": the same as Needs you's Skip (rejectOutput)
//   weekUsage      the week's IDA Advanced use: this business's own recent social
//                  drafts' usage times the week's count (an estimate before), as a
//                  share of this month (never units on a screen)
//
// Every statement names tenant_id = @t: one business, never another's.

import sql from 'mssql';
import { localToUtc } from '../businessTimeZone.js';
import { draftView, addDays } from './week.js';
import { reelColumns } from './reelStore.js';
import { imagePath, videoPath } from '../contentPlan/imageLink.js';

const ITEM_COLS = `i.item_id, i.planned_at, i.content_type AS item_type, i.label, i.topic, i.brief, i.channels_json, i.owner_input, i.status, i.output_id`;

/** The week's rows, oldest first, with each draft as the card shows it. */
export async function readWeek(pool, { tenantId, week, tz, env = process.env }) {
  const from = localToUtc(tz, week.start, '00:00');
  const to = localToUtc(tz, addDays(week.end, 1), '00:00');
  const extra = await reelColumns(pool, 'o');
  const r = await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('from', sql.DateTimeOffset, new Date(from))
    .input('to', sql.DateTimeOffset, new Date(to))
    .query(`SELECT ${ITEM_COLS}, o.content_type, o.title, o.body_markdown, o.body_markdown_final, o.review_status,
                   o.scheduled_social_post_id, o.featured_image_uri, o.handoff_error_plain,
                   CASE WHEN COL_LENGTH('arion.content_agent_output','captions_json') IS NOT NULL THEN o.captions_json END AS captions_json${extra}
              FROM arion.content_plan_item i
              LEFT JOIN arion.content_agent_output o ON o.tenant_id = i.tenant_id AND o.output_id = i.output_id
             WHERE i.tenant_id = @t AND i.role_key = N'arion.social' AND i.status <> 'removed'
               AND i.planned_at >= @from AND i.planned_at < @to
             ORDER BY i.planned_at ASC, i.created_at ASC`);
  return (r.recordset || []).map((row) => {
    const merged = { ...row, content_type: row.content_type || row.item_type };
    const id = row.output_id ? String(row.output_id) : null;
    return draftView(merged, tz, {
      imageUrl: id && row.featured_image_uri ? imagePath(id, true, env) : null,
      videoUrl: id && row.video_uri ? videoPath(id, true, env) : null,
    });
  });
}

/** The drafts the owner may still decide in a week. PURE. */
export function waitingOf(drafts) {
  return drafts.filter((d) => d.status === 'waiting' && d.output_id && !d.yours);
}

/**
 * Approve drafts (one, or the whole week): the same approval and hand-off as Needs you.
 * @returns {Promise<{ approved: string[], failed: Array<{ output_id, words }> }>}
 */
export async function approveDrafts(pool, { tenantId, outputIds, actor, deps = {} }) {
  const decisions = deps.decisions || await import('../contentAgent/decisions.js');
  const handoffSocial = deps.handoffSocial || (await import('../contentAgent/socialHandoff.js')).handoffSocial;
  const itemForOutput = deps.itemForOutput || (await import('../contentPlan/store.js')).itemForOutput;
  const { plannedSocialTime, plannedChannels } = deps.planned || await import('../../routes/arion/contentAgent.js');
  const approved = [];
  const failed = [];
  for (const id of outputIds) {
    try {
      const item = await itemForOutput(pool, tenantId, id);
      if (!item) { failed.push({ output_id: id, words: "That draft isn't on your plan, so approve it in Needs you with a time." }); continue; }
      await decisions.approveOutput(pool, { tenantId, outputId: id, edits: {}, note: null, actor });
      const sent = await handoffSocial(pool, {
        tenantId, outputId: id, scheduledFor: plannedSocialTime(item.planned_at), approvedBy: actor,
        channels: plannedChannels(item.channels_json),
      });
      if (sent?.ok) approved.push(id); else failed.push({ output_id: id, words: sent?.words || 'It was approved but not scheduled. Press Try again in Needs you.' });
    } catch (err) {
      failed.push({ output_id: id, words: err?.name === 'DecisionRefused' ? err.message : 'It could not be approved just now. Nothing changed for it.' });
    }
  }
  return { approved, failed };
}

/** Skip one draft (Needs you's Skip). */
export async function skipDraft(pool, { tenantId, outputId, actor, reason = null, deps = {} }) {
  const decisions = deps.decisions || await import('../contentAgent/decisions.js');
  return decisions.rejectOutput(pool, { tenantId, outputId, reason, actor });
}

/**
 * The average usage of this business's recent social drafts (credits charged by the
 * metered writer, ARION's own audit), or null when it has none to go on.
 */
export async function averageDraftCredits(pool, { tenantId, deps = {} }) {
  if (deps.averageDraftCredits) return deps.averageDraftCredits(pool, { tenantId });
  try {
    const r = await pool.request()
      .input('t', sql.UniqueIdentifier, tenantId)
      .query(`SELECT AVG(CAST(credits_charged AS FLOAT)) AS avg_credits, COUNT(*) AS n FROM (
                SELECT TOP (20) credits_charged FROM argus.ai_call_audit
                 WHERE tenant_id = @t AND action_type = N'arion.social_copy' AND credits_charged > 0
                 ORDER BY created_at DESC) x`);
    const row = r.recordset?.[0];
    return row && Number(row.n) > 0 && Number.isFinite(Number(row.avg_credits)) ? Number(row.avg_credits) : null;
  } catch { return null; }
}

/** The week's share of the month (percent, 2 places), or null. PURE. */
export function shareOfMonth(credits, creditsMonth) {
  const month = Number(creditsMonth);
  if (!Number.isFinite(month) || month <= 0 || credits == null || !Number.isFinite(Number(credits))) return null;
  return Math.round((Number(credits) / month) * 10000) / 100;
}

export default { readWeek, waitingOf, approveDrafts, skipDraft, averageDraftCredits, shareOfMonth };
