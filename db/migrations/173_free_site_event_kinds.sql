-- 173_free_site_event_kinds.sql
-- TARGET DB: iadm_services (arion schema). Additive, guarded, re-run safe.
-- Numbered 173: on 16 Nov 2026 the highest arion migration on any branch is 172 (review/1111,
-- 172_site_index.sql). Needs 123_free_sites.sql first (it makes arion.free_site_event).
--
-- ARION Free screens (MOCKUP_FREE_SITES_2026-11-10, approved 16 Nov 2026). Three new kinds of
-- row on a free website's audit trail (arion.free_site_event):
--   rest_warned      the owner was emailed 7 days before the website rests (owner's answer 3:
--                    "Agreed"; template free_site_resting_soon, LUMEN migration 318). The daily
--                    check rests a quiet website only 7 days after this row.
--   review_cleared   IDA staff looked at a website the scan flagged and pressed Looks fine
--                    (Founder > Free websites). The site leaves the review list until the scan
--                    flags it again.
--   address_removed  the website's <label>.idasites.com subdomain (and the DNS records Hostinger
--                    leaves behind) was removed from IA's hosting.
-- The CHECK constraint is replaced with the same list plus these three. Nothing else changes;
-- no row is written or read here.
--
-- DRY RUN: 0 rows change. Rollback: drop CK_free_site_event_kind and add it back with 123's list
-- (only while no row of the three new kinds exists).

IF OBJECT_ID('arion.free_site_event', 'U') IS NULL
  RAISERROR('arion.free_site_event is missing: apply 123_free_sites.sql first, then run this again.', 16, 1);
GO

IF OBJECT_ID('arion.free_site_event', 'U') IS NOT NULL
   AND NOT EXISTS (
     SELECT 1 FROM sys.check_constraints
      WHERE name = N'CK_free_site_event_kind' AND parent_object_id = OBJECT_ID('arion.free_site_event')
        AND definition LIKE N'%review_cleared%')
BEGIN
  IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_free_site_event_kind' AND parent_object_id = OBJECT_ID('arion.free_site_event'))
    ALTER TABLE arion.free_site_event DROP CONSTRAINT CK_free_site_event_kind;
  ALTER TABLE arion.free_site_event ADD CONSTRAINT CK_free_site_event_kind CHECK (kind IN (
    N'slept', N'woke', N'taken_down', N'restored', N'scan_blocked', N'scan_review', N'reported', N'report_closed', N'signup',
    N'rest_warned', N'review_cleared', N'address_removed'));
  PRINT '  ~ arion.free_site_event kinds: + rest_warned, review_cleared, address_removed';
END
GO
