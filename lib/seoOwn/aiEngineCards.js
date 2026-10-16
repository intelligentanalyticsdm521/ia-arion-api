// lib/seoOwn/aiEngineCards.js — the AI engine cards on SEO > Overview, read
// from OUR tables (arion.seo_prompt, arion.seo_ai_answer; migration 079).
//
// The defect (scope section 6, item 6): every AI card was a permanent
// placeholder ("stats coming soon", placeholder: true, zero visibility), built
// from SE Ranking's engine list with no numbers behind it. Now each card is
// one of our five AI engines (lib/seoOwn/engines.js) and says what our tables
// hold for it: how many answers were checked in the range, how many named the
// business, how many linked to it, and our visibility score. A card with no
// answers says so (checked: false); it never shows a made-up zero or a
// "coming soon".

import sql from 'mssql';
import { AI_ENGINES, aiEngineGate } from './engines.js';

const ymd = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : (d ? String(d).slice(0, 10) : null));
const pct = (n, d) => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);
const num = (v) => (v == null ? null : Number(v));

function period(row, prefix) {
  const answers = Number(row?.[`${prefix}_answers`] || 0);
  const mentions = Number(row?.[`${prefix}_mentions`] || 0);
  const linked = Number(row?.[`${prefix}_linked`] || 0);
  const vis = num(row?.[`${prefix}_visibility`]);
  const pos = num(row?.[`${prefix}_position`]);
  return {
    answers,
    mentions,
    linked,
    mentionRate: pct(mentions, answers),
    visibility: answers > 0 && vis != null ? Math.round(vis * 10) / 10 : null,
    avgPosition: answers > 0 && pos != null ? Math.round(pos * 10) / 10 : null,
  };
}

/** One card per AI engine, from the per-engine aggregate rows. Pure; exported for tests. */
export function buildAiEngineCards(rows, { rung, activePrompts = 0 } = {}) {
  const byEngine = new Map((rows || []).map((r) => [String(r.engine), r]));
  return AI_ENGINES.map((e) => {
    const row = byEngine.get(e.key) || null;
    const current = period(row, 'cur');
    const prior = period(row, 'pri');
    const lastCheckedFor = ymd(row?.last_checked_for);
    return {
      engineId: e.key,
      type: e.key,
      name: e.label,
      label: e.label,
      longLabel: e.label,
      device: 'ai',
      gate: aiEngineGate(rung, e.key),
      checked: !!lastCheckedFor,
      lastCheckedFor,
      prompts: activePrompts,
      current,
      prior,
      mentionsDelta: row ? current.mentions - prior.mentions : null,
      source: 'ours',
    };
  });
}

/**
 * The five AI engine cards for one site over a range.
 * @param {object} pool
 * @param {{ siteId: string, rung: string|null, range: { current: {start,end}, prior: {start,end} } }} args
 */
export async function readAiEngineCards(pool, { siteId, rung, range }) {
  const r = await pool.request()
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('cs', sql.Date, range.current.start)
    .input('ce', sql.Date, range.current.end)
    .input('ps', sql.Date, range.prior.start)
    .input('pe', sql.Date, range.prior.end)
    .query(`
      SELECT a.engine,
             cur_answers    = SUM(CASE WHEN a.checked_for BETWEEN @cs AND @ce THEN 1 ELSE 0 END),
             cur_mentions   = SUM(CASE WHEN a.checked_for BETWEEN @cs AND @ce AND a.brand_mentioned = 1 THEN 1 ELSE 0 END),
             cur_linked     = SUM(CASE WHEN a.checked_for BETWEEN @cs AND @ce AND a.brand_linked = 1 THEN 1 ELSE 0 END),
             cur_visibility = AVG(CASE WHEN a.checked_for BETWEEN @cs AND @ce THEN CAST(a.visibility_score AS float) END),
             cur_position   = AVG(CASE WHEN a.checked_for BETWEEN @cs AND @ce THEN CAST(a.brand_position AS float) END),
             pri_answers    = SUM(CASE WHEN a.checked_for BETWEEN @ps AND @pe THEN 1 ELSE 0 END),
             pri_mentions   = SUM(CASE WHEN a.checked_for BETWEEN @ps AND @pe AND a.brand_mentioned = 1 THEN 1 ELSE 0 END),
             pri_linked     = SUM(CASE WHEN a.checked_for BETWEEN @ps AND @pe AND a.brand_linked = 1 THEN 1 ELSE 0 END),
             pri_visibility = AVG(CASE WHEN a.checked_for BETWEEN @ps AND @pe THEN CAST(a.visibility_score AS float) END),
             pri_position   = AVG(CASE WHEN a.checked_for BETWEEN @ps AND @pe THEN CAST(a.brand_position AS float) END),
             last_checked_for = MAX(a.checked_for)
        FROM arion.seo_ai_answer a
       WHERE a.site_id = @siteId
       GROUP BY a.engine;
      SELECT active_prompts = COUNT(*) FROM arion.seo_prompt WHERE site_id = @siteId AND status = N'active';`);
  const sets = r.recordsets || [r.recordset || []];
  const rows = sets[0] || [];
  const activePrompts = Number(sets[1]?.[0]?.active_prompts || 0);
  return buildAiEngineCards(rows, { rung, activePrompts });
}
