// lib/roles/reviewsRole.js - ARION's Reviews (arion.reviews) as a role run
// (lib/roles/runRole.js): the reply to a Google review.
//
// Writing: lib/gbpReplyRunner.js runReviewReplyTick for THIS business (the
// same path as "Run it now"): the plan's arion_business_reviews key, the
// suite ceiling, the Brief, the drafting (metered as arion / arion.reviews),
// the checks. The tick decides itself: 3 stars or fewer always waits; Ask me
// first waits; Automatic posts at or above the owner's star line when the
// plan's automatic_allowed says so, and the guardrail library runs right
// before anything is posted. When the flow says Ask me first (config.mode),
// the role is read as Ask me first for this run whatever its own mode.
//
// Going out after the owner: the review replies' own "Post this reply"
// (routes/arion/reviewReplies.js) posts it (the guardrail library runs there
// too); this run then reads it as published.
//
// The replies' decisions are read from arion.gbp_reply_draft:
//   held, failed, posting -> waiting      posted -> published
//   skipped, stood_down (or gone) -> said no
import sql from 'mssql';

export const ROLE_KEY = 'arion.reviews';

export const WORDS = Object.freeze({
  unreadable: "We couldn't check whether ARION's Reviews role is switched on, so no reviews were answered. It will be tried again.",
  off: "ARION's Reviews role is switched off (ARGUS -> Agents -> ARION), so no reviews were answered.",
  broke: 'The review replies stopped part-way. It will be tried again.',
  nothing: 'There were no new reviews to answer.',
  out: (n) => (n === 1 ? 'ARION posted the reply on Google.' : `ARION posted ${n} replies on Google.`),
});

const same = (a, b) => String(a || '').toUpperCase() === String(b || '').toUpperCase();

/** A reply draft's decision. PURE. */
export function stateOf(row) {
  if (!row) return { state: 'rejected', result: { gone: true } };
  const s = String(row.status || '');
  if (s === 'held' || s === 'failed' || s === 'posting') return { state: 'pending', reason: row.held_reason || null, words: row.held_words || null, result: { status: s } };
  if (s === 'posted') return { state: 'published', result: { stars: row.star_rating ?? null, status: s } };
  return { state: 'rejected', result: { status: s } };
}

/** The review tick's summary for one business -> nothing / a refusal / the run. PURE. */
export function draftedFrom(summary, tenantId) {
  if (!summary) return { fail: { error: 'reviews_failed', message: WORDS.broke, retry: true } };
  if (summary.jobStateUnreadable) return { fail: { error: 'job_state_unreadable', message: WORDS.unreadable, retry: true } };
  const off = (summary.productOff?.skipped || []).find((s) => same(s.tenantId, tenantId));
  if (off) return { nothing: off.note || WORDS.off };
  const run = (summary.runs || []).find((r) => same(r.tenantId, tenantId));
  if (!run) return { nothing: WORDS.off };
  if (run.outcome === 'failed') return { fail: { error: 'reviews_failed', message: run.words || WORDS.broke, retry: true } };
  if (!Number(run.drafted) && summary.skippedInsufficientCredits > 0) return { outOfCredits: true };
  if (run.outcome === 'blocked') return { nothing: run.words || WORDS.off, runId: run.runId || null };
  if (!Number(run.drafted)) return { nothing: WORDS.nothing, runId: run.runId || null };
  return { runId: run.runId };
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
      return { ok: true, state: ctx.flowMode === 'review' ? { ...state, mode: 'review' } : state };
    },

    async draft(ctx) {
      const tick = over.runReviewReplyTick || ctx.deps.runReviewReplyTick || (await import('../gbpReplyRunner.js')).runReviewReplyTick;
      const tenantKey = String(ctx.tenantId).toUpperCase();
      const jobsOn = async () => ({ ok: true, on: new Map([[tenantKey, new Map([[ROLE_KEY, ctx.job.state]])]]) });
      const summary = await tick(ctx.pool, (m) => console.log(`[role-run] review replies ${ctx.tenantId}: ${m}`), {
        tenantFilter: ctx.tenantId, triggerSource: 'flow', jobsOn,
        ...(ctx.deps.getEntitlements ? { getEntitlements: ctx.deps.getEntitlements } : {}),
        ...(ctx.deps.briefFor ? { briefFor: ctx.deps.briefFor } : {}),
        ...(ctx.deps.ownership ? { ownership: ctx.deps.ownership } : {}),
        ...(ctx.deps.reviewDeps || {}),
      });
      const out = draftedFrom(summary, ctx.tenantId);
      if (!out.runId || out.fail || out.outOfCredits || out.nothing) return out;
      const r = await ctx.pool.request()
        .input('t', sql.UniqueIdentifier, ctx.tenantId).input('run', sql.UniqueIdentifier, out.runId)
        .query('SELECT draft_id FROM arion.gbp_reply_draft WHERE tenant_id = @t AND run_id = @run ORDER BY created_at, draft_id');
      return { refs: (r.recordset || []).map((x) => String(x.draft_id)) };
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

    // A reply is posted by the owner's "Post this reply" or by the tick in
    // Automatic, never from here: nothing is left "approved, not out".
    async publish() { return { ok: true }; },
  };
}

export default { ROLE_KEY, WORDS, stateOf, draftedFrom, makeReviewsRunner };
