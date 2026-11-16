// src/lib/argus/textOrigin.js - who wrote each stored text (16 Nov 2026).
//
// Every AI-written draft IDA stores or hands back gets one row in
// argus.ai_text_origin (migration 342): which vendor and model wrote it, the
// words exactly as written (draft_text), and later the words a person
// approved (approved_text) with whether they changed anything first
// (human_edited). IDA's own model may be trained only on human-written or
// approved final text, never on raw vendor text, so this ledger is what
// separates the two (SCOPE_IDA_OWN_AI_2026-11-16 B8). No screen reads it.
//
// NEVER BREAKS THE CALLER: every function swallows its own failure (one log
// line) and returns null. A tag that cannot be written must never stop a
// post, a campaign or a draft. Until migration 342 is on the database every
// function is a quiet no-op (probed once per process).
//
// Twin: LUMEN-API src/lib/argus/textOrigin.js (CJS). Keep the two in step.

import crypto from "crypto";
import sql from "mssql";

export const TABLE = "argus.ai_text_origin";
const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const VENDORS = Object.freeze(["claude", "openai", "gemini", "ida-basic", "human"]);
/** How far back an approval looks for the draft it came from, and how many drafts it weighs. */
export const MATCH_DAYS = 14;
export const MATCH_LIMIT = 25;
/** Word overlap at or above which a saved text is taken to be an edited version of a draft. */
export const EDITED_MATCH_MIN = 0.4;

/** The vendor name stored for an argus.ai_call_audit provider. PURE. Unknown providers return null: never guessed. */
export function vendorOf(provider) {
  const p = String(provider || "").trim().toLowerCase();
  if (p === "anthropic" || p === "claude") return "claude";
  if (p === "openai" || p === "gpt" || p === "chatgpt") return "openai";
  if (p === "google" || p === "gemini" || p === "vertex") return "gemini";
  if (p === "ida-basic" || p === "ida" || p === "ida_basic") return "ida-basic";
  if (p === "human") return "human";
  return null;
}

/** A campaign draft as one text: the subject line, then the body. PURE. */
export function campaignWords(subject, html) {
  return `${subject || ''}
${html || ''}`;
}

/** Words, lower case, one space between, for comparing. PURE. */
export function normalize(text) {
  return String(text == null ? "" : text).toLowerCase().replace(/\s+/g, " ").trim();
}

/** SHA-256 of the normalized text, hex. PURE. */
export function sha256(text) {
  return crypto.createHash("sha256").update(normalize(text), "utf8").digest("hex");
}

/** Share of words two texts have in common (0 to 1). PURE. */
export function overlap(a, b) {
  const A = new Set(normalize(a).split(" ").filter(Boolean));
  const B = new Set(normalize(b).split(" ").filter(Boolean));
  if (!A.size || !B.size) return 0;
  let both = 0;
  for (const w of A) if (B.has(w)) both += 1;
  return both / (A.size + B.size - both);
}

let _ready = null;
/** Is migration 342 on this database? Probed once; a failed probe is not cached. */
export async function originTableReady(pool) {
  if (_ready === true) return true;
  try {
    const r = await pool.request().query("SELECT OBJECT_ID('argus.ai_text_origin', 'U') AS id");
    _ready = r.recordset?.[0]?.id != null;
    return _ready;
  } catch (e) {
    return false;
  }
}
export function _resetForTests() { _ready = null; }

function warn(what, e) {
  console.warn(`[textOrigin] ${what}: ${e?.message || e}`);
}

/**
 * Record one AI-written draft. Returns the origin_id, or null when nothing was written.
 * @param {object} p { tenantId, kind, provider|vendor, model, callId, text, refTable, refId }
 */
export async function recordDraftOrigin(pool, { tenantId, kind, provider = null, vendor = null, model = null, callId = null, text, refTable = null, refId = null }) {
  try {
    const v = vendor || vendorOf(provider);
    if (!v || !VENDORS.includes(v)) return null;
    if (!GUID_RE.test(String(tenantId || ""))) return null;
    const words = text == null ? "" : String(text);
    if (!words.trim() || !kind) return null;
    if (!(await originTableReady(pool))) return null;
    const r = await pool.request()
      .input("tenant_id", sql.UniqueIdentifier, tenantId)
      .input("kind", sql.NVarChar(40), String(kind).slice(0, 40))
      .input("ref_table", sql.NVarChar(80), refTable)
      .input("ref_id", sql.NVarChar(64), refId == null ? null : String(refId).slice(0, 64))
      .input("vendor", sql.NVarChar(20), v)
      .input("model", sql.NVarChar(64), model ? String(model).slice(0, 64) : null)
      .input("call_id", sql.UniqueIdentifier, callId && GUID_RE.test(String(callId)) ? callId : null)
      .input("draft", sql.NVarChar(sql.MAX), words)
      .input("sha", sql.Char(64), sha256(words))
      .query(`INSERT INTO ${TABLE}
                (tenant_id, content_kind, ref_table, ref_id, origin_vendor, origin_model, call_id, draft_text, draft_sha256)
              OUTPUT INSERTED.origin_id
              VALUES (@tenant_id, @kind, @ref_table, @ref_id, @vendor, @model, @call_id, @draft, @sha)`);
    return r.recordset?.[0]?.origin_id || null;
  } catch (e) {
    warn("draft not tagged", e);
    return null;
  }
}

/**
 * A person approved this text. Finds the draft it came from and writes the final beside it.
 * Order: the row for this stored item (refTable + refId), a draft with the same words,
 * the most similar recent draft of the same kind (a person edited it), and with none a
 * "human" row holds it (a person wrote it). Returns { origin_id, vendor, human_edited } or null.
 * @param {object} p { tenantId, kind, text, approvedBy, refTable, refId, matchByText, humanEdited, noDraft: "human" | "skip" }
 */
export async function recordApprovedFinal(pool, { tenantId, kind, text, approvedBy = null, refTable = null, refId = null, matchByText = true, humanEdited = null, noDraft = "human" }) {
  try {
    if (!GUID_RE.test(String(tenantId || ""))) return null;
    const finalText = text == null ? "" : String(text);
    if (!finalText.trim() || !kind) return null;
    if (!(await originTableReady(pool))) return null;
    const by = approvedBy ? String(approvedBy).slice(0, 256) : null;
    const rid = refId == null ? null : String(refId).slice(0, 64);
    const finalSha = sha256(finalText);

    let row = null;
    if (refTable && rid) {
      const r = await pool.request()
        .input("tenant_id", sql.UniqueIdentifier, tenantId)
        .input("ref_table", sql.NVarChar(80), refTable)
        .input("ref_id", sql.NVarChar(64), rid)
        .query(`SELECT TOP 1 origin_id, origin_vendor, draft_text FROM ${TABLE}
                 WHERE tenant_id = @tenant_id AND ref_table = @ref_table AND ref_id = @ref_id
                   AND approved_at IS NULL AND draft_text IS NOT NULL
                 ORDER BY created_at DESC`);
      row = r.recordset?.[0] || null;
    }
    if (!row && matchByText) {
      const r = await pool.request()
        .input("tenant_id", sql.UniqueIdentifier, tenantId)
        .input("kind", sql.NVarChar(40), String(kind).slice(0, 40))
        .input("sha", sql.Char(64), finalSha)
        .input("days", sql.Int, MATCH_DAYS)
        .input("n", sql.Int, MATCH_LIMIT)
        .query(`SELECT TOP (@n) origin_id, origin_vendor, draft_text, draft_sha256 FROM ${TABLE}
                 WHERE tenant_id = @tenant_id AND content_kind = @kind
                   AND approved_at IS NULL AND draft_text IS NOT NULL
                   AND created_at >= DATEADD(DAY, -@days, SYSUTCDATETIME())
                 ORDER BY CASE WHEN draft_sha256 = @sha THEN 0 ELSE 1 END, created_at DESC`);
      let best = null;
      let bestScore = 0;
      for (const c of r.recordset || []) {
        const score = c.draft_sha256 === finalSha ? 1 : overlap(c.draft_text, finalText);
        if (score > bestScore) { best = c; bestScore = score; }
      }
      if (best && bestScore >= EDITED_MATCH_MIN) row = best;
    }

    if (row) {
      // The caller's own word on whether a person changed it wins (it saw every field); else the words are compared.
      const edited = typeof humanEdited === "boolean" ? humanEdited : sha256(row.draft_text) !== finalSha;
      await pool.request()
        .input("id", sql.UniqueIdentifier, row.origin_id)
        .input("edited", sql.Bit, edited ? 1 : 0)
        .input("final", sql.NVarChar(sql.MAX), finalText)
        .input("by", sql.NVarChar(256), by)
        .input("ref_table", sql.NVarChar(80), refTable)
        .input("ref_id", sql.NVarChar(64), rid)
        .query(`UPDATE ${TABLE}
                   SET human_edited = @edited, approved_text = @final, approved_by = @by, approved_at = SYSUTCDATETIME(),
                       ref_table = COALESCE(ref_table, @ref_table), ref_id = COALESCE(ref_id, @ref_id)
                 WHERE origin_id = @id AND approved_at IS NULL`);
      return { origin_id: row.origin_id, vendor: row.origin_vendor, human_edited: edited };
    }

    // No draft behind it. A person's own wording is a "human" row; an item an AI agent drafted before this ledger
    // existed (noDraft: "skip") has an unknown origin and is left for the audit-log back-fill, never called human.
    if (noDraft === "skip") return null;
    const ins = await pool.request()
      .input("tenant_id", sql.UniqueIdentifier, tenantId)
      .input("kind", sql.NVarChar(40), String(kind).slice(0, 40))
      .input("ref_table", sql.NVarChar(80), refTable)
      .input("ref_id", sql.NVarChar(64), rid)
      .input("final", sql.NVarChar(sql.MAX), finalText)
      .input("by", sql.NVarChar(256), by)
      .query(`INSERT INTO ${TABLE}
                (tenant_id, content_kind, ref_table, ref_id, origin_vendor, human_edited, approved_text, approved_by, approved_at)
              OUTPUT INSERTED.origin_id
              VALUES (@tenant_id, @kind, @ref_table, @ref_id, 'human', 0, @final, @by, SYSUTCDATETIME())`);
    return { origin_id: ins.recordset?.[0]?.origin_id || null, vendor: "human", human_edited: false };
  } catch (e) {
    warn("approval not tagged", e);
    return null;
  }
}

