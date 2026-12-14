// routes/arion/contentPlan.js — Set up ARION and the month plan
// (SCOPE_AGENT_KNOWLEDGE_AND_LEARNING 3.2; the Portal's Agents & Automations > ARION).
//
//   POST  /arion/agent-setup/read        { text, filename?, answers? }  -> a PROPOSAL, nothing written
//   POST  /arion/content-plan/propose    { roleKey, month?, direction?, replace? } -> the month planned, rows saved 'proposed'
//   POST  /arion/content-plan/piece      { topic, keyword?, brief?, owner_input?, planned_at?, write? } -> ONE blog row for that topic, written now unless write: false (ask-ida-owner-words-1208)
//                                         (direction: the owner's words for the month, kept on each row's brief).
//                                         A month planning now (Ask IDA's run) is JOINED, never planned twice; a month
//                                         that already has proposed rows is replaced only with replace: true (Plan again).
//   GET   /arion/content-plan?month=YYYY-MM&roleKey=&withDrafts=1       -> the rows, the progress and what is
//                                         planning now (planning: planMonthDoor.planStatus, or null); notes: what ARION
//                                         said when it planned the month (a role's, kept by the planner); withDrafts:
//                                         each written row's draft title and words (Ask IDA's chat shows them)
//   GET   /arion/content-plan/take-topics?month=                         -> the owner's Take topics offered and picked
//   POST  /arion/content-plan/take-topics  { month }                     -> ARION offers 3 to 5 Take topics (kept; never twice)
//   POST  /arion/content-plan/take-topics/pick  { month, picks: [n] }    -> the 2 or 3 he picked fill the month's Take rows
//   PATCH /arion/content-plan/:id        { topic?, keyword?, planned_at?, label?, brief?, remove? }
//   POST  /arion/content-plan/write      { itemIds, asked? }            -> 202; drafted in the background, one at a time
//                                        (asked: the owner asked in Ask IDA's words; a held Take row takes its offered topic)
//   POST  /arion/content-plan/output/:outputId/image                    -> makes a planned blog draft's picture again
//   POST  /arion/content-plan/:id/answers  { answers: [string|null] }     -> the owner's answers; written with them
//   POST  /arion/content-plan/:id/rewrite  { topic?, keyword?, brief?, owner_input? } -> the draft set aside, written again
//   POST  /arion/content-plan/output/:outputId/preview                  -> a blog draft on the website's own look
//   POST  /arion/content-plan/output/:outputId/rewrite  { note, planned_at? } -> "Rewrite this post" (Needs you editor)
//   POST  /arion/content-plan/output/:outputId/keep-and-write { note, planned_at }
//                                                         -> "Keep this post, write a new one for this slot"
//
// Mounted under /arion (requireAuth -> tenantResolution -> requireArionAccess
// -> arionRouteFeatures) and, for the writes, requireArionTenantAdmin
// (routes/arion.js). The business is req.tenant.tenantId, never a body field.
// Every refusal is a plain sentence.

import { Router } from 'express';
import { getServicesPool } from '../../db/servicesPool.js';
import { readSetup } from '../../lib/contentPlan/setupRead.js';
import { proposePlan, nextMonth } from '../../lib/contentPlan/planner.js';
import { startRun, planStatus } from '../../lib/contentPlan/planMonthDoor.js';
import { earlyMonthNote } from '../../lib/contentPlan/earlyMonth.js';
import { offerTakeTopics, pickTakeTopics, unpickedTakes, readTakeTopics, takeTopicsReady, takeTopicsForAskedWrite, TAKE_WORDS } from '../../lib/contentPlan/takeTopics.js';
import { PlanError } from '../../lib/contentPlan/modelCall.js';
import {
  listPlan, progressOf, getItem, updateItem, publicItem, planSchemaReady, questionsOf, saveAnswers, keepAnswers, notesOf, resetForRewrite,
  itemForOutput, splitSlot, REWRITE_FROM_PLAN_REASON, addPlanItems, recentPieceByTopic, readMonthNotes,
} from '../../lib/contentPlan/store.js';
import { reviseDraft } from '../../lib/contentAgent/revise.js';
import { askTopic } from '../../lib/contentAgent/runner.js';
import { localParts } from '../../lib/businessTimeZone.js';
import { writeItems, enqueue, WRITE_WORDS } from '../../lib/contentPlan/writer.js';
import { seriesOf } from '../../lib/contentAgent/voicePrompt.js';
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
  planExists: (n, month) => `${month} already has a plan (${n} ${n === 1 ? 'row' : 'rows'}). It shows below; press Plan again to replace it.`,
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
  // ask-ida-pass2-1208: an answer given in the chat one question at a time is saved, never sent for the rewrite.
  kept: 'Saved. Nothing is rewritten until you press Send my notes and answers.',
  cantRewrite: "This one can't be written again: its draft is approved, scheduled or already out.",
  rewriting: "ARION is writing it again now. It comes back to Needs you when it's done.",
  rewritingAsk: "ARION is getting your questions ready. They show in Needs you in a minute or two.",
  // The Needs you editor (SCOPE_ARION_EDITOR_TELL_AGENT_AND_DATE_2026-10-31).
  noNote: 'Tell ARION what to change first.',
  noteLong: (n) => `Keep your note under ${n.toLocaleString('en-US')} characters.`,
  noDraftHere: "That draft isn't waiting for you any more.",
  revised: 'ARION wrote it again with your note. Look it over, then approve it.',
  notPlanned: "This post isn't on your month plan, so it has no slot to give. Use Rewrite this post instead.",
  keepNeedsDate: 'Pick a new date for this post in When it goes out first. The new post takes its old slot.',
  kept: "This post moves to its new date. ARION is writing a new one for its old slot with your note. It comes back to Needs you when it's done.",
  cantKeep: "This one can't be moved: its draft is approved, scheduled or already out.",
});

/** The longest note the Needs you editor sends (the drafting prompt reads up to OWNER_ASK_MAX). */
export const NOTE_MAX = 2000;

/** The note and the optional new date from the Needs you editor, checked. PURE. @returns {{ note, planned_at? } | { error }} */
export function readNote(body, now = Date.now()) {
  const note = typeof body?.note === 'string' ? body.note.trim() : '';
  if (!note) return { error: ROUTE_WORDS.noNote };
  if (note.length > NOTE_MAX) return { error: ROUTE_WORDS.noteLong(NOTE_MAX) };
  const out = { note };
  if (body?.planned_at !== undefined && body?.planned_at !== null && body?.planned_at !== '') {
    const p = readPatch({ planned_at: body.planned_at }, now);
    if (p.error) return { error: p.error };
    out.planned_at = p.fields.planned_at;
  }
  return out;
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "2027-01" -> "January 2027". PURE. */
export const monthLabel = (m) => (MONTH.test(String(m || '')) ? `${MONTH_NAMES[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}` : String(m || ''));

/** The plan month ("YYYY-MM") an instant falls in on the business's clock. PURE. */
export const monthOn = (at, tz) => localParts(at, tz).month;

/** Two instants in the same minute (the slot did not move). PURE. */
const sameMinute = (a, b) => Math.floor(new Date(a).getTime() / 60000) === Math.floor(new Date(b).getTime() / 60000);

export const ANSWER_MAX = 4000;

/** The answers sent for the stored questions, checked. PURE. @returns {{ questions } | { error }} */
/**
 * One piece asked for in the chat (Codex 8 Dec 2026: "Write the first draft of a blog post about getting your lawn
 * ready for winter, then give me 5 to 8 questions ..." went to a MONTH plan's card and the chat showed an unrelated
 * planned post as if it were the result). Checked: { topic, keyword, brief, ownerInput, plannedAt (null: place false, not on the plan) } or { error }. PURE.
 */
/** The series a piece asked for in the chat is written in ("Brandon's Take"), as the row's label, and its topic without it. PURE. */
export function seriesLabelOf(asked, given = null) {
  const own = seriesOf(String(given || '').trim().slice(0, 100));
  const m = String(asked || '').replace(/’/g, "'").match(/\b([A-Z][a-z]{1,20})'s take\b/i);
  if (!own && !m) return { label: null, topic: asked };
  const label = own || `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()}'s Take`;
  // "Brandon's Take: why music gives us chills" -> the topic is what comes after the series name.
  const rest = m && m.index === 0 ? asked.slice(m[0].length).replace(/^\s*(?:[:\-–—|]|on|about)\s*/i, '').trim() : '';
  return { label, topic: rest || asked };
}

export function readPiece(body, now = Date.now()) {
  const b = body && typeof body === 'object' ? body : {};
  const asked = String(b.topic ?? '').replace(/\s+/g, ' ').trim();
  if (!asked) return { error: ROUTE_WORDS.empty('topic') };
  if (asked.length > 300) return { error: ROUTE_WORDS.tooLong('topic', 300) };
  // A piece the owner writes with us ("Brandon's Take: why music gives us chills") keeps its series as the row's label,
  // so it reads the owner's past posts in that series and his section waits for his words (D-ARION-CHAT-TAKE-NO-LABEL,
  // e2e 9 Dec 2026: a Take asked for in Ask IDA got label null and was written as a plain post).
  const { label, topic } = b.role === 'arion.social' ? { label: null, topic: asked } : seriesLabelOf(asked, b.label);
  const keyword = (String(b.keyword ?? '').replace(/\s+/g, ' ').trim() || topic).slice(0, 200);
  const brief = String(b.brief ?? '').trim().slice(0, 4000) || null;
  // A piece the owner answers questions for (a first draft, then the questions, then the rewrite) unless they said no.
  // J4 social (9 Dec 2026): a social post asked for in the chat is one social_post row on the Social plan. It never asks the
  // owner questions (its playbook writes it from the business's own facts); its networks are the ones the owner named.
  const social = b.role === 'arion.social';
  const channels = social ? (Array.isArray(b.channels) ? b.channels.map((c) => String(c).toLowerCase().replace(/[^a-z0-9_]/g, '')).filter(Boolean).slice(0, 8) : []) : ['website'];
  const roleKey = social ? 'arion.social' : 'arion.blog';
  const ownerInput = social ? false : b.owner_input !== false;
  // Ask IDA J4 (owner, 9 Dec 2026, "Leave it off, ask"): a piece asked for in the chat with place: false is NOT put on the plan
  // (planned_at stays empty); the chat's card offers "Put it on <day>" and presses PATCH /content-plan/:id { planned_at }.
  if (b.place === false) {
    return { topic, label, keyword, brief, ownerInput, write: b.write !== false, plannedAt: null, unplaced: true, roleKey, channels };
  }
  let plannedAt = b.planned_at ? Date.parse(String(b.planned_at)) : NaN;
  if (!Number.isFinite(plannedAt)) {
    const d = new Date(now + 7 * 24 * 3600 * 1000);
    plannedAt = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 15, 0, 0);
  }
  if (plannedAt <= now) return { error: ROUTE_WORDS.badTime };
  // write false: only ADD the topic to the plan (test bank B15, "Add the second one to my plan"); nothing written yet.
  return { topic, label, keyword, brief, ownerInput, write: b.write !== false, plannedAt: new Date(plannedAt).toISOString(), roleKey, channels };
}

export function readAnswers(body, stored) {
  const answers = Array.isArray(body?.answers) ? body.answers : null;
  if (!answers || answers.length !== stored.length) return { error: ROUTE_WORDS.badAnswers(stored.length) };
  const questions = [];
  for (let i = 0; i < stored.length; i += 1) {
    const a = answers[i] == null ? '' : String(answers[i]).trim();
    if (a.length > ANSWER_MAX) return { error: ROUTE_WORDS.answerLong };
    questions.push({ q: stored[i].q, a: a || null });
  }
  // The owner's notes on the first draft (ask-ida-owner-words-1208): optional, the rewrite follows them.
  const notes = body?.notes == null ? '' : String(body.notes).trim();
  if (notes.length > NOTES_MAX) return { error: ROUTE_WORDS.answerLong };
  return { questions, notes: notes || null };
}

export const NOTES_MAX = 8000;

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
  /** The business's time zone (the plan's month is on its clock). */
  const zoneOf = async (tenantId, pool) => {
    const read = await briefFor(tenantId).catch(() => null);
    return (deps.timeZoneFor || timeZoneFor)(pool, tenantId, read?.ok ? read.brief : null);
  };
  /**
   * The plan row a waiting draft was written for, when it is that row's
   * current draft: { item } (null for an unplanned draft), or { error }.
   */
  const planRowOf = async (pool, tenantId, outputId) => {
    const linked = await (deps.itemForOutput || itemForOutput)(pool, tenantId, outputId);
    if (!linked) return { item: null };
    const row = await (deps.getItem || getItem)(pool, tenantId, linked.item_id);
    if (!row || row.status === 'removed' || String(row.output_id || '').toLowerCase() !== outputId.toLowerCase()) {
      return { error: [409, 'MOVED', ROUTE_WORDS.noDraftHere] };
    }
    return { item: row };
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
    let month = req.body?.month ? String(req.body.month) : null;
    if (month && !MONTH.test(month)) return fail(res, 400, 'BAD_MONTH', ROUTE_WORDS.badMonth);
    try {
      const pool = await getPool();
      if (!(await ready(res, pool))) return undefined;
      const tenantId = req.tenant.tenantId;
      if (!month) month = nextMonth(await zoneOf(tenantId, pool));
      const direction = typeof req.body?.direction === 'string' ? req.body.direction : null;
      const list = deps.listPlan || listPlan;
      // Never a second plan over one that is planning (Ask IDA's run, or this tab in another window): join it.
      // Never over rows already proposed unless the owner pressed Plan again (replace: true).
      const status = planStatus(tenantId, month);
      if (!status?.running && req.body?.replace !== true) {
        const have = (await list(pool, { tenantId, month, roleKey })).filter((i) => i.status === 'proposed');
        if (have.length) return fail(res, 409, 'PLAN_EXISTS', ROUTE_WORDS.planExists(have.length, monthLabel(month)));
      }
      const { joined, promise } = startRun({
        tenantId, month, roles: [roleKey], source: 'plan_tab',
        planRole: (rk) => (deps.proposePlan || proposePlan)({ pool, tenantId, userId: userIdOf(req), roleKey: rk, month, direction }),
      });
      const results = await promise;
      const mine = results.find((r) => r.roleKey === roleKey);
      if (mine && !mine.ok) throw mine.error || new PlanError(mine.words, mine.code);
      const plan = mine?.plan;
      const items = plan && !joined ? plan.items : await list(pool, { tenantId, month, roleKey });
      return res.json({
        data: {
          month, roleKey, time_zone: plan?.timeZone || null, joined,
          items, dropped: plan?.dropped || [], notes: joined ? ['ARION was already planning this month from Ask IDA, so this is that plan.'] : plan?.notes || [], progress: progressOf(items),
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
      const withDrafts = req.query.withDrafts === '1';
      const items = await (deps.listPlan || listPlan)(pool, { tenantId: req.tenant.tenantId, month, roleKey, ...(withDrafts ? { withDrafts } : {}) });
      // "You're doing December early": the role's automatic run will skip a month that has rows (D-EARLY-MONTH-RUN).
      let early_note = null;
      if (roleKey && items.length) {
        try {
          const js = await (deps.jobStateFor || (await import('../../lib/team/jobState.js')).jobStateFor)(req.tenant.tenantId, roleKey);
          const st = js?.ok ? js.state : null;
          if (st) {
            early_note = earlyMonthNote({
              month, hasRows: true, tz, now: deps.now ? deps.now() : new Date(),
              schedule: { repeat: st.scheduleRepeat, nth: st.scheduleNth, monthDay: st.scheduleMonthDay, runDay: st.scheduleRunDay || st.vars?.run_day, runTime: st.scheduleRunTime || st.vars?.run_time },
            });
          }
        } catch (err) { console.warn('[content-plan] early note not read:', err.message); }
      }
      // D-ARION-PLAN-NOTES-HIDDEN: what ARION said when it planned this month (kept by the planner), shown on the Plan tab.
      let notes = [];
      if (roleKey && items.length) {
        notes = await (deps.readMonthNotes || readMonthNotes)(pool, { tenantId: req.tenant.tenantId, roleKey, month })
          .catch((err) => { console.warn('[content-plan] plan notes not read:', err.message); return []; });
      }
      return res.json({ data: { month, roleKey, time_zone: tz, items, progress: progressOf(items), planning: planStatus(req.tenant.tenantId, month), early_note, notes } });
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
      // The month the row shows under moves with its date.
      if ('planned_at' in fields) fields = { ...fields, plan_month: monthOn(fields.planned_at, await zoneOf(tenantId, pool)) };
      const changed = await (deps.updateItem || updateItem)(pool, { tenantId, itemId: id, expectedStatus: row.status, fields });
      if (!changed) return fail(res, 409, 'MOVED', ROUTE_WORDS.moved);
      const after = await (deps.getItem || getItem)(pool, tenantId, id);
      return res.json({ data: { item: publicItem(after) } });
    } catch (err) { return planFail(res, err, 'patch'); }
  });

  // ── The owner's Take topics: ARION offers 3 to 5, the owner picks 2 or 3 (takeTopics.js) ──
  router.get('/content-plan/take-topics', async (req, res) => {
    const month = String(req.query.month || '');
    if (!MONTH.test(month)) return fail(res, 400, 'BAD_MONTH', ROUTE_WORDS.badMonth);
    try {
      const pool = await getPool();
      if (!(await ready(res, pool))) return undefined;
      if (!(await (deps.takeTopicsReady || takeTopicsReady)(pool))) return res.json({ data: { month, ready: false, options: [], picked: null } });
      const kept = await (deps.readTakeTopics || readTakeTopics)(pool, { tenantId: req.tenant.tenantId, month });
      return res.json({ data: { month, ready: true, options: kept?.options || [], picked: kept?.picked || null } });
    } catch (err) { return planFail(res, err, 'take-topics'); }
  });

  router.post('/content-plan/take-topics', async (req, res) => {
    const month = String(req.body?.month || '');
    if (!MONTH.test(month)) return fail(res, 400, 'BAD_MONTH', ROUTE_WORDS.badMonth);
    try {
      const pool = await getPool();
      if (!(await ready(res, pool))) return undefined;
      const offer = await (deps.offerTakeTopics || offerTakeTopics)({ pool, tenantId: req.tenant.tenantId, userId: userIdOf(req), month });
      return res.json({ data: offer });
    } catch (err) { return planFail(res, err, 'take-topics-offer'); }
  });

  router.post('/content-plan/take-topics/pick', async (req, res) => {
    const month = String(req.body?.month || '');
    if (!MONTH.test(month)) return fail(res, 400, 'BAD_MONTH', ROUTE_WORDS.badMonth);
    try {
      const pool = await getPool();
      if (!(await ready(res, pool))) return undefined;
      const tz = await zoneOf(req.tenant.tenantId, pool);
      const out = await (deps.pickTakeTopics || pickTakeTopics)({ pool, tenantId: req.tenant.tenantId, month, picks: req.body?.picks, tz });
      return res.json({ data: { ...out, time_zone: tz, progress: progressOf(out.items) } });
    } catch (err) { return planFail(res, err, 'take-topics-pick'); }
  });

  router.post('/content-plan/write', async (req, res) => {
    const ids = Array.isArray(req.body?.itemIds) ? req.body.itemIds.map(String).filter((x) => GUID.test(x)) : [];
    if (!ids.length) return fail(res, 400, 'NO_ITEMS', ROUTE_WORDS.noIds);
    if (ids.length > 40) return fail(res, 400, 'TOO_MANY', ROUTE_WORDS.tooMany);
    try {
      const pool = await getPool();
      if (!(await ready(res, pool))) return undefined;
      // A Take row waits for the owner's pick of the month's Take topics (takeTopics.js).
      const rows = await Promise.all(ids.map((id) => (deps.getItem || getItem)(pool, req.tenant.tenantId, id)));
      let held = await (deps.unpickedTakes || unpickedTakes)(pool, { tenantId: req.tenant.tenantId, rows: rows.filter(Boolean) });
      // The owner asked for it in words (Ask IDA, asked: true; D-IDA-WRITE-NEVER-STARTED 7 Dec 2026): a held Take row
      // takes the offered topic it means and is written, never held silently. The Plan tab's button still holds.
      let heldWords = TAKE_WORDS.pickFirst;
      if (held.length && req.body?.asked === true) {
        const heldRows = rows.filter((r) => r && held.includes(String(r.item_id || r.id).toLowerCase()));
        const fill = await (deps.takeTopicsForAskedWrite || takeTopicsForAskedWrite)(pool, { tenantId: req.tenant.tenantId, rows: heldRows });
        held = fill.held;
        heldWords = TAKE_WORDS.noTopicYet;
      }
      const sendIds = ids.filter((id) => !held.includes(id.toLowerCase()));
      const out = sendIds.length
        ? await (deps.writeItems || writeItems)({ pool, tenantId: req.tenant.tenantId, itemIds: sendIds })
        : { accepted: [], refused: [], done: Promise.resolve([]) };
      out.refused = [...held.map((id) => ({ id, words: heldWords })), ...(out.refused || [])];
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

  // One blog piece asked for in the chat: a plan row for THAT topic, written now (a first draft and its questions
  // first when the owner gives their words). Asked twice within 30 minutes, the same row comes back (never two).
  router.post('/content-plan/piece', async (req, res) => {
    const read = readPiece(req.body);
    if (read.error) return fail(res, 400, 'BAD_REQUEST', read.error);
    try {
      const pool = await getPool();
      if (!(await ready(res, pool))) return undefined;
      const tenantId = req.tenant.tenantId;
      const tz = await zoneOf(tenantId, pool);
      let item = await (deps.recentPieceByTopic || recentPieceByTopic)(pool, { tenantId, topic: read.topic, minutes: 30, roleKey: read.roleKey });
      const again = !!item;
      if (!item) {
        [item] = await (deps.addPlanItems || addPlanItems)(pool, {
          tenantId, roleKey: read.roleKey, month: monthOn(read.plannedAt || new Date().toISOString(), tz),
          items: [{ planned_at: read.plannedAt, content_type: read.roleKey === 'arion.social' ? 'social_post' : 'blog_post', label: read.label || null, topic: read.topic, keyword: read.keyword, brief: read.brief || `Asked for in Ask IDA: ${read.topic}`, channels: read.channels, owner_input: read.ownerInput }],
        });
      }
      const id = String(item.id || item.item_id).toLowerCase();
      const out = !read.write || (again && item.status !== 'proposed' && item.status !== 'failed')
        ? { accepted: [], refused: [], done: Promise.resolve([]) }
        : await (deps.writeItems || writeItems)({ pool, tenantId, itemIds: [id] });
      out.done?.catch?.((e) => console.error(`[arion/content-plan:piece] ${e.message}`));
      return res.status(202).json({ data: { item_id: id, month: item.month || monthOn(read.plannedAt || new Date().toISOString(), tz), again, started: out.accepted.length, refused: out.refused, time_zone: tz } });
    } catch (err) { return planFail(res, err, 'piece'); }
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
      // keep: true (ask-ida-pass2-1208): saved into the same answers, the row keeps waiting, nothing is written.
      // Notes not sent with it stay as they were.
      if (req.body?.keep === true) {
        const notes = req.body?.notes == null ? notesOf(row.questions_json) : read.notes;
        const kept = await (deps.keepAnswers || keepAnswers)(pool, { tenantId, itemId: id, questions: read.questions, notes });
        if (!kept) return fail(res, 409, 'MOVED', ROUTE_WORDS.moved);
        return res.status(200).json({ data: { words: ROUTE_WORDS.kept, kept: true } });
      }
      // A piece written as the owner (their Take) is never sent to be written with none of their words (9 Dec 2026):
      // its section comes only from them. Refused here, the row keeps waiting, nothing is written.
      const series = row.content_type === 'blog_post' ? seriesOf(row.label) : null;
      if (series && !read.questions.some((x) => x.a) && !read.notes) return fail(res, 409, 'NO_ANSWERS', WRITE_WORDS.blockedOnAnswers(series));
      const moved = await (deps.saveAnswers || saveAnswers)(pool, { tenantId, itemId: id, questions: read.questions, notes: read.notes });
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
        tenantId, itemId: id, fields: patch.fields, reason: REWRITE_FROM_PLAN_REASON,
      });
      if (!moved) return fail(res, 409, 'CANT_REWRITE', ROUTE_WORDS.cantRewrite);
      Promise.resolve((deps.enqueue || enqueue)(pool, tenantId, [String(id).toLowerCase()]))
        .catch((e) => console.error(`[arion/content-plan:rewrite] ${e.message}`));
      const asks = patch.fields.owner_input === true || (patch.fields.owner_input === undefined && (row.owner_input === true || row.owner_input === 1));
      return res.status(202).json({ data: { words: asks ? ROUTE_WORDS.rewritingAsk : ROUTE_WORDS.rewriting } });
    } catch (err) { return planFail(res, err, 'rewrite'); }
  });

  // -- The Needs you editor: "Tell ARION what to change" ---------------------
  // (SCOPE_ARION_EDITOR_TELL_AGENT_AND_DATE_2026-10-31, Brandon's approved mockup.)
  //
  // "Rewrite this post": a PLANNED draft is set aside with the owner's note as
  // its reason (resetForRewrite) and its row is written again by the plan
  // writer, which puts the note and the set-aside draft in the prompt; a new
  // date from "When it goes out" moves the row at the same time. An UNPLANNED
  // draft (Ask ARGUS, the weekly run) is written again with the note by the
  // chat's own "change this" path (lib/contentAgent/revise.js): the draft as
  // it stands plus the note, every rule and check, back to waiting.
  router.post('/content-plan/output/:outputId/rewrite', async (req, res) => {
    const outputId = String(req.params.outputId || '');
    if (!GUID.test(outputId)) return fail(res, 404, 'NOT_FOUND', ROUTE_WORDS.noDraftHere);
    const read = readNote(req.body);
    if (read.error) return fail(res, 400, 'BAD_REQUEST', read.error);
    try {
      const pool = await getPool();
      if (!(await ready(res, pool))) return undefined;
      const tenantId = req.tenant.tenantId;
      const found = await planRowOf(pool, tenantId, outputId);
      if (found.error) return fail(res, ...found.error);

      if (!found.item) {
        const out = await (deps.reviseDraft || reviseDraft)({ pool, tenantId, outputId, instruction: read.note });
        if (!out.ok) return fail(res, out.status || 409, String(out.error || 'revise_failed').toUpperCase(), out.message);
        return res.json({ data: { words: ROUTE_WORDS.revised, output_id: out.output_id, planned: false } });
      }

      const row = found.item;
      const fields = {};
      if (read.planned_at && !sameMinute(read.planned_at, row.planned_at)) {
        fields.planned_at = read.planned_at;
        fields.plan_month = monthOn(read.planned_at, await zoneOf(tenantId, pool));
      }
      const moved = await (deps.resetForRewrite || resetForRewrite)(pool, { tenantId, itemId: row.item_id, fields, reason: read.note });
      if (!moved) return fail(res, 409, 'CANT_REWRITE', ROUTE_WORDS.cantRewrite);
      Promise.resolve((deps.enqueue || enqueue)(pool, tenantId, [String(row.item_id).toLowerCase()]))
        .catch((e) => console.error(`[arion/content-plan:editor-rewrite] ${e.message}`));
      return res.status(202).json({ data: { words: ROUTE_WORDS.rewriting, item_id: String(row.item_id).toLowerCase(), planned: true } });
    } catch (err) { return planFail(res, err, 'editor-rewrite'); }
  });

  // "Keep this post, write a new one for this slot": the draft keeps its words
  // and moves to the date set in "When it goes out" (it needs a slot of its
  // own); a new plan row takes the old slot, written from the note.
  router.post('/content-plan/output/:outputId/keep-and-write', async (req, res) => {
    const outputId = String(req.params.outputId || '');
    if (!GUID.test(outputId)) return fail(res, 404, 'NOT_FOUND', ROUTE_WORDS.noDraftHere);
    const read = readNote(req.body);
    if (read.error) return fail(res, 400, 'BAD_REQUEST', read.error);
    try {
      const pool = await getPool();
      if (!(await ready(res, pool))) return undefined;
      const tenantId = req.tenant.tenantId;
      const found = await planRowOf(pool, tenantId, outputId);
      if (found.error) return fail(res, ...found.error);
      if (!found.item) return fail(res, 409, 'NOT_PLANNED', ROUTE_WORDS.notPlanned);
      const row = found.item;
      if (!read.planned_at || sameMinute(read.planned_at, row.planned_at)) return fail(res, 400, 'NEW_DATE_NEEDED', ROUTE_WORDS.keepNeedsDate);
      if (row.published_at || row.output_published_at) return fail(res, 409, 'PUBLISHED', ROUTE_WORDS.published);
      if (row.scheduled_social_post_id && !String(row.scheduled_social_post_id).startsWith('claim:')) {
        return fail(res, 409, 'ALREADY_SCHEDULED', ROUTE_WORDS.scheduled);
      }
      const topic = askTopic(read.note);
      const newId = await (deps.splitSlot || splitSlot)(pool, {
        tenantId, itemId: row.item_id, outputId,
        plannedAt: read.planned_at, planMonth: monthOn(read.planned_at, await zoneOf(tenantId, pool)),
        topic, keyword: topic, brief: read.note,
      });
      if (!newId) return fail(res, 409, 'CANT_KEEP', ROUTE_WORDS.cantKeep);
      Promise.resolve((deps.enqueue || enqueue)(pool, tenantId, [newId]))
        .catch((e) => console.error(`[arion/content-plan:keep-and-write] ${e.message}`));
      return res.status(202).json({ data: { words: ROUTE_WORDS.kept, item_id: newId, moved_item_id: String(row.item_id).toLowerCase() } });
    } catch (err) { return planFail(res, err, 'keep-and-write'); }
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
