-- 101_content_plan_owner_input.sql
-- TARGET DB: iadm_services.
--
-- The owner's own words (27 Oct 2026). Some planned pieces are not finished
-- by the agent alone: the role's playbook says they need the owner's answers
-- (IA's Brandon's Take and co-authored series: research first, then 5 to 8
-- questions, then the real article in the owner's words). Without this the
-- agent wrote the owner's "experiences" itself, which were made up.
--
--   arion.content_plan_item gains:
--     owner_input     1 = the playbook says this piece needs the owner's answers
--     first_draft_md  the agent's first draft (the research part), shown with the questions
--     questions_json  [{ "q": string, "a": string|null }] the questions and the owner's answers
--   status gains:
--     questions       the first draft and questions wait for the owner's answers in Needs you
--
-- Additive, guarded, re-run safe. Safe before the code: nothing old reads these.

PRINT '[101] arion.content_plan_item owner input';
GO

IF OBJECT_ID('arion.content_plan_item', 'U') IS NULL
  RAISERROR('arion.content_plan_item is missing: apply 100 first.', 16, 1);
GO

IF COL_LENGTH('arion.content_plan_item', 'owner_input') IS NULL
BEGIN
  ALTER TABLE arion.content_plan_item ADD owner_input BIT NOT NULL CONSTRAINT DF_content_plan_item_owner_input DEFAULT 0;
  PRINT '  + owner_input';
END
GO

IF COL_LENGTH('arion.content_plan_item', 'first_draft_md') IS NULL
BEGIN
  ALTER TABLE arion.content_plan_item ADD first_draft_md NVARCHAR(MAX) NULL;
  PRINT '  + first_draft_md';
END
GO

IF COL_LENGTH('arion.content_plan_item', 'questions_json') IS NULL
BEGIN
  ALTER TABLE arion.content_plan_item ADD questions_json NVARCHAR(MAX) NULL;
  PRINT '  + questions_json';
END
GO

IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_content_plan_item_status'
            AND object_id IS NOT NULL AND definition NOT LIKE '%questions%')
BEGIN
  ALTER TABLE arion.content_plan_item DROP CONSTRAINT CK_content_plan_item_status;
  PRINT '  - CK_content_plan_item_status (old list)';
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_content_plan_item_status')
BEGIN
  ALTER TABLE arion.content_plan_item ADD CONSTRAINT CK_content_plan_item_status
    CHECK (status IN (N'proposed', N'approved', N'drafting', N'questions', N'drafted', N'failed', N'removed'));
  PRINT '  + CK_content_plan_item_status (with questions)';
END
GO
