-- 179_canvas_reel_allowance.sql
-- TARGET DB: iadm_services.
--
-- The render server (Brandon, 20 Nov 2026, decision 1): "a reel the owner makes himself in
-- Canvas counts against a monthly reel allowance per plan (numbers are his pricing call:
-- build the counter and the limit setting, default unlimited until he sets numbers)."
--
--   arion.canvas_reel_use   one row per reel an owner made himself in Canvas Studio
--     tenant_id   the business
--     user_id     who made it (NULL when not known)
--     made_at     when (UTC); the month's count is the rows of that calendar month
--     seconds     the reel's length (NULL when not sent)
--     source      where it was made ('canvas_studio')
--
-- An IDA-made reel is NOT counted here: it is one IDA job on the business's AI usage
-- (lib/render/renderMeter.js). The limit per plan is the app setting
-- CANVAS_REEL_MONTHLY_LIMITS (lib/render/reelAllowance.js); with none set every plan is
-- unlimited and this table only counts.
--
-- Additive, guarded, re-run safe. Safe before the code (nothing old reads it) and the code
-- is safe before it (reelAllowance.js allowanceReady guards every read and write: without
-- the table nothing is counted and nothing is refused).
-- WRITTEN, NOT APPLIED (agent build, 20 Nov 2026): the release pipeline applies it.

PRINT '[179] arion.canvas_reel_use';
GO

IF OBJECT_ID('arion.canvas_reel_use', 'U') IS NULL
BEGIN
  CREATE TABLE arion.canvas_reel_use (
    use_id     UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_canvas_reel_use PRIMARY KEY DEFAULT NEWID(),
    tenant_id  UNIQUEIDENTIFIER NOT NULL,
    user_id    UNIQUEIDENTIFIER NULL,
    made_at    DATETIME2(0)     NOT NULL CONSTRAINT DF_canvas_reel_use_made_at DEFAULT SYSUTCDATETIME(),
    seconds    INT              NULL,
    source     NVARCHAR(40)     NOT NULL CONSTRAINT DF_canvas_reel_use_source DEFAULT N'canvas_studio'
  );
  PRINT '  + arion.canvas_reel_use';
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_canvas_reel_use_tenant_made' AND object_id = OBJECT_ID('arion.canvas_reel_use'))
BEGIN
  CREATE INDEX IX_canvas_reel_use_tenant_made ON arion.canvas_reel_use (tenant_id, made_at);
  PRINT '  + IX_canvas_reel_use_tenant_made';
END
GO
