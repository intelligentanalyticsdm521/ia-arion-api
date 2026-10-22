-- 087_site_build_real_cost_words.sql
--
-- A full site build is metered at its real cost from 22 Oct 2026 (SCOPE_ARION_
-- REDESIGN step 1 defect "Full site builds aren't metered";
-- lib/websiteBuilder/siteBuildMeter.js). The row's words said it was
-- "included in your first month: 0 credits", which is no longer true and named
-- credits. Under the usage model (Brandon, 21 Oct 2026) the row only says
-- whether the job may run; the charge is the real cost through the peg.
--
-- Only the description changes, and only from the old words (re-run safe).
-- TARGET DB: iadm_services.

IF OBJECT_ID('argus.action_pricing', 'U') IS NOT NULL
BEGIN
  UPDATE argus.action_pricing
     SET description = N'ARION website builder: a full site build (the copy, the pictures and every page section), counted at its real cost like every other AI job.'
   WHERE action_type = N'site_initial_build'
     AND (description IS NULL OR description LIKE N'%credits%' OR description LIKE N'%first month%');
  PRINT '  ~ site_initial_build words: ' + CAST(@@ROWCOUNT AS NVARCHAR(10)) + ' row(s)';
END
GO

SELECT action_type, is_active, description FROM argus.action_pricing WHERE action_type = N'site_initial_build';
