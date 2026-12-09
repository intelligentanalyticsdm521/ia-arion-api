// routes/arion/contentAgentEdit.js - the owner changes a waiting draft's words
// without approving it (27 Oct 2026, SCOPE_DRAFT_PREVIEW_AND_BUILDER_EDIT).
//
//   PATCH /arion/content-agent/output/:id
//   { title?, body_markdown?, body_html?, meta_description?,
//     captions?: { facebook?, instagram?, linkedin? } }
//   -> { data: { output_id, changed: [field], detail, row } }
//      (row: the draft as Needs you shows it, lib/agents/activity.js; detail is row.detail)
//
// Edit in Needs you, the post editor and Social Studio save here; Approve stays
// on POST /arion/content-agent/queue/:id/approve. Mounted at /content-agent
// beside routes/arion/contentAgent.js (routes/arion.js), so it sits behind the
// same chain: requireAuth -> tenantResolution -> requireArionAccess ->
// arionRouteFeatures. It is its own router because the review router carries
// a propose-only guard (test/content-agent-propose-only.test.js) that refuses
// any PATCH door there, which is about code proposals, not an owner's words.
//
// The business is req.tenant.tenantId, never a body field or route param.
// lib/contentAgent/ownerEdit.js says where each edit goes and what is refused.

import { Router } from 'express';
import { getServicesPool } from '../../db/servicesPool.js';
import { saveOwnerEdit } from '../../lib/contentAgent/ownerEdit.js';
import { fetchContent } from '../../lib/agents/activity.js';
// How the owner's edited words arrived (typed or pasted; LUMEN migration 344), noted on the draft's origin row.
import { recordTextEntry, parseTextEntry } from '../../lib/argus/textOrigin.js';

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (res, status, code, message) => res.status(status).json({ error: { code, message, status } });

export const EDIT_ROUTE_WORDS = Object.freeze({
  notFound: "That draft isn't waiting for you any more.",
  server: 'Something went wrong on our side. Nothing was changed. Try again in a minute.',
});

/**
 * What the check on the words as saved found (9 Dec 2026, Codex r8 edit-clears-hold: the editor said nothing about the hold).
 * The row is read through the Agents list's own re-check (lib/agents/activity.js fetchContent: heldRecheck.js), so a hold the
 * owner has fixed is already cleared here and one that still fails already names its sentence. PURE.
 * -> { held: boolean, words: string|null }  words = why it is still held (the exact words), or null when nothing trips.
 */
export function recheckOf(row) {
  if (!row) return { held: false, words: null };
  const held = !!(row.held || row.decide?.approve?.edits_required);
  return { held, words: held ? (row.held_words || null) : null };
}

export function makeContentAgentEditRouter({ getPool = getServicesPool, save = saveOwnerEdit, rowOf = fetchContent, noteEntry = recordTextEntry } = {}) {
  const router = Router({ mergeParams: true });
  router.patch('/output/:id', async (req, res) => {
    const tenantId = req.tenant.tenantId;
    const { id } = req.params;
    if (!GUID_RE.test(id)) return fail(res, 404, 'NOT_FOUND', EDIT_ROUTE_WORDS.notFound);
    try {
      const pool = await getPool();
      const out = await save(pool, { tenantId, outputId: id, body: req.body });
      if (!out.ok) return fail(res, out.status, out.code, out.message);
      const entry = parseTextEntry(req.body?.text_entry);
      if (entry) {
        const b = req.body || {};
        const words = [b.title, b.body_markdown, b.body_html].filter((x) => typeof x === 'string').join(' ');
        await noteEntry(pool, { tenantId, refTable: 'arion.content_agent_output', refId: id, text: words, entry });
      }
      const rows = await rowOf(pool, tenantId, { limit: 1, outputId: id });
      const row = rows?.[0] || null;
      return res.json({ data: { output_id: out.output_id, changed: out.changed, detail: row?.detail || null, row, recheck: recheckOf(row) } });
    } catch (err) {
      console.error('[contentAgent:edit]', err);
      return fail(res, 500, 'INTERNAL_ERROR', EDIT_ROUTE_WORDS.server);
    }
  });
  return router;
}

export default makeContentAgentEditRouter();
