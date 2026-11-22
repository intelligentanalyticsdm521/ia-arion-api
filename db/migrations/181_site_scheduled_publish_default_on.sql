-- 181_site_scheduled_publish_default_on.sql
-- TARGET DB: iadm_services.
--
-- D-SCHEDULED-POSTS-OFF-NO-OWNER-SWITCH (22 Nov 2026). Brandon, 20 Nov: "we need to be able to do exactly what I'm
-- doing, write all my blog posts for the month of december and then schedule them to be published."
-- Scheduled posts (arion.site.scheduled_publish, migration 180) was off for every site until IA ran a script.
--   - the column default becomes ON, so every new site row starts on (it only acts on a Website Studio site)
--   - every existing Website Studio site (publish_mode static) is switched on
-- WordPress sites (publish_mode NULL or wordpress) are not touched: they stay exactly as they are.
-- Re-run safe. Safe before the code (nothing reads a changed default differently) and after.

PRINT '[181] arion.site.scheduled_publish default on';
GO
IF COL_LENGTH('arion.site', 'scheduled_publish') IS NOT NULL
BEGIN
  IF EXISTS (SELECT 1 FROM sys.default_constraints WHERE name = 'DF_arion_site_scheduled_publish' AND definition <> '((1))')
    ALTER TABLE arion.site DROP CONSTRAINT DF_arion_site_scheduled_publish;
  IF NOT EXISTS (SELECT 1 FROM sys.default_constraints WHERE name = 'DF_arion_site_scheduled_publish')
    ALTER TABLE arion.site ADD CONSTRAINT DF_arion_site_scheduled_publish DEFAULT (1) FOR scheduled_publish;
END
GO

PRINT '[181] Website Studio sites switched on';
GO
IF COL_LENGTH('arion.site', 'scheduled_publish') IS NOT NULL
  EXEC('UPDATE arion.site SET scheduled_publish = 1, updated_at = SYSDATETIMEOFFSET() WHERE publish_mode = N''static'' AND scheduled_publish = 0');
GO
