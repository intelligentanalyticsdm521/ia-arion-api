-- 121_ads_won_job_consent.sql
-- TARGET DB: iadm_services (arion schema). Additive, guarded, re-run safe. NOT APPLIED ANYWHERE YET.
-- Runs after 120_paid_ads.sql.
--
-- HH2 ARION paid ads, won jobs back to Google (lib/ads/wonJobs.js). Google's Data Manager API
-- takes a consent for every event (adUserData, adPersonalization). We never assume it: the
-- business states it once on its Google connection (the connect screen asks; that screen waits
-- for Brandon's mockup approval). NULL = not stated = every won job is held "no consent on record".
--
--   arion.ads_connection.ad_user_data_consent        CONSENT_GRANTED | CONSENT_DENIED | NULL
--   arion.ads_connection.ad_personalization_consent  CONSENT_GRANTED | CONSENT_DENIED | NULL
--   arion.ads_connection.consent_stated_by / _at     who stated it, when

PRINT '[121] ARION paid ads: the consent a business states for sending won jobs to Google';
GO

IF OBJECT_ID('arion.ads_connection', 'U') IS NOT NULL AND COL_LENGTH('arion.ads_connection', 'ad_user_data_consent') IS NULL
BEGIN
  ALTER TABLE arion.ads_connection ADD
    ad_user_data_consent        NVARCHAR(20)  NULL,
    ad_personalization_consent  NVARCHAR(20)  NULL,
    consent_stated_by           NVARCHAR(320) NULL,
    consent_stated_at           DATETIME2     NULL;
  PRINT '  + arion.ads_connection consent columns';
END
GO

IF OBJECT_ID('arion.ads_connection', 'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_arion_ads_connection_consent')
BEGIN
  EXEC('ALTER TABLE arion.ads_connection ADD CONSTRAINT CK_arion_ads_connection_consent CHECK (
          (ad_user_data_consent IS NULL OR ad_user_data_consent IN (N''CONSENT_GRANTED'', N''CONSENT_DENIED''))
      AND (ad_personalization_consent IS NULL OR ad_personalization_consent IN (N''CONSENT_GRANTED'', N''CONSENT_DENIED'')))');
  PRINT '  + CK_arion_ads_connection_consent';
END
GO
