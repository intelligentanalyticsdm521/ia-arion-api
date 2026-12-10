-- 190_seo_report_cadence_by_tier.sql (written as 189 on 10 Dec; renumbered 14 Dec: 189 is the covering index)
--
-- D-SEO-REPORT-CADENCE-NOT-BY-TIER (10 Dec 2026). Brandon: "for the SEO I
-- need you to actually check the report time-frames. They aren't always
-- monthly." A report summarises each audit cycle the add-on sells
-- (getida.ai/pricing: Essentials "Site audit every 30 days", Growth "every 14
-- days", Authority "every 7 days"), so the DEFAULT schedule follows the rung:
--   essentials (and starter)  monthly    the first Monday of each month
--   growth                    biweekly   every other Monday
--   authority                 weekly     every Monday
-- Brandon, 10 Dec 2026: reports go out on MONDAYS, and nothing goes out before
-- the 15 Dec launch: the first send is Monday 21 Dec 2026 or later.
--
-- 1. The cadence CHECK (085: weekly, monthly) also allows 'biweekly'
--    (NVARCHAR(10) holds it).
-- 2. Every DEFAULT schedule still untouched (set_by_label 'Default for the SEO
--    add-on', no person on it, switched on, to the business's own email) moves
--    to its rung's cadence, first due on that cadence's first Monday on or
--    after 21 Dec 2026:
--      weekly, biweekly  Monday 21 Dec 2026
--      monthly           Monday 4 Jan 2027 (the first Monday of January)
--    Production on 10 Dec 2026 (read-only): 4 default monthly schedules, all
--    due 2026-12-10, no reports: intelligentanalyticsdm.com authority -> weekly,
--    briarwoodsmiles.com and midwestagservices.com growth -> biweekly,
--    rollinginitllc.com essentials -> monthly.
--    A schedule someone set, changed or turned off on the Reports page carries
--    that person's label and is never touched.
-- The code half: lib/seoReport/build.js TIER_REPORT_CADENCE, store.js
-- ensureDefaultSchedules / alignDefaultSchedules (every report tick), runner.js
-- (no scheduled report before REPORTS_START_ON 2026-12-21).
--
-- Released 14 Dec 2026 (Brandon: fix the defects; the hold is lifted). Rehearsed on
-- the local dev SQL server inside a transaction that was rolled back (10 and 14
-- Dec 2026). The pipeline runs it BEFORE the arion deploy.
--
-- TARGET DB: iadm_services. Guarded, re-run safe.

IF OBJECT_ID('arion.seo_report_schedule', 'U') IS NULL
BEGIN
  RAISERROR('arion.seo_report_schedule is missing: apply 085 first', 16, 1);
  RETURN;
END
GO

IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_seo_report_schedule_cadence'
            AND parent_object_id = OBJECT_ID('arion.seo_report_schedule')
            AND definition NOT LIKE N'%biweekly%')
BEGIN
  ALTER TABLE arion.seo_report_schedule DROP CONSTRAINT CK_seo_report_schedule_cadence;
  PRINT '  - CK_seo_report_schedule_cadence (weekly, monthly) dropped';
END
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_seo_report_schedule_cadence'
                AND parent_object_id = OBJECT_ID('arion.seo_report_schedule'))
BEGIN
  ALTER TABLE arion.seo_report_schedule WITH CHECK
    ADD CONSTRAINT CK_seo_report_schedule_cadence CHECK (cadence IN (N'weekly', N'biweekly', N'monthly'));
  PRINT '  + CK_seo_report_schedule_cadence (weekly, biweekly, monthly) added';
END
GO

DECLARE @label NVARCHAR(400) = N'Default for the SEO add-on';
DECLARE @firstWeekly DATE = '2026-12-21';   -- Monday 21 Dec 2026
DECLARE @firstMonthly DATE = '2027-01-04';  -- the first Monday on or after 1 Jan 2027

UPDATE s
   SET cadence = w.cadence, next_due_on = d.due, updated_at = SYSDATETIMEOFFSET()
  OUTPUT site.domain AS domain, site.seo_addon_tier AS tier,
         deleted.cadence AS was_cadence, CONVERT(char(10), deleted.next_due_on, 120) AS was_due,
         inserted.cadence AS cadence, CONVERT(char(10), inserted.next_due_on, 120) AS due
  FROM arion.seo_report_schedule s
  JOIN arion.site site ON site.site_id = s.site_id AND site.tenant_id = s.tenant_id
 CROSS APPLY (SELECT cadence = CASE LOWER(LTRIM(RTRIM(site.seo_addon_tier)))
                                 WHEN N'growth' THEN N'biweekly' WHEN N'authority' THEN N'weekly'
                                 ELSE N'monthly' END) w
 CROSS APPLY (SELECT due = CASE WHEN w.cadence = N'monthly' THEN @firstMonthly ELSE @firstWeekly END) d
 WHERE s.set_by_label = @label AND s.set_by_user_id IS NULL
   AND s.enabled = 1 AND s.recipients_json IS NULL
   AND site.seo_addon_tier IS NOT NULL AND LEN(LTRIM(RTRIM(site.seo_addon_tier))) > 0
   AND (s.cadence <> w.cadence OR s.next_due_on < d.due);
PRINT CONCAT('  = default schedules moved to their rung''s cadence and first Monday: ', @@ROWCOUNT);
GO
