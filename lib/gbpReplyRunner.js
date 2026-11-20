// lib/gbpReplyRunner.js — ARION's Reviews role (arion.reviews).
//
// Two halves since agents phase B (fix round, 16 Oct 2026; the skeptic's
// verdict M3: the Reviews flow's decision step must control posting):
//
// 1. THE INTAKE (runReviewReplyTick, the arion-func timer through
//    POST /internal/gbp-auto-reply-tick, and "Run it now"). It ONLY fetches
//    the new Google reviews and puts each on the platform bus once: one
//    arion.gbp_reply_draft row per review (status 'new', no reply written
//    yet), then the event "A Google review comes in" (arion.review.received,
//    record review = the row's draft_id) that starts the business's Reviews
//    role flow. It writes no reply, calls no model, spends nothing and posts
//    nothing. Who it reads for: every business with the job switched ON
//    (jobsOn), then the ownership check, then the feature catalog
//    (REVIEW_REPLY_FEATURE, arion_business_reviews, asked with the intent
//    'send': a decided "not in the plan" blocks with the plan it needs, an
//    undecided answer HOLDS, nothing is read), then its connected sites, then
//    its Reviews role flow (fix round 2, verdict M2): a review is taken in
//    ONLY while that flow is on (lib/team/roleFlow.js roleFlowOn, the reader
//    LUMEN's Responder uses), because the flow is the only thing that answers
//    it. Off or paused: the business's reviews are left on Google for a later
//    intake (no 'new' row is written, so nothing is hidden) and the intake
//    writes one log line for the business, not a run row (fix round 3: a
//    'blocked' row for every business on every tick was noise in History). A
//    flow that cannot be read writes a 'blocked' run row that says so. When
//    the switches cannot be read, nothing runs and the summary says why.
//
//    THE RE-RING: every intake, for a business whose flow is on, puts back on
//    the bus each 'new' row older than RERING_AFTER_MINUTES that has no LIVE
//    flow run (core.flow_run by record, active / waiting / held;
//    recordsWithLiveRuns): one that never got a run, and one whose run ended
//    without answering it (failed, done or exited while the row is still
//    'new', fix round 3). The event carries the review's row id as its
//    record; a live run is never rung over, and a record start enters a new
//    run only once the last one has ended (the role flow's reentry is
//    always). A bus write that fails is logged with the review's ids and left
//    for the next re-ring. A review whose last answer stopped for the plan,
//    the suite ceiling or a spend stop (the answer notes the cause on the
//    'new' row) is not rung again until that cause clears: one log line for
//    the business, no new run and no blocked row each day.
//
// 2. THE ANSWER (answerReview / answerReviewRow; the Reviews role's run-role,
//    lib/roles/reviewsRole.js, for the flow's one review). The suite ceiling,
//    the playbook's steps and checks, the Brief, the drafting (metered as
//    arion / arion.reviews), then the decision, in this order:
//   1. 3 stars or fewer           -> held, low_star (always waits for the owner)
//   2. any check fired            -> held, check:<name>
//   3. the job is Send me first   -> held, send_me_first (also when the pinned
//      playbook's last step holds 'always', and when the flow says Ask me first)
//   4. Automatic, but the role may not go out by itself (lib/team/agentGate.js:
//      ARION not switched on, below Business, or the plan unconfirmed)
//                                 -> held, agent_not_bought | automatic_needs_business | plan_unconfirmed
//   5. Automatic and stars >= the owner's automatic_min_stars, and the
//      guardrail library passes -> posted now, decided_by "Approved in advance by …"
//   6. otherwise (a 4-star review with the line at 5) -> held, not_automatic_stars
// A held reply waits in Needs you (the review replies' "Post this reply",
// routes/arion/reviewReplies.js, posts it and tells the waiting flow). A post
// that Google refuses leaves the row 'failed' with the sentence; it shows in
// Needs you with "Try again".
//
// ONE REPLY PER REVIEW, EVER: the row is keyed (site_id, gbp_review_id)
// UNIQUE; the intake never writes a review twice, and the answer claims the
// row from 'new' (a second answer finds it taken and writes nothing).
//
// AC7: one arion.gbp_reply_run row per business per intake, and one per
// answer, written first and closed on every exit path with plain-sentence notes.

import sql from 'mssql';
import { businessTimeZone } from './businessTimeZone.js';
import { draftReviewReply } from './gbpAiReply.js';
import { checkOwnership, ownershipSummary } from './productOwnership.js';
import { featureDecision } from './featureGate.js';
import { reviewsApi, NOT_LIVE_WORDS } from './gbpFake.js';
import { siteRefreshToken, tokenColumnsSql, hasSiteTokenSql } from './gbpTokenAtRest.js';
import { jobsOn as seamJobsOn, briefFor as seamBriefFor } from './teamSeam.js';
import { autoGate } from './team/agentGate.js';
import { suiteCeilingCheck, markCeilingBreached } from './argus/suiteCeiling.js';
import { spendCheck } from './argus/callWrapper.js';
import { firePlatformEvent } from './platformEvents.js';
import { guardBeforePublish } from './team/guardrails.js';
import { roleFlowOn, recordsWithLiveRuns } from './team/roleFlow.js';
import { notifyNewReview } from './reviewPush.js';
import { readPlaybook as defaultReadPlaybook } from './team/playbookPrompt.js';
import {
  JOB, HELD_WORDS, RUN_WORDS, runChecks, conforms, checksFor, lastHold, unknownChecksFor,
  readsOf, briefValue, briefCitation, checkContext, effectiveMode, approvedInAdvanceWords,
} from './jobChecks.js';

/** The sentences this runner writes on a run row (History reads them). */
export const REVIEW_RUN_WORDS = Object.freeze({
  NOT_CONNECTED: 'Connect your Google Business Profile first.',
  NOT_IN_PLAN: 'Google review replies are not in your plan.',
  PLAN_HELD: "I couldn't confirm your plan this time, so I didn't write any replies. I'll look again tomorrow.",
  SPEND_OFF: "ARGUS spending is switched off right now, so I didn't write any replies.",
  NOT_PRICED: "Review replies can't be paid for yet, so I didn't write any.",
  CEILING: "This month's ARGUS spending limit for your business is reached, so I didn't write any replies.",
  NO_CREDITS: "This month's AI and agent usage is used up, so this waits until the month starts again. Nothing was charged. Add a boost or a bigger plan under Settings -> AI and agent usage.",
  GOOGLE_UNREADABLE: "I couldn't read your Google reviews this time, so I'll look again tomorrow.",
  NOTHING_NEW: 'No new reviews to answer.',
  takenIn: (n) => (n === 1 ? "One new review came in. ARION's Reviews role answers it." : `${n} new reviews came in. ARION's Reviews role answers each one.`),
  REVIEW_GONE: 'The review this flow is about is not there any more.',
  ROLE_OFF: "ARION's Reviews role is switched off (ARGUS -> Agents -> ARION), so no reviews were answered.",
  DRAFT_FAILED: "I couldn't write a reply to this review this time.",
  DRAFT_EMPTY: 'The reply came back empty, so I left this review for next time.',
  ALREADY_ANSWERED: 'This review already has its reply.',
  FLOW_OFF: "ARION's Reviews role flow is not on, so new reviews wait on Google until it is (ARGUS -> Agents -> ARION).",
  FLOW_UNREADABLE: "I couldn't check whether ARION's Reviews role flow is on, so I left the new reviews on Google for next time.",
  reRung: (n) => (n === 1 ? "One review still waiting for ARION's Reviews role was put back on the bus." : `${n} reviews still waiting for ARION's Reviews role were put back on the bus.`),
  reRingWaits: (n, why) => `${n === 1 ? 'One review' : `${n} reviews`} waiting for ARION's Reviews role ${n === 1 ? 'was' : 'were'} not put back on the bus: ${why}`,
});

/** The Reviews role's key (platform-api lib/flows/roleFlows.js role_arion_reviews). */
export const REVIEWS_ROLE = 'arion.reviews';
/** A 'new' row older than this with no flow run is put back on the bus. */
export const RERING_AFTER_MINUTES = 10;

/** The catalog feature this job is (platform-api core.features). */
export const REVIEW_REPLY_FEATURE = 'arion_business_reviews';

/** The run sentence for a plan that does not include review replies: the catalog's `needs` names the plan. */
export function notInPlanWords(needs) {
  return needs ? `${REVIEW_RUN_WORDS.NOT_IN_PLAN} They need ${needs}.` : REVIEW_RUN_WORDS.NOT_IN_PLAN;
}

/** The priced action this job spends on: agent spend, inside the suite limit (lib/argus/suiteCeiling.js AGENT_ACTIONS). */
export const REVIEW_REPLY_ACTION = 'arion.review_reply';
export const MAX_REPLIES_PER_SITE_PER_TICK = 10;   // a cap on spend and on Google's rate
export const JOB_KEY = JOB.REVIEWS;

const clampStars = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return 4;
  return Math.min(5, Math.max(4, Math.round(n)));   // never below 4 (§D.4 rule 7)
};

/**
 * Decide what happens to one drafted reply. Pure.
 * @returns {{ status: 'held'|'post', reason: string|null, words: string|null }}
 */
export function decideReply({ stars, fired, mode, hold, minStars, gate = null }) {
  if (!Number.isFinite(Number(stars)) || Number(stars) <= 3) return { status: 'held', reason: 'low_star', words: HELD_WORDS.low_star };
  const other = (fired || []).filter((f) => f.check !== 'low_star_review_asks');
  if (other.length) return { status: 'held', reason: `check:${other[0].check}`, words: other[0].words };
  if (hold === 'always') return { status: 'held', reason: 'always_asks', words: HELD_WORDS.always_asks };
  if (mode !== 'automatic') return { status: 'held', reason: 'send_me_first', words: HELD_WORDS.send_me_first };
  // Automatic needs ARION switched on and the Business plan; no answer = it waits.
  if (!gate || gate.ok !== true) {
    const reason = gate?.reason || 'plan_unconfirmed';
    return { status: 'held', reason, words: gate?.words || HELD_WORDS[reason] || HELD_WORDS.plan_unconfirmed };
  }
  if (Number(stars) >= clampStars(minStars)) return { status: 'post', reason: null, words: null };
  return { status: 'held', reason: 'not_automatic_stars', words: HELD_WORDS.not_automatic_stars };
}

async function openRun(pool, { tenantId, triggerSource, playbookVersion }) {
  const r = await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('trigger', sql.NVarChar(20), triggerSource)
    .input('pbv', sql.Int, playbookVersion ?? null)
    .query(`INSERT INTO arion.gbp_reply_run (tenant_id, trigger_source, status, playbook_version)
            OUTPUT INSERTED.run_id
            VALUES (@t, @trigger, 'running', @pbv)`);
  return r.recordset[0].run_id;
}

async function closeRun(pool, runId, { status, outcome, counts = {}, notes = [], error = null, costUsd = 0 }) {
  await pool.request()
    .input('id', sql.UniqueIdentifier, runId)
    .input('status', sql.NVarChar(20), status)
    .input('outcome', sql.NVarChar(40), outcome)
    .input('seen', sql.Int, counts.seen ?? null)
    .input('drafted', sql.Int, counts.drafted ?? null)
    .input('held', sql.Int, counts.held ?? null)
    .input('posted', sql.Int, counts.posted ?? null)
    .input('notes', sql.NVarChar(sql.MAX), JSON.stringify(notes))
    .input('err', sql.NVarChar(500), error ? String(error).slice(0, 500) : null)
    // The governance registration (migration 069) names cost_usd as this
    // job's cost column: every run writes what it spent, 0 when nothing.
    .input('cost', sql.Decimal(10, 6), Number((Number(costUsd) || 0).toFixed(6)))
    .query(`UPDATE arion.gbp_reply_run
               SET status = @status, outcome = @outcome, reviews_seen = @seen, drafted = @drafted,
                   held = @held, posted = @posted, notes_json = @notes, error_plain = @err,
                   cost_usd = @cost, finished_at = SYSDATETIMEOFFSET()
             WHERE run_id = @id`);
}

/** One run row opened and closed at once: a business the job could not work for, with the reason. */
async function blockedRun(pool, { tenantId, triggerSource, playbookVersion, words, status = 'skipped', outcome = 'blocked', error = null }) {
  const runId = await openRun(pool, { tenantId, triggerSource, playbookVersion });
  await closeRun(pool, runId, { status, outcome, notes: [words], error });
  return runId;
}

async function loadSites(pool, tenantIds) {
  if (!tenantIds.length) return [];
  const req = pool.request();
  const names = tenantIds.map((id, i) => { req.input(`t${i}`, sql.UniqueIdentifier, id); return `@t${i}`; });
  const r = await req.query(`
    SELECT tenant_id, site_id, gbp_location_name, ${tokenColumnsSql()}
      FROM arion.site
     WHERE tenant_id IN (${names.join(', ')})
       AND gbp_connected = 1
       AND ${hasSiteTokenSql()}
       AND gbp_location_name IS NOT NULL`);
  return r.recordset || [];
}

/** Why a business with the job on has no site this job can work on (one sentence). */
export function noSiteWords() {
  return REVIEW_RUN_WORDS.NOT_CONNECTED;
}

async function answeredHere(pool, siteId) {
  const r = await pool.request()
    .input('s', sql.UniqueIdentifier, siteId)
    .query('SELECT gbp_review_id FROM arion.gbp_reply_draft WHERE site_id = @s');
  return new Set((r.recordset || []).map((x) => String(x.gbp_review_id)));
}

/** The intake's row for one new review: status 'new', no reply written yet. null when another intake wrote it first. */
async function insertIntake(pool, row) {
  try {
    const r = await pool.request()
      .input('run', sql.UniqueIdentifier, row.runId)
      .input('t', sql.UniqueIdentifier, row.tenantId)
      .input('s', sql.UniqueIdentifier, row.siteId)
      .input('rid', sql.NVarChar(200), row.reviewId)
      .input('who', sql.NVarChar(200), row.reviewerName)
      .input('stars', sql.TinyInt, row.stars)
      .input('rtext', sql.NVarChar(sql.MAX), row.reviewText)
      .query(`INSERT INTO arion.gbp_reply_draft
                (run_id, tenant_id, site_id, gbp_review_id, reviewer_name, star_rating, review_text, reply_text, status)
              OUTPUT INSERTED.draft_id
              VALUES (@run, @t, @s, @rid, @who, @stars, @rtext, N'', N'new')`);
    return r.recordset[0].draft_id;
  } catch (err) {
    // The UNIQUE (site_id, gbp_review_id) is "once per review": another tick
    // got here first. Anything else is a real failure and is thrown.
    if (err && (err.number === 2627 || err.number === 2601 || /duplicate key|UNIQUE/i.test(err.message || ''))) return null;
    throw err;
  }
}

/**
 * The answer's write: the review's 'new' row becomes the reply, held for the
 * owner or 'posting' (approved in advance, being posted now). Guarded on
 * 'new', so two answers to one review write one reply. true when it moved.
 */
async function claimAnswer(pool, row) {
  const r = await pool.request()
    .input('id', sql.UniqueIdentifier, row.draftId)
    .input('t', sql.UniqueIdentifier, row.tenantId)
    .input('run', sql.UniqueIdentifier, row.runId)
    .input('reply', sql.NVarChar(sql.MAX), row.replyText)
    .input('reason', sql.NVarChar(40), row.heldReason)
    .input('words', sql.NVarChar(300), row.heldWords)
    .input('flags', sql.NVarChar(sql.MAX), JSON.stringify(row.flags || []))
    .input('cited', sql.NVarChar(sql.MAX), JSON.stringify(row.cited))
    // 'held' waits for the owner; 'posting' is a reply approved in advance
    // that is being posted right now (decided_at = when the post started).
    // A posting row that never hears back reads "I started posting this…",
    // never "Send me first" (it was not held).
    .input('status', sql.NVarChar(12), row.status === 'posting' ? 'posting' : 'held')
    .input('by', sql.NVarChar(256), row.status === 'posting' ? row.decidedBy || null : null)
    .query(`UPDATE arion.gbp_reply_draft
               SET run_id = @run, reply_text = @reply, status = @status, held_reason = @reason, held_words = @words,
                   flags_json = @flags, brief_cited_json = @cited, decided_by = @by,
                   decided_at = CASE WHEN @status = 'posting' THEN SYSDATETIMEOFFSET() ELSE NULL END
             WHERE draft_id = @id AND tenant_id = @t AND status = N'new';
            SELECT @@ROWCOUNT AS affected;`);
  return Number(r.recordset?.[0]?.affected) === 1;
}

/** How long a 'posting' claim holds before a person may take it over (the post timed out). */
export const POSTING_STALE_MINUTES = 2;

/** The statuses a reply may move FROM, by who is moving it. */
const FROM = Object.freeze({
  waiting: "status IN ('held','failed')",
  posting: "status = 'posting'",
});

/**
 * Move a reply. Guarded on the status it may move from; must move one row.
 * `from: 'waiting'` (held or failed: a person's skip or stand-down) or
 * `from: 'posting'` (the post this caller claimed came back).
 */
export async function markReply(pool, { draftId, tenantId, status, replyFinal = null, decidedBy = null, postError = null, from = 'waiting' }) {
  const r = await pool.request()
    .input('id', sql.UniqueIdentifier, draftId)
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('status', sql.NVarChar(12), status)
    .input('final', sql.NVarChar(sql.MAX), replyFinal)
    .input('by', sql.NVarChar(256), decidedBy)
    .input('err', sql.NVarChar(500), postError ? String(postError).slice(0, 500) : null)
    .query(`UPDATE arion.gbp_reply_draft
               SET status = @status,
                   reply_final = COALESCE(@final, reply_final),
                   decided_by = COALESCE(@by, decided_by),
                   decided_at = CASE WHEN @status IN ('posted','skipped','stood_down') THEN SYSDATETIMEOFFSET() ELSE decided_at END,
                   post_error_plain = @err
             WHERE draft_id = @id AND tenant_id = @t AND ${FROM[from] || FROM.waiting};
            SELECT @@ROWCOUNT AS affected;`);
  return Number(r.recordset?.[0]?.affected) === 1;
}

/**
 * CLAIM a waiting reply before posting it (a person's "Post this reply").
 * Two approvals at the same moment: exactly one moves the row to 'posting'
 * and posts; the other is told it was decided elsewhere and posts NOTHING. A
 * claim that never came back (the process died mid-post) may be taken over
 * after POSTING_STALE_MINUTES; the approve re-reads Google first, so a reply
 * Google did take is stood down rather than posted twice.
 */
export async function claimReply(pool, { draftId, tenantId, decidedBy }) {
  const r = await pool.request()
    .input('id', sql.UniqueIdentifier, draftId)
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('by', sql.NVarChar(256), decidedBy)
    .input('stale', sql.Int, POSTING_STALE_MINUTES)
    .query(`UPDATE arion.gbp_reply_draft
               SET status = 'posting', decided_by = @by, decided_at = SYSDATETIMEOFFSET(), post_error_plain = NULL
             WHERE draft_id = @id AND tenant_id = @t
               AND (status IN ('held','failed')
                    OR (status = 'posting' AND decided_at < DATEADD(MINUTE, -@stale, SYSDATETIMEOFFSET())));
            SELECT @@ROWCOUNT AS affected;`);
  return Number(r.recordset?.[0]?.affected) === 1;
}

/** Give a claimed reply back to the owner, unchanged (nothing was posted). */
export async function releaseReply(pool, { draftId, tenantId, toStatus = 'held' }) {
  const r = await pool.request()
    .input('id', sql.UniqueIdentifier, draftId)
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('to', sql.NVarChar(12), toStatus === 'failed' ? 'failed' : 'held')
    .query(`UPDATE arion.gbp_reply_draft SET status = @to, decided_at = NULL
             WHERE draft_id = @id AND tenant_id = @t AND status = 'posting';
            SELECT @@ROWCOUNT AS affected;`);
  return Number(r.recordset?.[0]?.affected) === 1;
}

/**
 * Is the platform's spend for this job a STOP? The job never drafts for free:
 * spend switched off, or no price row for the action, stops this business.
 */
export function spendStop(code) {
  if (code === 'argus_spend_disabled') return REVIEW_RUN_WORDS.SPEND_OFF;
  if (code === 'unknown_action') return REVIEW_RUN_WORDS.NOT_PRICED;
  if (code === 'insufficient_credits') return REVIEW_RUN_WORDS.NO_CREDITS;
  return null;
}

/**
 * The intake: fetch the new Google reviews and put each on the bus once.
 * Writes no reply, calls no model, posts nothing (see the head).
 * @param {object} pool  the services pool
 * @param {Function} log
 * @param {object} deps  test seams (each defaults to the real thing); onTaken(row)
 *                       is told each review taken in (a test seam: the row with
 *                       its site's Google columns, never put in the summary)
 * @returns {Promise<object>} { tenants, sitesEligible, seen, taken, runs, errors, productOff, ... }
 */
export async function runReviewReplyTick(pool, log = () => {}, deps = {}) {
  const {
    ownership = checkOwnership,
    jobsOn = seamJobsOn,
    api = reviewsApi(),
    tenantFilter = null,
    triggerSource = 'timer',
    // platform-api's payload (features[REVIEW_REPLY_FEATURE]). Test seam.
    getEntitlements = undefined,
    // The bus write for "A Google review comes in" (flow phase 3). Test seam.
    fireEvent = firePlatformEvent,
    onTaken = null,
    // Is the business's Reviews role flow on? (lib/team/roleFlow.js). Test seam.
    flowOn = roleFlowOn,
    // Which records have a live flow run (lib/team/roleFlow.js). Test seam.
    runsFor = recordsWithLiveRuns,
    // Runs itself (9 Nov 2026): a new Google review on the owner's phone
    // (topic google_reviews, lib/reviewPush.js). Test seam.
    pushReview = notifyNewReview,
    // The re-ring's checks that a stop has cleared (reRingWaiting). Test seams.
    ceiling = suiteCeilingCheck,
    spend = spendCheck,
  } = deps;
  const summary = { tenants: 0, sitesEligible: 0, seen: 0, taken: 0, rerung: 0, runs: [], errors: [], productOff: { skipped: [] }, flowOff: [], reviewPushes: [] };

  const state = await jobsOn([JOB_KEY], tenantFilter ? { tenantId: tenantFilter } : {});
  if (!state || state.ok !== true || !(state.on instanceof Map)) {
    const why = state?.error || 'no answer';
    console.error(`[review-replies] ${RUN_WORDS.JOB_STATE_UNREADABLE} (${why})`);
    return { ...summary, jobStateUnreadable: true, words: RUN_WORDS.JOB_STATE_UNREADABLE, error: why };
  }
  const only = tenantFilter ? String(tenantFilter).toUpperCase() : null;
  const jobs = new Map();
  for (const [t, inner] of state.on) {
    const T = String(t).toUpperCase();
    if (only && T !== only) continue;
    if (inner instanceof Map && inner.has(JOB_KEY)) jobs.set(T, inner.get(JOB_KEY));
  }
  const tenantIds = [...jobs.keys()];

  // Access follows the subscription (scope 2026-10-07 §4.3). Unknown = runs as before.
  const verdict = await ownership('arion', tenantIds);
  const runFor = new Set(verdict.owned.map((id) => String(id).toUpperCase()));
  summary.productOff = ownershipSummary(verdict, 'no Google review was answered');
  for (const s of summary.productOff.skipped) log(`business ${s.tenantId}: skipped — ${s.note}`);

  const sites = await loadSites(pool, tenantIds.filter((t) => runFor.has(t)));
  for (const T of tenantIds) {
    if (!runFor.has(T)) continue;
    const js = jobs.get(T);
    const tenantId = js.tenantId || T;
    // The plan, re-checked every intake so a downgrade stops it (§C.3). A
    // send (a reply is posted publicly and paid for): undecided HOLDS.
    const plan = await featureDecision(tenantId, REVIEW_REPLY_FEATURE, 'send', { getEntitlements });
    if (plan.action !== 'run') {
      const words = plan.action === 'refuse' ? notInPlanWords(plan.needs) : REVIEW_RUN_WORDS.PLAN_HELD;
      if (plan.log) console.warn(`[review-replies] ${REVIEW_REPLY_FEATURE} for ${tenantId}: ${plan.reason} -> ${plan.action}`);
      const runId = await blockedRun(pool, { tenantId, triggerSource, playbookVersion: js.playbook?.version, words });
      summary.runs.push({ tenantId, runId, outcome: 'blocked', words });
      continue;
    }
    if (plan.log) console.warn(`[review-replies] ${REVIEW_REPLY_FEATURE} for ${tenantId}: ${plan.reason}`);
    const mine = sites.filter((s) => String(s.tenant_id).toUpperCase() === T);
    if (!mine.length) {
      const words = noSiteWords();
      const runId = await blockedRun(pool, { tenantId, triggerSource, playbookVersion: js.playbook?.version, words });
      summary.runs.push({ tenantId, runId, outcome: 'blocked', words });
      continue;
    }
    // The Reviews role flow answers every review this intake takes in; while
    // it is not on, nothing is taken in (no 'new' row nobody would answer).
    const flow = await flowOn(tenantId, REVIEWS_ROLE);
    if (flow && flow.ok === true && flow.on !== true) {
      // Off or paused: one log line, no run row (see the head).
      log(`business ${tenantId}: ${REVIEW_RUN_WORDS.FLOW_OFF}`);
      summary.flowOff.push({ tenantId, words: REVIEW_RUN_WORDS.FLOW_OFF });
      continue;
    }
    if (!flow || flow.ok !== true) {
      console.warn(`[review-replies] ${REVIEWS_ROLE} flow for ${tenantId}: ${flow?.error || 'no answer'}`);
      const words = REVIEW_RUN_WORDS.FLOW_UNREADABLE;
      const runId = await blockedRun(pool, { tenantId, triggerSource, playbookVersion: js.playbook?.version, words });
      summary.runs.push({ tenantId, runId, outcome: 'blocked', reason: 'flow_unreadable', words });
      continue;
    }
    summary.tenants += 1;
    summary.sitesEligible += mine.length;

    const runId = await openRun(pool, { tenantId, triggerSource, playbookVersion: js.playbook?.version });
    const notes = [];
    const counts = { seen: 0, taken: 0 };
    try {
      for (const site of mine) {
        let data;
        try {
          data = await api.fetchReviews(siteRefreshToken(site), site.gbp_location_name);
        } catch (e) {
          data = { error: e.message };
        }
        if (!data || data.error) {
          notes.push(REVIEW_RUN_WORDS.GOOGLE_UNREADABLE);
          summary.errors.push(`fetchReviews ${site.site_id}: ${data?.error || 'no answer'}`);
          continue;
        }
        const done = await answeredHere(pool, site.site_id);
        const candidates = (data.reviews || [])
          .filter((r) => r && r.reviewId && !r.replyComment && !done.has(String(r.reviewId)))
          .slice(0, MAX_REPLIES_PER_SITE_PER_TICK);
        counts.seen += candidates.length;
        for (const review of candidates) {
          const stars = Number(review.starRating);
          const draftId = await insertIntake(pool, {
            runId, tenantId, siteId: site.site_id, reviewId: String(review.reviewId),
            reviewerName: review.reviewerName || null, stars: Number.isFinite(stars) ? stars : 0,
            reviewText: review.comment || null,
          });
          if (!draftId) continue;   // another intake wrote this review first
          await reviewReceived(fireEvent, pool, { tenantId, siteId: site.site_id, draftId, review, stars });
          counts.taken += 1;
          // The row above is the claim: one push per review, ever. Never throws.
          const pushed = await pushReview({
            tenantId, draftId, stars: Number.isFinite(stars) ? stars : 0, text: review.comment || null, createTime: review.createTime || null,
          }).catch((err) => ({ outcome: 'push_failed', reason: err?.message }));
          summary.reviewPushes.push({ tenantId, draftId, ...pushed });
          if (typeof onTaken === 'function') {
            await onTaken({
              ...site, tenant_id: tenantId, draft_id: draftId, gbp_review_id: String(review.reviewId),
              reviewer_name: review.reviewerName || null, star_rating: Number.isFinite(stars) ? stars : 0,
              review_text: review.comment || null, status: 'new',
            });
          }
        }
      }
      const rerung = await reRingWaiting(pool, { tenantId, fireEvent, runsFor, errors: summary.errors, ceiling, spend, log });
      summary.seen += counts.seen;
      summary.taken += counts.taken;
      summary.rerung += rerung;
      const outcome = counts.taken ? 'worked' : notes.length ? 'blocked' : 'nothing_due';
      if (rerung) notes.push(REVIEW_RUN_WORDS.reRung(rerung));
      if (counts.taken) notes.push(REVIEW_RUN_WORDS.takenIn(counts.taken));
      else if (outcome === 'nothing_due') notes.push(REVIEW_RUN_WORDS.NOTHING_NEW);
      await closeRun(pool, runId, { status: 'completed', outcome, counts: { seen: counts.seen, drafted: 0, held: 0, posted: 0 }, notes });
      summary.runs.push({ tenantId, runId, outcome, seen: counts.seen, taken: counts.taken, rerung, ...(outcome === 'blocked' ? { words: notes[0] } : {}) });
    } catch (err) {
      console.error(`[review-replies] tenant ${tenantId}: ${err.message}`);
      await closeRun(pool, runId, { status: 'failed', outcome: 'failed', counts: { seen: counts.seen }, notes, error: err.message })
        .catch((e) => console.error(`[review-replies] could not close run ${runId}: ${e.message}`));
      summary.errors.push(`tenant ${tenantId}: ${err.message}`);
      summary.runs.push({ tenantId, runId, outcome: 'failed', error: err.message });
    }
  }
  return summary;
}

/** Why an answer did not write a reply: the code the role reads, the sentence the owner reads. */
export const ANSWER_CODE = Object.freeze({
  NOT_IN_PLAN: 'not_in_plan', PLAN_HELD: 'plan_held', CEILING: 'ceiling', STEPS: 'steps_mismatch',
  BRIEF: 'brief_unreadable', SPEND: 'spend_stopped', NO_CREDITS: 'insufficient_credits', DRAFT: 'draft_failed',
  GONE: 'review_gone', JOB: 'job_state_unreadable', OFF: 'role_off',
});

/** The review's row and its site's Google columns, for the answer. null when it is not this business's. */
export async function loadReviewRow(pool, { tenantId, draftId }) {
  const r = await pool.request()
    .input('id', sql.UniqueIdentifier, draftId)
    .input('t', sql.UniqueIdentifier, tenantId)
    .query(`SELECT d.draft_id, d.tenant_id, d.site_id, d.gbp_review_id, d.reviewer_name, d.star_rating, d.review_text,
                   d.status, ${tokenColumnsSql('s')}, s.gbp_location_name
              FROM arion.gbp_reply_draft d
              JOIN arion.site s ON s.site_id = d.site_id AND s.tenant_id = d.tenant_id
             WHERE d.draft_id = @id AND d.tenant_id = @t`);
  return r.recordset?.[0] || null;
}

/**
 * The answer to ONE review the intake took in (its 'new' row): write the
 * reply, decide it (see the head), and in Automatic post it after the
 * guardrail library. Never posts a held reply.
 * @param {object} pool
 * @param {{ tenantId: string, draftId?: string, row?: object, js?: object, triggerSource?: string }} p
 *        row (loadReviewRow's shape) or draftId; js the role's job state (else read)
 * @param {object} deps  test seams, as runReviewReplyTick's plus draft, briefFor, ceiling, guard
 * @returns {Promise<{ ok: true, status: 'held'|'posted'|'failed'|'taken', draftId, runId?, words?, costUsd? }
 *                 | { ok: false, code: string, words: string, retry: boolean, runId? }>}
 */
export async function answerReview(pool, p, deps = {}) {
  const row = p.row || (p.draftId ? await loadReviewRow(pool, { tenantId: p.tenantId, draftId: p.draftId }) : null);
  if (!row) return { ok: false, code: ANSWER_CODE.GONE, words: REVIEW_RUN_WORDS.REVIEW_GONE, retry: false };
  if (String(row.status) !== 'new') return { ok: true, status: 'taken', draftId: String(row.draft_id) };
  let js = p.js || null;
  if (!js) {
    const jobsOn = deps.jobsOn || seamJobsOn;
    const state = await jobsOn([JOB_KEY], { tenantId: p.tenantId });
    if (!state || state.ok !== true || !(state.on instanceof Map)) return { ok: false, code: ANSWER_CODE.JOB, words: RUN_WORDS.JOB_STATE_UNREADABLE, retry: true };
    js = state.on.get(String(p.tenantId).toUpperCase())?.get(JOB_KEY) || null;
    if (!js) return { ok: false, code: ANSWER_CODE.OFF, words: REVIEW_RUN_WORDS.ROLE_OFF, retry: false };
  }
  return answerReviewRow(pool, { tenantId: p.tenantId, row, js, triggerSource: p.triggerSource || 'flow' }, deps);
}

/** answerReview for a row already read. */
export async function answerReviewRow(pool, { tenantId, row, js, triggerSource = 'flow' }, deps = {}) {
  const {
    briefFor = seamBriefFor,
    api = reviewsApi(),
    draft = draftReviewReply,
    callImpl = null,
    ceiling = suiteCeilingCheck,
    markBreached = markCeilingBreached,
    getEntitlements = undefined,
    // The guardrail library (lib/team/guardrails.js), before a reply is posted
    // by itself. Test seam.
    guard = guardBeforePublish,
    // The Reviews role's written Playbook and Learnings (lib/team/playbookPrompt.js);
    // never fatal, none (or one that cannot be read) writes exactly as before.
    readPlaybook = defaultReadPlaybook,
    log = () => {},
  } = deps;
  const draftId = String(row.draft_id);
  const playbookVersion = js.playbook?.version;
  const blocked = async (code, words, { retry = false, status = 'skipped', outcome = 'blocked', error = null } = {}) => {
    const runId = await blockedRun(pool, { tenantId, triggerSource, playbookVersion, words, status, outcome, error });
    await noteStandingStop(pool, { tenantId, draftId, code, words });
    return { ok: false, code, words, retry, runId };
  };

  // The plan, re-checked for every answer. A send: undecided HOLDS.
  const plan = await featureDecision(tenantId, REVIEW_REPLY_FEATURE, 'send', { getEntitlements });
  if (plan.action !== 'run') {
    if (plan.log) console.warn(`[review-replies] ${REVIEW_REPLY_FEATURE} for ${tenantId}: ${plan.reason} -> ${plan.action}`);
    return plan.action === 'refuse'
      ? blocked(ANSWER_CODE.NOT_IN_PLAN, notInPlanWords(plan.needs))
      : blocked(ANSWER_CODE.PLAN_HELD, REVIEW_RUN_WORDS.PLAN_HELD, { retry: true });
  }
  // The suite spending limit (argus.governance_cost_config, §C.4), before
  // anything is written. A ceiling that cannot be read is a named verdict
  // that is allowed and noted (lib/argus/suiteCeiling.js says why).
  const suite = await ceiling(pool, tenantId);
  if (!suite.allowed) {
    await markBreached(pool, tenantId, suite.message).catch((e) => console.error(`[review-replies] could not record the ceiling breach for ${tenantId}: ${e.message}`));
    return blocked(ANSWER_CODE.CEILING, REVIEW_RUN_WORDS.CEILING, { error: suite.message });
  }

  const runId = await openRun(pool, { tenantId, triggerSource, playbookVersion });
  const notes = [];
  const counts = { seen: 1, drafted: 0, held: 0, posted: 0 };
  let costUsd = 0;
  const close = (status, outcome, extra = {}) => closeRun(pool, runId, { status, outcome, counts, notes, costUsd, ...extra });
  try {
    const def = js.playbook?.def;
    if (!conforms(def, JOB_KEY)) {
      await close('failed', 'failed', { notes: [RUN_WORDS.STEPS_MISMATCH], error: RUN_WORDS.STEPS_MISMATCH });
      return { ok: false, code: ANSWER_CODE.STEPS, words: RUN_WORDS.STEPS_MISMATCH, retry: false, runId };
    }
    const names = checksFor(def, JOB_KEY);
    // Known means THIS runner runs it (§D.7 rule 3), never "some runner has it".
    const unknown = unknownChecksFor(JOB_KEY, names);
    if (unknown.length) {
      const words = RUN_WORDS.unknownCheck(unknown[0]);
      await close('failed', 'failed', { notes: [words], error: words });
      return { ok: false, code: ANSWER_CODE.STEPS, words, retry: false, runId };
    }
    const read = await briefFor(tenantId);
    if (!read || read.ok !== true || !read.brief) {
      console.error(`[review-replies] tenant ${tenantId}: ${RUN_WORDS.BRIEF_UNREADABLE_REVIEWS} (${read?.error || 'no answer'})`);
      await close('skipped', 'blocked', { notes: [RUN_WORDS.BRIEF_UNREADABLE_REVIEWS], error: read?.error || null });
      return { ok: false, code: ANSWER_CODE.BRIEF, words: RUN_WORDS.BRIEF_UNREADABLE_REVIEWS, retry: true, runId };
    }
    const brief = read.brief;
    const reads = readsOf(def);
    const cited = briefCitation(brief, reads);
    const pick = (k) => (reads.includes(k) ? briefValue(brief, k) : null);
    const draftBrief = {
      brandVoice: pick('brandVoice'), doNotSay: pick('doNotSay'),
      offersAllowed: pick('offersAllowed'), namesNeverMention: pick('namesNeverMention'),
      businessName: pick('businessName'),
    };
    const mode = effectiveMode(js);
    const hold = lastHold(def);
    const gate = mode === 'automatic' && hold === 'by_mode' ? await autoGate(tenantId, JOB_KEY, { getEntitlements }) : null;
    const minStars = clampStars(js.vars?.automatic_min_stars);
    // The day the owner chose Automatic, on the business's clock (D-DATE-UTC-ARION-ROLES).
    const inAdvance = approvedInAdvanceWords(js, await (deps.timeZoneOf || businessTimeZone)(pool, tenantId).catch(() => null));
    const review = {
      reviewId: String(row.gbp_review_id), reviewerName: row.reviewer_name || null,
      starRating: Number(row.star_rating), comment: row.review_text || '',
    };

    // How this business answers reviews: the owner's Playbook, read before every reply.
    const playbook = await readPlaybook(tenantId, JOB_KEY);
    const out = await draft({ pool, tenantId, userId: null, review, brief: draftBrief, actionType: REVIEW_REPLY_ACTION, roleKey: JOB_KEY, knowledge: playbook, ...(callImpl ? { callImpl } : {}) });
    costUsd += Number(out?.costUsd) || 0;
    if (!out?.ok) {
      // Spend limits: switched off, not priced, or out of credits stop this
      // answer. The job never drafts for free.
      const stop = spendStop(out?.code);
      notes.push(stop || REVIEW_RUN_WORDS.DRAFT_FAILED);
      await close('completed', 'blocked');
      if (stop) {
        const code = out.code === 'insufficient_credits' ? ANSWER_CODE.NO_CREDITS : ANSWER_CODE.SPEND;
        await noteStandingStop(pool, { tenantId, draftId, code, words: stop });
        return { ok: false, code, words: stop, retry: false, runId };
      }
      return { ok: false, code: ANSWER_CODE.DRAFT, words: REVIEW_RUN_WORDS.DRAFT_FAILED, retry: true, runId };
    }
    const text = String(out.draft || '').trim();
    if (!text) {
      notes.push(REVIEW_RUN_WORDS.DRAFT_EMPTY);
      await close('completed', 'blocked');
      return { ok: false, code: ANSWER_CODE.DRAFT, words: REVIEW_RUN_WORDS.DRAFT_EMPTY, retry: true, runId };
    }
    const stars = Number(row.star_rating);
    // The reviewer is the one person this reply may name (writing to the
    // customer themselves uses their name); every other customer is confidential.
    const checked = runChecks(text, names, checkContext(brief, { stars, reviewText: review.comment, addressee: review.reviewerName }));
    let decision = decideReply({ stars, fired: checked.fired, mode, hold, minStars, gate });
    // THE GUARDRAIL LIBRARY before anything is posted by itself: a review
    // reply is public words; the reviewer is the one person it may name.
    // A rule that fires holds the reply for the owner with its sentence.
    if (decision.status !== 'held') {
      const guarded = await guard({
        tenantId, content: { body: text }, extra: { audience: 'public', addressee: review.reviewerName },
        requireBrief: true, briefFor: async () => read,
      });
      if (!guarded.ok) decision = { status: 'held', reason: 'guardrail', words: String(guarded.words || '').slice(0, 300) };
    }
    const moved = await claimAnswer(pool, {
      draftId, tenantId, runId, replyText: text,
      status: decision.status === 'held' ? 'held' : 'posting',
      decidedBy: decision.status === 'held' ? null : inAdvance,
      heldReason: decision.status === 'held' ? decision.reason : null,
      heldWords: decision.status === 'held' ? decision.words : null,
      flags: checked.fired, cited,
    });
    if (!moved) {
      // Another answer wrote this review's reply first: nothing more here.
      notes.push(REVIEW_RUN_WORDS.ALREADY_ANSWERED);
      await close('completed', 'nothing_due');
      return { ok: true, status: 'taken', draftId, runId };
    }
    counts.drafted = 1;
    if (decision.status === 'held') {
      counts.held = 1;
      await close('completed', 'worked');
      return { ok: true, status: 'held', draftId, runId, words: decision.words, costUsd };
    }
    // Automatic, at or above the owner's line: approved in advance.
    let posted;
    try {
      posted = await api.replyToReview(siteRefreshToken(row), row.gbp_location_name, review.reviewId, text);
    } catch (e) {
      posted = { error: e.message };
    }
    if (!posted || posted.error) {
      const why = posted?.error === NOT_LIVE_WORDS ? NOT_LIVE_WORDS : "Google didn't take this reply when I tried to post it.";
      await markReply(pool, { draftId, tenantId, status: 'failed', postError: why, from: 'posting' });
      counts.held = 1;
      notes.push("Google didn't take one reply, so it's waiting for you to try again.");
      await close('completed', 'worked');
      return { ok: true, status: 'failed', draftId, runId, words: why, costUsd };
    }
    await markReply(pool, { draftId, tenantId, status: 'posted', replyFinal: text, decidedBy: inAdvance, from: 'posting' });
    counts.posted = 1;
    log(`replied ${row.site_id} review=${review.reviewId} (${stars} stars) — ${inAdvance}`);
    await close('completed', 'worked');
    return { ok: true, status: 'posted', draftId, runId, costUsd };
  } catch (err) {
    console.error(`[review-replies] tenant ${tenantId}, review ${draftId}: ${err.message}`);
    await close('failed', 'failed', { error: err.message })
      .catch((e) => console.error(`[review-replies] could not close run ${runId}: ${e.message}`));
    throw err;
  }
}

const DRAFT_GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The bus event a review flow starts from (platform-api catalog: arion.start_review_received). */
export const REVIEW_RECEIVED_EVENT = 'arion.review.received';

/**
 * Flow engine phase 3: a new review is put on the bus when the intake writes
 * its row (one row per review, ever). The record is that row (record review =
 * arion.gbp_reply_draft.draft_id), which holds the stars and the words; the
 * Reviews role flow it starts writes the reply into it. A bus write that
 * fails is logged with the row's id and the Google review id, and the row
 * stays 'new': the next intake's re-ring (reRingWaiting) puts it on the bus
 * again once it is RERING_AFTER_MINUTES old and still has no live flow run.
 * @returns {Promise<string|null>} the event id, or null when it was not written
 */
export async function reviewReceived(fireEvent, pool, { tenantId, siteId, draftId, review, stars }) {
  if (!DRAFT_GUID_RE.test(String(draftId || ''))) return null;
  try {
    return await fireEvent(pool, {
      tenantId,
      eventType: REVIEW_RECEIVED_EVENT,
      eventRefId: String(draftId),
      payload: {
        record_type: 'review', record_id: String(draftId), site_id: siteId ? String(siteId) : null,
        review_id: String(review?.reviewId || ''), stars: Number.isFinite(stars) ? stars : null,
      },
    });
  } catch (err) {
    console.warn(`[review-replies] could not put review ${draftId} (Google review ${review?.reviewId || '?'}) on the bus; the next intake rings it again: ${err.message}`);
    return null;
  }
}

/**
 * The answers that stop for a cause of the whole business, not the review: the
 * plan, the suite ceiling, a spend stop. The answer leaves the row 'new' and
 * notes the cause on it (held_reason, held_words; noteStandingStop), so the
 * re-ring can wait for the cause to clear instead of starting a run that stops
 * again every day.
 */
export const STANDING_STOP_CODES = Object.freeze([
  ANSWER_CODE.NOT_IN_PLAN, ANSWER_CODE.PLAN_HELD, ANSWER_CODE.CEILING, ANSWER_CODE.SPEND, ANSWER_CODE.NO_CREDITS,
]);

/** Note a standing stop on a review still 'new'. Never throws (the next answer notes it again). */
async function noteStandingStop(pool, { tenantId, draftId, code, words }) {
  if (!STANDING_STOP_CODES.includes(code) || !DRAFT_GUID_RE.test(String(draftId || ''))) return;
  try {
    await pool.request()
      .input('id', sql.UniqueIdentifier, String(draftId))
      .input('t', sql.UniqueIdentifier, tenantId)
      .input('reason', sql.NVarChar(40), code)
      .input('words', sql.NVarChar(300), String(words || '').slice(0, 300))
      .query(`UPDATE arion.gbp_reply_draft SET held_reason = @reason, held_words = @words
               WHERE draft_id = @id AND tenant_id = @t AND status = N'new';`);
  } catch (err) {
    console.warn(`[review-replies] could not note why review ${draftId} was not answered (${code}): ${err.message}`);
  }
}

/**
 * Which standing stops noted on these rows still hold now: code -> the
 * sentence, or null once it has cleared. The plan has cleared by the time the
 * re-ring runs (the intake re-checked it for this business first). The ceiling
 * and the spend are asked once each, only when a row carries them; a check
 * that cannot be read counts as cleared (the answer checks everything again).
 */
async function standingStopsNow(pool, tenantId, rows, { ceiling, spend }) {
  const codes = new Set(rows.map((r) => r.held_reason).filter((c) => STANDING_STOP_CODES.includes(c)));
  const out = new Map();
  for (const c of codes) out.set(c, null);
  if (codes.has(ANSWER_CODE.CEILING)) {
    try {
      const suite = await ceiling(pool, tenantId);
      if (suite && suite.allowed === false) out.set(ANSWER_CODE.CEILING, REVIEW_RUN_WORDS.CEILING);
    } catch (err) {
      console.warn(`[review-replies] re-ring for ${tenantId}: the spending limit could not be read (${err.message}); ringing as usual`);
    }
  }
  if (codes.has(ANSWER_CODE.SPEND) || codes.has(ANSWER_CODE.NO_CREDITS)) {
    try {
      const s = await spend(pool, tenantId, REVIEW_REPLY_ACTION);
      const words = s && s.ok === false ? spendStop(s.code) : null;
      if (words) {
        if (codes.has(ANSWER_CODE.SPEND)) out.set(ANSWER_CODE.SPEND, words);
        if (codes.has(ANSWER_CODE.NO_CREDITS)) out.set(ANSWER_CODE.NO_CREDITS, words);
      }
    } catch (err) {
      console.warn(`[review-replies] re-ring for ${tenantId}: the spend could not be checked (${err.message}); ringing as usual`);
    }
  }
  return out;
}

/** The business's 'new' rows older than RERING_AFTER_MINUTES (still waiting for the Reviews role). */
async function staleIntake(pool, tenantId) {
  const r = await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('mins', sql.Int, RERING_AFTER_MINUTES)
    .query(`SELECT TOP (50) draft_id, site_id, gbp_review_id, star_rating, held_reason FROM arion.gbp_reply_draft
             WHERE tenant_id = @t AND status = N'new' AND created_at < DATEADD(MINUTE, -@mins, SYSDATETIMEOFFSET())
             ORDER BY created_at`);
  return r.recordset || [];
}

/**
 * THE RE-RING (see the head): each 'new' row older than RERING_AFTER_MINUTES
 * with no live flow run (never run, or its run ended without answering it) is
 * put on the bus again. Runs that cannot be read ring nothing this time (said
 * in errors). A row whose last answer stopped for the plan, the ceiling or a
 * spend stop (STANDING_STOP_CODES) waits until that cause clears: no new run
 * each day, one log line for the business. Never throws. Returns how many rang.
 */
export async function reRingWaiting(pool, { tenantId, fireEvent = firePlatformEvent, runsFor = recordsWithLiveRuns, errors = [], ceiling = suiteCeilingCheck, spend = spendCheck, log = () => {} }) {
  let rows;
  try {
    rows = await staleIntake(pool, tenantId);
  } catch (err) {
    errors.push(`re-ring ${tenantId}: ${err.message}`);
    return 0;
  }
  if (!rows.length) return 0;
  const runs = await runsFor(tenantId, 'review', rows.map((r) => String(r.draft_id)));
  if (!runs || runs.ok !== true) {
    console.warn(`[review-replies] re-ring for ${tenantId} skipped: ${runs?.error || 'no answer'}`);
    errors.push(`re-ring ${tenantId}: ${runs?.error || 'no answer'}`);
    return 0;
  }
  const waiting = rows.filter((row) => !runs.live.has(String(row.draft_id).toLowerCase()));
  const stops = await standingStopsNow(pool, tenantId, waiting, { ceiling, spend });
  let rang = 0;
  const held = [];
  for (const row of waiting) {
    const why = stops.get(row.held_reason);
    if (why) { held.push(why); continue; }
    const stars = Number(row.star_rating);
    const id = await reviewReceived(fireEvent, pool, {
      tenantId, siteId: row.site_id, draftId: String(row.draft_id),
      review: { reviewId: row.gbp_review_id }, stars: Number.isFinite(stars) ? stars : null,
    });
    if (id) rang += 1;
  }
  if (held.length) log(`business ${tenantId}: ${REVIEW_RUN_WORDS.reRingWaits(held.length, held[0])}`);
  return rang;
}

export default {
  JOB_KEY, MAX_REPLIES_PER_SITE_PER_TICK, POSTING_STALE_MINUTES, REVIEW_RUN_WORDS, ANSWER_CODE,
  decideReply, markReply, claimReply, releaseReply, spendStop, noSiteWords, runReviewReplyTick, reRingWaiting, STANDING_STOP_CODES,
  answerReview, answerReviewRow, loadReviewRow,
};
