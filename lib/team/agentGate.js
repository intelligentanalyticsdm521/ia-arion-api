// lib/team/agentGate.js - may this role go out BY ITSELF for this business?
//
// SCOPE_PLATFORM_AGENTS_2026-10-15 sections 0, 2.3 and 2.4 (Brandon, 15 Oct):
// each agent is a paid switch-on from Pro (a two-week trial of one agent on
// Pro counts as switched on), and Automatic needs the Business plan on the
// agent's product: on Pro every job waits for a human. Migration 060 kept
// mode = automatic on every role that had it, whatever the plan, and only the
// team PUT refused a new Automatic below Business. So the runner asks here,
// right before anything is published or posted on its own, and a role that
// may not go out by itself is HELD for approval (Needs you) with the reason.
//
// THE ANSWER is platform-api's entitlement answer (lib/entitlements.js
// getEntitlements, GET /internal/entitlements/:tenantId):
//   agents[agent].bought                        true = switched on (a hire, an
//                                               agency, a trial, the founder's
//                                               override); false = not
//   agents[agent].roles[role].automatic_allowed true = Business or above
// Nothing here decides a plan: it only reads the answer.
//
// UNDECIDED HOLDS. No answer, no agents node, or a null on either question is
// "we do not know", and a role never goes out on "we do not know": it waits,
// and says it could not confirm the plan. This is the send direction of the
// platform rule (undecided never sends); the draft is still written.
//
// A DECLARED COPY of LUMEN src/lib/team/agentGate.js (same rule, same words;
// ESM here, CommonJS in LUMEN). Change both.

import { getEntitlements as defaultGetEntitlements } from '../entitlements.js';
import { AGENTS, agentOf } from './roles.js';

/** Why a role that is set to Automatic waited, by reason (stored as held_reason). */
export const GATE_REASON = Object.freeze({
  NOT_BOUGHT: 'agent_not_bought',
  NEEDS_BUSINESS: 'automatic_needs_business',
  UNCONFIRMED: 'plan_unconfirmed',
});

/** The sentences an owner reads on Needs you. */
export const GATE_WORDS = Object.freeze({
  notBought: (agentKey) => `${AGENTS[agentKey] || String(agentKey || '').toUpperCase()} is not switched on for this business.`,
  needsBusiness: 'Automatic needs the Business plan.',
  unconfirmed: "I couldn't confirm your plan just now, so this waited for you.",
});

/**
 * Pure: may `roleKey` go out by itself, from one entitlement answer?
 * @returns {{ ok: true } | { ok: false, reason: string, words: string }}
 */
export function goesOutByItself(payload, roleKey) {
  const agentKey = agentOf(roleKey);
  const agent = agentKey ? payload?.agents?.[agentKey] : null;
  const unconfirmed = { ok: false, reason: GATE_REASON.UNCONFIRMED, words: GATE_WORDS.unconfirmed };
  if (!agent) return unconfirmed;
  if (agent.bought === false) return { ok: false, reason: GATE_REASON.NOT_BOUGHT, words: GATE_WORDS.notBought(agentKey) };
  if (agent.bought !== true) return unconfirmed;
  const role = agent.roles?.[roleKey];
  if (!role) return unconfirmed;
  if (role.automatic_allowed === false) return { ok: false, reason: GATE_REASON.NEEDS_BUSINESS, words: GATE_WORDS.needsBusiness };
  if (role.automatic_allowed !== true) return unconfirmed;
  return { ok: true };
}

/**
 * Ask platform-api, then decide. Never throws: a failed read is undecided,
 * and undecided holds.
 * @param {object} [deps] { getEntitlements } test seam
 */
export async function autoGate(tenantId, roleKey, deps = {}) {
  let payload = null;
  try {
    payload = await (deps.getEntitlements || defaultGetEntitlements)(tenantId);
  } catch (err) {
    console.warn(`[agent-gate] could not read the plan for ${tenantId}: ${err?.message}`);
    payload = null;
  }
  return goesOutByItself(payload, roleKey);
}

export default { GATE_REASON, GATE_WORDS, goesOutByItself, autoGate };
