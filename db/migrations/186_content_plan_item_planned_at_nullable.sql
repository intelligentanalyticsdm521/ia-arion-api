-- 186_content_plan_item_planned_at_nullable.sql
-- TARGET DB: iadm_services (arion schema). Additive in effect (only relaxes a rule), guarded, re-run safe.
--
-- "Leave it off, ask" (owner decision 9 Dec 2026, Ask IDA J4): a draft the owner asks for in the chat is no longer put on the
-- plan on its own. It is written and shown as "Not on your plan yet" with a button "Put it on <next plan day>". Such a row has
-- no day, so migration 100's NOT NULL on arion.content_plan_item.planned_at goes: NULL = not on the plan yet.
--
--   arion.content_plan_item.planned_at   DATETIMEOFFSET NOT NULL  ->  DATETIMEOFFSET NULL
--
-- The publisher and the "due" read compare planned_at to now, and NULL compares as unknown, so a row with no day is never
-- picked up to go out (code: lib/contentPlan/store.js due reads, lib/contentAgent/publisher.js). plan_month stays NOT NULL (an
-- unplaced piece shows under the month it was asked in); pressing Put it on sets both (PATCH /arion/content-plan/:id).
--
-- IX_content_plan_item_due has planned_at as a key column, which blocks ALTER COLUMN, so it is dropped and made again.
-- Safe before the code: nothing old writes NULL; old code reading a NULL planned_at never meets one until the new card runs.

PRINT '[186] arion.content_plan_item.planned_at nullable';
GO

IF OBJECT_ID('arion.content_plan_item', 'U') IS NULL
  RAISERROR('arion.content_plan_item is missing: apply 100 first.', 16, 1);
GO

IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('arion.content_plan_item') AND name = 'planned_at' AND is_nullable = 0)
BEGIN
  IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_content_plan_item_due' AND object_id = OBJECT_ID('arion.content_plan_item'))
    DROP INDEX IX_content_plan_item_due ON arion.content_plan_item;

  ALTER TABLE arion.content_plan_item ALTER COLUMN planned_at DATETIMEOFFSET NULL;
  PRINT '  ~ planned_at is nullable (NULL = not on the plan yet)';
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_content_plan_item_due' AND object_id = OBJECT_ID('arion.content_plan_item'))
  CREATE INDEX IX_content_plan_item_due ON arion.content_plan_item (status, planned_at) INCLUDE (tenant_id, output_id, content_type);
GO
