// ARGUS AI credit endpoints — balance, usage, manual grant, action pricing
// admin. Mounted at /argus on arion-api. Auth + tenant resolution applied
// by the parent router; this file only handles the credit/audit logic.
//
// Routes:
//   GET    /argus/balance                  current balance + monthly allocation
//   GET    /argus/usage?days=30            usage rollup by action_type
//   POST   /argus/grant                    founder-only: issue a credit grant
//   GET    /argus/pricing                  the actions, with what each typically uses (real cost)
//   GET    /argus/expected-share?action=X  the share of this month's usage one job of X typically uses
//   PATCH  /argus/pricing/:action_type     founder-only: outlier cap, on/off, words (credits_per_call is retired)
//   GET    /argus/margin?days=30           founder-only: real cost per call type, margin by plan (the peg)

import express from "express";
import sql from "mssql";
import { getServicesPool } from "../db/servicesPool.js";
import { getPlatformPool } from "../db/platformPool.js";
import { calculatePool } from "../lib/argus/poolCalculator.js";
import { getBalance, typicalCredits, expectedShare } from "../lib/argus/callWrapper.js";
import { argusTables } from "../lib/argus/tables.js";
import { resolveFounderFacts } from "../lib/founderClient.js";
import { marginReport } from "../lib/argus/marginModel.js";

const router = express.Router();

// OWNER SPLIT (10 Nov 2026): these are founder screens (credit grants, the
// pricing editor, the margin report), so they ask about the PERSON's founder
// platform role (platform-api lib/founder.js, via lib/founderClient.js) —
// never "is this request inside Intelligent Analytics". An IA team member
// without the role gets 403; the founder gets in from any business.
export const argusFounderDeps = { resolveFounderFacts };

/** Sends the refusal and returns true unless the caller holds the founder role. */
async function refuseUnlessFounder(req, res, message) {
  try {
    const facts = await argusFounderDeps.resolveFounderFacts(req.auth || null);
    if (facts?.is_founder === true) return false;
    res.status(403).json({ error: message ? { code: "forbidden", message } : { code: "forbidden" } });
  } catch (e) {
    console.error("[argus] founder check unavailable:", e?.message || e);
    res.status(503).json({ error: { code: "founder_lookup_unavailable" } });
  }
  return true;
}

// ─── GET /argus/balance ────────────────────────────────────────────────
// Returns current balance + monthly allocation + status hint for badge color.
router.get("/balance", async (req, res) => {
  try {
    const tenantId = req.tenant.tenantId;
    const pool = await getServicesPool();
    const bal = await getBalance(pool, tenantId);

    // Tier sniff — read tenant's products + tiers from core.tenants.
    // For now we read the single subscription_tier column (legacy). When
    // multi-product tier breakdown ships, expand this to a per-product join.
    //
    // MUST use the PLATFORM pool. The old comment here claimed "platform-side
    // core.tenants is mirrored" into iadm_services — it is not. A core.tenants
    // table does exist there, but it is a stale subset WITHOUT
    // subscription_tier, so this query threw on every call and the balance
    // badge fell through to its catch. Same defect class as the 2026-08-17
    // cxBilling outage; see scripts/lint-crossdb-tenants.mjs in oliver-api.
    const platformPool = await getPlatformPool();
    const tr = await platformPool.request()
      .input("tid", sql.UniqueIdentifier, tenantId)
      .query(`SELECT TOP 1 subscription_tier FROM core.tenants WHERE tenant_id=@tid`);
    const tier = tr.recordset[0]?.subscription_tier || "lite";

    const calc = calculatePool([tier]);
    // % of monthly allocation remaining drives the badge color tier.
    let badge = "red";
    if (calc.monthly_credits > 0) {
      const pct = Number(bal.balance) / calc.monthly_credits;
      badge = pct >= 0.5 ? "green" : pct >= 0.2 ? "yellow" : "red";
    } else if (Number(bal.balance) > 0) {
      badge = "green"; // Lite tenant who purchased a pack
    }

    res.json({
      data: {
        tenant_id: tenantId,
        balance: Number(bal.balance),
        lifetime_granted: Number(bal.lifetime_granted),
        lifetime_spent: Number(bal.lifetime_spent),
        lifetime_refunded: Number(bal.lifetime_refunded),
        monthly_allocation: calc.monthly_credits,
        pool_base: calc.base,
        pool_bonus: calc.bonus,
        base_tier: calc.base_tier,
        badge_color: badge,
      },
    });
  } catch (err) {
    console.error("[argus/balance]", err);
    res.status(500).json({ error: { code: "balance_error", message: err.message } });
  }
});

// ─── GET /argus/usage ──────────────────────────────────────────────────
// Returns usage rollup by action_type for the date range.
router.get("/usage", async (req, res) => {
  try {
    const tenantId = req.tenant.tenantId;
    const days = Math.max(1, Math.min(365, Number(req.query.days || 30)));
    const pool = await getServicesPool();
    const T = await argusTables(pool);
    const r = await pool.request()
      .input("tid", sql.UniqueIdentifier, tenantId)
      .input("days", sql.Int, days)
      .query(`
        SELECT action_type,
               COUNT(*) AS call_count,
               SUM(credits_charged) AS credits_spent,
               SUM(cost_basis_usd) AS cost_basis_total,
               SUM(CASE WHEN outlier_refunded=1 THEN 1 ELSE 0 END) AS refunded_count
          FROM ${T.AI_CALL_AUDIT}
         WHERE tenant_id = @tid
           AND created_at > DATEADD(day, -@days, SYSUTCDATETIME())
         GROUP BY action_type
         ORDER BY credits_spent DESC
      `);
    res.json({ data: { days, by_action: r.recordset } });
  } catch (err) {
    console.error("[argus/usage]", err);
    res.status(500).json({ error: { code: "usage_error", message: err.message } });
  }
});

// ─── POST /argus/grant ─────────────────────────────────────────────────
// Founder-only manual credit grant. Used for: refunds (already auto), promos,
// service recovery credits, monthly allocation backfills.
router.post("/grant", async (req, res) => {
  try {
    if (await refuseUnlessFounder(req, res, "Founder-only")) return;
    const { tenant_id, credits, grant_type, notes, expires_at } = req.body || {};
    if (!tenant_id || !Number.isInteger(Number(credits))) {
      return res.status(400).json({ error: { code: "bad_request", message: "tenant_id + integer credits required" } });
    }
    // 2026-06-27 (M-03) Reject body-supplied tenant_id that doesn't match the session tenant to prevent cross-tenant grant minting.
    if (String(tenant_id).toUpperCase() !== String(req.tenant.tenantId).toUpperCase()) {
      return res.status(403).json({ error: { code: "TENANT_MISMATCH" } });
    }
    const pool = await getServicesPool();
    const T = await argusTables(pool);
    // Consolidated schema calls the grant-type column plan_key (values are
    // the same vocabulary: founder_grant / pack_purchase_* / auto_topoff).
    const typeCol = T.consolidated ? "plan_key" : "grant_type";
    const r = await pool.request()
      .input("tid",     sql.UniqueIdentifier, tenant_id)
      .input("credits", sql.Int,              Number(credits))
      .input("type",    sql.NVarChar(64),     grant_type || "founder_grant")
      .input("notes",   sql.NVarChar(500),    notes || null)
      .input("exp",     sql.DateTime2,        expires_at ? new Date(expires_at) : null)
      .query(`INSERT INTO ${T.CREDIT_GRANT}
                (tenant_id, credits, ${typeCol}, notes, expires_at)
              OUTPUT INSERTED.grant_id
              VALUES (@tid, @credits, @type, @notes, @exp)`);
    res.json({ data: { grant_id: r.recordset[0].grant_id } });
  } catch (err) {
    console.error("[argus/grant]", err);
    res.status(500).json({ error: { code: "grant_error", message: err.message } });
  }
});

// ─── GET /argus/pricing ────────────────────────────────────────────────
// The actions that may run, each with what it typically uses (the usage
// model, 21 Oct 2026): typical_credits is the average REAL cost of its calls
// in the last 90 days through the peg (lib/argus/usageModel.js), null with no
// history. Internal numbers: the Portal turns them into "about N blog posts a
// month" and shares of the pool, never a credit count. credits_per_call is
// kept for the founder's margin page only; nothing charges it.
router.get("/pricing", async (_req, res) => {
  try {
    const pool = await getServicesPool();
    const T = await argusTables(pool);
    const r = await pool.request().query(`
      SELECT action_type, credits_per_call, description, outlier_cap_usd, is_active, updated_at
        FROM ${T.ACTION_PRICING}
       WHERE is_active = 1
       ORDER BY action_type ASC
    `);
    let typical = new Map();
    try { typical = await typicalCredits(pool, r.recordset.map((x) => x.action_type)); } catch (err) {
      console.warn("[argus/pricing] typical use unreadable:", err?.message);
    }
    res.json({ data: r.recordset.map((row) => ({
      ...row,
      typical_credits: typical.get(row.action_type)?.credits ?? null,
      typical_calls: typical.get(row.action_type)?.calls ?? 0,
    })) });
  } catch (err) {
    console.error("[argus/pricing]", err);
    res.status(500).json({ error: { code: "pricing_error", message: err.message } });
  }
});

// ─── GET /argus/expected-share?action=site_initial_build ──────────────
// Before a big job: the share of this business's monthly AI usage one job of
// this kind typically uses, from the real cost of past jobs of the kind.
// { action_type, percent, basis: history | no_history | no_pool, calls }.
// Never a credit count.
const ACTION_RE = /^[a-z0-9_.]{1,64}$/;
router.get("/expected-share", async (req, res) => {
  try {
    const action = String(req.query.action || "");
    if (!ACTION_RE.test(action)) return res.status(400).json({ error: { code: "bad_action", message: "Which kind of job?" } });
    const pool = await getServicesPool();
    const share = await expectedShare(pool, req.tenant.tenantId, action);
    res.json({ data: share });
  } catch (err) {
    console.error("[argus/expected-share]", err);
    res.status(500).json({ error: { code: "share_error", message: err.message } });
  }
});

// ─── PATCH /argus/pricing/:action_type ─────────────────────────────────
// Founder-only: edit per-action credit pricing. Takes effect next call.
router.patch("/pricing/:action_type", async (req, res) => {
  try {
    if (await refuseUnlessFounder(req, res)) return;
    const { action_type } = req.params;
    const { credits_per_call, outlier_cap_usd, description, is_active } = req.body || {};
    // 22 Oct 2026: a call's credits are its real cost through the peg
    // (lib/argus/usageModel.js); nothing reads credits_per_call to charge.
    // Editing it changed nothing, so it is refused rather than silently kept.
    if (credits_per_call !== undefined) {
      return res.status(400).json({ error: { code: "credits_per_call_retired", message: "Credits follow real cost now; there is no per-call price to edit." } });
    }
    const pool = await getServicesPool();
    const T = await argusTables(pool);

    const sets = [];
    const rq = pool.request().input("at", sql.NVarChar(64), action_type);
    if (outlier_cap_usd !== undefined)  { sets.push("outlier_cap_usd=@ocu");  rq.input("ocu", sql.Decimal(10,4), Number(outlier_cap_usd)); }
    if (description !== undefined)       { sets.push("description=@d");        rq.input("d",   sql.NVarChar(500), description); }
    if (is_active !== undefined)         { sets.push("is_active=@ia");          rq.input("ia",  sql.Bit, is_active ? 1 : 0); }
    if (sets.length === 0) return res.status(400).json({ error: { code: "no_changes" } });
    sets.push("updated_at=SYSUTCDATETIME()");

    rq.input("uid", sql.UniqueIdentifier, req.user?.userId || null);
    sets.push("updated_by=@uid");

    await rq.query(`UPDATE ${T.ACTION_PRICING} SET ${sets.join(", ")} WHERE action_type=@at`);
    res.json({ data: { action_type, updated: true } });
  } catch (err) {
    console.error("[argus/pricing/patch]", err);
    res.status(500).json({ error: { code: "patch_error", message: err.message } });
  }
});

// ─── GET /argus/margin ──────────────────────────────────────────────────
// Founder-only. 22 Oct 2026: under the real-cost peg (lib/argus/usageModel.js:
// credits are real cost) the margin belongs to the plan the credits were sold in, not to
// an action. Answers the real cost per call type (every call, the ones that
// charged nothing included) and the margin by plan if the month is used in
// full (lib/argus/marginModel.js). It used to price every credit at $0.10.
export const MARGIN_SQL = (T) => `
  SELECT
    a.action_type,
    COUNT(*) AS call_count,
    SUM(CASE WHEN a.outlier_refunded = 1 THEN 0 ELSE a.credits_charged END) AS credits_charged,
    SUM(ISNULL(a.cost_basis_usd, 0)) AS cost_basis_total,
    -- What we paid for and charged nothing for: a failed answer, a free job,
    -- an outlier refunded.
    SUM(CASE WHEN a.credits_charged = 0 OR a.outlier_refunded = 1 THEN ISNULL(a.cost_basis_usd, 0) ELSE 0 END) AS unbilled_cost,
    SUM(CASE WHEN a.outlier_refunded = 1 THEN 1 ELSE 0 END) AS outlier_count
  FROM ${T.AI_CALL_AUDIT} a
  WHERE a.created_at > DATEADD(day, -@days, SYSUTCDATETIME())
  GROUP BY a.action_type`;
export const marginDeps = { getServicesPool };
router.get("/margin", async (req, res) => {
  try {
    if (await refuseUnlessFounder(req, res)) return;
    const days = Math.max(1, Math.min(365, Number(req.query.days || 30)));
    const pool = await marginDeps.getServicesPool();
    const T = await argusTables(pool);
    const r = await pool.request()
      .input("days", sql.Int, days)
      .query(MARGIN_SQL(T));
    res.json({ data: marginReport(r.recordset, days) });
  } catch (err) {
    console.error("[argus/margin]", err);
    res.status(500).json({ error: { code: "margin_error", message: err.message } });
  }
});

// The automatic top-up (GET/PATCH /argus/auto-topoff) is gone (21 Oct 2026,
// SCOPE_USAGE_POOL_AGENTS_SALES_ADDON_2026-10-21 section 2): nothing is ever
// charged automatically. At 100% work waits until next month, a bigger plan
// or a boost bought through an OLIVER checkout.

export default router;
