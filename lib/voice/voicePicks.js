// lib/voice/voicePicks.js — what a draft was written and drawn in, and what the owner's decision teaches
// (IDA voice phase 2, 10 Dec 2026).
//
// Brandon, 10 Dec 2026, after IA's own visual round: "I don't really want to get pigeon holed into a style". So the
// ranking sets weights, never one look: each draft picks its text style, picture type and design by weight
// (voiceBlock.pickStyle / visualPickOf), a share of drafts tries one outside the top two ("Trying something new"), and
// what the owner does with the draft moves the weights:
//   approved as written +3, approved after edits +1, sent back -3 (voiceBlock.learnedAfter, capped, per run).
//
// Where it lives:
//   arion.content_agent_output.voice_pick_json  (ARION migration 187) the pick, written right after the draft is saved
//   lumen.voice_calibration.learned_json       (LUMEN migration 376) the moves; ONLY this file writes it (LUMEN never
//                                              does), so the owner's rankings and the learned moves never overwrite
//                                              each other.
// Both are read only when their column is on the database; a missing column is a quiet no-op, never a failed draft
// or a failed approval. An approval in advance (Automatic) teaches nothing, like every other signal (decisions.js).
import sql from 'mssql';
import { learnedAfter, TRYING_NEW } from './voiceBlock.js';

const parse = (v) => { try { return v ? JSON.parse(v) : null; } catch { return null; } };
const part = (p) => (p && p.key ? { channel: p.channel, key: p.key, name: String(p.name || '').slice(0, 80), exploring: !!p.exploring } : null);

/**
 * One draft's pick as stored: the run it came from, the text style and the look (each with its channel and whether it
 * is a try). null when nothing was picked. PURE.
 */
export function pickOf({ runId = null, style = null, look = null } = {}) {
  const text = part(style);
  const picture = part(look?.picture);
  const design = part(look?.design);
  if (!text && !picture && !design) return null;
  return { v: 1, runId: runId || null, text, picture, design, exploring: !!(text?.exploring || picture?.exploring || design?.exploring) };
}

/** The words on a draft that tries something new ("Trying something new: a Bold poster design"); null otherwise. PURE. */
export function tryingNewWords(pick) {
  const p = typeof pick === 'string' ? parse(pick) : pick;
  if (!p || !p.exploring) return null;
  const what = [];
  if (p.text?.exploring) what.push(`the ${p.text.name} style`);
  if (p.design?.exploring) what.push(`a ${p.design.name} design`);
  if (p.picture?.exploring) what.push(`a ${p.picture.name} picture`);
  return `${TRYING_NEW}${what.length ? `: ${what.join(' and ')}` : ''}. Approve it, edit it or send it back and IDA learns from it.`;
}

let _ready = new WeakMap();
/** Is the column on the database? Asked once per pool and column. */
export async function columnReady(pool, table, column) {
  if (!pool || typeof pool.request !== 'function') return false;
  const k = `${table}.${column}`;
  if (!_ready.has(pool)) _ready.set(pool, new Map());
  const seen = _ready.get(pool);
  if (seen.has(k)) return seen.get(k);
  let ok = false;
  try {
    const r = await pool.request().input('t', sql.NVarChar(200), table).input('c', sql.NVarChar(200), column)
      .query('SELECT COL_LENGTH(@t, @c) AS n');
    ok = r.recordset?.[0]?.n != null;
  } catch {
    // A failed check (a dropped connection) is not an answer: asked again next time (Gate E 12 Dec 2026).
    return false;
  }
  // "Not there" is asked again later too, so a migration applied while the server runs is picked up; "there" is kept.
  if (ok) seen.set(k, ok);
  return ok;
}
export function _resetReady() { _ready = new WeakMap(); }

/** Write a draft's pick next to it. Never throws. */
export async function recordVoicePick(pool, { tenantId, outputId, pick }) {
  if (!pool || !outputId || !pick) return false;
  try {
    if (!(await columnReady(pool, 'arion.content_agent_output', 'voice_pick_json'))) return false;
    await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('id', sql.UniqueIdentifier, outputId)
      .input('p', sql.NVarChar(sql.MAX), JSON.stringify(pick))
      .query('UPDATE arion.content_agent_output SET voice_pick_json = @p WHERE tenant_id = @tenantId AND output_id = @id');
    return true;
  } catch (err) {
    console.warn(`[voice-picks] ${tenantId}/${outputId}: pick not saved: ${err?.message}`);
    return false;
  }
}

/**
 * The moves one decision makes on the learned weights (PURE): one per picked part, only when the pick came from the
 * run the business is on now (a re-run starts again).
 * @param {object|null} learned  the stored learned_json
 * @param {object} pick
 * @param {string} runId  the calibration's run now
 * @param {'approved'|'edited'|'rejected'} outcome
 */
export function learnedFromDecision(learned, pick, runId, outcome) {
  if (!pick || !runId || pick.runId !== runId) return null;
  let next = learned && learned.runId === runId ? learned : { runId };
  let moved = false;
  for (const p of [pick.text, pick.picture, pick.design]) {
    if (!p || !p.key || !p.channel) continue;
    next = learnedAfter(next, { runId, channel: p.channel, key: p.key, outcome });
    moved = true;
  }
  return moved ? next : null;
}

/**
 * What the owner did with a draft, taught to the weights. Never throws; a decision always stands without it.
 * @returns {Promise<boolean>} whether anything moved
 */
export async function learnFromDecision(pool, { tenantId, outputId, outcome }) {
  if (!pool || !tenantId || !outputId || !outcome) return false;
  try {
    if (!(await columnReady(pool, 'arion.content_agent_output', 'voice_pick_json'))) return false;
    if (!(await columnReady(pool, 'lumen.voice_calibration', 'learned_json'))) return false;
    const r = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('id', sql.UniqueIdentifier, outputId)
      .query('SELECT voice_pick_json FROM arion.content_agent_output WHERE tenant_id = @tenantId AND output_id = @id');
    const pick = parse(r.recordset?.[0]?.voice_pick_json);
    if (!pick) return false;
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      const row = await new sql.Request(tx).input('t', sql.NVarChar(100), String(tenantId).toLowerCase()).query(`
        SELECT state_json, learned_json FROM lumen.voice_calibration WITH (UPDLOCK, HOLDLOCK)
         WHERE TRY_CONVERT(UNIQUEIDENTIFIER, tenant_id) = TRY_CONVERT(UNIQUEIDENTIFIER, @t) OR tenant_id = @t`);
      const cur = row.recordset?.[0];
      const runId = parse(cur?.state_json)?.runId || null;
      const next = cur ? learnedFromDecision(parse(cur.learned_json), pick, runId, outcome) : null;
      if (!next) { await tx.rollback(); return false; }
      await new sql.Request(tx)
        .input('t', sql.NVarChar(100), String(tenantId).toLowerCase())
        .input('l', sql.NVarChar(sql.MAX), JSON.stringify(next))
        .query(`UPDATE lumen.voice_calibration SET learned_json = @l
                 WHERE TRY_CONVERT(UNIQUEIDENTIFIER, tenant_id) = TRY_CONVERT(UNIQUEIDENTIFIER, @t) OR tenant_id = @t`);
      await tx.commit();
      return true;
    } catch (err) {
      try { await tx.rollback(); } catch { /* already ended */ }
      throw err;
    }
  } catch (err) {
    console.warn(`[voice-picks] ${tenantId}/${outputId}: not learned: ${err?.message}`);
    return false;
  }
}
