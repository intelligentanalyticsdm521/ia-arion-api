-- 184_social_post_style.sql
--
-- A business's social post style (Brandon 7 Dec 2026: "update IDA that these are the types of posts I want for IDA
-- and for Intelligent Analytics"; lib/socialPlan/infographic.js, lib/socialPlan/styleStore.js).
--
-- One row a business: 'infographic' (one picture or one real chart with one or two short sentences, about 8 seconds
-- of motion: the default for every business, row or no row) or 'tldr' (the 20 Nov carousel / how-to / checklist set).
-- A business's own words in its Social plan still win over the row (lib/socialPlan/infographic.js styleOf).
--
-- ADDITIVE AND GUARDED: a new table, created only when it is not there; nothing existing is altered, and code that
-- runs before this file has (lib/socialPlan/styleStore.js reads "no table" as "no setting", which is the default).
-- NOTHING HERE BELONGS TO ONE BUSINESS (rows are written per business by scripts/set-social-style.mjs).
-- Safe to pre-apply before the code push.
--
-- TARGET DB: iadm_services.

IF OBJECT_ID('arion.social_style', 'U') IS NULL
BEGIN
  CREATE TABLE arion.social_style (
    tenant_id   UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_arion_social_style PRIMARY KEY,
    style       NVARCHAR(20)     NOT NULL CONSTRAINT CK_arion_social_style_style CHECK (style IN (N'infographic', N'tldr')),
    updated_at  DATETIME2(0)     NOT NULL CONSTRAINT DF_arion_social_style_updated DEFAULT SYSUTCDATETIME(),
    updated_by  NVARCHAR(200)    NULL
  );
END;

SELECT CASE WHEN OBJECT_ID('arion.social_style', 'U') IS NOT NULL THEN 1 ELSE 0 END AS social_style_table;
