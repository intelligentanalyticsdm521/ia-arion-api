-- 180_site_scheduled_publish.sql
-- TARGET DB: iadm_services.
--
-- D-NEWSLETTER-STUDIO-POST-WAITS-FOR-PUBLISH + D-SCHEDULED-POSTS-WORDPRESS-ONLY (20 Nov 2026).
-- A Website Studio site (publish_mode 'static') only changed when someone pressed Publish now, so a
-- newsletter issue saved published at its website time and a planned blog post at its date never reached
-- the live site. arion-api now publishes the site by itself when a post's date comes
-- (lib/sitePublish/scheduledPosts.js), with the Portal's own compiler (vendor/portal-site-publish).
--
--   arion.site.scheduled_publish            the per-site switch (default OFF; scripts/site-scheduled-publish.mjs)
--   arion.site_publish_release.snapshot_sha256
--                                           what a live publish was compiled from (the design, the Brand kit, the
--                                           icon, the address) as JSON in arion.site_publish_blob, so a scheduled
--                                           publish makes the pages as LAST PUBLISHED plus the posts due
--   arion.site_scheduled_publish            one claim per moment a post went live: the job publishes it once
--                                           (a failure is tried again, at most 4 times, 15 minutes apart)
--   arion.site_post.source 'arion'          an approved ARION blog post written onto a Website Studio site's blog
--                                           page (lib/contentPlan/studioPosts.js), source_ref = its draft (output id)
--
-- Additive, guarded, re-run safe. Safe before the code (nothing reads it) and the code is safe before it
-- (scheduledPosts.js scheduledReady guards every read: without it nothing is published by itself, and a
-- publish keeps no snapshot).

PRINT '[180] arion.site.scheduled_publish';
GO
IF COL_LENGTH('arion.site', 'scheduled_publish') IS NULL
  ALTER TABLE arion.site ADD scheduled_publish BIT NOT NULL CONSTRAINT DF_arion_site_scheduled_publish DEFAULT (0);
GO

PRINT '[180] arion.site_publish_release.snapshot_sha256';
GO
IF COL_LENGTH('arion.site_publish_release', 'snapshot_sha256') IS NULL
  ALTER TABLE arion.site_publish_release ADD snapshot_sha256 CHAR(64) NULL;
GO

PRINT '[180] arion.site_scheduled_publish';
GO
IF OBJECT_ID('arion.site_scheduled_publish', 'U') IS NULL
BEGIN
  CREATE TABLE arion.site_scheduled_publish (
    claim_id      UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_arion_ssp_id DEFAULT (NEWID()),
    site_id       UNIQUEIDENTIFIER NOT NULL,
    tenant_id     UNIQUEIDENTIFIER NOT NULL,
    due_key       NVARCHAR(200)    NOT NULL,   -- the newest due post: <post id>@<its date, ISO>
    post_ids      NVARCHAR(MAX)    NULL,       -- JSON: every post that made it due
    status        NVARCHAR(20)     NOT NULL,   -- publishing | live | failed
    attempts      INT              NOT NULL CONSTRAINT DF_arion_ssp_attempts DEFAULT (1),
    release_id    UNIQUEIDENTIFIER NULL,
    version       INT              NULL,
    error         NVARCHAR(1000)   NULL,
    alerted       BIT              NOT NULL CONSTRAINT DF_arion_ssp_alerted DEFAULT (0),
    claimed_at    DATETIMEOFFSET   NOT NULL CONSTRAINT DF_arion_ssp_claimed DEFAULT (SYSDATETIMEOFFSET()),
    finished_at   DATETIMEOFFSET   NULL,
    CONSTRAINT PK_arion_site_scheduled_publish PRIMARY KEY (claim_id),
    CONSTRAINT CK_arion_ssp_status CHECK (status IN (N'publishing', N'live', N'failed'))
  );
  CREATE UNIQUE INDEX UX_arion_ssp_site_key ON arion.site_scheduled_publish (site_id, due_key);
  CREATE INDEX IX_arion_ssp_site_claimed ON arion.site_scheduled_publish (site_id, claimed_at DESC);
END
GO

PRINT '[180] arion.site_post source arion';
GO
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_site_post_source' AND definition NOT LIKE '%arion%')
  ALTER TABLE arion.site_post DROP CONSTRAINT CK_site_post_source;
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_site_post_source')
  ALTER TABLE arion.site_post ADD CONSTRAINT CK_site_post_source CHECK (source IN (N'platform', N'wordpress', N'arion'));
GO
