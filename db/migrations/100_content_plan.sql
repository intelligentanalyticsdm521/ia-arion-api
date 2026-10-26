-- 100_content_plan.sql
-- TARGET DB: iadm_services.
--
-- Agents that know the business and learn (SCOPE_AGENT_KNOWLEDGE_AND_LEARNING_2026-10-26
-- section 3.2): ARION plans a month of posts from the role's playbook, writes
-- each planned piece as a draft that waits in Needs you, and puts it out on its
-- planned date once the owner approves it.
--
--   arion.content_plan_item   one planned piece:
--     item_id        PK
--     tenant_id      the business
--     role_key       'arion.blog' | 'arion.social'
--     plan_month     'YYYY-MM' (the month on the business's clock)
--     planned_at     the publish moment, UTC
--     content_type   blog_post | social_post
--     label          the playbook's own name for this kind of piece ("How-To")
--     topic, keyword, brief (what this piece must do, from the playbook)
--     channels_json  social: ["facebook","instagram",...]; blog: ["website"]
--     website_json   blog: {category, tags[], author, slug?}
--     status         proposed | approved | drafting | drafted | failed | removed
--     output_id      the draft written for it (arion.content_agent_output)
--     error          the plain sentence when drafting or publishing failed
--     published_at, wordpress_post_id, published_url   what the timed publisher put out
--     created_at, updated_at
--
--   arion.content_agent_output gains:
--     plan_item_id        the plan item this draft was written for (NULL = unplanned)
--     featured_image_uri  the planned blog draft's featured image (content-agent blob path)
--     featured_image_alt  its alt text
--
-- Additive, guarded, re-run safe. Safe before the code: nothing old reads these.

PRINT '[100] arion.content_plan_item';
GO

IF OBJECT_ID('arion.content_agent_output', 'U') IS NULL
  RAISERROR('arion.content_agent_output is missing: apply 063 first.', 16, 1);
GO

IF OBJECT_ID('arion.content_plan_item', 'U') IS NULL
BEGIN
  CREATE TABLE arion.content_plan_item (
    item_id            UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_content_plan_item_id DEFAULT NEWID(),
    tenant_id          UNIQUEIDENTIFIER NOT NULL,
    role_key           NVARCHAR(60)     NOT NULL,
    plan_month         CHAR(7)          NOT NULL,
    planned_at         DATETIMEOFFSET   NOT NULL,
    content_type       NVARCHAR(30)     NOT NULL,
    label              NVARCHAR(120)    NULL,
    topic              NVARCHAR(300)    NOT NULL,
    keyword            NVARCHAR(200)    NOT NULL,
    brief              NVARCHAR(MAX)    NULL,
    channels_json      NVARCHAR(1000)   NULL,
    website_json       NVARCHAR(4000)   NULL,
    status             NVARCHAR(20)     NOT NULL CONSTRAINT DF_content_plan_item_status DEFAULT N'proposed',
    output_id          UNIQUEIDENTIFIER NULL,
    error              NVARCHAR(1000)   NULL,
    published_at       DATETIMEOFFSET   NULL,
    wordpress_post_id  BIGINT           NULL,
    published_url      NVARCHAR(1000)   NULL,
    created_at         DATETIMEOFFSET   NOT NULL CONSTRAINT DF_content_plan_item_created DEFAULT SYSDATETIMEOFFSET(),
    updated_at         DATETIMEOFFSET   NOT NULL CONSTRAINT DF_content_plan_item_updated DEFAULT SYSDATETIMEOFFSET(),
    CONSTRAINT PK_content_plan_item PRIMARY KEY (item_id),
    CONSTRAINT CK_content_plan_item_status CHECK (status IN (N'proposed', N'approved', N'drafting', N'drafted', N'failed', N'removed')),
    CONSTRAINT CK_content_plan_item_month CHECK (plan_month LIKE '[12][0-9][0-9][0-9]-[01][0-9]')
  );
  PRINT '  + arion.content_plan_item';
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_content_plan_item_tenant_month' AND object_id = OBJECT_ID('arion.content_plan_item'))
  CREATE INDEX IX_content_plan_item_tenant_month ON arion.content_plan_item (tenant_id, role_key, plan_month, status);
GO

-- The timed publisher's and the background writer's reads: what is due, what waits to be written.
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_content_plan_item_due' AND object_id = OBJECT_ID('arion.content_plan_item'))
  CREATE INDEX IX_content_plan_item_due ON arion.content_plan_item (status, planned_at) INCLUDE (tenant_id, output_id, content_type);
GO

IF COL_LENGTH('arion.content_agent_output', 'plan_item_id') IS NULL
BEGIN
  ALTER TABLE arion.content_agent_output ADD plan_item_id UNIQUEIDENTIFIER NULL;
  PRINT '  + arion.content_agent_output.plan_item_id';
END
GO

IF COL_LENGTH('arion.content_agent_output', 'featured_image_uri') IS NULL
BEGIN
  ALTER TABLE arion.content_agent_output ADD featured_image_uri NVARCHAR(1000) NULL;
  PRINT '  + arion.content_agent_output.featured_image_uri';
END
GO

IF COL_LENGTH('arion.content_agent_output', 'featured_image_alt') IS NULL
BEGIN
  ALTER TABLE arion.content_agent_output ADD featured_image_alt NVARCHAR(300) NULL;
  PRINT '  + arion.content_agent_output.featured_image_alt';
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_content_agent_output_plan_item' AND object_id = OBJECT_ID('arion.content_agent_output'))
  CREATE INDEX IX_content_agent_output_plan_item ON arion.content_agent_output (tenant_id, plan_item_id) WHERE plan_item_id IS NOT NULL;
GO
