// lib/contentAgent/runner.js
//
// The orchestrator — one cycle, end to end.
//
// This is what the iadm-webhooks-prod timer will call (Task 8). It is written as
// a plain async function rather than an Azure Function so the whole cycle is
// testable and runnable by hand; the timer binding is a thin wrapper over it.
//
// AC6 GOVERNS THE SHAPE: "every run — successful, failed, or escalated — is
// logged with cost, tokens, and status." So the run row is INSERTED FIRST, in
// status 'running', before any work happens, and updated on every exit path
// including the throwing ones.
//
// That ordering is deliberate. The platform's recurring bug is an error caught,
// swallowed, and reported as success; the mirror-image bug is a crash that
// leaves no trace at all. A row that exists from t=0 cannot be lost by a
// failure, so "what happened last Tuesday" always has an answer.
//
// ORDER OF GATES, cheapest and most-likely-to-stop-us first:
//   1. cycle cost breaker  — a halted tenant does no work at all (F8)
//   2. topic selection     — may return E1 (skip) or F1 (backlog + alert)
//   3. draft + guardrails  — per unit; escalation withholds, it does not fail
//   4. persist             — every unit, escalated or not
//
// Publication is NOT part of a run. AC8 requires an explicit human approval
// between drafting and scheduling, so the runner stops at 'pending'.

import { saveDraftExtras, extrasOf } from './chatDraft.js';
import { localParts, DEFAULT_TZ } from '../businessTimeZone.js';

/**
 * The topic of a piece the owner asked for in the chat, from their own words:
 * the ask without "write a social post about", cut to a short phrase. PURE.
 */
export function askTopic(ask) {
  const words = String(ask || '').split(/\n/).pop()
    .replace(/^\s*(please\s+)?(can you\s+)?(write|draft|create|make|do)\s+(me\s+)?(a|an|one)?\s*(short\s+)?(social( media)?|facebook|instagram|linkedin|blog)?\s*(post|article|caption)?\s*(about|on|for)?\s*/i, '')
    .replace(/[.!?]+$/, '').replace(/^(our|my)\s+/i, '').trim().split(/\s+/).slice(0, 8).join(' ');
  return words || "the owner's request";
}

/** "2026-10-27 (Tue)" on the business's clock. */
const todayWords = (tz) => { const p = localParts(new Date(), tz || DEFAULT_TZ); return `${p.date} (${p.weekday})`; };
import sql from 'mssql';
import { MODELS } from './config.js';
import { RunCostBreaker, CostCeilingExceeded, checkCycleBudget } from './costBreaker.js';
import { selectTopics, OUTCOME } from './topicSelection.js';
import { draftContentUnit, saveOutput, DraftingError, bodyToSave } from './drafting.js';
import { recordVoicePick } from '../voice/voicePicks.js';
import { recordDraftOrigin, campaignWords } from '../argus/textOrigin.js';
import { loadActiveProfile } from './styleProfile.js';
import { suiteCeilingCheck, markCeilingBreached, VERDICT as CEILING } from '../argus/suiteCeiling.js';
import { loadEscalationMatcher } from '../argus/governanceRules.js';
import { recordResearch, markInProgress } from './keywordCandidates.js';
import { runChecks, RUN_WORDS } from '../jobChecks.js';
import { findProblems, problemFlags } from './publicWords.js';
import { approveOutput, publishOutput, markHeldReason } from './decisions.js';
import { handoffSocial } from './socialHandoff.js';
import { businessTimeZone, nextDayAt } from '../businessTimeZone.js';

/**
 * The Automatic path's doors (§G.7). Injectable so a test can prove which ones
 * were knocked on; the defaults are the same writers a person's click uses.
 */
export const AUTOMATIC_DOORS = Object.freeze({
  approve: approveOutput,
  publish: publishOutput,
  handoff: handoffSocial,
  timeZone: businessTimeZone,
  nextDayAt,
  // When the approval in advance itself fails, the draft stays pending and
  // says THAT is why it waited (never "Send me first" on an Automatic job).
  markHeld: markHeldReason,
});

export const RUN_STATUS = {
  RUNNING: 'running',
  COMPLETED: 'completed',
  FAILED: 'failed',
  ESCALATED: 'escalated',
};

/**
 * What an owner reads about a run that did not do its work: the run row's
 * error_detail (History's failure reason), the per-business result and the
 * alerts. Plain sentences only. The exception, the provider's own text and
 * the reason code go to the server log at warn level, never here.
 */
export const RUN_FAIL_WORDS = Object.freeze({
  allSlotsFailed: (n) => `It tried to write ${n === 1 ? 'a piece' : `${n} pieces`} and couldn't write ${n === 1 ? 'it' : 'any of them'} this time, so nothing new is waiting for you. Try again later.`,
  someSlotsFailed: (failed, attempted) => `${failed} of the ${attempted} pieces it tried couldn't be written this time.`,
  slotFailed: (keyword) => `The piece about "${keyword}" couldn't be written this time, so nothing was queued for it.`,
  stopped: "It stopped part-way through this time, so nothing new was queued. Try again in a minute.",
  costCeiling: 'It stopped itself at its spending limit for one run, so nothing new was queued.',
  rulesUnreadable: 'Your own extra rules could not be read, so only the built-in checks ran this time.',
  trackingFailed: "It couldn't update its list of topics this time; the writing went ahead.",
  renderFailed: (keyword) => `The slides for "${keyword}" couldn't be made this time. The words are waiting for you; make the slides by hand.`,
  held: (keyword) => `The piece about "${keyword}" broke one of the rules it works by, so it was kept back for you to read before anything goes out.`,
  automaticFailed: "An approval in advance didn't go through, so the draft is waiting for you.",
  layerUnread: (which) => ({
    knowledge: "This role's playbook couldn't be read, so it wrote from your business details only.",
    memory: "Its list of what it already wrote couldn't be read, so it may repeat a recent topic.",
    site_posts: "Your website's posts couldn't be read, so it didn't check them or link to them.",
  }[which] || "Part of what it reads couldn't be read this time."),
});

const AGENT_NAME = 'arion.content_agent';
const AGENT_VERSION = 'v0.2';

export async function openRun(pool, { tenantId, siteId = null, triggerSource = 'timer', jobKey = null, playbookVersion = null }) {
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .input('name', sql.NVarChar(128), AGENT_NAME)
    .input('version', sql.NVarChar(40), AGENT_VERSION)
    .input('trigger', sql.NVarChar(40), triggerSource)
    .input('model', sql.NVarChar(128), MODELS.DRAFT)
    .input('jobKey', sql.NVarChar(80), jobKey)
    .input('pbv', sql.Int, playbookVersion)
    .query(`
      INSERT INTO arion.content_agent_run_log
        (tenant_id, site_id, agent_name, agent_version, trigger_source, status, model_version,
         job_key, playbook_version)
      OUTPUT INSERTED.run_id
      VALUES (@tenantId, @siteId, @name, @version, @trigger, 'running', @model, @jobKey, @pbv)`);
  return r.recordset[0].run_id;
}

/**
 * A run that did nothing on purpose (the job's steps do not match, a check it
 * cannot run, the Brief unreadable or missing an answer): one row, opened and
 * closed at once, with the sentence. No spend, no draft.
 */
export async function recordQuietRun(pool, { tenantId, siteId = null, triggerSource = 'timer', jobKey, playbookVersion = null, status, rule, words }) {
  const runId = await openRun(pool, { tenantId, siteId, triggerSource, jobKey, playbookVersion });
  await closeRun(pool, runId, {
    status, breaker: null,
    flags: [{ rule, detail: words }],
    errorDetail: status === RUN_STATUS.FAILED ? words : null,
  });
  return runId;
}

export async function closeRun(pool, runId, { status, breaker, flags = [], errorDetail = null, tokensIn = 0, tokensOut = 0 }) {
  await pool.request()
    .input('runId', sql.UniqueIdentifier, runId)
    .input('status', sql.NVarChar(20), status)
    .input('cost', sql.Decimal(10, 6), breaker ? Number(breaker.spentUsd.toFixed(6)) : 0)
    .input('tin', sql.Int, tokensIn)
    .input('tout', sql.Int, tokensOut)
    // Always an array, never null, on a finished run — "no flags" and "flags
    // were never evaluated" must not look identical in the log.
    .input('flags', sql.NVarChar(sql.MAX), JSON.stringify(flags || []))
    .input('err', sql.NVarChar(sql.MAX), errorDetail)
    .query(`
      UPDATE arion.content_agent_run_log
         SET status = @status, completed_at = SYSDATETIMEOFFSET(),
             cost_usd = @cost, tokens_in = @tin, tokens_out = @tout,
             decision_rule_flags_json = @flags, error_detail = @err
       WHERE run_id = @runId`);
}

/**
 * The founder's own governance rules, applied to one drafted unit. A hit
 * escalates it exactly the way the built-in guardrails do: one status
 * ('escalated', set by saveOutput from guardrails.escalate), one queue, the
 * governance flags kept. Without escalate: true a founder-rule hold was saved
 * 'pending' with its flags dropped, read "Send me first" and could be approved
 * as written (AC2).
 */
export function applyGovernanceHits(unit, govHits) {
  if (!govHits?.escalate) return unit;
  unit.escalated = true;
  unit.guardrails = {
    ...(unit.guardrails || {}),
    verdict: 'escalate',
    escalate: true,
    flags: [
      ...((unit.guardrails && unit.guardrails.flags) || []),
      ...(govHits.hits || []).map((h) => ({
        rule: `governance:${h.name}`, rule_id: h.rule_id,
        evidence: h.matched, pattern: h.pattern,
      })),
    ],
  };
  return unit;
}

/**
 * The publish guardrails (lib/team/guardrails.js checkContent, the rules
 * Approve runs) on one drafted unit. A hit escalates it with a
 * 'guardrail:<rule>' flag whose detail is the sentence Needs you shows.
 * No brief read (null) = not run: Approve reads the brief itself.
 */
export function applyPublishGuard(unit, brief, contentType = null) {
  if (!unit?.draft || !brief) return unit;
  // What is READ is what is published: a social post's captions (and a reel's screens), never its
  // working body text (8 Dec 2026). A blog post is its title, summary and body, as before. The hold
  // names the sentence and the rule in plain words.
  const problems = findProblems(unit.draft, { contentType: contentType || unit.draft.content_type || 'blog_post', brief });
  if (!problems.length) return unit;
  unit.escalated = true;
  unit.guardrails = {
    ...(unit.guardrails || {}),
    verdict: 'escalate',
    escalate: true,
    flags: [...((unit.guardrails && unit.guardrails.flags) || []), ...problemFlags(problems)],
  };
  return unit;
}

/**
 * Does this freshly saved unit go out without waiting (§G.7)? Only when the
 * job is Automatic with a recorded approver (`automaticBy`), the unit is not
 * held by any check or escalation, and it passed quality.
 */
export function goesOutInAdvance(unit, automaticBy, { plan = null } = {}) {
  // "Automatic, except what the Playbook says I always approve" (Brandon, 27
  // Oct 2026): a piece the Playbook sends to the owner never goes out by itself.
  if (ownerReviews(unit, plan)) return false;
  return !!automaticBy && !!unit && !unit.escalated && unit.guardrails?.verdict === 'pass';
}

/**
 * Is this a piece the owner always approves (27 Oct 2026)? The draft says so
 * from the role's Playbook (owner_review, lib/contentAgent/drafting.js), or it
 * is a planned piece that needs the owner's own answers (content_plan_item.
 * owner_input). PURE.
 */
export function ownerReviews(unit, plan = null) {
  return unit?.draft?.owner_review === true || plan?.ownerInput === true;
}

/**
 * Approve one unit in advance and send it out: a blog post onto the website,
 * a social post to the scheduler tomorrow at `postTime` on the business's
 * clock. Never reports out what did not go out: every failure comes back as
 * an alert and a flag, and the item stays in Needs you.
 * @returns {Promise<{ approved: boolean, alerts: object[], flags: object[] }>}
 */
export async function sendInAdvance(pool, { tenantId, outputId, contentType, automaticBy, postTime = '10:00', doors = AUTOMATIC_DOORS }) {
  const alerts = [];
  const flags = [];
  let approved = false;
  try {
    await doors.approve(pool, { tenantId, outputId, actor: automaticBy, inAdvance: true });
    approved = true;
    if (contentType === 'blog_post') {
      const pub = await doors.publish(pool, { tenantId, outputId, status: 'publish', inAdvance: true });
      if (!pub?.ok) {
        alerts.push({ ...(pub?.alert || { failure_mode: 'F5', code: 'publish_failed', message: 'The approved post could not be put on the website.' }) });
        flags.push({ rule: 'automatic_publish_failed', output_id: outputId, detail: pub?.alert?.message || null });
      }
    } else if (contentType === 'social_post' || contentType === 'social_reel') {
      const tz = await doors.timeZone(pool, tenantId);
      const when = doors.nextDayAt(tz, postTime);
      const sent = await doors.handoff(pool, { tenantId, outputId, scheduledFor: when, approvedBy: automaticBy, inAdvance: true });
      if (!sent?.ok) {
        alerts.push({ failure_mode: 'F5', code: 'social_handoff_failed', message: sent?.words || 'The approved post did not reach the social scheduler.' });
        flags.push({ rule: 'automatic_handoff_failed', output_id: outputId, detail: sent?.words || null });
      }
    }
  } catch (err) {
    // The guardrail library refused the approval in advance (lib/team/
    // guardrails.js): nothing went out, and the draft waits for the owner with
    // the library's reason. It is not a failure of the run.
    const guarded = err?.code === 'GUARDRAIL' || err?.code === 'BRIEF_UNREADABLE';
    if (guarded) {
      flags.push({ rule: 'guardrail_held', output_id: outputId, detail: err.message });
    } else {
      console.warn(`[content-agent] ${outputId}: rule=automatic_failed detail=${err?.name}: ${err?.message}`);
      alerts.push({ failure_mode: 'F2', code: 'automatic_failed', message: RUN_FAIL_WORDS.automaticFailed });
      flags.push({ rule: 'automatic_failed', output_id: outputId, detail: err.message });
    }
    if (!approved && typeof doors.markHeld === 'function') {
      await doors.markHeld(pool, { tenantId, outputId, reason: guarded ? 'guardrail' : 'automatic_failed' })
        .catch((e) => console.error(`[content-agent] could not record why ${outputId} waited: ${e.message}`));
    }
  }
  return { approved, alerts, flags };
}

/**
 * Why a freshly saved, not-held draft waits (null when it goes out in advance):
 * it did not pass quality, or the job's mode / last step asked for a person.
 */
export function pendingReason(unit, { automaticBy = null, holdReason = 'send_me_first', plan = null } = {}) {
  if (!unit || unit.escalated) return null;
  if (unit.guardrails?.verdict !== 'pass') return 'quality';
  // Automatic, but the Playbook says the owner approves this kind first.
  // Ask me first keeps its own reason (unchanged).
  if (automaticBy) return ownerReviews(unit, plan) ? 'playbook_review' : null;
  return HOLD_REASONS.includes(holdReason) ? holdReason : 'send_me_first';
}

/**
 * The reasons a not-held draft may wait for (held_reason): the job's last
 * step, its mode, or a role set to Automatic that may not go out by itself
 * (lib/team/agentGate.js: not switched on, below Business, plan unconfirmed).
 */
export const HOLD_REASONS = Object.freeze(['always_asks', 'send_me_first',
  'agent_not_bought', 'automatic_needs_business', 'plan_unconfirmed', 'guardrail', 'playbook_review']);

/**
 * Run one content cycle for one tenant.
 *
 * Never throws for an expected condition — E1, F1, F8 and provider failures all
 * resolve to a recorded run plus a structured result. It throws only if the run
 * log itself cannot be written, because at that point nothing can be trusted.
 *
 * @returns {Promise<{runId, status, outcome, drafted, escalated, alerts, costUsd}>}
 */
export async function runCycle({
  pool, tenantId, siteId = null, slots = 1, triggerSource = 'timer',
  research, authorityStage, brandVoice = null, contentType = 'blog_post',
  protectedClientNames = [], approvedClientNames = [], competitorNames = [],
  shippedFeatures = [], userId = null,
  // Provider awareness (2026-08-24): SEO tools are optional inputs. The
  // capabilities object gates which qualification rules apply; healthCheck is
  // true only for SE Ranking, whose failures hide inside empty arrays — local
  // sources (RankMath/none) throw real errors instead.
  capabilities, sourceLabel, upsell = null, healthCheck = true,
  // Carousel rendering (Task 5) — injectable so tests never need chromium.
  // null = rendering not attempted (blog-only cycles).
  render = null,
  // Provider stand-in, in the same spirit as `render` and `research`: null in
  // every real run, so drafting.js uses callClaude and the default cannot
  // drift. It exists so a dev exercise can drive the REAL pipeline against the
  // REAL database - meter, breaker, guardrails, persistence - with no network
  // call and no money. Never set in production.
  callImpl = null,
  // ── The job (ARGUS employees phase 1, §D.7, §E.4, §G.7). Supplied by the
  // tick from the job's switch, its pinned playbook and the saved Brief.
  jobKey = null, playbookVersion = null,
  checkNames = [], checkCtx = {}, briefCited = null, brief = null,
  // 'automatic' only when the job is Automatic AND the playbook's last step
  // holds 'by_mode' AND somebody is on record as having chosen it.
  automaticBy = null, postTime = '10:00', doors = AUTOMATIC_DOORS,
  // Why a draft waits when it is not Automatic: 'send_me_first' (the mode) or
  // 'always_asks' (the pinned last step holds 'always').
  holdReason = 'send_me_first',
  // The owner's own words when Ask ARGUS asked for this piece (the role's
  // brief); null for the weekly run. Goes into the drafting prompt only.
  ownerAsk = null,
  // The ARGUS AI project the owner asked from (lib/contentAgent/drafting.js projectLines); null otherwise.
  project = null,
  // The role's layers (lib/contentPlan/layers.js): playbook, learnings,
  // profile, already covered, the website's posts. null = the prompt the
  // weekly run always had.
  layers = null,
  // A piece from the month plan (lib/contentPlan/writer.js): the plan chose
  // the keyword, so topic selection is skipped and exactly this topic is
  // drafted; the draft is linked to the plan item (plan_item_id).
  plannedTopic = null, planItemId = null, plan = null,
  // The business's saved Brief as read (lib/teamSeam.js briefFor), for the
  // publish guardrails Approve runs (lib/team/guardrails.js). null = not run.
  publishBrief = null,
}) {
  // Gate 0 — the OUTER ring: argus.governance_cost_config, the ONE ceiling home,
  // and it now HALTS. Its verdict was report-only until ARGUS pack 1, so
  // 'breached' stopped nothing anywhere. A ceiling it cannot read is a named
  // verdict, not a silent pass — lib/argus/suiteCeiling.js says why.
  const suite = await suiteCeilingCheck(pool, tenantId);
  if (!suite.allowed) {
    await markCeilingBreached(pool, tenantId, suite.message).catch(() => {});
    return {
      runId: null,
      status: 'halted',
      outcome: 'suite_cost_ceiling',
      drafted: 0,
      escalated: 0,
      costUsd: 0,
      alerts: [{ failure_mode: 'F8', code: suite.verdict, message: suite.message }],
    };
  }

  // Gate 1 — the INNER ring: this agent's own cycle budget, per tenant when the
  // founder has set a number, otherwise this agent's built-in default. The
  // hard-coded constant is now the FALLBACK, not the mechanism.
  const budget = await checkCycleBudget(pool, tenantId,
    suite.perAgentCeilingUsd != null ? { maxUsdPerCycle: suite.perAgentCeilingUsd } : {});
  if (!budget.allowed) {
    return {
      runId: null,
      status: 'halted',
      outcome: 'cost_ceiling',
      drafted: 0,
      escalated: 0,
      costUsd: budget.spentUsd,
      alerts: [{ failure_mode: 'F8', code: budget.verdict, message: budget.message }],
    };
  }

  const runId = await openRun(pool, { tenantId, siteId, triggerSource, jobKey, playbookVersion });
  const breaker = new RunCostBreaker();
  let approvedInAdvance = 0;
  const alerts = [];
  const flags = [];
  let drafted = 0;
  const outputIds = [];
  let escalatedCount = 0;
  let attempted = 0;
  let slotsFailed = 0;
  const failReasons = [];
  // Every ceiling verdict that is not "ok" is on the record: "we could not check
  // the ceiling" reading as "the ceiling was fine" is the recurring
  // catch-swallow-report-success shape on this platform.
  if (suite.verdict !== CEILING.OK) {
    flags.push({ rule: `suite_ceiling_${suite.verdict}`, detail: suite.message });
    if (suite.verdict === CEILING.WARN || suite.verdict === CEILING.UNREADABLE) {
      alerts.push({ failure_mode: 'F8', code: suite.verdict, message: suite.message });
    }
  }

  try {
    // The SHARED rule library, consulted for real. A rule Brandon writes and
    // activates on the Governance layer now changes what this agent produces — in
    // ADDITION to this agent's own 335 lines of guardrails, never instead of them.
    const governance = await loadEscalationMatcher(pool, tenantId, 'arion_content');
    if (governance.unavailable) {
      console.warn(`[content-agent] run ${runId} ${jobKey || contentType}: rule=governance_rules_unavailable detail=${governance.unavailable}`);
      flags.push({ rule: 'governance_rules_unavailable', detail: RUN_FAIL_WORDS.rulesUnreadable });
      alerts.push({
        failure_mode: 'F3', code: 'governance_rules_unavailable',
        message: RUN_FAIL_WORDS.rulesUnreadable,
      });
    }

    // Gate 2 — topics. A planned piece brings its own (the owner approved it).
    const topics = plannedTopic ? {
      outcome: 'planned', selected: [{ ...plannedTopic, from_backlog: false }], rejected: [],
    } : await selectTopics({
      pool, tenantId, slots, research, authorityStage,
      ...(capabilities ? { capabilities } : {}),
      ...(sourceLabel ? { sourceLabel } : {}),
      upsell, healthCheck,
    });
    if (topics.alert) alerts.push(topics.alert);
    // The owner asked for this piece in the chat: it is written from their own
    // words even when the keyword research found nothing that qualifies (27 Oct
    // 2026: "Write a social post about our spring clean-up season" answered
    // "ARION had nothing to write this time" because no researched keyword passed).
    if (ownerAsk && !(topics.selected || []).length) {
      topics.outcome = 'owner_ask';
      topics.selected = [{ keyword: askTopic(ownerAsk), intent: null, rationale: 'The owner asked for this piece in the chat.', from_backlog: false }];
    }

    // PERSIST THE RESEARCH. Nothing wrote arion.content_keyword_candidate before
    // ARGUS pack 1, so every result was used once and thrown away, the F1/F6
    // backlog only ever held hand-typed rows, and E4's staleness re-pull had
    // nothing to read. Best-effort by contract: a tracker write must never cost
    // the cycle that produced the research, and the counts land on the run.
    try {
      const seen = [...(topics.selected || []), ...(topics.rejected || [])]
        .map((t) => ({
          keyword: t.keyword,
          volume: t.volume ?? t.search_volume,
          kd: t.kd ?? t.keyword_difficulty,
          intent: t.intent,
        }))
        .filter((t) => t.keyword);
      if (seen.length && !plannedTopic) {
        const kept = await recordResearch({
          pool, tenantId, siteId, rows: seen,
          source: capabilities?.provider || sourceLabel || 'agent',
        });
        flags.push({ rule: 'keywords_tracked', detail: `${kept.written} keyword(s) recorded, ${kept.skipped} skipped` });
      }
      if ((topics.selected || []).length) {
        await markInProgress({ pool, tenantId, keywords: topics.selected.map((t) => t.keyword) });
      }
    } catch (err) {
      console.warn(`[content-agent] run ${runId} ${jobKey || contentType}: rule=keyword_tracking_failed detail=${err.message}`);
      flags.push({ rule: 'keyword_tracking_failed', detail: RUN_FAIL_WORDS.trackingFailed });
    }

    if (topics.outcome === OUTCOME.NO_QUALIFYING_TOPIC) {
      // E1 — this is the agent working correctly, so the run COMPLETED.
      // Marking it failed would train Brandon to ignore failures.
      await closeRun(pool, runId, {
        status: RUN_STATUS.COMPLETED, breaker,
        flags: [{ rule: 'no_qualifying_topic', detail: `${topics.rejected.length} candidate(s) rejected` }],
      });
      return {
        runId, status: RUN_STATUS.COMPLETED, outcome: OUTCOME.NO_QUALIFYING_TOPIC,
        drafted: 0, escalated: 0, costUsd: breaker.spentUsd, alerts, rejected: topics.rejected,
      };
    }

    const styleProfile = await loadActiveProfile(pool, tenantId);

    // Gate 3 — draft each selected topic. Every attempt is counted, and so is
    // every failed one: a run whose every attempt failed is a FAILED run, never
    // "there was nothing to do" (dev walk S12, 2026-10-08).
    for (const topic of topics.selected) {
      let unit;
      attempted += 1;
      try {
        unit = await draftContentUnit({
          pool, tenantId, userId, topic, styleProfile, contentType, brandVoice,
          shippedFeatures, protectedClientNames, approvedClientNames, competitorNames, breaker,
          ...(callImpl ? { callImpl } : {}),
          brief,
          ownerAsk,
          project,
          // The owner may say when it goes out ("for Friday at 9"): the draft reads it against today. Every draft gets
          // today and its season (D-ASK-IDA-SEASON-TOPIC-1210: a December piece with no plan day was written for spring).
          today: todayWords(layers?.timeZone),
          layers,
          plan,
          // The same checks Approve runs, on the draft BEFORE it is saved: what a rewrite can fix is fixed once.
          selfCheck: { publishBrief, checkNames, checkCtx },
        });
      } catch (err) {
        if (err instanceof CostCeilingExceeded) throw err;   // stop the whole run
        if (err instanceof DraftingError) {
          // One unit failed. Record it and carry on with the others — a single
          // bad keyword must not cost the whole cycle. Nothing is queued for it.
          // The provider's own text goes to the log, never to the owner.
          slotsFailed += 1;
          failReasons.push(err.code || 'drafting_failed');
          console.warn(`[content-agent] run ${runId} ${jobKey || contentType}: rule=slot_skipped reason=${err.code} keyword="${topic.keyword}" detail=${err.message}${err.detail ? ` | ${err.detail}` : ''}`);
          alerts.push({
            failure_mode: err.code === 'keyword_placement' ? 'F4' : 'F2',
            code: err.code,
            message: RUN_FAIL_WORDS.slotFailed(topic.keyword),
          });
          flags.push({ rule: 'slot_skipped', keyword: topic.keyword, detail: err.code });
          continue;
        }
        throw err;
      }

      // The founder's own rules, applied to what this draft actually says. A hit
      // escalates the unit exactly the way the built-in guardrails do — one
      // status, one queue, one "read this one carefully" — so the reviewer never
      // has to learn two kinds of held draft.
      const govHits = governance.match(
        `${unit.draft?.title || ''}\n${unit.draft?.meta_description || ''}\n${unit.draft?.body_markdown || unit.draft?.body || ''}`,
      );
      applyGovernanceHits(unit, govHits);

      // The job's named checks (§D.2), on everything the draft says. The tick
      // has already refused a check name this file cannot run, so `ok` is
      // true here; a fired check holds the draft exactly like an escalation.
      if (checkNames.length) {
        const known = runChecks('', checkNames, checkCtx);
        if (!known.ok) throw Object.assign(new Error(RUN_WORDS.unknownCheck(known.unknown[0])), { code: 'unknown_check' });
        // On the words the draft publishes (a social post's captions, not its working body), the sentence named.
        const problems = findProblems(unit.draft, { contentType, checkNames, checkCtx });
        if (problems.length) {
          unit.escalated = true;
          unit.guardrails = {
            ...(unit.guardrails || {}),
            verdict: 'escalate',
            escalate: true,
            flags: [...((unit.guardrails && unit.guardrails.flags) || []), ...problemFlags(problems)],
          };
        }
      }

      // The rules Approve runs before anything goes out (decisions.js
      // approveOutput -> guardBeforePublish), on the same words, now: a draft
      // they would refuse waits as "Change the words, then approve" with the
      // phrase named, never as a plain draft whose Approve is then refused
      // (D-ARION-BLOG-APPROVE-WORD-CHECK, 31 Oct 2026).
      applyPublishGuard(unit, publishBrief, contentType);

      const outputId = await saveOutput(pool, {
        runId, tenantId, siteId, contentType, topic,
        draft: unit.draft, guardrails: unit.guardrails,
        styleProfileId: styleProfile?.styleId || null,
        jobKey, briefCited,
        heldReason: pendingReason(unit, { automaticBy, holdReason, plan }),
        checkNames: checkNames.length ? checkNames : null,
        planItemId,
      });
      // What it was written and drawn in (IDA voice phase 2, ARION migration 187): the card's "Trying something new"
      // and what the owner's decision teaches. Never throws.
      await recordVoicePick(pool, { tenantId, outputId, pick: unit.voicePick });
      // Who wrote it (LUMEN migration 342): the draft's words, as the model wrote them, beside the model that
      // wrote them. Never throws, and does nothing until the table is on the database.
      await recordDraftOrigin(pool, {
        tenantId, kind: `agent_${contentType}`, provider: 'anthropic', model: MODELS.DRAFT, callId: unit.audit?.call_id,
        text: campaignWords(unit.draft?.title, bodyToSave(contentType, unit.draft?.body_markdown)),
        refTable: 'arion.content_agent_output', refId: outputId,
      });
      drafted += 1;
      outputIds.push(String(outputId));
      // The agent's questions for the owner, when it goes out (the owner said),
      // and the website category and tags (lib/contentAgent/chatDraft.js).
      await saveDraftExtras(pool, {
        tenantId, outputId,
        extras: extrasOf(unit.draft, { timeZone: layers?.timeZone || DEFAULT_TZ, contentType }),
      });

      // ── Automatic (§G.7): approved in advance, then out. Only a unit that is
      // not held and passed quality; never an escalated one. A failure here is
      // RECORDED (flag + alert) and the item stays in Needs you; it is never
      // reported as having gone out.
      if (goesOutInAdvance(unit, automaticBy, { plan })) {
        const sent = await sendInAdvance(pool, { tenantId, outputId, contentType, automaticBy, postTime, doors });
        if (sent.approved) approvedInAdvance += 1;
        alerts.push(...sent.alerts);
        flags.push(...sent.flags);
      }

      // Task 5 — render carousel slides for social units. BEST-EFFORT: a
      // failed render is F7 (flag for manual rendering), never a failed run.
      // A missing image is a visible gap in the queue; a failed run is a
      // missing week.
      if (render && contentType === 'social_carousel' && !unit.escalated) {
        try {
          const rendered = await render({
            tenantId, outputId, draft: unit.draft,
            tokens: styleProfile?.brandTokens || {},
          });
          if (rendered?.assetPaths?.length) {
            await pool.request()
              .input('tenantId', sql.UniqueIdentifier, tenantId)
              .input('id', sql.UniqueIdentifier, outputId)
              .input('uri', sql.NVarChar(1000), rendered.assetPaths.join(','))
              .query('UPDATE arion.content_agent_output SET asset_uri = @uri WHERE tenant_id = @tenantId AND output_id = @id');
          }
        } catch (err) {
          // The renderer's own text goes to the log, never to the owner.
          console.warn(`[content-agent] run ${runId} ${jobKey || contentType}: rule=render_failed reason=${err?.code || 'render_failed'} keyword="${topic.keyword}" detail=${err?.name}: ${err?.message}`);
          alerts.push({
            failure_mode: 'F7',
            code: err.code || 'render_failed',
            message: RUN_FAIL_WORDS.renderFailed(topic.keyword),
          });
          flags.push({ rule: 'render_manual_fallback', keyword: topic.keyword, output_id: outputId });
        }
      }

      if (unit.escalated) {
        escalatedCount += 1;
        flags.push(...unit.guardrails.flags.map((f) => ({ ...f, output_id: outputId })));
        // Scope 30.2 — escalation notifies immediately, not batched. The rule
        // codes go to the log; the owner reads a plain sentence.
        console.warn(`[content-agent] run ${runId} ${jobKey || contentType}: rule=escalated keyword="${topic.keyword}" rules=${unit.guardrails.flags.map((f) => f.rule).join(',')}`);
        alerts.push({
          failure_mode: 'F3',
          code: 'escalation',
          immediate: true,
          message: RUN_FAIL_WORDS.held(topic.keyword),
        });
      }
    }

    // Every attempt failed: the run FAILED, in a plain sentence, and the log
    // says so at warn with the rule and the reason codes.
    if (attempted > 0 && slotsFailed === attempted) {
      const words = RUN_FAIL_WORDS.allSlotsFailed(attempted);
      console.warn(`[content-agent] run ${runId} ${jobKey || contentType}: rule=all_slots_failed status=failed attempted=${attempted} failed=${slotsFailed} reasons=${failReasons.join(',')}`);
      await closeRun(pool, runId, { status: RUN_STATUS.FAILED, breaker, flags, errorDetail: words });
      return {
        runId, status: RUN_STATUS.FAILED, outcome: 'failed', drafted: 0, escalated: 0,
        attempted, failed: slotsFailed, approvedInAdvance: 0, costUsd: breaker.spentUsd, alerts,
      };
    }

    const status = escalatedCount > 0 ? RUN_STATUS.ESCALATED : RUN_STATUS.COMPLETED;
    if (approvedInAdvance) flags.push({ rule: 'approved_in_advance', detail: `${approvedInAdvance} approved in advance` });
    // A layer that could not be read is on the record (the run went ahead without it).
    for (const u of layers?.unread || []) flags.push({ rule: `layer_unread_${u}`, detail: RUN_FAIL_WORDS.layerUnread(u) });
    await closeRun(pool, runId, { status, breaker, flags });
    return {
      runId, status, outcome: topics.outcome, drafted, escalated: escalatedCount, outputIds,
      attempted, failed: slotsFailed,
      ...(slotsFailed > 0 ? { words: RUN_FAIL_WORDS.someSlotsFailed(slotsFailed, attempted) } : {}),
      approvedInAdvance, costUsd: breaker.spentUsd, alerts,
    };
  } catch (err) {
    const isCost = err instanceof CostCeilingExceeded;
    // The owner reads a plain sentence; the exception (driver text, a table
    // name, a provider's message) goes to the log. A check this job can't run
    // is already the plain RUN_WORDS.unknownCheck sentence, so it is kept.
    const words = isCost ? RUN_FAIL_WORDS.costCeiling
      : (err?.code === 'unknown_check' ? err.message : RUN_FAIL_WORDS.stopped);
    console.warn(`[content-agent] run ${runId} ${jobKey || contentType}: rule=run_failed status=failed reason=${err?.code || err?.name || 'error'} attempted=${attempted} failed=${slotsFailed} detail=${err?.name}: ${err?.message}${err?.detail ? ` | ${err.detail}` : ''}`);
    await closeRun(pool, runId, {
      status: RUN_STATUS.FAILED, breaker, flags,
      errorDetail: words,
    }).catch(() => { /* the run row is best-effort at this point; do not mask the original error */ });

    alerts.push({
      failure_mode: isCost ? 'F8' : 'F2',
      code: isCost ? 'cost_ceiling' : (err.code || 'run_failed'),
      message: isCost
        ? `Run halted on the per-run cost ceiling after $${breaker.spentUsd.toFixed(4)}. Nothing was queued.`
        : words,
    });

    return {
      runId, status: RUN_STATUS.FAILED, outcome: 'failed',
      drafted, escalated: escalatedCount, outputIds, attempted, failed: slotsFailed, costUsd: breaker.spentUsd, alerts,
    };
  }
}

export default { RUN_STATUS, RUN_FAIL_WORDS, runCycle, openRun, closeRun, recordQuietRun, AUTOMATIC_DOORS, goesOutInAdvance, ownerReviews, sendInAdvance, pendingReason, applyGovernanceHits };
