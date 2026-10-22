-- 095_site_redirects_404.sql
--
-- The in-house SEO checker (SCOPE_ARION_REDESIGN_ONE_BUILDER_STATIC_SITES_2026-10-22,
-- work step 5, piece 6), in place of Rank Math's redirects and 404 monitor:
--
--   arion.site_redirect   a website's redirects (ARION SEO > Redirects): an old
--                         address on the site to a new one (a site path or an
--                         https address), 301 or 302; made by the owner, made
--                         automatically when a post's or landing page's address
--                         changes, or made from a page people could not find.
--                         Every publish writes them (.htaccess on a static
--                         host; the IA plugin follows them on WordPress).
--   arion.site_not_found  addresses people asked for that the website does not
--                         have (the published 404 page tells us), counted.
--
-- lib/siteRedirects/* and routes/arion/seoRedirects.js, routes/publicSite404.js
-- do the work. Additive, guarded, re-run safe. Safe before the code.
--
-- TARGET DB: iadm_services.

IF OBJECT_ID('arion.site', 'U') IS NULL
  RAISERROR('arion.site is missing: apply 001 first.', 16, 1);
GO

IF OBJECT_ID('arion.site_redirect', 'U') IS NULL
BEGIN
  CREATE TABLE arion.site_redirect (
    redirect_id   UNIQUEIDENTIFIER NOT NULL CONSTRAINT DF_site_redirect_id DEFAULT NEWID(),
    site_id       UNIQUEIDENTIFIER NOT NULL,
    from_path     NVARCHAR(400) NOT NULL,
    to_url        NVARCHAR(1000) NOT NULL,
    code          SMALLINT NOT NULL CONSTRAINT DF_site_redirect_code DEFAULT 301,
    source        NVARCHAR(10) NOT NULL CONSTRAINT DF_site_redirect_source DEFAULT N'manual',
    created_at    DATETIMEOFFSET NOT NULL CONSTRAINT DF_site_redirect_created DEFAULT SYSDATETIMEOFFSET(),
    created_by    NVARCHAR(200) NULL,
    updated_at    DATETIMEOFFSET NOT NULL CONSTRAINT DF_site_redirect_updated DEFAULT SYSDATETIMEOFFSET(),
    CONSTRAINT PK_site_redirect PRIMARY KEY (redirect_id),
    CONSTRAINT UQ_site_redirect_from UNIQUE (site_id, from_path),
    CONSTRAINT CK_site_redirect_code CHECK (code IN (301, 302)),
    CONSTRAINT CK_site_redirect_source CHECK (source IN (N'manual', N'auto', N'404'))
  );
  PRINT '  + arion.site_redirect';
END
GO

IF OBJECT_ID('arion.site_not_found', 'U') IS NULL
BEGIN
  CREATE TABLE arion.site_not_found (
    site_id        UNIQUEIDENTIFIER NOT NULL,
    path           NVARCHAR(400) NOT NULL,
    hits           INT NOT NULL CONSTRAINT DF_site_not_found_hits DEFAULT 1,
    first_at       DATETIMEOFFSET NOT NULL CONSTRAINT DF_site_not_found_first DEFAULT SYSDATETIMEOFFSET(),
    last_at        DATETIMEOFFSET NOT NULL CONSTRAINT DF_site_not_found_last DEFAULT SYSDATETIMEOFFSET(),
    last_referrer  NVARCHAR(500) NULL,
    CONSTRAINT PK_site_not_found PRIMARY KEY (site_id, path)
  );
  PRINT '  + arion.site_not_found';
END
GO
