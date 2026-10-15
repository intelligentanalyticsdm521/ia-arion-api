// lib/flowActions.js — ARION's steps in the one flow builder (flow engine phase 3).
//
// platform-api's flow engine (lib/flows/engine.js there) runs a flow; when it
// reaches an ARION step it POSTs arion-api /internal/flow-actions/<step> with
// the internal token (x-internal-token = PLATFORM_INTERNAL_TOKEN; the guard is
// routes/internal/flowActions.js). The palette rows live in platform-api
// lib/flows/catalogPhase3.js; each row names one route here.
//
// Body (every step):  { tenant_id, person_key (or null), config, flow_id, flow_run_id,
//                       node_id, step_key, idempotency_key, record? { type, id } }
// Answer:             { ok: true, outcome?, message?, detail?, skipped? }
//                     { ok: false, error, message, retry: true|false }
//
//   ask-web-writer         ARION's Blog Posts / Social Media roles, now,
//                          for this business only (lib/contentAgent/tick.js
//                          runTick with tenantFilter: the same code path as
//                          "Run it now" and the old weekly timer). Then this
//                          business's 60% margin line (the old fleet tick's
//                          report, one business at a time).
//   ask-review-replies     the Google review replies job, now, for this business
//                          (lib/gbpReplyRunner.js runReviewReplyTick, tenantFilter)
//   publish-post           the oldest approved, unpublished blog post goes on the
//                          website (lib/contentAgent/publisher.js publishApproved:
//                          the approval gate is that function's, not ours)
//   send-inquiry-to-spark  the website inquiry (record form_submission or
//                          booking_request) goes to SPARK's Lead Inbox through
//                          the capture wall: SPARK in the subscription AND the
//                          form set up to send there (lib/siteCaptureGate.js),
//                          then LUMEN POST /api/v1/internal/intake/website, which
//                          asks the same question again and is idempotent on
//                          external_ref. Never around the wall.
//   read-form-field        split: an answer in the form equals the words given
//   read-review-stars      split: the review has at least N stars
//
// ONE DO PER RUN AND STEP. A step that writes, spends or posts claims
// (flow_run_id, node_id) in arion.flow_action_log (migration 075) first. A
// second call answers what the first one did (detail.duplicate), or in_flight
// (retry) while the first is still working; a claim older than 20 minutes
// belongs to an attempt that died and is taken over. A failure the engine will
// retry lets go of the claim first.
//
// WE DON'T KNOW = WE DO NOTHING: an unreadable job switch or subscription
// answers retry: true and does nothing; a decided "no" answers skipped (the
// flow carries on) or retry: false, with the plain sentence.
import sql from 'mssql';

export const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const CLAIM_STALE_MINUTES = 20;

/**
 * ARION's roles a step can ask for (the step's config.job, platform-api
 * WEB_WRITER_JOBS). "blog_posts" and "social_posts" are the words a saved step
 * may still carry: DEPLOY WINDOW, delete in phase B.
 */
export const WEB_WRITER_JOBS = Object.freeze({
  both: Object.freeze(['arion.blog', 'arion.social']),
  blog: Object.freeze(['arion.blog']),
  social: Object.freeze(['arion.social']),
  blog_posts: Object.freeze(['arion.blog']),
  social_posts: Object.freeze(['arion.social']),
});

export const INQUIRY_RECORDS = Object.freeze(['form_submission', 'booking_request']);

export const WORDS = Object.freeze({
  badBusiness: "tenant_id must be the business's GUID.",
  badRun: 'flow_run_id must be the run GUID and node_id the step.',
  crashed: 'ARION could not do this step just now. It will be tried again.',
  inFlight: 'This step is already being done for this run.',
  writerPaused: 'ARION is paused for every business right now, so nothing was written this time.',
  whichJob: 'Pick what ARION should write: blog posts, social posts, or both.',
  jobsUnreadable: "We could not read which of ARION's roles are switched on, so nothing was written. It will be tried again.",
  writerJobsOff: "None of the ARION roles this step asks for is switched on (ARGUS → Agents → ARION), so nothing was written.",
  writerStopped: (why) => `ARION is stopped for your business${why ? ` (${why})` : ''}, so nothing was written. Clear the stop under ARGUS → Agents → ARION to start again.`,
  writerBroke: 'ARION stopped part-way. It will be tried again.',
  drafted: (n) => `ARION drafted ${n} ${n === 1 ? 'post' : 'posts'}. ${n === 1 ? 'It waits' : 'They wait'} in Needs you unless the role is set to Automatic.`,
  nothingDrafted: 'ARION had nothing to write this time.',
  reviewsJobOff: "ARION's Reviews role is switched off (ARGUS → Agents → ARION), so no reviews were answered.",
  reviewsAnswered: (drafted, held) => `ARION wrote ${drafted} ${drafted === 1 ? 'reply' : 'replies'}${held ? `; ${held} ${held === 1 ? 'waits' : 'wait'} in Needs you` : ''}.`,
  noReviews: 'There were no new reviews to answer.',
  reviewsBroke: 'The review replies stopped part-way. It will be tried again.',
  nothingToPublish: 'No approved blog post is waiting to be published.',
  published: 'The approved blog post is on your website.',
  publishBroke: 'The website did not take the post. It will be tried again; the post stays approved.',
  needsRecord: 'This step needs the website inquiry the flow started from.',
  inquiryGone: 'That website inquiry is not there any more.',
  inquirySent: 'The inquiry is in the SPARK Lead Inbox.',
  inquiryAlready: 'The inquiry was already in the SPARK Lead Inbox.',
  sparkUnreachable: 'SPARK could not be reached, so the inquiry was not sent. It will be tried again.',
  sparkNotConfigured: 'The SPARK address or token is not set on ARION, so the inquiry was not sent. It will be tried again.',
  needsField: 'Form answer is: say which field and what it should be.',
  needsStars: 'Review has at least: say how many stars.',
  reviewGone: 'That review is not there any more.',
});

const fail = (error, message, retry) => ({ ok: false, error, message, retry: !!retry });
const answer = (body, status = 200) => ({ status, body });

/** The common parts of a step's body. { answer } when it cannot be read. */
export function parseBody(body) {
  const tenantId = String(body?.tenant_id || '').trim();
  if (!GUID_RE.test(tenantId)) return { answer: answer(fail('bad_request', WORDS.badBusiness, false), 400) };
  const flowRunId = String(body?.flow_run_id || '').trim();
  const nodeId = body?.node_id ? String(body.node_id).slice(0, 80) : '';
  const config = body?.config && typeof body.config === 'object' && !Array.isArray(body.config) ? body.config : {};
  const rec = body?.record && typeof body.record === 'object' ? body.record : null;
  const record = rec && rec.type && GUID_RE.test(String(rec.id || '')) ? { type: String(rec.type), id: String(rec.id) } : null;
  return {
    tenantId, flowRunId: GUID_RE.test(flowRunId) ? flowRunId : null, nodeId: nodeId || null, config, record,
  };
}

/* ── the claim (arion.flow_action_log) ─────────────────────────────────── */

/**
 * Claim this run + step. { state: 'claimed' } | { state: 'done', result } | { state: 'in_flight' }
 */
export async function claimStep(pool, { flowRunId, nodeId, tenantId, action }) {
  try {
    const r = await pool.request()
      .input('r', sql.UniqueIdentifier, flowRunId)
      .input('n', sql.NVarChar(80), nodeId)
      .input('t', sql.UniqueIdentifier, tenantId)
      .input('a', sql.NVarChar(60), action)
      .input('stale', sql.Int, CLAIM_STALE_MINUTES)
      .query(`
        IF NOT EXISTS (SELECT 1 FROM arion.flow_action_log WITH (UPDLOCK, HOLDLOCK) WHERE flow_run_id = @r AND node_id = @n)
        BEGIN
          INSERT INTO arion.flow_action_log (flow_run_id, node_id, tenant_id, action, status) VALUES (@r, @n, @t, @a, N'working');
          SELECT N'claimed' AS state, CAST(NULL AS NVARCHAR(MAX)) AS result_json;
        END
        ELSE
        BEGIN
          UPDATE arion.flow_action_log SET created_at = SYSDATETIMEOFFSET()
           WHERE flow_run_id = @r AND node_id = @n AND status = N'working'
             AND created_at < DATEADD(MINUTE, -@stale, SYSDATETIMEOFFSET());
          IF @@ROWCOUNT = 1
            SELECT N'claimed' AS state, CAST(NULL AS NVARCHAR(MAX)) AS result_json;
          ELSE
            SELECT CASE WHEN status = N'done' THEN N'done' ELSE N'in_flight' END AS state, result_json
              FROM arion.flow_action_log WHERE flow_run_id = @r AND node_id = @n;
        END`);
    const row = r.recordset?.[0] || {};
    if (row.state === 'claimed') return { state: 'claimed' };
    if (row.state === 'done') {
      let result = null;
      try { result = row.result_json ? JSON.parse(row.result_json) : null; } catch { result = null; }
      return { state: 'done', result };
    }
    return { state: 'in_flight' };
  } catch (err) {
    // Two calls inserting at the same moment: the other one has it.
    if (err && (err.number === 2627 || err.number === 2601)) return { state: 'in_flight' };
    throw err;
  }
}

export async function finishStep(pool, { flowRunId, nodeId, result }) {
  await pool.request()
    .input('r', sql.UniqueIdentifier, flowRunId)
    .input('n', sql.NVarChar(80), nodeId)
    .input('res', sql.NVarChar(sql.MAX), JSON.stringify(result))
    .query(`UPDATE arion.flow_action_log SET status = N'done', result_json = @res, finished_at = SYSDATETIMEOFFSET()
             WHERE flow_run_id = @r AND node_id = @n;`);
}

/** Let go of a claim so the engine's retry can do the step (the row is kept, marked stale). */
export async function releaseStep(pool, { flowRunId, nodeId }) {
  await pool.request()
    .input('r', sql.UniqueIdentifier, flowRunId)
    .input('n', sql.NVarChar(80), nodeId)
    .input('stale', sql.Int, CLAIM_STALE_MINUTES + 1)
    .query(`UPDATE arion.flow_action_log SET created_at = DATEADD(MINUTE, -@stale, SYSDATETIMEOFFSET())
             WHERE flow_run_id = @r AND node_id = @n AND status = N'working';`);
}

/**
 * Run `work` once per run + step. work() returns the answer body; an answer
 * with ok:false and retry:true lets go of the claim, any other answer is kept.
 */
export async function once(pool, p, action, work) {
  if (!p.flowRunId || !p.nodeId) return answer(fail('bad_request', WORDS.badRun, false), 400);
  const c = await claimStep(pool, { flowRunId: p.flowRunId, nodeId: p.nodeId, tenantId: p.tenantId, action });
  if (c.state === 'done') {
    const prior = c.result && typeof c.result === 'object' ? c.result : { ok: true };
    return answer({ ...prior, detail: { ...(prior.detail || {}), duplicate: true } });
  }
  if (c.state === 'in_flight') return answer(fail('in_flight', WORDS.inFlight, true));
  let result;
  try {
    result = await work();
  } catch (err) {
    await releaseStep(pool, p).catch(() => {});
    throw err;
  }
  if (result && result.ok === false && result.retry === true) {
    await releaseStep(pool, p).catch((e) => console.error(`[flow-actions] could not let go of ${p.flowRunId}/${p.nodeId}: ${e.message}`));
  } else {
    await finishStep(pool, { flowRunId: p.flowRunId, nodeId: p.nodeId, result });
  }
  return answer(result);
}

const same = (a, b) => String(a || '').toUpperCase() === String(b || '').toUpperCase();

/* ── the answers, from the runners' summaries (pure) ───────────────────── */

/** ask-web-writer's answer from runTick's summary for one business. PURE. */
export function writerAnswer(summary, tenantId) {
  if (!summary || summary.disabled) return { ok: true, skipped: true, outcome: 'paused', message: WORDS.writerPaused };
  if (summary.jobStateUnreadable) return fail('job_state_unreadable', WORDS.jobsUnreadable, true);
  const off = (summary.productOff?.skipped || []).find((s) => same(s.tenantId, tenantId));
  if (off) return { ok: true, skipped: true, outcome: 'product_off', message: off.note || WORDS.writerJobsOff };
  const mine = (summary.results || []).filter((r) => same(r.tenantId, tenantId));
  if (!mine.length) return { ok: true, skipped: true, outcome: 'jobs_off', message: WORDS.writerJobsOff };
  const halted = mine.find((r) => r.status === 'skipped_halted');
  if (halted) return { ok: true, skipped: true, outcome: 'stopped', message: WORDS.writerStopped(halted.reason) };
  if (mine.some((r) => r.status === 'tick_error')) return fail('writer_failed', WORDS.writerBroke, true);
  const drafted = mine.reduce((n, r) => n + (Number(r.drafted) || 0), 0);
  const blocked = mine.find((r) => r.outcome === 'blocked' && r.words);
  const detail = { drafted, jobs: mine.filter((r) => r.jobKey).map((r) => ({ job: r.jobKey, status: r.status, outcome: r.outcome, drafted: Number(r.drafted) || 0 })) };
  if (drafted > 0) return { ok: true, outcome: 'drafted', message: WORDS.drafted(drafted), detail };
  return { ok: true, outcome: 'nothing_drafted', message: blocked?.words || WORDS.nothingDrafted, detail };
}

/** ask-review-replies's answer from runReviewReplyTick's summary. PURE. */
export function reviewsAnswer(summary, tenantId) {
  if (!summary) return fail('reviews_failed', WORDS.reviewsBroke, true);
  if (summary.jobStateUnreadable) return fail('job_state_unreadable', WORDS.jobsUnreadable.replace('written', 'answered'), true);
  const off = (summary.productOff?.skipped || []).find((s) => same(s.tenantId, tenantId));
  if (off) return { ok: true, skipped: true, outcome: 'product_off', message: off.note || WORDS.reviewsJobOff };
  const run = (summary.runs || []).find((r) => same(r.tenantId, tenantId));
  if (!run) return { ok: true, skipped: true, outcome: 'job_off', message: WORDS.reviewsJobOff };
  if (run.outcome === 'failed') return fail('reviews_failed', run.words || WORDS.reviewsBroke, true);
  if (run.outcome === 'blocked') return { ok: true, skipped: true, outcome: 'blocked', message: run.words || WORDS.reviewsJobOff };
  const drafted = Number(run.drafted) || 0;
  const held = Number(run.held) || 0;
  const detail = { drafted, held, posted: Number(run.posted) || 0 };
  if (!drafted) return { ok: true, outcome: 'nothing_new', message: WORDS.noReviews, detail };
  return { ok: true, outcome: 'answered', message: WORDS.reviewsAnswered(drafted, held), detail };
}

/* ── the website inquiry ───────────────────────────────────────────────── */

/** Read the inquiry row (tenant-scoped). Null when it is not there. */
export async function loadInquiry(pool, tenantId, record) {
  if (!record || !INQUIRY_RECORDS.includes(record.type)) return null;
  const req = pool.request().input('t', sql.UniqueIdentifier, tenantId).input('id', sql.UniqueIdentifier, record.id);
  const r = record.type === 'form_submission'
    ? await req.query(`
        SELECT submission_id AS id, site_id, form_id, form_type, first_name, last_name, email, phone, message, raw_fields,
               utm_source, utm_medium, utm_campaign, CAST(NULL AS NVARCHAR(200)) AS service_type,
               CAST(NULL AS NVARCHAR(50)) AS preferred_date, CAST(NULL AS NVARCHAR(50)) AS preferred_time,
               CAST(NULL AS NVARCHAR(200)) AS address_line_1, CAST(NULL AS NVARCHAR(100)) AS city,
               CAST(NULL AS NVARCHAR(50)) AS state, CAST(NULL AS NVARCHAR(20)) AS postal_code
          FROM arion.site_form_submission WHERE tenant_id = @t AND submission_id = @id`)
    : await req.query(`
        SELECT booking_request_id AS id, site_id, form_id, N'booking' AS form_type, first_name, last_name, email, phone, message, raw_fields,
               utm_source, utm_medium, utm_campaign, service_type, CONVERT(NVARCHAR(10), preferred_date, 23) AS preferred_date, preferred_time,
               address_line_1, city, state, postal_code
          FROM arion.site_booking_request WHERE tenant_id = @t AND booking_request_id = @id`);
  return r.recordset?.[0] || null;
}

function parseFields(raw) {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
  try { const v = JSON.parse(raw); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
}

/** The lead SPARK's intake reads (the same shape iadm-webhooks' event processor sends). PURE. */
export function leadFromInquiry(tenantId, record, row) {
  const fields = parseFields(row.raw_fields);
  const text = (v) => (v === undefined || v === null || v === '' ? null : String(v).trim() || null);
  const base = {
    tenant_id: tenantId,
    kind: record.type === 'booking_request' ? 'booking' : 'form',
    external_ref: String(row.id),
    site_id: row.site_id ? String(row.site_id) : null,
    form_id: text(row.form_id),
    first_name: text(row.first_name), last_name: text(row.last_name),
    email: text(row.email), phone: text(row.phone),
    service_type: text(row.service_type ?? fields.service_type ?? fields.service),
    address_line_1: text(row.address_line_1), city: text(row.city), state: text(row.state), postal_code: text(row.postal_code),
  };
  if (base.kind === 'booking') {
    return { ...base, preferred_date: text(row.preferred_date), preferred_time: text(row.preferred_time), notes: text(row.message) };
  }
  return {
    ...base,
    form_name: text(row.form_type) || 'Website form',
    message: text(row.message),
    utm_source: text(row.utm_source), utm_medium: text(row.utm_medium), utm_campaign: text(row.utm_campaign),
    fields_json: fields,
  };
}

/** One answer from a form, by its field name (capital letters, spaces and dashes do not matter). PURE. */
export function formAnswer(row, field) {
  const norm = (k) => String(k || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  const want = norm(field);
  if (!want) return undefined;
  const fields = parseFields(row.raw_fields);
  for (const [k, v] of Object.entries(fields)) if (norm(k) === want) return v;
  for (const k of ['first_name', 'last_name', 'email', 'phone', 'message', 'form_type', 'form_id', 'service_type', 'city', 'state', 'postal_code', 'preferred_date', 'preferred_time']) {
    if (norm(k) === want) return row[k];
  }
  return undefined;
}

/** Does the answer hold these words? A list matches when any item does. PURE. */
export function answerEquals(value, equals) {
  const want = String(equals ?? '').trim().toLowerCase();
  const one = (v) => v !== undefined && v !== null && String(v).trim().toLowerCase() === want;
  return Array.isArray(value) ? value.some(one) : one(value);
}

/* ── the handlers ──────────────────────────────────────────────────────── */

/**
 * @param {object} deps  every reader and runner, injectable (tests pass fakes)
 */
export function makeFlowActionHandlers(deps = {}) {
  const getPool = deps.getPool;
  const env = deps.env || process.env;
  const log = deps.log || ((m) => console.log(`[flow-actions] ${m}`));
  const lazy = async (name, path, exportName) => deps[name] || (await import(path))[exportName];

  const handlers = {};

  handlers['ask-web-writer'] = async (body) => {
    const p = parseBody(body);
    if (p.answer) return p.answer;
    const jobKeys = WEB_WRITER_JOBS[String(p.config.job || 'both')];
    if (!jobKeys) return answer(fail('bad_request', WORDS.whichJob, false), 400);
    const isDisabled = await lazy('isContentAgentDisabled', './contentAgent/config.js', 'isContentAgentDisabled');
    if (isDisabled(env)) return answer({ ok: true, skipped: true, outcome: 'paused', message: WORDS.writerPaused });
    const pool = await getPool();
    return once(pool, p, 'ask-web-writer', async () => {
      const tick = await lazy('runTick', './contentAgent/tick.js', 'runTick');
      const summary = await tick({
        pool, tenantFilter: p.tenantId, jobKeys: [...jobKeys], triggerSource: 'flow',
        log: (m) => log(`ARION ${p.tenantId}: ${m}`),
        ...(deps.jobsOn ? { jobsOn: deps.jobsOn } : {}), ...(deps.briefFor ? { briefFor: deps.briefFor } : {}),
        ...(deps.ownership ? { ownership: deps.ownership } : {}), ...(deps.cycle ? { cycle: deps.cycle } : {}),
        ...(deps.notify ? { notify: deps.notify } : {}), ...(deps.doResearch ? { doResearch: deps.doResearch } : {}),
      });
      const result = writerAnswer(summary, p.tenantId);
      if (result.ok && !result.skipped) await marginLine(pool, p.tenantId);
      return result;
    });
  };

  /**
   * The old fleet tick closed with the 60% report for every business; a
   * business's own run now checks its own line, and a breach goes out through
   * the one notification gate the same way. Never fails the step.
   */
  async function marginLine(pool, tenantId) {
    try {
      const check = await lazy('checkMargin', './contentAgent/marginMonitor.js', 'checkMargin');
      const m = await check(pool, tenantId);
      const MARGIN = deps.MARGIN || (await import('./contentAgent/marginMonitor.js')).MARGIN;
      if (m?.verdict !== MARGIN.BREACH) return null;
      const notify = await lazy('notify', './contentAgent/alerts.js', 'notifyAlerts');
      await notify({ alerts: [{ tenantId, failure_mode: 'MARGIN', code: MARGIN.BREACH, message: m.message }], log });
      return m;
    } catch (err) {
      console.warn(`[flow-actions] margin line for ${tenantId} not read: ${err.message}`);
      return null;
    }
  }

  handlers['ask-review-replies'] = async (body) => {
    const p = parseBody(body);
    if (p.answer) return p.answer;
    const pool = await getPool();
    return once(pool, p, 'ask-review-replies', async () => {
      const tick = await lazy('runReviewReplyTick', './gbpReplyRunner.js', 'runReviewReplyTick');
      const summary = await tick(pool, (m) => log(`review replies ${p.tenantId}: ${m}`), {
        tenantFilter: p.tenantId, triggerSource: 'flow',
        ...(deps.jobsOn ? { jobsOn: deps.jobsOn } : {}), ...(deps.briefFor ? { briefFor: deps.briefFor } : {}),
        ...(deps.ownership ? { ownership: deps.ownership } : {}), ...(deps.reviewDeps || {}),
      });
      return reviewsAnswer(summary, p.tenantId);
    });
  };

  handlers['publish-post'] = async (body) => {
    const p = parseBody(body);
    if (p.answer) return p.answer;
    const pool = await getPool();
    return once(pool, p, 'publish-post', async () => {
      const r = await pool.request()
        .input('t', sql.UniqueIdentifier, p.tenantId)
        .query(`
          SELECT TOP 1 output_id FROM arion.content_agent_output
           WHERE tenant_id = @t AND content_type = N'blog_post'
             AND review_status IN (N'approved', N'edited') AND approved_at IS NOT NULL AND published_at IS NULL
           ORDER BY approved_at ASC, output_id ASC`);
      const outputId = r.recordset?.[0]?.output_id;
      if (!outputId) return { ok: true, skipped: true, outcome: 'nothing_approved', message: WORDS.nothingToPublish };
      const publish = await lazy('publishApproved', './contentAgent/publisher.js', 'publishApproved');
      let out;
      try {
        out = await publish({ pool, tenantId: p.tenantId, outputId, env });
      } catch (err) {
        // The approval gate refused (published a moment ago, or no longer approved).
        if (err?.name === 'PublishRefused') return { ok: true, skipped: true, outcome: 'not_publishable', message: `${WORDS.nothingToPublish} (${err.message})` };
        throw err;
      }
      if (out?.ok) {
        return { ok: true, outcome: 'published', message: WORDS.published, detail: { output_id: String(outputId), post_url: out.postUrl || null, wordpress_post_id: out.wordpressPostId ?? null } };
      }
      const code = out?.alert?.code || 'publish_failed';
      const permanent = ['not_live', 'no_arion_site', 'scheduling_not_supported'].includes(code);
      return fail(code, out?.alert?.message || WORDS.publishBroke, !permanent);
    });
  };

  handlers['send-inquiry-to-spark'] = async (body) => {
    const p = parseBody(body);
    if (p.answer) return p.answer;
    if (!p.record || !INQUIRY_RECORDS.includes(p.record.type)) return answer(fail('no_record', WORDS.needsRecord, false));
    const pool = await getPool();
    const row = await loadInquiry(pool, p.tenantId, p.record);
    if (!row) return answer(fail('not_found', WORDS.inquiryGone, false));
    const gate = deps.captureGate || await import('./siteCaptureGate.js');
    // The wall, question 1: SPARK in the subscription.
    const payload = await gate.entitlementsFor(p.tenantId, ...(deps.getEntitlements ? [deps.getEntitlements] : []));
    const state = gate.productState(payload, 'spark');
    if (state === 'undecided') return answer(fail('subscription_undecided', gate.CAPTURE_WORDS.SPARK_HELD, true));
    if (state !== 'owned') return answer({ ok: true, skipped: true, outcome: 'spark_not_owned', message: gate.CAPTURE_WORDS.SPARK_OFF });
    // The wall, question 2: this form is set up to send to the SPARK inbox.
    const cfg = await gate.loadFormConfig(pool, { tenantId: p.tenantId, siteId: row.site_id, formId: row.form_id });
    if (!cfg) return answer({ ok: true, skipped: true, outcome: 'form_not_set_up', message: gate.CAPTURE_WORDS.FORM_OFF });
    const post = deps.postWebsiteLead || (await import('./sparkIntake.js')).postWebsiteLead;
    const sent = await post(leadFromInquiry(p.tenantId, p.record, row), { env });
    if (!sent.ok) return answer(fail(sent.error, sent.message, sent.retry));
    if (sent.body?.result === 'not_captured') {
      return answer({ ok: true, skipped: true, outcome: 'spark_not_owned', message: sent.body.reason || gate.CAPTURE_WORDS.SPARK_OFF });
    }
    // Only after SPARK has it (the event processor's order).
    const table = p.record.type === 'form_submission' ? 'arion.site_form_submission' : 'arion.site_booking_request';
    const idCol = p.record.type === 'form_submission' ? 'submission_id' : 'booking_request_id';
    await pool.request()
      .input('t', sql.UniqueIdentifier, p.tenantId).input('id', sql.UniqueIdentifier, p.record.id)
      .query(`UPDATE ${table} SET processed = 1 WHERE tenant_id = @t AND ${idCol} = @id;`);
    const duplicate = sent.body?.result === 'duplicate';
    return answer({
      ok: true, outcome: 'sent', message: duplicate ? WORDS.inquiryAlready : WORDS.inquirySent,
      detail: { lead_id: sent.body?.lead_id ?? null, result: sent.body?.result ?? null },
    });
  };

  handlers['read-form-field'] = async (body) => {
    const p = parseBody(body);
    if (p.answer) return p.answer;
    const field = String(p.config.field || '').trim();
    if (!field || p.config.equals === undefined || p.config.equals === null) return answer(fail('bad_config', WORDS.needsField, false));
    if (!p.record || !INQUIRY_RECORDS.includes(p.record.type)) return answer(fail('no_record', WORDS.needsRecord, false));
    const pool = await getPool();
    const row = await loadInquiry(pool, p.tenantId, p.record);
    if (!row) return answer(fail('not_found', WORDS.inquiryGone, false));
    const value = formAnswer(row, field);
    return answer({ ok: true, outcome: answerEquals(value, p.config.equals) ? 'yes' : 'no', detail: { field, answered: value !== undefined && value !== null && value !== '' } });
  };

  handlers['read-review-stars'] = async (body) => {
    const p = parseBody(body);
    if (p.answer) return p.answer;
    const gte = Number(p.config.gte);
    if (!Number.isFinite(gte)) return answer(fail('bad_config', WORDS.needsStars, false));
    if (!p.record || p.record.type !== 'review') return answer(fail('no_record', 'This step needs the Google review the flow started from.', false));
    const pool = await getPool();
    const r = await pool.request()
      .input('t', sql.UniqueIdentifier, p.tenantId).input('id', sql.UniqueIdentifier, p.record.id)
      .query('SELECT star_rating FROM arion.gbp_reply_draft WHERE tenant_id = @t AND draft_id = @id');
    const row = r.recordset?.[0];
    if (!row) return answer(fail('not_found', WORDS.reviewGone, false));
    const stars = Number(row.star_rating) || 0;
    return answer({ ok: true, outcome: stars >= gte ? 'yes' : 'no', detail: { stars, gte } });
  };

  return handlers;
}

export default { makeFlowActionHandlers, parseBody, writerAnswer, reviewsAnswer, leadFromInquiry, formAnswer, answerEquals, claimStep, once, WORDS };
