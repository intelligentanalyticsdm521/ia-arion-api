-- 188_seo_report_default_schedules.sql
--
-- D-SEO-GROWTH-NO-REPORT-DELIVERED (10 Dec 2026). Backfill: every active site
-- with the SEO add-on gets the default monthly SEO report schedule, to the
-- business's own email (recipients_json NULL), with its first report due
-- TODAY, so the next 13:27 UTC run (arion-func seoReports) makes last month's
-- report for it.
--
-- Why: until this fix a schedule existed only when someone set one on the
-- Reports page (085's header: "no schedule exists until someone makes one").
-- Production on 10 Dec 2026: 0 schedules and 0 reports for all 4 active SEO
-- sites (3 of them billed through Stripe, Midwest Ag Services among them).
-- The code half (lib/seoReport/store.js ensureDefaultSchedules, run by every
-- report tick) makes the same default for any SEO site without one, first due
-- on the 1st of next month. This file only brings the first report forward
-- to today for the businesses that have waited, and is safe in either order:
--   - a site with no schedule gets one, due today;
--   - a DEFAULT schedule the tick already made and that has never made a
--     report is moved to due today;
--   - a schedule someone set or turned off on the Reports page is never
--     touched.
--
-- Emails: production has SEO_REPORT_EMAIL_DISABLED=true (set 16 Oct 2026), so
-- the reports are made and kept on the Reports page but NOT emailed until that
-- setting is removed. Nothing here sends anything.
--
-- NEEDS BRANDON'S YES BEFORE PRODUCTION. Rehearsed on the local dev SQL server
-- inside a transaction that was rolled back (10 Dec 2026).
-- Number 188 follows 185-187 on other branches; renumber at merge if taken.
--
-- TARGET DB: iadm_services. Additive, guarded, re-run safe.

IF OBJECT_ID('arion.seo_report_schedule', 'U') IS NULL
BEGIN
  RAISERROR('arion.seo_report_schedule is missing: apply 085 first', 16, 1);
  RETURN;
END
GO

DECLARE @label NVARCHAR(400) = N'Default for the SEO add-on';
DECLARE @today DATE = CAST(SYSUTCDATETIME() AS DATE);

INSERT INTO arion.seo_report_schedule (tenant_id, site_id, cadence, enabled, recipients_json, next_due_on, set_by_label)
SELECT site.tenant_id, site.site_id, N'monthly', 1, NULL, @today, @label
  FROM arion.site site
 WHERE site.seo_addon_tier IS NOT NULL AND LEN(LTRIM(RTRIM(site.seo_addon_tier))) > 0
   AND site.status = N'active'
   AND NOT EXISTS (SELECT 1 FROM arion.seo_report_schedule s WHERE s.site_id = site.site_id);
PRINT CONCAT('  + default schedules made: ', @@ROWCOUNT);

UPDATE s
   SET next_due_on = @today, updated_at = SYSDATETIMEOFFSET()
  FROM arion.seo_report_schedule s
 WHERE s.set_by_label = @label AND s.set_by_user_id IS NULL
   AND s.enabled = 1 AND s.cadence = N'monthly' AND s.recipients_json IS NULL
   AND s.last_report_id IS NULL AND s.next_due_on > @today
   AND NOT EXISTS (SELECT 1 FROM arion.seo_report r WHERE r.schedule_id = s.schedule_id);
PRINT CONCAT('  = untouched default schedules brought forward to today: ', @@ROWCOUNT);
GO
