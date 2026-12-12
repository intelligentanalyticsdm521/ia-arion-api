// lib/contentPlan/writer.js — "Write these drafts": each approved plan row is
// written as a draft, in the background, ONE AT A TIME, and held in Needs you
// (Ask me first, whatever the role's mode: a planned piece always waits for
// the owner; SCOPE_AGENT_KNOWLEDGE_AND_LEARNING 3.2).
//
// The writing is the weekly run's own pipeline (lib/contentAgent/runner.js
// runCycle: the cost gates, the meter, the guardrails, the checks, the run
// log), with the plan row's keyword as the topic, its brief as what the piece
// must do, and the role's five layers in the prompt. The draft is linked to
// the row (content_agent_output.plan_item_id, content_plan_item.output_id).
// A blog draft gets its featured image (lib/contentPlan/featuredImage.js).
//
// ONE WRITER PER ROW: claimForDrafting moves exactly one row from 'approved'
// to 'drafting'; a second writer (another instance, the tick) gets nothing.
// A row that cannot be written ends 'failed' with a plain sentence, and
// "Write these drafts" on it again tries again. Progress is the rows' status,
// read by GET /arion/content-plan.

import { stripPlaceholders } from '../contentAgent/placeholders.js';
import sql from 'mssql';
import { runCycle as defaultRunCycle } from '../contentAgent/runner.js';
import { gateJob, briefInputs, loadAgentRows } from '../contentAgent/tick.js';
import { jobsOn as seamJobsOn, briefFor as seamBriefFor } from '../teamSeam.js';
import { readsOf, checkContext, serviceNames, briefCitation } from '../jobChecks.js';
import { whenWords, localParts } from '../businessTimeZone.js';
import { seasonOfMonth } from '../contentAgent/ownerNotes.js';
import { isContentAgentDisabled } from '../contentAgent/config.js';
import { loadLayers as defaultLoadLayers } from './layers.js';
import { makeFeaturedImage as defaultMakeImage } from './featuredImage.js';
import { makeSocialVisual as defaultMakeSocialVisual, carouselRender as defaultCarouselRender, canvasVisualsOn } from '../socialPlan/visual.js';
import { pickTemplate } from '../socialPlan/tldr.js';
import { INFO_FAMILY, DEFAULT_STYLE, styleOf, namesTldr } from '../socialPlan/infographic.js';
import { readStyle as defaultReadStyle } from '../socialPlan/styleStore.js';
import { isTakeDayPost } from './takeDays.js';
import { askOwnerQuestions as defaultAskOwner } from './ownerQuestions.js';
import { readVoiceExamples as defaultReadVoiceExamples } from './voiceExamples.js';
import { seriesOf, splitReviewNotes, firstDraftSources } from '../contentAgent/voicePrompt.js';
import { notifyContentFinished as defaultNotifyFinished } from '../contentAgent/finishedEmail.js';
import { notifyPostsWaiting } from '../contentAgent/postsPush.js';
import { columnReady } from '../voice/voicePicks.js';
import {
  approveItems, claimForDrafting, getItem, markDrafted, markFailed, markQuestions, questionsOf, notesOf, waitingToDraft, backToQuestions,
  setAsideDraftFor as defaultSetAside,
} from './store.js';

export const WRITE_WORDS = Object.freeze({
  paused: 'ARION is paused right now, so nothing was written. It will write these when it is switched back on.',
  briefUnreadable: "I couldn't read your business details, so I didn't write this one. Press Write these drafts to try again.",
  roleOff: (role) => `${role === 'arion.blog' ? 'Blog Posts' : 'Social Media'} is switched off, so this one wasn't written. Switch it on and press Write these drafts again.`,
  jobUnreadable: "I couldn't check whether this role is switched on, so I didn't write this one. Try again in a minute.",
  knowledgeUnreadable: "I couldn't read this role's playbook, so I didn't write this one. Press Write these drafts to try again.",
  notWritten: "This one couldn't be written this time. Press Write these drafts to try again.",
  // 9 Dec 2026 (Brandon: "It is answering the questions"; IA_Brandons_Take_Format_Spec_v1 2: "If Brandon has not
  // answered the questions, do not write his section from guesses ... tell him the post is blocked on his answers").
  blockedOnAnswers: (series) => `Blocked: the ${series} section is written only from your own words, and none came with it. Answer at least one of its questions (or write your notes), then press Send my notes and answers.`,
  notReady: (status) => ({
    drafting: 'It is being written now.',
    drafted: 'Its draft is already in Needs you.',
    removed: 'It was taken off the plan.',
    approved: 'It is already waiting to be written.',
    // ask-ida-owner-words-1208: a piece already at its first draft is READY, never "can't be written from here".
    // ask-ida-pass2-1208 (item 5): said as the row stands, never "not started" or "not done" beside it.
    questions: 'Its first draft is written; the questions are waiting for you.',
  }[status] || "It can't be written from here."),
});

/**
 * The checks' context with the sources the piece's first draft named (D-ARION-TAKE-FINAL-STRIPS-SOURCES): a sentence
 * that cites one of them is allowed, as the final prompt tells the writer to keep them. PURE.
 */
export function withGivenSources(ctx, firstDraftMd) {
  const given = firstDraftMd ? firstDraftSources(stripPlaceholders(firstDraftMd)) : null;
  if (!given || !given.names.length) return ctx;
  return { ...ctx, sources: [...((ctx && ctx.sources) || []), ...given.names] };
}

/**
 * Write one approved plan row. Never throws for an expected condition.
 * @returns {Promise<{ itemId, outcome: 'drafted'|'failed'|'skipped', outputId?, words?, image? }>}
 */
export async function draftPlanItem({ pool, tenantId, itemId, deps = {} }) {
  const env = deps.env || process.env;
  const cycle = deps.runCycle || defaultRunCycle;
  const jobsOn = deps.jobsOn || seamJobsOn;
  const briefFor = deps.briefFor || seamBriefFor;
  const loadLayers = deps.loadLayers || defaultLoadLayers;
  const makeImage = deps.makeFeaturedImage || defaultMakeImage;
  const askOwner = deps.askOwnerQuestions || defaultAskOwner;

  if (isContentAgentDisabled(env)) return { itemId, outcome: 'skipped', words: WRITE_WORDS.paused };
  if (!(await claimForDrafting(pool, { tenantId, itemId }))) return { itemId, outcome: 'skipped' };

  const fail = async (words, detail) => {
    if (detail) console.warn(`[content-plan] item ${itemId}: rule=plan_item_failed detail=${detail}`);
    await markFailed(pool, { tenantId, itemId, words });
    return { itemId, outcome: 'failed', words };
  };

  try {
    const item = await getItem(pool, tenantId, itemId);
    if (!item) return { itemId, outcome: 'skipped' };
    const roleKey = item.role_key;

    const read = await briefFor(tenantId);
    if (!read || read.ok !== true || !read.brief) return fail(WRITE_WORDS.briefUnreadable, read?.error);
    const brief = read.brief;

    const state = await jobsOn([roleKey], { tenantId });
    if (!state || state.ok !== true || !(state.on instanceof Map)) return fail(WRITE_WORDS.jobUnreadable, state?.error);
    const jobState = state.on.get(String(tenantId).toUpperCase())?.get(roleKey) || null;
    if (!jobState) return fail(WRITE_WORDS.roleOff(roleKey));
    const gate = gateJob(roleKey, jobState, brief);
    if (!gate.ok) return fail(gate.words, gate.rule);

    let layers = await loadLayers({ pool, tenantId, roleKey, brief, excludePlanItemId: itemId });
    if (!layers?.knowledge?.ok) return fail(WRITE_WORDS.knowledgeUnreadable, 'knowledge_unreadable');

    // A piece written AS the owner (their Take): never written without any of their words, an answer or a note (9 Dec 2026).
    const series = item.content_type === 'blog_post' ? seriesOf(item.label) : null;
    const prior = questionsOf(item.questions_json);
    if (series && (item.owner_input === true || item.owner_input === 1) && prior.length && !prior.some((x) => x.a) && !notesOf(item.questions_json)) {
      const words = WRITE_WORDS.blockedOnAnswers(series);
      await backToQuestions(pool, { tenantId, itemId, words });
      return { itemId, outcome: 'blocked', words };
    }
    // ...and written the way the owner's own past pieces of the series read (9 Dec 2026, Brandon: "It isn't reading
    // the old Brandon's Take articles to get the feel and voice down"): up to 3 of them as voice examples.
    if (series) {
      const voiceExamples = await (deps.readVoiceExamples || defaultReadVoiceExamples)(pool, tenantId, item.label).catch(() => []);
      layers = { ...layers, voiceExamples: Array.isArray(voiceExamples) ? voiceExamples : [], voiceLabel: series };
    }

    // A piece that needs the owner's own words (the playbook says so; the plan
    // marked it owner_input): the first draft and the questions go to Needs
    // you first. It is written for real once the owner has answered.
    const when = whenWords(item.planned_at, layers.timeZone);
    const questions = questionsOf(item.questions_json);
    const ownerInput = item.owner_input === true || item.owner_input === 1;
    if (ownerInput && !questions.length) {
      let asked;
      try {
        asked = await askOwner({ pool, tenantId, item, layers, whenWords: when, deps, brief: briefInputs(brief, readsOf(jobState.playbook?.def)) });
      } catch (err) {
        return fail(err?.name === 'PlanError' ? err.message : WRITE_WORDS.notWritten, `owner_questions: ${err?.code || err?.message}`);
      }
      await markQuestions(pool, { tenantId, itemId, firstDraft: asked.firstDraft, questions: asked.questions });
      return { itemId, outcome: 'questions', questions: asked.questions.length };
    }

    // "Rewrite this post" in the Needs you editor: the owner's note, and the
    // draft they set aside with it, go into the prompt (the note leads).
    const setAside = await (deps.setAsideDraftFor || defaultSetAside)(pool, tenantId, itemId).catch(() => null);

    // This business's post style (7 Dec 2026): its plan's own words, then its saved setting, then infographic.
    const postStyle = item.content_type === 'blog_post' ? null
      : styleOf({ setting: await (deps.readStyle || defaultReadStyle)(pool, tenantId), playbookMd: layers.knowledge.playbookMd || '' });
    const template = tldrFor(item, env, tenantId, postStyle || DEFAULT_STYLE);

    const def = jobState.playbook?.def;
    const reads = readsOf(def);
    const ctx = checkContext(brief, { shippedFeatures: serviceNames(brief) });
    const cfg = (await loadAgentRows(pool, [tenantId])).get(String(tenantId).toUpperCase()) || {};
    const result = await cycle({
      pool, tenantId, siteId: cfg.site_id ?? null, slots: 1, triggerSource: 'plan',
      research: async () => [], authorityStage: cfg.authority_stage || 'new',
      brandVoice: briefInputs(brief, reads).brandVoice,
      contentType: item.content_type,
      protectedClientNames: ctx.namesNeverMention, approvedClientNames: ctx.namesYouMayMention,
      competitorNames: ctx.competitors, shippedFeatures: ctx.shippedFeatures,
      // A planned carousel's slides are made on the render server, only with the switch on
      // for this business (lib/socialPlan/visual.js carouselRender); else null, as before.
      render: item.content_type === 'social_carousel' ? (deps.carouselRender || defaultCarouselRender)({ pool, tenantId, env, layers }) : null,
      jobKey: roleKey, playbookVersion: jobState.playbook?.version ?? null,
      checkNames: gate.names, checkCtx: withGivenSources(ctx, ownerInput ? item.first_draft_md : null), briefCited: briefCitation(brief, reads),
      brief: briefInputs(brief, reads),
      // A planned piece always waits for the owner.
      automaticBy: null, holdReason: 'send_me_first',
      layers,
      plannedTopic: {
        keyword: item.keyword, intent: null,
        // A piece not on the plan yet (asked for in Ask IDA with no day) has no day: never "Planned for null".
        rationale: `${when ? `Planned for ${when}` : 'Not on the plan yet'}${item.label ? ` (${item.label})` : ''}: ${item.topic}`,
      },
      planItemId: itemId,
      publishBrief: brief,
      plan: {
        label: item.label, topic: item.topic, brief: item.brief, whenWords: when,
        // The season it goes out in, on the business's clock: its plan day, else today (D-ASK-IDA-SEASON-TOPIC-1210).
        season: seasonOfMonth(Number(localParts(item.planned_at || (deps.now ? deps.now() : new Date()), layers.timeZone).month.slice(5))),
        // What Canvas Studio draws for this row, chosen by code, only for a business with Canvas Studio visuals on: the
        // infographic (7 Dec 2026: a picture or a real chart with one or two sentences; the default) or a TLDR template
        // (SCOPE_TLDR_SOCIAL_TEMPLATES: the business's style, or the row names one); null = today's plain reel or card.
        ...(template ? { tldr: template } : {}),
        ...(setAside ? { ownerNote: setAside.note, setAside: { title: setAside.title, body: setAside.body } } : {}),
        ...(ownerInput ? { ownerInput: true, firstDraft: splitReviewNotes(stripPlaceholders(item.first_draft_md)).text || null, questions, notes: notesOf(item.questions_json) } : {}),
      },
      ...(deps.callImpl ? { callImpl: deps.callImpl } : {}),
    });

    const outputId = Array.isArray(result?.outputIds) ? result.outputIds[0] : null;
    if (!outputId) {
      const words = (result?.alerts || []).map((a) => a?.message).find((m) => typeof m === 'string' && m && !/\$/.test(m)) || WRITE_WORDS.notWritten;
      return fail(words, `${result?.status}/${result?.outcome}`);
    }
    await markDrafted(pool, { tenantId, itemId, outputId });

    let image = null;
    // Every planned piece gets its picture: a blog post the wide featured
    // image, a social post a square one (Instagram does not publish a post
    // without a picture, 26 Oct 2026). A social post's picture and a reel go
    // through lib/socialPlan/visual.js (IDA runs your social media, question 5):
    // with SOCIAL_CANVAS_VISUALS off it is exactly today's AI picture; on, it is
    // Canvas Studio by code unless the plan says AI pictures yes.
    if (item.content_type === 'blog_post') {
      const draft = await readDraft(pool, tenantId, outputId);
      image = await makeImage({ pool, tenantId, outputId, draft, layers, social: false }).catch((err) => ({ ok: false, words: err.message }));
    } else if (item.content_type === 'social_post' || item.content_type === 'social_reel') {
      const draft = await readDraft(pool, tenantId, outputId);
      const made = await (deps.makeSocialVisual || defaultMakeSocialVisual)({
        pool, tenantId, outputId, contentType: item.content_type, draft: { ...draft, label: item.label }, layers, env,
        deps: { makeFeaturedImage: makeImage },
      }).catch((err) => ({ ok: false, words: err.message }));
      image = made && made.by ? made : null;
    }
    return { itemId, outcome: 'drafted', outputId, ...(image ? { image } : {}) };
  } catch (err) {
    return fail(WRITE_WORDS.notWritten, `${err?.name}: ${err?.message}`);
  }
}

/**
 * What Canvas Studio draws for a plan row, or null (the switch is off, a blog post, or nothing fits). With the business's
 * style "infographic" (the default) a post row is an infographic (INFO_FAMILY: the look is chosen after IDA has written),
 * unless the row itself names a TLDR template; with the style "tldr", and for a row planned as a reel or a carousel, it
 * is the 20 Nov rule. PURE given env.
 */
export function tldrFor(item, env, tenantId, style = DEFAULT_STYLE) {
  if (!item || item.content_type === 'blog_post' || !canvasVisualsOn(env, tenantId)) return null;
  if (style !== 'tldr' && item.content_type === 'social_post' && !namesTldr(item)) return INFO_FAMILY;
  const tpl = pickTemplate({ label: item.label, topic: item.topic, keyword: item.keyword, brief: item.brief, contentType: item.content_type, takeDay: isTakeDayPost(item) });
  // A carousel is slides: a row planned before this existed as a plain post stays a plain post (never a draft with no picture).
  return tpl === 'ia-tldr-carousel' && item.content_type !== 'social_carousel' ? null : tpl;
}

async function readDraft(pool, tenantId, outputId) {
  // The draft's own look pick rides along (migration 187), so its picture is the type it picked (Gate E 12 Dec 2026).
  const pick = await columnReady(pool, 'arion.content_agent_output', 'voice_pick_json').catch(() => false);
  const r = await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('o', sql.UniqueIdentifier, outputId)
    .query(`SELECT title, cover_image_prompt${pick ? ', voice_pick_json' : ''} FROM arion.content_agent_output WHERE tenant_id = @t AND output_id = @o`);
  return r.recordset[0] || {};
}

// ── The background queue: one row at a time, in this process. ───────────────
let _chain = Promise.resolve();
const _queued = new Set();

// The business's open batch: the rows still to write, and what the written
// ones left in Needs you. When its last row is done, ONE "ARION finished your
// content" email goes (lib/contentAgent/finishedEmail.js); a second "Write
// these drafts" while a batch is still writing joins that batch.
const _batches = new Map(); // TENANT_UPPER -> { pending: Set, outputIds: [], questionItemIds: [] }

/** Test seam: forget open batches. */
export function _resetBatches() { _batches.clear(); }

async function finishRow(pool, tenantId, itemId, result, deps) {
  const T = String(tenantId).toUpperCase();
  const batch = _batches.get(T);
  if (!batch) return;
  batch.pending.delete(String(itemId).toLowerCase());
  if (result?.outcome === 'drafted' && result.outputId) batch.outputIds.push(String(result.outputId));
  if (result?.outcome === 'questions') batch.questionItemIds.push(String(itemId));
  if (batch.pending.size) return;
  _batches.delete(T);
  const notify = deps.notifyFinished || defaultNotifyFinished;
  try {
    const sent = await notify({
      pool, tenantId, outputIds: batch.outputIds, questionItemIds: batch.questionItemIds, source: 'plan',
      log: (m) => console.log(`[content-plan] ${m}`),
    });
    if (deps.onFinished) deps.onFinished(sent);
  } catch (err) {
    console.warn(`[content-plan] ${tenantId}: rule=finished_email_failed detail=${err?.message}`);
  }
  // Runs itself (9 Nov 2026): the posts now waiting reach the owner's phone,
  // once per draft (lib/contentAgent/postsPush.js). Never throws.
  if (batch.outputIds.length) {
    const pushed = await (deps.notifyPosts || notifyPostsWaiting)({ pool, tenantId, source: 'plan' })
      .catch((err) => ({ outcome: 'error', reason: err?.message }));
    if (pushed?.outcome !== 'pushed') console.log(`[content-plan] ${tenantId}: posts notification ${pushed?.outcome}${pushed?.reason ? ` (${pushed.reason})` : ''}`);
  }
}

/** Queue rows for writing; resolves when THESE rows are done (tests await it; the route does not). */
export function enqueue(pool, tenantId, itemIds, deps = {}) {
  const ids = itemIds.filter((id) => !_queued.has(String(id).toLowerCase()));
  ids.forEach((id) => _queued.add(String(id).toLowerCase()));
  const T = String(tenantId).toUpperCase();
  const batch = _batches.get(T) || { pending: new Set(), outputIds: [], questionItemIds: [] };
  ids.forEach((id) => batch.pending.add(String(id).toLowerCase()));
  if (ids.length) _batches.set(T, batch);
  const results = [];
  const run = _chain.then(async () => {
    for (const itemId of ids) {
      let result = null;
      try {
        result = await draftPlanItem({ pool, tenantId, itemId, deps });
        results.push(result);
      } catch (err) {
        console.error(`[content-plan] item ${itemId}: ${err.message}`);
      } finally {
        _queued.delete(String(itemId).toLowerCase());
      }
      await finishRow(pool, tenantId, itemId, result, deps);
    }
    return results;
  });
  _chain = run.catch(() => {});
  return run;
}

/**
 * "Write these drafts": approve the rows and write them in the background.
 * @returns {Promise<{ accepted: string[], refused: Array<{ id, words }>, done: Promise }>}
 */
export async function writeItems({ pool, tenantId, itemIds, deps = {} }) {
  const ids = [...new Set((Array.isArray(itemIds) ? itemIds : []).map((x) => String(x).toLowerCase()))];
  const accepted = await approveItems(pool, { tenantId, itemIds: ids });
  const refused = [];
  for (const id of ids.filter((x) => !accepted.includes(x))) {
    const row = await getItem(pool, tenantId, id);
    refused.push({ id, words: row ? WRITE_WORDS.notReady(row.status) : "That row isn't on your plan." });
  }
  const done = accepted.length ? enqueue(pool, tenantId, accepted, deps) : Promise.resolve([]);
  return { accepted, refused, done };
}

/** The tick's part: rows a restart left behind ('approved', or a stale claim), a few at a time. */
export async function resumeWaiting(pool, { limit = 3, deps = {} } = {}) {
  const rows = await waitingToDraft(pool, { limit });
  const out = [];
  for (const row of rows) out.push(await draftPlanItem({ pool, tenantId: row.tenant_id, itemId: row.item_id, deps }));
  return out;
}

export default { WRITE_WORDS, draftPlanItem, enqueue, writeItems, resumeWaiting, _resetBatches };
