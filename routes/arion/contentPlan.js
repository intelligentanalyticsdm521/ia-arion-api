// routes/arion/contentPlan.js — Set up ARION and the month plan
// (SCOPE_AGENT_KNOWLEDGE_AND_LEARNING 3.2; the Portal's Agents & Automations > ARION).
//
//   POST  /arion/agent-setup/read        { text, filename?, answers? }  -> a PROPOSAL, nothing written
//   POST  /arion/content-plan/propose    { roleKey, month? }            -> the month planned, rows saved 'proposed'
//   GET   /arion/content-plan?month=YYYY-MM&roleKey=                    -> the rows and the progress
//   PATCH /arion/content-plan/:id        { topic?, keyword?, planned_at?, label?, brief?, remove? }
//   POST  /arion/content-plan/write      { itemIds }                    -> 202; drafted in the background, one at a time
//   POST  /arion/content-plan/output/:outputId/image                    -> makes a planned blog draft's picture again
//   POST  /arion/content-plan/:id/answers  { answers: [string|null] }     -> the owner's answers; written with them
//   POST  /arion/content-plan/:id/rewrite  { topic?, keyword?, brief?, owner_input? } -> the draft set aside, written again
//   POST  /arion/content-plan/output/:outputId/preview                  -> a blog draft on the website's own look
//
// Mounted under /arion (requireAuth -> tenantResolution -> requireArionAccess
// -> arionRouteFeatures) and, for the writes, requireArionTenantAdmin
// (routes/arion.js). The business is req.tenant.tenantId, never a body field.
// Every refusal is a plain sentence.

import { Router } from 'express';
import { getServicesPool } from '../../db/servicesPool.js';
import { readSetup } from '../../lib/contentPlan/setupRead.js';
import { proposePlan, nextMonth } from '../../lib/contentPlan/planner.js';
import { PlanError } from '../../lib/contentPlan/modelCall.js';
import {
  listPlan, progressOf, getItem, updateItem, publicItem, planSchemaReady, questionsOf, saveAnswers, resetForRewrite,
} from '../../lib/contentPlan/store.js';
import { writeItems, enqueue } from '../../lib/contentPlan/writer.js';
import { ROLE_TYPES, timeZoneFor } from '../../lib/contentPlan/layers.js';
import { briefFor as seamBriefFor } from '../../lib/teamSeam.js';
import { makeFeaturedImage } from '../../lib/contentPlan/featuredImage.js';
import { loadLayers } from '../../lib/contentPlan/layers.js';
import { previewBlogDraft, PREVIEW_WORDS } from '../../lib/contentAgent/blogPreview.js';
import sql from 'mssql';

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export const MIN_LEAD_MS = 30 * 60 * 1000;

export const ROUTE_WORDS = Object.freeze({
  server: 'Something went wrong on our side. Nothing was changed. Try again in a minute.',
  notReady: "The month plan isn't switched on for your account yet.",
  badMonth: 'Choose the month as YYYY-MM.',
  badRole: 'Choose Blog Posts or Social Media.',
  notFound: "That row isn't on your plan.",
  noIds: 'Choose the rows to write first.',
  tooMany: 'Choose 40 rows or fewer at a time.',
  badTime: 'Pick a date and time that is still ahead.',
  empty: (f) => `The ${f} can't be empty.`,
  tooLong: (f, n) => `Keep the ${f} under ${n} characters.`,
  nothing: 'Nothing was sent to change.',
  written: "Its draft is already written, so only its date can change. Change the words in Needs you.",
  scheduled: 'It is already scheduled in Social Studio, so change its time there.',
  published: 'It is already on your website.',
  cantRemove: "Its draft is already written. Skip the draft in Needs you instead.",
  moved: 'That row changed somewhere else just now, so nothing was changed. Look again.',
  writing: (n) => `Writing ${n} ${n === 1 ? 'draft' : 'drafts'}, one at a time. Each one waits for you in Needs you.`,
  noDraft: "That draft isn't one of your planned posts.",
  imageDone: 'The picture is made. It shows on the draft in Needs you.',
  imageOut: "That post is already on your website, so its picture can't change here.",
  notAsking: "ARION isn't waiting for your answers on this one.",
  badAnswers: (n) => `Send an answer (or a blank) for each of the ${n} questions.`,
  answerLong: 'Keep each answer under 4,000 characters.',
  answered: "Thanks. ARION is writing it with your answers now. It comes back to Needs you when it's done.",
  cantRewrite: "This one can't be written again: its draft is approved, scheduled or already out.",
  rewriting: "ARION is writing it again now. It comes back to Needs you when it's done.",
  rewritingAsk: "ARION is getting your questions ready. They show in Needs you in a minute or two.",
});

export const ANSWER_MAX = 4000;

/** The answers sent for the stored questions, checked. PURE. @returns {{ questions } | { error }} */
export function readAnswers(body, stored) {
  const answers = Array.isArray(body?.answers) ? body.answers : null;
  if (!answers || answers.length !== stored.length) return { error: ROUTE_WORDS.badAnswers(stored.length) };
  const questions = [];
  for (let i = 0; i < stored.length; i += 1) {
    const a = answers[i] == null ? '' : String(answers[i]).trim();
    if (a.length > ANSWER_MAX) return { error: ROUTE_WORDS.answerLong };
    questions.push({ q: stored[i].q, a: a || null });
  }
  return { questions };
}

const fail = (res, status, code, message) => res.status(status).json({ error: { code, message, status } });

function planFail(res, err, where) {
  if (err instanceof PlanError) return fail(res, err.status || 502, String(err.code || 'plan_failed').toUpperCase(), err.message);
  console.error(`[arion/content-plan:${where}]`, err);
  return fail(res, 500, 'INTERNAL_ERROR', ROUTE_WORDS.server);
}

const userIdOf = (req) => req.auth?.oid || req.user?.oid || null;

/** The fields a PATCH may change, checked. PURE. @returns {{ fields } | { error }} */
export function readPatch(body, now = Date.now()) {
  const b = body && typeof body === 'object' ? body : {};
  const fields = {};
  for (const [name, max, required] of [['topic', 300, true], ['keyword', 200, true], ['label', 120, false], ['brief', 4000, false]]) {
    if (b[name] === undefined) continue;
    const v = b[name] == null ? '' : String(b[name]).trim();
    if (required && !v) return { error: ROUTE_WORDS.empty(name) };
    if (v.length > max) return { error: ROUTE_WORDS.tooLong(name, max) };
    fields[name] = v || null;
  }
  if (b.owner_input !== undefined) fields.owner_input = b.owner_input === true;
  if (b.planned_at !== undefined) {
    const at = new Date(b.planned_at);
    if (Number.isNaN(at.getTime()) || at.getTime() < now + MIN_LEAD_MS) return { error: ROUTE_WORDS.badTime };
    fields.planned_at = at.toISOString();
  }
  return { fields, remove: b.remove === true };
}

export function makeContentPlanRouter({ getPool = getServicesPool, briefFor = seamBriefFor, deps = {} } = {}) {
  const router = Router();
  const ready = async (res, pool) => {
    if (await (deps.planSchemaReady || planSchemaReady)(pool)) return true;
    fail(res, 503, 'PLAN_NOT_READY', ROUTE_WORDS.notReady);
    return false;
  };

  // ── Set up ARION: read and propose. Writes nothing. ──────────────────────
  router.post('/agent-setup/read', async (req, res) => {
    try {
      const pool = await getPool();
      const proposal = await (deps.readSetup || readSetup)({
        pool, tenantId: req.tenant.tenantId, userId: userIdOf(req),
        text: typeof req.body?.text === 'string' ? req.body.text : '',
        filename: req.body?.filename ? String(req.body.filename).slice(0, 260) : null,
        answers: req.body?.answers ?? null,
      });
      return res.json({ data: proposal });
    } catch (err) { return planFail(res, err, 'setup-read'); }
  });

  // ── The month plan ───────────────────────────────────────────────────────
  router.post('/content-plan/propose', async (req, res) => {
    const roleKey = String(req.body?.roleKey || '');
    if (!ROLE_TYPES[roleKey]) return fail(res, 400, 'BAD_ROLE', ROUTE_WORDS.badRole);
    const month = req.body?.month ? String(req.body.month) : null;
    if (month && !MONTH.test(month)) return fail(res, 400, 'BAD_MONTH', ROUTE_WORDS.badMonth);
    try {
      const pool = await getPool();
      if (!(await ready(res, pool))) return undefined;
      const plan = await (deps.proposePlan || proposePlan)({ pool, tenantId: req.tenant.tenantId, userId: userIdOf(req), roleKey, month });
      return res.json({
        data: {
          month: plan.month, roleKey: plan.roleKey, time_zone: plan.timeZone,
          items: plan.items, dropped: plan.dropped, notes: plan.notes, progress: progressOf(plan.items),
        },
      });
    } catch (err) { return planFail(res, err, 'propose'); }
  });

  router.get('/content-plan', async (req, res) => {
    const roleKey = req.query.roleKey ? String(req.query.roleKey) : null;
    if (roleKey && !ROLE_TYPES[roleKey]) return fail(res, 400, 'BAD_ROLE', ROUTE_WORDS.badRole);
    let month = req.query.month ? String(req.query.month) : null;
    if (month && !MONTH.test(month)) return fail(res, 400, 'BAD_MONTH', ROUTE_WORDS.badMonth);
    try {
      const pool = await getPool();
      if (!(await ready(res, pool))) return undefined;
      const read = await briefFor(req.tenant.tenantId).catch(() => null);
      const tz = await (deps.timeZoneFor || timeZoneFor)(pool, req.tenant.tenantId, read?.ok ? read.brief : null);
      if (!month) month = nextMonth(tz);
      const items = await (deps.listPlan || listPlan)(pool, { tenantId: req.tenant.tenantId, month, roleKey });
      return res.json({ data: { month, roleKey, time_zone: tz, items, progress: progressOf(items) } });
    } catch (err) { return planFail(res, err, 'list'); }
  });

  router.patch('/content-plan/:id', async (req, res) => {
    const { id } = req.params;
    if (!GUID.test(id)) return fail(res, 404, 'NOT_FOUND', ROUTE_WORDS.notFound);
    const patch = readPatch(req.body);
    if (patch.error) return fail(res, 400, 'BAD_REQUEST', patch.error);
    if (!patch.remove && !Object.keys(patch.fields).length) return fail(res, 400, 'NOTHING_TO_CHANGE', ROUTE_WORDS.nothing);
    try {
      const pool = await getPool();
      if (!(await ready(res, pool))) return undefined;
      const tenantId = req.tenant.tenantId;
      const row = await (deps.getItem || getItem)(pool, tenantId, id);
      if (!row || row.status === 'removed') return fail(res, 404, 'NOT_FOUND', ROUTE_WORDS.notFound);
      const before = ['proposed', 'approved', 'failed'].includes(row.status);
      if (row.published_at || row.output_published_at) return fail(res, 409, 'PUBLISHED', ROUTE_WORDS.published);

      let fields;
      if (patch.remove) {
        if (!before) return fail(res, 409, 'ALREADY_WRITTEN', ROUTE_WORDS.cantRemove);
        fields = { status: 'removed' };
      } else {
        fields = patch.fields;
        const wordsChange = ['topic', 'keyword', 'label', 'brief', 'owner_input'].some((k) => k in fields);
        if (wordsChange && !before) return fail(res, 409, 'ALREADY_WRITTEN', ROUTE_WORDS.written);
        if ('planned_at' in fields && row.scheduled_social_post_id && !String(row.scheduled_social_post_id).startsWith('claim:')) {
          return fail(res, 409, 'ALREADY_SCHEDULED', ROUTE_WORDS.scheduled);
        }
      }
      const changed = await (deps.updateItem || updateItem)(pool, { tenantId, itemId: id, expectedStatus: row.status, fields });
      if (!changed) return fail(res, 409, 'MOVED', ROUTE_WORDS.moved);
      const after = await (deps.getItem || getItem)(pool, tenantId, id);
      return res.json({ data: { item: publicItem(after) } });
    } catch (err) { return planFail(res, err, 'patch'); }
  });

  router.post('/content-plan/write', async (req, res) => {
    const ids = Array.isArray(req.body?.itemIds) ? req.body.itemIds.map(String).filter((x) => GUID.test(x)) : [];
    if (!ids.length) return fail(res, 400, 'NO_ITEMS', ROUTE_WORDS.noIds);
    if (ids.length > 40) return fail(res, 400, 'TOO_MANY', ROUTE_WORDS.tooMany);
    try {
      const pool = await getPool();
      if (!(await ready(res, pool))) return undefined;
      const out = await (deps.writeItems || writeItems)({ pool, tenantId: req.tenant.tenantId, itemIds: ids });
      // The writing goes on after this answer; GET /arion/content-plan shows its progress.
      out.done?.catch?.((e) => console.error(`[arion/content-plan:write] ${e.message}`));
      return res.status(202).json({
        data: {
          accepted: out.accepted, refused: out.refused,
          words: out.accepted.length ? ROUTE_WORDS.writing(out.accepted.length) : (out.refused[0]?.words || ROUTE_WORDS.noIds),
        },
      });
    } catch (err) { return planFail(res, err, 'write'); }
  });

  // The owner's answers to ARION's questions (a piece the playbook says needs
  // the owner's own words): saved, and the piece is written with them.
  router.post('/content-plan/:id/answers', async (req, res) => {
    const { id } = req.params;
    if (!GUID.test(id)) return fail(res, 404, 'NOT_FOUND', ROUTE_WORDS.notFound);
    try {
      const pool = await getPool();
      if (!(await ready(res, pool))) return undefined;
      const tenantId = req.tenant.tenantId;
      const row = await (deps.getItem || getItem)(pool, tenantId, id);
      if (!row || row.status === 'removed') return fail(res, 404, 'NOT_FOUND', ROUTE_WORDS.notFound);
      if (row.status !== 'questions') return fail(res, 409, 'NOT_ASKING', ROUTE_WORDS.notAsking);
      const read = readAnswers(req.body, questionsOf(row.questions_json));
      if (read.error) return fail(res, 400, 'BAD_REQUEST', read.error);
      const moved = await (deps.saveAnswers || saveAnswers)(pool, { tenantId, itemId: id, questions: read.questions });
      if (!moved) return fail(res, 409, 'MOVED', ROUTE_WORDS.moved);
      Promise.resolve((deps.enqueue || enqueue)(pool, tenantId, [String(id).toLowerCase()]))
        .catch((e) => console.error(`[arion/content-plan:answers] ${e.message}`));
      return res.status(202).json({ data: { words: ROUTE_WORDS.answered } });
    } catch (err) { return planFail(res, err, 'answers'); }
  });

  // "Write it again" (optionally with new words, or "ask me first"): the
  // waiting draft is set aside and the row is written again.
  router.post('/content-plan/:id/rewrite', async (req, res) => {
    const { id } = req.params;
    if (!GUID.test(id)) return fail(res, 404, 'NOT_FOUND', ROUTE_WORDS.notFound);
    const patch = readPatch({
      topic: req.body?.topic, keyword: req.body?.keyword, brief: req.body?.brief, owner_input: req.body?.owner_input,
    });
    if (patch.error) return fail(res, 400, 'BAD_REQUEST', patch.error);
    try {
      const pool = await getPool();
      if (!(await ready(res, pool))) return undefined;
      const tenantId = req.tenant.tenantId;
      const row = await (deps.getItem || getItem)(pool, tenantId, id);
      if (!row || row.status === 'removed') return fail(res, 404, 'NOT_FOUND', ROUTE_WORDS.notFound);
      const moved = await (deps.resetForRewrite || resetForRewrite)(pool, {
        tenantId, itemId: id, fields: patch.fields, reason: 'Written again from the plan.',
      });
      if (!moved) return fail(res, 409, 'CANT_REWRITE', ROUTE_WORDS.cantRewrite);
      Promise.resolve((deps.enqueue || enqueue)(pool, tenantId, [String(id).toLowerCase()]))
        .catch((e) => console.error(`[arion/content-plan:rewrite] ${e.message}`));
      const asks = patch.fields.owner_input === true || (patch.fields.owner_input === undefined && (row.owner_input === true || row.owner_input === 1));
      return res.status(202).json({ data: { words: asks ? ROUTE_WORDS.rewritingAsk : ROUTE_WORDS.rewriting } });
    } catch (err) { return planFail(res, err, 'rewrite'); }
  });

  // A planned blog draft's picture, made again (the first try can fail: the
  // image model was renamed under us on 26 Oct 2026 and four of IA's drafts
  // came out with none). Only a planned blog post not yet on the website.
  router.post('/content-plan/output/:outputId/image', async (req, res) => {
    const outputId = String(req.params.outputId || '');
    if (!GUID.test(outputId)) return fail(res, 404, 'NOT_FOUND', ROUTE_WORDS.noDraft);
    const tenantId = req.tenant.tenantId;
    try {
      const pool = await getPool();
      if (!(await ready(res, pool))) return undefined;
      const r = await pool.request()
        .input('t', sql.UniqueIdentifier, tenantId).input('o', sql.UniqueIdentifier, outputId)
        .query(`SELECT title, cover_image_prompt, content_type, plan_item_id, published_at
                  FROM arion.content_agent_output WHERE tenant_id = @t AND output_id = @o`);
      const draft = r.recordset?.[0];
      const social = draft?.content_type === 'social_post';
      if (!draft || !draft.plan_item_id || (draft.content_type !== 'blog_post' && !social)) return fail(res, 404, 'NOT_FOUND', ROUTE_WORDS.noDraft);
      if (draft.published_at) return fail(res, 409, 'PUBLISHED', ROUTE_WORDS.imageOut);
      const layers = await (deps.loadLayers || loadLayers)({ pool, tenantId, roleKey: social ? 'arion.social' : 'arion.blog' }).catch(() => null);
      const made = await (deps.makeFeaturedImage || makeFeaturedImage)({ pool, tenantId, outputId, draft, layers, social });
      if (!made?.ok) return fail(res, 502, String(made?.code || 'image_failed').toUpperCase(), made?.words || ROUTE_WORDS.server);
      return res.json({ data: { done: true, words: ROUTE_WORDS.imageDone, alt: made.alt } });
    } catch (err) { return planFail(res, err, 'image'); }
  });

  // A blog draft on the business's own website (SCOPE_DRAFT_PREVIEW_AND_BUILDER_EDIT
  // section 4): the plugin keeps it as one draft post and answers a signed link.
  // { data: { ok: true, url, expires_at, post_id } } or, when the website can't,
  // { data: { ok: false, code, html, words } } for a close preview in the Portal.
  router.post('/content-plan/output/:outputId/preview', async (req, res) => {
    const outputId = String(req.params.outputId || '');
    if (!GUID.test(outputId)) return fail(res, 404, 'NOT_FOUND', PREVIEW_WORDS.notFound);
    try {
      const pool = await getPool();
      const out = await (deps.previewBlogDraft || previewBlogDraft)({ pool, tenantId: req.tenant.tenantId, outputId });
      if (!out.ok && out.status) return fail(res, out.status, String(out.error || 'preview').toUpperCase(), out.message);
      return res.json({ data: out });
    } catch (err) { return planFail(res, err, 'preview'); }
  });

  return router;
}

export default makeContentPlanRouter();
