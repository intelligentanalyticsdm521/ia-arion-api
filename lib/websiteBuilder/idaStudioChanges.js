/**
 * lib/websiteBuilder/idaStudioChanges.js - changing a Website Studio website by
 * asking IDA (PLAN_IDA_WORK 7.6; mockup walks/MOCKUP_WEBSITE_CHANGES_BY_ARGUS_2026-11-10.html,
 * refreshed 16 Nov: "Ask IDA"). Built 16 Nov 2026 behind IDA_WEBSITE_CHANGES (off by default).
 *
 * The HH5 backend (argusWebsite.js) proposes changes on WordPress websites and
 * refused every Website Studio (static) website. This is the Website Studio half:
 *
 *   proposeChange   new words for a page: the model writes WORDS for numbered slots
 *                   (studioWords.js readSlots), code puts them into a copy of the saved
 *                   design, idaFactGuard.js refuses anything not backed by the business's
 *                   own facts, and the proposal is stored. Nothing on the website changes.
 *   proposePage     a new page: the model writes two blocks of words, code builds the page
 *                   (the business's real prices, the site's own form) and its menu item.
 *   approve         the owner's Approve in Ask IDA (kind website.publish, LUMEN): the change
 *                   goes into the design through Website Studio's own save (a kept version,
 *                   "IDA for <owner>"), and the answer tells the Portal whether to publish.
 *   undoChange      the Undo: the words (or the page) taken back out, a kept version again.
 *   discard         No: the proposal is thrown away.
 *
 * GUARDS (each mutation-tested in test/ida-website-changes.test.mjs):
 *   - the switch: IDA_WEBSITE_CHANGES=on, else every Website Studio action is refused in words
 *   - the business pin: every row read and written names tenant_id AND site_id
 *   - never a free website (lib/freeSites/policy.js isFreeSite), never a WordPress website
 *   - IDA Basic never writes (the entitlement answer's `ida` node), Pro and up
 *   - no invented facts or reviews (idaFactGuard.js), no em dashes
 *   - Approve only applies when the words on the page are still the ones IDA saw
 *   - the Portal publishes only when nothing else unpublished would go live with it
 */

import crypto from 'node:crypto';
import sql from 'mssql';
import * as designStore from '../siteDesign/store.js';
import { lastLive } from '../sitePublish/store.js';
import { isFreeSite } from '../freeSites/policy.js';
import { getEntitlements } from '../entitlements.js';
import { loadServicePrices } from './servicePricing.js';
import { meterAndAudit } from '../argus/callWrapper.js';
import { callAnthropic } from './anthropicClient.js';
import { ACTION_PAGE_EDIT, MODEL_PAGE_EDIT, meterErrorToHttp } from './aiEdit.js';
import { withoutEmDash, NO_EM_DASH_RULE } from './callEmitter.js';
import { devStubActive } from './aiDevStub.js';
import { factProblems, problemWords } from './idaFactGuard.js';
import {
  readSlots, applyWords, diffRows, newPageDoc, addMenuItem, removePage, pagesOf, findPage, siteText,
  freeSlug, pageParts, MAX_SLOT_CHARS,
} from './studioWords.js';

/* ── the switch ─────────────────────────────────────────────────────────── */

/** Is changing a Website Studio website by asking IDA switched on? Off unless IDA_WEBSITE_CHANGES is on/true. PURE. */
export function websiteChangesOn(env = process.env) {
  const v = String(env?.IDA_WEBSITE_CHANGES ?? '').trim().toLowerCase();
  return v === 'on' || v === 'true' || v === '1';
}

export const SWITCH_OFF_WORDS = 'Changing a Website Studio website by asking IDA is not switched on yet. You can change every word yourself in Website Studio. Nothing was changed.';
export const FREE_SITE_WORDS = 'IDA does not change free websites. You can change every word yourself in Website Studio, or move up to a Pro plan to have IDA do it. Nothing was changed.';
export const WORDPRESS_WORDS = 'IDA publishes changes only on websites built in Website Studio. Review this one in Website Pages. Nothing was published.';
export const IDA_BASIC_WORDS = 'IDA Basic answers questions from your business\'s data and does not write. Changing your website by asking IDA comes with IDA Advanced, on Pro plans and up. Nothing was changed.';

/* ── test seams ─────────────────────────────────────────────────────────── */

const TABLE = 'arion.ida_site_change';

async function saveRow(pool, r) {
  await pool.request()
    .input('id', sql.UniqueIdentifier, r.proposalId)
    .input('t', sql.UniqueIdentifier, r.tenantId)
    .input('s', sql.UniqueIdentifier, r.siteId)
    .input('kind', sql.NVarChar(10), r.kind)
    .input('page', sql.NVarChar(64), String(r.pageKey).slice(0, 64))
    .input('title', sql.NVarChar(200), r.pageTitle ? String(r.pageTitle).slice(0, 200) : null)
    .input('instruction', sql.NVarChar(2000), String(r.instruction || '').slice(0, 2000))
    .input('changes', sql.NVarChar(sql.MAX), JSON.stringify(r.changes))
    .input('diff', sql.NVarChar(sql.MAX), JSON.stringify(r.diff))
    .input('model', sql.NVarChar(64), r.model || null)
    .input('actor', sql.NVarChar(320), r.actorEmail ? String(r.actorEmail).slice(0, 320) : null)
    .query(`IF NOT EXISTS (SELECT 1 FROM ${TABLE} WHERE proposal_id = @id AND tenant_id = @t AND site_id = @s)
              INSERT INTO ${TABLE} (proposal_id, tenant_id, site_id, kind, page_key, page_title, instruction, changes_json, diff_json, model, actor_email)
              VALUES (@id, @t, @s, @kind, @page, @title, @instruction, @changes, @diff, @model, @actor)`);
}

async function getRow(pool, tenantId, siteId, proposalId) {
  const r = await pool.request()
    .input('id', sql.UniqueIdentifier, proposalId)
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('s', sql.UniqueIdentifier, siteId)
    .query(`SELECT * FROM ${TABLE} WHERE proposal_id = @id AND tenant_id = @t AND site_id = @s`);
  return r.recordset?.[0] || null;
}

/** Move a row from one status to the next (only from `from`: a double press does nothing twice). → rows moved. */
async function moveRow(pool, tenantId, siteId, proposalId, from, to, extra = {}) {
  const r = await pool.request()
    .input('id', sql.UniqueIdentifier, proposalId)
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('s', sql.UniqueIdentifier, siteId)
    .input('from', sql.NVarChar(12), from)
    .input('to', sql.NVarChar(12), to)
    .input('vb', sql.BigInt, extra.versionBefore ?? null)
    .input('va', sql.BigInt, extra.versionAfter ?? null)
    .input('by', sql.NVarChar(320), extra.by ? String(extra.by).slice(0, 320) : null)
    .query(`UPDATE ${TABLE} SET status = @to,
              version_before = COALESCE(@vb, version_before), version_after = COALESCE(@va, version_after),
              applied_at = CASE WHEN @to = N'applied' THEN SYSDATETIMEOFFSET() ELSE applied_at END,
              applied_by = CASE WHEN @to = N'applied' THEN @by ELSE applied_by END,
              undone_at = CASE WHEN @to = N'undone' THEN SYSDATETIMEOFFSET() ELSE undone_at END
             WHERE proposal_id = @id AND tenant_id = @t AND site_id = @s AND status = @from;
            SELECT @@ROWCOUNT AS n;`);
  return r.recordset?.[0]?.n ?? 0;
}

async function listDrafts(pool, tenantId, siteId) {
  const r = await pool.request()
    .input('t', sql.UniqueIdentifier, tenantId)
    .input('s', sql.UniqueIdentifier, siteId)
    .query(`SELECT TOP 20 proposal_id, page_title, created_at FROM ${TABLE}
             WHERE tenant_id = @t AND site_id = @s AND kind = N'page' AND status = N'proposed' ORDER BY created_at DESC`);
  return r.recordset || [];
}

export const idaStudioDeps = {
  env: process.env,
  getEntitlements,
  design: designStore,
  lastLive,
  loadServicePrices,
  meterAndAudit,
  callModel: callAnthropic,
  saveRow, getRow, moveRow, listDrafts,
};
const deps = idaStudioDeps;

/* ── words and shapes ───────────────────────────────────────────────────── */

const refuse = (status, error, summary, data = null) => ({ status, ok: false, error, summary, links: [], undo: null, data });
const done = ({ summary, links = [], undo = null, data = null }) => ({ status: 200, ok: true, summary, links, undo, data });
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** "IDA for <owner email>": who saved the version (Website Studio's Versions list shows it). PURE. */
export function idaSaver(email, undo = false) {
  return `IDA for ${String(email || 'the owner').trim()}${undo ? ' (Undo)' : ''}`.slice(0, 200);
}

/** Where the owner opens Website Studio for this site. PURE. */
export function studioLink(siteId, pageId = null) {
  const q = new URLSearchParams({ siteId: String(siteId), studio: 'page', ...(pageId ? { id: String(pageId) } : {}) });
  return `/app/services/arion_website_pages?${q.toString()}`;
}

/** The proposal id for this business, action and key: a repeat finds the same row. PURE. */
export function changeIdFor(tenantId, name, key) {
  const h = crypto.createHash('sha256').update(`ida-studio|${String(tenantId).toLowerCase()}|${name}|${key}`).digest();
  h[6] = (h[6] & 0x0f) | 0x50; h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}

/** Is this a Website Studio (static) website? PURE. */
export function isStudioSite(site) {
  return String(site?.publish_mode || '').trim().toLowerCase() === 'static';
}

/**
 * The 15 Nov rule (IDA Basic never writes content; IDA Advanced comes with Pro): a decided
 * `ida` node must say advanced or ultra; basic is refused whatever the ARION plan. With no
 * `ida` node (IDA_TIERS off on the platform) the ARION Pro rung (argusWebsite.js) decides.
 * → null (allowed) | a refusal.
 */
export async function idaLevelRefusal(tenantId) {
  let payload = null;
  try { payload = await deps.getEntitlements(tenantId); } catch { payload = null; }
  const ida = payload && payload.ida;
  if (!ida || ida.decided !== true) return null;
  const tier = String(ida.tier || '').toLowerCase();
  if (tier === 'advanced' || tier === 'ultra') return null;
  return refuse(403, 'ida_basic_only', IDA_BASIC_WORDS, { idaTier: tier || null });
}

/** The site checks every Website Studio action shares. → null | a refusal. PURE. */
export function siteRefusal(site, env = deps.env) {
  if (!websiteChangesOn(env)) return refuse(409, 'fast_website', SWITCH_OFF_WORDS);
  if (isFreeSite(site)) return refuse(403, 'free_website', FREE_SITE_WORDS);
  if (!isStudioSite(site)) return refuse(409, 'not_studio', WORDPRESS_WORDS);
  return null;
}

async function readDesign(pool, siteId) {
  const row = await deps.design.getDesign(pool, siteId, 'production');
  if (!row) return null;
  try {
    const d = JSON.parse(row.design_json);
    return d && Array.isArray(d.pages) ? { site: d, row } : null;
  } catch { return null; }
}

function brandText(brand) {
  if (!brand) return '';
  return [brand.business_name, brand.industry, brand.description, brand.tagline, brand.target_audience,
    Array.isArray(brand.services) ? brand.services.join(', ') : brand.services, brand.location, brand.phone, brand.email, brand.hours]
    .filter((v) => String(v || '').trim()).join('\n');
}

function pricesText(services) {
  return (services || []).map((s) => `${s.name}: ${s.price || ''} ${s.period || ''} ${s.description || ''}`).join('\n');
}

const RULES = [
  'Write as the business, in plain words its customers use. American spelling.',
  'Never invent a fact: no prices, phone numbers, emails, addresses, hours, dates, counts, years, guarantees, licenses, awards or offers that are not in the material given (the page, the business, the price list or the owner\'s request).',
  'Never write a review, a rating, a testimonial or what customers say.',
  'Never mention artificial intelligence, a model or a vendor.',
  NO_EM_DASH_RULE.replace(/^- /, ''),
  'Answer with JSON only. No prose, no markdown fences.',
];

/** The prompt for new words on a page. Slots are numbered s1..sN; their ids never reach the model. PURE. */
export function changePrompt({ slots, brand, instruction, pageTitle }) {
  const system = [
    `You change the words on one page of a small business's website ("${pageTitle}").`,
    'You get the words as numbered slots. Return new words only for the slots the request needs; leave every other slot out.',
    'Rules:', ...RULES.map((r) => `- ${r}`),
    'Reply with exactly: { "changes": [ { "slot": "s3", "words": "..." } ], "summary": "one short sentence" }',
  ].join('\n');
  const user = [
    'THE BUSINESS', brandText(brand) || '(no details on file)', '',
    'THE WORDS NOW', ...slots.map((s, i) => `s${i + 1} [${s.where}, ${s.label}]: ${JSON.stringify(s.words)}`), '',
    'WHAT THE OWNER ASKED FOR', String(instruction || '').trim(),
  ].join('\n');
  return { system, user };
}

/** The prompt for a new page's words. PURE. */
export function pagePrompt({ title, brand, instruction, prices }) {
  const system = [
    `You write the words for a new page on a small business's website, called "${title}".`,
    'Write two short blocks: intro (one or two sentences under the page title) and whatWeDo (a short paragraph on what the business does for this, how it works and how to get started).',
    'Prices are added by the website itself from the business\'s price list: never write a price.',
    'Rules:', ...RULES.map((r) => `- ${r}`),
    'Reply with exactly: { "intro": "...", "whatWeDo": "..." }',
  ].join('\n');
  const user = [
    'THE BUSINESS', brandText(brand) || '(no details on file)', '',
    'THE PRICE LIST (for your facts only)', pricesText(prices) || '(none)', '',
    'WHAT THE OWNER ASKED FOR', String(instruction || '').trim(),
  ].join('\n');
  return { system, user };
}

/** A stand-in for the model on a local dev database only (aiDevStub.js rules). */
function devModel(env = deps.env) {
  if (!devStubActive(env)) return null;
  return async ({ system, user }) => {
    let data;
    if (/new page/i.test(system)) data = { intro: 'Dev stand-in: a short line about this service.', whatWeDo: 'Dev stand-in: what the business does for this and how to get started.' };
    else {
      const first = /s(\d+) \[[^\]]*Heading\]/.exec(user);
      data = { changes: [{ slot: `s${first ? first[1] : 1}`, words: 'Dev stand-in heading' }], summary: 'Dev stand-in change.' };
    }
    const text = JSON.stringify(data);
    return { ok: true, data, text, inputTokens: Math.ceil((system.length + user.length) / 4), outputTokens: Math.ceil(text.length / 4), latencyMs: 5 };
  };
}

/** One metered model call (ARGUS meter first: a refused plan or an empty month never costs a token). */
async function writeWords(ctx, { system, user, scope }) {
  const callModel = devModel() || deps.callModel;
  let raw = null;
  const metered = await deps.meterAndAudit({
    pool: ctx.pool, tenantId: ctx.tenantId, userId: ctx.actor?.ownerUserId || null,
    actionType: ACTION_PAGE_EDIT, provider: 'anthropic', model: MODEL_PAGE_EDIT,
    meta: { surface: 'ida.website_changes', scope },
    runCall: async () => {
      const out = await callModel({ model: MODEL_PAGE_EDIT, system, user, maxTokens: 1500, responseFormat: 'json' });
      if (!out?.ok) {
        const err = new Error(out?.error?.message || 'The writing service did not answer.');
        err.code = out?.error?.code;
        err.usage = { inputTokens: out?.inputTokens || 0, outputTokens: out?.outputTokens || 0 };
        throw err;
      }
      raw = out.data;
      return { inputTokens: out.inputTokens || 0, outputTokens: out.outputTokens || 0, data: out.data };
    },
  });
  if (!metered.ok) { const e = meterErrorToHttp(metered.error); return { refusal: refuse(e.status, String(e.code).toLowerCase(), e.message.replace(/ARGUS AI/g, 'IDA')) }; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { refusal: refuse(502, 'ai_unreadable', 'IDA answered in a shape we could not use. Nothing was changed. Try asking again.') };
  return { raw };
}

/** The answer for a stored proposal (a new one, or a repeat of the same key). PURE. */
export function proposalAnswer({ siteId, proposalId, kind, pageId, pageTitle, diff, parts = [], menu = null }) {
  const newPage = kind === 'page';
  const summary = newPage
    ? `A new page, ${pageTitle}, is ready to look at. Nothing is on your website until you approve it.`
    : `Here is the change for the ${pageTitle} page. Nothing on your website has changed yet.`;
  return done({
    summary,
    links: [],
    undo: { kind: 'website.discard_change', data: { siteId: String(siteId), proposalId }, until: null },
    data: {
      proposalId, siteId: String(siteId), pageId: String(pageId), pageTitle, studio: true, approvable: true, newPage,
      diff, parts, menu, published: false,
      preview: `/app/services/arion_website_pages?${new URLSearchParams({ siteId: String(siteId), idaChange: proposalId }).toString()}`,
    },
  });
}

function rowView(row) {
  let diff = []; let changes = null;
  try { diff = JSON.parse(row.diff_json); } catch { diff = []; }
  try { changes = JSON.parse(row.changes_json); } catch { changes = null; }
  return { row, diff, changes };
}

function answerFromRow(row, siteId) {
  const { diff, changes } = rowView(row);
  return proposalAnswer({
    siteId, proposalId: String(row.proposal_id).toLowerCase(), kind: row.kind, pageId: row.page_key, pageTitle: row.page_title,
    diff, parts: row.kind === 'page' ? pageParts(changes?.doc) : [], menu: row.kind === 'page' ? changes?.menu || null : null,
  });
}

/* ── the actions ────────────────────────────────────────────────────────── */

/** The Website Studio website's pages (and the new pages IDA keeps as drafts). */
export async function studioPages(ctx) {
  const d = await readDesign(ctx.pool, ctx.site.site_id);
  if (!d) return done({ summary: 'The website has no pages yet. Build it in Website Studio first.', data: { siteId: String(ctx.site.site_id), items: [] } });
  const pages = pagesOf(d.site);
  const drafts = websiteChangesOn(deps.env) ? await deps.listDrafts(ctx.pool, ctx.tenantId, ctx.site.site_id).catch(() => []) : [];
  const draftWords = drafts.length ? ` New pages IDA kept as drafts: ${drafts.map((x) => `${x.page_title} (proposalId ${String(x.proposal_id).toLowerCase()})`).join(', ')}.` : '';
  return done({
    summary: `The website has ${pages.length} page${pages.length === 1 ? '' : 's'}: ${pages.slice(0, 20).map((p) => p.title).join(', ')}.${draftWords}`,
    links: [{ label: 'Open Website Studio', href: studioLink(ctx.site.site_id) }],
    data: { siteId: String(ctx.site.site_id), studio: true, items: pages, drafts: drafts.map((x) => ({ proposalId: String(x.proposal_id).toLowerCase(), title: x.page_title })) },
  });
}

/** New words for one page (website.change_text on a Website Studio website). */
export async function proposeChange(ctx) {
  const words = String(ctx.input?.instruction || '').replace(/\s+/g, ' ').trim();
  if (!words) return refuse(400, 'no_instruction', 'Say what should change, in a sentence or two.');
  const proposalId = changeIdFor(ctx.tenantId, 'website.change_text', ctx.key);
  const again = await deps.getRow(ctx.pool, ctx.tenantId, ctx.site.site_id, proposalId);
  if (again) return answerFromRow(again, ctx.site.site_id);
  const d = await readDesign(ctx.pool, ctx.site.site_id);
  if (!d) return refuse(404, 'no_design', 'This website has nothing built in Website Studio yet, so there is nothing to change.');
  const { page, slots } = readSlots(d.site, ctx.input?.pageId);
  if (!page) return refuse(404, 'page_not_found', `That page is not on the website. Its pages are: ${pagesOf(d.site).map((p) => p.title).join(', ')}.`);
  if (!slots.length) return refuse(422, 'empty_page', `"${page.title}" has no words IDA can change. Change it in Website Studio.`);
  const brand = ctx.brand || null;
  const { system, user } = changePrompt({ slots, brand, instruction: words, pageTitle: page.title });
  const w = await writeWords(ctx, { system, user, scope: 'change' });
  if (w.refusal) return w.refusal;
  const known = [siteText(d.site), brandText(brand), words].join('\n');
  const changes = [];
  for (const c of Array.isArray(w.raw.changes) ? w.raw.changes : []) {
    const n = Number(String(c?.slot || '').replace(/^s/i, ''));
    const slot = Number.isInteger(n) && n >= 1 ? slots[n - 1] : null;
    if (!slot) continue;
    const after = withoutEmDash(String(c?.words ?? '').replace(/\r/g, '').trim()).slice(0, MAX_SLOT_CHARS);
    if (!after && slot.shape !== 'text') continue;
    if (after === slot.words) continue;
    if (changes.some((x) => x.slot === slot.id)) continue;
    const problems = factProblems(after, { known, before: slot.words });
    if (problems.length) return refuse(422, 'unbacked_fact', problemWords(problems), { problems });
    changes.push({ slot: slot.id, before: slot.words, after });
  }
  if (!changes.length) return refuse(422, 'nothing_to_change', 'IDA did not find any words to change for that request. Nothing was changed. Try saying it another way.');
  const diff = diffRows(slots, changes);
  await deps.saveRow(ctx.pool, {
    proposalId, tenantId: ctx.tenantId, siteId: ctx.site.site_id, kind: 'change', pageKey: page.id, pageTitle: page.title,
    instruction: words, changes, diff, model: MODEL_PAGE_EDIT, actorEmail: idaSaver(ctx.actor?.ownerEmail),
  });
  return proposalAnswer({ siteId: ctx.site.site_id, proposalId, kind: 'change', pageId: page.id, pageTitle: page.title, diff });
}

/** A new page (website.add_page on a Website Studio website). */
export async function proposePage(ctx) {
  const words = String(ctx.input?.instruction || '').replace(/\s+/g, ' ').trim();
  if (!words) return refuse(400, 'no_instruction', 'Say what the new page is for, in a sentence or two.');
  const title = String(ctx.input?.title || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!title) return refuse(400, 'title_required', 'Give the new page a name.');
  const proposalId = changeIdFor(ctx.tenantId, 'website.add_page', ctx.key);
  const again = await deps.getRow(ctx.pool, ctx.tenantId, ctx.site.site_id, proposalId);
  if (again) return answerFromRow(again, ctx.site.site_id);
  const d = await readDesign(ctx.pool, ctx.site.site_id);
  if (!d) return refuse(404, 'no_design', 'This website has nothing built in Website Studio yet. Build it there first.');
  if (findPage(d.site, title)) return refuse(409, 'page_exists', `The website already has a page called "${title}". Ask IDA to change that page instead.`);
  const prices = await deps.loadServicePrices(ctx.pool, ctx.tenantId).catch(() => ({ services: [] }));
  const services = Array.isArray(prices?.services) ? prices.services : [];
  const brand = ctx.brand || null;
  const w = await writeWords(ctx, { ...pagePrompt({ title, brand, instruction: words, prices: services }), scope: 'page' });
  if (w.refusal) return w.refusal;
  const intro = withoutEmDash(String(w.raw.intro ?? '').trim()).slice(0, 600);
  const whatWeDo = withoutEmDash(String(w.raw.whatWeDo ?? '').trim()).slice(0, MAX_SLOT_CHARS);
  if (!intro && !whatWeDo) return refuse(422, 'nothing_written', 'IDA did not write anything for the new page. Nothing was changed. Try saying what it is for another way.');
  const known = [siteText(d.site), brandText(brand), words, pricesText(services), title].join('\n');
  const problems = [...factProblems(intro, { known }), ...factProblems(whatWeDo, { known })];
  if (problems.length) return refuse(422, 'unbacked_fact', problemWords(problems), { problems });
  const slug = freeSlug(d.site, title);
  const doc = newPageDoc({ site: d.site, title, slug, words: { intro, whatWeDo }, prices: services });
  const href = `/${slug}/`;
  const withMenu = addMenuItem(d.site, { label: title, href });
  const menu = withMenu.added ? { label: title, href, menu: withMenu.menu } : null;
  const diff = [
    { where: 'New page', label: 'Page', before: '', after: `${title} (${href})` },
    ...(intro ? [{ where: `${title} page`, label: 'Intro', before: '', after: intro }] : []),
    ...(whatWeDo ? [{ where: `${title} page`, label: 'What we do', before: '', after: whatWeDo }] : []),
    ...(menu ? [{ where: 'Every page (header)', label: 'Main menu', before: '', after: `${title}, at the end` }] : []),
  ];
  await deps.saveRow(ctx.pool, {
    proposalId, tenantId: ctx.tenantId, siteId: ctx.site.site_id, kind: 'page', pageKey: doc.id, pageTitle: title,
    instruction: words, changes: { doc, menu }, diff, model: MODEL_PAGE_EDIT, actorEmail: idaSaver(ctx.actor?.ownerEmail),
  });
  return proposalAnswer({ siteId: ctx.site.site_id, proposalId, kind: 'page', pageId: doc.id, pageTitle: title, diff, parts: pageParts(doc), menu });
}

/** The design with this proposal in it (Approve, and the Preview). → { ok, site } | { ok: false, refusal }. PURE. */
export function designWith(site, row) {
  const { changes } = rowView(row);
  if (row.kind === 'page') {
    const doc = changes?.doc;
    if (!doc || !doc.id) return { ok: false, refusal: refuse(422, 'bad_proposal', 'That proposal cannot be read. Ask IDA again.') };
    if ((site.pages || []).some((p) => String(p.id) === String(doc.id) || String(p.meta?.slug || '') === String(doc.meta?.slug || '\u0000'))) {
      return { ok: false, refusal: refuse(409, 'page_exists', `The website already has a page at /${doc.meta?.slug}/. Nothing was changed.`) };
    }
    let next = { ...site, pages: [...(site.pages || []), doc] };
    if (changes.menu) next = addMenuItem(next, { label: changes.menu.label, href: changes.menu.href }).site;
    return { ok: true, site: next };
  }
  const applied = applyWords(site, changes || []);
  if (!applied.ok) {
    return { ok: false, refusal: refuse(409, 'page_changed', 'Those words on your website changed since IDA proposed this, so nothing was changed. Ask IDA again and it will start from the page as it is now.') };
  }
  return { ok: true, site: applied.site };
}

/** Would a publish now send only this change? Nothing else saved since the last live publish. */
async function publishable(pool, siteId, designRow) {
  const live = await deps.lastLive(pool, siteId, 'production').catch(() => null);
  if (!live) return false;
  const liveAt = new Date(live.finished_at || live.started_at).getTime();
  const savedAt = new Date(designRow.updated_at).getTime();
  return Number.isFinite(liveAt) && Number.isFinite(savedAt) && savedAt <= liveAt + 1000;
}

async function newestVersionId(pool, siteId) {
  const rows = await deps.design.listVersions(pool, siteId, 'production');
  return rows?.[0]?.version_id != null ? String(rows[0].version_id) : null;
}

function readProposalId(input) {
  const id = String(input?.proposalId || '');
  return GUID.test(id) ? id.toLowerCase() : null;
}

/** Approve (kind website.publish in LUMEN): the change goes into the saved design as a kept version. */
export async function approve(ctx) {
  const proposalId = readProposalId(ctx.input);
  if (!proposalId) return refuse(400, 'bad_proposal', 'That proposal reference is not valid.');
  const row = await deps.getRow(ctx.pool, ctx.tenantId, ctx.site.site_id, proposalId);
  if (!row) return refuse(404, 'proposal_not_found', 'That change is not on this website.');
  if (row.status === 'applied') return refuse(409, 'already_approved', 'That change is already on your website.');
  if (row.status !== 'proposed') return refuse(409, 'not_proposed', 'That change was thrown away or undone. Ask IDA again.');
  const d = await readDesign(ctx.pool, ctx.site.site_id);
  if (!d) return refuse(404, 'no_design', 'This website has nothing built in Website Studio yet.');
  const next = designWith(d.site, row);
  if (!next.ok) return next.refusal;
  const canPublish = await publishable(ctx.pool, ctx.site.site_id, d.row);
  const versionBefore = await newestVersionId(ctx.pool, ctx.site.site_id);
  const text = designStore.checkDesign(next.site);
  const saved = await deps.design.putDesign(ctx.pool, {
    siteId: ctx.site.site_id, env: 'production', text, by: idaSaver(ctx.actor?.ownerEmail), kind: 'save', baseHash: d.row.content_hash,
  });
  if (saved?.conflict) return refuse(409, 'page_changed', 'Your website was saved in Website Studio at the same moment, so nothing was changed. Ask IDA again.');
  const versionAfter = await newestVersionId(ctx.pool, ctx.site.site_id);
  await deps.moveRow(ctx.pool, ctx.tenantId, ctx.site.site_id, proposalId, 'proposed', 'applied', { versionBefore, versionAfter, by: ctx.actor?.ownerEmail || null });
  const what = row.kind === 'page' ? `The ${row.page_title} page is on your website` : `The change to the ${row.page_title} page is saved`;
  return done({
    summary: canPublish
      ? `${what}. It goes live as soon as the publish finishes. Website Studio keeps the earlier version.`
      : `${what} in Website Studio. It is not live yet: you have other changes in Website Studio that are not published, so press Publish there when they are all ready.`,
    links: [{ label: 'Open Website Studio', href: studioLink(ctx.site.site_id, row.page_key) }],
    undo: { kind: 'website.undo_change', data: { siteId: String(ctx.site.site_id), proposalId }, until: null },
    data: { proposalId, siteId: String(ctx.site.site_id), versionBefore, versionAfter, publish: canPublish ? { siteId: String(ctx.site.site_id), env: 'production' } : null },
  });
}

/** Undo of an approved change: the words (or the new page) taken back out, as a kept version. */
export async function undoChange(ctx) {
  const proposalId = readProposalId(ctx.input);
  if (!proposalId) return refuse(400, 'bad_proposal', 'That proposal reference is not valid.');
  const row = await deps.getRow(ctx.pool, ctx.tenantId, ctx.site.site_id, proposalId);
  if (!row) return refuse(404, 'proposal_not_found', 'That change is not on this website.');
  if (row.status === 'undone') return done({ summary: 'That change was already undone.', data: { proposalId } });
  if (row.status !== 'applied') return refuse(409, 'not_applied', 'That change is not on your website, so there is nothing to undo.');
  const d = await readDesign(ctx.pool, ctx.site.site_id);
  if (!d) return refuse(404, 'no_design', 'This website has nothing built in Website Studio.');
  const { changes } = rowView(row);
  let next;
  if (row.kind === 'page') {
    next = removePage(d.site, changes?.doc?.id, changes?.menu?.href || `/${changes?.doc?.meta?.slug}/`);
    if (!next.removed) return refuse(409, 'page_gone', 'That page is not on your website any more. Nothing was changed.');
  } else {
    next = applyWords(d.site, (changes || []).map((c) => ({ slot: c.slot, before: c.after, after: c.before })));
    if (!next.ok) {
      return refuse(409, 'page_changed', 'Those words were changed again since IDA put them on your website, so IDA left them. Open Website Studio, press Versions and restore the save from before IDA\'s change.');
    }
  }
  const canPublish = await publishable(ctx.pool, ctx.site.site_id, d.row);
  const text = designStore.checkDesign(next.site);
  const saved = await deps.design.putDesign(ctx.pool, {
    siteId: ctx.site.site_id, env: 'production', text, by: idaSaver(ctx.actor?.ownerEmail, true), kind: 'restore', baseHash: d.row.content_hash,
  });
  if (saved?.conflict) return refuse(409, 'page_changed', 'Your website was saved in Website Studio at the same moment, so nothing was undone. Try again.');
  await deps.moveRow(ctx.pool, ctx.tenantId, ctx.site.site_id, proposalId, 'applied', 'undone');
  return done({
    summary: canPublish ? 'Put the earlier words back. It goes live as soon as the publish finishes.' : 'Put the earlier words back in Website Studio. Press Publish there to make it live.',
    data: { proposalId, siteId: String(ctx.site.site_id), publish: canPublish ? { siteId: String(ctx.site.site_id), env: 'production' } : null },
  });
}

/** No: the proposal is thrown away (it was never on the website). */
export async function discard(ctx) {
  const proposalId = readProposalId(ctx.input);
  if (!proposalId) return refuse(400, 'bad_proposal', 'That proposal reference is not valid.');
  const moved = await deps.moveRow(ctx.pool, ctx.tenantId, ctx.site.site_id, proposalId, 'proposed', 'discarded');
  if (moved) return done({ summary: 'Threw the proposed change away. Nothing on your website changed.', data: { proposalId, status: 'discarded' } });
  const row = await deps.getRow(ctx.pool, ctx.tenantId, ctx.site.site_id, proposalId);
  if (!row) return refuse(404, 'proposal_not_found', 'That change is not on this website.');
  if (row.status === 'applied') return refuse(409, 'already_approved', 'That change is on your website. Use Undo to take it back.');
  return done({ summary: 'That change was already thrown away.', data: { proposalId, status: row.status } });
}

/** One proposal for the card and the Preview: its diff and the design with it in. Read only. */
export async function proposalView(ctx) {
  const proposalId = readProposalId(ctx.input);
  if (!proposalId) return refuse(400, 'bad_proposal', 'That proposal reference is not valid.');
  const row = await deps.getRow(ctx.pool, ctx.tenantId, ctx.site.site_id, proposalId);
  if (!row) return refuse(404, 'proposal_not_found', 'That change is not on this website.');
  const base = answerFromRow(row, ctx.site.site_id);
  const d = await readDesign(ctx.pool, ctx.site.site_id);
  const preview = d && row.status === 'proposed' ? designWith(d.site, row) : null;
  return done({
    summary: base.summary,
    data: { ...base.data, status: row.status, design: preview?.ok ? preview.site : null, conflict: preview && !preview.ok ? preview.refusal.summary : null },
  });
}

export const __test__ = { readDesign, publishable, rowView, refuse, TABLE };
