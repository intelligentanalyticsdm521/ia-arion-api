-- 092_form_robot_check_altcha.sql
--
-- The robot check on every website and SPARK form is self-hosted ALTCHA
-- (proof of work; no keys per site, no domain lists; Brandon, 22 Oct 2026),
-- replacing Cloudflare Turnstile as the default. Our API issues signed
-- challenges (HMAC key ALTCHA_HMAC_KEY, Key Vault ALTCHA-HMAC-KEY) and checks
-- each solution on our server; this table makes each challenge count ONCE.
-- arion-api (lib/formRobotCheck.js) and LUMEN (src/lib/formRobotCheck.js)
-- share it (same database).
--
--   arion.form_robot_challenge   one row per challenge answered: its id, when it
--                                was used, when it expires (rows past that are
--                                deleted as new ones arrive).
--   arion.site                   + turnstile_site_key, turnstile_secret_ref:
--                                Turnstile as an optional extra for one site, OFF
--                                unless both are set (the secret as a Key Vault
--                                reference, never the secret).
--
-- Additive, guarded, re-run safe. Safe before the code: nothing old reads these.
--
-- TARGET DB: iadm_services.

IF OBJECT_ID('arion.form_robot_challenge', 'U') IS NULL
BEGIN
  CREATE TABLE arion.form_robot_challenge (
    challenge_id  NVARCHAR(128) NOT NULL CONSTRAINT PK_form_robot_challenge PRIMARY KEY,
    used_at       DATETIMEOFFSET NOT NULL CONSTRAINT DF_form_robot_challenge_used DEFAULT SYSDATETIMEOFFSET(),
    expires_at    DATETIMEOFFSET NOT NULL,
    product       NVARCHAR(10) NOT NULL
  );
  CREATE INDEX IX_form_robot_challenge_expires ON arion.form_robot_challenge (expires_at);
  PRINT '  + arion.form_robot_challenge';
END
GO

IF COL_LENGTH('arion.site', 'turnstile_site_key') IS NULL
BEGIN
  ALTER TABLE arion.site ADD turnstile_site_key NVARCHAR(100) NULL;
  PRINT '  + arion.site.turnstile_site_key';
END
IF COL_LENGTH('arion.site', 'turnstile_secret_ref') IS NULL
BEGIN
  ALTER TABLE arion.site ADD turnstile_secret_ref NVARCHAR(200) NULL;
  PRINT '  + arion.site.turnstile_secret_ref';
END
GO
