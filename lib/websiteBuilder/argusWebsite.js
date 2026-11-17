/**
 * Website changes by asking ARGUS (HH5, SCOPE_WEBSITE_CHANGES_BY_ARGUS_2026-11-10).
 * ---------------------------------------------------------------------------
 * The actions behind ARION's ARGUS door (routes/internal/argusActions.js).
 * Every one of them PROPOSES and nothing else: it runs the builder's own AI
 * edit (lib/websiteBuilder/aiEdit.js proposeSectionEdit / proposePageEdit,
 * metered through ARGUS before a token is spent), stores the proposal at
 * status `proposed` (proposalStore.js) and answers with the link to review
 * it. The change reaches the website only when the owner presses Approve,
 * and Approve is the builder's ordinary save (PUT /pages/:pageId/sections
 * with proposalIds): the same snapshot and the same Undo as a typed edit.
 *
 *   website.pages          read: the website's pages (title, id, draft or live)
 *   website.change_text    { pageId, instruction, sectionIndex? }   proposes new words
 *   website.add_section    { pageId, instruction, kind? }           proposes a new section
 *   website.add_page       { title, instruction, sections? }        a NEW DRAFT page + its words proposed
 *   website.discard_proposal { proposalId }       the Undo of change_text / add_section
 *   website.discard_page     { pageId, proposalId } the Undo of add_page (the draft goes to the bin)
 *   website.posts          read: the website's posts (Website > Posts), each with its categories and tags
 *   website.post_terms     { postId, categories?, tags? }  CHANGES a post's categories and/or tags, after the
 *                          owner's Allow once (LUMEN's permission card); its Undo is the same action with the
 *                          names it had (D-ASK-IDA-POST-CATEGORY-MISROUTE, 17 Nov 2026). No AI, so no Pro rung:
 *                          ARION owned is enough, on a Fast website too (posts live on the platform).
 *
 * THE PLAN. Asking ARGUS to change the website is ARION Pro and up (the
 * plan's words: "Website changes by asking ARGUS (Pro+)"). The builder's own
 * AI button stays Standard and up (aiEdit.js AI_PAID_TIERS). Whether both
 * should be Pro is the scope's open question 1; until Brandon answers, the
 * line is ARGUS_WEBSITE_MIN_TIER and LUMEN's doer offers the tools at the
 * same rung (src/services/argus/doer/tools.js WEBSITE_MIN_TIER).
 *
 * THE BUSINESS PIN (HL1): every read names the business (tenant_id = @t) and
 * a site is only ever one resolved from that business.
 *
 * ONCE ONLY: the proposal id is made from the business, the action and the
 * idempotencyKey, so a repeat of the key answers the stored proposal and
 * never asks the model (or charges) again.
 */

import crypto from 'node:crypto';
import sql from 'mssql';
import { getServicesPool } from '../../db/servicesPool.js';
import { purchasedArionTier, effectiveArionTier } from '../purchasedArionTier.js';
import { loadBrandContext } from './brandContext.js';
import { fetchPages, fetchPageSections, createPage, trashPage } from './pageClient.js';
import { getSiteCapability, elementorRefusal, allowProFor } from './siteCapability.js';
import { proposeSectionEdit, proposePageEdit, aiTierGate, diffToPlain, MAX_INSTRUCTION_CHARS } from './aiEdit.js';
import { saveProposal, getProposal, resolveProposal } from './proposalStore.js';
import { reduceToSectionList, sectionKindMeta } from './sectionSchema.js';
import { buildStarterSection } from './starterSections.js';
import { describeSectionsForAi, buildProposedAdditions, pageProposalRecord } from './aiPageProposal.js';
import { maybeDevModel } from './aiDevStub.js';
// PLAN_IDA_WORK 7.6 (16 Nov 2026): the Website Studio half, behind IDA_WEBSITE_CHANGES (idaStudioChanges.js).
import * as idaStudio from './idaStudioChanges.js';
import { readAll as readSitePosts, setPostTerms, checkTermNames } from '../sitePosts/store.js';

/** The rung asking ARGUS to change the website starts at. ONE place (scope question 1). */
export const ARGUS_WEBSITE_MIN_TIER = 'pro';
const RANK = Object.freeze({ lite: 1, standard: 2, active: 2, pro: 3, business: 4, enterprise: 5 });
const rankOf = (t) => RANK[String(t || '').toLowerCase()] || 0;

/** Room the door's own lead-in takes inside the builder's instruction limit. */
const LEAD_IN_ROOM = 260;
export const MAX_OWNER_WORDS = MAX_INSTRUCTION_CHARS - LEAD_IN_ROOM;
export const MAX_NEW_PAGE_SECTIONS = 6;
export const NEW_PAGE_DEFAULT_SECTIONS = Object.freeze(['hero', 'about', 'cta']);

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/* ── test seams, read at call time ────────────────────────────────────────── */

async function listSites(pool, tenantId) {
  const r = await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .query('SELECT site_id, domain, created_at FROM arion.site WHERE tenant_id = @t ORDER BY created_at ASC');
  return r.recordset || [];
}

async function readSite(pool, tenantId, siteId) {
  const r = await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('s', sql.UniqueIdentifier, siteId)
    .query('SELECT TOP 1 * FROM arion.site WHERE tenant_id = @t AND site_id = @s');
  return r.recordset?.[0] || null;
}

export const argusWebsiteDeps = {
  getServicesPool, listSites, readSite, purchasedArionTier, loadBrandContext,
  fetchPages, fetchPageSections, createPage, trashPage, getSiteCapability,
  proposeSectionEdit, proposePageEdit, saveProposal, getProposal, resolveProposal,
  devModel: maybeDevModel, readSitePosts, setPostTerms,
  // 7.6: IDA Basic never writes (the entitlement answer's ida node); the Website Studio actions.
  idaLevel: idaStudio.idaLevelRefusal,
  studio: idaStudio,
};
const deps = argusWebsiteDeps;

/* ── words and shapes ─────────────────────────────────────────────────────── */

/** A refusal: plain words, nothing done. */
export const refuse = (status, error, summary, data = null) => ({ status, ok: false, error, summary, links: [], undo: null, data });
const done = ({ summary, links = [], undo = null, data = null }) => ({ status: 200, ok: true, summary, links, undo, data });

/** Where the owner reviews and approves (Website Pages; opening the proposal there is the screen's half). */
export function reviewLink(siteId, pageId, proposalId) {
  const q = new URLSearchParams({ siteId: String(siteId), page: String(pageId), ...(proposalId ? { proposal: String(proposalId) } : {}) });
  return `/app/services/arion_website_pages?${q.toString()}`;
}

/** "ARGUS for <owner email>" on the proposal row (the audit attribution every ARGUS change carries). */
export function argusActorLabel(ownerEmail) {
  return `ARGUS for ${String(ownerEmail || 'the owner').trim()}`.slice(0, 320);
}

/** The proposal id for this business, action and key: a repeat finds the same row. PURE. */
export function proposalIdFor(tenantId, name, key) {
  const h = crypto.createHash('sha256').update(`argus-website|${String(tenantId).toLowerCase()}|${name}|${key}`).digest();
  h[6] = (h[6] & 0x0f) | 0x50; // version 5 shape
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}

function firstLines(text, n = 3) {
  const lines = String(text || '').split('\n').map((s) => s.trim()).filter(Boolean);
  const kept = lines.slice(0, n).join(' ');
  return lines.length > n ? `${kept} ...` : kept;
}

/** The plan rung for this business, the subscription first (the screen's own source). */
export async function websitePlanGate(tenantId, site, { needPro = true } = {}) {
  const purchased = await deps.purchasedArionTier(tenantId);
  if (purchased.state === 'not_owned') {
    return { refusal: refuse(403, 'feature_not_available', "ARION is not part of this business's plan, so ARGUS cannot change its website. Nothing was changed.") };
  }
  const tier = effectiveArionTier(purchased, site?.arion_tier);
  const gated = { ...site, arion_tier: tier };
  if (needPro) {
    if (rankOf(tier) < rankOf(ARGUS_WEBSITE_MIN_TIER) || !aiTierGate(gated).allowed) {
      return {
        refusal: refuse(403, 'plan_too_low',
          'Asking ARGUS to change your website is part of ARION Pro and up. You can still change every word yourself in Website Pages. Nothing was changed.',
          { currentTier: tier || null, needs: ARGUS_WEBSITE_MIN_TIER }),
      };
    }
  }
  return { tier, site: gated };
}

/** The business's website: the one named, or its only one. Pinned to the business. */
export async function resolveBusinessSite(pool, tenantId, siteId) {
  if (siteId != null && siteId !== '') {
    if (!GUID.test(String(siteId))) return { refusal: refuse(400, 'bad_site', 'That website reference is not valid.') };
    const site = await deps.readSite(pool, tenantId, String(siteId));
    return site ? { site } : { refusal: refuse(404, 'site_not_found', 'That website is not on this business, so nothing was changed.') };
  }
  const sites = await deps.listSites(pool, tenantId);
  if (!sites.length) return { refusal: refuse(404, 'no_website', 'This business has no website in ARION yet, so there is nothing to change.') };
  if (sites.length > 1) {
    return {
      refusal: refuse(409, 'which_website', `This business has ${sites.length} websites. Say which one: ${sites.map((s) => s.domain || 'a site with no address yet').join(', ')}.`,
        { sites: sites.map((s) => ({ siteId: String(s.site_id), domain: s.domain || null })) }),
    };
  }
  const site = await deps.readSite(pool, tenantId, String(sites[0].site_id));
  return site ? { site } : { refusal: refuse(404, 'no_website', 'This business has no website in ARION yet, so there is nothing to change.') };
}

function readOwnerWords(input) {
  const words = String(input?.instruction || '').replace(/\s+/g, ' ').trim();
  if (!words) return { refusal: refuse(400, 'no_instruction', 'Say what should change, in a sentence or two.') };
  if (words.length > MAX_OWNER_WORDS) return { refusal: refuse(400, 'instruction_too_long', `Keep the request under ${MAX_OWNER_WORDS} characters; a sentence or two works best.`) };
  return { words };
}

function readPageId(input) {
  const n = Number(input?.pageId);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** The page as the site has it now, read the same way the builder reads it. */
async function readPage(site, pageId) {
  const out = await deps.fetchPageSections(site, pageId);
  if (!out.ok) {
    if (out.error === 'not_found') return { refusal: refuse(404, 'page_not_found', 'That page is not on the website, so nothing was changed.') };
    return { refusal: refuse(502, 'site_unreachable', out.message || 'We could not read that page from your website just now. Nothing was changed.') };
  }
  const data = out.data || {};
  const tree = Array.isArray(data.elementor_data) ? data.elementor_data : [];
  return { title: String(data.title || '').trim() || 'this page', status: String(data.status || 'draft'), entries: reduceToSectionList(tree) };
}

/** The builder's AI error, in the door's shape. */
function aiRefusal(error) {
  const status = Number(error?.status) || 502;
  return refuse(status, String(error?.code || 'AI_FAILED').toLowerCase(), error?.message || 'ARGUS AI could not answer just now. Nothing was changed.');
}

const devModel = () => { const m = deps.devModel(); return m ? { callModel: m } : {}; };

/** The answer for a stored proposal (a new one, or a repeat of the same key). PURE. */
export function proposedAnswer({ siteId, pageId, pageTitle, proposalId, scope, diffPlain, recorded, newPage = false, kind }) {
  const what = newPage ? `a new page, "${pageTitle}" (a draft nobody can see yet)` : `a change to ${pageTitle ? `"${pageTitle}"` : 'the page'}`;
  const words = firstLines(diffPlain);
  return done({
    summary: `ARGUS proposed ${what}.${words ? ` ${words}` : ''} Nothing on your website has changed: open it to see the change and press Approve to put it on the page.`,
    links: [{ label: 'Review and approve', href: reviewLink(siteId, pageId, proposalId) }],
    undo: newPage
      ? { kind: 'website.discard_page', data: { siteId: String(siteId), pageId, proposalId }, until: null }
      : { kind: 'website.discard_proposal', data: { siteId: String(siteId), proposalId }, until: null },
    data: { proposalId, siteId: String(siteId), pageId, scope, kind: kind || null, diffPlain: diffPlain || '', published: false, recorded: recorded !== false, newPage },
  });
}

/** A repeat of an idempotencyKey: the proposal already made, never a second model call. */
async function replay(pool, ctx, name) {
  const proposalId = proposalIdFor(ctx.tenantId, name, ctx.key);
  const row = await deps.getProposal(pool, { tenantId: ctx.tenantId, siteId: ctx.site.site_id, proposalId });
  if (!row) return { proposalId, answer: null };
  return {
    proposalId,
    answer: proposedAnswer({
      siteId: ctx.site.site_id, pageId: Number(row.page_id), pageTitle: null, proposalId, scope: row.scope,
      diffPlain: row.diff_plain, recorded: true, newPage: name === 'website.add_page', kind: row.section_kind,
    }),
  };
}

/* ── the actions ──────────────────────────────────────────────────────────── */

async function pagesRead(ctx) {
  const out = await deps.fetchPages(ctx.site);
  if (!out.ok) return refuse(502, 'site_unreachable', out.message || 'We could not read the pages from your website just now.');
  const pages = (Array.isArray(out.data?.pages) ? out.data.pages : []).filter((p) => String(p.type || 'page') === 'page').slice(0, 200)
    .map((p) => ({ pageId: Number(p.page_id), title: String(p.title || '(no title)'), status: String(p.status || 'draft'), slug: String(p.slug || '') }));
  return done({
    summary: pages.length ? `The website has ${pages.length} page${pages.length === 1 ? '' : 's'}: ${pages.slice(0, 12).map((p) => `${p.title}${p.status === 'publish' ? '' : ` (${p.status})`}`).join(', ')}${pages.length > 12 ? ', ...' : ''}.` : 'The website has no pages yet.',
    links: [{ label: 'Open Website Pages', href: `/app/services/arion_website_pages?siteId=${encodeURIComponent(ctx.site.site_id)}` }],
    data: { siteId: String(ctx.site.site_id), items: pages },
  });
}

async function storeAndAnswer(pool, ctx, name, { proposalId, pageId, pageTitle, scope, record, diffPlain, p, newPage = false, section = null }) {
  const stored = await deps.saveProposal(pool, {
    proposalId, tenantId: ctx.tenantId, siteId: ctx.site.site_id, pageId, scope,
    sectionHandle: section?.handle || null, sectionIndex: section ? section.index : null, sectionKind: section?.kind || null,
    instruction: ctx.ownerWords, before: record.before, after: record.after, diffPlain,
    creditsCharged: p.cost_units, model: p.model, actorEmail: argusActorLabel(ctx.actor.ownerEmail),
  });
  return proposedAnswer({ siteId: ctx.site.site_id, pageId, pageTitle, proposalId, scope, diffPlain, recorded: stored.stored, newPage, kind: section?.kind });
}

async function changeText(ctx) {
  const w = readOwnerWords(ctx.input); if (w.refusal) return w.refusal;
  const pageId = readPageId(ctx.input);
  if (!pageId) return refuse(400, 'page_required', 'Say which page: read the website\'s pages first and use its pageId.');
  const pool = ctx.pool;
  const again = await replay(pool, ctx, 'website.change_text'); if (again.answer) return again.answer;
  const page = await readPage(ctx.site, pageId); if (page.refusal) return page.refusal;
  const described = describeSectionsForAi(page.entries);
  if (!described.length) return refuse(422, 'empty_page', `"${page.title}" has nothing on it to change yet.`);
  const brand = await deps.loadBrandContext(pool, { tenantId: ctx.tenantId, siteId: ctx.site.site_id });
  const common = { pool, tenantId: ctx.tenantId, userId: ctx.actor.ownerUserId, site: ctx.site, brand, ...devModel() };
  ctx.ownerWords = w.words;

  const idx = ctx.input?.sectionIndex;
  if (idx !== undefined && idx !== null) {
    const target = described.find((s) => s.index === Number(idx));
    if (!target) return refuse(404, 'section_not_found', `"${page.title}" has no section ${Number(idx) + 1}.`);
    if (!target.editable) return refuse(409, 'section_not_editable', 'That section was built on the website itself, so ARGUS cannot change its words. Nothing was changed.');
    const r = await deps.proposeSectionEdit({ ...common, kind: target.kind, fields: target.fields, instruction: w.words });
    if (!r.ok) return aiRefusal(r.error);
    const p = r.proposal;
    if (!p.diff?.length) return refuse(422, 'nothing_to_change', 'ARGUS AI did not find anything to change for that request. Try saying it a different way.');
    const entry = page.entries[target.index];
    return storeAndAnswer(pool, ctx, 'website.change_text', {
      proposalId: again.proposalId, pageId, pageTitle: page.title, scope: 'section',
      record: { before: p.before, after: p.after }, diffPlain: p.diff_plain, p,
      section: { index: target.index, kind: target.kind, handle: entry?.handle ? String(entry.handle).slice(0, 200) : null },
    });
  }

  const r = await deps.proposePageEdit({ ...common, sections: described, instruction: `Change only the words of the sections already on the page; do not add a section. ${w.words}` });
  if (!r.ok) return aiRefusal(r.error);
  const p = r.proposal;
  // A change of words never brings a new section with it.
  if (!p.edits.length) return refuse(422, 'nothing_to_change', 'ARGUS AI did not find any words to change for that request. Nothing was changed.');
  const diffPlain = p.edits.map((e) => `${e.label}\n${diffToPlain(e.diff)}`).join('\n\n');
  return storeAndAnswer(pool, ctx, 'website.change_text', {
    proposalId: again.proposalId, pageId, pageTitle: page.title, scope: 'page', record: pageProposalRecord(p.edits, []), diffPlain, p,
  });
}

/**
 * D-ASK-IDA-ADDS-TESTIMONIALS (16 Nov 2026): IDA never writes a reviews or testimonials section
 * (Brandon 6 Nov 2026: "we are not going to make up fake reviews"; memory feedback_ai_website_quality_rules).
 * Asked for one, it is refused in words; one the model proposes anyway is dropped before anyone sees it.
 */
export const NEVER_AI_SECTION_KINDS = Object.freeze(['testimonials']);
export const NO_REVIEWS_WORDS = 'IDA never writes reviews or testimonials for your website. Add your real reviews yourself, or link to them on Google. Nothing was changed.';

async function addSection(ctx) {
  const w = readOwnerWords(ctx.input); if (w.refusal) return w.refusal;
  const pageId = readPageId(ctx.input);
  if (!pageId) return refuse(400, 'page_required', 'Say which page: read the website\'s pages first and use its pageId.');
  const kind = ctx.input?.kind ? String(ctx.input.kind).toLowerCase() : null;
  if (kind && NEVER_AI_SECTION_KINDS.includes(kind)) return refuse(422, 'no_ai_reviews', NO_REVIEWS_WORDS);
  const meta = kind ? sectionKindMeta(kind) : null;
  if (kind && !meta) return refuse(400, 'unknown_section', `There is no "${kind}" section to add.`);
  const pool = ctx.pool;
  const again = await replay(pool, ctx, 'website.add_section'); if (again.answer) return again.answer;
  const page = await readPage(ctx.site, pageId); if (page.refusal) return page.refusal;
  const brand = await deps.loadBrandContext(pool, { tenantId: ctx.tenantId, siteId: ctx.site.site_id });
  ctx.ownerWords = w.words;
  const described = describeSectionsForAi(page.entries);
  // An empty page has nothing to place after; the engine still needs the page (one locked stand-in row).
  const sections = described.length ? described : [{ index: 0, kind: null, editable: false, fields: null }];
  const r = await deps.proposePageEdit({
    pool, tenantId: ctx.tenantId, userId: ctx.actor.ownerUserId, site: ctx.site, brand, sections, ...devModel(),
    instruction: `Add one new section${meta ? ` of the kind ${kind} (${meta.label})` : ''} and change nothing else. Never a testimonials or reviews section. ${w.words}`,
  });
  if (!r.ok) return aiRefusal(r.error);
  const p = r.proposal;
  const proposed = Array.isArray(p.additions) ? p.additions : [];
  const kept = proposed.filter((a) => !NEVER_AI_SECTION_KINDS.includes(String(a?.kind || a?.section?.kind || '').toLowerCase()));
  if (proposed.length && !kept.length) return refuse(422, 'no_ai_reviews', NO_REVIEWS_WORDS);
  const additions = buildProposedAdditions(kept, brand).map((a) => (described.length ? a : { ...a, afterIndex: -1 }));
  if (!additions.length) return refuse(422, 'no_section_proposed', 'ARGUS AI did not come up with a section this page can hold. Nothing was changed; try describing it a different way.');
  const diffPlain = additions.map((a) => `New ${String(a.label || a.section.kind).toLowerCase()} section${a.section.fields?.headline ? `: "${String(a.section.fields.headline).slice(0, 80)}"` : ''}`).join('\n');
  return storeAndAnswer(pool, ctx, 'website.add_section', {
    proposalId: again.proposalId, pageId, pageTitle: page.title, scope: 'page', record: pageProposalRecord([], additions), diffPlain, p,
  });
}

async function addPage(ctx) {
  const w = readOwnerWords(ctx.input); if (w.refusal) return w.refusal;
  const title = String(ctx.input?.title || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!title) return refuse(400, 'title_required', 'Give the new page a name.');
  const wanted = Array.isArray(ctx.input?.sections) && ctx.input.sections.length ? ctx.input.sections.map((k) => String(k).toLowerCase()) : [...NEW_PAGE_DEFAULT_SECTIONS];
  if (wanted.length > MAX_NEW_PAGE_SECTIONS) return refuse(400, 'too_many_sections', `A new page from ARGUS starts with at most ${MAX_NEW_PAGE_SECTIONS} sections.`);
  const pool = ctx.pool;
  const again = await replay(pool, ctx, 'website.add_page'); if (again.answer) return again.answer;

  // The builder's own write gate: a site that told us it has no Elementor gets no page.
  const capability = await deps.getSiteCapability(ctx.site);
  const noElementor = elementorRefusal(capability);
  if (noElementor) return refuse(noElementor.status, 'elementor_not_active', noElementor.message);
  const { allowPro } = allowProFor(ctx.site, capability);
  const brand = await deps.loadBrandContext(pool, { tenantId: ctx.tenantId, siteId: ctx.site.site_id });
  const nodes = [];
  for (const kind of wanted) {
    const meta = sectionKindMeta(kind);
    if (!meta) return refuse(400, 'unknown_section', `There is no "${kind}" section to start a page with.`);
    if (meta.requiresElementorPro && !allowPro) return refuse(400, 'section_not_available', meta.proReason || 'That section needs Elementor Pro on the website.');
    const built = buildStarterSection(kind, brand);
    if (!built.ok) return refuse(400, String(built.code || 'section_not_built').toLowerCase(), built.message);
    nodes.push({ handle: built.node?.settings?._title || null, node: built.node });
  }
  ctx.ownerWords = w.words;

  // Born a draft (pageClient.createPage forces status draft): nobody sees it until it is published.
  const made = await deps.createPage(ctx.site, { title, type: 'page', sections: nodes });
  if (!made.ok) return refuse(502, 'page_not_created', made.message || 'Your website would not take the new page. Nothing was changed.');
  const pageId = Number(made.data?.page_id) || null;
  if (!pageId) return refuse(502, 'page_not_created', 'Your website said it made the page but did not say where. Nothing was published.');

  const entries = reduceToSectionList(nodes.map((n) => n.node));
  const r = await deps.proposePageEdit({
    pool, tenantId: ctx.tenantId, userId: ctx.actor.ownerUserId, site: ctx.site, brand, sections: describeSectionsForAi(entries), ...devModel(),
    instruction: `This is a new page called "${title}". Write the words of its sections for it; do not add a section. ${w.words}`,
  });
  if (!r.ok || !r.proposal.edits.length) {
    // The model did not give the page its words: the empty draft goes, so nothing is left behind.
    const binned = await deps.trashPage(ctx.site, pageId).catch(() => ({ ok: false }));
    const why = r.ok ? 'ARGUS AI did not write anything for the new page.' : aiRefusal(r.error).summary;
    return refuse(r.ok ? 422 : (Number(r.error?.status) || 502), r.ok ? 'nothing_written' : String(r.error?.code || 'ai_failed').toLowerCase(),
      `${why} ${binned.ok ? 'The empty draft page was removed.' : `An empty draft page "${title}" is left in Website Pages; you can move it to the bin.`}`);
  }
  const p = r.proposal;
  const diffPlain = p.edits.map((e) => `${e.label}\n${e.diff.map((d) => `${d.label}: "${d.afterText}"`).join('\n')}`).join('\n\n');
  return storeAndAnswer(pool, ctx, 'website.add_page', {
    proposalId: again.proposalId, pageId, pageTitle: title, scope: 'page', record: pageProposalRecord(p.edits, []), diffPlain, p, newPage: true,
  });
}

async function discardProposal(ctx) {
  const proposalId = String(ctx.input?.proposalId || '');
  if (!GUID.test(proposalId)) return refuse(400, 'bad_proposal', 'That proposal reference is not valid.');
  const moved = await deps.resolveProposal(ctx.pool, { tenantId: ctx.tenantId, siteId: ctx.site.site_id, proposalId, status: 'discarded' });
  if (moved) {
    return done({ summary: 'Threw the proposed change away. Nothing on your website was changed.', data: { proposalId, status: 'discarded' } });
  }
  const row = await deps.getProposal(ctx.pool, { tenantId: ctx.tenantId, siteId: ctx.site.site_id, proposalId });
  if (!row) return refuse(404, 'proposal_not_found', 'That proposal is not on this website.');
  if (row.status === 'applied') {
    return { ...refuse(409, 'already_approved', 'That change was approved and is on the page. Use Undo on the page in Website Pages to put the earlier version back.'),
      links: [{ label: 'Open the page', href: reviewLink(ctx.site.site_id, Number(row.page_id), null) }] };
  }
  return done({ summary: 'That proposed change was already thrown away. Nothing on your website was changed.', data: { proposalId, status: row.status } });
}

async function discardPage(ctx) {
  const pageId = readPageId(ctx.input);
  if (!pageId) return refuse(400, 'page_required', 'Say which page.');
  const proposalId = ctx.input?.proposalId && GUID.test(String(ctx.input.proposalId)) ? String(ctx.input.proposalId) : null;
  const page = await readPage(ctx.site, pageId);
  if (page.refusal) return page.refusal.status === 404 ? done({ summary: 'That draft page is already gone.', data: { pageId, binned: false } }) : page.refusal;
  // Only a page nobody can see goes: a page that was published since is the owner's now.
  if (page.status !== 'draft') {
    return refuse(409, 'page_published', `"${page.title}" was published since ARGUS made it, so ARGUS left it where it is. You can move it to the bin in Website Pages.`);
  }
  const binned = await deps.trashPage(ctx.site, pageId);
  if (!binned.ok) return refuse(502, 'page_not_binned', binned.message || 'Your website would not move the draft to the bin just now. Nothing was changed.');
  if (proposalId) await deps.resolveProposal(ctx.pool, { tenantId: ctx.tenantId, siteId: ctx.site.site_id, proposalId, status: 'discarded' }).catch(() => 0);
  return done({ summary: `Moved the draft page "${page.title}" to the website's bin (it stays there 30 days). Nothing that was live changed.`, data: { pageId, binned: true } });
}

/* ── a post's categories and tags (17 Nov 2026) ─────────────────────────── */

const POSTS_LINK = Object.freeze({ label: 'Open Posts', href: '/app/services/arion_website_posts' });
const POSTS_PUBLISH_WORDS = 'It reaches your website the next time you publish (the Publish bar on Digital Presence > Website > Posts).';
const listWords = (names) => (names.length ? names.join(', ') : 'none');

/** The website's posts (not the trash), each with its landing page, categories and tags. Pinned to the business's site. */
async function postsRead(ctx) {
  const all = await deps.readSitePosts(ctx.pool, ctx.site.site_id);
  const terms = new Map((all.terms || []).map((t) => [String(t.termId).toLowerCase(), t]));
  const landings = new Map((all.landings || []).map((l) => [String(l.landingId).toLowerCase(), l]));
  const items = (all.posts || []).filter((p) => !p.trashed).slice(0, 200).map((p) => {
    const ts = (p.termIds || []).map((id) => terms.get(String(id).toLowerCase())).filter(Boolean);
    return {
      postId: String(p.postId), title: String(p.title || '(no title)'), status: String(p.status || 'draft'),
      landing: landings.get(String(p.landingId).toLowerCase())?.name || null,
      categories: ts.filter((t) => t.kind === 'category').map((t) => t.name),
      tags: ts.filter((t) => t.kind === 'tag').map((t) => t.name),
    };
  });
  const known = { categories: (all.terms || []).filter((t) => t.kind === 'category').map((t) => t.name), tags: (all.terms || []).filter((t) => t.kind === 'tag').map((t) => t.name) };
  return done({
    summary: items.length ? `The website has ${items.length} post${items.length === 1 ? '' : 's'}: ${items.slice(0, 12).map((p) => p.title).join(', ')}${items.length > 12 ? ', ...' : ''}.` : 'The website has no posts yet.',
    links: [POSTS_LINK],
    data: { siteId: String(ctx.site.site_id), items, known },
  });
}

/** Replace a post's categories and/or tags (a kind not sent stays). The Undo puts the names it had back. */
async function postTerms(ctx) {
  const postId = String(ctx.input?.postId || '');
  if (!GUID.test(postId)) return refuse(400, 'bad_post', 'Say which post (its postId from website.posts).');
  let categories; let tags;
  try { categories = checkTermNames(ctx.input?.categories); tags = checkTermNames(ctx.input?.tags); } catch (e) {
    return refuse(400, 'bad_names', e.message || 'Send the categories and tags as lists of names.');
  }
  if (categories === null && tags === null) return refuse(400, 'nothing_to_change', 'Say the categories or the tags the post should have.');
  const out = await deps.setPostTerms(ctx.pool, ctx.site.site_id, postId, { categories, tags }, argusActorLabel(ctx.actor.ownerEmail));
  if (!out) return refuse(404, 'post_not_found', 'That post is not on this website, so nothing was changed.');
  const said = [];
  if (categories !== null) said.push(`categories ${listWords(out.after.categories)} (was ${listWords(out.before.categories)})`);
  if (tags !== null) said.push(`tags ${listWords(out.after.tags)} (was ${listWords(out.before.tags)})`);
  return done({
    summary: `Changed "${out.title}": ${said.join('; ')}. ${POSTS_PUBLISH_WORDS}`,
    links: [POSTS_LINK],
    undo: {
      kind: 'website.post_terms',
      data: { siteId: String(ctx.site.site_id), postId, ...(categories !== null ? { categories: out.before.categories } : {}), ...(tags !== null ? { tags: out.before.tags } : {}) },
      until: null,
    },
    data: { siteId: String(ctx.site.site_id), postId, title: out.title, before: out.before, after: out.after, published: false },
  });
}

/**
 * The door's actions. write: needs an idempotencyKey. pro: needs ARGUS_WEBSITE_MIN_TIER
 * (an Undo never does: a business that moved down still clears what ARGUS proposed).
 */
/*
 * 7.6 (16 Nov 2026): on a Website Studio website (publish_mode static) an action runs its
 * `studio` half (idaStudioChanges.js) when IDA_WEBSITE_CHANGES is on; studioOnly actions
 * (Approve, its Undo, No, the proposal read) exist only there and are refused on WordPress,
 * so nothing is ever published on a WordPress website from Ask IDA.
 */
const S = (fn) => (ctx) => deps.studio[fn](ctx);
const NO_STUDIO_SECTION = async () => refuse(409, 'not_on_studio', 'On a Website Studio website IDA changes words and adds pages; add a section yourself in Website Studio. Nothing was changed.');
export const WEBSITE_ACTIONS = Object.freeze({
  'website.pages': { write: false, pro: true, run: pagesRead, studio: S('studioPages') },
  'website.change_text': { write: true, pro: true, run: changeText, studio: S('proposeChange') },
  'website.add_section': { write: true, pro: true, run: addSection, studio: NO_STUDIO_SECTION },
  'website.add_page': { write: true, pro: true, run: addPage, studio: S('proposePage') },
  'website.discard_proposal': { write: true, pro: false, run: discardProposal },
  'website.discard_page': { write: true, pro: false, run: discardPage },
  'website.proposal': { write: false, pro: true, studioOnly: true, studio: S('proposalView') },
  'website.approve': { write: true, pro: true, studioOnly: true, studio: S('approve') },
  'website.undo_change': { write: true, pro: false, studioOnly: true, studio: S('undoChange') },
  'website.discard_change': { write: true, pro: false, studioOnly: true, studio: S('discard') },
  'website.posts': { write: false, pro: false, run: postsRead },
  'website.post_terms': { write: true, pro: false, run: postTerms },
});

const inFlight = new Set();

/**
 * One action for one business, start to finish (everything after the token and the body).
 * @param {string} name
 * @param {{ tenantId, actor, key, input }} b  the door's body (routes/internal/argusActions.js readDoorBody)
 */
export async function runWebsiteAction(name, b) {
  const action = Object.prototype.hasOwnProperty.call(WEBSITE_ACTIONS, name) ? WEBSITE_ACTIONS[name] : null;
  if (!action) return refuse(404, 'unknown_action', `ARGUS cannot do "${name}" in ARION.`);
  if (action.write && !b.key) return refuse(400, 'idempotency_key_required', 'Send an idempotencyKey, so this is never done twice.');
  const pool = await deps.getServicesPool();
  const found = await resolveBusinessSite(pool, b.tenantId, b.input?.siteId);
  if (found.refusal) return found.refusal;
  const gate = await websitePlanGate(b.tenantId, found.site, { needPro: action.pro });
  if (gate.refusal) return gate.refusal;
  // 7.6, the 15 Nov rule: IDA Basic never writes, whatever the ARION plan.
  if (action.pro) {
    const level = await deps.idaLevel(b.tenantId);
    if (level) return level;
  }
  const studio = deps.studio.isStudioSite(found.site);
  // Approve, its Undo and No exist only for Website Studio: never a publish on a WordPress website.
  if (action.studioOnly && !studio) return refuse(409, 'not_studio', deps.studio.WORDPRESS_WORDS);
  // A Fast website (publish_mode 'static', lib/siteType.js) is edited in Website Studio's designs: with the
  // 7.6 switch off it is refused in words as before; on, never a free website (idaStudioChanges.siteRefusal).
  if (studio && (action.pro || action.studioOnly)) {
    const no = deps.studio.siteRefusal(found.site);
    if (no) {
      if (no.error === 'fast_website') return refuse(409, 'fast_website', 'This is a Fast website, which you change in Website Studio. ARGUS can propose changes on WordPress websites only for now, so nothing was changed.');
      return no;
    }
  }
  const run = studio && action.studio ? action.studio : action.run;
  if (!run) return refuse(409, 'not_studio', deps.studio.WORDPRESS_WORDS);
  // The words IDA writes may use the Business Profile (the fact guard counts it as the business's own).
  const brand = studio && action.studio && action.write && action.pro
    ? await deps.loadBrandContext(pool, { tenantId: b.tenantId, siteId: found.site.site_id }).catch(() => null) : null;
  const flightKey = action.write ? `${String(b.tenantId).toLowerCase()}|${name}|${b.key}` : null;
  if (flightKey && inFlight.has(flightKey)) return refuse(409, 'in_progress', 'This is already being done. Nothing was done twice; check again in a moment.');
  if (flightKey) inFlight.add(flightKey);
  try {
    return await run({ pool, tenantId: b.tenantId, actor: b.actor, key: b.key, input: b.input || {}, site: gate.site, tier: gate.tier, brand });
  } finally {
    if (flightKey) inFlight.delete(flightKey);
  }
}

export const __test__ = { readOwnerWords, readPage, aiRefusal, rankOf, inFlight };
