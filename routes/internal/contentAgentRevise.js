// routes/internal/contentAgentRevise.js - "no, change this" from the ARGUS AI
// chat (27 Oct 2026; lib/contentAgent/revise.js).
//
//   POST /internal/content-agent/revise
//        { tenant_id, output_id, instruction, turns?, project? }
//        200 { ok: true, outcome: 'revised', output_id, preview: { ref, kind, title, text,
//              questions, publish_at, publish_at_words }, escalated, credits }
//        400/402/404/409/503 { ok: false, error, message }  (message: a plain sentence)
//
// Called by LUMEN's ARGUS AI when the chat has a draft still waiting. The same
// door and token as /internal/flow-actions (x-internal-token =
// PLATFORM_INTERNAL_TOKEN, fails closed). Mounted in index.js before /internal.
import express from 'express';
import { getServicesPool } from '../../db/servicesPool.js';
import { flowActionGuard } from './flowActions.js';
import { reviseDraft } from '../../lib/contentAgent/revise.js';

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** @param {object} [deps] { env, getPool, reviseDraft, ...reviseDraft deps } */
export function makeContentAgentReviseRouter(deps = {}) {
  const env = deps.env || process.env;
  const router = express.Router();
  router.use(flowActionGuard(env));
  router.post('/revise', async (req, res) => {
    const b = req.body || {};
    const tenantId = String(b.tenant_id || '').trim();
    const outputId = String(b.output_id || '').trim();
    if (!GUID.test(tenantId) || !GUID.test(outputId)) {
      return res.status(400).json({ ok: false, error: 'bad_request', message: 'The business and the draft must be named.' });
    }
    try {
      const pool = await (deps.getPool || getServicesPool)();
      const out = await (deps.reviseDraft || reviseDraft)({
        pool, tenantId, outputId,
        instruction: typeof b.instruction === 'string' ? b.instruction.slice(0, 4000) : '',
        turns: Array.isArray(b.turns) ? b.turns.slice(-8) : [],
        project: b.project && typeof b.project === 'object' && !Array.isArray(b.project) ? b.project : null,
        deps: { env, ...(deps.reviseDeps || {}) },
      });
      if (!out.ok) return res.status(out.status || 409).json({ ok: false, error: out.error, message: out.message });
      return res.json(out);
    } catch (err) {
      console.error('[internal:content-agent/revise]', err);
      return res.status(500).json({ ok: false, error: 'revise_failed', message: "I couldn't change the draft this time. Nothing was lost; try saying it again." });
    }
  });
  return router;
}

export default makeContentAgentReviseRouter();
