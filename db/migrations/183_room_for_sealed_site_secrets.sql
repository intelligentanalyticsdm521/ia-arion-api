-- 183_room_for_sealed_site_secrets.sql
--
-- Room for the sealed website credentials (D-ARION-SITE-PLAINTEXT-SECRETS, 7 Dec 2026).
-- arion.site.site_token_raw (the token sent to the IA plugin) and
-- arion.site.wp_app_password_ref (a WordPress application password) were stored
-- in clear text. lib/siteSecretsAtRest.js now stores them sealed (AES-256-GCM)
-- once the server holds SITE_SECRET_KEY, as enc:v1:<iv>:<tag>:<ciphertext>.
-- A sealed value is about 4/3 of the clear length plus 50 characters: a
-- 128-character site token seals to about 221 characters, which fits 256 but
-- not the 200-character parameters two writers used. Both columns widen to 512.
--
-- Widening an NVARCHAR column keeps every value as it is; nothing is rewritten.
-- No index or constraint names either column (checked 7 Dec 2026).
-- GUARDED: each column is altered only while it is narrower than 512 characters
-- (0 to 1023 bytes; NVARCHAR(MAX) reports -1 and is left alone), so running
-- this twice changes nothing the second time. The last statement SELECTs both
-- widths (in characters) so the pipeline log shows 512 and 512.
--
-- NOTHING HERE BELONGS TO ONE BUSINESS. Safe to pre-apply before the code push.
--
-- TARGET DB: iadm_services.

IF COL_LENGTH('arion.site', 'site_token_raw') IS NOT NULL
   AND COL_LENGTH('arion.site', 'site_token_raw') BETWEEN 0 AND 1023
    ALTER TABLE arion.site ALTER COLUMN site_token_raw NVARCHAR(512) NULL;

IF COL_LENGTH('arion.site', 'wp_app_password_ref') IS NOT NULL
   AND COL_LENGTH('arion.site', 'wp_app_password_ref') BETWEEN 0 AND 1023
    ALTER TABLE arion.site ALTER COLUMN wp_app_password_ref NVARCHAR(512) NULL;

SELECT COL_LENGTH('arion.site', 'site_token_raw') / 2 AS site_token_chars,
       COL_LENGTH('arion.site', 'wp_app_password_ref') / 2 AS wp_app_password_chars;
