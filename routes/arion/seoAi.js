// routes/arion/seoAi.js — the AI Search Results and AI Prompts pages, read
// from OUR tables (scope SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md
// sections 3 and 5.5). The answers come from the AI answer runner
// (lib/seoAi/runner.js); nothing here buys a check.
//
//   GET    /seo/ai-search/ours?siteId=&range=30d   the AI Search Results page
//   GET    /seo/ai-prompts/ours?siteId=            the AI Prompts page
//   POST   /seo/ai-prompts/ours                    add a prompt { siteId, prompt }
//   DELETE /seo/ai-prompts/ours/:promptId?siteId=  stop asking a prompt
//   POST   /seo/ai-prompts/ours/import             copy the prompts the old
//                                                  tracker already asks { siteId }
//
// SWITCHED OFF (lib/seoOwn/switchOff.js isSwitchedOff; arion.site
// .seo_se_ranking_off_at, migration 085). The older paths the old tracker
// answers in routes/arion.js are answered HERE, from our tables, for a site
// switched off it, and the old tracker is never called for it:
//   GET    /seo/ai-search?siteId=&range=   as GET /seo/ai-search/ours
//   GET    /seo/ai-prompts?siteId=         as GET /seo/ai-prompts/ours
//   POST   /seo/ai-prompts/setup           nothing to set up: our checks ask
//                                          the prompts on our own list
// A site not switched off passes on to the old handlers (next()), unchanged,
// for the side by side month.
//
// GATE. Mounted in routes/arion.js after router.use('/seo', requireSeoAddon()),
// and before the SE Ranking AI routes (which keep running side by side for a
// month), so /ai-search/* names arion_seo_ai_search and /ai-prompts/* names
// arion_seo_ai_prompts (middleware/requireSeoAddon.js). A GET is a read; a
// rung below the catalog's answers tierGated: true; a write below it is
// refused by the gate. Each handler also refuses to run without the gate's
// answer for its own key, so mounting it elsewhere fails closed.

import { Router } from 'express';
import sql from 'mssql';
import { feedConfig } from '../../lib/serpFeed.js';
import { buildAiSearch, buildAiPrompts, aiRange } from '../../lib/seoAi/read.js';
import { AI_PROMPT_CAP, ymd } from '../../lib/seoAi/cadence.js';
import { AI_NOT_CONFIGURED_MESSAGE } from '../../lib/seoAi/runner.js';
import { AI_PROMPT_MAX } from '../../lib/seoAi/aiFeed.js';
import { aiEnginesForRung } from '../../lib/seoOwn/engines.js';
import { isSwitchedOff } from '../../lib/seoOwn/switchOff.js';

export const SEARCH_FEATURE = 'arion_seo_ai_search';
export const PROMPTS_FEATURE = 'arion_seo_ai_prompts';
export const PROMPT_MIN = 3;
const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const AI_SETUP_OURS_WORDS = 'There is nothing to set up: our own AI checks ask the prompts on the AI Prompts page, on each AI engine your plan includes.';
export const SWITCH_OFF_MESSAGE = 'Checks are switched off for this site (Rank checks: off, on the Rankings page), so no AI answers are being checked.';
export const WEEKLY_WORDS = 'Each prompt is asked on each engine once a week.';

const err = (res, status, code, message, extra = {}) => res.status(status).json({ error: { code, message, status, ...extra } });

/** What the pages say about the checks for a site: set up or not, switch on or off. Pure. */
export function feedStatus(site, env = process.env) {
  const configured = feedConfig(env).ok;
  const switchOn = site?.seo_feed_on === true || Number(site?.seo_feed_on) === 1;
  let message = null;
  if (!configured) message = AI_NOT_CONFIGURED_MESSAGE;
  else if (!switchOn) message = SWITCH_OFF_MESSAGE;
  return { configured, switchOn, message };
}

async function defaultPool() {
  const { getServicesPool } = await import('../../db/servicesPool.js');
  return getServicesPool();
}

async function defaultOldPrompts(site, tenantId) {
  const { getAllAIPrompts } = await import('../../lib/seranking.js');
  return getAllAIPrompts(site.se_ranking_project_id, tenantId);
}

/**
 * @param {object} [deps] test seam: { getPool, env, now, oldPrompts(site, tenantId) }
 */
export function createSeoAiRouter(deps = {}) {
  const router = Router();
  const getPool = deps.getPool || defaultPool;
  const env = () => deps.env || process.env;
  const now = () => (deps.now ? deps.now() : new Date());
  const oldPrompts = deps.oldPrompts || defaultOldPrompts;

  async function loadSite(pool, tenantId, siteId) {
    const r = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .query('/* seoAi:site */ SELECT TOP 1 * FROM arion.site WHERE tenant_id = @tenantId AND site_id = @siteId');
    return r.recordset?.[0] || null;
  }

  /** The gate's answer for this key, or the refusal already sent. */
  function gated(req, res, key) {
    if (!req.seoFeature) {
      res.status(503).json({ error: 'plan_not_confirmed', feature: key, message: 'The SEO add-on could not be confirmed for this site just now. Try again in a minute.' });
      return null;
    }
    if (req.seoFeature.key !== key) {
      res.status(403).json({ error: 'feature_not_in_plan', feature: key, message: 'Not available here.' });
      return null;
    }
    return req.seoFeature;
  }

  async function activePrompts(pool, siteId) {
    const r = await pool.request().input('siteId', sql.UniqueIdentifier, siteId).query(`/* seoAi:active_prompts */
      SELECT seo_prompt_id, prompt_text, engines, cadence, status, source, created_at
        FROM arion.seo_prompt
       WHERE site_id = @siteId AND status = N'active'
       ORDER BY created_at, seo_prompt_id`);
    return r.recordset || [];
  }

  /** GET /seo/ai-search/ours (and the older GET /seo/ai-search for a switched-off site). */
  const answerSearch = async (req, res) => {
    const tenantId = req.tenant?.tenantId;
    const siteId = String(req.query?.siteId || '');
    if (!GUID_RE.test(siteId)) return err(res, 400, 'MISSING_PARAM', 'siteId required');
    const gate = gated(req, res, SEARCH_FEATURE);
    if (!gate) return;
    try {
      const pool = await getPool();
      const site = await loadSite(pool, tenantId, siteId);
      if (!site) return err(res, 404, 'NOT_FOUND', 'Site not found');
      const rung = String(site.seo_addon_tier || '').trim().toLowerCase();
      if (gate.met === false) {
        return res.json({ connected: true, source: 'ours', tierGated: true, tier: rung, checked: false, message: `AI Search Results need ${gate.needs || 'a higher SEO add-on'}.`, engines: [], aggregate: null });
      }
      const range = aiRange(req.query?.range, now());
      const prompts = await activePrompts(pool, siteId);
      const r = await pool.request()
        .input('siteId', sql.UniqueIdentifier, siteId)
        .input('ps', sql.Date, range.prior.start)
        .input('ce', sql.Date, range.current.end)
        .query(`/* seoAi:answers */
          SELECT a.answer_id, a.seo_prompt_id, p.prompt_text, a.engine, a.checked_for, a.answer_text,
                 a.brand_mentioned, a.brand_position, a.brand_linked, a.sentiment, a.cited_urls_json,
                 a.competitor_mentions_json, a.visibility_score
            FROM arion.seo_ai_answer a
            JOIN arion.seo_prompt p ON p.seo_prompt_id = a.seo_prompt_id
           WHERE a.site_id = @siteId AND a.checked_for BETWEEN @ps AND @ce
           ORDER BY a.checked_for DESC, a.answer_id DESC`);
      res.json(buildAiSearch({ answers: r.recordset || [], prompts, rung, range, feed: feedStatus(site, env()) }));
    } catch (e) {
      console.error('[arion/seo/ai-search/ours]', e);
      err(res, 500, 'INTERNAL_ERROR', 'The AI search results could not be read just now.');
    }
  };

  /** GET /seo/ai-prompts/ours (and the older GET /seo/ai-prompts for a switched-off site). */
  const answerPrompts = async (req, res) => {
    const tenantId = req.tenant?.tenantId;
    const siteId = String(req.query?.siteId || '');
    if (!GUID_RE.test(siteId)) return err(res, 400, 'MISSING_PARAM', 'siteId required');
    const gate = gated(req, res, PROMPTS_FEATURE);
    if (!gate) return;
    try {
      const pool = await getPool();
      const site = await loadSite(pool, tenantId, siteId);
      if (!site) return err(res, 404, 'NOT_FOUND', 'Site not found');
      const rung = String(site.seo_addon_tier || '').trim().toLowerCase();
      const cap = aiEnginesForRung(rung).length ? AI_PROMPT_CAP : 0;
      const prompts = await activePrompts(pool, siteId);
      const r = await pool.request().input('siteId', sql.UniqueIdentifier, siteId).query(`/* seoAi:latest */
        SELECT x.* FROM (
          SELECT a.answer_id, a.seo_prompt_id, a.engine, a.checked_for, a.answer_text, a.brand_mentioned,
                 a.brand_position, a.brand_linked, a.sentiment, a.cited_urls_json, a.competitor_mentions_json,
                 a.visibility_score,
                 rn = ROW_NUMBER() OVER (PARTITION BY a.seo_prompt_id, a.engine ORDER BY a.checked_for DESC, a.answer_id DESC)
            FROM arion.seo_ai_answer a
           WHERE a.site_id = @siteId) x
         WHERE x.rn = 1`);
      res.json({
        ...buildAiPrompts({ prompts, latest: r.recordset || [], rung, cap, today: ymd(now()), feed: feedStatus(site, env()) }),
        tierGated: gate.met === false,
        hasOldTracker: !!site.se_ranking_project_id && !isSwitchedOff(site),
        cadenceWords: WEEKLY_WORDS,
      });
    } catch (e) {
      console.error('[arion/seo/ai-prompts/ours]', e);
      err(res, 500, 'INTERNAL_ERROR', 'The AI prompts could not be read just now.');
    }
  };

  router.get('/seo/ai-search/ours', answerSearch);
  router.get('/seo/ai-prompts/ours', answerPrompts);

  /**
   * The older paths: answered from our tables when the site is switched off
   * the old tracker (isSwitchedOff), else passed on to the old handler. A
   * site that cannot be read is NOT passed on (the old tracker is never asked
   * for a site whose switch-off could not be checked).
   */
  const whenSwitchedOff = (answer) => async (req, res, next) => {
    const tenantId = req.tenant?.tenantId;
    const siteId = String(req.query?.siteId || req.body?.siteId || '');
    if (!tenantId || !GUID_RE.test(siteId)) return next(); // the old handler answers these as it always did
    let site;
    try {
      site = await loadSite(await getPool(), tenantId, siteId);
    } catch (e) {
      console.error(`[arion${req.path}] the site could not be read:`, e.message);
      return err(res, 500, 'INTERNAL_ERROR', 'This page could not be read just now. Please try again in a minute.');
    }
    if (!site || !isSwitchedOff(site)) return next();
    return answer(req, res, site);
  };

  router.get('/seo/ai-search', whenSwitchedOff(answerSearch));
  router.get('/seo/ai-prompts', whenSwitchedOff(answerPrompts));
  router.post('/seo/ai-prompts/setup', whenSwitchedOff((req, res, site) => {
    const gate = gated(req, res, PROMPTS_FEATURE);
    if (!gate) return undefined;
    const rung = String(site.seo_addon_tier || '').trim().toLowerCase();
    const engines = aiEnginesForRung(rung);
    return res.json({
      ok: true, source: 'ours', brand: null, brand_set: false, enabled: [], skipped: [],
      tier: rung, cap: engines.length ? AI_PROMPT_CAP : 0, engines, message: AI_SETUP_OURS_WORDS,
    });
  }));

  router.post('/seo/ai-prompts/ours', async (req, res) => {
    const tenantId = req.tenant?.tenantId;
    const siteId = String(req.body?.siteId || '');
    if (!GUID_RE.test(siteId)) return err(res, 400, 'MISSING_PARAM', 'siteId required');
    const gate = gated(req, res, PROMPTS_FEATURE);
    if (!gate) return;
    const text = String(req.body?.prompt || '').replace(/\s+/g, ' ').trim();
    if (text.length < PROMPT_MIN) return err(res, 400, 'PROMPT_TOO_SHORT', 'Type the question the way someone would ask an AI assistant.');
    if (text.length > AI_PROMPT_MAX) return err(res, 400, 'PROMPT_TOO_LONG', `A prompt can be up to ${AI_PROMPT_MAX} characters.`);
    try {
      const pool = await getPool();
      const site = await loadSite(pool, tenantId, siteId);
      if (!site) return err(res, 404, 'NOT_FOUND', 'Site not found');
      const rung = String(site.seo_addon_tier || '').trim().toLowerCase();
      if (!aiEnginesForRung(rung).length) return err(res, 403, 'TIER_NOT_AVAILABLE', 'AI prompts come with the SEO add-on at Growth and Authority.');
      const r = await pool.request()
        .input('tenantId', sql.UniqueIdentifier, tenantId)
        .input('siteId', sql.UniqueIdentifier, siteId)
        .input('text', sql.NVarChar(800), text)
        .input('cap', sql.Int, AI_PROMPT_CAP)
        .input('userId', sql.UniqueIdentifier, GUID_RE.test(String(req.user?.userId || '')) ? req.user.userId : null)
        .query(`/* seoAi:add_prompt */
          SET XACT_ABORT ON;
          BEGIN TRAN;
          DECLARE @active INT = (SELECT COUNT(*) FROM arion.seo_prompt WITH (UPDLOCK, HOLDLOCK) WHERE site_id = @siteId AND status = N'active');
          DECLARE @existing BIGINT, @existingStatus NVARCHAR(10);
          SELECT @existing = seo_prompt_id, @existingStatus = status FROM arion.seo_prompt WITH (UPDLOCK, HOLDLOCK)
           WHERE site_id = @siteId AND prompt_text = @text;
          IF @existingStatus = N'active'
            SELECT outcome = N'exists', seo_prompt_id = @existing;
          ELSE IF @active >= @cap
            SELECT outcome = N'full', seo_prompt_id = NULL;
          ELSE IF @existing IS NOT NULL
          BEGIN
            UPDATE arion.seo_prompt SET status = N'active', updated_at = SYSDATETIMEOFFSET() WHERE seo_prompt_id = @existing;
            SELECT outcome = N'added', seo_prompt_id = @existing;
          END
          ELSE
          BEGIN
            INSERT INTO arion.seo_prompt (tenant_id, site_id, prompt_text, source, created_by_user_id)
            VALUES (@tenantId, @siteId, @text, N'by_hand', @userId);
            SELECT outcome = N'added', seo_prompt_id = SCOPE_IDENTITY();
          END
          COMMIT;`);
      const row = r.recordset?.[0] || {};
      if (row.outcome === 'full') return err(res, 400, 'CAP_EXCEEDED', `This site already has ${AI_PROMPT_CAP} prompts. Remove one first.`, { cap: AI_PROMPT_CAP });
      if (row.outcome === 'exists') return err(res, 409, 'ALREADY_ASKED', 'That prompt is already on the list.');
      res.json({ ok: true, promptId: row.seo_prompt_id != null ? String(row.seo_prompt_id) : null });
    } catch (e) {
      console.error('[arion/seo/ai-prompts/ours POST]', e);
      err(res, 500, 'INTERNAL_ERROR', 'The prompt could not be added just now.');
    }
  });

  router.delete('/seo/ai-prompts/ours/:promptId', async (req, res) => {
    const tenantId = req.tenant?.tenantId;
    const siteId = String(req.query?.siteId || '');
    const promptId = String(req.params?.promptId || '');
    if (!GUID_RE.test(siteId)) return err(res, 400, 'MISSING_PARAM', 'siteId required');
    if (!/^\d{1,18}$/.test(promptId)) return err(res, 400, 'MISSING_PARAM', 'promptId required');
    const gate = gated(req, res, PROMPTS_FEATURE);
    if (!gate) return;
    try {
      const pool = await getPool();
      const r = await pool.request()
        .input('tenantId', sql.UniqueIdentifier, tenantId)
        .input('siteId', sql.UniqueIdentifier, siteId)
        .input('promptId', sql.BigInt, promptId)
        .query(`/* seoAi:remove_prompt */
          UPDATE arion.seo_prompt SET status = N'removed', updated_at = SYSDATETIMEOFFSET()
           WHERE seo_prompt_id = @promptId AND site_id = @siteId AND tenant_id = @tenantId;
          SELECT changed = @@ROWCOUNT;`);
      const changed = Number((r.recordsets?.[r.recordsets.length - 1] || r.recordset || [])[0]?.changed || 0);
      if (!changed) return err(res, 404, 'NOT_FOUND', 'That prompt is not on this site.');
      res.json({ ok: true });
    } catch (e) {
      console.error('[arion/seo/ai-prompts/ours DELETE]', e);
      err(res, 500, 'INTERNAL_ERROR', 'The prompt could not be removed just now.');
    }
  });

  router.post('/seo/ai-prompts/ours/import', async (req, res) => {
    const tenantId = req.tenant?.tenantId;
    const siteId = String(req.body?.siteId || '');
    if (!GUID_RE.test(siteId)) return err(res, 400, 'MISSING_PARAM', 'siteId required');
    const gate = gated(req, res, PROMPTS_FEATURE);
    if (!gate) return;
    try {
      const pool = await getPool();
      const site = await loadSite(pool, tenantId, siteId);
      if (!site) return err(res, 404, 'NOT_FOUND', 'Site not found');
      const rung = String(site.seo_addon_tier || '').trim().toLowerCase();
      if (!aiEnginesForRung(rung).length) return err(res, 403, 'TIER_NOT_AVAILABLE', 'AI prompts come with the SEO add-on at Growth and Authority.');
      if (!site.se_ranking_project_id || isSwitchedOff(site)) return res.json({ ok: true, added: 0, message: 'There are no earlier prompts to copy for this site.' });
      const byEngine = await oldPrompts(site, tenantId);
      const seen = new Map();
      for (const e of Array.isArray(byEngine) ? byEngine : []) {
        for (const p of Array.isArray(e?.prompts) ? e.prompts : []) {
          const t = String(p?.keyword || p?.prompt || '').replace(/\s+/g, ' ').trim();
          if (t.length >= PROMPT_MIN && t.length <= AI_PROMPT_MAX && !seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), { text: t, ref: p?.k2site_llm_id != null ? String(p.k2site_llm_id) : null });
        }
      }
      let added = 0;
      for (const { text, ref } of seen.values()) {
        const r = await pool.request()
          .input('tenantId', sql.UniqueIdentifier, tenantId)
          .input('siteId', sql.UniqueIdentifier, siteId)
          .input('text', sql.NVarChar(800), text)
          .input('ref', sql.NVarChar(50), ref)
          .input('cap', sql.Int, AI_PROMPT_CAP)
          .query(`/* seoAi:import_prompt */
            SET XACT_ABORT ON;
            BEGIN TRAN;
            IF (SELECT COUNT(*) FROM arion.seo_prompt WITH (UPDLOCK, HOLDLOCK) WHERE site_id = @siteId AND status = N'active') < @cap
               AND NOT EXISTS (SELECT 1 FROM arion.seo_prompt WITH (UPDLOCK, HOLDLOCK) WHERE site_id = @siteId AND prompt_text = @text)
            BEGIN
              INSERT INTO arion.seo_prompt (tenant_id, site_id, prompt_text, source, se_ranking_prompt_id)
              VALUES (@tenantId, @siteId, @text, N'se_ranking', @ref);
              SELECT added = 1;
            END
            ELSE SELECT added = 0;
            COMMIT;`);
        added += Number(r.recordset?.[0]?.added || 0);
      }
      res.json({ ok: true, added, found: seen.size, cap: AI_PROMPT_CAP });
    } catch (e) {
      console.error('[arion/seo/ai-prompts/ours/import]', e);
      err(res, 500, 'INTERNAL_ERROR', 'The earlier prompts could not be copied just now.');
    }
  });

  return router;
}

export default createSeoAiRouter;
