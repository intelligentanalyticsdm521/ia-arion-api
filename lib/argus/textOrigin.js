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
//
// 16 Nov 2026 (feat/training-controls-1116, migration 344): HOW the words arrived.
// The editors (Website Studio posts, the blog draft editor, the social composer,
// the email composer) count typed and pasted characters and send them with a save
// (parseTextEntry). entryMethodOf turns that into typed | mixed | pasted; text that
// arrived mostly by ONE paste is "pasted": nobody can say who wrote it, so it is
// stored with origin "pasted" (pasted/unknown), never "human", and it is never
// training-eligible (LUMEN src/lib/argus/trainingEligibility.js). Before migration
// 344 a pasted text is not tagged at all rather than tagged as a person's.

import crypto from "crypto";
import sql from "mssql";

export const TABLE = "argus.ai_text_origin";
const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// grok and unknown (16 Nov 2026, AI hand-off batches, migration 345): a person's own connected app may be Grok,
// or an app that does not say who made it ("unknown": never guessed, never called a person's words). pasted from 344.
export const VENDORS = Object.freeze(["claude", "openai", "gemini", "grok", "ida-basic", "human", "pasted", "unknown"]);
/** How a text reached IDA (migration 345's via): a connected app, an import, our own seeding, IDA, a person. */
export const VIAS = Object.freeze(["connected_app", "import", "seed", "ida", "person"]);
/** How far back an approval looks for the draft it came from, and how many drafts it weighs. */
export const MATCH_DAYS = 14;
export const MATCH_LIMIT = 25;
/** Word overlap at or above which a saved text is taken to be an edited version of a draft. */
export const EDITED_MATCH_MIN = 0.4;
/** How the words of a save arrived, from the editor's own count (migration 344). */
export const ENTRY_METHODS = Object.freeze(["typed", "mixed", "pasted"]);
/** One paste at least this share of the saved text = it arrived "mostly by one paste". */
export const PASTE_MOSTLY = 0.5;
/** Largest count an editor may report (anything bigger is not a real count). */
const ENTRY_MAX = 10000000;

/**
 * The editor's count from a request body: { typed, pasted, largestPaste }, each a whole
 * number of characters. Anything else is null (no count = nothing claimed). PURE.
 */
export function parseTextEntry(raw) {
  if (!raw || typeof raw !== "object") return null;
  const n = (v) => (Number.isInteger(v) && v >= 0 && v <= ENTRY_MAX ? v : null);
  const typed = n(raw.typed);
  const pasted = n(raw.pasted);
  const largestPaste = n(raw.largestPaste);
  if (typed === null || pasted === null || largestPaste === null || largestPaste > pasted) return null;
  return { typed, pasted, largestPaste };
}

/**
 * typed | mixed | pasted, with the pasted share, for the saved text. "pasted" = one paste
 * is at least PASTE_MOSTLY of the saved text; "mixed" = something was pasted; "typed" =
 * nothing was. Null when there is no count or no text. PURE.
 */
export function entryMethodOf(entry, text) {
  const e = parseTextEntry(entry);
  if (!e) return null;
  const len = normalize(text).length;
  if (!len) return null;
  const total = e.typed + e.pasted;
  const pastedShare = total ? Math.round(Math.min(1, e.pasted / total) * 1000) / 1000 : 0;
  if (e.largestPaste >= PASTE_MOSTLY * len) return { method: "pasted", pastedShare: Math.max(pastedShare, 0.5) };
  if (e.pasted > 0) return { method: "mixed", pastedShare };
  if (e.typed > 0) return { method: "typed", pastedShare: 0 };
  return null;
}

/** The stricter of two entry methods (pasted beats mixed beats typed). PURE. */
export function worseEntry(a, b) {
  const rank = (m) => (m ? ENTRY_METHODS.indexOf(m) : -1);
  return rank(a) >= rank(b) ? (a || null) : (b || null);
}

/** The vendor name stored for an argus.ai_call_audit provider. PURE. Unknown providers return null: never guessed. */
export function vendorOf(provider) {
  const p = String(provider || "").trim().toLowerCase();
  if (p === "anthropic" || p === "claude") return "claude";
  if (p === "openai" || p === "gpt" || p === "chatgpt") return "openai";
  if (p === "google" || p === "gemini" || p === "vertex") return "gemini";
  if (p === "xai" || p === "x.ai" || p === "grok") return "grok";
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
let _entryReady = null;
/** Is migration 344 (entry_method, pasted_share, origin "pasted") on this database? Probed once. */
export async function entryColumnsReady(pool) {
  if (_entryReady === true) return true;
  try {
    const r = await pool.request().query("SELECT COL_LENGTH('argus.ai_text_origin', 'entry_method') AS n");
    _entryReady = r.recordset?.[0]?.n != null;
    return _entryReady;
  } catch (e) {
    return false;
  }
}
let _batchCols = null;
/** Has migration 345 added batch_id and via? Probed once; a failed probe is not cached. */
export async function batchColumnsReady(pool) {
  if (_batchCols === true) return true;
  try {
    const r = await pool.request().query("SELECT COL_LENGTH('argus.ai_text_origin', 'batch_id') AS b, COL_LENGTH('argus.ai_text_origin', 'via') AS v");
    _batchCols = r.recordset?.[0]?.b != null && r.recordset?.[0]?.v != null;
    return _batchCols;
  } catch (e) {
    return false;
  }
}
export function _resetForTests() { _ready = null; _entryReady = null; _batchCols = null; }

function warn(what, e) {
  console.warn(`[textOrigin] ${what}: ${e?.message || e}`);
}

/**
 * Record one AI-written draft. Returns the origin_id, or null when nothing was written.
 * @param {object} p { tenantId, kind, provider|vendor, model, callId, text, refTable, refId, batchId, via }
 *   batchId / via: the AI hand-off batch it came in (migration 345); kept only once 345 is on the database.
 */
export async function recordDraftOrigin(pool, { tenantId, kind, provider = null, vendor = null, model = null, callId = null, text, refTable = null, refId = null, batchId = null, via = null }) {
  try {
    const v = vendor || vendorOf(provider);
    if (!v || !VENDORS.includes(v)) return null;
    if (!GUID_RE.test(String(tenantId || ""))) return null;
    const words = text == null ? "" : String(text);
    if (!words.trim() || !kind) return null;
    if (!(await originTableReady(pool))) return null;
    // The batch columns (345) are written only when they exist; before that the row is written as 342 has it.
    const wantBatch = (batchId && GUID_RE.test(String(batchId))) || (via && VIAS.includes(via));
    const withBatch = wantBatch ? await batchColumnsReady(pool) : false;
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
      .input("batch_id", sql.UniqueIdentifier, withBatch && batchId && GUID_RE.test(String(batchId)) ? batchId : null)
      .input("via", sql.NVarChar(20), withBatch && VIAS.includes(via) ? via : null)
      .query(`INSERT INTO ${TABLE}
                (tenant_id, content_kind, ref_table, ref_id, origin_vendor, origin_model, call_id, draft_text, draft_sha256${withBatch ? ", batch_id, via" : ""})
              OUTPUT INSERTED.origin_id
              VALUES (@tenant_id, @kind, @ref_table, @ref_id, @vendor, @model, @call_id, @draft, @sha${withBatch ? ", @batch_id, @via" : ""})`);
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
 * @param {object} p { tenantId, kind, text, approvedBy, refTable, refId, matchByText, humanEdited, noDraft: "human" | "skip",
 *   entry: the editor's count ({ typed, pasted, largestPaste }; parseTextEntry) }
 * A save whose words arrived mostly by one paste, with no draft behind it, is origin "pasted", never "human".
 */
export async function recordApprovedFinal(pool, { tenantId, kind, text, approvedBy = null, refTable = null, refId = null, matchByText = true, humanEdited = null, noDraft = "human", entry = null }) {
  try {
    if (!GUID_RE.test(String(tenantId || ""))) return null;
    const finalText = text == null ? "" : String(text);
    if (!finalText.trim() || !kind) return null;
    if (!(await originTableReady(pool))) return null;
    const by = approvedBy ? String(approvedBy).slice(0, 256) : null;
    const rid = refId == null ? null : String(refId).slice(0, 64);
    const finalSha = sha256(finalText);
    const how = entryMethodOf(entry, finalText);
    const entryReady = how ? await entryColumnsReady(pool) : false;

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
      const req = pool.request()
        .input("id", sql.UniqueIdentifier, row.origin_id)
        .input("edited", sql.Bit, edited ? 1 : 0)
        .input("final", sql.NVarChar(sql.MAX), finalText)
        .input("by", sql.NVarChar(256), by)
        .input("ref_table", sql.NVarChar(80), refTable)
        .input("ref_id", sql.NVarChar(64), rid);
      // How the final arrived (migration 344): the stricter of what the draft's edits said and this save.
      const setEntry = how && entryReady
        ? `, entry_method = CASE WHEN entry_method = 'pasted' OR @entry = 'pasted' THEN 'pasted' WHEN entry_method = 'mixed' OR @entry = 'mixed' THEN 'mixed' ELSE @entry END,
                       pasted_share = CASE WHEN pasted_share IS NULL OR pasted_share < @share THEN @share ELSE pasted_share END`
        : "";
      if (setEntry) req.input("entry", sql.NVarChar(10), how.method).input("share", sql.Decimal(4, 3), how.pastedShare);
      await req.query(`UPDATE ${TABLE}
                   SET human_edited = @edited, approved_text = @final, approved_by = @by, approved_at = SYSUTCDATETIME(),
                       ref_table = COALESCE(ref_table, @ref_table), ref_id = COALESCE(ref_id, @ref_id)${setEntry}
                 WHERE origin_id = @id AND approved_at IS NULL`);
      return { origin_id: row.origin_id, vendor: row.origin_vendor, human_edited: edited, entry: how ? how.method : null };
    }

    // No draft behind it. A person's own wording is a "human" row; an item an AI agent drafted before this ledger
    // existed (noDraft: "skip") has an unknown origin and is left for the audit-log back-fill, never called human.
    if (noDraft === "skip") return null;
    // Pasted as one block: who wrote it is unknown. Stored as "pasted" (migration 344); before 344, not tagged at
    // all, because the only other choice would call it a person's own words.
    const pasted = how?.method === "pasted";
    if (pasted && !entryReady) return null;
    const vendor = pasted ? "pasted" : "human";
    // The same item saved again (a post edited and saved twice): its row is brought up to date, never a second row.
    if (refTable && rid) {
      const prev = await pool.request()
        .input("tenant_id", sql.UniqueIdentifier, tenantId)
        .input("ref_table", sql.NVarChar(80), refTable)
        .input("ref_id", sql.NVarChar(64), rid)
        .query(`SELECT TOP 1 origin_id, origin_vendor${entryReady ? ", entry_method" : ""} FROM ${TABLE}
                 WHERE tenant_id = @tenant_id AND ref_table = @ref_table AND ref_id = @ref_id
                   AND origin_vendor IN ('human', 'pasted') AND approved_at IS NOT NULL
                 ORDER BY approved_at DESC`);
      const p = prev.recordset?.[0];
      if (p) {
        const v2 = p.origin_vendor === "pasted" || pasted ? "pasted" : "human";
        if (v2 === "pasted" && !entryReady) return null;
        const req = pool.request()
          .input("id", sql.UniqueIdentifier, p.origin_id)
          .input("vendor", sql.NVarChar(20), v2)
          .input("final", sql.NVarChar(sql.MAX), finalText)
          .input("by", sql.NVarChar(256), by);
        const setEntry = how && entryReady ? ", entry_method = @entry, pasted_share = @share" : "";
        if (setEntry) req.input("entry", sql.NVarChar(10), worseEntry(p.entry_method, how.method)).input("share", sql.Decimal(4, 3), how.pastedShare);
        await req.query(`UPDATE ${TABLE}
                            SET origin_vendor = @vendor, approved_text = @final, approved_by = @by, approved_at = SYSUTCDATETIME()${setEntry}
                          WHERE origin_id = @id`);
        return { origin_id: p.origin_id, vendor: v2, human_edited: false, entry: how ? how.method : null };
      }
    }
    const ins = pool.request()
      .input("tenant_id", sql.UniqueIdentifier, tenantId)
      .input("kind", sql.NVarChar(40), String(kind).slice(0, 40))
      .input("ref_table", sql.NVarChar(80), refTable)
      .input("ref_id", sql.NVarChar(64), rid)
      .input("vendor", sql.NVarChar(20), vendor)
      .input("final", sql.NVarChar(sql.MAX), finalText)
      .input("by", sql.NVarChar(256), by);
    const withEntry = how && entryReady;
    if (withEntry) ins.input("entry", sql.NVarChar(10), how.method).input("share", sql.Decimal(4, 3), how.pastedShare);
    const out = await ins.query(`INSERT INTO ${TABLE}
                (tenant_id, content_kind, ref_table, ref_id, origin_vendor, human_edited, approved_text, approved_by, approved_at${withEntry ? ", entry_method, pasted_share" : ""})
              OUTPUT INSERTED.origin_id
              VALUES (@tenant_id, @kind, @ref_table, @ref_id, @vendor, 0, @final, @by, SYSUTCDATETIME()${withEntry ? ", @entry, @share" : ""})`);
    return { origin_id: out.recordset?.[0]?.origin_id || null, vendor, human_edited: false, entry: how ? how.method : null };
  } catch (e) {
    warn("approval not tagged", e);
    return null;
  }
}

/**
 * A person edited a stored AI draft (not approved yet) and saved it: note how the words arrived on
 * that draft's row, the stricter of what was there and this save. Returns the method written or null.
 * @param {object} p { tenantId, refTable, refId, text, entry }
 */
export async function recordTextEntry(pool, { tenantId, refTable, refId, text, entry }) {
  try {
    if (!GUID_RE.test(String(tenantId || "")) || !refTable || refId == null) return null;
    const how = entryMethodOf(entry, text);
    if (!how) return null;
    if (!(await originTableReady(pool)) || !(await entryColumnsReady(pool))) return null;
    const r = await pool.request()
      .input("tenant_id", sql.UniqueIdentifier, tenantId)
      .input("ref_table", sql.NVarChar(80), refTable)
      .input("ref_id", sql.NVarChar(64), String(refId).slice(0, 64))
      .input("entry", sql.NVarChar(10), how.method)
      .input("share", sql.Decimal(4, 3), how.pastedShare)
      .query(`UPDATE ${TABLE}
                 SET entry_method = CASE WHEN entry_method = 'pasted' OR @entry = 'pasted' THEN 'pasted' WHEN entry_method = 'mixed' OR @entry = 'mixed' THEN 'mixed' ELSE @entry END,
                     pasted_share = CASE WHEN pasted_share IS NULL OR pasted_share < @share THEN @share ELSE pasted_share END
               WHERE origin_id = (SELECT TOP 1 origin_id FROM ${TABLE}
                                   WHERE tenant_id = @tenant_id AND ref_table = @ref_table AND ref_id = @ref_id AND approved_at IS NULL
                                   ORDER BY created_at DESC)`);
    return r.rowsAffected?.[0] ? how.method : null;
  } catch (e) {
    warn("entry not noted", e);
    return null;
  }
}
