// lib/contentPlan/planMonthDoor.js - "Plan my December posts" from Ask IDA
// (D-IDA-PLAN-REQUEST-GOT-DRAFT-PICKER, 20 Nov 2026).
//
// Brandon in Ask IDA (Content project): "We need to plan my December posts.
// This should cover How-to videos ... shaping our SEO & GEO series ... around
// videos on getida.ai ... the social media posts I would like more styled
// infographic style posts". IDA answered with a picker of four November drafts.
// A request to PLAN a month now reaches ARION's month planner, the same one
// as Plan next month on the Plan tab (lib/contentPlan/planner.js proposePlan),
// with the owner's own words as the month's direction.
//
//   social.month_plan  (POST /internal/argus/actions/social.month_plan, the
//                      ARGUS door: token, body and answer as every door)
//     input { month: 'YYYY-MM' (default next month), roles: ['arion.blog',
//             'arion.social'] (default both), direction: the owner's words,
//             project_instructions?: the Ask IDA project's instructions }
//     Answers AT ONCE (the door has 30 seconds; a plan takes a minute or two
//     a role): the plan is made in the background, Blog Posts first (Social
//     reads the blog plan's Take days), each saved as PROPOSED rows on its
//     Plan tab, and Ask IDA's chat shows each part as it lands (planStatus).
//     Rows already proposed for that month are replaced (the card says so
//     before the yes); approved or written rows stay. NOTHING is written,
//     scheduled or published here: the owner approves in the chat or the tab.
//
// The same key twice answers the first answer and plans once; a second ask
// for the same business and month while one is planning JOINS the run that is
// planning (D-IDA-CONTENT-PLAN-NOT-IN-CHAT, 20 Nov 2026: Brandon opened the Plan
// tab while the door planned December, saw "Nothing is planned for December yet",
// pressed Plan next month, and a second plan without his words replaced the
// first 7 seconds after it landed, 30 more credits). The Plan tab's propose
// route joins through startRun() too, and GET /arion/content-plan says what is
// planning (planStatus) so the chat and the tab show the run, never an empty
// month.

import { proposePlan as defaultProposePlan, nextMonth, directionOf } from './planner.js';
import { timeZoneFor as defaultTimeZoneFor, loadLayers as defaultLoadLayers } from './layers.js';
import { planSchemaReady as defaultSchemaReady } from './store.js';
import { briefFor as seamBriefFor } from '../teamSeam.js';
import { localParts } from '../businessTimeZone.js';
import { planPlaybookFor } from './standardPlaybook.js';
import { refuse } from '../websiteBuilder/argusWebsite.js';

export const PLAN_ROLES = Object.freeze(['arion.blog', 'arion.social']);
const ROLE_NAMES = Object.freeze({ 'arion.blog': 'Blog Posts', 'arion.social': 'Social Media' });
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** How long a key's answer is kept (a repeat inside it plans nothing). */
const KEY_TTL_MS = 6 * 60 * 60 * 1000;

/** Where each role's month plan is (the Portal's agent page, Plan tab). */
export const PLAN_LINKS = Object.freeze({
  'arion.blog': { label: 'Open the Blog Posts plan', href: '/app/services/argus_agent_arion?role=arion.blog&tab=plan' },
  'arion.social': { label: 'Open the Social Media plan', href: '/app/services/argus_agent_arion?role=arion.social&tab=plan' },
});

/** "2026-12" -> "December 2026". PURE. */
export function monthWords(month) {
  const m = MONTH.exec(String(month || ''));
  return m ? `${MONTH_NAMES[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}` : String(month || '');
}

/** "Blog Posts and Social Media". PURE. */
export function rolesWords(roles) {
  const names = roles.map((r) => ROLE_NAMES[r] || r);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0] || '';
}

/** The door's input, checked: { month|null, roles, direction, projectInstructions } or { problem }. PURE. */
export function readPlanInput(input) {
  const i = input && typeof input === 'object' ? input : {};
  const month = i.month == null || i.month === '' ? null : String(i.month).trim();
  if (month && !MONTH.test(month)) return { problem: 'Choose the month as YYYY-MM.' };
  const asked = Array.isArray(i.roles) ? [...new Set(i.roles.map(String))] : [];
  if (asked.some((r) => !PLAN_ROLES.includes(r))) return { problem: 'Choose Blog Posts or Social Media.' };
  // Blog first: the Social plan reads the blog plan's Take days (planner.js).
  const roles = (asked.length ? asked : [...PLAN_ROLES]).sort((a, b) => PLAN_ROLES.indexOf(a) - PLAN_ROLES.indexOf(b));
  return { month, roles, direction: directionOf(i.direction), projectInstructions: directionOf(i.project_instructions) };
}

/** What runs where (tests replace these). */
export const planMonthDeps = {
  getServicesPool: async () => (await import('../../db/servicesPool.js')).getServicesPool(),
  briefFor: seamBriefFor,
  timeZoneFor: defaultTimeZoneFor,
  planSchemaReady: defaultSchemaReady,
  proposePlan: defaultProposePlan,
  /**
   * Which of these roles has nothing to plan from (no Playbook of the owner's own AND no standard set: ARION not set up
   * for it): roleKeys. The standard set is enough to plan from (D-ARION-PLAN-STANDARD-SET-1210). A role whose knowledge
   * could not be read is not listed (the run says so itself).
   */
  rolesWithoutPlaybook: async ({ pool, tenantId, roles, brief }) => {
    const missing = [];
    for (const roleKey of roles) {
      const layers = await defaultLoadLayers({ pool, tenantId, roleKey, brief }).catch(() => null);
      if (!layers?.knowledge?.ok || layers.knowledge.playbookMd) continue;
      if (!(await planPlaybookFor({ tenantId, roleKey, layers }))) missing.push(roleKey);
    }
    return missing;
  },
  now: () => new Date(),
};
const deps = planMonthDeps;

/** Answers by key, the runs planning now and the runs just finished (business:month). In this process only (one instance). */
const answered = new Map();
const running = new Map();
const finished = new Map();
/** How long a finished run's outcome is said (the chat's progress lines, the tab's note). */
const FINISHED_TTL_MS = 60 * 60 * 1000;
/** For tests. */
export function forgetPlanRuns() { answered.clear(); running.clear(); finished.clear(); }
const runKeyOf = (tenantId, month) => `${String(tenantId).toLowerCase()}:${month}`;
/** The run for a business's month while it is planning (a Promise), or null. For tests and the status line. */
export function runningPlan(tenantId, month) { return running.get(runKeyOf(tenantId, month))?.promise || null; }

/** One role's line: "Blog Posts" waiting / planning / done (rows) / failed (words). PURE. */
function roleLine(run, roleKey) {
  const st = run.states.get(roleKey) || { state: 'waiting' };
  return { roleKey, name: ROLE_NAMES[roleKey] || roleKey, state: st.state, rows: st.rows ?? null, words: st.words ?? null };
}

/**
 * What is planning for a business's month, or what finished in the last hour:
 * { running, source, started_at, finished_at, roles: [{ roleKey, name, state: waiting|planning|done|failed, rows, words }] }
 * or null (nothing planned from here lately, or the server started since).
 */
export function planStatus(tenantId, month) {
  const key = runKeyOf(tenantId, month);
  const run = running.get(key) || finished.get(key) || null;
  if (!run) return null;
  if (!running.has(key) && run.finishedAt && Date.now() - run.finishedAt > FINISHED_TTL_MS) { finished.delete(key); return null; }
  return {
    running: running.has(key), source: run.source,
    started_at: new Date(run.startedAt).toISOString(), finished_at: run.finishedAt ? new Date(run.finishedAt).toISOString() : null,
    roles: run.roles.map((r) => roleLine(run, r)),
  };
}

const FAILED_WORDS = "ARION couldn't plan it just now. Nothing was saved. Try again in a minute.";

/**
 * Plan a business's month for some roles, one role after the other, or JOIN the run planning it now.
 * planRole(roleKey) -> the plan ({ items, dropped, notes }); a role's failure is kept and the next still runs.
 * A role the running run does not cover is planned after it, in a run of its own.
 * @returns {{ run, joined: boolean, promise: Promise<Array<{ roleKey, ok, rows?, plan?, code?, words?, error? }>> }}
 */
export function startRun({ tenantId, month, roles, planRole, source = 'ida' }) {
  const key = runKeyOf(tenantId, month);
  const now = running.get(key);
  if (now && roles.every((r) => now.roles.includes(r))) return { run: now, joined: true, promise: now.promise };
  const before = now ? now.promise.catch(() => {}) : Promise.resolve();
  const run = { roles: [...roles], states: new Map(roles.map((r) => [r, { state: 'waiting' }])), startedAt: Date.now(), finishedAt: null, source, promise: null };
  run.promise = before.then(async () => {
    running.set(key, run);
    const results = [];
    for (const roleKey of roles) {
      run.states.set(roleKey, { state: 'planning' });
      try {
        const plan = await planRole(roleKey);
        const rows = plan?.items?.length || 0;
        run.states.set(roleKey, { state: 'done', rows });
        results.push({ roleKey, ok: true, rows, dropped: plan?.dropped?.length || 0, plan });
        console.log(`[content-plan run] ${tenantId} ${month} ${roleKey}: ${rows} rows proposed (${source})`);
      } catch (err) {
        const words = err?.name === 'PlanError' && err.message ? err.message : FAILED_WORDS;
        run.states.set(roleKey, { state: 'failed', words });
        results.push({ roleKey, ok: false, code: err?.code || 'plan_failed', words, error: err });
        console.error(`[content-plan run] ${tenantId} ${month} ${roleKey} not planned: ${err?.code || ''} ${err?.message || err}`);
      }
    }
    return results;
  }).finally(() => {
    run.finishedAt = Date.now();
    if (running.get(key) === run) running.delete(key);
    finished.set(key, run);
  });
  // Seen as planning at once, so a third ask joins this one.
  if (!now) running.set(key, run);
  run.promise.catch(() => {});
  return { run, joined: false, promise: run.promise };
}

/** social.month_plan (see the head). */
export async function planMonth(b) {
  const read = readPlanInput(b.input);
  if (read.problem) return refuse(400, 'bad_request', read.problem);
  if (!read.direction) return refuse(400, 'no_direction', 'Tell IDA what the month should cover first.');
  const key = b.key ? `${String(b.tenantId).toLowerCase()}:${b.key}` : null;
  const kept = key ? answered.get(key) : null;
  if (kept && kept.until > Date.now()) return kept.answer;

  const pool = await deps.getServicesPool();
  if (!(await deps.planSchemaReady(pool))) return refuse(409, 'plan_not_ready', "The month plan isn't switched on for your account yet.");
  const brief = await deps.briefFor(b.tenantId).catch(() => null);
  const tz = await deps.timeZoneFor(pool, b.tenantId, brief?.ok ? brief.brief : null);
  const now = deps.now();
  const month = read.month || nextMonth(tz, now);
  if (month < localParts(now, tz).month) return refuse(400, 'past_month', `${monthWords(month)} is over. Choose this month or a later one.`);

  // Not set up = said NOW, as a refusal (Codex r10 write-this-months-posts, 9 Dec 2026: the door answered "ARION is planning
  // ... now", the status said Done, and the plan then failed with "set ARION up first"). Nothing is started.
  const missing = brief?.ok && deps.rolesWithoutPlaybook ? await deps.rolesWithoutPlaybook({ pool, tenantId: b.tenantId, roles: read.roles, brief: brief.brief }).catch(() => []) : [];
  if (missing.length) {
    return {
      ...refuse(409, 'arion_not_set_up', `ARION can't plan ${monthWords(month)} yet: it isn't set up for ${rolesWords(missing)}. What's missing: its Playbook, your way of working that the plan follows. Nothing was planned or saved. Set it up from its page (Set up ARION: Answer a few questions under How it learns your business), then ask again.`, { month, missing }),
      links: missing.map((r) => ({ label: `Set up ARION: ${ROLE_NAMES[r] || r}`, href: `/app/services/argus_agent_arion?role=${r}` })),
    };
  }

  const { joined } = startRun({
    tenantId: b.tenantId, month, roles: read.roles, source: 'ida',
    planRole: (roleKey) => deps.proposePlan({ pool, tenantId: b.tenantId, userId: b.actor?.ownerUserId || null, roleKey, month, direction: read.direction, projectInstructions: read.projectInstructions }),
  });

  // The chat shows the plan as it lands (Ask IDA's content_plan card, D-IDA-CONTENT-PLAN-NOT-IN-CHAT); the Plan tab is the full view.
  const answer = {
    status: 200, ok: true,
    summary: joined
      ? `ARION is already planning ${monthWords(month)} for ${rolesWords(read.roles)}. It shows here as each part is done, so nothing is planned twice.`
      : `ARION is planning ${monthWords(month)} for ${rolesWords(read.roles)} now, with your direction, following each Playbook. `
        + 'Each part shows here as it is done, as proposed rows: keep, change or remove any row, then press Write these drafts. '
        + 'Nothing is written, scheduled or published until you do.',
    // The link opens the month it says, not next month (Codex r7 content-plan-pieces, 9 Dec 2026).
    links: read.roles.map((r) => ({ ...PLAN_LINKS[r], href: `${PLAN_LINKS[r].href}&month=${month}` })),
    undo: null,
    data: { month, roles: read.roles, planning: true, joined, direction_kept: !joined },
  };
  if (key) answered.set(key, { until: Date.now() + KEY_TTL_MS, answer });
  return answer;
}

export default { planMonth, readPlanInput, monthWords, rolesWords, PLAN_ROLES, PLAN_LINKS, planMonthDeps, forgetPlanRuns, runningPlan, planStatus, startRun };
