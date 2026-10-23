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
//   run-role               platform agents (phase B): one ARION role's playbook
//                          run (lib/roles/runRole.js) for arion.blog,
//                          arion.social, arion.reviews and arion.seo (coming
//                          soon): the plan and the credits first, held while
//                          the drafts wait on Needs you, out through the
//                          product's own doors (the guardrail library runs at
//                          each). ask-web-writer and ask-review-replies are the
//                          same run under the names older flows use
//                          (platform-api's retired rows arion.ask_web_writer
//                          and arion.ask_review_replies)
//   publish-post           the oldest approved, unpublished blog post goes on the
//                          website (lib/contentAgent/publisher.js publishApproved:
//                          the approval gate is that function's, not ours)
//   send-inquiry-to-spark  the website inquiry (record form_submission or
//                          booking_request) goes to SPARK's Lead Inbox (since
//                          20 Oct 2026 the person waits there as a Prospect, not
//                          a contact, unless the business switched the rule off
//                          on SPARK -> Settings -> Customer lifecycle; a person
//                          already in contacts moves to Prospect there) through
//                          the capture wall: SPARK in the subscription AND the
//                          form not turned off (on by default; lib/siteCaptureGate.js),
//                          then LUMEN POST /api/v1/internal/intake/website, which
//                          asks the same question again and is idempotent on
//                          external_ref. Never around the wall.
//   read-form-field        split: an answer in the form equals the words given
//   read-review-stars      split: the review has at least N stars
//   read-record            the Power Automate model, phase 2 (19 Oct 2026): a
//                          start's record fields NOW, keyed as platform-api
//                          lib/flows/outputs.js declares them (FORM_OUTPUTS,
//                          BOOKING_REQUEST_OUTPUTS, REVIEW_OUTPUTS): a website
//                          form, a booking request, a Google review
//                          ({ record } -> { ok, outputs }); reads only
//   Every step's answer carries what it produced (outputs): publish-post the
//   post's id and address, send-inquiry-to-spark the lead's id and what SPARK did.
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
  whichJob: 'Pick what ARION should write: blog posts, social posts, or both.',
  nothingToPublish: 'No approved blog post is waiting to be published.',
  published: 'The approved blog post is on your website.',
  publishBroke: 'The website did not take the post. It will be tried again; the post stays approved.',
  needsRecord: 'This step needs the website inquiry the flow started from.',
  inquiryGone: 'That website inquiry is not there any more.',
  inquirySent: 'The inquiry is in the SPARK Lead Inbox.',
  inquiryAlready: 'The inquiry was already in the SPARK Lead Inbox.',
  // 20 Oct 2026: the person waits in SPARK's Lead Inbox as a Prospect (the
  // Customer lifecycle's inquiry rule); no contact is made.
  inquiryProspect: 'The inquiry is in the SPARK Lead Inbox, and the person is a Prospect.',
  // A person already in your contacts moved forward to Prospect there.
  inquiryKnownProspect: 'The inquiry is in SPARK, and the person, already in your contacts, is a Prospect.',
  sparkUnreachable: 'SPARK could not be reached, so the inquiry was not sent. It will be tried again.',
  sparkNotConfigured: 'The SPARK address or token is not set on ARION, so the inquiry was not sent. It will be tried again.',
  needsField: 'Form answer is: say which field and what it should be.',
  needsStars: 'Review has at least: say how many stars.',
  reviewGone: 'That review is not there any more.',
  // Phase 2 of the Power Automate model.
  notOursRecord: 'ARION does not keep that kind of record.',
  recordGone: 'The website capture this flow is about is not there any more.',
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

/* ── a start's record fields (phase 2 of the Power Automate model) ───────── */

const iso = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};
const words = (v) => (v === undefined || v === null || String(v).trim() === '' ? null : String(v).trim());

/** "Field: answer; ..." for every answer on the form (a list joined with commas). PURE. */
export function answersText(rawFields) {
  const fields = parseFields(rawFields);
  const parts = [];
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined || v === null || v === '') continue;
    const shown = Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : String(v);
    parts.push(`${k.replace(/[_-]+/g, ' ')}: ${shown}`);
  }
  return parts.length ? parts.join('; ') : null;
}

/** A form or booking request row as the trigger's outputs (keys never a person's field name). PURE. */
export function inquiryOutputs(type, row) {
  const fields = parseFields(row.raw_fields);
  const out = {
    form_name: words(row.form_type) || (type === 'booking_request' ? 'Booking request' : 'Website form'),
    form_first_name: words(row.first_name), form_last_name: words(row.last_name),
    form_email: words(row.email), form_phone: words(row.phone), form_message: words(row.message),
    form_service: words(row.service_type ?? fields.service_type ?? fields.service),
    form_answers: answersText(row.raw_fields), form_campaign_source: words(row.utm_source),
    form_submitted_at: iso(row.submitted_at ?? row.created_at),
  };
  if (type === 'booking_request') {
    out.form_preferred_date = words(row.preferred_date);
    out.form_preferred_time = words(row.preferred_time);
    out.form_address = [row.address_line_1, row.city, row.state, row.postal_code].map(words).filter(Boolean).join(', ') || null;
  }
  return out;
}

/** A Google review as the trigger's outputs. PURE. */
export function reviewOutputs(row) {
  return {
    review_stars: Number.isFinite(Number(row.star_rating)) ? Number(row.star_rating) : null,
    review_text: words(row.review_text), reviewer_name: words(row.reviewer_name), review_reply_status: words(row.status),
  };
}

const RECORD_QUERIES = Object.freeze({
  form_submission: `SELECT TOP 1 form_type, first_name, last_name, email, phone, message, raw_fields, utm_source, submitted_at, created_at
                      FROM arion.site_form_submission WHERE tenant_id = @t AND submission_id = @id`,
  booking_request: `SELECT TOP 1 first_name, last_name, email, phone, message, raw_fields, utm_source, service_type,
                           CONVERT(NVARCHAR(10), preferred_date, 23) AS preferred_date, preferred_time,
                           address_line_1, city, state, postal_code, submitted_at, created_at
                      FROM arion.site_booking_request WHERE tenant_id = @t AND booking_request_id = @id`,
  review: `SELECT TOP 1 reviewer_name, star_rating, review_text, status
             FROM arion.gbp_reply_draft WHERE tenant_id = @t AND draft_id = @id`,
});
export const RECORD_TYPES = Object.freeze(Object.keys(RECORD_QUERIES));

/** A record's fields: the outputs, null when this business has no such record, undefined when it is not ARION's. */
export async function readRecordOutputs(pool, tenantId, record) {
  const type = String(record?.type || '').toLowerCase();
  if (!RECORD_QUERIES[type]) return undefined;
  const r = await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId).input('id', sql.UniqueIdentifier, String(record.id))
    .query(RECORD_QUERIES[type]);
  const row = r.recordset?.[0];
  if (!row) return null;
  return type === 'review' ? reviewOutputs(row) : inquiryOutputs(type, row);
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

  /* ── run-role (platform agents, phase B) ─────────────────────────────── */

  // ARION's roles as ONE flow action each (lib/roles/runRole.js): Blog Posts,
  // Social Media, Reviews and SEO (coming soon). The plan (agent switched on,
  // the role in the plan, credits left), the role's switch, the hold, the
  // decision and the guardrail library at every door are all inside.
  const roleRunners = async () => {
    const content = (await import('./roles/contentRoles.js')).makeContentRunner();
    return {
      'arion.blog': content,
      'arion.social': content,
      'arion.reviews': (await import('./roles/reviewsRole.js')).makeReviewsRunner(),
      'arion.seo': (await import('./roles/seoRole.js')).makeSeoRunner(),
    };
  };
  async function runRole(body) {
    const roles = await import('./roles/runRole.js');
    const p = roles.parseRoleBody(body);
    if (p.answer) return p.answer;
    return answer(await roles.runRoleStep(p, {
      getPool, env,
      runners: deps.roleRunners || await roleRunners(),
      ...(deps.holds ? { holds: deps.holds } : {}),
      getEntitlements: deps.getEntitlements,
      jobsOn: deps.jobsOn, briefFor: deps.briefFor, ownership: deps.ownership,
      cycle: deps.cycle, notify: deps.notify, doResearch: deps.doResearch,
      checkMargin: deps.checkMargin, MARGIN: deps.MARGIN,
      answerReview: deps.answerReview, reviewDeps: deps.reviewDeps,
      isContentAgentDisabled: deps.isContentAgentDisabled,
      getPlatformPool: deps.getPlatformPool,
      // The background draft (lib/roles/runRole.js: run-role answers held
      // "drafting" within the engine's 15 seconds) and its wake-up call.
      defer: deps.defer, fetchImpl: deps.fetchImpl, sleep: deps.sleep,
    }));
  }
  handlers['run-role'] = runRole;

  // DEPLOY WINDOW: the old ARGUS doors the roles replaced (their code, the
  // writer and review answers, is deleted). Every role row names run-role
  // (platform-api 658aae1), but the retired catalog rows arion.ask_web_writer
  // and arion.ask_review_replies (lib/flows/catalogPhase3.js) still name these
  // routes, and flows already on keep running them (migration 066 switches the
  // rows off without moving those flows). Delete these lines when no flow runs
  // those rows. (run-seo-review, the name an earlier draft of arion.role_seo
  // used, is deleted: no row names it.)
  handlers['ask-web-writer'] = async (body) => {
    const config = body?.config && typeof body.config === 'object' ? body.config : {};
    if (config.role) return runRole(body);
    const roleKeys = WEB_WRITER_JOBS[String(config.job || 'both')];
    if (!roleKeys) return answer(fail('bad_request', WORDS.whichJob, false), 400);
    return runRole({ ...body, role_key: undefined, role_keys: [...roleKeys] });
  };
  handlers['ask-review-replies'] = async (body) => runRole({ ...body, role_key: 'arion.reviews' });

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
        return {
          ok: true, outcome: 'published', message: WORDS.published,
          detail: { output_id: String(outputId), post_url: out.postUrl || null, wordpress_post_id: out.wordpressPostId ?? null },
          outputs: { post_id: String(outputId), post_url: out.postUrl || null }, pending: [],
        };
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
    // The wall, question 2: the business has not turned this form's SPARK
    // inbox off (on by default, 23 Oct 2026: no row sends). A setting that
    // could not be read is retried, never read as "no row".
    const cfg = await gate.loadFormConfig(pool, { tenantId: p.tenantId, siteId: row.site_id, formId: row.form_id });
    if (cfg && cfg.unreadable) return answer(fail('form_setting_unreadable', gate.CAPTURE_WORDS.FORM_HELD, true));
    if (gate.formTurnedOff(cfg)) return answer({ ok: true, skipped: true, outcome: 'form_turned_off', message: gate.CAPTURE_WORDS.FORM_OFF });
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
    const prospect = !duplicate && sent.body?.lifecycle_stage === 'prospect';
    const contactId = Number.isFinite(Number(sent.body?.contact_id)) && sent.body?.contact_id !== null ? Number(sent.body.contact_id) : null;
    // In the Lead Inbox unless SPARK says the person was already a contact.
    const inLeadInbox = sent.body?.in_lead_inbox === false ? false : !contactId;
    return answer({
      ok: true, outcome: 'sent',
      message: duplicate ? WORDS.inquiryAlready : prospect ? (inLeadInbox ? WORDS.inquiryProspect : WORDS.inquiryKnownProspect) : WORDS.inquirySent,
      detail: {
        lead_id: sent.body?.lead_id ?? null, result: sent.body?.result ?? null,
        contact_id: contactId, in_lead_inbox: inLeadInbox, stage: sent.body?.lifecycle_stage ?? null,
      },
      outputs: { lead_id: Number.isFinite(Number(sent.body?.lead_id)) && sent.body?.lead_id !== null ? Number(sent.body.lead_id) : null, result: sent.body?.result ?? null },
      pending: [],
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

  // Phase 2 of the Power Automate model (19 Oct 2026): a start's record fields now. Reads only.
  handlers['read-record'] = async (body) => {
    const p = parseBody(body);
    if (p.answer) return p.answer;
    if (!p.record) return answer(fail('no_record', WORDS.needsRecord, false), 400);
    const outputs = await (deps.readRecordOutputs || readRecordOutputs)(await getPool(), p.tenantId, p.record);
    if (outputs === undefined) return answer(fail('not_this_product', WORDS.notOursRecord, false));
    if (outputs === null) return answer(fail('record_gone', WORDS.recordGone, false));
    return answer({ ok: true, outputs });
  };

  return handlers;
}

export default { makeFlowActionHandlers, parseBody, leadFromInquiry, formAnswer, answerEquals, claimStep, once, readRecordOutputs, inquiryOutputs, reviewOutputs, answersText, WORDS };
