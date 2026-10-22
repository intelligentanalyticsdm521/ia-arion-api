-- 088_site_hosting_checks.sql
--
-- Hosting checks for ARION sites (SCOPE_ARION_REDESIGN_ONE_BUILDER_STATIC_SITES_2026-10-22.md,
-- work step 5, "hosting alerts"): uptime checks with an alert to the owner and
-- to IA, certificate expiry warnings, domain renewal warnings for domains that
-- do not renew by themselves (60/30/15/7 days, 48 h, 24 h; outside registrars
-- read from public RDAP), and the DNS health check shown on Hosting > Domain & DNS.
-- lib/hosting/* does the work; arion-func's hostingChecks timer rings
-- POST /internal/hosting/tick.
--
--   arion.site                 + uptime_url         the address the uptime check asks
--                                                   (NULL = https://<domain>/)
--                              + domain_expires_at  when the registration ends
--                              + domain_auto_renew  1 renews by itself, 0 does not,
--                                                   NULL not known (warnings go out)
--                              + domain_auto_renew_by  'registrar' (read) | 'owner' (told us)
--                              + domain_registrar   who the domain is registered with
--                              + domain_source      'hostinger' | 'rdap' (where the date came from)
--                              + domain_checked_at
--                              + ssl_issuer, ssl_checked_at  (ssl_expiry already exists)
--                              + cdn_on             1 when the site is served through a CDN
--                              + storage_used_mb, storage_limit_mb
--                              + dns_health_json, dns_checked_at  the last DNS health check
--   arion.site_uptime_check    one row per check (up, status code, time taken)
--   arion.site_hosting_alert   one row per thing we told someone about. alert_key is
--                              unique per site, so a warning step (domain 30 days
--                              out, the site went down at 10:05) is sent once.
--
-- Additive, guarded, re-run safe. Safe to apply before the code: nothing old
-- reads or writes these.
--
-- TARGET DB: iadm_services.

IF OBJECT_ID('arion.site', 'U') IS NULL
  RAISERROR('arion.site is missing: apply 001 first.', 16, 1);
GO

DECLARE @cols TABLE (col NVARCHAR(128), def NVARCHAR(200));
INSERT INTO @cols VALUES
  (N'uptime_url',            N'NVARCHAR(400) NULL'),
  (N'domain_expires_at',     N'DATETIMEOFFSET NULL'),
  (N'domain_auto_renew',     N'BIT NULL'),
  (N'domain_auto_renew_by',  N'NVARCHAR(20) NULL'),
  (N'domain_registrar',      N'NVARCHAR(200) NULL'),
  (N'domain_source',         N'NVARCHAR(20) NULL'),
  (N'domain_checked_at',     N'DATETIMEOFFSET NULL'),
  (N'ssl_issuer',            N'NVARCHAR(200) NULL'),
  (N'ssl_checked_at',        N'DATETIMEOFFSET NULL'),
  (N'cdn_on',                N'BIT NULL'),
  (N'storage_used_mb',       N'INT NULL'),
  (N'storage_limit_mb',      N'INT NULL'),
  (N'dns_health_json',       N'NVARCHAR(MAX) NULL'),
  (N'dns_checked_at',        N'DATETIMEOFFSET NULL');
DECLARE @col NVARCHAR(128), @def NVARCHAR(200), @sql NVARCHAR(MAX);
DECLARE c CURSOR LOCAL FAST_FORWARD FOR SELECT col, def FROM @cols;
OPEN c;
FETCH NEXT FROM c INTO @col, @def;
WHILE @@FETCH_STATUS = 0
BEGIN
  IF COL_LENGTH('arion.site', @col) IS NULL
  BEGIN
    SET @sql = N'ALTER TABLE arion.site ADD ' + QUOTENAME(@col) + N' ' + @def + N';';
    EXEC sp_executesql @sql;
    PRINT '  + arion.site.' + @col;
  END
  FETCH NEXT FROM c INTO @col, @def;
END
CLOSE c;
DEALLOCATE c;
GO

IF OBJECT_ID('arion.site_uptime_check', 'U') IS NULL
BEGIN
  CREATE TABLE arion.site_uptime_check (
    check_id    BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_site_uptime_check PRIMARY KEY,
    site_id     UNIQUEIDENTIFIER NOT NULL,
    checked_at  DATETIMEOFFSET NOT NULL CONSTRAINT DF_site_uptime_check_at DEFAULT SYSDATETIMEOFFSET(),
    up          BIT NOT NULL,
    status_code INT NULL,
    ms          INT NULL,
    error       NVARCHAR(300) NULL
  );
  CREATE INDEX IX_site_uptime_check_site_at ON arion.site_uptime_check (site_id, checked_at DESC) INCLUDE (up, status_code, ms);
  PRINT '  + arion.site_uptime_check';
END
GO

IF OBJECT_ID('arion.site_hosting_alert', 'U') IS NULL
BEGIN
  CREATE TABLE arion.site_hosting_alert (
    alert_id        BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_site_hosting_alert PRIMARY KEY,
    site_id         UNIQUEIDENTIFIER NOT NULL,
    tenant_id       UNIQUEIDENTIFIER NOT NULL,
    kind            NVARCHAR(30) NOT NULL,
    alert_key       NVARCHAR(160) NOT NULL,
    opened_at       DATETIMEOFFSET NOT NULL CONSTRAINT DF_site_hosting_alert_opened DEFAULT SYSDATETIMEOFFSET(),
    resolved_at     DATETIMEOFFSET NULL,
    detail          NVARCHAR(1000) NULL,
    owner_outcome   NVARCHAR(40) NULL,
    ia_outcome      NVARCHAR(40) NULL,
    CONSTRAINT CK_site_hosting_alert_kind CHECK (kind IN (N'site_down', N'site_up', N'cert_expiry', N'domain_renewal'))
  );
  CREATE UNIQUE INDEX UX_site_hosting_alert_key ON arion.site_hosting_alert (site_id, alert_key);
  CREATE INDEX IX_site_hosting_alert_open ON arion.site_hosting_alert (site_id, kind, resolved_at);
  PRINT '  + arion.site_hosting_alert';
END
GO
