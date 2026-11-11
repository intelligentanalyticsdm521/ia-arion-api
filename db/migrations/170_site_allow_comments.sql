-- 170_site_allow_comments.sql
-- TARGET DB: iadm_services (arion schema). Additive, guarded, re-run safe.
-- feat/comments-off-default (11 Nov 2026). Numbered clear of 130 (the candidate)
-- and 135-166 (other lines).
--
-- Brandon, 11 Nov 2026: "They shouldn't even have comments on at all ... make
-- sure our inhouse software has this flagged for turning it off automatically
-- and then make sure posts are defaulted to off unless they turn them on."
--
--   arion.site.allow_comments           0 (the default, every site that exists
--                                        today) = comments OFF on the website,
--                                        and the platform keeps them off; 1 =
--                                        the business turned them on in
--                                        Settings > ARION > Publishing.
--   arion.site.allow_comments_switched_at / _by / _by_user_id
--                                        who last flipped it, and when.
--   arion.site_comments_log             every time the platform switched or
--                                        enforced comments on a website: the
--                                        switch itself, a setting the daily
--                                        check put back, posts it closed, and
--                                        provisioning. Never deleted.
--
-- Safe before the code: nothing old reads or writes these.

IF COL_LENGTH('arion.site', 'allow_comments') IS NULL
BEGIN
  ALTER TABLE arion.site ADD allow_comments BIT NOT NULL CONSTRAINT DF_site_allow_comments DEFAULT 0;
  PRINT '  + arion.site.allow_comments';
END
GO

IF COL_LENGTH('arion.site', 'allow_comments_switched_at') IS NULL
BEGIN
  ALTER TABLE arion.site ADD allow_comments_switched_at DATETIMEOFFSET NULL;
  PRINT '  + arion.site.allow_comments_switched_at';
END
GO

IF COL_LENGTH('arion.site', 'allow_comments_switched_by') IS NULL
BEGIN
  ALTER TABLE arion.site ADD allow_comments_switched_by NVARCHAR(400) NULL;
  PRINT '  + arion.site.allow_comments_switched_by';
END
GO

IF COL_LENGTH('arion.site', 'allow_comments_switched_by_user_id') IS NULL
BEGIN
  ALTER TABLE arion.site ADD allow_comments_switched_by_user_id UNIQUEIDENTIFIER NULL;
  PRINT '  + arion.site.allow_comments_switched_by_user_id';
END
GO

IF OBJECT_ID('arion.site_comments_log', 'U') IS NULL
BEGIN
  CREATE TABLE arion.site_comments_log (
    log_id          BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_site_comments_log PRIMARY KEY,
    tenant_id       UNIQUEIDENTIFIER NOT NULL,
    site_id         UNIQUEIDENTIFIER NOT NULL,
    happened_at     DATETIMEOFFSET   NOT NULL CONSTRAINT DF_site_comments_log_at DEFAULT SYSDATETIMEOFFSET(),
    -- setting | daily_check | provision
    source          NVARCHAR(20)     NOT NULL,
    -- ok | not_held | plugin_too_old | site_not_connected | failed
    outcome         NVARCHAR(30)     NOT NULL,
    allow_comments  BIT              NOT NULL,
    -- the WordPress settings the website had to put back, comma separated
    settings_fixed  NVARCHAR(400)    NULL,
    -- posts, pages and pictures closed
    closed_count    INT              NOT NULL CONSTRAINT DF_site_comments_log_closed DEFAULT 0,
    detail_plain    NVARCHAR(1000)   NULL,
    by_label        NVARCHAR(400)    NULL,
    by_user_id      UNIQUEIDENTIFIER NULL
  );
  CREATE INDEX IX_site_comments_log_site ON arion.site_comments_log (tenant_id, site_id, happened_at DESC);
  PRINT '  + arion.site_comments_log';
END
GO
