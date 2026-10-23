-- 099_config_watch.sql
-- TARGET DB: iadm_services.
--
-- 23 Oct 2026 (Brandon: "make sure this doesn't happen again"): the ARION
-- Functions app's Key Vault references sat unresolved for six months and the
-- code skipped quietly. lib/configWatch.js now reads every app's /health
-- config block hourly and emails Brandon once per new problem and once when
-- it is resolved. This table is its memory, so a restart or a second instance
-- does not email again.
--
--   arion.config_watch_problem   one row per problem episode:
--     problem_key        '<app>|<setting>|<state>' ('<app>|(health)|no_answer'
--                        for an app that did not answer)
--     app, setting_name, state   missing | unresolved | no_answer
--     first_seen_at, last_seen_at
--     misses             consecutive runs seen (no_answer alerts at 2)
--     alerted_at         the "new problem" email was queued
--     resolved_at        no longer seen
--     resolved_alerted_at  the "resolved" email was queued
--   UX_config_watch_problem_open  one OPEN row per problem_key
--
-- Names and states only: never a setting's value. Additive and re-run safe.

PRINT '[099] arion.config_watch_problem';
GO

IF OBJECT_ID('arion.config_watch_problem', 'U') IS NULL
BEGIN
  CREATE TABLE arion.config_watch_problem (
    problem_id           BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_config_watch_problem PRIMARY KEY,
    problem_key          NVARCHAR(300)  NOT NULL,
    app                  NVARCHAR(60)   NOT NULL,
    setting_name         NVARCHAR(200)  NOT NULL,
    state                NVARCHAR(20)   NOT NULL CONSTRAINT CK_config_watch_problem_state CHECK (state IN ('missing', 'unresolved', 'no_answer')),
    first_seen_at        DATETIMEOFFSET NOT NULL CONSTRAINT DF_config_watch_problem_first DEFAULT SYSDATETIMEOFFSET(),
    last_seen_at         DATETIMEOFFSET NOT NULL CONSTRAINT DF_config_watch_problem_last DEFAULT SYSDATETIMEOFFSET(),
    misses               INT            NOT NULL CONSTRAINT DF_config_watch_problem_misses DEFAULT 1,
    alerted_at           DATETIMEOFFSET NULL,
    resolved_at          DATETIMEOFFSET NULL,
    resolved_alerted_at  DATETIMEOFFSET NULL
  );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_config_watch_problem_open' AND object_id = OBJECT_ID('arion.config_watch_problem'))
  CREATE UNIQUE INDEX UX_config_watch_problem_open ON arion.config_watch_problem (problem_key) WHERE resolved_at IS NULL;
GO
