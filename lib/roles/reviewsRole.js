// lib/roles/reviewsRole.js - ARION's Reviews (arion.reviews) as a role run
// (lib/roles/runRole.js): the reply to ONE Google review.
//
// The flow starts when a Google review comes in (platform-api
// arion.start_review_received; the intake, lib/gbpReplyRunner.js
// runReviewReplyTick, only fetches the review and puts it on the bus with its
// row, status 'new'). The flow's record is that row (record review =
// arion.gbp_reply_draft.draft_id).
//
// Writing and deciding: lib/gbpReplyRunner.js answerReview for that one row:
// the plan's arion_business_reviews key, the suite ceiling, the playbook, the
// Brief, the drafting (metered as arion / arion.reviews), the checks, then the
// decision this flow's decision step controls: Ask me first (the flow's
// config.mode, or the role's own mode) holds the reply in Needs you; Automatic
// posts it at or above the owner's star line when the plan's automatic_allowed
// says so, after the guardrail library; 3 stars or fewer always waits.
//
// Going out after the owner: the review replies' own "Post this reply"
// (routes/arion/reviewReplies.js) posts it (the guardrail library runs there
// too) and tells the waiting flow; this run then reads it as published.
//
// The replies' decisions are read from arion.gbp_reply_draft:
//   held, failed, posting -> waiting      posted -> published
//   skipped, stood_down (or gone) -> said no
import sql from 'mssql';

export const ROLE_KEY = 'arion.reviews';

export const WORDS = Object.freeze({
  unreadable: "We couldn't check whether ARION's Reviews role is switched on, so no reviews were answered. It will be tried again.",
  off: "ARION's Reviews role is switched off (ARGUS -> Agents -> ARION), so no reviews were answered.",
  broke: 'The review reply stopped part-way. It will be tried again.',
  nothing: 'There were no new reviews to answer.',
  noReview: 'This step answers one Google review, and this flow did not start from one, so nothing was written.',
  out: (n) => (n === 1 ? 'ARION posted the reply on Google.' : `ARION posted ${n} replies on Google.`),
});

/** A reply draft's decision. PURE. */
export function stateOf(row) {
  if (!row) return { state: 'rejected', result: { gone: true } };
  const s = String(row.status || '');
  // 'new': the review came in and its reply is not written yet (an answer that
  // stopped part-way); it waits, it is never read as the owner's no.
  if (s === 'new') return { state: 'pending', reason: 'writing', words: null, result: { status: s } };
  if (s === 'held' || s === 'failed' || s === 'posting') return { state: 'pending', reason: row.held_reason || null, words: row.held_words || null, result: { status: s } };
  if (s === 'posted') return { state: 'published', result: { stars: row.star_rating ?? null, status: s } };
  return { state: 'rejected', result: { status: s } };
}

/**
 * The answer's result for the role run -> the drafts / nothing / a refusal. PURE.
 * @param {object} out  lib/gbpReplyRunner.js answerReview's answer
 */
export function draftedFrom(out) {
  if (!out) return { fail: { error: 'reviews_failed', message: WORDS.broke, retry: true } };
  if (out.ok === true) return { refs: [String(out.draftId)] };
  switch (out.code) {
    case 'insufficient_credits': return { outOfCredits: true };
    case 'plan_held': return { unconfirmed: out.words };
    case 'job_state_unreadable': return { fail: { error: out.code, message: WORDS.unreadable, retry: true } };
    case 'brief_unreadable':
    case 'draft_failed': return { fail: { error: out.code, message: out.words || WORDS.broke, retry: true } };
    case 'steps_mismatch': return { fail: { error: out.code, message: out.words || WORDS.broke, retry: false } };
    default: return { nothing: out.words || WORDS.nothing };   // not in the plan, the ceiling, spend stopped, gone, off
  }
}

export function makeReviewsRunner(over = {}) {
  return {
    roleKey: ROLE_KEY,
    agentKey: 'arion',
    outcomeWord: 'published',
    words: { out: WORDS.out, nothing: WORDS.nothing },

    async job(ctx) {
      const jobsOn = ctx.deps.jobsOn || over.jobsOn || (await import('../teamSeam.js')).jobsOn;
      const read = await jobsOn([ROLE_KEY], { tenantId: ctx.tenantId });
      if (!read || read.ok !== true || !(read.on instanceof Map)) return { ok: false, answer: { ok: false, error: 'job_state_unreadable', message: WORDS.unreadable, retry: true } };
      const state = read.on.get(String(ctx.tenantId).toUpperCase())?.get(ROLE_KEY) || null;
      if (!state) return { ok: false, off: true, words: WORDS.off };
      // The flow's decision step controls posting: Ask me first there is Ask
      // me first here, whatever the role's own mode.
      return { ok: true, state: ctx.flowMode === 'review' ? { ...state, mode: 'review' } : state };
    },

    async draft(ctx) {
      if (!ctx.record || ctx.record.type !== 'review' || !/^[0-9a-f-]{36}$/i.test(String(ctx.record.id))) return { nothing: WORDS.noReview };
      const answer = over.answerReview || ctx.deps.answerReview || (await import('../gbpReplyRunner.js')).answerReview;
      const out = await answer(ctx.pool, { tenantId: ctx.tenantId, draftId: ctx.record.id, js: ctx.job.state, triggerSource: 'flow' }, {
        ...(ctx.deps.getEntitlements ? { getEntitlements: ctx.deps.getEntitlements } : {}),
        ...(ctx.deps.briefFor ? { briefFor: ctx.deps.briefFor } : {}),
        ...(ctx.deps.reviewDeps || {}),
        log: (m) => console.log(`[role-run] review reply ${ctx.tenantId}: ${m}`),
      });
      return draftedFrom(out);
    },

    async states(ctx, refs) {
      const ids = refs.filter((x) => /^[0-9a-f-]{36}$/i.test(String(x)));
      if (!ids.length) return refs.map((ref) => ({ ref, ...stateOf(null) }));
      const req = ctx.pool.request().input('t', sql.UniqueIdentifier, ctx.tenantId);
      ids.forEach((id, i) => req.input(`d${i}`, sql.UniqueIdentifier, id));
      const r = await req.query(`SELECT draft_id, status, held_reason, held_words, star_rating
                                   FROM arion.gbp_reply_draft
                                  WHERE tenant_id = @t AND draft_id IN (${ids.map((_, i) => `@d${i}`).join(', ')})`);
      const byId = new Map((r.recordset || []).map((row) => [String(row.draft_id).toLowerCase(), row]));
      return refs.map((ref) => ({ ref, ...stateOf(byId.get(String(ref).toLowerCase())) }));
    },

    // A reply is posted by the owner's "Post this reply" or by the answer in
    // Automatic, never from here: nothing is left "approved, not out".
    async publish() { return { ok: true }; },
  };
}

export default { ROLE_KEY, WORDS, stateOf, draftedFrom, makeReviewsRunner };
