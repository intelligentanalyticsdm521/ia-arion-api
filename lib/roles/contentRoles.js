// lib/roles/contentRoles.js - ARION's Blog Posts (arion.blog) and Social
// Media (arion.social) as role runs (lib/roles/runRole.js).
//
// Writing: lib/contentAgent/tick.js runTick for THIS business and these roles
// (the same path as "Run it now" and the weekly flow): the Brief, the job
// gates, the research, the drafting (every model call metered as arion /
// arion.blog or arion.social), the checks. The tick decides Ask me first or
// Automatic itself (the role's mode and the plan's automatic_allowed,
// lib/team/agentGate.js); when the flow says Ask me first (config.mode), the
// role is read as Ask me first for this run whatever its own mode.
//
// Going out: an Automatic draft is approved in advance and goes out inside the
// tick (lib/contentAgent/runner.js sendInAdvance: a blog post onto the website,
// a social post to the scheduler tomorrow at the role's post time). A draft the
// owner approves on Needs you that is not out yet goes out from here, through
// the same doors: lib/contentAgent/publisher.js publishApproved and
// lib/contentAgent/socialHandoff.js handoffSocial. The guardrail library runs
// at the approval and again at each door.
//
// The drafts' decisions are read from arion.content_agent_output:
//   pending, escalated -> waiting          rejected (or gone) -> said no
//   approved, edited: a blog post with published_at, a social post handed to
//   the scheduler -> published; otherwise -> approved (sent out from here)
//
// Ask ARGUS (lib/roles/runRole.js, the chat's step). The chat's words come as
// vars.brief: the tick writes ONE piece per role with them in the drafting
// prompt (ownerAsk). preview() reads the drafts' own words for the chat's
// answer; yes() is the owner's yes in the chat, which IS the owner's approval
// (verdict S1, 16 Oct), as the signed-in person ({ by }: "<name> in Ask
// ARGUS"):
//   - a role set to Automatic that the plan allows (the same test the tick
//     makes: the role's mode, the pinned last step 'by_mode', lib/team/
//     agentGate.js autoGate): each waiting draft not escalated and not held
//     for quality goes out through the tick's own Automatic door (runner.js
//     sendInAdvance: a blog post onto the website, a social post to the
//     scheduler at the post time), unchanged;
//   - every other waiting draft (Ask me first, Automatic the plan does not
//     allow, held for quality) is approved through the writer Needs you's
//     Approve uses (lib/contentAgent/decisions.js approveOutput, the guardrail
//     library first, reviewed_by = { by }); a social post is then handed to
//     the scheduler for the role's next post time with approvedBy = { by }
//     (lib/contentAgent/socialHandoff.js, the same hand-off Approve makes), so
//     it is in Social Content; a blog post stays approved and goes on the
//     website on the owner's "Put it on your website", as from Needs you.
//   A draft a check escalated is never approved as written: it waits in Needs
//   you with the check's words, as Approve refuses it there.
// yes() answers { done: [{ ref, outcome, words }], heldWords, heldReason }.
//
// Learning (scope 2.3; FLOW_ENGINE_API "The result step"). After a post went
// out, a run of ONE role answers detail.learn with at most one change it
// learns, plus at most one suggestion of when it writes, and each only when
// the business's own numbers support it (proposeContentLearning):
//   1. a slower cadence: the owner skipped at least SKIP_MIN of this role's
//      last SKIP_WINDOW decided drafts -> posts_per_week one lower (never
//      below 1), the counts in the reason. The window starts over after a
//      change (fix round 2): only drafts written after posts_per_week last
//      changed count (draftsSinceChange; the change is the role's latest
//      core.team_job_setting_event that set posts_per_week, by the role or
//      the owner), so the same six drafts never lower the cadence twice, and
//      a change that cannot be read proposes no cadence change;
//   2. else the next topics: search terms on the keyword list the role's
//      research already reads (arion.content_keyword_candidate, with their
//      monthly searches) that its seed_topics do not cover yet -> seed_topics
//      with up to three of them first, the numbers in the reason.
//   3. besides either: a day and/or a time to try (Brandon 31 Oct 2026: "Each
//      role should have it's own schedule and the the agents should tell you
//      which ones are performing better and suggest new days/times for posts
//      if they want to test different performance"): the weekly learning
//      review's own findings on the role's published posts (lib/contentPlan/
//      learningReview.js readResults, findGroups, timingSuggestion, with its
//      thresholds: at least MIN_PER_GROUP posts in each weekday or time of day
//      compared, clearly better by its rule) -> run_day and/or run_time
//      (Social Media: post_time), the numbers in the reason. platform-api
//      never writes a day or time from learning: it becomes ONE suggestion on
//      the role's Learnings tab (Approve / Not now), and a value already
//      waiting there is not suggested again (lib/team/learning.js
//      planSuggestions). Results that cannot be read suggest nothing.
// No data, or numbers that point nowhere, is no proposal. platform-api's
// result step writes it within the role's limits (lib/team/learning.js).
import sql from 'mssql';
import { effectiveMode, lastHold, approvedInAdvanceWords, checkContext, serviceNames } from '../jobChecks.js';
import { timingSuggestion } from '../contentPlan/learningReview.js';

export const CONTENT_ROLES = Object.freeze(['arion.blog', 'arion.social']);
export const SKIP_WINDOW = 6;
export const SKIP_MIN = 4;
const TOPICS_MAX = 10;
const NEW_TOPICS_MAX = 3;
const TOPIC_MAX_LEN = 80;
/** posts_per_week limits per role (platform-api lib/team/learning.js LEARNABLE). */
export const POSTS_LIMITS = Object.freeze({ 'arion.blog': { min: 1, max: 3 }, 'arion.social': { min: 1, max: 7 } });
const CONTENT_TYPES = Object.freeze({ 'arion.blog': ['blog_post'], 'arion.social': ['social_post', 'social_carousel', 'social_reel'] });
const ROLE_NOUN = Object.freeze({ 'arion.blog': 'blog posts', 'arion.social': 'social posts' });
/** The longest brief (the chat's words) a run takes. */
export const BRIEF_MAX = 2000;
/** The longest piece of a draft's words the chat is shown. */
const PREVIEW_MAX = 4000;
const ROLE_OF_TYPE = Object.freeze({ blog_post: 'arion.blog', social_post: 'arion.social', social_carousel: 'arion.social', social_reel: 'arion.social' });

/**
 * The ARGUS AI project the chat asked from (vars.project, read by LUMEN from
 * platform-api: name, instructions, documents' text), cleaned; null when none. PURE.
 */
export function projectOf(vars) {
  const p = vars?.project;
  if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
  const name = typeof p.name === 'string' ? p.name.trim().slice(0, 200) : '';
  const instructions = typeof p.instructions === 'string' ? p.instructions.trim().slice(0, 4000) : '';
  const documents = (Array.isArray(p.documents) ? p.documents : [])
    .filter((d) => d && typeof d.text === 'string' && d.text.trim())
    .slice(0, 20)
    .map((d) => ({ filename: String(d.filename || 'document').slice(0, 260), text: d.text.slice(0, 120000) }));
  return name || instructions || documents.length ? { name, instructions, documents } : null;
}

/** The chat's words, when the step carries them (vars.brief); null otherwise. PURE. */
export function briefOf(vars) {
  const b = typeof vars?.brief === 'string' ? vars.brief.trim() : '';
  return b ? b.slice(0, BRIEF_MAX) : null;
}

export const WORDS = Object.freeze({
  paused: 'ARION is paused for every business right now, so nothing was written this time.',
  unreadable: "We couldn't check which of ARION's roles are switched on, so nothing was written. It will be tried again.",
  off: "None of the ARION roles this step asks for is switched on (ARGUS -> Agents -> ARION), so nothing was written.",
  stopped: (why) => `ARION is stopped for your business${why ? ` (${why})` : ''}, so nothing was written. Clear the stop under ARGUS -> Agents -> ARION to start again.`,
  broke: 'ARION stopped part-way. It will be tried again.',
  nothing: 'ARION had nothing to write this time.',
  out: (n) => (n === 1 ? 'ARION put the post out.' : `ARION put ${n} posts out.`),
  learnSlower: (k, n, noun, from, to) => `You skipped ${k} of ARION's last ${n} ${noun}, so it writes ${to} a week instead of ${from} until more of them are worth keeping.`,
  learnTopics: (list) => `The keyword list ARION researches from has search terms the topics do not cover yet: ${list}, so the next posts lean towards them.`,
});

/** What the owner's yes in Ask ARGUS did, in ARION's words (yes(); see the head). */
export const YES_WORDS = Object.freeze({
  socialSaved: (scheduled) => `Saved to Social Content.${scheduled ? ` ${scheduled}` : ''}`,
  socialAutomatic: 'Saved to Social Content. It goes out at the next post time.',
  socialNotScheduled: (why) => `Approved, but it is not in Social Content yet${why ? `: ${why}` : '.'} Try again from Needs you.`,
  blogApproved: 'Approved. It goes on your website when you press "Put it on your website".',
  blogPublished: 'Approved and on your website.',
  // A chat draft with a time the owner gave (migration 102): on the plan for that moment.
  blogScheduled: (when) => `Approved. It goes on your website ${when}.`,
  // A draft decided before this yes (in Needs you, or by an earlier yes): what already happened, nothing approved again.
  alreadyApproved: 'Already approved. It goes on your website when you press "Put it on your website".',
  alreadyApprovedSocial: 'Already approved, but it is not in Social Content yet. Try again from Needs you.',
  alreadyScheduled: 'Already in Social Content.',
  alreadyPublished: 'Already on your website.',
  alreadyRejected: 'You said no to this draft in Needs you, so it stays there and nothing more was done.',
});

/** What already happened to a draft that is not pending any more, in ARION's words (yes()). PURE. */
export function alreadyOf(state) {
  const type = state?.content_type || state?.result?.content_type || null;
  const social = type === 'social_post' || type === 'social_carousel' || type === 'social_reel';
  if (state?.state === 'approved') return { outcome: 'already_approved', words: social ? YES_WORDS.alreadyApprovedSocial : YES_WORDS.alreadyApproved };
  if (state?.state === 'published') return social ? { outcome: 'already_scheduled', words: YES_WORDS.alreadyScheduled } : { outcome: 'already_published', words: YES_WORDS.alreadyPublished };
  return { outcome: 'already_rejected', words: YES_WORDS.alreadyRejected };
}

const fmtNum = (n) => Number(n).toLocaleString('en-US');

/**
 * The decided drafts written after posts_per_week last changed (newest first),
 * as their review_status. since null = never changed: every draft counts.
 * PURE.
 * @param {Array<{ review_status, created_at }>} rows
 * @param {Date|string|null} since
 * @returns {string[]}
 */
export function draftsSinceChange(rows, since) {
  const at = since ? new Date(since).getTime() : null;
  if (since && !Number.isFinite(at)) return [];
  return (rows || [])
    .filter((r) => at === null || new Date(r?.created_at).getTime() > at)
    .map((r) => r.review_status);
}

/**
 * When this role's posts_per_week last changed (core.team_job_setting_event,
 * field vars, its to_json names posts_per_week), from the platform database.
 * @returns {Promise<{ ok: true, at: Date|null } | { ok: false, error: string }>}
 */
export async function lastCadenceChange(getPool, tenantId, roleKey) {
  try {
    const pool = await getPool();
    if (!pool || typeof pool.request !== 'function') throw new Error('no platform database connection');
    const r = await pool.request()
      .input('t', sql.UniqueIdentifier, tenantId)
      .input('k', sql.NVarChar(80), roleKey)
      .query(`SELECT TOP 1 at FROM core.team_job_setting_event
               WHERE tenant_id = @t AND job_key = @k AND field = N'vars'
                 AND ISJSON(to_json) = 1 AND JSON_VALUE(to_json, '$.posts_per_week') IS NOT NULL
               ORDER BY at DESC, event_id DESC`);
    if (!Array.isArray(r?.recordset)) throw new Error('the platform database gave an answer this code does not understand');
    return { ok: true, at: r.recordset[0]?.at ? new Date(r.recordset[0].at) : null };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

/**
 * One honest proposal for a content role's own settings, or none, plus the
 * day and/or time its results say to try (see the head, 3). PURE.
 * @param {object} p
 * @param {string} p.roleKey            arion.blog | arion.social
 * @param {string[]} p.decided          the role's last decided drafts' review_status, newest first
 * @param {Array<{keyword, search_volume}>} p.candidates  the keyword list's rows, most searched first
 * @param {object} p.vars               the role's settings now (posts_per_week, seed_topics, run_day, run_time, post_time)
 * @param {{ posts, timeZone, now? }|null} p.results  the role's published posts and their results (none: no day or time)
 * @returns {Array<{ var: string, value: *, reason: string, evidence?: string[] }>}  at most one learned change, plus a day and/or time
 */
export function proposeContentLearning({ roleKey, decided = [], candidates = [], vars = {}, results = null }) {
  if (!POSTS_LIMITS[roleKey]) return [];
  const timing = results ? timingSuggestion({ roleKey, posts: results.posts, timeZone: results.timeZone, vars, now: results.now }) : [];
  return [...learnedChange({ roleKey, decided, candidates, vars }), ...timing];
}

/** The one change a content role learns (a slower cadence, else the next topics), or none. PURE. */
function learnedChange({ roleKey, decided = [], candidates = [], vars = {} }) {
  const limits = POSTS_LIMITS[roleKey];
  // 1. The owner keeps skipping: slow down.
  const window = (decided || []).slice(0, SKIP_WINDOW);
  if (window.length >= SKIP_WINDOW) {
    const skipped = window.filter((s) => String(s) === 'rejected').length;
    const from = Number(vars.posts_per_week ?? limits.min);
    if (skipped >= SKIP_MIN && Number.isInteger(from) && from - 1 >= limits.min && from <= limits.max) {
      return [{ var: 'posts_per_week', value: from - 1, reason: WORDS.learnSlower(skipped, window.length, ROLE_NOUN[roleKey], from, from - 1) }];
    }
  }
  // 2. The next topics, from the search terms the role already reads.
  const seeds = Array.isArray(vars.seed_topics) ? vars.seed_topics.map(String) : [];
  const have = new Set(seeds.map((t) => t.trim().toLowerCase()));
  const fresh = [];
  for (const c of candidates || []) {
    const kw = String(c?.keyword || '').trim();
    const volume = Number(c?.search_volume);
    if (!kw || kw.length > TOPIC_MAX_LEN || !(volume > 0) || have.has(kw.toLowerCase())) continue;
    have.add(kw.toLowerCase());
    fresh.push({ kw, volume });
    if (fresh.length >= NEW_TOPICS_MAX) break;
  }
  if (!fresh.length) return [];
  const value = [...fresh.map((f) => f.kw), ...seeds].slice(0, TOPICS_MAX);
  const list = fresh.map((f, i) => `"${f.kw}" (${fmtNum(f.volume)}${i === 0 ? ' searches a month' : ''})`).join(', ');
  return [{ var: 'seed_topics', value, reason: WORDS.learnTopics(list) }];
}

const same = (a, b) => String(a || '').toUpperCase() === String(b || '').toUpperCase();
const isClaim = (v) => String(v || '').startsWith('claim:');

/** A content draft's decision. PURE. */
export function stateOf(row) {
  if (!row) return { state: 'rejected', result: { gone: true } };
  const s = String(row.review_status || '');
  const social = row.content_type === 'social_post' || row.content_type === 'social_carousel' || row.content_type === 'social_reel';
  if (s === 'pending' || s === 'escalated') {
    return { state: 'pending', reason: row.held_reason || null, words: null, result: { review_status: s } };
  }
  if (s === 'approved' || s === 'edited') {
    if (!social && row.published_at) {
      return { state: 'published', result: { content_type: row.content_type, wordpress_post_id: row.wordpress_post_id ?? null } };
    }
    if (social && row.scheduled_social_post_id && !isClaim(row.scheduled_social_post_id)) {
      return { state: 'published', result: { content_type: row.content_type, scheduled_social_post_id: String(row.scheduled_social_post_id) } };
    }
    return { state: 'approved', content_type: row.content_type, result: { review_status: s } };
  }
  return { state: 'rejected', result: { review_status: s } };
}

/**
 * The role's published posts and their results, on the business's clock, for
 * a day or time to try (the weekly learning review's own reader); null when
 * they cannot be read or are too few to compare (logged; nothing suggested).
 * Seams: readResults, timeZoneFor, briefFor, now (ctx.deps or the runner's over).
 */
export async function postResults(ctx, roleKey, over = {}) {
  try {
    const review = await import('../contentPlan/learningReview.js');
    const read = await (ctx.deps?.readResults || over.readResults || review.readResults)(ctx.pool, ctx.tenantId, roleKey);
    if (!read?.ok || !Array.isArray(read.posts)) return null;
    if (read.posts.length < review.MIN_PER_GROUP * 2) return null;
    const briefForFn = ctx.deps?.briefFor || over.briefFor || (await import('../teamSeam.js')).briefFor;
    const brief = await briefForFn(ctx.tenantId).then((r) => (r?.ok ? r.brief : null)).catch(() => null);
    const tzFn = ctx.deps?.timeZoneFor || over.timeZoneFor || (await import('../contentPlan/layers.js')).timeZoneFor;
    const timeZone = await tzFn(ctx.pool, ctx.tenantId, brief);
    return { posts: read.posts, timeZone, now: over.now ? over.now() : new Date() };
  } catch (err) {
    console.warn(`[content-role] ${roleKey} for ${ctx.tenantId}: the posts' results were not read, so no day or time is suggested: ${err?.message || err}`);
    return null;
  }
}

/** The tick's summary for one business -> nothing / a refusal / the runs to read drafts from. PURE. */
export function draftedFrom(summary, tenantId) {
  if (!summary || summary.disabled) return { nothing: WORDS.paused };
  if (summary.jobStateUnreadable) return { fail: { error: 'job_state_unreadable', message: WORDS.unreadable, retry: true } };
  const off = (summary.productOff?.skipped || []).find((s) => same(s.tenantId, tenantId));
  if (off) return { nothing: off.note || WORDS.off };
  const mine = (summary.results || []).filter((r) => same(r.tenantId, tenantId));
  if (!mine.length) return { nothing: WORDS.off };
  const halted = mine.find((r) => r.status === 'skipped_halted');
  if (halted) return { fail: { error: 'arion_stopped', message: WORDS.stopped(halted.reason), retry: false } };
  if (mine.some((r) => r.status === 'tick_error')) return { fail: { error: 'writer_failed', message: WORDS.broke, retry: true } };
  const runIds = mine.map((r) => r.runId).filter(Boolean).map(String);
  const drafted = mine.reduce((n, r) => n + (Number(r.drafted) || 0), 0);
  if (!drafted) {
    const codes = (summary.alerts || []).filter((a) => same(a.tenantId, tenantId)).map((a) => a.code);
    if (codes.includes('insufficient_credits')) return { outOfCredits: true };
    const blocked = mine.find((r) => typeof r.words === 'string' && r.words);
    return { nothing: blocked?.words || WORDS.nothing, runIds };
  }
  return { runIds };
}

/**
 * The role's Schedule (platform-api lib/team/roleSchedule.js, SCOPE_ARGUS_NAVIGATION_2026-10-31;
 * Brandon: "Like create weekly on Monday's or monthly the last x day of the
 * month"). The engine sends the role's settings on every run (config.vars), so
 * a run whose schedule is monthly is next month's plan: proposed (the same
 * planner as "Plan next month") and written (the same writer as "Write these
 * drafts"), each draft waiting in Needs you, each post going out at its own
 * time from the Playbook. A chat ask (vars.brief, or the chat's own step) is
 * never a month: it is the one piece it asked for. Weekly and every other week
 * write as before. Write now on a monthly role is the same month
 * (routes/arion/agents.js writesAMonth; Brandon 31 Oct 2026: "if it's full
 * month plan the full month").
 */
export const MONTHLY_REPEATS = Object.freeze(['monthly_weekday', 'monthly_day']);

/** Is this run a monthly schedule's? PURE. */
export function isMonthlyRun(ctx) {
  if (!ctx || ctx.chat || briefOf(ctx.vars)) return false;
  return MONTHLY_REPEATS.includes(String(ctx.vars?.schedule_repeat || ''));
}

/**
 * Is this run a week ahead (question 4)? The switch on, a weekly (or every other week) schedule, not a chat
 * ask, and the run is Social Media's alone. PURE given env.
 */
export function isWeekAheadRun(ctx, env = process.env) {
  if (!ctx || ctx.chat || briefOf(ctx.vars)) return false;
  if (!['1', 'on', 'true', 'yes'].includes(String(env?.SOCIAL_WEEK_AHEAD || '').trim().toLowerCase())) return false;
  if (MONTHLY_REPEATS.includes(String(ctx.vars?.schedule_repeat || ''))) return false;
  const roles = ctx.job?.on || ctx.roleKeys || [];
  return roles.length === 1 && roles[0] === 'arion.social';
}

export const PLAN_RUN_WORDS = Object.freeze({
  planned: (n, month) => `Planned ${n} ${n === 1 ? 'piece' : 'pieces'} for ${month}. ${n === 1 ? 'Its draft is' : 'Their drafts are'} being written one at a time and ${n === 1 ? 'waits' : 'wait'} for you in Needs you.`,
  alreadyWritten: (month) => `${month} is already planned and written. Its drafts are in Needs you.`,
  // A month the owner planned early (in the chat or on the Plan tab): this run leaves it alone.
  alreadyPlanned: (month) => `${month} is already planned. This run left it as you made it: nothing was planned or written again.`,
});

/** "2026-12" -> "December 2026". PURE. */
export function monthName(month) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
  if (!m) return String(month || 'next month');
  const names = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  return `${names[Number(m[2]) - 1]} ${m[1]}`;
}

/**
 * Next month's plan for each role this run is for: proposed when the month has
 * none yet (a month the owner already planned keeps its rows), then every row
 * not written yet is written into Needs you. Answers the draft shape settle()
 * reads: { refs: [], nothing: words } (the drafts wait on Needs you through the
 * plan's own writer, not this run's hold), or { fail }.
 * @param {object} ctx  the run (runRole ctx: pool, tenantId, job.on, vars)
 * @param {object} over seams: proposePlan, writeItems, listPlan, timeZoneFor, nextMonth, briefFor
 */
export async function planNextMonth(ctx, over = {}) {
  const imp = async (name, path) => over[name] || (await import(path))[name];
  const proposePlan = await imp('proposePlan', '../contentPlan/planner.js');
  const nextMonth = await imp('nextMonth', '../contentPlan/planner.js');
  const writeItems = await imp('writeItems', '../contentPlan/writer.js');
  const listPlan = await imp('listPlan', '../contentPlan/store.js');
  const timeZoneFor = await imp('timeZoneFor', '../contentPlan/layers.js');
  const briefFor = over.briefFor || (await import('../teamSeam.js')).briefFor;
  const read = await briefFor(ctx.tenantId).catch(() => null);
  const tz = await timeZoneFor(ctx.pool, ctx.tenantId, read?.ok ? read.brief : null);
  const month = nextMonth(tz, over.now ? over.now() : new Date());
  // Blog first: Social reads the blog plan's Take days (a Take's day gets a post promoting it).
  const roles = (ctx.job?.on || ctx.roleKeys || []).filter((k) => CONTENT_ROLES.includes(k)).sort((x, y) => (x === 'arion.blog' ? -1 : 0) - (y === 'arion.blog' ? -1 : 0));
  let written = 0;
  let already = 0;
  for (const roleKey of roles) {
    let items = await listPlan(ctx.pool, { tenantId: ctx.tenantId, month, roleKey });
    const planned = items.length > 0;
    if (!items.length) {
      try {
        items = (await proposePlan({ pool: ctx.pool, tenantId: ctx.tenantId, userId: null, roleKey, month })).items || [];
      } catch (err) {
        return { fail: { error: String(err?.code || 'plan_failed'), message: err?.message || WORDS.broke, retry: !(err?.status >= 400 && err?.status < 500) } };
      }
    }
    // A month the owner already planned (any row not removed: proposed, written, approved or out) is left
    // exactly as they made it. The run never writes proposed rows they have not asked to write, and never
    // writes a month again (D-EARLY-MONTH-RUN, 20 Nov 2026: planned December in the chat, the 30 Nov run).
    // Write now (the owner pressing it) is their own ask: it writes the proposed rows, as before.
    if (planned && over.skipPlanned) { already += items.length; continue; }
    const ids = items.filter((i) => i.status === 'proposed').map((i) => i.item_id);
    if (!ids.length) { already += items.length; continue; }
    const out = await writeItems({ pool: ctx.pool, tenantId: ctx.tenantId, itemIds: ids });
    out.done?.catch?.((e) => console.error(`[content-role] ${roleKey} for ${ctx.tenantId}: writing ${month}'s plan stopped: ${e.message}`));
    written += out.accepted.length;
  }
  if (!written) return { refs: [], nothing: already ? (over.skipPlanned ? PLAN_RUN_WORDS.alreadyPlanned : PLAN_RUN_WORDS.alreadyWritten)(monthName(month)) : WORDS.nothing };
  return { refs: [], nothing: PLAN_RUN_WORDS.planned(written, monthName(month)) };
}

export function makeContentRunner(over = {}) {
  const lazy = async (name, path, exp) => over[name] || (await import(path))[exp];

  /**
   * The time a draft goes out, with what the plan needs: the time the owner
   * gave it in the chat, else its month-plan slot (a planned draft opened in a
   * chat, D-CHAT-CANT-SEE-DRAFTS: the yes keeps the plan's time, never "the
   * next post time"); null when neither is ahead (or before migration 102).
   */
  const plannedTimeOf = async (ctx, ref) => {
    const chat = await import('../contentAgent/chatDraft.js');
    if (!(await chat.chatDraftReady(ctx.pool))) return null;
    const r = await ctx.pool.request().input('t', sql.UniqueIdentifier, ctx.tenantId).input('o', sql.UniqueIdentifier, ref)
      .query(`SELECT o.publish_at, o.website_json, o.title, o.primary_keyword, p.planned_at
                FROM arion.content_agent_output o
                LEFT JOIN arion.content_plan_item p ON p.tenant_id = o.tenant_id AND p.item_id = o.plan_item_id AND p.published_at IS NULL
               WHERE o.tenant_id = @t AND o.output_id = @o`);
    const row = r.recordset?.[0];
    const { goesOutAt } = await import('../contentAgent/openDraft.js');
    const at = row ? goesOutAt(row) : null;
    if (!at) return null;
    let website = null;
    try { website = row.website_json ? JSON.parse(row.website_json) : null; } catch { website = null; }
    return { publishAt: at, website, title: row.title, keyword: row.primary_keyword };
  };

  /** An approved chat blog draft with a time: on the plan, so the timed publisher puts it out then. Its time in words, or null. */
  const scheduleBlog = async (ctx, ref, planned, roleKey, contentType) => {
    try {
      const store = await import('../contentPlan/store.js');
      if (!(await store.planSchemaReady(ctx.pool))) return null;
      const tz = await (await lazy('businessTimeZone', '../businessTimeZone.js', 'businessTimeZone'))(ctx.pool, ctx.tenantId);
      const { localParts } = await import('../businessTimeZone.js');
      const id = await store.addChatDraftToPlan(ctx.pool, {
        tenantId: ctx.tenantId, outputId: ref, roleKey: roleKey || 'arion.blog', contentType: contentType || 'blog_post',
        plannedAt: planned.publishAt, monthKey: localParts(planned.publishAt, tz).month,
        title: planned.title, keyword: planned.keyword, website: planned.website, channels: ['website'],
      });
      if (!id) return null;
      const { chatWhenWords } = await import('../contentAgent/chatDraft.js');
      return chatWhenWords(planned.publishAt, tz);
    } catch (err) {
      console.warn(`[content-role] ${ref}: the chat draft was approved but not put on the plan: ${err.message}`);
      return null;
    }
  };
  return {
    roleKey: 'arion.blog',
    agentKey: 'arion',
    outcomeWord: 'published',
    words: { out: WORDS.out, nothing: WORDS.nothing },

    async kill(ctx) {
      // The content agent's kill switch (CONTENT_AGENT_DISABLED), before anything is read.
      const env = ctx.deps.env || over.env || process.env;
      const disabled = await lazy('isContentAgentDisabled', '../contentAgent/config.js', 'isContentAgentDisabled');
      const off = disabled(env);
      return off ? { ok: true, skipped: true, outcome: 'nothing', message: WORDS.paused, detail: { role_key: ctx.roleKeys.join(','), draft_ref: null, draft_refs: [], result: null, credits: null, reason: 'paused' } } : null;
    },

    async job(ctx) {
      const jobsOn = ctx.deps.jobsOn || over.jobsOn || (await import('../teamSeam.js')).jobsOn;
      const read = await jobsOn([...ctx.roleKeys], { tenantId: ctx.tenantId });
      if (!read || read.ok !== true || !(read.on instanceof Map)) return { ok: false, answer: { ok: false, error: 'job_state_unreadable', message: WORDS.unreadable, retry: true } };
      const mine = read.on.get(String(ctx.tenantId).toUpperCase());
      const on = ctx.roleKeys.filter((k) => mine instanceof Map && mine.has(k));
      if (!on.length) return { ok: false, off: true, words: WORDS.off };
      // The flow says Ask me first: this run reads every role as Ask me first.
      const states = new Map(on.map((k) => [k, ctx.flowMode === 'review' ? { ...mine.get(k), mode: 'review' } : mine.get(k)]));
      return { ok: true, on, states };
    },

    async draft(ctx) {
      // A monthly schedule (the role's Schedule window, 31 Oct 2026): next
      // month's plan, proposed and written into Needs you, instead of the week's posts.
      if (isMonthlyRun(ctx)) return planNextMonth(ctx, { ...over, skipPlanned: true });
      // A week ahead (IDA runs your social media, question 4, switch SOCIAL_WEEK_AHEAD): a weekly
      // Social Media run on the owner's own day writes NEXT WEEK'S rows of the Social plan's month
      // plan. A business with no Social plan yet writes as it always has.
      if (isWeekAheadRun(ctx, ctx.deps.env || over.env || process.env)) {
        const planNextWeek = over.planNextWeek || (await import('../socialPlan/week.js')).planNextWeek;
        const out = await planNextWeek(ctx, over);
        if (!out?.fallThrough) return out;
      }
      const runTick = await lazy('runTick', '../contentAgent/tick.js', 'runTick');
      const tenantKey = String(ctx.tenantId).toUpperCase();
      // The switches were read once (job); the tick reads them from here.
      const jobsOn = async () => ({ ok: true, on: new Map([[tenantKey, ctx.job.states]]) });
      const log = ctx.deps.log || over.log || ((m) => console.log(`[role-run] ARION ${ctx.tenantId}: ${m}`));
      const summary = await runTick({
        pool: ctx.pool, tenantFilter: ctx.tenantId, jobKeys: [...ctx.job.on], triggerSource: 'flow', log, jobsOn,
        ...(ctx.deps.getEntitlements ? { getEntitlements: ctx.deps.getEntitlements } : {}),
        ...(ctx.deps.briefFor ? { briefFor: ctx.deps.briefFor } : {}),
        ...(ctx.deps.ownership ? { ownership: ctx.deps.ownership } : {}),
        ...(ctx.deps.cycle ? { cycle: ctx.deps.cycle } : {}),
        ...(ctx.deps.notify ? { notify: ctx.deps.notify } : {}),
        ...(ctx.deps.doResearch ? { doResearch: ctx.deps.doResearch } : {}),
        ...(briefOf(ctx.vars) ? { ownerAsk: briefOf(ctx.vars) } : {}),
        ...(projectOf(ctx.vars) ? { project: projectOf(ctx.vars) } : {}),
      });
      const out = draftedFrom(summary, ctx.tenantId);
      if (out.fail || out.outOfCredits || out.nothing) return out;
      await marginLine(ctx, over);
      const req = ctx.pool.request().input('t', sql.UniqueIdentifier, ctx.tenantId);
      out.runIds.forEach((id, i) => req.input(`r${i}`, sql.UniqueIdentifier, id));
      const r = await req.query(`SELECT output_id FROM arion.content_agent_output
                                  WHERE tenant_id = @t AND run_id IN (${out.runIds.map((_, i) => `@r${i}`).join(', ')})
                                  ORDER BY created_at, output_id`);
      return { refs: (r.recordset || []).map((x) => String(x.output_id)) };
    },

    async states(ctx, refs) {
      const ids = refs.filter((x) => /^[0-9a-f-]{36}$/i.test(String(x)));
      if (!ids.length) return refs.map((ref) => ({ ref, ...stateOf(null) }));
      const req = ctx.pool.request().input('t', sql.UniqueIdentifier, ctx.tenantId);
      ids.forEach((id, i) => req.input(`o${i}`, sql.UniqueIdentifier, id));
      const r = await req.query(`SELECT output_id, content_type, review_status, published_at, wordpress_post_id,
                                        scheduled_social_post_id, held_reason
                                   FROM arion.content_agent_output
                                  WHERE tenant_id = @t AND output_id IN (${ids.map((_, i) => `@o${i}`).join(', ')})`);
      const byId = new Map((r.recordset || []).map((row) => [String(row.output_id).toLowerCase(), row]));
      return refs.map((ref) => ({ ref, ...stateOf(byId.get(String(ref).toLowerCase())) }));
    },

    /** One honest proposal after a post went out, or none (see the head). One role per run only. */
    async learn(ctx) {
      if (!Array.isArray(ctx.roleKeys) || ctx.roleKeys.length !== 1) return [];
      const roleKey = ctx.roleKeys[0];
      const types = CONTENT_TYPES[roleKey];
      if (!types) return [];
      let state = ctx.job?.states?.get(roleKey) || null;
      if (!state) {
        const jobsOn = ctx.deps.jobsOn || over.jobsOn || (await import('../teamSeam.js')).jobsOn;
        const read = await jobsOn([roleKey], { tenantId: ctx.tenantId });
        state = read?.ok === true && read.on instanceof Map ? read.on.get(String(ctx.tenantId).toUpperCase())?.get(roleKey) || null : null;
      }
      if (!state) return [];
      const req = ctx.pool.request().input('t', sql.UniqueIdentifier, ctx.tenantId).input('n', sql.Int, SKIP_WINDOW);
      types.forEach((ct, i) => req.input(`c${i}`, sql.NVarChar(40), ct));
      const decided = await req.query(`SELECT TOP (@n) review_status, created_at FROM arion.content_agent_output
                                        WHERE tenant_id = @t AND content_type IN (${types.map((_, i) => `@c${i}`).join(', ')})
                                          AND review_status IN ('approved','edited','rejected')
                                          AND ISNULL(review_note, '') NOT LIKE 'cleared by %'
                                        ORDER BY created_at DESC`);
      // The window starts over after a change (see the head). The change is
      // read only when these drafts would slow the cadence at all: dropping
      // drafts from the window can never make a slower cadence appear.
      let sinceChange = draftsSinceChange(decided.recordset || [], null);
      const wouldSlow = proposeContentLearning({ roleKey, decided: sinceChange, vars: state.vars || {} })
        .some((p) => p.var === 'posts_per_week');
      if (wouldSlow) {
        const getPlatformPool = ctx.deps.getPlatformPool || over.getPlatformPool || (await import('../../db/platformPool.js')).getPlatformPool;
        const change = await lastCadenceChange(getPlatformPool, ctx.tenantId, roleKey);
        if (!change.ok) console.warn(`[content-role] ${roleKey} for ${ctx.tenantId}: the last change was not read, so no cadence change is proposed: ${change.error}`);
        sinceChange = change.ok ? draftsSinceChange(decided.recordset || [], change.at) : [];
      }
      const cands = await ctx.pool.request().input('t', sql.UniqueIdentifier, ctx.tenantId)
        .query(`SELECT TOP (10) keyword, search_volume FROM arion.content_keyword_candidate
                 WHERE tenant_id = @t AND status IN ('candidate','backlog') AND search_volume > 0
                 ORDER BY search_volume DESC, created_at DESC`);
      return proposeContentLearning({
        roleKey, decided: sinceChange,
        candidates: cands.recordset || [], vars: state.vars || {},
        results: await postResults(ctx, roleKey, over),
      });
    },

    /** The drafts' own words, for Ask ARGUS's answer (this product reads its own table). */
    async preview(ctx, refs) {
      const ids = refs.filter((x) => /^[0-9a-f-]{36}$/i.test(String(x)));
      if (!ids.length) return [];
      const req = ctx.pool.request().input('t', sql.UniqueIdentifier, ctx.tenantId);
      ids.forEach((id, i) => req.input(`o${i}`, sql.UniqueIdentifier, id));
      const chat = await import('../contentAgent/chatDraft.js');
      const extra = await chat.extrasColumns(ctx.pool);
      const r = await req.query(`SELECT output_id, content_type, title, body_markdown${extra}
                                   FROM arion.content_agent_output
                                  WHERE tenant_id = @t AND output_id IN (${ids.map((_, i) => `@o${i}`).join(', ')})`);
      const byId = new Map((r.recordset || []).map((row) => [String(row.output_id).toLowerCase(), row]));
      const tzOf = await lazy('businessTimeZone', '../businessTimeZone.js', 'businessTimeZone');
      const tz = extra ? await tzOf(ctx.pool, ctx.tenantId).catch(() => null) : null;
      return refs.map((ref) => byId.get(String(ref).toLowerCase())).filter(Boolean).map((row) => {
        // The agent's questions for the owner and when it goes out (migration 102).
        const x = chat.extrasView(row, tz);
        return {
          ref: String(row.output_id),
          kind: row.content_type || null,
          title: row.title || null,
          text: String(row.body_markdown || '').slice(0, PREVIEW_MAX),
          questions: x.questions,
          publish_at: x.publish_at,
          publish_at_words: x.publish_at_words,
        };
      });
    },

    /** The owner's yes in Ask ARGUS: their approval, as { by } (see the head). */
    async yes(ctx, refs, { by } = {}) {
      const states = await this.states(ctx, refs);
      const autoGateFn = ctx.deps.autoGate || over.autoGate || (await import('../team/agentGate.js')).autoGate;
      const send = ctx.deps.sendInAdvance || over.sendInAdvance || (await import('../contentAgent/runner.js')).sendInAdvance;
      const approve = ctx.deps.approveOutput || over.approveOutput || (await import('../contentAgent/decisions.js')).approveOutput;
      const handoff = await lazy('handoffSocial', '../contentAgent/socialHandoff.js', 'handoffSocial');
      const tzOf = await lazy('businessTimeZone', '../businessTimeZone.js', 'businessTimeZone');
      const dayAt = await lazy('nextDayAt', '../businessTimeZone.js', 'nextDayAt');
      const briefForFn = ctx.deps.briefFor || over.briefFor || (await import('../teamSeam.js')).briefFor;
      const done = [];
      let heldWords = null;
      let heldReason = null;
      const hold = (words, reason) => { heldWords = heldWords || words || null; heldReason = heldReason || reason; };
      for (const s of states) {
        if (s.state !== 'pending') {
          // Decided before this yes: say what already happened; approve nothing again.
          const was = alreadyOf(s);
          done.push({ ref: s.ref, outcome: was.outcome, words: was.words });
          continue;
        }
        const rows = await ctx.pool.request().input('t', sql.UniqueIdentifier, ctx.tenantId).input('o', sql.UniqueIdentifier, s.ref)
          .query(`SELECT content_type FROM arion.content_agent_output WHERE tenant_id = @t AND output_id = @o`);
        const contentType = rows.recordset?.[0]?.content_type || null;
        const roleKey = ROLE_OF_TYPE[contentType];
        const state = roleKey ? ctx.job?.states?.get(roleKey) : null;
        const social = contentType === 'social_post' || contentType === 'social_carousel' || contentType === 'social_reel';
        const postTime = state?.vars?.post_time || '10:00';

        // Automatic that the plan allows: the tick's own Automatic door, unchanged.
        const setAutomatic = !!state && effectiveMode(state) === 'automatic' && lastHold(state.playbook?.def) === 'by_mode';
        if (setAutomatic && s.result?.review_status === 'pending' && s.reason !== 'quality') {
          const gate = await autoGateFn(ctx.tenantId, roleKey, { getEntitlements: ctx.deps.getEntitlements });
          if (gate?.ok === true) {
            const out = await send(ctx.pool, {
              tenantId: ctx.tenantId, outputId: s.ref, contentType: social ? 'social_post' : contentType,
              automaticBy: approvedInAdvanceWords(state, await tzOf(ctx.pool, ctx.tenantId).catch(() => null)), postTime,
            });
            if (out?.approved) {
              done.push({ ref: s.ref, outcome: social ? 'scheduled' : 'published', words: social ? YES_WORDS.socialAutomatic : YES_WORDS.blogPublished });
            } else {
              const why = (out?.flags || []).find((f) => f.rule === 'guardrail_held')?.detail || null;
              hold(why, why ? 'guardrail' : 'automatic_failed');
            }
            continue;
          }
          // Automatic the plan does not allow: the owner's yes still approves it, below.
        }

        // Everything else: the yes is the owner's approval, Needs you's own writer.
        try {
          await approve(ctx.pool, {
            tenantId: ctx.tenantId, outputId: s.ref, actor: by,
            loadCheckCtx: async () => {
              const read = await briefForFn(ctx.tenantId);
              return read && read.ok === true && read.brief ? checkContext(read.brief, { shippedFeatures: serviceNames(read.brief) }) : null;
            },
            briefFor: briefForFn,
          });
        } catch (err) {
          if (err?.name === 'DecisionRefused' || err?.status) { hold(err.message, err.code === 'ESCALATED' || err.code === 'CHECK_FIRED' ? 'check' : (err.code === 'GUARDRAIL' ? 'guardrail' : 'not_approved')); continue; }
          throw err;
        }
        // When the owner said it should go out (the chat draft's time, migration 102).
        const planned = await plannedTimeOf(ctx, s.ref);
        if (!social) {
          const scheduled = planned ? await scheduleBlog(ctx, s.ref, planned, roleKey, contentType) : null;
          done.push({ ref: s.ref, outcome: scheduled ? 'scheduled' : 'approved', words: scheduled ? YES_WORDS.blogScheduled(scheduled) : YES_WORDS.blogApproved });
          continue;
        }
        const when = planned?.publishAt || dayAt(await tzOf(ctx.pool, ctx.tenantId), postTime);
        const sent = await handoff(ctx.pool, { tenantId: ctx.tenantId, outputId: s.ref, scheduledFor: when, approvedBy: by, briefFor: briefForFn });
        if (sent?.ok) done.push({ ref: s.ref, outcome: 'scheduled', words: YES_WORDS.socialSaved(sent.words) });
        else {
          // Approved, but not handed to Social Content: the approval stands and the words say so in one piece
          // (never "not approved" in front of "Approved, but..."); the hold keeps the reason.
          done.push({ ref: s.ref, outcome: 'approved', words: YES_WORDS.socialNotScheduled(sent?.words) });
          heldReason = heldReason || (sent?.guardrail ? 'guardrail' : 'handoff_failed');
        }
      }
      return { done, heldWords, heldReason };
    },

    /** An approved draft that is not out yet goes out through the product's door. */
    async publish(ctx, s) {
      const social = s.content_type === 'social_post' || s.content_type === 'social_carousel' || s.content_type === 'social_reel';
      if (!social) {
        const publish = await lazy('publishApproved', '../contentAgent/publisher.js', 'publishApproved');
        try {
          const out = await publish({ pool: ctx.pool, tenantId: ctx.tenantId, outputId: s.ref, status: 'publish', ...(ctx.deps.briefFor ? { briefFor: ctx.deps.briefFor } : {}) });
          if (out?.ok) return { ok: true };
          return { ok: false, error: out?.alert?.code || 'publish_failed', message: out?.alert?.message || 'The website did not take the post. It stays approved.' };
        } catch (err) {
          if (err?.name === 'PublishRefused') {
            if (err.code === 'already_published') return { ok: true };
            return { ok: false, held: err.code === 'guardrail' || err.code === 'brief_unreadable', words: err.message, error: err.code };
          }
          throw err;
        }
      }
      const handoff = await lazy('handoffSocial', '../contentAgent/socialHandoff.js', 'handoffSocial');
      const tzOf = await lazy('businessTimeZone', '../businessTimeZone.js', 'businessTimeZone');
      const dayAt = await lazy('nextDayAt', '../businessTimeZone.js', 'nextDayAt');
      const postTime = ctx.job?.states?.get('arion.social')?.vars?.post_time || '10:00';
      const when = dayAt(await tzOf(ctx.pool, ctx.tenantId), postTime);
      const out = await handoff(ctx.pool, { tenantId: ctx.tenantId, outputId: s.ref, scheduledFor: when, approvedBy: 'Approved on Needs you', ...(ctx.deps.briefFor ? { briefFor: ctx.deps.briefFor } : {}) });
      if (out?.ok) return { ok: true };
      return { ok: false, held: !!out?.guardrail, words: out?.words, error: out?.guardrail ? 'guardrail' : 'handoff_failed', message: out?.words };
    },
  };
}

/** The business's own 60% margin line after a run (the old fleet report, one business). Never fails the step. */
async function marginLine(ctx, over) {
  try {
    const check = over.checkMargin || ctx.deps.checkMargin || (await import('../contentAgent/marginMonitor.js')).checkMargin;
    const MARGIN = over.MARGIN || ctx.deps.MARGIN || (await import('../contentAgent/marginMonitor.js')).MARGIN;
    const m = await check(ctx.pool, ctx.tenantId);
    if (m?.verdict !== MARGIN.BREACH) return null;
    const notify = over.notify || ctx.deps.notify || (await import('../contentAgent/alerts.js')).notifyAlerts;
    await notify({ alerts: [{ tenantId: ctx.tenantId, failure_mode: 'MARGIN', code: MARGIN.BREACH, message: m.message }], log: () => {} });
    return m;
  } catch (err) {
    console.warn(`[role-run] margin line for ${ctx.tenantId} not read: ${err.message}`);
    return null;
  }
}

export default { isWeekAheadRun, CONTENT_ROLES, WORDS, YES_WORDS, stateOf, draftedFrom, proposeContentLearning, postResults, draftsSinceChange, lastCadenceChange, makeContentRunner, isMonthlyRun, planNextMonth, PLAN_RUN_WORDS, MONTHLY_REPEATS, monthName };
