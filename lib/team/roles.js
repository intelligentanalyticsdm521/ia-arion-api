// lib/team/roles.js — the platform agents and their roles.
//
// SCOPE_PLATFORM_AGENTS_2026-10-15 section 2.1. An agent is a product employee
// (ARION, SPARK, OLIVER, STELLA, ARGUS); a role is one job it does. The keys
// are platform-api's (core.team_employee, core.team_job), renamed by its
// phase-A migration from the old employees (web, marketer, office, bookkeeper)
// and the old jobs each role absorbs. Display names are the product names.
//
// A DECLARED COPY of LUMEN src/lib/team/roles.js and oliver-api
// lib/agents/roles.js (same keys, same words; ESM here, CommonJS in LUMEN).
// Change all three.
//
// DEPLOY WINDOW (delete in phase B): ABSORBED lists the old job keys each role
// took over, so a database the rename migration has not reached yet still
// answers under the new key (lib/team/jobState.js reads both). Nothing else
// may read an old key.

/** employee_key -> the name on screen. */
export const AGENTS = Object.freeze({
  arion: "ARION",
  spark: "SPARK",
  oliver: "OLIVER",
  stella: "STELLA",
  argus: "ARGUS",
});

/** job_key -> { agent, name, absorbs }. */
/**
 * THE ONE TABLE of IDA's managers' names and their plan pages' titles in this repo (Brandon, 17 Nov 2026; the same
 * table as platform-api lib/team/managers.js MANAGER_NAMES). A rename is one line here.
 *   ARION  Digital Brand Manager / Digital Brand Strategy
 *   SPARK  Growth Manager / Growth Strategy (not Growth Analyst, not Growth Strategist)
 *   OLIVER Operations Manager / Operations Strategy, STELLA Finance Manager / Financial Strategy (all four final, 17 Nov)
 */
export const MANAGER_NAMES = Object.freeze({
  arion: Object.freeze({ name: "Digital Brand Manager", plan: "Digital Brand Strategy" }),
  spark: Object.freeze({ name: "Growth Manager", plan: "Growth Strategy" }),
  oliver: Object.freeze({ name: "Operations Manager", plan: "Operations Strategy" }),
  stella: Object.freeze({ name: "Finance Manager", plan: "Financial Strategy" }),
});

export const ROLES = Object.freeze({
  "arion.seo": Object.freeze({ agent: "arion", name: "SEO", absorbs: Object.freeze(["arion.seo_fixes"]) }),
  "arion.social": Object.freeze({ agent: "arion", name: "Social Media", absorbs: Object.freeze(["arion.social_posts", "arion.google_posts"]) }),
  "arion.blog": Object.freeze({ agent: "arion", name: "Blog Posts", absorbs: Object.freeze(["arion.blog_posts"]) }),
  "arion.reviews": Object.freeze({ agent: "arion", name: "Reviews", absorbs: Object.freeze(["arion.review_replies"]) }),
  // SE Marketing and Social Marketing are ARION (Brandon, 10 Nov 2026: "ARION is all digital presence"); platform migration 166 (built as 136) moved the keys.
  "arion.paid_social": Object.freeze({ agent: "arion", name: "Social Marketing", absorbs: Object.freeze(["spark.paid_social"]) }),
  "arion.sem": Object.freeze({ agent: "arion", name: "SE Marketing", absorbs: Object.freeze(["spark.sem"]) }),
  "spark.bulk": Object.freeze({ agent: "spark", name: "Bulk Marketing", absorbs: Object.freeze(["spark.winback", "spark.campaign_from_brief", "spark.lead_digest"]) }),
  "spark.promotions": Object.freeze({ agent: "spark", name: "Promotions", absorbs: Object.freeze([]) }),
  "oliver.outreach": Object.freeze({ agent: "oliver", name: "Customer Outreach", absorbs: Object.freeze(["oliver.quote_payment_followups", "oliver.review_asks"]) }),
  "oliver.assistant": Object.freeze({ agent: "oliver", name: "Virtual Assistant", absorbs: Object.freeze(["spark.inquiry_reply"]) }),
  "oliver.scheduling": Object.freeze({ agent: "oliver", name: "Scheduling", absorbs: Object.freeze(["oliver.crew_suggestions"]) }),
  "argus.research": Object.freeze({ agent: "argus", name: "Research", absorbs: Object.freeze([]) }),
  // IDA as your manager (16 Nov 2026, platform-api lib/team/managers.js, migration 192): one manager per product, IDA
  // Ultra since 17 Nov 2026. Names from the one table, MANAGER_NAMES above.
  "arion.manager": Object.freeze({ agent: "arion", name: MANAGER_NAMES.arion.name, absorbs: Object.freeze([]) }),
  "spark.manager": Object.freeze({ agent: "spark", name: MANAGER_NAMES.spark.name, absorbs: Object.freeze([]) }),
  "oliver.manager": Object.freeze({ agent: "oliver", name: MANAGER_NAMES.oliver.name, absorbs: Object.freeze([]) }),
  "stella.manager": Object.freeze({ agent: "stella", name: MANAGER_NAMES.stella.name, absorbs: Object.freeze([]) }),
});

/** Old job key -> the role that absorbed it (deploy window only). */
export const ABSORBED = Object.freeze(Object.fromEntries(
  Object.entries(ROLES).flatMap(([role, r]) => r.absorbs.map((old) => [old, role])),
));

/** A role key, or the role an old key moved to; null when it is neither. */
export function roleKeyOf(key) {
  const k = String(key || "");
  if (Object.prototype.hasOwnProperty.call(ROLES, k)) return k;
  return ABSORBED[k] || null;
}

/** The agent a role belongs to (employee_key), or null. */
export function agentOf(roleKey) {
  return ROLES[roleKeyOf(roleKey)]?.agent || null;
}

/** The role keys plus every old key they absorbed, for the deploy-window read. */
export function withAbsorbedKeys(roleKeys) {
  const out = new Set();
  for (const k of roleKeys || []) {
    out.add(String(k));
    for (const old of ROLES[k]?.absorbs || []) out.add(old);
  }
  return [...out];
}

/** "SPARK" for spark; the key itself when unknown (never a blank). */
export function agentName(agentKey) {
  return AGENTS[agentKey] || String(agentKey || "");
}

/** Where an owner finds an agent's roles: "ARGUS → Agents → SPARK". */
export function agentPath(agentKey) {
  return `ARGUS → Agents → ${agentName(agentKey)}`;
}
