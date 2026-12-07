// lib/socialPlan/styleStore.js - a business's social post style, kept (migration 184: arion.social_style).
//
// One row a business: 'infographic' or 'tldr'. No row, or no table yet, is "no setting": the business gets the
// default (lib/socialPlan/infographic.js styleOf: its plan's own words, then this row, then infographic).
// NEVER THROWS on a read: a style that cannot be read is no setting, never a failed plan or draft.

import sql from 'mssql';
import { STYLES, STYLE_WORDS, STYLE_PLAYBOOK_LINE, styleOf, planStyle } from './infographic.js';

/** The saved setting ('infographic' | 'tldr'), or null. */
export async function readStyle(pool, tenantId) {
  try {
    const r = await pool.request().input('t', sql.UniqueIdentifier, tenantId)
      .query("IF OBJECT_ID('arion.social_style', 'U') IS NOT NULL SELECT style FROM arion.social_style WHERE tenant_id = @t ELSE SELECT CAST(NULL AS NVARCHAR(20)) AS style WHERE 1 = 0");
    const s = String(r.recordset?.[0]?.style || '').toLowerCase();
    return STYLES.includes(s) ? s : null;
  } catch (err) {
    console.warn(`[social-style] not read for ${tenantId}: ${err.message}`);
    return null;
  }
}

/** Keep a business's setting. Throws on a style that is not one of the two. */
export async function setStyle(pool, { tenantId, style, by = null }) {
  const s = String(style || '').toLowerCase();
  if (!STYLES.includes(s)) throw new Error(`no such post style: ${style}`);
  await pool.request().input('t', sql.UniqueIdentifier, tenantId).input('s', sql.NVarChar(20), s).input('by', sql.NVarChar(200), by ? String(by).slice(0, 200) : null)
    .query(`MERGE arion.social_style AS d
            USING (SELECT @t AS tenant_id) AS s ON d.tenant_id = s.tenant_id
            WHEN MATCHED THEN UPDATE SET style = @s, updated_at = SYSUTCDATETIME(), updated_by = @by
            WHEN NOT MATCHED THEN INSERT (tenant_id, style, updated_by) VALUES (@t, @s, @by);`);
  return s;
}

/**
 * The style a business's posts get and where that came from, for the people who see it (Social Hub > Plan).
 * @returns {Promise<{ style: 'infographic'|'tldr', words: string, from: 'plan'|'setting'|'default', line: string }>}
 */
export async function styleFor(pool, tenantId, playbookMd = '') {
  const setting = await readStyle(pool, tenantId);
  const style = styleOf({ setting, playbookMd });
  return { style, words: STYLE_WORDS[style], from: planStyle(playbookMd) ? 'plan' : setting ? 'setting' : 'default', line: STYLE_PLAYBOOK_LINE };
}

export default { readStyle, setStyle, styleFor };
