// test/argus-website-door.test.mjs - HH5: website changes by asking ARGUS
// (SCOPE_WEBSITE_CHANGES_BY_ARGUS_2026-11-10). ARION's ARGUS door
// (routes/internal/argusActions.js) and its actions
// (lib/websiteBuilder/argusWebsite.js). Nothing reaches a database, a model or
// a website: the pool, the site client and the model are stubbed.
//
// MUTATIONS (each turned this file red, then was restored):
//   1. the plan gate's Pro check removed (Standard passes)          -> "Standard is refused before any model"
//   2. readSite's SQL without tenant_id = @t (any business's site by id) -> "pin (static): every arion read ..."
//      (also caught by test/ai-reads-one-business.test.mjs, which now scans this door)
//   3. addSection without the asked-kind refusal (16 Nov 2026)          -> "GUARD D-ASK-IDA-ADDS-TESTIMONIALS ..."
//   4. addSection keeping a testimonials section the model proposed     -> "GUARD D-ASK-IDA-ADDS-TESTIMONIALS ..."
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';

import { makeArgusActionsRouter, argusDoorDeps, readDoorBody } from '../routes/internal/argusActions.js';
import {
  argusWebsiteDeps, runWebsiteAction, proposalIdFor, ARGUS_WEBSITE_MIN_TIER, WEBSITE_ACTIONS, reviewLink,
} from '../lib/websiteBuilder/argusWebsite.js';
import { proposePageEdit as realProposePageEdit } from '../lib/websiteBuilder/aiEdit.js';
import { _resetArgusTablesProbe } from '../lib/argus/tables.js';
import { buildStarterSection } from '../lib/websiteBuilder/starterSections.js';

const T = 'a0000001-0000-4000-8000-000000000001';
const T2 = 'a0000002-0000-4000-8000-000000000002';
const SITE = 'd0000001-0000-4000-8000-000000000001';
const SITE2 = 'd0000002-0000-4000-8000-000000000002';
const TOKEN = 'door-secret';
const BRAND = { business_name: 'Acme Gutters' };

const SITES = [
  { site_id: SITE, tenant_id: T, domain: 'acme.example', arion_tier: 'pro', created_at: new Date('2026-01-01') },
  { site_id: SITE2, tenant_id: T2, domain: 'other.example', arion_tier: 'pro', created_at: new Date('2026-01-01') },
];

const hero = buildStarterSection('hero', BRAND).node;
const about = buildStarterSection('about', BRAND).node;

/** A pool that answers ARGUS metering (the real aiEdit path) and records every statement. */
function fakePool() {
  const calls = [];
  return {
    calls,
    request() {
      const req = {
        input() { return req; },
        async query(text) {
          const t = String(text);
          calls.push(t.replace(/\s+/g, ' ').trim());
          if (t.includes("OBJECT_ID('argus.credit_grant'")) return { recordset: [{ id: 1 }] };
          if (t.includes('platform_config')) return { recordset: [{ value: 'true' }] };
          if (t.includes('credits_per_call')) return { recordset: [{ credits_per_call: 3, outlier_cap_usd: 0.5, is_active: true }] };
          return { recordset: [] };
        },
        async execute(proc) { calls.push(`EXEC ${proc}`); return { recordset: [{ balance: 500, lifetime_granted: 500, lifetime_spent: 0, lifetime_refunded: 0 }] }; },
      };
      return req;
    },
  };
}

/** Every dep stubbed; `log` records what was called. Returns a restore(). */
function stubDeps({ tier = 'pro', owned = 'owned', tree = [hero, about], pageStatus = 'publish', stored = new Map(), over = {} } = {}) {
  const saved = { ...argusWebsiteDeps };
  const log = { sitesListedFor: [], sitesReadFor: [], fetches: [], created: [], trashed: [], proposals: [], saved: [], resolved: [], models: 0 };
  const pool = fakePool();
  Object.assign(argusWebsiteDeps, {
    getServicesPool: async () => pool,
    listSites: async (_p, tenantId) => { log.sitesListedFor.push(tenantId); return SITES.filter((s) => s.tenant_id === tenantId); },
    // The business pin: the named site is read only together with the business.
    readSite: async (_p, tenantId, siteId) => { log.sitesReadFor.push([tenantId, siteId]); return SITES.find((s) => s.tenant_id === tenantId && s.site_id === siteId) || null; },
    purchasedArionTier: async () => ({ state: owned, tier: owned === 'owned' ? tier : null }),
    loadBrandContext: async () => BRAND,
    fetchPages: async () => ({ ok: true, data: { pages: [{ page_id: 7, title: 'Home', status: 'publish', type: 'page', slug: 'home' }, { page_id: 9, title: 'Contact', status: 'publish', type: 'page' }, { page_id: 11, title: 'A post', type: 'post' }] } }),
    fetchPageSections: async (_s, pageId) => { log.fetches.push(pageId); return { ok: true, data: { page_id: pageId, title: 'Home', status: pageStatus, elementor_data: tree } }; },
    createPage: async (_s, payload) => { log.created.push(payload); return { ok: true, data: { page_id: 42 } }; },
    trashPage: async (_s, pageId) => { log.trashed.push(pageId); return { ok: true }; },
    getSiteCapability: async () => ({ known: true, elementorActive: true, proActive: true }),
    proposeSectionEdit: async (a) => {
      log.models += 1; log.proposals.push({ scope: 'section', ...a });
      const after = { ...a.fields, headline: 'Open 8 to 5' };
      return { ok: true, proposal: { proposal_id: 'x', scope: 'section', kind: a.kind, before: a.fields, after, diff: [{ label: 'Headline', beforeText: a.fields.headline, afterText: 'Open 8 to 5' }], diff_plain: `Headline: "${a.fields.headline}" -> "Open 8 to 5"`, cost_units: 1, model: 'm' } };
    },
    proposePageEdit: async (a) => {
      log.models += 1; log.proposals.push({ scope: 'page', ...a });
      const first = a.sections.find((s) => s.editable);
      return {
        ok: true,
        proposal: {
          proposal_id: 'x', scope: 'page', skipped: [], summary: '', cost_units: 4, model: 'm', diff_plain: 'x',
          edits: first ? [{ index: first.index, kind: first.kind, label: 'Hero banner', before: first.fields, after: { ...first.fields, headline: 'Gutters done right' }, diff: [{ label: 'Headline', beforeText: first.fields.headline, afterText: 'Gutters done right' }] }] : [],
          additions: [{ kind: 'testimonials', label: 'Testimonials', afterIndex: 5, fields: { headline: 'What our customers say' }, diff: [] }],
        },
      };
    },
    saveProposal: async (_p, row) => { log.saved.push(row); stored.set(row.proposalId, { ...row, page_id: row.pageId, diff_plain: row.diffPlain, scope: row.scope, status: 'proposed' }); return { ok: true, stored: true }; },
    getProposal: async (_p, { proposalId }) => stored.get(proposalId) || null,
    resolveProposal: async (_p, a) => { log.resolved.push(a); const r = stored.get(a.proposalId); if (r && r.status === 'proposed') { r.status = a.status; return 1; } return 0; },
    devModel: () => null,
    ...over,
  });
  return { log, pool, stored, restore: () => Object.assign(argusWebsiteDeps, saved) };
}

const body = (input = {}, key = 'k-1', tenantId = T) => ({ tenantId, actor: { ownerUserId: null, ownerEmail: 'owner@acme.example', allowedBy: 'owner@acme.example', actionId: 'act-1' }, idempotencyKey: key, input });
const b = (input, key, tenantId) => readDoorBody(body(input, key, tenantId));

async function withServer(fn, env = { PLATFORM_INTERNAL_TOKEN: TOKEN }) {
  const savedEnv = argusDoorDeps.env;
  argusDoorDeps.env = env;
  const app = express();
  app.use(express.json());
  app.use('/internal/argus', makeArgusActionsRouter());
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const url = `http://127.0.0.1:${server.address().port}/internal/argus/actions`;
  try { return await fn(url); } finally { argusDoorDeps.env = savedEnv; server.close(); }
}
const post = (url, name, payload, token = TOKEN) => fetch(`${url}/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { 'x-internal-token': token } : {}) }, body: JSON.stringify(payload) });

/* ── the door ─────────────────────────────────────────────────────────────── */

test('door: no token configured is 503, a wrong token is 401, and nothing runs', async () => {
  const s = stubDeps();
  try {
    await withServer(async (url) => {
      const r = await post(url, 'website.pages', body());
      assert.equal(r.status, 503);
      assert.equal((await r.json()).error, 'internal_auth_unconfigured');
    }, {});
    await withServer(async (url) => {
      const r = await post(url, 'website.pages', body(), 'wrong');
      assert.equal(r.status, 401);
      const j = await r.json();
      assert.deepEqual([j.ok, j.error, j.undo, j.data], [false, 'invalid_internal_token', null, null]);
      const none = await post(url, 'website.pages', body(), null);
      assert.equal(none.status, 401);
    });
    assert.equal(s.log.sitesListedFor.length, 0, 'no business was read');
  } finally { s.restore(); }
});

test('door: the right token answers in the contract shape; a bad body is 400; an unknown action is 404', async () => {
  const s = stubDeps();
  try {
    await withServer(async (url) => {
      const r = await post(url, 'website.pages', body());
      assert.equal(r.status, 200);
      const j = await r.json();
      assert.deepEqual(Object.keys(j).sort(), ['data', 'links', 'ok', 'summary', 'undo']);
      assert.equal(j.ok, true);
      assert.deepEqual(j.data.items.map((p) => p.title), ['Home', 'Contact'], 'pages only, never posts');
      const bad = await post(url, 'website.pages', { ...body(), tenantId: 'nope' });
      assert.equal(bad.status, 400);
      const unknown = await post(url, 'website.publish', body());
      assert.equal(unknown.status, 404);
      assert.equal((await unknown.json()).error, 'unknown_action');
    });
  } finally { s.restore(); }
});

test('the door offers only the website actions, and none of them publishes', () => {
  // 17 Nov 2026 (D-ASK-IDA-POST-CATEGORY-MISROUTE): website.posts (read) and website.post_terms (a post's categories
  // and tags, after the owner's Allow once; test/argus-post-terms-door.test.mjs). Neither publishes either.
  // 7.6 (16 Nov 2026): Approve, its Undo, No and the proposal read are Website Studio only (studioOnly),
  // so a WordPress website is still never written from the door (test/ida-website-changes.test.mjs).
  assert.deepEqual(Object.keys(WEBSITE_ACTIONS).sort(), ['website.add_page', 'website.add_section', 'website.approve', 'website.change_text', 'website.discard_change', 'website.discard_page', 'website.discard_proposal', 'website.pages', 'website.post_terms', 'website.posts', 'website.proposal', 'website.undo_change']);
  for (const k of ['website.approve', 'website.undo_change', 'website.discard_change', 'website.proposal']) assert.equal(WEBSITE_ACTIONS[k].studioOnly, true, k);
  for (const k of ['website.approve', 'website.undo_change', 'website.discard_change', 'website.proposal']) assert.equal(WEBSITE_ACTIONS[k].run, undefined, `${k} has no WordPress half`);
  const src = fs.readFileSync(new URL('../lib/websiteBuilder/argusWebsite.js', import.meta.url), 'utf8');
  for (const writer of ['writePageSections', 'undoPage', 'pluginPost', 'markProposalsApplied', 'writePageSettings']) {
    assert.ok(!src.includes(writer), `${writer} is never reached from ARGUS's door (Approve is the builder's own save)`);
  }
});

test('GUARD D-ASK-IDA-ADDS-TESTIMONIALS: IDA never writes a testimonials section, asked or not', async () => {
  const s = stubDeps();
  try {
    const asked = await runWebsiteAction('website.add_section', b({ pageId: 7, kind: 'testimonials', instruction: 'Add a reviews section' }));
    assert.equal(asked.ok, false);
    assert.equal(asked.error, 'no_ai_reviews');
    assert.equal(s.log.models, 0, 'refused before any model');
    // the stub model proposes a testimonials section to a request that did not name a kind: dropped, nothing stored
    const slipped = await runWebsiteAction('website.add_section', b({ pageId: 7, instruction: 'Make the page more convincing' }, 'k-9'));
    assert.equal(slipped.ok, false);
    assert.equal(slipped.error, 'no_ai_reviews');
    assert.equal(s.log.saved.length, 0);
  } finally { s.restore(); }
});

/* ── the plan ─────────────────────────────────────────────────────────────── */

test('the line is ARION Pro and up (scope question 1 open)', () => {
  assert.equal(ARGUS_WEBSITE_MIN_TIER, 'pro');
});

test('plan: Standard is refused before any model is asked; Lite too; Pro and Business are let in', async () => {
  for (const [tier, ok] of [['lite', false], ['standard', false], ['pro', true], ['business', true]]) {
    const s = stubDeps({ tier });
    try {
      const out = await runWebsiteAction('website.change_text', b({ pageId: 7, instruction: 'Say we are open 8 to 5' }));
      assert.equal(out.ok, ok, tier);
      if (!ok) {
        assert.equal(out.status, 403);
        assert.equal(out.error, 'plan_too_low');
        assert.match(out.summary, /ARION Pro and up/);
        assert.equal(s.log.models, 0, `${tier}: no model call, no charge`);
        assert.equal(s.log.fetches.length, 0, `${tier}: the website was not even read`);
      }
    } finally { s.restore(); }
  }
});

test('plan: a business without ARION is refused; an Undo still works after a move down to Standard', async () => {
  let s = stubDeps({ owned: 'not_owned' });
  try {
    const out = await runWebsiteAction('website.pages', b({}, null));
    assert.equal(out.status, 403);
    assert.equal(out.error, 'feature_not_available');
  } finally { s.restore(); }
  s = stubDeps({ tier: 'standard' });
  try {
    const pid = proposalIdFor(T, 'website.change_text', 'k-old');
    s.stored.set(pid, { proposalId: pid, page_id: 7, status: 'proposed' });
    const out = await runWebsiteAction('website.discard_proposal', b({ proposalId: pid }, 'k-undo'));
    assert.equal(out.ok, true);
    assert.equal(s.stored.get(pid).status, 'discarded');
  } finally { s.restore(); }
});

/* ── the business pin ─────────────────────────────────────────────────────── */

test("pin: another business's website is never read, even when its id is sent", async () => {
  const s = stubDeps();
  try {
    const out = await runWebsiteAction('website.change_text', b({ siteId: SITE2, pageId: 7, instruction: 'Change the hours' }));
    assert.equal(out.status, 404);
    assert.equal(out.error, 'site_not_found');
    assert.deepEqual(s.log.sitesReadFor, [[T, SITE2]], 'read together with the calling business only');
    assert.equal(s.log.fetches.length, 0);
    assert.equal(s.log.models, 0);
  } finally { s.restore(); }
});

test('pin: with no site named, the site is the business\'s own (listed by the business)', async () => {
  const s = stubDeps();
  try {
    const out = await runWebsiteAction('website.pages', b({}, null));
    assert.equal(out.ok, true);
    assert.deepEqual(s.log.sitesListedFor, [T]);
    assert.equal(out.data.siteId, SITE);
  } finally { s.restore(); }
});

test('pin (static): every arion read in argusWebsite.js names the business', () => {
  const src = fs.readFileSync(new URL('../lib/websiteBuilder/argusWebsite.js', import.meta.url), 'utf8');
  const reads = [...src.matchAll(/'(SELECT[^']*FROM arion\.[^']*)'/g)].map((m) => m[1]);
  assert.ok(reads.length >= 2);
  for (const q of reads) assert.match(q, /tenant_id = @t\b/, q);
});

/* ── the actions: propose only ────────────────────────────────────────────── */

test('change_text: proposes new words for the page, stores the proposal and publishes nothing', async () => {
  const s = stubDeps();
  try {
    const out = await runWebsiteAction('website.change_text', b({ pageId: 7, instruction: 'Make the headline about gutters' }));
    assert.equal(out.ok, true, out.summary);
    assert.equal(s.log.models, 1);
    const asked = s.log.proposals[0];
    assert.equal(asked.scope, 'page');
    assert.equal(asked.tenantId, T, 'metered on this business');
    assert.equal(asked.site.arion_tier, 'pro');
    assert.match(asked.instruction, /do not add a section/);
    assert.equal(s.log.saved.length, 1);
    const row = s.log.saved[0];
    assert.equal(row.proposalId, proposalIdFor(T, 'website.change_text', 'k-1'));
    assert.equal(row.actorEmail, 'ARGUS for owner@acme.example');
    assert.deepEqual(row.after.additions, [], 'a change of words never brings a new section');
    assert.equal(out.data.published, false);
    assert.match(out.summary, /Nothing on your website has changed/);
    assert.deepEqual(out.undo, { kind: 'website.discard_proposal', data: { siteId: SITE, proposalId: row.proposalId }, until: null });
    assert.equal(out.links[0].href, reviewLink(SITE, 7, row.proposalId));
    assert.equal(s.log.created.length + s.log.trashed.length, 0, 'nothing written to the website');
  } finally { s.restore(); }
});

test('change_text with a section: the builder\'s section edit, on that section only', async () => {
  const s = stubDeps();
  try {
    const out = await runWebsiteAction('website.change_text', b({ pageId: 7, sectionIndex: 0, instruction: 'Say we are open 8 to 5' }));
    assert.equal(out.ok, true, out.summary);
    assert.equal(s.log.proposals[0].scope, 'section');
    assert.equal(s.log.proposals[0].kind, 'hero');
    assert.equal(s.log.saved[0].scope, 'section');
    assert.equal(s.log.saved[0].sectionIndex, 0);
    const missing = await runWebsiteAction('website.change_text', b({ pageId: 7, sectionIndex: 9, instruction: 'x' }, 'k-2'));
    assert.equal(missing.status, 404);
  } finally { s.restore(); }
});

test('add_section: a new section is proposed (built server side), placed on the page, never written', async () => {
  // D-ASK-IDA-ADDS-TESTIMONIALS (16 Nov 2026): the example is an FAQ now; IDA never writes testimonials (test below).
  const s = stubDeps({ over: { proposePageEdit: async (a) => { s.log.models += 1; s.log.proposals.push({ scope: 'page', ...a }); return { ok: true, proposal: { proposal_id: 'x', scope: 'page', skipped: [], summary: '', cost_units: 4, model: 'm', diff_plain: 'x', edits: [], additions: [{ kind: 'faq', label: 'FAQ', afterIndex: 5, fields: { headline: 'Questions we hear' }, diff: [] }] } }; } } });
  try {
    const out = await runWebsiteAction('website.add_section', b({ pageId: 7, kind: 'faq', instruction: 'Add a questions section' }));
    assert.equal(out.ok, true, out.summary);
    assert.match(s.log.proposals[0].instruction, /Add one new section of the kind faq/);
    assert.match(s.log.proposals[0].instruction, /Never a testimonials or reviews section/);
    const add = s.log.saved[0].after.additions;
    assert.equal(add.length, 1);
    assert.equal(add[0].kind, 'faq');
    assert.equal(add[0].fields.headline, 'Questions we hear');
    assert.equal(out.data.published, false);
    const unknown = await runWebsiteAction('website.add_section', b({ pageId: 7, kind: 'spaceship', instruction: 'x' }, 'k-3'));
    assert.equal(unknown.status, 400);
  } finally { s.restore(); }
});

test('add_page: a NEW DRAFT page with starter sections, its words proposed; Undo bins only a draft', async () => {
  const s = stubDeps({ pageStatus: 'draft' });
  try {
    const out = await runWebsiteAction('website.add_page', b({ title: 'Gutter cleaning', instruction: 'A page for our gutter cleaning service' }));
    assert.equal(out.ok, true, out.summary);
    assert.equal(s.log.created.length, 1);
    assert.equal(s.log.created[0].title, 'Gutter cleaning');
    assert.equal(s.log.created[0].type, 'page');
    assert.ok(!('status' in s.log.created[0]) || s.log.created[0].status === 'draft', 'never asks for a published page');
    assert.equal(s.log.created[0].sections.length, 3);
    assert.equal(out.data.newPage, true);
    assert.equal(out.data.pageId, 42);
    assert.match(out.summary, /a draft nobody can see yet/);
    assert.equal(out.undo.kind, 'website.discard_page');
    const undo = await runWebsiteAction('website.discard_page', b(out.undo.data, 'k-undo'));
    assert.equal(undo.ok, true, undo.summary);
    assert.deepEqual(s.log.trashed, [42]);
    assert.equal(s.stored.get(out.data.proposalId).status, 'discarded');
  } finally { s.restore(); }
});

test('add_page: when the model writes nothing the empty draft is removed', async () => {
  const s = stubDeps({ over: { proposePageEdit: async () => ({ ok: false, error: { code: 'NOT_ENOUGH_CREDITS', status: 402, message: 'This month\'s AI usage is used up.' } }) } });
  try {
    const out = await runWebsiteAction('website.add_page', b({ title: 'Gutter cleaning', instruction: 'A page for gutters' }));
    assert.equal(out.ok, false);
    assert.equal(out.status, 402);
    assert.deepEqual(s.log.trashed, [42]);
    assert.match(out.summary, /empty draft page was removed/);
  } finally { s.restore(); }
});

test('discard_page leaves a page that was published since', async () => {
  const s = stubDeps({ pageStatus: 'publish' });
  try {
    const out = await runWebsiteAction('website.discard_page', b({ pageId: 42 }, 'k-u'));
    assert.equal(out.status, 409);
    assert.equal(s.log.trashed.length, 0);
  } finally { s.restore(); }
});

test('discard_proposal after Approve points at the page\'s own Undo', async () => {
  const s = stubDeps();
  try {
    const pid = proposalIdFor(T, 'website.change_text', 'k-a');
    s.stored.set(pid, { proposalId: pid, page_id: 7, status: 'applied' });
    const out = await runWebsiteAction('website.discard_proposal', b({ proposalId: pid }, 'k-u2'));
    assert.equal(out.status, 409);
    assert.equal(out.error, 'already_approved');
    assert.match(out.links[0].href, /arion_website_pages/);
  } finally { s.restore(); }
});

test('once only: a repeat of the key answers the stored proposal and asks no model again', async () => {
  const s = stubDeps();
  try {
    const first = await runWebsiteAction('website.change_text', b({ pageId: 7, instruction: 'Change the hours' }, 'same'));
    const again = await runWebsiteAction('website.change_text', b({ pageId: 7, instruction: 'Change the hours' }, 'same'));
    assert.equal(s.log.models, 1);
    assert.equal(s.log.saved.length, 1);
    assert.equal(again.ok, true);
    assert.equal(again.data.proposalId, first.data.proposalId);
    const noKey = await runWebsiteAction('website.change_text', b({ pageId: 7, instruction: 'x' }, null));
    assert.equal(noKey.status, 400);
    assert.equal(noKey.error, 'idempotency_key_required');
  } finally { s.restore(); }
});

test('metering: the real builder AI edit runs once, metered on the business, through the door', async () => {
  _resetArgusTablesProbe?.();
  let calls = 0;
  const model = async () => { calls += 1; return { ok: true, inputTokens: 100, outputTokens: 50, data: { edits: [{ index: 0, fields: { headline: 'Gutters done right' } }], summary: 'New headline' } }; };
  const s = stubDeps({ over: { proposePageEdit: realProposePageEdit, devModel: () => model } });
  try {
    const out = await runWebsiteAction('website.change_text', b({ pageId: 7, instruction: 'Make the headline about gutters' }));
    assert.equal(out.ok, true, out.summary);
    assert.equal(calls, 1, 'one model call');
    assert.ok(s.pool.calls.some((q) => q.includes('credits_per_call')), 'priced through ARGUS before the call');
    assert.match(out.data.diffPlain, /Gutters done right/);
    assert.equal(s.log.saved[0].creditsCharged !== undefined, true);
  } finally { s.restore(); }
});

/* ── the editor's read of a stored proposal (the Approve half's source) ────── */

test('GET /pages/:pageId/proposals/:proposalId: a stored proposal comes back ready to Approve, pinned to the business', async () => {
  const { default: pagesRouter, aiDeps } = await import('../routes/arion/pages.js');
  const pid = proposalIdFor(T, 'website.add_section', 'k-r');
  const reads = [];
  const saved = { ...aiDeps };
  aiDeps.getServicesPool = async () => ({
    request() {
      const inputs = {};
      const r = {
        input(k, _t, v) { inputs[k] = v; return r; },
        async query(text) {
          reads.push({ text: String(text), inputs: { ...inputs } });
          if (/FROM arion\.site\b/.test(text)) return { recordset: inputs.tenantId === T && inputs.siteId === SITE ? [SITES[0]] : [] };
          if (/site_edit_proposal/.test(text)) {
            return { recordset: inputs.tenant_id === T && inputs.proposal_id === pid ? [{
              proposal_id: pid, page_id: 7, scope: 'page', status: 'proposed', section_index: null, section_kind: null,
              instruction: 'Add reviews', diff_plain: 'New testimonials section', actor_email: 'ARGUS for owner@acme.example', created_at: new Date(),
              before_json: '[]', after_json: JSON.stringify({ edits: [], additions: [{ afterIndex: 0, kind: 'testimonials', fields: { headline: 'What our customers say' } }] }),
            }] : [] };
          }
          return { recordset: [] };
        },
      };
      return r;
    },
  });
  aiDeps.loadBrandContext = async () => BRAND;
  const app = express();
  app.use('/arion/sites/:siteId', (req, _res, next) => { req.tenant = { tenantId: req.headers['x-t'] }; next(); }, pagesRouter);
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}/arion/sites`;
  try {
    const ok = await fetch(`${base}/${SITE}/pages/7/proposals/${pid}`, { headers: { 'x-t': T } });
    assert.equal(ok.status, 200);
    const j = (await ok.json()).data;
    assert.equal(j.proposalId, pid);
    assert.equal(j.status, 'proposed');
    assert.equal(j.by, 'ARGUS for owner@acme.example');
    assert.equal(j.additions.length, 1);
    assert.equal(j.additions[0].section.kind, 'testimonials');
    assert.ok(j.additions[0].section.node, 'a real section row the editor can save');
    const wrongPage = await fetch(`${base}/${SITE}/pages/8/proposals/${pid}`, { headers: { 'x-t': T } });
    assert.equal(wrongPage.status, 404);
    const otherBusiness = await fetch(`${base}/${SITE}/pages/7/proposals/${pid}`, { headers: { 'x-t': T2 } });
    assert.equal(otherBusiness.status, 404, "another business never reads it");
    for (const q of reads.filter((x) => /site_edit_proposal/.test(x.text))) assert.match(q.text, /tenant_id = @tenant_id/);
  } finally {
    server.close();
    Object.assign(aiDeps, saved);
  }
});
test('a Fast website (static) is refused in words before anything is read or asked', async () => {
  const s = stubDeps();
  const row = SITES[0];
  row.publish_mode = 'static';
  try {
    const out = await runWebsiteAction('website.change_text', b({ pageId: 7, instruction: 'Change the hours' }));
    assert.equal(out.status, 409);
    assert.equal(out.error, 'fast_website');
    assert.equal(s.log.fetches.length + s.log.models, 0);
  } finally { delete row.publish_mode; s.restore(); }
});