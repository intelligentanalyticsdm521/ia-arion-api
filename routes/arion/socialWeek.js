// routes/arion/socialWeek.js - Social Hub > Drafts: a week of social drafts (IDA
// runs your social media, approved 16 Nov 2026, questions 4, 7, 8, 10, 11).
//
//   GET  /arion/social-week?start=YYYY-MM-DD   the week (next week by default): each draft as the
//        card shows it (reel screens and its MP4, the caption per network, accounts, the day and
//        time from the plan, Approve / Change something / Open in Canvas Studio / Skip), the
//        counts in words, the week's usage in plain words, and "ask me above N%" when the plan set one
//   POST /arion/social-week/approve  { start?, outputIds? }   "Approve the week" (every waiting draft
//        of that week) or one Approve; each goes out at its planned time on its planned accounts
//   POST /arion/social-week/:outputId/skip                     "Skip" (Needs you's Skip)
//   GET  /arion/social-style   this business's post style, in words (7 Dec 2026: infographics by default; Social Hub >
//        Plan shows it): { style, words, from: plan | setting | default }
//
// Mounted under /arion (requireAuth -> tenantResolution -> requireArionAccess -> arionRouteFeatures);
// the writes behind requireArionTenantAdmin (routes/arion.js). The business is req.tenant.tenantId.
// Every refusal is a plain sentence.

import { Router } from 'express';
import { getServicesPool } from '../../db/servicesPool.js';
import { briefFor as seamBriefFor } from '../../lib/teamSeam.js';
import { timeZoneFor } from '../../lib/contentPlan/layers.js';
import { knowledgeFor } from '../../lib/team/knowledge.js';
import { weekOf, weekWords, weekCountWords, usageWords, overAskAbove, WEEK_WORDS } from '../../lib/socialPlan/week.js';
import { readWeek, waitingOf, approveDrafts, skipDraft, averageDraftCredits, shareOfMonth } from '../../lib/socialPlan/weekStore.js';
import { askAbovePercent } from '../../lib/socialPlan/plan.js';
import { styleFor } from '../../lib/socialPlan/styleStore.js';
import { personName } from './reviewReplies.js';

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const SOCIAL_WEEK_WORDS = Object.freeze({
  server: 'Something went wrong on our side. Nothing was changed. Try again in a minute.',
  badWeek: 'Choose the week by its Monday, as YYYY-MM-DD.',
  notFound: "That draft isn't waiting for you any more.",
  skipped: 'Skipped. It will not go out.',
});

const fail = (res, status, code, message) => res.status(status).json({ error: { code, message, status } });

export function makeSocialWeekRouter({ getPool = getServicesPool, briefFor = seamBriefFor, deps = {} } = {}) {
  const router = Router();

  const context = async (req) => {
    const pool = await getPool();
    const tenantId = req.tenant.tenantId;
    const read = await briefFor(tenantId).catch(() => null);
    const tz = await (deps.timeZoneFor || timeZoneFor)(pool, tenantId, read?.ok ? read.brief : null);
    const start = req.query?.start || req.body?.start || null;
    return { pool, tenantId, tz, week: weekOf(new Date(), tz, start && DAY.test(String(start)) ? String(start) : null) };
  };

  router.get('/social-week', async (req, res) => {
    if (req.query.start && !DAY.test(String(req.query.start))) return fail(res, 400, 'BAD_WEEK', SOCIAL_WEEK_WORDS.badWeek);
    try {
      const { pool, tenantId, tz, week } = await context(req);
      const drafts = await (deps.readWeek || readWeek)(pool, { tenantId, week, tz });
      // The week's use (question 10): this business's own recent social drafts, times this week's count.
      const avg = await (deps.averageDraftCredits || averageDraftCredits)(pool, { tenantId });
      let month = null;
      try {
        const ent = await (deps.getEntitlements || (await import('../../lib/entitlements.js')).getEntitlements)(tenantId);
        month = ent?.usage_plan?.credits_month ?? null;
      } catch { month = null; }
      const writing = drafts.filter((d) => !d.yours);
      const share = avg == null ? null : shareOfMonth(avg * writing.length, month);
      const estimate = drafts.some((d) => d.status === 'writing');
      let askAbove = null;
      try {
        const k = await (deps.knowledgeFor || knowledgeFor)(tenantId, 'arion.social');
        askAbove = k?.ok ? askAbovePercent(k.knowledge?.playbook_md || '') : null;
      } catch { askAbove = null; }
      return res.json({
        data: {
          week: { start: week.start, end: week.end, label: weekWords(week.start, tz) },
          time_zone: tz,
          drafts,
          counts_words: weekCountWords(drafts),
          waiting: waitingOf(drafts).length,
          usage: { share, words: usageWords({ share, estimate }), estimate },
          ask_above: askAbove,
          over_ask_above: overAskAbove(share, askAbove),
        },
      });
    } catch (err) {
      console.error('[arion/social-week:get]', err);
      return fail(res, 500, 'INTERNAL_ERROR', SOCIAL_WEEK_WORDS.server);
    }
  });

  // The post style this business's social posts get (its plan's own words, then its saved setting, then infographic).
  router.get('/social-style', async (req, res) => {
    try {
      const pool = await getPool();
      const tenantId = req.tenant.tenantId;
      let md = '';
      try {
        const k = await (deps.knowledgeFor || knowledgeFor)(tenantId, 'arion.social');
        md = k?.ok ? (k.knowledge?.playbook_md || '') : '';
      } catch { md = ''; }
      const s = await (deps.styleFor || styleFor)(pool, tenantId, md);
      return res.json({ data: { style: s.style, words: s.words, from: s.from } });
    } catch (err) {
      console.error('[arion/social-style:get]', err);
      return fail(res, 500, 'INTERNAL_ERROR', SOCIAL_WEEK_WORDS.server);
    }
  });

  router.post('/social-week/approve', async (req, res) => {
    const asked = Array.isArray(req.body?.outputIds) ? req.body.outputIds.map(String).filter((x) => GUID.test(x)) : null;
    if (req.body?.start && !DAY.test(String(req.body.start))) return fail(res, 400, 'BAD_WEEK', SOCIAL_WEEK_WORDS.badWeek);
    try {
      const { pool, tenantId, tz, week } = await context(req);
      const waiting = waitingOf(await (deps.readWeek || readWeek)(pool, { tenantId, week, tz }));
      // Only drafts of this business's week that still wait: an id from elsewhere is never approved here.
      const ids = asked && asked.length
        ? waiting.filter((d) => asked.map((x) => x.toLowerCase()).includes(d.output_id)).map((d) => d.output_id)
        : waiting.map((d) => d.output_id);
      if (!ids.length) return fail(res, 409, 'NOTHING_WAITING', WEEK_WORDS.noneWaiting);
      const out = await (deps.approveDrafts || approveDrafts)(pool, { tenantId, outputIds: ids, actor: personName(req) });
      return res.json({ data: { approved: out.approved, failed: out.failed, words: WEEK_WORDS.approved(out.approved.length, out.failed.length) } });
    } catch (err) {
      console.error('[arion/social-week:approve]', err);
      return fail(res, 500, 'INTERNAL_ERROR', SOCIAL_WEEK_WORDS.server);
    }
  });

  router.post('/social-week/:outputId/skip', async (req, res) => {
    const id = String(req.params.outputId || '');
    if (!GUID.test(id)) return fail(res, 404, 'NOT_FOUND', SOCIAL_WEEK_WORDS.notFound);
    try {
      const pool = await getPool();
      const out = await (deps.skipDraft || skipDraft)(pool, { tenantId: req.tenant.tenantId, outputId: id, actor: personName(req), reason: req.body?.reason ?? null });
      return res.json({ data: { ...(out || {}), words: SOCIAL_WEEK_WORDS.skipped } });
    } catch (err) {
      if (err?.name === 'DecisionRefused') return fail(res, err.status || 409, err.code || 'REFUSED', err.message);
      console.error('[arion/social-week:skip]', err);
      return fail(res, 500, 'INTERNAL_ERROR', SOCIAL_WEEK_WORDS.server);
    }
  });

  return router;
}

export default makeSocialWeekRouter();
