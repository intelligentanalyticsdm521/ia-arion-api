// lib/roles/runRole.js - a role's playbook run as ONE flow action (arion-api).
//
// SCOPE_PLATFORM_AGENTS_2026-10-15 section 2.2 ("a role is a flow"). The same
// contract LUMEN and oliver-api answer:
//
//   POST /internal/flow-actions/run-role
//   body   { tenant_id, person_key?, record?, flow_id, flow_run_id, node_id,
//            idempotency_key, role_key, vars }   (role_key / vars may sit in
//            config; platform-api's role flows send config.role and config.mode)
//   answer { ok: true, outcome: "drafted" | "published" | "nothing", message,
//            detail: { role_key, draft_ref, draft_refs, result, credits } }
//          held (Ask me first, or a check pulled it into Needs you):
//          { ok: true, held: true, status: "held", outcome: "drafted", message, detail }
//          the owner said no to everything: { ok: true, outcome: "nothing", end: true, ... }
//          refusals { ok: false, error, message, retry }
//
// ARION's roles (lib/roles/contentRoles.js, reviewsRole.js, seoRole.js). In
// order: the hold (once per run + step, lib/roles/holds.js); THE PLAN before
// anything is read or spent (the agent switched on, the role in the plan,
// credits left: not switched on, unconfirmed and no credits HOLD the run and
// spend nothing, "This month's AI and agent usage is used up...");
// the role's switch; the playbook run (every model call metered with the agent
// and the role, refused by the meter at zero); the decision (ARION's runners
// decide Ask me first / Automatic themselves, with the plan's
// automatic_allowed, and every publish door runs the guardrail library); on
// every later ask the drafts' own decisions, and an approved draft that is not
// out yet goes out through the same door.
//
// WITHIN THE ENGINE'S 15 SECONDS (fix round 4, D-ROLE-STEP-TIMEOUT). A new
// draft calls the model and takes longer than platform-api waits for a step,
// so the run claims the hold (drafting), answers held { outcome: "drafting" }
// at once and drafts in the background (deps.defer; setImmediate by default)
// with the same plan, switches, meter and guardrails. When the draft is done
// the hold moves (pending with its drafts, done, or a stopped draft kept for
// one answer) and holds.wakeFlow POSTs /internal/flows/resume for this run and
// step, so the engine asks again at once. A later ask while it drafts answers
// held "drafting" again, unless the claim is stale (an attempt that died),
// which drafts again. Drafts that wait on Needs you, and approved drafts, are
// answered at once as before.
//
// ASK ARGUS (LUMEN services/argus/chatWork.js) asks a role for one piece of
// work the same way, with node_id CHAT_NODE, config.source "chat", config.mode
// "review" and vars.brief = the chat's words. For that step: no wake-up is
// sent (its run id is the chat's, not a flow run), a draft answer carries
// detail.preview (the draft's own words, read here, so the chat never reads
// ARION's tables). Nothing goes out from the chat's first ask: it is always
// Ask me first.
//
// THE OWNER'S YES IN THE CHAT (config.chat_yes) IS THE OWNER'S APPROVAL, in
// every mode (verdict S1, 16 Oct). It is acted on only with the chat's signed
// action id (action_id: this business, this role, this run; lib/roles/
// chatAction.js), the signed-in person (person: { user_id, email, name }), and
// a hold still pending for this run (a yes with nothing waiting is refused,
// never a fresh draft). runner.yes then approves each waiting draft: Automatic
// that the plan allows through the tick's own Automatic door (unchanged);
// otherwise through the writer Needs you's Approve uses, as that person
// ("<name> in Ask ARGUS" in the product's own audit words). The answer carries
// detail.yes { ok, outcome, words, approved_by }: what happened, in ARION's
// words. A chat run never sends approved drafts out from standing(): the yes
// did what Needs you's Approve does (a blog post approved in Ask me first
// still goes on the website only on the owner's "Put it on your website").
//
// When the work went out the answer says detail.decision "approved" with
// decided_by: "automatic" when it went out with the run's first draft (only
// Automatic sends anything then), "owner" when it went out after the owner's
// approval on Needs you. So the flow's decision step never asks twice. The
// answer also carries detail.learn: at most ONE proposal for the role's own
// settings, only when the runner's learn() finds the business's own numbers
// support it (lib/roles/contentRoles.js); none without data.

import { OUT_OF_CREDITS } from '../argus/callWrapper.js';
import { AGENTS, ROLES, agentOf, roleKeyOf } from '../team/roles.js';
import { GATE_WORDS } from '../team/agentGate.js';
import * as holdsMod from './holds.js';
import { CHAT_NODE } from './holds.js';
import { chatActionSecret, readChatAction, personOf, approvedByWords } from './chatAction.js';
import { notifyPostsWaiting } from '../contentAgent/postsPush.js';

export const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const WORDS = Object.freeze({
  badBusiness: "tenant_id must be the business's GUID.",
  badPerson: 'person_key must be contact:<id>.',
  noRun: 'This step did not say which flow run it is for, so nothing was done.',
  unknownRole: (role) => `"${role}" is not a role arion-api runs.`,
  drafting: (agent) => `${agent} is writing the draft. This step goes on as soon as it is ready.`,
  stopped: (agent) => `${agent} stopped part-way through the draft. It will be tried again.`,
  holdUnreadable: "This step's place could not be kept just now, so nothing was written. It will be tried again.",
  unconfirmed: "I couldn't confirm your plan just now, so nothing was done. It will be tried again.",
  creditsUnconfirmed: "I couldn't confirm your credits just now, so nothing was done. It will be tried again.",
  notInPlan: (needs) => `This role is not in your plan${needs ? ` (it needs ${needs})` : ''}, so nothing was done.`,
  roleOff: (agent, role) => `${agent}'s ${role} is switched off (ARGUS -> Agents -> ${agent}), so nothing was done.`,
  jobUnreadable: (agent) => `We couldn't check whether ${agent} is switched on just now, so nothing was done. It will be tried again.`,
  waiting: (agent) => `Waiting for you to approve ${agent}'s draft (Needs you).`,
  ownerSaidNo: (agent) => `You said no to ${agent}'s draft, so the flow ended here.`,
  yesUnknown: "That yes doesn't belong to this draft, so nothing was approved.",
  yesNobody: "That yes didn't say who gave it, so nothing was approved.",
  nothingWaiting: (agent) => `${agent} has no draft from this chat waiting for you, so nothing was approved.`,
});

const fail = (error, message, retry) => ({ ok: false, error, message, retry: !!retry });

/** The common parts of a role step's body. { answer } when it cannot be read. PURE. */
export function parseRoleBody(body) {
  const tenantId = String(body?.tenant_id || '').trim();
  if (!GUID_RE.test(tenantId)) return { answer: { status: 400, body: fail('bad_request', WORDS.badBusiness, false) } };
  const config = body?.config && typeof body.config === 'object' && !Array.isArray(body.config) ? body.config : {};
  const listed = Array.isArray(body?.role_keys) ? body.role_keys : null;
  const rawRole = String(body?.role_key ?? config.role_key ?? config.role ?? (listed ? listed[0] : '') ?? '').trim();
  const roleKeys = (listed || [rawRole]).map((k) => roleKeyOf(String(k).trim())).filter(Boolean);
  const varsIn = body?.vars ?? config.vars;
  const vars = varsIn && typeof varsIn === 'object' && !Array.isArray(varsIn) ? { ...varsIn } : {};
  const rec = body?.record && typeof body.record === 'object' ? body.record : null;
  const record = rec && rec.type && rec.id != null && String(rec.id).trim() ? { type: String(rec.type), id: String(rec.id).trim() } : null;
  const personKey = body?.person_key ?? null;
  const m = /^contact:(\d{1,10})$/.exec(String(personKey || '').trim());
  if (personKey !== null && personKey !== undefined && personKey !== '' && !m) {
    return { answer: { status: 400, body: fail('bad_request', WORDS.badPerson, false) } };
  }
  const flowRunId = String(body?.flow_run_id || '').trim();
  const nodeId = body?.node_id ? String(body.node_id).slice(0, 80) : null;
  // Ask ARGUS's step (see the head): its own node and its own word, both.
  const chat = nodeId === CHAT_NODE && config.source === 'chat';
  return {
    tenantId, config, vars, record, rawRole,
    roleKeys: [...new Set(roleKeys)],
    flowMode: config.mode === 'automatic' || config.mode === 'review' ? config.mode : null,
    personKey, contactId: m ? Number(m[1]) : null,
    flowId: GUID_RE.test(String(body?.flow_id || '')) ? String(body.flow_id) : null,
    flowRunId: GUID_RE.test(flowRunId) ? flowRunId : null,
    nodeId,
    chat,
    chatYes: chat && config.chat_yes === true,
    // The yes's signed action id and the person who gave it (see the head).
    actionId: chat && typeof body?.action_id === 'string' ? body.action_id : null,
    person: chat ? personOf(body?.person) : null,
  };
}

/** Why a chat yes is refused before anything is read; null = go (see the head). */
export function chatYesRefusal(p, env, now = Date.now()) {
  if (!p.chatYes) return null;
  if (!readChatAction(chatActionSecret(env), p.actionId, { tenantId: p.tenantId, roleKeys: p.roleKeys, runId: p.flowRunId }, now)) {
    return fail('action_unknown', WORDS.yesUnknown, false);
  }
  if (!approvedByWords(p.person)) return fail('who_unknown', WORDS.yesNobody, false);
  return null;
}

/** The draft's own words for Ask ARGUS (runner.preview); [] when they cannot be read. Never throws. */
export async function previewFor(ctx, runner, refs) {
  if (!ctx.chat || typeof runner.preview !== 'function' || !refs.length) return [];
  try {
    const out = await runner.preview(ctx, refs);
    return Array.isArray(out) ? out : [];
  } catch (err) {
    console.warn(`[role-run] the draft's words for Ask ARGUS were not read: ${err?.message}`);
    return [];
  }
}

const withPreview = async (ctx, runner, answer) => {
  const refs = answer?.detail?.draft_refs || [];
  if (!ctx.chat || !refs.length) return answer;
  return { ...answer, detail: { ...answer.detail, preview: await previewFor(ctx, runner, refs) } };
};

/**
 * The owner said yes in Ask ARGUS: their approval (see the head). runner.yes
 * approves each waiting draft, through the Automatic door when the role is
 * Automatic and the plan allows it, else as this person through Needs you's
 * own writer.
 * @returns {Promise<{ heldWords: string|null, heldReason: string|null, yes: object }>}
 */
export async function chatYes(ctx, runner, refs) {
  const by = approvedByWords(ctx.person);
  const yesOf = (done, heldWords) => ({
    ok: done.length > 0,
    outcome: done[0]?.outcome || 'held',
    words: [...done.map((d) => d.words), heldWords].filter(Boolean).join(' ') || null,
    approved_by: by,
  });
  if (typeof runner.yes !== 'function') return { heldWords: null, heldReason: null, yes: yesOf([], null) };
  const job = await runner.job({ ...ctx, flowMode: null });
  if (!job || job.ok !== true) {
    const words = job?.words || job?.answer?.message || null;
    return { heldWords: words, heldReason: job?.off ? 'role_off' : 'job_state_unreadable', yes: yesOf([], words) };
  }
  ctx.job = job;
  const out = await runner.yes(ctx, refs, { by });
  const done = Array.isArray(out?.done) ? out.done : [];
  return { heldWords: out?.heldWords || null, heldReason: out?.heldReason || null, yes: yesOf(done, out?.heldWords || null) };
}

export const detailOf = (roleKeys, { refs = [], result = null, credits = null, reason = null, extra = {} } = {}) => ({
  role_key: roleKeys.join(','),
  draft_ref: refs.length ? String(refs[0]) : null,
  draft_refs: refs.map(String),
  result,
  credits: credits == null ? null : Number(credits),
  ...(reason ? { reason } : {}),
  ...extra,
});

export function heldAnswer(roleKeys, outcome, message, detail) {
  return { ok: true, held: true, status: 'held', outcome, message, detail: detailOf(roleKeys, detail) };
}

/** Held while the role writes in the background (see the head). PURE. */
export function draftingAnswer(roleKeys, agentName, since = null) {
  return heldAnswer(roleKeys, 'drafting', WORDS.drafting(agentName), { reason: 'drafting', extra: since ? { since } : {} });
}

const defaultDefer = (fn) => { setImmediate(fn); };

/**
 * The plan, from the entitlement answer, before anything is read or spent:
 * the agent switched on, each role in the plan, credits left. PURE.
 * @returns {{ go: string[] } | { answer: object }} the roles that may run, or the answer
 */
export function planFor(payload, roleKeys) {
  const agentKey = agentOf(roleKeys[0]);
  const agent = agentKey ? payload?.agents?.[agentKey] : null;
  if (!payload || !agent || (agent.bought !== true && agent.bought !== false)) {
    return { answer: heldAnswer(roleKeys, 'nothing', WORDS.unconfirmed, { reason: 'plan_unconfirmed' }) };
  }
  if (agent.bought === false) {
    return { answer: heldAnswer(roleKeys, 'nothing', GATE_WORDS.notBought(agentKey), { reason: 'agent_not_switched_on' }) };
  }
  const refused = [];
  const go = [];
  for (const k of roleKeys) {
    const role = agent.roles?.[k];
    if (role && role.allowed === false) refused.push(role.needs || agent.needs || null);
    else if (role && role.allowed === true) go.push(k);
    else return { answer: heldAnswer(roleKeys, 'nothing', WORDS.unconfirmed, { reason: 'plan_unconfirmed' }) };
  }
  if (!go.length) return { answer: fail('not_in_plan', WORDS.notInPlan(refused[0]), false) };
  const usage = payload.usage_plan;
  if (!usage || usage.decided !== true || usage.credits_left === null || usage.credits_left === undefined
    || !Number.isFinite(Number(usage.credits_left))) {
    return { answer: heldAnswer(roleKeys, 'nothing', WORDS.creditsUnconfirmed, { reason: 'credits_unconfirmed' }) };
  }
  if (Number(usage.credits_left) <= 0) {
    return { answer: heldAnswer(roleKeys, 'nothing', OUT_OF_CREDITS, { reason: 'out_of_credits', extra: { credits_left: Number(usage.credits_left) } }) };
  }
  return { go };
}

/**
 * The role's proposals for its own settings (detail.learn): at most one, and
 * only what the runner's learn() finds in the business's own numbers. A
 * runner without learn(), or a read that fails, proposes nothing.
 */
export async function learnFor(ctx, runner) {
  if (typeof runner.learn !== 'function') return [];
  try {
    const out = await runner.learn(ctx);
    return Array.isArray(out) ? out.filter((p) => p && typeof p.var === 'string' && typeof p.reason === 'string' && p.reason).slice(0, 1) : [];
  } catch (err) {
    console.warn(`[role-run] ${ctx.roleKeys?.join(',')} proposed nothing (its numbers were not read): ${err?.message}`);
    return [];
  }
}

/** Read the drafts' decisions, send out any approved one not out yet, and say where the run stands. */
export async function standing(ctx, runner, refs, { credits = null, heldWords = null, heldReason = null, decidedBy = 'owner' } = {}) {
  const agentName = AGENTS[runner.agentKey];
  let states = await runner.states(ctx, refs);
  // A chat run's yes already did what Needs you's Approve does (see the head).
  const approved = ctx.chat ? [] : states.filter((s) => s.state === 'approved');
  for (const s of approved) {
    const out = await runner.publish(ctx, s, { inAdvance: false });
    if (out && out.ok === false) { heldWords = heldWords || out.words || out.message; heldReason = heldReason || (out.held ? 'guardrail' : (out.error || 'not_out')); }
  }
  if (approved.length) states = await runner.states(ctx, refs);
  const pending = states.filter((s) => s.state === 'pending' || s.state === 'approved');
  if (pending.length) {
    return {
      final: false,
      answer: heldAnswer(ctx.roleKeys, 'drafted', heldWords || pending.find((s) => s.words)?.words || WORDS.waiting(agentName), {
        refs, credits, reason: heldReason || pending.find((s) => s.reason)?.reason || 'waiting_for_you',
      }),
    };
  }
  const out = states.filter((s) => s.state === 'published');
  const result = { items: out.map((s) => ({ ref: String(s.ref), ...(s.result || {}) })) };
  if (out.length) {
    const learn = await learnFor(ctx, runner);
    return {
      final: true,
      answer: {
        ok: true, outcome: runner.outcomeWord, message: runner.words.out(out.length),
        detail: detailOf(ctx.roleKeys, { refs, result, credits, extra: { decision: 'approved', decided_by: decidedBy, ...(learn.length ? { learn } : {}) } }),
      },
    };
  }
  return {
    final: true,
    answer: { ok: true, outcome: 'nothing', end: true, message: WORDS.ownerSaidNo(agentName), detail: detailOf(ctx.roleKeys, { refs, result, credits, reason: 'owner_said_no', extra: { decision: 'skipped' } }) },
  };
}

/**
 * The step.
 * @param {object} p      parseRoleBody(body)
 * @param {object} deps   { pool | getPool, runners: { [roleKey]: runner }, getEntitlements, holds?, ...runner seams }
 */
export async function runRoleStep(p, deps) {
  const holds = deps.holds || holdsMod;
  const runner = p.roleKeys.length ? deps.runners[p.roleKeys[0]] : null;
  if (!runner || p.roleKeys.some((k) => deps.runners[k] !== runner)) return fail('unknown_role', WORDS.unknownRole(p.rawRole || '(none)'), false);
  if (!p.flowRunId || !p.nodeId) return fail('bad_request', WORDS.noRun, false);
  const agentName = AGENTS[runner.agentKey];
  // A product-wide kill switch answers before anything is read.
  if (runner.kill) {
    const killed = await runner.kill({ ...p, deps });
    if (killed) return killed;
  }
  // The chat's yes: its signed action id and the person, before anything is read.
  const refusedYes = chatYesRefusal(p, deps.env || process.env, deps.now ? deps.now() : Date.now());
  if (refusedYes) return refusedYes;
  const pool = deps.pool || await deps.getPool();
  const ctx = { ...p, pool, deps };

  // 1. The hold: what this step already did.
  let hold = await holds.readHold(pool, p.flowRunId, p.nodeId);
  if (hold && String(hold.tenant_id).toLowerCase() !== String(p.tenantId).toLowerCase()) return fail('bad_request', WORDS.noRun, false);
  if (hold?.status === 'done') {
    // A draft that stopped in the background: answered once, then let go, so
    // the engine's retry drafts afresh.
    const once = holds.onceAnswer(hold);
    if (once) {
      await holds.clearHold(pool, hold.hold_id);
      return once;
    }
    let prior = null;
    try { prior = JSON.parse(hold.answer_json || 'null'); } catch { prior = null; }
    if (prior && typeof prior === 'object') return { ...prior, detail: { ...(prior.detail || {}), duplicate: true } };
  }
  // A yes with no draft waiting is refused: it never drafts a new piece.
  if (p.chatYes && hold?.status !== 'pending') return fail('nothing_waiting', WORDS.nothingWaiting(agentName), false);
  if (hold?.status === 'pending') {
    ctx.roleKeys = String(hold.role_key || '').split(',').filter(Boolean);
    const refs = holds.refsOf(hold);
    const said = p.chatYes ? await chatYes(ctx, runner, refs) : {};
    const s = await standing(ctx, runner, refs, { credits: hold.credits, heldWords: said.heldWords || null, heldReason: said.heldReason || null });
    const answer = said.yes ? { ...s.answer, detail: { ...s.answer.detail, yes: said.yes } } : s.answer;
    if (s.final) await holds.markDone(pool, hold.hold_id, { answer });
    return withPreview(ctx, runner, answer);
  }
  if (hold?.status === 'drafting') {
    if (!holds.draftingStale(hold)) {
      const keys = String(hold.role_key || '').split(',').filter(Boolean);
      return draftingAnswer(keys.length ? keys : p.roleKeys, agentName, hold.created_at || null);
    }
    await holds.dropHold(pool, hold.hold_id);
    hold = null;
  }

  // 2. The plan, before anything is read or spent.
  let payload = null;
  try {
    const read = deps.getEntitlements || (await import('../entitlements.js')).getEntitlements;
    payload = await read(p.tenantId);
  } catch (err) {
    console.warn(`[role-run] the plan for ${p.tenantId} was not read: ${err?.message}`);
    payload = null;
  }
  const plan = planFor(payload, p.roleKeys);
  if (plan.answer) return plan.answer;
  ctx.roleKeys = plan.go;

  // 3. The roles' switches.
  const job = await runner.job(ctx);
  if (!job || job.ok !== true) {
    if (job?.off) {
      return {
        ok: true, skipped: true, outcome: 'nothing',
        message: job.words || WORDS.roleOff(agentName, ROLES[ctx.roleKeys[0]]?.name || ctx.roleKeys[0]),
        detail: detailOf(ctx.roleKeys, { reason: 'role_off' }),
      };
    }
    return job?.answer || fail('job_state_unreadable', WORDS.jobUnreadable(agentName), true);
  }
  ctx.job = job;

  // 4. The playbook run, once per run + step, in the background (see the head).
  if (!(await holds.claimHold(pool, p, { roleKey: ctx.roleKeys.join(',') }))) return draftingAnswer(ctx.roleKeys, agentName);
  hold = await holds.readHold(pool, p.flowRunId, p.nodeId);
  const holdId = hold?.hold_id;
  if (holdId === undefined || holdId === null) return fail('hold_unreadable', WORDS.holdUnreadable, true);
  const defer = typeof deps.defer === 'function' ? deps.defer : defaultDefer;
  defer(() => draftInBackground(ctx, runner, holds, holdId).catch((err) => {
    console.error(`[role-run] ${ctx.roleKeys.join(',')} for ${p.tenantId}, flow run ${p.flowRunId}: the background draft failed: ${err?.message}`);
  }));
  return draftingAnswer(ctx.roleKeys, agentName);
}

/**
 * What a draft comes to, with the hold moved to match: the drafts (pending,
 * then the decision), nothing (done), or a refusal (failed: true; the caller
 * keeps it for one answer).
 * @returns {Promise<{ answer: object, failed?: boolean }>}
 */
export async function settle(ctx, runner, holds, holdId, drafted) {
  const { pool } = ctx;
  if (drafted.fail || drafted.outOfCredits || drafted.unconfirmed) {
    if (drafted.outOfCredits) return { failed: true, answer: heldAnswer(ctx.roleKeys, 'nothing', OUT_OF_CREDITS, { reason: 'out_of_credits' }) };
    if (drafted.unconfirmed) return { failed: true, answer: heldAnswer(ctx.roleKeys, 'nothing', drafted.unconfirmed, { reason: 'plan_unconfirmed' }) };
    return { failed: true, answer: fail(drafted.fail.error, drafted.fail.message, drafted.fail.retry) };
  }
  const refs = (drafted.refs || []).filter((r) => r !== null && r !== undefined).map(String);
  const credits = await holds.creditsSince(pool, { tenantId: ctx.tenantId, roleKeys: ctx.roleKeys, holdId });
  if (!refs.length) {
    const answer = { ok: true, outcome: 'nothing', message: drafted.nothing || runner.words.nothing, detail: detailOf(ctx.roleKeys, { result: drafted.result || null, credits }) };
    await holds.markDone(pool, holdId, { answer, refs: [], credits });
    return { answer };
  }
  await holds.markPending(pool, holdId, { refs, credits });

  // 5. The decision: ARION's runners decide it themselves (the role's mode,
  // the plan's automatic_allowed, the checks, the guardrail library at every
  // door); what is left waiting is read from the drafts.
  // Anything out already in this first draft went out by itself (Automatic).
  const s = await standing(ctx, runner, refs, { credits, heldWords: drafted.heldWords || null, heldReason: drafted.heldReason || null, decidedBy: 'automatic' });
  if (s.final) await holds.markDone(pool, holdId, { answer: s.answer });
  return { answer: s.answer };
}

/**
 * The background draft: the playbook run, the hold moved to what it came to,
 * then the drafted wake-up (holds.wakeFlow: never throws, logged on failure).
 */
export async function draftInBackground(ctx, runner, holds, holdId) {
  const { pool } = ctx;
  const agentName = AGENTS[runner.agentKey];
  let out;
  try {
    out = await settle(ctx, runner, holds, holdId, await runner.draft(ctx));
  } catch (err) {
    console.error(`[role-run] ${ctx.roleKeys.join(',')} for ${ctx.tenantId}, flow run ${ctx.flowRunId}: the draft stopped: ${err?.message}`);
    out = { failed: true, answer: fail('draft_failed', WORDS.stopped(agentName), true) };
  }
  if (out.failed) {
    try {
      await holds.markOnce(pool, holdId, { answer: out.answer });
    } catch (err) {
      console.error(`[role-run] flow run ${ctx.flowRunId} step ${ctx.nodeId}: the stopped draft was not kept (${err?.message}); the claim is let go.`);
      await holds.dropHold(pool, holdId).catch(() => {});
    }
  }
  // Ask ARGUS polls the step itself; its run is not a flow run to wake.
  if (!ctx.chat) await holds.wakeFlow(pool, { holdId, flowRunId: ctx.flowRunId, nodeId: ctx.nodeId, drafted: true }, { env: ctx.deps.env, fetchImpl: ctx.deps.fetchImpl, sleep: ctx.deps.sleep });
  // Runs itself (9 Nov 2026): drafts left waiting for the owner's OK reach their
  // phone, once per draft (lib/contentAgent/postsPush.js). After the wake-up, so
  // the flow never waits on a phone. Not for Ask ARGUS: the owner is in the chat.
  // A push that fails is logged and returned on the side; the draft stands.
  if (!ctx.chat && !out.failed) {
    const notify = ctx.deps.notifyPosts || notifyPostsWaiting;
    try {
      await notify({ pool, tenantId: ctx.tenantId, source: 'run' });
    } catch (err) {
      console.warn(`[role-run] flow run ${ctx.flowRunId}: the posts notification failed: ${err?.message}`);
    }
  }
  return out.answer;
}

export default { runRoleStep, parseRoleBody, chatYesRefusal, planFor, standing, settle, draftInBackground, learnFor, heldAnswer, draftingAnswer, detailOf, WORDS };
