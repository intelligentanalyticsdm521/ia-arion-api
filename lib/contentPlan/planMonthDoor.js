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
//     Plan tab. Rows already proposed for that month are replaced (as Plan
//     next month does); approved or written rows stay. NOTHING is written,
//     scheduled or published here: the owner approves on the Plan tab.
//
// The same key twice answers the first answer and plans once; a second ask
// for the same business and month while one is planning is told so.

import { proposePlan as defaultProposePlan, nextMonth, directionOf } from './planner.js';
import { timeZoneFor as defaultTimeZoneFor } from './layers.js';
import { planSchemaReady as defaultSchemaReady } from './store.js';
import { briefFor as seamBriefFor } from '../teamSeam.js';
import { localParts } from '../businessTimeZone.js';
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
  now: () => new Date(),
};
const deps = planMonthDeps;

/** Answers by key, and the months planning now (business:month). In this process only. */
const answered = new Map();
const running = new Map();
/** For tests. */
export function forgetPlanRuns() { answered.clear(); running.clear(); }
/** The run for a business's month while it is planning (a Promise), or null. For tests and the status line. */
export function runningPlan(tenantId, month) { return running.get(`${String(tenantId).toLowerCase()}:${month}`) || null; }

/** Plan the roles one after the other; each role's failure is logged and the next still runs. */
async function planRoles({ pool, tenantId, userId, month, roles, direction, projectInstructions }) {
  const results = [];
  for (const roleKey of roles) {
    try {
      const plan = await deps.proposePlan({ pool, tenantId, userId, roleKey, month, direction, projectInstructions });
      results.push({ roleKey, ok: true, rows: plan.items?.length || 0, dropped: plan.dropped?.length || 0 });
      console.log(`[social.month_plan] ${tenantId} ${month} ${roleKey}: ${plan.items?.length || 0} rows proposed`);
    } catch (err) {
      results.push({ roleKey, ok: false, code: err?.code || 'plan_failed', words: err?.message || null });
      console.error(`[social.month_plan] ${tenantId} ${month} ${roleKey} not planned: ${err?.code || ''} ${err?.message || err}`);
    }
  }
  return results;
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

  const runKey = `${String(b.tenantId).toLowerCase()}:${month}`;
  if (running.has(runKey)) return refuse(409, 'already_planning', `ARION is already planning ${monthWords(month)}. It shows on the Plan tab in a minute or two.`);

  const run = planRoles({ pool, tenantId: b.tenantId, userId: b.actor?.ownerUserId || null, month, roles: read.roles, direction: read.direction, projectInstructions: read.projectInstructions })
    .finally(() => running.delete(runKey));
  running.set(runKey, run);
  run.catch(() => {});

  const answer = {
    status: 200, ok: true,
    summary: `ARION is planning ${monthWords(month)} for ${rolesWords(read.roles)} now, with your direction, following each Playbook. `
      + `The plan shows on the Plan tab in a few minutes as proposed rows: change or remove any row, then press Write these drafts. `
      + `Nothing is written, scheduled or published until you do. Rows already proposed for ${monthWords(month)} are replaced; approved ones stay.`,
    links: read.roles.map((r) => PLAN_LINKS[r]),
    undo: null,
    data: { month, roles: read.roles, planning: true, direction_kept: true },
  };
  if (key) answered.set(key, { until: Date.now() + KEY_TTL_MS, answer });
  return answer;
}

export default { planMonth, readPlanInput, monthWords, rolesWords, PLAN_ROLES, PLAN_LINKS, planMonthDeps, forgetPlanRuns, runningPlan };
