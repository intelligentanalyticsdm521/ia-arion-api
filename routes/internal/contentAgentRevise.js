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
//   POST /internal/content-agent/template-preview
//        { tenant_id, template, fields, content_type? }
//        200 { ok: true, files: [{ name, mime, bytes, base64 }] }   400/409/500 { ok: false, error, message }
//        (an infographic template drawn with THIS business's brand kit and plan rules on the render server, files handed
//        back and NOTHING kept: no draft, no blob, no usage line, nothing posted; SCOPE_TLDR_SOCIAL_TEMPLATES proof, 20 Nov 2026)
//
//   POST /internal/content-agent/redraw
//        { tenant_id, output_id }
//        200 { ok: true, output_id, infographic, uri, videoUri }   400/404/409/500 { ok: false, error, message }
//        (a WAITING infographic post drawn again by code with its SAME words and SAME kept background picture, so a fixed
//        logo or font reaches a draft already made; approved, scheduled or posted drafts are never touched; 7 Dec 2026)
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
import sql from 'mssql';
import { getServicesPool } from '../../db/servicesPool.js';
import { flowActionGuard } from './flowActions.js';
import { reviseDraft } from '../../lib/contentAgent/revise.js';
import { waitingDrafts, openDraft, WAITING_WHERE } from '../../lib/contentAgent/openDraft.js';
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
  router.post('/template-preview', async (req, res) => {
    const b = req.body || {};
    const tenantId = String(b.tenant_id || '').trim();
    const template = String(b.template || '').trim();
    const contentType = ['social_post', 'social_reel', 'social_carousel'].includes(b.content_type) ? b.content_type : 'social_post';
    if (!GUID.test(tenantId) || !b.fields || typeof b.fields !== 'object') {
      return res.status(400).json({ ok: false, error: 'bad_request', message: 'The business, the template and its fields must be named.' });
    }
    try {
      const pool = await (deps.getPool || getServicesPool)();
      const { loadLayers } = await import('../../lib/contentPlan/layers.js');
      const { tldrVisual } = await import('../../lib/socialPlan/visual.js');
      const { cleanFields } = await import('../../lib/socialPlan/tldr.js');
      const layers = await (deps.loadLayers || loadLayers)({ pool, tenantId, roleKey: 'arion.social' });
      // An INFOGRAPHIC look (7 Dec 2026): the picture and its 4:5 loop, drawn for this business as a preview. Nothing is
      // stored and no draft is made. A picture look gets its background the way a real post does (the owner's own photo
      // that fits, else a generated one, which is real IDA use and is metered as this business's), unless "background"
      // is "none" (the brand's color).
      const { isInfoId, cleanInfoFields } = await import('../../lib/socialPlan/infographic.js');
      if (isInfoId(template)) {
        const { infoVisual } = await import('../../lib/socialPlan/visual.js');
        const keptInfo = cleanInfoFields(template, b.fields);
        if (!keptInfo.fields) return res.status(400).json({ ok: false, error: 'unusable_fields', message: keptInfo.problems.at(-1) || 'The fields are not usable.' });
        const files = [];
        const made = await (deps.infoVisual || infoVisual)({
          pool, tenantId, outputId: 'preview', tldr: { template, fields: keptInfo.fields }, draft: { title: String(b.title || '').slice(0, 200) }, layers, env,
          deps: {
            storeAsset: async (a) => { files.push({ name: a.name, mime: a.contentType, bytes: a.buffer.length, base64: a.buffer.toString('base64') }); return `preview/${a.name}`; },
            saveExtras: async () => true,
            ...(b.background === 'none' ? { makeBackground: async () => ({ ok: false, by: null, words: null }) } : {}),
            ...(deps.previewDeps || {}),
          },
        });
        if (!made.ok) return res.status(409).json({ ok: false, error: 'render_failed', message: made.words || 'The render server made nothing this time.' });
        return res.json({ ok: true, files, background: made.background ?? null, backgroundNote: made.backgroundNote ?? null, seconds: made.seconds ?? null, costUsd: made.costUsd ?? null, wallMs: made.wallMs ?? null });
      }
      const kept = cleanFields(template, b.fields, { ownerText: JSON.stringify(b.fields), demos: [], take: { owner: String(b.fields.owner || '') } });
      if (!kept.fields) return res.status(400).json({ ok: false, error: 'unusable_fields', message: kept.problems.at(-1) || 'The fields are not usable.' });
      const files = [];
      const made = await (deps.tldrVisual || tldrVisual)({
        pool, tenantId, outputId: 'preview', contentType, tldr: { template, fields: kept.fields }, layers, env,
        deps: { storeAsset: async (a) => { files.push({ name: a.name, mime: a.contentType, bytes: a.buffer.length, base64: a.buffer.toString('base64') }); return `preview/${a.name}`; }, saveExtras: async () => true, ...(deps.previewDeps || {}) },
      });
      if (!made.ok) return res.status(409).json({ ok: false, error: 'render_failed', message: made.words || 'The render server made nothing this time.' });
      return res.json({ ok: true, files, costUsd: made.costUsd ?? null, wallMs: made.wallMs ?? null });
    } catch (err) {
      console.error('[internal:content-agent/template-preview]', err);
      return res.status(500).json({ ok: false, error: 'preview_failed', message: "I couldn't draw that template this time." });
    }
  });
  // Draw a waiting infographic draft again with the SAME words and the SAME background picture (7 Dec 2026: a fixed logo or
  // font reaches drafts already made). The draft stays exactly as it was: pending, not approved, not scheduled, not posted.
  router.post('/redraw', async (req, res) => {
    const b = req.body || {};
    const tenantId = String(b.tenant_id || '').trim();
    const outputId = String(b.output_id || '').trim();
    if (!GUID.test(tenantId) || !GUID.test(outputId)) {
      return res.status(400).json({ ok: false, error: 'bad_request', message: 'The business and the draft must be named.' });
    }
    try {
      const pool = await (deps.getPool || getServicesPool)();
      const own = await pool.request().input('t', sql.UniqueIdentifier, tenantId).input('o', sql.UniqueIdentifier, outputId)
        .query(`SELECT o.content_type, o.title FROM arion.content_agent_output o WHERE o.output_id = @o AND ${WAITING_WHERE}`);
      const row = own.recordset?.[0];
      if (!row || row.content_type !== 'social_post') return res.status(404).json({ ok: false, error: 'not_waiting', message: "That isn't one of this business's waiting post drafts." });
      const { loadLayers } = await import('../../lib/contentPlan/layers.js');
      const { makeSocialVisual } = await import('../../lib/socialPlan/visual.js');
      const layers = await (deps.loadLayers || loadLayers)({ pool, tenantId, roleKey: 'arion.social' }).catch(() => null);
      const made = await (deps.makeSocialVisual || makeSocialVisual)({ pool, tenantId, outputId, contentType: row.content_type, draft: { title: row.title }, layers, env, keepBackground: true, deps: deps.redrawDeps || {} });
      if (!made?.ok || !made.infographic) return res.status(409).json({ ok: false, error: 'not_redrawn', message: made?.words || 'The picture was not drawn again; the draft is as it was.' });
      return res.json({ ok: true, output_id: outputId, infographic: made.infographic, uri: made.uri, videoUri: made.videoUri || null });
    } catch (err) {
      console.error('[internal:content-agent/redraw]', err);
      return res.status(500).json({ ok: false, error: 'redraw_failed', message: "I couldn't draw that picture again. The draft is as it was." });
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
