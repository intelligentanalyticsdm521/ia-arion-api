// lib/seoReport/store.js — the SEO report tables (migration 085):
// arion.seo_report_schedule (one per site) and arion.seo_report (the history).
// Every statement names the business (tenant_id) and the site.

import sql from 'mssql';
import { TIER_REPORT_CADENCE } from './build.js';

const parse = (s) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };
const iso = (d) => (d ? new Date(d).toISOString() : null);
const ymd = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : (d ? String(d).slice(0, 10) : null));

/** The schedule row as the page reads it. */
export function scheduleShape(row) {
  if (!row) return null;
  return {
    scheduleId: String(row.schedule_id),
    cadence: row.cadence,
    enabled: row.enabled === true || Number(row.enabled) === 1,
    recipients: parse(row.recipients_json) || [],
    nextDueOn: ymd(row.next_due_on),
    setBy: row.set_by_label || null,
    updatedAt: iso(row.updated_at),
  };
}

/** One history row as the page reads it (no model). */
export function reportShape(row) {
  return {
    reportId: String(row.report_id),
    kind: row.kind,
    state: row.state,
    title: row.title || null,
    periodStart: ymd(row.period_start),
    periodEnd: ymd(row.period_end),
    emailStatus: row.email_status || null,
    emailedTo: parse(row.emailed_to) || [],
    emailSentAt: iso(row.email_sent_at),
    madeBy: row.made_by_label || null,
    madeAt: iso(row.built_at || row.created_at),
    error: row.error_plain || null,
  };
}

export function createReportStore(pool) {
  const r = (tenantId, siteId) => pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId);

  return {
    async schedule(tenantId, siteId) {
      const q = await r(tenantId, siteId).query(`
        SELECT schedule_id, tenant_id, site_id, cadence, enabled, recipients_json, next_due_on, last_report_id, set_by_label, updated_at
          FROM arion.seo_report_schedule
         WHERE tenant_id = @tenantId AND site_id = @siteId`);
      return q.recordset?.[0] || null;
    },

    /** Insert or update the site's one schedule. */
    async saveSchedule(tenantId, siteId, { cadence, enabled, recipients, nextDueOn, byUserId, byLabel }) {
      await r(tenantId, siteId)
        .input('cadence', sql.NVarChar(10), cadence)
        .input('enabled', sql.Bit, enabled ? 1 : 0)
        .input('recipients', sql.NVarChar(2000), recipients && recipients.length ? JSON.stringify(recipients) : null)
        .input('due', sql.Date, nextDueOn)
        .input('byUserId', sql.UniqueIdentifier, byUserId || null)
        .input('byLabel', sql.NVarChar(400), byLabel || null)
        .query(`
          MERGE arion.seo_report_schedule WITH (HOLDLOCK) AS t
          USING (SELECT @tenantId AS tenant_id, @siteId AS site_id) AS s
             ON t.site_id = s.site_id AND t.tenant_id = s.tenant_id
          WHEN MATCHED THEN UPDATE SET
               cadence = @cadence, enabled = @enabled, recipients_json = @recipients,
               next_due_on = CASE WHEN t.cadence = @cadence AND t.enabled = 1 AND @enabled = 1 THEN t.next_due_on ELSE @due END,
               set_by_user_id = @byUserId, set_by_label = @byLabel, updated_at = SYSDATETIMEOFFSET()
          WHEN NOT MATCHED THEN INSERT (tenant_id, site_id, cadence, enabled, recipients_json, next_due_on, set_by_user_id, set_by_label)
               VALUES (@tenantId, @siteId, @cadence, @enabled, @recipients, @due, @byUserId, @byLabel);`);
      return this.schedule(tenantId, siteId);
    },

    async list(tenantId, siteId, limit = 24) {
      const q = await r(tenantId, siteId).input('limit', sql.Int, limit).query(`
        SELECT TOP (@limit) report_id, kind, state, title, period_start, period_end, email_status, emailed_to,
               email_sent_at, made_by_label, created_at, built_at, error_plain
          FROM arion.seo_report
         WHERE tenant_id = @tenantId AND site_id = @siteId
         ORDER BY created_at DESC, report_id DESC`);
      return q.recordset || [];
    },

    async get(tenantId, siteId, reportId) {
      const q = await r(tenantId, siteId).input('id', sql.BigInt, reportId).query(`
        SELECT report_id, kind, state, title, period_start, period_end, model_json, email_status, made_by_label, created_at, built_at
          FROM arion.seo_report
         WHERE tenant_id = @tenantId AND site_id = @siteId AND report_id = @id`);
      return q.recordset?.[0] || null;
    },

    /**
     * Claim a report BEFORE anything is built or sent. A scheduled report is
     * claimed once per schedule and period (UX_seo_report_schedule_period):
     * a second claim answers null and nothing more is done for it. The one
     * exception: a scheduled report whose making FAILED is claimed again (its
     * row goes back from 'failed' to 'claimed' in one statement, so only one
     * run wins it), so the next run really asks again instead of finding the
     * period taken and moving the schedule on with nothing sent.
     */
    async claim(tenantId, siteId, { scheduleId = null, kind, period, byUserId = null, byLabel = null }) {
      if (scheduleId != null) {
        const again = await r(tenantId, siteId)
          .input('scheduleId', sql.BigInt, scheduleId)
          .input('start', sql.Date, period.start)
          .query(`
            UPDATE arion.seo_report SET state = N'claimed', error_plain = NULL
            OUTPUT inserted.report_id
             WHERE tenant_id = @tenantId AND site_id = @siteId AND schedule_id = @scheduleId
               AND period_start = @start AND state = N'failed'`);
        if (again.recordset?.[0]) return String(again.recordset[0].report_id);
      }
      try {
        const q = await r(tenantId, siteId)
          .input('scheduleId', sql.BigInt, scheduleId)
          .input('kind', sql.NVarChar(12), kind)
          .input('start', sql.Date, period.start)
          .input('end', sql.Date, period.end)
          .input('byUserId', sql.UniqueIdentifier, byUserId)
          .input('byLabel', sql.NVarChar(400), byLabel)
          .query(`
            INSERT INTO arion.seo_report (tenant_id, site_id, schedule_id, kind, period_start, period_end, made_by_user_id, made_by_label)
            OUTPUT inserted.report_id
            VALUES (@tenantId, @siteId, @scheduleId, @kind, @start, @end, @byUserId, @byLabel)`);
        return String(q.recordset[0].report_id);
      } catch (err) {
        if (err?.number === 2601 || err?.number === 2627) return null; // already claimed
        throw err;
      }
    },

    async built(tenantId, siteId, reportId, model) {
      await r(tenantId, siteId).input('id', sql.BigInt, reportId)
        .input('title', sql.NVarChar(400), model.title)
        .input('model', sql.NVarChar(sql.MAX), JSON.stringify(model))
        .query(`UPDATE arion.seo_report SET state = N'built', title = @title, model_json = @model, built_at = SYSDATETIMEOFFSET()
                 WHERE tenant_id = @tenantId AND site_id = @siteId AND report_id = @id`);
    },

    async failed(tenantId, siteId, reportId, plain) {
      await r(tenantId, siteId).input('id', sql.BigInt, reportId).input('err', sql.NVarChar(1000), String(plain).slice(0, 1000))
        .query(`UPDATE arion.seo_report SET state = N'failed', error_plain = @err
                 WHERE tenant_id = @tenantId AND site_id = @siteId AND report_id = @id`);
    },

    async emailed(tenantId, siteId, reportId, { status, to }) {
      await r(tenantId, siteId).input('id', sql.BigInt, reportId)
        .input('status', sql.NVarChar(80), String(status).slice(0, 80))
        .input('to', sql.NVarChar(1000), to && to.length ? JSON.stringify(to) : null)
        .input('sent', sql.Bit, status === 'sent' ? 1 : 0)
        .query(`UPDATE arion.seo_report
                   SET email_status = @status, emailed_to = @to,
                       email_sent_at = CASE WHEN @sent = 1 THEN SYSDATETIMEOFFSET() ELSE NULL END
                 WHERE tenant_id = @tenantId AND site_id = @siteId AND report_id = @id`);
    },

    /** Move the schedule on to its next due day, remembering the report it made. */
    async advance(tenantId, siteId, scheduleId, { nextDueOn, reportId }) {
      await r(tenantId, siteId).input('sid', sql.BigInt, scheduleId).input('due', sql.Date, nextDueOn).input('rid', sql.BigInt, reportId)
        .query(`UPDATE arion.seo_report_schedule SET next_due_on = @due, last_report_id = COALESCE(@rid, last_report_id), updated_at = SYSDATETIMEOFFSET()
                 WHERE tenant_id = @tenantId AND site_id = @siteId AND schedule_id = @sid`);
    },
  };
}

/** The schedules due on `today`, with their site: switched on, a site with the SEO add-on. */
export async function dueSchedules(pool, today, limit = 50) {
  const q = await pool.request().input('today', sql.Date, today).input('limit', sql.Int, limit).query(`/* seoReport:due */
    SELECT TOP (@limit) s.schedule_id, s.tenant_id, s.site_id, s.cadence, s.recipients_json, s.next_due_on,
           site.domain, site.seo_addon_tier
      FROM arion.seo_report_schedule s
      JOIN arion.site site ON site.site_id = s.site_id AND site.tenant_id = s.tenant_id
     WHERE s.enabled = 1 AND s.next_due_on <= @today
       AND site.seo_addon_tier IS NOT NULL AND LEN(LTRIM(RTRIM(site.seo_addon_tier))) > 0
     ORDER BY s.next_due_on, s.schedule_id`);
  return q.recordset || [];
}

/** Who a default schedule says set it (the Reports page shows it). */
export const DEFAULT_SCHEDULE_LABEL = 'Default for the SEO add-on';

/**
 * The SQL CASE that answers the default report cadence for a site's SEO rung,
 * built from TIER_REPORT_CADENCE (lib/seoReport/build.js) so the two cannot
 * differ. A rung not in the table is monthly. Only frozen constants go in.
 */
export function tierCadenceCaseSql(col = 'site.seo_addon_tier') {
  const whens = Object.entries(TIER_REPORT_CADENCE)
    .filter(([, c]) => c !== 'monthly')
    .map(([t, c]) => `WHEN N'${t}' THEN N'${c}'`).join(' ');
  return `CASE LOWER(LTRIM(RTRIM(${col}))) ${whens} ELSE N'monthly' END`;
}

/** The first due day per cadence: one date for all, or { weekly, biweekly, monthly }. */
const dueMap = (firstDue) => (firstDue && typeof firstDue === 'object'
  ? firstDue
  : { weekly: firstDue, biweekly: firstDue, monthly: firstDue });

/**
 * D-SEO-GROWTH-NO-REPORT-DELIVERED (10 Dec 2026): every active site with the
 * SEO add-on gets one report schedule, to the business's own email
 * (recipients NULL), if it has none. Before this a schedule existed only when
 * someone set one on the Reports page, so no SEO business on production had a
 * schedule or a report. A site whose schedule was turned off keeps its row and
 * is never touched (the owner's choice stands). Re-run safe: the NOT EXISTS
 * guard and UX_seo_report_schedule_site (one schedule per site).
 *
 * D-SEO-REPORT-CADENCE-NOT-BY-TIER (10 Dec 2026): the cadence follows the
 * rung (TIER_REPORT_CADENCE: Essentials monthly, Growth every 2 weeks,
 * Authority weekly), not always monthly.
 *
 * @param {object} pool
 * @param {string|{weekly,biweekly,monthly}} firstDue  YYYY-MM-DD per cadence:
 *        when a new schedule's first report is due
 * @returns {Promise<number>} schedules created
 */
export async function ensureDefaultSchedules(pool, firstDue) {
  const due = dueMap(firstDue);
  const want = tierCadenceCaseSql('site.seo_addon_tier');
  try {
    const q = await pool.request()
      .input('dueWeekly', sql.Date, due.weekly)
      .input('dueBiweekly', sql.Date, due.biweekly)
      .input('dueMonthly', sql.Date, due.monthly)
      .input('label', sql.NVarChar(400), DEFAULT_SCHEDULE_LABEL)
      .query(`/* seoReport:default_schedules */
        INSERT INTO arion.seo_report_schedule (tenant_id, site_id, cadence, enabled, recipients_json, next_due_on, set_by_label)
        SELECT site.tenant_id, site.site_id, w.cadence, 1, NULL,
               CASE w.cadence WHEN N'weekly' THEN @dueWeekly WHEN N'biweekly' THEN @dueBiweekly ELSE @dueMonthly END, @label
          FROM arion.site site
         CROSS APPLY (SELECT cadence = ${want}) w
         WHERE site.seo_addon_tier IS NOT NULL AND LEN(LTRIM(RTRIM(site.seo_addon_tier))) > 0
           AND site.status = N'active'
           AND NOT EXISTS (SELECT 1 FROM arion.seo_report_schedule s WHERE s.site_id = site.site_id)`);
    return (q.rowsAffected || [0])[0] || 0;
  } catch (err) {
    if (err?.number === 2601 || err?.number === 2627) return 0; // another run made it first
    throw err;
  }
}

/**
 * D-SEO-REPORT-CADENCE-NOT-BY-TIER: when a site's SEO rung changes (the
 * Stripe follow in lib/purchaseTierSync.js or oliver-api, an admin edit), its
 * DEFAULT schedule follows the new rung. A default schedule is one still
 * labelled DEFAULT_SCHEDULE_LABEL with no person on it (set_by_user_id NULL)
 * and switched on; anything set, changed or turned off on the Reports page
 * carries the person's label and is never touched here. The next due day
 * becomes the new cadence's first due day (a Monday, never before
 * REPORTS_START_ON), so a weekly report never lands on a monthly day.
 *
 * @param {object} pool
 * @param {string|{weekly,biweekly,monthly}} firstDue  as ensureDefaultSchedules
 * @returns {Promise<number>} schedules moved to their rung's cadence
 */
export async function alignDefaultSchedules(pool, firstDue) {
  const due = dueMap(firstDue);
  const want = tierCadenceCaseSql('site.seo_addon_tier');
  const q = await pool.request()
    .input('dueWeekly', sql.Date, due.weekly)
    .input('dueBiweekly', sql.Date, due.biweekly)
    .input('dueMonthly', sql.Date, due.monthly)
    .input('label', sql.NVarChar(400), DEFAULT_SCHEDULE_LABEL)
    .query(`/* seoReport:align_default_schedules */
      UPDATE s SET
             cadence = w.cadence,
             next_due_on = d.due,
             updated_at = SYSDATETIMEOFFSET()
        FROM arion.seo_report_schedule s
        JOIN arion.site site ON site.site_id = s.site_id AND site.tenant_id = s.tenant_id
       CROSS APPLY (SELECT cadence = ${want}) w
       CROSS APPLY (SELECT due = CASE w.cadence WHEN N'weekly' THEN @dueWeekly WHEN N'biweekly' THEN @dueBiweekly ELSE @dueMonthly END) d
       WHERE s.set_by_label = @label AND s.set_by_user_id IS NULL AND s.enabled = 1
         AND site.seo_addon_tier IS NOT NULL AND LEN(LTRIM(RTRIM(site.seo_addon_tier))) > 0
         AND s.cadence <> w.cadence`);
  return (q.rowsAffected || [0])[0] || 0;
}

export default { createReportStore, dueSchedules, ensureDefaultSchedules, alignDefaultSchedules, tierCadenceCaseSql, scheduleShape, reportShape };
