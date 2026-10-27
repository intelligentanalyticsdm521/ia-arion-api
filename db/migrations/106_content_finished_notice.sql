-- 106_content_finished_notice.sql
-- TARGET DB: iadm_services. Additive, guarded, re-run safe. Safe before the
-- code: nothing old reads it. Without it the code sends no "finished" email
-- (a claim that cannot be written sends nothing).
--
-- "ARION finished your content: N items to review" (Brandon, 27 Oct 2026):
-- ONE email per business per finished batch (lib/contentAgent/finishedEmail.js).
--
--   arion.content_finished_notice   one row per batch that was emailed
--     notice_key     the batch's idempotency key: the business and the exact
--                    set of new items (finishedEmail.js batchKey). The INSERT is
--                    the claim; a second claim of the same batch is refused by
--                    the primary key and sends nothing.
--     source         'plan' (the month plan's Write these drafts) or 'run'
--                    (a weekly or flow run)
--     items_waiting  how many items the email said wait in Needs you

PRINT '[106] arion.content_finished_notice';
GO

IF OBJECT_ID('arion.content_finished_notice', 'U') IS NULL
BEGIN
  CREATE TABLE arion.content_finished_notice (
    notice_key    NVARCHAR(120)    NOT NULL,
    tenant_id     UNIQUEIDENTIFIER NOT NULL,
    source        NVARCHAR(20)     NOT NULL,
    items_waiting INT              NOT NULL,
    created_at    DATETIME2        NOT NULL CONSTRAINT DF_arion_cfn_created DEFAULT SYSUTCDATETIME(),
    CONSTRAINT PK_arion_content_finished_notice PRIMARY KEY (notice_key),
    CONSTRAINT CK_arion_cfn_source CHECK (source IN ('plan', 'run'))
  );
  CREATE INDEX IX_arion_cfn_tenant ON arion.content_finished_notice (tenant_id, created_at);
  PRINT '  + arion.content_finished_notice';
END
ELSE
  PRINT '  = arion.content_finished_notice already exists';
GO
