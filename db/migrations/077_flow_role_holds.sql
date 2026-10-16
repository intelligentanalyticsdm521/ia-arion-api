-- 077_flow_role_holds.sql
--
-- Platform agents, phase B (SCOPE_PLATFORM_AGENTS_2026-10-15 sections 2.2 and
-- 2.3): each live role's playbook run is ONE flow action on its product,
-- POST /internal/flow-actions/run-role { role_key, person_key, record, vars }
-- (lib/roles/runRole.js). arion-api runs ARION's roles that way: Blog Posts
-- (arion.blog), Social Media (arion.social), Reviews (arion.reviews) and SEO
-- (arion.seo, coming soon).
--
--   arion.flow_role_hold
--       One row per flow run + step that ran a role (the unique key is the
--       "once per step" guarantee: a repeat of the step never drafts twice):
--         status            drafting  the role is writing (a claim older than
--                                     20 minutes belongs to an attempt that
--                                     died and may be taken over)
--                           pending   the drafts wait for the owner on Needs
--                                     you (draft_refs_json); every ask reads
--                                     the drafts' own decisions
--                           done      the final answer (answer_json)
--         role_key          the role (or the roles: arion.blog,arion.social
--                           for "both" from an older flow)
--         draft_refs_json   the drafts the run wrote (content outputs or
--                           review reply drafts), a JSON list
--         answer_json       the final answer: published or nothing
--         credits           the credits the run spent (argus.credit_use)
--         resume_*          the last call that told platform-api to ask again
--
-- Additive and guarded: one new table and its indexes, made only when missing.
-- NOTHING HERE BELONGS TO ONE BUSINESS. Safe to pre-apply before the code push.
--
-- TARGET DB: iadm_services.

IF OBJECT_ID(N'arion.flow_role_hold', N'U') IS NULL
BEGIN
  CREATE TABLE arion.flow_role_hold (
    hold_id          INT IDENTITY(1,1) NOT NULL,
    flow_run_id      UNIQUEIDENTIFIER  NOT NULL,
    node_id          NVARCHAR(80)      NOT NULL,
    tenant_id        UNIQUEIDENTIFIER  NOT NULL,
    flow_id          UNIQUEIDENTIFIER  NULL,
    role_key         NVARCHAR(120)     NOT NULL,
    status           NVARCHAR(20)      NOT NULL CONSTRAINT DF_flow_role_hold_status DEFAULT N'drafting',
    draft_refs_json  NVARCHAR(MAX)     NULL,
    answer_json      NVARCHAR(MAX)     NULL,
    credits          INT               NULL,
    created_at       DATETIMEOFFSET    NOT NULL CONSTRAINT DF_flow_role_hold_created DEFAULT SYSDATETIMEOFFSET(),
    finished_at      DATETIMEOFFSET    NULL,
    resume_sent_at   DATETIMEOFFSET    NULL,
    resume_error     NVARCHAR(400)     NULL,
    CONSTRAINT PK_flow_role_hold PRIMARY KEY (hold_id),
    CONSTRAINT UX_flow_role_hold_run_node UNIQUE (flow_run_id, node_id),
    CONSTRAINT CK_flow_role_hold_status CHECK (status IN (N'drafting', N'pending', N'done'))
  );
  PRINT '  + arion.flow_role_hold';
END;

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_flow_role_hold_pending' AND object_id = OBJECT_ID(N'arion.flow_role_hold'))
  CREATE INDEX IX_flow_role_hold_pending ON arion.flow_role_hold (tenant_id, status) INCLUDE (flow_run_id, node_id, role_key);

SELECT COUNT(*) AS flow_role_hold_rows FROM arion.flow_role_hold;
