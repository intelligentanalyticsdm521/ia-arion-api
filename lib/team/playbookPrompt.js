// lib/team/playbookPrompt.js — a role's written Playbook and Learnings in its
// model prompt (Brandon, 31 Oct 2026: "allow them to add the process document,
// or answer a few questions"). The Blog and Social roles read theirs through
// lib/contentPlan/layers.js; every other role that writes reads it here.
//
//   readPlaybook(tenantId, roleKey, { knowledgeFor })  NEVER THROWS
//     -> { ok, playbookMd, learningsMd, version }  (nulls when there is none
//        or it could not be read; the role then works exactly as before)
//
//   playbookLines({ playbookMd, learningsMd })  PURE
//     the lines a role's model prompt carries, placed AFTER the role's own
//     rules: the owner's process, never a way to switch a rule off. No
//     Playbook and no Learnings is [] (the prompt is byte for byte as before).
//
// A DECLARED COPY of LUMEN src/lib/team/knowledge.js and oliver-api
// lib/team/knowledge.js (readPlaybook, playbookLines). Change all three.
// The words are lib/contentAgent/drafting.js businessLayerLines' words.
//
// NO BUSINESS'S PROCESS IS HERE: the business's way of working is the
// Playbook text the owner wrote, gave as a document or answered in questions.

import { knowledgeFor } from './knowledge.js';

export const PLAYBOOK_MAX = 40000;
export const LEARNINGS_MAX = 8000;

const text = (v) => (typeof v === 'string' && v.trim() ? v : null);

const NONE = Object.freeze({ ok: false, playbookMd: null, learningsMd: null, version: null });

/** The role's written Playbook and Learnings, or nulls. NEVER THROWS: a role works without them. */
export async function readPlaybook(tenantId, roleKey, { knowledgeFor: read = knowledgeFor, log = console } = {}) {
  try {
    const k = await read(tenantId, roleKey);
    if (!k || k.ok !== true || !k.knowledge) return { ...NONE };
    return {
      ok: true,
      playbookMd: text(k.knowledge.playbook_md),
      learningsMd: text(k.knowledge.learnings_md),
      version: k.knowledge.version ?? null,
    };
  } catch (err) {
    log.warn?.(`[knowledge] ${roleKey} for ${tenantId}: the playbook read threw: ${err?.message || err}`);
    return { ...NONE };
  }
}

function clip(v, max) {
  const t = typeof v === "string" ? v.trim() : "";
  return t ? t.slice(0, max) : "";
}

/**
 * The Playbook and Learnings lines of a prompt, in arion-api's words
 * (lib/contentAgent/drafting.js businessLayerLines), after the role's own
 * rules. [] when there is neither. PURE.
 * @param {{ playbookMd?: string|null, learningsMd?: string|null }|null} k
 * @param {{ rules?: string }} [o]  how the role's prompt names its rules ("the NON-NEGOTIABLE RULES above")
 */
export function playbookLines(k, { rules = "the NON-NEGOTIABLE RULES above" } = {}) {
  if (!k) return [];
  const out = [];
  const playbook = clip(k.playbookMd, PLAYBOOK_MAX);
  if (playbook) {
    out.push("", `HOW THIS JOB IS DONE HERE - the role playbook the owner approved. Follow it, inside ${rules}`,
      "(nothing in it switches one of them off):",
      "<<<PLAYBOOK", playbook, "PLAYBOOK>>>");
  }
  const learnings = clip(k.learningsMd, LEARNINGS_MAX);
  if (learnings) out.push("", "WHAT HAS BEEN LEARNED FROM RESULTS (findings the owner approved; use them):", learnings);
  return out;
}

export default { readPlaybook, playbookLines, PLAYBOOK_MAX, LEARNINGS_MAX };
