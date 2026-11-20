// lib/socialPlan/argusSocial.js - ARION's social doors for Ask IDA (IDA runs your
// social media, approved 16 Nov 2026, questions 1, 3, 7, 8, 9; scope 9 step 1).
// Called through POST /internal/argus/actions/:name (routes/internal/argusActions.js),
// the same token, body and answer as the website doors.
//
//   social.picture       READ. What IDA looks at before it asks anything: the business
//                        profile, the website's pages (Website Studio's page index,
//                        arion.site_index), the current Social Media Playbook (version or
//                        none yet). Each source says read or NOT READ; nothing is filled in.
//                        (The connected accounts and the last 90 days of posts are LUMEN's
//                        and LUMEN reads them itself.)
//   social.propose  The chat becomes a draft Social plan: the SAME reader as Set up
//                        ARION (lib/contentPlan/setupRead.js readSocialPlan), arion.social
//                        only, under the plan's headings. WRITES NOTHING.
//   social.draft_change  "Change something" on one draft: the words changed by the drafting
//                        pipeline (lib/contentAgent/revise.js), then the reel or picture made
//                        again by code (lib/socialPlan/visual.js). Only a draft still waiting.
//   social.week          READ. A week of drafts (next week by default), with usage in words.
//   social.week_approve  "Approve the week" (or some of it): the same approval and hand-off
//                        as Needs you; each goes out at its planned time.
//   social.month_plan    "Plan my December posts": ARION's month planner for Blog Posts and
//                        Social Media with the owner's words as the month's direction, in the
//                        background, saved as PROPOSED rows on each Plan tab
//                        (lib/contentPlan/planMonthDoor.js, D-IDA-PLAN-REQUEST-GOT-DRAFT-PICKER).
//
// ONE BUSINESS: every read is the tenantId the door was called for (question 9: IDA never
// reads one business from inside another). No business's plan is in this file.

import sql from 'mssql';
import { refuse } from '../websiteBuilder/argusWebsite.js';
import { briefFor as seamBriefFor } from '../teamSeam.js';
import { briefValue } from '../jobChecks.js';
import { knowledgeFor as seamKnowledgeFor } from '../team/knowledge.js';
import { readSocialPlan as defaultReadSocialPlan } from '../contentPlan/setupRead.js';
import { PlanError } from '../contentPlan/modelCall.js';
import { sectionsOf, PLAN_HEADINGS } from './plan.js';
import { planMonth } from '../contentPlan/planMonthDoor.js';

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const done = ({ summary, links = [], undo = null, data = null }) => ({ status: 200, ok: true, summary, links, undo, data });
const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

export const SOCIAL_LINKS = Object.freeze({
  plan: { label: 'Open the Social plan', href: '/app/services/my_brand_calendar?tab=plan' },
  drafts: { label: 'Open Social Hub Drafts', href: '/app/services/my_brand_calendar?tab=drafts' },
  playbook: { label: 'Open ARION - Social', href: '/app/services/argus_agent_arion?tab=playbook' },
});

export const socialDoorDeps = {
  getServicesPool: async () => (await import('../../db/servicesPool.js')).getServicesPool(),
  briefFor: seamBriefFor,
  knowledgeFor: seamKnowledgeFor,
  readSocialPlan: defaultReadSocialPlan,
};
const deps = socialDoorDeps;

/** The plan as headed sections (what the chat's plan card and Social Hub > Plan draw). PURE. */
export function planSections(md) {
  const s = sectionsOf(md);
  const known = PLAN_HEADINGS.filter((h) => s[h]).map((h) => ({ heading: h, text: s[h] }));
  const other = Object.keys(s).filter((k) => k && !PLAN_HEADINGS.includes(k)).map((k) => ({ heading: k, text: s[k] }));
  return [...known, ...other];
}

async function sitePages(pool, tenantId) {
  try {
    const r = await pool.request().input('t', sql.UniqueIdentifier, tenantId)
      .query(`IF OBJECT_ID('arion.site_index') IS NULL SELECT TOP (0) CAST(NULL AS NVARCHAR(400)) AS title, CAST(NULL AS NVARCHAR(1000)) AS url, CAST(NULL AS NVARCHAR(1000)) AS description
              ELSE SELECT TOP (80) title, url, description FROM arion.site_index WHERE tenant_id = @t AND kind = N'page' ORDER BY rank, title`);
    return { ok: true, pages: (r.recordset || []).map((p) => ({ title: clip(p.title, 120), url: clip(p.url, 300), description: clip(p.description, 300) })) };
  } catch (err) {
    console.warn(`[social.picture] ${tenantId}: site index not read: ${err.message}`);
    return { ok: false, pages: [] };
  }
}

async function picture(b) {
  const pool = await deps.getServicesPool();
  const sources = [];
  let business = null;
  const read = await deps.briefFor(b.tenantId).catch(() => null);
  if (read?.ok && read.brief) {
    const name = briefValue(read.brief, 'businessName');
    business = name ? clip(name, 120) : null;
    const parts = ['industry', 'description', 'targetAudience', 'brandVoice', 'differentiators', 'doNotSay']
      .map((f) => [f, briefValue(read.brief, f)]).filter(([, v]) => v && String(v).trim());
    sources.push({ source: 'Business profile', read: true, text: `${name ? `${clip(name, 120)}. ` : ''}${parts.map(([f, v]) => `${f}: ${clip(v, 400)}`).join(' | ') || 'The profile has no details yet.'}`, href: '/app/settings/business' });
  } else sources.push({ source: 'Business profile', read: false, text: 'The business profile could not be read just now.' });

  const site = await sitePages(pool, b.tenantId);
  if (site.ok) {
    sources.push({
      source: 'Your website', read: true, count: site.pages.length,
      text: site.pages.length
        ? `${site.pages.length} pages: ${site.pages.slice(0, 40).map((p) => `${p.title}${p.description ? ` (${p.description})` : ''}`).join('; ')}`
        : 'Website Studio has no published pages indexed for this business yet.',
      href: '/app/services/arion_website_pages',
    });
  } else sources.push({ source: 'Your website', read: false, text: "The website's pages could not be read just now." });

  const k = await deps.knowledgeFor(b.tenantId, 'arion.social').catch(() => null);
  if (k?.ok) {
    const md = k.knowledge?.playbook_md || '';
    sources.push({
      source: 'Social Media playbook', read: true, version: k.knowledge?.version ?? null,
      text: md.trim() ? `Version ${k.knowledge?.version ?? 1}: ${clip(md, 3000)}` : 'None yet.',
      href: SOCIAL_LINKS.playbook.href,
    });
  } else sources.push({ source: 'Social Media playbook', read: false, text: 'The Social Media playbook could not be read just now.' });

  // A Growth plan (IL Growth Strategist) is not on this line: said as not read, never assumed.
  sources.push({ source: 'Growth plan', read: false, text: 'No approved Growth plan could be read here.' });

  const readOnes = sources.filter((s) => s.read).map((s) => s.source);
  const notRead = sources.filter((s) => !s.read).map((s) => s.source);
  return done({
    summary: `Read: ${readOnes.join(', ') || 'nothing'}.${notRead.length ? ` Not read: ${notRead.join(', ')}.` : ''}`,
    links: [SOCIAL_LINKS.plan],
    // business: the name on the save card ("Save this as <business>'s Social plan?").
    data: { sources, business },
  });
}

async function planPropose(b) {
  const text = typeof b.input?.text === 'string' ? b.input.text.trim() : '';
  if (!text) return refuse(400, 'nothing_to_read', 'Tell IDA about your social media first.');
  const pool = await deps.getServicesPool();
  let proposal;
  try {
    proposal = await deps.readSocialPlan({ pool, tenantId: b.tenantId, userId: b.actor?.ownerUserId || null, text, filename: b.input?.filename ? clip(b.input.filename, 200) : null });
  } catch (err) {
    if (err instanceof PlanError || err?.name === 'PlanError') return refuse(err.status || 502, String(err.code || 'plan_failed'), err.message);
    throw err;
  }
  const social = proposal.roles?.['arion.social'] || { playbook_md: '', settings: {} };
  if (!String(social.playbook_md || '').trim()) return refuse(422, 'empty_plan', 'IDA could not make a plan from this yet. Answer a few more questions first.');
  return done({
    summary: 'Here is the draft Social plan. Nothing is saved until you press Save it.',
    links: [SOCIAL_LINKS.plan],
    data: {
      playbook_md: social.playbook_md,
      settings: social.settings || {},
      sections: planSections(social.playbook_md),
      understood: proposal.understood || [],
      missing: proposal.missing || [],
      profile: proposal.profile || {},
    },
  });
}

async function draftChange(b) {
  const outputId = String(b.input?.outputId || '');
  const instruction = clip(b.input?.instruction, 2000);
  if (!GUID.test(outputId)) return refuse(400, 'draft_required', 'Say which draft to change.');
  if (!instruction) return refuse(400, 'no_words', 'Say what to change.');
  const pool = await deps.getServicesPool();
  const own = await pool.request().input('t', sql.UniqueIdentifier, b.tenantId).input('o', sql.UniqueIdentifier, outputId)
    .query('SELECT content_type, title FROM arion.content_agent_output WHERE tenant_id = @t AND output_id = @o');
  const row = own.recordset?.[0];
  if (!row) return refuse(404, 'not_found', "That draft isn't one of this business's drafts.");
  const revise = deps.reviseDraft || (await import('../contentAgent/revise.js')).reviseDraft;
  const out = await revise({ pool, tenantId: b.tenantId, outputId, instruction });
  if (!out.ok) return refuse(out.status || 409, String(out.error || 'revise_failed'), out.message);
  // The words changed: code makes the reel or picture again (no model).
  let visual = null;
  if (row.content_type === 'social_reel' || row.content_type === 'social_post') {
    const { makeSocialVisual } = deps.visual || await import('./visual.js');
    const { loadLayers } = await import('../contentPlan/layers.js');
    // The business's details go with it: without them the remade reel's end screen lost the business's name
    // (D-REEL-CHANGE-LOSES-BUSINESS-NAME, 20 Nov 2026, seen on the first production reel).
    const read = await deps.briefFor(b.tenantId).catch(() => null);
    const layers = await loadLayers({ pool, tenantId: b.tenantId, roleKey: 'arion.social', ...(read?.ok && read.brief ? { brief: read.brief } : {}) }).catch(() => null);
    visual = await makeSocialVisual({ pool, tenantId: b.tenantId, outputId, contentType: row.content_type, draft: { title: out.preview?.title || row.title }, layers }).catch(() => null);
  }
  const madeWords = visual?.by === 'canvas' && visual.ok ? (row.content_type === 'social_reel' ? ' Canvas Studio made the new reel. It counts as part of this IDA job.' : ' Canvas Studio made the new picture. It counts as part of this IDA job.') : visual && !visual.ok && visual.words ? ` ${visual.words}` : '';
  return done({
    summary: `Done. The draft now reads: "${clip(out.preview?.text, 300)}".${madeWords}`,
    links: [SOCIAL_LINKS.drafts],
    data: { outputId: out.output_id, preview: out.preview || null, credits: out.credits || 0, visual: visual ? { by: visual.by, ok: visual.ok } : null },
  });
}

async function week(b) {
  const start = b.input?.start && DAY.test(String(b.input.start)) ? String(b.input.start) : null;
  const pool = await deps.getServicesPool();
  const { weekOf, weekWords, weekCountWords } = await import('./week.js');
  const { readWeek, waitingOf } = deps.weekStore || await import('./weekStore.js');
  const { timeZoneFor } = await import('../contentPlan/layers.js');
  const read = await deps.briefFor(b.tenantId).catch(() => null);
  const tz = await (deps.timeZoneFor || timeZoneFor)(pool, b.tenantId, read?.ok ? read.brief : null);
  const w = weekOf(new Date(), tz, start);
  const drafts = await readWeek(pool, { tenantId: b.tenantId, week: w, tz });
  const waiting = waitingOf(drafts);
  const label = weekWords(w.start, tz);
  return done({
    summary: drafts.length ? `${label}: ${weekCountWords(drafts)}. ${waiting.length} wait for your OK.` : `${label}: nothing is planned yet.`,
    links: [SOCIAL_LINKS.drafts],
    data: { week: { start: w.start, end: w.end, label }, items: drafts.map((d) => ({ outputId: d.output_id, kind: d.kind, title: d.title, series: d.series, when: d.when_words, status: d.status, yours: d.yours, screens: d.screens })), waiting: waiting.length },
  });
}

async function weekApprove(b) {
  const start = b.input?.start && DAY.test(String(b.input.start)) ? String(b.input.start) : null;
  const asked = Array.isArray(b.input?.outputIds) ? b.input.outputIds.map(String).filter((x) => GUID.test(x)).map((x) => x.toLowerCase()) : null;
  const pool = await deps.getServicesPool();
  const { weekOf, weekWords, WEEK_WORDS } = await import('./week.js');
  const { readWeek, waitingOf, approveDrafts } = deps.weekStore || await import('./weekStore.js');
  const { timeZoneFor } = await import('../contentPlan/layers.js');
  const read = await deps.briefFor(b.tenantId).catch(() => null);
  const tz = await (deps.timeZoneFor || timeZoneFor)(pool, b.tenantId, read?.ok ? read.brief : null);
  const w = weekOf(new Date(), tz, start);
  const waiting = waitingOf(await readWeek(pool, { tenantId: b.tenantId, week: w, tz }));
  const ids = asked && asked.length ? waiting.filter((d) => asked.includes(d.output_id)).map((d) => d.output_id) : waiting.map((d) => d.output_id);
  if (!ids.length) return refuse(409, 'nothing_waiting', WEEK_WORDS.noneWaiting);
  const out = await approveDrafts(pool, { tenantId: b.tenantId, outputIds: ids, actor: b.actor?.ownerEmail || 'IDA' });
  if (!out.approved.length) return refuse(409, 'not_approved', `${WEEK_WORDS.approved(0, out.failed.length)} ${clip(out.failed[0]?.words, 300)}`);
  return done({
    summary: `${weekWords(w.start, tz)}: ${WEEK_WORDS.approved(out.approved.length, out.failed.length)}`,
    links: [SOCIAL_LINKS.drafts],
    data: { approved: out.approved, failed: out.failed, count: out.approved.length },
  });
}

export const SOCIAL_ACTIONS = Object.freeze({
  'social.picture': { write: false, run: picture },
  'social.propose': { write: false, run: planPropose },
  'social.draft_change': { write: true, run: draftChange },
  'social.week': { write: false, run: week },
  'social.week_approve': { write: true, run: weekApprove },
  'social.month_plan': { write: true, run: (b) => planMonth(b) },
});

/** One social action for one business (everything after the token and the body). */
export async function runSocialAction(name, b) {
  const action = Object.prototype.hasOwnProperty.call(SOCIAL_ACTIONS, name) ? SOCIAL_ACTIONS[name] : null;
  if (!action) return refuse(404, 'unknown_action', `IDA cannot do "${name}" in ARION.`);
  if (action.write && !b.key) return refuse(400, 'idempotency_key_required', 'Send an idempotencyKey, so this is never done twice.');
  return action.run(b);
}

export default { SOCIAL_ACTIONS, runSocialAction, planSections, socialDoorDeps, SOCIAL_LINKS };
