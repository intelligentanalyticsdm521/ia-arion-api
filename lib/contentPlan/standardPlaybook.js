// lib/contentPlan/standardPlaybook.js - the standard set as the Playbook a month is planned from.
//
// D-ARION-PLAN-STANDARD-SET-1210 (DEV 10 Dec 2026, Summit Lawn, Social > Plan > Plan next month): the banner said
// "Playbook: Version 1, the standard set" and the plan refused with "it has no Playbook". Both read a real thing:
// the banner the role's job description (core.team_job_playbook_version, the platform's starter, which every role
// runs on until the owner sets up their own), the planner only the owner's own Playbook (core.agent_document). The
// standard set says how many posts a week, the time they go out, the steps and what is never done: enough to plan a
// month from, and the writer already writes every planned piece from it. So with no Playbook of the owner's own the
// month is planned from the standard set, and the plan's notes say so. The owner's own Playbook always wins.
//
// No business's process is written here: the text is the job description's own words and numbers.

import { jobsOn as seamJobsOn } from '../teamSeam.js';

const DAY_NAMES = Object.freeze({ mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' });
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : null);
const list = (v) => (Array.isArray(v) ? v.map((x) => String(x || '').trim()).filter(Boolean) : []);

/** A var's value for this business: its own setting, else the job description's default. PURE. */
function varOf(def, vars, key) {
  if (vars && Object.prototype.hasOwnProperty.call(vars, key) && vars[key] !== null && vars[key] !== undefined) return vars[key];
  return def?.vars?.[key]?.default ?? null;
}

/**
 * The standard set as { playbookMd, playbookSettings, version } from a role's job state (lib/team/jobState.js:
 * { vars, playbook: { version, def } }), or null when it has no readable job description. PURE.
 */
export function standardPlaybookOf(jobState) {
  const def = jobState?.playbook?.def;
  if (!def || typeof def !== 'object' || !Array.isArray(def.steps)) return null;
  const vars = jobState.vars && typeof jobState.vars === 'object' ? jobState.vars : {};
  const version = num(jobState.playbook.version);
  const perWeek = num(varOf(def, vars, 'posts_per_week'));
  const time = String(varOf(def, vars, 'post_time') || '').trim();
  const leanTo = list(varOf(def, vars, 'seed_topics'));
  const steps = def.steps.map((s) => String(s?.words || '').trim()).filter(Boolean);
  const name = String(def.name || '').trim() || 'this role';
  const lines = [
    `# ${name}: the standard set${version ? ` (version ${version})` : ''}`,
    'The owner has not written their own way of working for this role yet, so this is the standard one every business starts with.',
    '',
    ...(perWeek ? [`- Posts a week: ${perWeek}, spread across the week.`] : []),
    ...(TIME.test(time) ? [`- Time of day it goes out: ${time}.`] : []),
    ...(leanTo.length ? [`- Topics to lean towards: ${leanTo.join('; ')}.`] : []),
    ...(steps.length ? ['', '## The steps', ...steps.map((s, i) => `${i + 1}. ${s}`)] : []),
  ];
  const settings = {
    ...(perWeek ? { posts_per_week: perWeek } : {}),
    ...(TIME.test(time) ? { post_time: time } : {}),
  };
  const day = DAY_NAMES[String(def.trigger?.day || '').toLowerCase()];
  if (day) lines.push('', `It runs every ${String(def.trigger?.every || 'week')} on ${day}; that is when it works, not a posting day.`);
  return { playbookMd: lines.join('\n'), playbookSettings: settings, version };
}

/** The note a plan made from the standard set carries, for the owner. */
export const STANDARD_SET_NOTE = (version) => `Planned from the standard set${version ? ` (version ${version})` : ''}, because you haven't set up your own way of working for this role yet. Set it up on this role's page (How it learns your business: Answer a few questions) and the next plan follows yours.`;

/**
 * The Playbook a month is planned from: the owner's own (layers.knowledge.playbookMd), else the standard set the role
 * runs on. → { playbookMd, playbookSettings, standard: boolean, version } or null (neither: the role is off, or its job
 * description could not be read). Never throws.
 */
export async function planPlaybookFor({ tenantId, roleKey, layers, deps = {} }) {
  const k = layers?.knowledge;
  if (k?.ok && k.playbookMd) return { playbookMd: k.playbookMd, playbookSettings: k.playbookSettings || {}, standard: false, version: k.version ?? null };
  if (!k?.ok) return null;
  try {
    const state = await (deps.jobsOn || seamJobsOn)([roleKey], { tenantId });
    if (!state?.ok || !(state.on instanceof Map)) return null;
    const job = state.on.get(String(tenantId).toUpperCase())?.get(roleKey) || null;
    const std = standardPlaybookOf(job);
    return std ? { ...std, standard: true } : null;
  } catch (err) {
    console.warn(`[content-plan] the standard set for ${tenantId} ${roleKey} could not be read: ${err.message}`);
    return null;
  }
}

export default { standardPlaybookOf, planPlaybookFor, STANDARD_SET_NOTE };
