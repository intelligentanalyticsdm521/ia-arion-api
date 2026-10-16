// routes/arion/seoTracked.js — the keywords and AI prompts a site tracks,
// written to OUR tables and to SE Ranking side by side (scope
// SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md sections 3 and 5.7; run 3).
// Moved here from routes/arion.js (replace means delete: the old handlers are
// gone from there) so the write order can be tested with stand-ins.
//
//   GET    /seo/keywords?siteId=       the tracked list: OUR table once it has
//                                      rows for the site (source 'ours'), with
//                                      the keywords only SE Ranking has listed
//                                      after them until the switch-off; else
//                                      SE Ranking's project list (the fallback)
//   POST   /seo/keywords/add           ours first, then SE Ranking
//   DELETE /seo/keywords               ours first, then SE Ranking
//   POST   /seo/ai-prompts             ours (arion.seo_prompt) first, then SE Ranking
//   DELETE /seo/ai-prompts/:k2siteLlmId ours first, then SE Ranking
//
// SIDE BY SIDE. Ours is written first and on its own: an SE Ranking failure (an
// error, a refusal, no project) never stops or undoes it, and is reported in
// `vendor`. The SE Ranking write stays until the site's switch-off (once
// arion.site.seo_se_ranking_off_at is set, nothing here calls SE Ranking); GET
// /seo/project/* and the keyword suggestions are not here and are untouched.
// The rank timers buy checks only for keywords in arion.seo_keyword and the AI
// runner asks only prompts in arion.seo_prompt.
//
// Mounted in routes/arion.js after router.use('/seo', requireSeoAddon()), so
// each path keeps its catalog key.

import { Router } from 'express';
import sql from 'mssql';
import { getServicesPool } from '../../db/servicesPool.js';
import * as keywordWrite from '../../lib/seoOwn/keywordWrite.js';
import { TIER_CONFIG } from '../../lib/seoOnboarding.js';
import { AIRT_ENGINE_BASE_NAMES, aiPromptAddDecision } from '../../lib/aiPromptPolicy.js';
import { AI_PROMPT_CAP } from '../../lib/seoAi/cadence.js';
import { isSwitchedOff } from '../../lib/seoOwn/switchOff.js';

export const NOT_SET_UP_WORDS = 'Keyword tracking is not set up for this website yet.';
export const AI_NOT_SET_UP_WORDS = 'AI search tracking is not set up for this website yet.';

const err = (res, status, code, message, extra = {}) => res.status(status).json({ error: { code, message, status, ...extra } });

async function defaultLoadSite(pool, tenantId, siteId) {
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .query('SELECT * FROM arion.site WHERE tenant_id = @tenantId AND site_id = @siteId');
  return r.recordset?.[0] || null;
}

/**
 * The site's SE Ranking project id while the two run side by side; null once
 * the site is switched off SE Ranking (lib/seoOwn/switchOff.js: after that,
 * nothing here writes to or reads from SE Ranking).
 */
export function vendorProjectId(site) {
  return site && site.se_ranking_project_id && !isSwitchedOff(site) ? site.se_ranking_project_id : null;
}

/**
 * The earlier list's keywords our list does not already show: not by id (our
 * row's id is the SE Ranking id where it has one) and not by text. Pure.
 */
export function vendorOnlyKeywords(vendorList, ours) {
  const norm = (t) => String(t ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  const ids = new Set(ours.map((k) => String(k.id)));
  const texts = new Set(ours.map((k) => norm(k.name)));
  return (Array.isArray(vendorList) ? vendorList : []).filter((v) => {
    if (!v || v.id == null) return false;
    return !ids.has(String(v.id)) && !texts.has(norm(v.name ?? v.keyword));
  });
}

/** The rung's keyword count (TIER_CONFIG, the ladder); 0 for no rung. */
export function keywordCapForTier(tier) {
  return TIER_CONFIG[String(tier || '').toLowerCase()]?.keyword_limit || 0;
}

/**
 * @param {object} [deps] test seams: { getPool, loadSite, seranking, kw }
 *   seranking: { getProjectKeywords, addKeywords, removeKeywords, listAIEngines, getAIPrompts, addAIPrompt, removeAIPrompt }
 *   kw: lib/seoOwn/keywordWrite.js (the writes to our tables)
 */
export function createSeoTrackedRouter(deps = {}) {
  const router = Router();
  const getPool = deps.getPool || getServicesPool;
  const loadSite = deps.loadSite || defaultLoadSite;
  const kw = deps.kw || keywordWrite;
  const vendorLib = async () => deps.seranking || await import('../../lib/seranking.js');

  // POST /seo/keywords/add  Body: { siteId, keywords: string[], groupId?: number }
  router.post('/seo/keywords/add', async (req, res) => {
    const tenantId = req.tenant.tenantId;
    const { siteId, keywords, groupId } = req.body || {};
    if (!siteId) return err(res, 400, 'MISSING_PARAM', 'siteId required');
    if (!Array.isArray(keywords) || keywords.length === 0) return err(res, 400, 'MISSING_PARAM', 'keywords (non-empty array) required');
    try {
      const pool = await getPool();
      const site = await loadSite(pool, tenantId, siteId);
      if (!site) return err(res, 404, 'NOT_FOUND', 'Site not found');
      const tier = String(site.seo_addon_tier || '').toLowerCase();
      const cap = keywordCapForTier(tier);
      const projectId = vendorProjectId(site);
      if (!cap && !projectId) return err(res, 400, 'NO_PROJECT', NOT_SET_UP_WORDS);
      const wanted = [...new Set(keywords.map(kw.cleanKeyword).filter(Boolean))];
      if (!wanted.length) return err(res, 400, 'MISSING_PARAM', 'keywords (non-empty array) required');
      const sr = projectId ? await vendorLib() : null;

      // The tier cap: the larger of our count and SE Ranking's (it bills by its count).
      let vendorCount = 0;
      if (sr) {
        try { const existing = await sr.getProjectKeywords(projectId, tenantId); vendorCount = Array.isArray(existing) ? existing.length : 0; } catch { vendorCount = 0; }
      }
      let ourCount = 0;
      try { ourCount = await kw.countActiveKeywords(pool, { tenantId, siteId }); } catch { ourCount = 0; }
      const existingCount = Math.max(vendorCount, ourCount);
      if (cap > 0 && existingCount + wanted.length > cap) {
        return err(res, 400, 'TIER_CAP_EXCEEDED', `Tier ${tier} cap is ${cap} keywords. You have ${existingCount}, requested ${wanted.length}.`, { cap, existing: existingCount, requested: wanted.length });
      }

      // 1. Ours, first and on its own.
      let ours;
      try {
        ours = await kw.addOurKeywords(pool, { tenantId, siteId, keywords: wanted, source: 'by_hand', cap: cap || null, reactivate: true, userId: req.user?.userId || null });
      } catch (e) {
        console.error('[arion/seo/keywords/add] our table write failed:', e.message);
        ours = { error: e.message };
      }
      // 2. SE Ranking, side by side. Its failure never undoes ours.
      let vendor = { ok: false, skipped: 'no_project' };
      let data = null;
      if (sr) {
        try {
          data = await sr.addKeywords(projectId, wanted, { tenantId, groupId });
          vendor = { ok: !!data && !(data.errors && data.errors.length) };
          if (!ours.error) {
            const after = await sr.getProjectKeywords(projectId, tenantId).catch(() => []);
            await kw.stampVendorKeywordIds(pool, { tenantId, siteId, vendorKeywords: after }).catch((e) => console.warn('[arion/seo/keywords/add] ids not stamped:', e.message));
          }
        } catch (e) {
          console.warn('[arion/seo/keywords/add] the earlier tracker refused the add:', e.message);
          vendor = { ok: false, error: 'The earlier tracker could not take the keywords just now.' };
        }
      }
      if (ours.error && !vendor.ok) return err(res, 500, 'INTERNAL_ERROR', 'The keywords could not be added just now.');
      res.json({
        data,
        project_id: projectId,
        ours: ours.error ? { ok: false } : { ok: true, added: ours.added.length + ours.reactivated.length, already: ours.exists.length, full: ours.full.length },
        vendor,
      });
    } catch (e) {
      console.error('[arion/seo/keywords/add]', e);
      err(res, 500, 'INTERNAL_ERROR', e.message);
    }
  });

  // DELETE /seo/keywords  Body: { siteId, keywordIds: number[] }
  // An id is the one the list gave: SE Ranking's id where the keyword has one,
  // else ours (keywordWrite.planRemoval reads both).
  router.delete('/seo/keywords', async (req, res) => {
    const tenantId = req.tenant.tenantId;
    const { siteId, keywordIds } = req.body || {};
    if (!siteId || !Array.isArray(keywordIds) || keywordIds.length === 0) return err(res, 400, 'MISSING_PARAM', 'siteId + keywordIds[] required');
    try {
      const pool = await getPool();
      const site = await loadSite(pool, tenantId, siteId);
      if (!site) return err(res, 404, 'NO_PROJECT', NOT_SET_UP_WORDS);
      const projectId = vendorProjectId(site);
      let space = { keywords: [], maps: [] };
      let oursOk = true;
      try { space = await kw.readKeywordIdSpace(pool, { tenantId, siteId }); } catch (e) {
        console.error('[arion/seo/keywords DELETE] our table could not be read:', e.message);
        oursOk = false;
      }
      if (!projectId && space.keywords.length === 0) return err(res, 404, 'NO_PROJECT', NOT_SET_UP_WORDS);
      const plan = kw.planRemoval(keywordIds, space);

      // 1. Ours, first and on its own.
      let oursRemoved = 0;
      if (oursOk) {
        try { oursRemoved = await kw.markKeywordsRemoved(pool, { tenantId, siteId, ourIds: plan.ourIds }); } catch (e) {
          console.error('[arion/seo/keywords DELETE] our table write failed:', e.message);
          oursOk = false;
        }
      }
      // 2. SE Ranking, side by side; a keyword of ours with no SE Ranking id
      //    yet is found there by its text.
      let vendorOk = !projectId;
      if (projectId) {
        try {
          const sr = await vendorLib();
          const ids = new Set(plan.vendorIds);
          if (plan.textsToMatch.length) {
            const list = await sr.getProjectKeywords(projectId, tenantId).catch(() => []);
            for (const v of list || []) {
              if (v?.id != null && plan.textsToMatch.includes(String(v?.name || '').replace(/\s+/g, ' ').trim().toLowerCase())) ids.add(String(v.id));
            }
          }
          vendorOk = ids.size ? !!(await sr.removeKeywords(projectId, [...ids], tenantId)) : true;
        } catch (e) {
          console.warn('[arion/seo/keywords DELETE] the earlier tracker refused the removal:', e.message);
          vendorOk = false;
        }
      }
      res.json({ ok: oursOk || vendorOk, removed: keywordIds.length, ours: { ok: oursOk, removed: oursRemoved }, vendor: { ok: vendorOk } });
    } catch (e) {
      console.error('[arion/seo/keywords DELETE]', e);
      err(res, 500, 'INTERNAL_ERROR', e.message);
    }
  });

  // GET /seo/keywords?siteId=  The tracked list: ours once it has rows, else SE Ranking's.
  router.get('/seo/keywords', async (req, res) => {
    const tenantId = req.tenant.tenantId;
    const { siteId } = req.query;
    if (!siteId) return err(res, 400, 'MISSING_PARAM', 'siteId required');
    try {
      const pool = await getPool();
      const site = await loadSite(pool, tenantId, siteId);
      if (!site) return res.json({ data: [], project_id: null });
      let ours = [];
      try { ours = await kw.readTrackedKeywordList(pool, { tenantId, siteId }); } catch (e) {
        console.warn('[arion/seo/keywords GET] our table could not be read; the earlier list is used:', e.message);
        ours = [];
      }
      const projectId = vendorProjectId(site);
      if (ours.length) {
        // SIDE BY SIDE: while the site still has an SE Ranking project (not
        // switched off), the keywords it tracks there that our table does not
        // have yet (a site whose history the hand run has not moved, or a
        // keyword the mapping held) are listed after ours, so no keyword drops
        // off the page the day ours gets its first row. A failed read of the
        // earlier list leaves ours alone. Switched off: ours only.
        let extra = [];
        if (projectId) {
          try {
            const sr = await vendorLib();
            extra = vendorOnlyKeywords(await sr.getProjectKeywords(projectId, tenantId), ours);
          } catch (e) {
            console.warn('[arion/seo/keywords GET] the earlier list could not be read; ours is listed alone:', e.message);
          }
        }
        // The page lists keywords only when project_id is set: a site tracked
        // on our table without an SE Ranking project answers 'ours'.
        return res.json({ data: [...ours, ...extra], project_id: site.se_ranking_project_id || 'ours', tier: site.seo_addon_tier, source: 'ours' });
      }
      if (!projectId) {
        // Switched off SE Ranking: our table is the only list, even when empty.
        if (isSwitchedOff(site)) return res.json({ data: [], project_id: 'ours', tier: site.seo_addon_tier, source: 'ours' });
        return res.json({ data: [], project_id: null });
      }
      const sr = await vendorLib();
      const keywords = await sr.getProjectKeywords(projectId, tenantId);
      res.json({ data: keywords, project_id: projectId, tier: site.seo_addon_tier, source: 'se_ranking' });
    } catch (e) {
      console.error('[arion/seo/keywords GET]', e);
      err(res, 500, 'INTERNAL_ERROR', e.message);
    }
  });

  // POST /seo/ai-prompts  Body: { siteId, prompt, engine }
  // `engine` is one of ai_mode | chatgpt | gemini | perplexity | ai_overview.
  // The tier and engine checks come first (lib/aiPromptPolicy.js: nothing is
  // written and nothing spent on a request the tier cannot satisfy). Ours is
  // written within the plan's prompt count; SE Ranking's per-engine cap and
  // engine set-up apply to its write only and are reported in `vendor`.
  router.post('/seo/ai-prompts', async (req, res) => {
    const tenantId = req.tenant.tenantId;
    const { siteId, prompt, engine } = req.body || {};
    if (!siteId || !prompt || !engine) return err(res, 400, 'MISSING_PARAM', 'siteId + prompt + engine required');
    try {
      const pool = await getPool();
      const site = await loadSite(pool, tenantId, siteId);
      if (!site) return err(res, 404, 'NOT_FOUND', 'Site not found');
      const tier = String(site.seo_addon_tier || '').toLowerCase();
      const pre = aiPromptAddDecision({ tier, engine });
      if (!pre.ok) return err(res, pre.status, pre.code, pre.message);
      const text = String(prompt).replace(/\s+/g, ' ').trim();

      // 1. Ours, first and on its own.
      let ours;
      try {
        ours = await kw.addOurPrompt(pool, { tenantId, siteId, text, cap: AI_PROMPT_CAP, userId: req.user?.userId || null });
      } catch (e) {
        console.error('[arion/seo/ai-prompts POST] our table write failed:', e.message);
        ours = { outcome: 'error', promptId: null };
      }
      const oursOk = ours.outcome !== 'error';

      // 2. SE Ranking, side by side, when the site has a project (and is not switched off).
      const projectId = vendorProjectId(site);
      const fail = (status, code, message, extra = {}) => ({ ok: false, status, code, message, ...extra });
      let vendor = { ok: false, skipped: 'no_project' };
      let data = null;
      let llmId = null;
      if (projectId) {
        try {
          const sr = await vendorLib();
          const engines = await sr.listAIEngines(projectId, tenantId);
          const baseName = AIRT_ENGINE_BASE_NAMES[engine];
          const target = (engines || []).find((e) => e.base_name === baseName);
          if (!target) {
            vendor = fail(409, 'ENGINE_NOT_ENABLED', `Engine ${baseName} not yet enabled on this project. POST /seo/ai-prompts/setup first.`);
          } else {
            llmId = target.llm_id ?? target.id;
            // SE Ranking's cap is PER ENGINE (Brandon 2026-08-21).
            const onEngine = await sr.getAIPrompts(projectId, llmId, {}, tenantId);
            const decision = aiPromptAddDecision({ tier, engine, existing: Array.isArray(onEngine) ? onEngine.length : 0 });
            if (!decision.ok) {
              vendor = fail(decision.status, decision.code, decision.message, { cap: decision.cap, existing: decision.existing, engine });
            } else {
              data = await sr.addAIPrompt(projectId, llmId, [text], { tenantId });
              vendor = data ? { ok: true } : fail(502, 'UPSTREAM_ERROR', 'The earlier tracker rejected the prompt.');
            }
          }
        } catch (e) {
          console.warn('[arion/seo/ai-prompts POST] the earlier tracker failed:', e.message);
          vendor = fail(502, 'UPSTREAM_ERROR', 'The earlier tracker could not be reached.');
        }
      }
      if (!oursOk && !vendor.ok) {
        const st = vendor.status || 500;
        return err(res, st, vendor.code || 'INTERNAL_ERROR', vendor.message || 'The prompt could not be added just now.',
          vendor.cap != null ? { cap: vendor.cap, existing: vendor.existing, engine } : {});
      }
      res.json({ data, engine, llm_id: llmId, ours: { ok: oursOk, outcome: ours.outcome, promptId: ours.promptId ?? null }, vendor });
    } catch (e) {
      console.error('[arion/seo/ai-prompts POST]', e);
      err(res, 500, 'INTERNAL_ERROR', e.message);
    }
  });

  // DELETE /seo/ai-prompts/:k2siteLlmId?siteId=&llmId=
  // Our copy (arion.seo_prompt carrying that SE Ranking id) is marked removed
  // first and on its own; SE Ranking's removal follows when there is a project.
  router.delete('/seo/ai-prompts/:k2siteLlmId', async (req, res) => {
    const tenantId = req.tenant.tenantId;
    const { siteId, llmId } = req.query;
    const { k2siteLlmId } = req.params;
    if (!siteId || !llmId) return err(res, 400, 'MISSING_PARAM', 'siteId + llmId query params required');
    try {
      const pool = await getPool();
      const site = await loadSite(pool, tenantId, siteId);
      if (!site) return err(res, 404, 'NO_PROJECT', AI_NOT_SET_UP_WORDS);
      let oursRemoved = 0;
      let oursOk = true;
      try { oursRemoved = await kw.removeOurPromptByVendorRef(pool, { tenantId, siteId, ref: k2siteLlmId }); } catch (e) {
        console.error('[arion/seo/ai-prompts DELETE] our table write failed:', e.message);
        oursOk = false;
      }
      const projectId = vendorProjectId(site);
      if (!projectId) {
        if (!oursRemoved) return err(res, 404, 'NO_PROJECT', AI_NOT_SET_UP_WORDS);
        return res.json({ ok: true, ours: { ok: oursOk, removed: oursRemoved }, vendor: { ok: false, skipped: 'no_project' } });
      }
      let vendorOk = false;
      try {
        const sr = await vendorLib();
        vendorOk = !!(await sr.removeAIPrompt(projectId, llmId, [Number(k2siteLlmId)], tenantId));
      } catch (e) {
        console.warn('[arion/seo/ai-prompts DELETE] the earlier tracker failed:', e.message);
        vendorOk = false;
      }
      res.json({ ok: vendorOk || oursRemoved > 0, ours: { ok: oursOk, removed: oursRemoved }, vendor: { ok: vendorOk } });
    } catch (e) {
      console.error('[arion/seo/ai-prompts DELETE]', e);
      err(res, 500, 'INTERNAL_ERROR', e.message);
    }
  });

  return router;
}

export default createSeoTrackedRouter;
