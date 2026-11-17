// lib/modelLearning.js - the sign-up stamp for "Opt out: don't use my data to
// make IDA smarter. (We never sell it; we just help IDA get better at helping
// you.)" (Brandon, 13 Nov 2026; platform-api migration 174).
//
// The box is on step A "Tell us about your business" of the website build a
// business does right after buying ARION (Portal src/arion/build/
// WebsiteBuildWizard.tsx, path self_serve), UNCHECKED: everyone is in unless
// they tick it. /onboarding/build/start sends it as modelLearningOptOut and this
// stamps it on the business, with the notice (the buyer saw the words) and
// where it came from ('signup'). The same file is oliver-api lib/modelLearning.js
// (the OLIVER/SPARK/STELLA sign-up); test/model-learning-signup.test.mjs pins it.
//
// NEVER FAILS THE SIGN-UP, AND FAILS SAFE: when the columns are not there or the
// write fails, model_learning_notice_at stays NULL, and LUMEN's learning
// population (services/il/learningPopulation.js) leaves a business with no
// notice OUT of pooled learning. A lost stamp can never put an opted-out
// business's data into a model.

/** Anything that reads as "yes, I ticked it" opts out; only a clear no (or nothing) is in. */
export function optOutFrom(value) {
  if (value === true || value === 1) return true;
  const s = String(value ?? "").trim().toLowerCase();
  return s === "true" || s === "1" || s === "on" || s === "yes";
}

// 16 Nov 2026 (Brandon, changed decision; platform-api migration 199): the box is now "Opt out of
// IDA Learning", and IDA Learning is ONE switch (core.tenants.ida_training_opt_in; the 174 column is
// its mirror). Where 199's columns are there, the stamp sets the switch and its mirror together and
// writes one consent-log row (changed_via 'signup', terms 2026-11-16.2), in one statement batch.
export const LEARNING_TERMS_VERSION = "2026-11-16.2";

export const STAMP_SIGNUP_MODEL_LEARNING_SQL = `IF COL_LENGTH('core.tenants', 'model_learning_opt_out') IS NULL
  SELECT CAST(-1 AS INT) AS stamped;
ELSE IF COL_LENGTH('core.tenants', 'ida_training_opt_in') IS NULL
  EXEC sp_executesql
    N'UPDATE core.tenants
         SET model_learning_opt_out = @optOut,
             model_learning_notice_at = SYSDATETIMEOFFSET(),
             model_learning_changed_at = SYSDATETIMEOFFSET(),
             model_learning_changed_by_user_id = NULL,
             model_learning_changed_by_org = NULL,
             model_learning_changed_via = N''signup''
       WHERE tenant_id = TRY_CONVERT(UNIQUEIDENTIFIER, @tid)
         AND (model_learning_notice_at IS NULL OR @optOut = 1);
      SELECT CAST(@@ROWCOUNT AS INT) AS stamped;',
    N'@optOut BIT, @tid NVARCHAR(64)', @optOut = @optOut, @tid = @tid;
ELSE
  EXEC sp_executesql
    N'SET XACT_ABORT ON;
      BEGIN TRANSACTION;
      UPDATE core.tenants
         SET model_learning_opt_out = @optOut,
             model_learning_notice_at = SYSDATETIMEOFFSET(),
             model_learning_changed_at = SYSDATETIMEOFFSET(),
             model_learning_changed_by_user_id = NULL,
             model_learning_changed_by_org = NULL,
             model_learning_changed_via = N''signup'',
             ida_training_opt_in = CASE WHEN @optOut = 1 THEN 0 ELSE 1 END,
             ida_training_changed_at = SYSDATETIMEOFFSET(),
             ida_training_changed_by_user_id = NULL,
             ida_training_terms_version = @terms
       WHERE tenant_id = TRY_CONVERT(UNIQUEIDENTIFIER, @tid)
         AND (model_learning_notice_at IS NULL OR @optOut = 1);
      DECLARE @n INT = @@ROWCOUNT;
      IF @n > 0
        INSERT INTO core.tenant_ida_training_consent_log
          (tenant_id, opted_in, changed_by_user_id, changed_by_name, changed_by_email, changed_by_role, changed_via, terms_version)
        VALUES (TRY_CONVERT(UNIQUEIDENTIFIER, @tid), CASE WHEN @optOut = 1 THEN 0 ELSE 1 END, NULL, N''Sign-up'', NULL, N''owner'', N''signup'', @terms);
      COMMIT TRANSACTION;
      SELECT CAST(@n AS INT) AS stamped;',
    N'@optOut BIT, @tid NVARCHAR(64), @terms NVARCHAR(20)', @optOut = @optOut, @tid = @tid, @terms = @terms;`;

// The business already exists here (the owner signed in first), so a first
// answer is stamped, and a later tick of the box always is (an opt-out wins);
// an unticked box never undoes a choice made in Settings > IDA.

/** Stamp the buyer's answer on the business. Returns { stamped, reason? }; never throws. */
export async function stampSignupModelLearning(pool, tenantId, optOut, { log = console } = {}) {
  const id = String(tenantId ?? "").trim().toUpperCase();
  if (!id || !pool) return { stamped: false, reason: "no_business" };
  try {
    const p = typeof pool === "function" ? await pool() : pool;
    const r = await p.request().input("tid", id).input("optOut", optOut ? 1 : 0).input("terms", LEARNING_TERMS_VERSION).query(STAMP_SIGNUP_MODEL_LEARNING_SQL);
    const n = Number(r?.recordset?.[0]?.stamped ?? 0);
    if (n > 0) return { stamped: true };
    const reason = n < 0 ? "column_missing" : "no_row";
    log?.warn?.(`[modelLearning] sign-up answer not stamped for ${id}: ${reason}${n < 0 ? " (platform-api migration 174 not applied); the business stays out of pooled learning" : ""}`);
    return { stamped: false, reason };
  } catch (e) {
    log?.warn?.(`[modelLearning] sign-up answer not stamped for ${id}: ${e?.message || e}; the business stays out of pooled learning`);
    return { stamped: false, reason: "error" };
  }
}
