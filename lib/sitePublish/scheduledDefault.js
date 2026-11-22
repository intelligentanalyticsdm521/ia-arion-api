// lib/sitePublish/scheduledDefault.js - Scheduled posts is ON for every Website Studio site
// (D-SCHEDULED-POSTS-OFF-NO-OWNER-SWITCH, 22 Nov 2026).
//
// Brandon, 20 Nov 2026: "we need to be able to do exactly what I'm doing, write all my blog posts for the month of
// december and then schedule them to be published." A switch that is off until IA runs a script defeats that.
//   - A NEW row: the column default is 1 (migration 181).
//   - A site that BECOMES static (Publishing mode, the free sign-up, the AI website build): turnOnForNewStatic.
//     A site that is already static is never touched: an owner who turned it off keeps it off.
//   - The owner's own line (Website > Overview): setScheduledPublish.
// Every read and write checks that migration 180 is in (the column), so an older database is left alone.
import sql from 'mssql';

const U = sql.UniqueIdentifier;

/** The column exists (migration 180). */
export async function hasSwitchColumn(pool) {
  try {
    const r = await pool.request().query("SELECT CASE WHEN COL_LENGTH('arion.site', 'scheduled_publish') IS NOT NULL THEN 1 ELSE 0 END AS ok");
    return r.recordset?.[0]?.ok === 1;
  } catch { return false; }
}

/**
 * A site just became a Website Studio site (it was not static before): switch Scheduled posts on.
 * @returns {Promise<boolean>} true when it was switched on
 */
export async function turnOnForNewStatic(pool, siteId, previousMode) {
  if (String(previousMode || '').toLowerCase() === 'static') return false;
  if (!(await hasSwitchColumn(pool))) return false;
  await pool.request().input('id', U, siteId)
    .query('UPDATE arion.site SET scheduled_publish = 1, updated_at = SYSDATETIMEOFFSET() WHERE site_id = @id');
  return true;
}

/** The owner's on/off line. Throws when this database has no switch yet. */
export async function setScheduledPublish(pool, siteId, on) {
  if (!(await hasSwitchColumn(pool))) throw Object.assign(new Error('Scheduled posts is not ready on this database (migration 180).'), { code: 'NOT_READY', status: 503 });
  await pool.request().input('id', U, siteId).input('on', sql.Bit, on ? 1 : 0)
    .query('UPDATE arion.site SET scheduled_publish = @on, updated_at = SYSDATETIMEOFFSET() WHERE site_id = @id');
  return true;
}
