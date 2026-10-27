// routes/internal/contentAgentRevise.js - "no, change this" from the ARGUS AI
// chat (27 Oct 2026; lib/contentAgent/revise.js).
//
//   POST /internal/content-agent/revise
//        { tenant_id, output_id, instruction, turns?, project? }
//        200 { ok: true, outcome: 'revised', output_id, preview: { ref, kind, title, text,
//              questions, publish_at, publish_at_words }, escalated, credits }
//        400/402/404/409/503 { ok: false, error, message }  (message: a plain sentence)
//
//   POST /internal/content-agent/waiting  { tenant_id }
//        200 { ok: true, drafts: [{ output_id, role_key, content_type, title, label, topic, keyword,
//              planned_at, planned_words, channels, review_status, needs_owner_words, questions }] }
//   POST /internal/content-agent/open     { tenant_id, output_id, run_id }
//        200 { ok: true, outcome: 'opened', output_id, run_id, role_key, preview }
//        400/404/409 { ok: false, error, message }
//        (lib/contentAgent/openDraft.js: the chat sees the business's waiting
//        drafts and brings one into a chat; D-CHAT-CANT-SEE-DRAFTS, 27 Oct 2026)
//
//   POST /internal/content-agent/playbook-change
//        { tenant_id, role_key: 'arion.blog'|'arion.social', instruction, turns?, project? }
//        200 { ok: true, outcome: 'proposed', document_id, version, understood, changes: [{ was, now }],
//              settings, role_key, role_name, credits }
//          | { ok: true, outcome: 'nothing_to_change', understood, role_key, role_name, credits }
//        400/402/409/422/503 { ok: false, error, message }
//        (lib/contentAgent/playbookChange.js: the owner's words in the chat
//        rewrite the role's Playbook as a PROPOSAL; the owner's yes approves it
//        on platform-api. 27 Oct 2026.)
//
// Called by LUMEN's ARGUS AI when the chat has a draft still waiting. The same
// door and token as /internal/flow-actions (x-internal-token =
// PLATFORM_INTERNAL_TOKEN, fails closed). Mounted in index.js before /internal.
import express from 'express';
import { getServicesPool } from '../../db/servicesPool.js';
import { flowActionGuard } from './flowActions.js';
import { reviseDraft } from '../../lib/contentAgent/revise.js';
import { waitingDrafts, openDraft } from '../../lib/contentAgent/openDraft.js';
import { proposePlaybookChange } from '../../lib/contentAgent/playbookChange.js';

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
  router.post('/waiting', async (req, res) => {
    const tenantId = String(req.body?.tenant_id || '').trim();
    if (!GUID.test(tenantId)) return res.status(400).json({ ok: false, error: 'bad_request', message: 'The business must be named.' });
    try {
      const pool = await (deps.getPool || getServicesPool)();
      const drafts = await (deps.waitingDrafts || waitingDrafts)(pool, { tenantId, deps: deps.openDeps || {} });
      return res.json({ ok: true, drafts });
    } catch (err) {
      console.error('[internal:content-agent/waiting]', err);
      return res.status(500).json({ ok: false, error: 'read_failed', message: "I couldn't read your drafts just now. Try again in a minute." });
    }
  });
  router.post('/open', async (req, res) => {
    const b = req.body || {};
    const tenantId = String(b.tenant_id || '').trim();
    const outputId = String(b.output_id || '').trim();
    const runId = String(b.run_id || '').trim();
    if (!GUID.test(tenantId) || !GUID.test(outputId) || !GUID.test(runId)) {
      return res.status(400).json({ ok: false, error: 'bad_request', message: 'The business, the draft and the chat must be named.' });
    }
    try {
      const pool = await (deps.getPool || getServicesPool)();
      const out = await (deps.openDraft || openDraft)({ pool, tenantId, outputId, runId, deps: deps.openDeps || {} });
      if (!out.ok) return res.status(out.status || 409).json({ ok: false, error: out.error, message: out.message });
      return res.json(out);
    } catch (err) {
      console.error('[internal:content-agent/open]', err);
      return res.status(500).json({ ok: false, error: 'open_failed', message: "I couldn't open that draft just now. Nothing was changed; try again." });
    }
  });
  router.post('/playbook-change', async (req, res) => {
    const b = req.body || {};
    const tenantId = String(b.tenant_id || '').trim();
    const roleKey = String(b.role_key || '').trim();
    if (!GUID.test(tenantId) || !roleKey) {
      return res.status(400).json({ ok: false, error: 'bad_request', message: 'The business and the role must be named.' });
    }
    try {
      const pool = await (deps.getPool || getServicesPool)();
      const out = await (deps.proposePlaybookChange || proposePlaybookChange)({
        pool, tenantId, roleKey,
        instruction: typeof b.instruction === 'string' ? b.instruction.slice(0, 4000) : '',
        turns: Array.isArray(b.turns) ? b.turns.slice(-8) : [],
        project: b.project && typeof b.project === 'object' && !Array.isArray(b.project) ? b.project : null,
        deps: { env, ...(deps.changeDeps || {}) },
      });
      if (!out.ok) return res.status(out.status || 409).json({ ok: false, error: out.error, message: out.message });
      return res.json(out);
    } catch (err) {
      console.error('[internal:content-agent/playbook-change]', err);
      return res.status(500).json({ ok: false, error: 'playbook_change_failed', message: "I couldn't change the Playbook this time. Nothing was changed; try saying it again." });
    }
  });
  return router;
}

export default makeContentAgentReviseRouter();
