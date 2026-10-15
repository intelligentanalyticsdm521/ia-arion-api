-- 075_flow_action_log.sql
--
-- One row per flow step that ARION has done (flow engine phase 3, 15 Oct 2026).
-- platform-api's flow engine calls arion-api POST /internal/flow-actions/<step>
-- for the ARION steps (ask the web writer to draft posts, ask the web person to
-- answer new reviews, publish a post, send a website inquiry to SPARK). The
-- engine may call the same step again (a retry after a timeout, a second
-- attempt after its own write failed). A step that writes something, spends
-- money or posts in public must not do it twice for the same run and step, so
-- arion-api claims (flow_run_id, node_id) here first and a second call answers
-- what the first one did.
--
--   status   'working'  claimed, the step is running (a claim older than 20
--                       minutes belongs to an attempt that died; the next call
--                       takes it over)
--            'done'     finished; result_json is the answer the engine got
--
-- Additive and guarded: the table and its index are made only when missing.
-- NOTHING HERE BELONGS TO ONE BUSINESS. Safe to pre-apply before the code push.
--
-- TARGET DB: iadm_services.

IF OBJECT_ID(N'arion.flow_action_log', N'U') IS NULL
BEGIN
  CREATE TABLE arion.flow_action_log (
    flow_run_id  UNIQUEIDENTIFIER NOT NULL,
    node_id      NVARCHAR(80)     NOT NULL,
    tenant_id    UNIQUEIDENTIFIER NOT NULL,
    action       NVARCHAR(60)     NOT NULL,
    status       NVARCHAR(20)     NOT NULL CONSTRAINT DF_flow_action_log_status DEFAULT N'working',
    result_json  NVARCHAR(MAX)    NULL,
    created_at   DATETIMEOFFSET   NOT NULL CONSTRAINT DF_flow_action_log_created DEFAULT SYSDATETIMEOFFSET(),
    finished_at  DATETIMEOFFSET   NULL,
    CONSTRAINT PK_flow_action_log PRIMARY KEY (flow_run_id, node_id),
    CONSTRAINT CK_flow_action_log_status CHECK (status IN (N'working', N'done'))
  );
END;

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_flow_action_log_tenant' AND object_id = OBJECT_ID(N'arion.flow_action_log'))
  CREATE INDEX IX_flow_action_log_tenant ON arion.flow_action_log (tenant_id, created_at);

SELECT COUNT(*) AS flow_action_log_rows FROM arion.flow_action_log;
