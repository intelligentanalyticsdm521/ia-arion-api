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
import sql from 'mssql';

export const CONTENT_ROLES = Object.freeze(['arion.blog', 'arion.social']);

export const WORDS = Object.freeze({
  paused: 'ARION is paused for every business right now, so nothing was written this time.',
  unreadable: "We couldn't check which of ARION's roles are switched on, so nothing was written. It will be tried again.",
  off: "None of the ARION roles this step asks for is switched on (ARGUS -> Agents -> ARION), so nothing was written.",
  stopped: (why) => `ARION is stopped for your business${why ? ` (${why})` : ''}, so nothing was written. Clear the stop under ARGUS -> Agents -> ARION to start again.`,
  broke: 'ARION stopped part-way. It will be tried again.',
  nothing: 'ARION had nothing to write this time.',
  out: (n) => (n === 1 ? 'ARION put the post out.' : `ARION put ${n} posts out.`),
});

const same = (a, b) => String(a || '').toUpperCase() === String(b || '').toUpperCase();
const isClaim = (v) => String(v || '').startsWith('claim:');

/** A content draft's decision. PURE. */
export function stateOf(row) {
  if (!row) return { state: 'rejected', result: { gone: true } };
  const s = String(row.review_status || '');
  const social = row.content_type === 'social_post' || row.content_type === 'social_carousel';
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

export function makeContentRunner(over = {}) {
  const lazy = async (name, path, exp) => over[name] || (await import(path))[exp];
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

    /** An approved draft that is not out yet goes out through the product's door. */
    async publish(ctx, s) {
      const social = s.content_type === 'social_post' || s.content_type === 'social_carousel';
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

export default { CONTENT_ROLES, WORDS, stateOf, draftedFrom, makeContentRunner };
