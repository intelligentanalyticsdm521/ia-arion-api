// lib/socialPlan/reelStore.js - where a social draft's reel and picture made by
// code are kept (IDA runs your social media, approved 16 Nov 2026; migration
// 175_social_reel_and_visual.sql):
//
//   arion.content_agent_output
//     reel_json    { screens: [string] } the words of each screen IDA wrote
//     video_uri    the reel's MP4 (Canvas Studio's own renderer, by code)
//     visual_by    'canvas' (Canvas Studio template + brand kit, no IDA usage)
//                  | 'ai' (an AI picture, only when the plan says yes)
//     visual_note  a plain sentence when the reel or picture could not be made
//
// Every read and write is guarded on the migration (written, NOT applied): a
// database without it keeps today's behavior and nothing here throws.
import sql from 'mssql';

let _ready = null;
/** Is migration 175 on this database? Remembered once true. */
export async function reelReady(pool) {
  if (_ready === true) return true;
  try {
    const r = await pool.request().query(`SELECT CASE WHEN COL_LENGTH('arion.content_agent_output', 'reel_json') IS NOT NULL
      AND COL_LENGTH('arion.content_agent_output', 'video_uri') IS NOT NULL
      AND COL_LENGTH('arion.content_agent_output', 'visual_by') IS NOT NULL
      AND COL_LENGTH('arion.content_agent_output', 'visual_note') IS NOT NULL THEN 1 ELSE 0 END AS ready`);
    _ready = Number(r.recordset?.[0]?.ready) === 1;
  } catch { _ready = false; }
  return _ready;
}
/** Tests. */
export function _setReelReady(v) { _ready = v; }

/** reel_json as { screens }, or null. PURE. */
export function parseReel(json) {
  if (!json) return null;
  try {
    const v = typeof json === 'string' ? JSON.parse(json) : json;
    const screens = Array.isArray(v?.screens) ? v.screens.map((s) => String(s || '').trim()).filter(Boolean) : [];
    return screens.length ? { screens } : null;
  } catch { return null; }
}

/** Keep a reel's screens. false when the migration is not there. */
export async function saveReelScreens(pool, { tenantId, outputId, screens }) {
  if (!(await reelReady(pool))) return false;
  await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('o', sql.UniqueIdentifier, outputId)
    .input('r', sql.NVarChar(sql.MAX), JSON.stringify({ screens }))
    .query('UPDATE arion.content_agent_output SET reel_json = @r WHERE tenant_id = @t AND output_id = @o');
  return true;
}

/** Record what made the visual (and the reel's address, or why none). false when the migration is not there. */
export async function recordVisual(pool, { tenantId, outputId, by = null, videoUri = undefined, note = null }) {
  if (!(await reelReady(pool))) return false;
  const req = pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('o', sql.UniqueIdentifier, outputId)
    .input('by', sql.NVarChar(20), by)
    .input('note', sql.NVarChar(400), note ? String(note).slice(0, 400) : null);
  if (videoUri !== undefined) req.input('v', sql.NVarChar(1000), videoUri);
  await req.query(`UPDATE arion.content_agent_output SET visual_by = @by, visual_note = @note${videoUri !== undefined ? ', video_uri = @v' : ''}
                    WHERE tenant_id = @t AND output_id = @o`);
  return true;
}

/** The extra columns a read of drafts may name (none before migration 175). */
export async function reelColumns(pool, alias = '') {
  const a = alias ? `${alias}.` : '';
  return (await reelReady(pool)) ? `, ${a}reel_json, ${a}video_uri, ${a}visual_by, ${a}visual_note` : '';
}

export default { reelReady, parseReel, saveReelScreens, recordVisual, reelColumns };
