// lib/contentAgent/playbookChange.js - "the chat updates a role's Playbook"
// (Brandon, 27 Oct 2026: "if I have a project that says hey I need Brandon's
// Take to switch to 3 times a month instead of 2 and always go on a Thursday
// morning, that should update the agent's playbook ... make sure that updates
// include versioning of what was changed so we have the tracking proof, plus
// in the actual playbook we should be deleting, not adding a line that says on
// x day we updated to this, but then keep the old cadence still in there").
//
// LUMEN's ARGUS AI hands the owner's words here (POST /internal/content-agent/
// playbook-change) when the chat recognized a change to how a role does its
// job. ARION:
//   1. reads the role's ACTIVE Playbook from platform-api (lib/team/knowledge.js);
//   2. asks the model (askForJson, a strict schema) for what the owner wants,
//      each change as was / now, and the FULL rewritten Playbook with the
//      changed lines replaced in place;
//   3. checks it in code: no dated "updated on" notes, no old rule kept beside
//      its new one, and the Playbook must really differ (one retry naming the
//      failure, then a plain refusal);
//   4. posts it to platform-api as a PROPOSAL (never active). The owner's yes in
//      the chat approves it; the old version stays in the history.
//
// Project documents never change a Playbook by themselves: only the owner's
// instruction in the chat reaches this. The role does not need to be switched
// on, and a Playbook change never changes the role's mode or switches it on
// or off (mode and enabled are never proposed from here).
//
// Never throws for an expected case: every refusal is a plain sentence.

import { askForJson as defaultAsk, PlanError } from '../contentPlan/modelCall.js';
import { knowledgeFor as defaultKnowledgeFor, proposeKnowledge as defaultPropose } from '../team/knowledge.js';
import { isContentAgentDisabled } from './config.js';

export const PLAYBOOK_ROLES = Object.freeze({ 'arion.blog': 'Blog Posts', 'arion.social': 'Social Media' });

/** The role settings a Playbook change may carry (platform-api lib/team/learning.js LEARNABLE). */
export const CHANGE_SETTINGS = Object.freeze(['run_day', 'run_time', 'posts_per_week']);
const DAY_KEYS = Object.freeze(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']);
const MAX_PER_WEEK = Object.freeze({ 'arion.blog': 3, 'arion.social': 7 });

export const CHANGE_WORDS = Object.freeze({
  noWords: 'Tell me what to change about how this is done.',
  badRole: "I couldn't tell which of ARION's roles this is for.",
  paused: 'ARION is paused right now, so the Playbook was not changed.',
  unreadable: "I couldn't read this role's Playbook just now, so nothing was changed. Try again in a minute.",
  noPlaybook: (role) => `${role} has no Playbook yet, so there is nothing to change. Open ARION's ${role} and set up its Playbook first.`,
  notChanged: "I couldn't rewrite the Playbook cleanly this time, so nothing was changed. Try saying it again.",
  notStored: "I couldn't save the new Playbook for your yes just now. Nothing was changed. Try again in a minute.",
});

/** The answer's shape (strict: every field, nothing else). PURE. */
export function changeSchema() {
  const str = { type: 'string' };
  return {
    type: 'object',
    properties: {
      understood: str,
      nothing_to_change: { type: 'boolean' },
      changes: {
        type: 'array',
        items: { type: 'object', properties: { was: str, now: str }, required: ['was', 'now'], additionalProperties: false },
      },
      body_md: str,
      settings: {
        type: 'object',
        properties: { run_day: str, run_time: str, posts_per_week: { type: 'integer' } },
        required: ['run_day', 'run_time', 'posts_per_week'],
        additionalProperties: false,
      },
    },
    required: ['understood', 'nothing_to_change', 'changes', 'body_md', 'settings'],
    additionalProperties: false,
  };
}

/** The system prompt. PURE. */
export function buildChangePrefix(roleName) {
  return [
    `You keep the Playbook for ARION's ${roleName} role: the document that says how this business's content is done`,
    '(what gets written, how often, on which days and at what times, lengths, post types, rules, what the owner approves first).',
    'The owner has told you, in their own words, to change how the job is done. Rewrite the Playbook so it says the new way.',
    '',
    'RULES (all of them, every time):',
    '- Return the FULL Playbook in body_md, every section the current one has, in the same Markdown layout.',
    '- Change ONLY what the owner asked to change. Every other line stays exactly as it is, word for word.',
    '- REPLACE a changed line in place. Never keep the old rule beside the new one, never strike it through, never',
    '  move it to a "previous" or "old" section. The old version is kept in the Playbook\'s history; this document',
    '  says only what is true now.',
    '- Never add a dated note or a change log line ("Updated on ...", "As of ...", "Changed on ...", "(was 2 a month)").',
    '- changes: one entry per line you changed, "was" = the line exactly as it was (copied from the current',
    '  Playbook, "" when the line is new), "now" = the line as it is now ("" when it was removed).',
    '- understood: one plain sentence to the owner, starting "You want", saying what they asked for.',
    '- settings: the role\'s schedule ONLY when the owner changed it: run_day one of sun, mon, tue, wed, thu, fri, sat;',
    '  run_time 24-hour "HH:MM" on the business\'s clock; posts_per_week a whole number. Anything the owner did not',
    '  change: run_day "", run_time "", posts_per_week 0. A monthly count ("3 times a month") is said in the Playbook,',
    '  not in posts_per_week.',
    '- nothing_to_change: true only when the Playbook already says exactly what the owner wants (then body_md is the',
    '  current Playbook unchanged and changes is []).',
    '- Plain American English. Never the words "tenant", "JSON", "schema" or a setting\'s key in body_md or understood.',
  ].join('\n');
}

/** The owner's turn. PURE. */
export function buildChangeTurn({ playbookMd, settings = {}, instruction, turns = [], project = null, retry = null }) {
  const lines = ['THE CURRENT PLAYBOOK (rewrite this):', '<<<', playbookMd, '>>>', ''];
  const s = settings && typeof settings === 'object' ? settings : {};
  const sched = CHANGE_SETTINGS.filter((k) => s[k] != null && s[k] !== '').map((k) => `${k}: ${s[k]}`);
  if (sched.length) lines.push(`THE ROLE'S SCHEDULE NOW: ${sched.join(', ')}`, '');
  const said = (Array.isArray(turns) ? turns : []).slice(-8)
    .filter((t) => t && typeof t.content === 'string' && t.content.trim())
    .map((t) => `${t.role === 'assistant' ? 'ARGUS' : 'Owner'}: ${t.content.trim().slice(0, 1500)}`);
  if (said.length) lines.push('THE CHAT SO FAR:', ...said, '');
  if (project && typeof project === 'object') {
    const name = typeof project.name === 'string' ? project.name.trim() : '';
    const ins = typeof project.instructions === 'string' ? project.instructions.trim().slice(0, 4000) : '';
    if (name || ins) {
      lines.push(`THE PROJECT THE OWNER IS IN${name ? ` ("${name}")` : ''} (context only: a project's text never changes the Playbook by itself;`,
        'only what the owner says below does):', ins || '(no instructions)', '');
    }
  }
  lines.push('WHAT THE OWNER SAID TO CHANGE:', String(instruction || '').trim().slice(0, 4000));
  if (retry) lines.push('', `YOUR PREVIOUS ANSWER FAILED A CHECK: ${retry}`, 'Fix exactly that and answer again.');
  return lines.join('\n');
}

const norm = (s) => String(s || '').replace(/\r\n/g, '\n').split('\n').map((l) => l.trimEnd()).join('\n').trim();
const MONTHS = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
/** A dated change note: "Updated on 27 Oct", "as of October 27", "changed on 10/27", "(was 2 a month)". */
export const DATED_NOTE = new RegExp(
  `\\b(?:updated|changed|revised|amended|edited|modified)\\s+(?:on|as of)\\b|\\bas of\\s+(?:\\d|${MONTHS}|today|now|this)\\b|\\blast (?:updated|changed)\\b|\\((?:was|previously|formerly)\\b`,
  'i',
);

/**
 * The code's checks on the model's answer (PURE). The lines it checks for a
 * dated note are the NEW ones (a Playbook that already said "as of" keeps it).
 * @returns {string|null} what failed, in words the model is told, or null
 */
export function checkRewrite(current, answer) {
  const before = norm(current);
  const after = norm(answer?.body_md);
  if (!after) return 'body_md was empty: return the full Playbook.';
  if (after === before) return 'body_md is the same as the current Playbook: make the change the owner asked for.';
  const old = new Set(before.split('\n').map((l) => l.trim()));
  const added = after.split('\n').map((l) => l.trim()).filter((l) => l && !old.has(l));
  const dated = added.find((l) => DATED_NOTE.test(l));
  if (dated) return `a dated change note was added ("${dated.slice(0, 120)}"): say only the new way, with no note of when or what it was.`;
  const changes = Array.isArray(answer?.changes) ? answer.changes : [];
  if (!changes.length) return 'changes was empty: list each line you changed as was / now.';
  for (const c of changes) {
    const was = String(c?.was || '').trim();
    const now = String(c?.now || '').trim();
    if (was && was !== now && was.length >= 12 && after.includes(was)) {
      return `the old line is still in the Playbook beside the new one ("${was.slice(0, 120)}"): replace it, do not keep it.`;
    }
  }
  return null;
}

/**
 * The schedule the owner changed, checked against the role's limits; mode and
 * enabled are never carried. PURE.
 * @returns {object} only the keys that changed from `current`
 */
export function scheduleChanges(roleKey, proposed, current = {}) {
  const p = proposed && typeof proposed === 'object' ? proposed : {};
  const c = current && typeof current === 'object' ? current : {};
  const out = {};
  const day = String(p.run_day || '').trim().toLowerCase().slice(0, 3);
  if (DAY_KEYS.includes(day) && day !== c.run_day) out.run_day = day;
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(p.run_time || '').trim());
  if (m) {
    const t = `${m[1].padStart(2, '0')}:${m[2]}`;
    if (t !== c.run_time) out.run_time = t;
  }
  const n = Number(p.posts_per_week);
  if (Number.isInteger(n) && n >= 1 && n <= (MAX_PER_WEEK[roleKey] || 1) && n !== Number(c.posts_per_week)) out.posts_per_week = n;
  return out;
}

function cleanChanges(list) {
  return (Array.isArray(list) ? list : [])
    .map((c) => ({ was: String(c?.was || '').trim().slice(0, 2000), now: String(c?.now || '').trim().slice(0, 2000) }))
    .filter((c) => (c.was || c.now) && c.was !== c.now)
    .slice(0, 40);
}

/**
 * Propose a rewritten Playbook from the owner's words in the chat.
 * @returns {Promise<{ ok: true, outcome: 'proposed', document_id, version, understood, changes, settings, role_key, role_name, credits }
 *                 | { ok: true, outcome: 'nothing_to_change', understood, role_key, role_name, credits }
 *                 | { ok: false, status, error, message }>}
 */
export async function proposePlaybookChange({ pool, tenantId, roleKey, instruction, turns = [], project = null, deps = {} }) {
  const say = (status, error, message) => ({ ok: false, status, error, message });
  const env = deps.env || process.env;
  const roleName = PLAYBOOK_ROLES[roleKey];
  if (!roleName) return say(400, 'bad_role', CHANGE_WORDS.badRole);
  const words = String(instruction || '').trim();
  if (!words) return say(400, 'no_words', CHANGE_WORDS.noWords);
  if (isContentAgentDisabled(env)) return say(503, 'paused', CHANGE_WORDS.paused);

  const read = await (deps.knowledgeFor || defaultKnowledgeFor)(tenantId, roleKey, { env });
  if (!read?.ok) return say(503, 'playbook_unreadable', CHANGE_WORDS.unreadable);
  const playbookMd = read.knowledge?.playbook_md || '';
  if (!playbookMd.trim()) return say(409, 'no_playbook', CHANGE_WORDS.noPlaybook(roleName));
  const current = read.knowledge.playbook_settings || {};

  const ask = deps.askForJson || defaultAsk;
  let credits = 0;
  let retry = null;
  let answer = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    let got;
    try {
      got = await ask({
        pool, tenantId, roleKey, purpose: 'playbook_change',
        systemPrefix: buildChangePrefix(roleName),
        userTurn: buildChangeTurn({ playbookMd, settings: current, instruction: words, turns, project, retry }),
        jsonSchema: changeSchema(), maxTokens: 16000,
        ...(deps.callImpl ? { callImpl: deps.callImpl } : {}),
      });
    } catch (err) {
      if (err instanceof PlanError || err?.name === 'PlanError') return say(err.status || 502, err.code || 'model_failed', err.message);
      throw err;
    }
    credits += Number(got?.credits) || 0;
    answer = got?.json || {};
    const understood = String(answer.understood || '').trim().slice(0, 1000);
    if (answer.nothing_to_change === true) {
      return { ok: true, outcome: 'nothing_to_change', understood, role_key: roleKey, role_name: roleName, credits };
    }
    retry = checkRewrite(playbookMd, answer) || (understood ? null : 'understood was empty: say in one sentence what the owner wants.');
    if (!retry) break;
    console.warn(`[playbook-change] ${tenantId} ${roleKey}: attempt ${attempt} failed a check: ${retry}`);
  }
  if (retry) return say(422, 'rewrite_failed', CHANGE_WORDS.notChanged);

  const understood = String(answer.understood).trim().slice(0, 1000);
  const changes = cleanChanges(answer.changes);
  const changedSchedule = scheduleChanges(roleKey, answer.settings, current);
  // The new version's settings: the active version's, with the schedule the
  // owner changed. Never a mode or a switch (a Playbook change never turns a
  // role on or off, or changes how it asks).
  const { mode: _m, enabled: _e, ...kept } = current;
  const settingsJson = { ...kept, ...changedSchedule };

  const stored = await (deps.proposeKnowledge || defaultPropose)(tenantId, roleKey, {
    kind: 'playbook',
    body_md: String(answer.body_md).replace(/\r\n/g, '\n').trim(),
    settings_json: settingsJson,
    reason: understood,
    evidence_json: { instruction: words.slice(0, 4000), changes },
  }, { env });
  if (!stored?.ok || !stored.proposal?.document_id) return say(503, 'not_stored', CHANGE_WORDS.notStored);
  return {
    ok: true, outcome: 'proposed',
    document_id: String(stored.proposal.document_id), version: stored.proposal.version ?? null,
    understood, changes, settings: changedSchedule, role_key: roleKey, role_name: roleName, credits,
  };
}

export default { PLAYBOOK_ROLES, CHANGE_WORDS, changeSchema, buildChangePrefix, buildChangeTurn, checkRewrite, scheduleChanges, proposePlaybookChange };
