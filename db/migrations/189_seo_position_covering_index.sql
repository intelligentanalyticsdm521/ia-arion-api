-- Cover SEO position reads by site and date, including the columns read by
-- own-rank and competitor queries to avoid a clustered-index lookup per row.
IF NOT EXISTS (
    SELECT 1
    FROM sys.indexes
    WHERE name = N'IX_seo_position_site_day_cover'
      AND object_id = OBJECT_ID(N'arion.seo_position')
)
BEGIN
    CREATE NONCLUSTERED INDEX IX_seo_position_site_day_cover
        ON arion.seo_position (site_id, checked_for)
        INCLUDE (tenant_id, seo_keyword_id, engine, place_key, competitor_domain, checked_at, position, landing_url, volume, cpc, competition, source)
        WITH (ONLINE = ON, MAXDOP = 1);
END
GO
