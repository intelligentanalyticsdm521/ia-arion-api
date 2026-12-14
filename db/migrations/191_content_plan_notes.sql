-- 191_content_plan_notes.sql
-- TARGET DB: iadm_services. Run AFTER the content plan (arion.content_plan_item, migration 100).
--
-- D-ARION-PLAN-NOTES-HIDDEN (14 Dec 2026): what ARION said about how it planned a month (for example
-- "Planned from the standard set (version 1), because you haven't set up your own way of working for this
-- role yet ...") was in the Plan answer only, so the Plan tab showed it just after a Plan press on that tab
-- and never for a plan made from Ask IDA or on any later visit. The notes of the month's last plan are kept
-- here and the Plan tab reads them back (GET /arion/content-plan answers notes).
--
--   arion.content_plan_notes
--     tenant_id, role_key, plan_month   one row per business, role and month (replaced on each plan)
--     notes_json                        ["plain sentence", ...] (at most 12)
--
-- Additive, guarded, re-run safe. Safe before the code and the code safe before it: the code checks the
-- table is there (planNotesReady) and, without it, keeps nothing and shows nothing more than before.

PRINT '[191] arion.content_plan_notes';
GO

IF OBJECT_ID('arion.content_plan_notes', 'U') IS NULL
BEGIN
  CREATE TABLE arion.content_plan_notes (
    tenant_id    UNIQUEIDENTIFIER   NOT NULL,
    role_key     NVARCHAR(60)       NOT NULL,
    plan_month   CHAR(7)            NOT NULL,
    notes_json   NVARCHAR(MAX)      NOT NULL,
    updated_at   DATETIMEOFFSET     NOT NULL CONSTRAINT DF_content_plan_notes_updated DEFAULT SYSDATETIMEOFFSET(),
    CONSTRAINT PK_content_plan_notes PRIMARY KEY (tenant_id, role_key, plan_month)
  );
END
GO
