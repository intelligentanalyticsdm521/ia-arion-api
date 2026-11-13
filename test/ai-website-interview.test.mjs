// test/ai-website-interview.test.mjs — the AI website interview, its summary in
// every writing call, the build's $5 AI cap, the Shop (Pro and up, products into
// OLIVER) and a website built again (SCOPE_AI_WEBSITE_INTERVIEW_2026-11-06,
// approved by Brandon 6 Nov 2026; the rebuild asked for the same day: "Update my
// whole site with AI"). Fakes only: no database, no model, no OLIVER.
//
// MUTATIONS RUN (break -> this file -> restore), each RED (see the report):
//   M1  interview.js stopBefore: drop the skip line                     -> "skip: done now"
//   M2  interview.js stopBefore: `>= COST_CAP_USD` -> `> 1000`          -> "the cap: done now"
//   M3  interview.js runInterview: drop the mustFinish question->done   -> "at most 6 answers"
//   M4  interview.js parseTurn: drop the upsell line                    -> "the upsell"
//   M5  interview.js parseTurn: the model's own upsell kept (turn.upsell = data.upsell) -> "the upsell"
//   M6  interview.js groundedLine: `>= 2 / 3` -> `>= 0`                  -> "never invent"
//   M7  interview.js parseTurn: the repeat check removed                -> "strict JSON"
//   M8  studioBuild.js underCap: always true                            -> "the $5 cap"
//   M9  studioBuild.js runBuild: interviewCost not counted (0)          -> "the interview's cost counts"
//   M10 studioBuild.js contextFor: owner not passed to siteRulesFor     -> "every writing call"
//   M11 studioAdapter.js pagePlan: the shopAllowed line removed         -> "the Shop is Pro and up"
//   M12 websiteBuild.js cleanInputs: the shop tier check removed        -> "start: the Shop below Pro"
//   M13 websiteBuild.js /start: the connected branch removed            -> "built again"
//   M14 websiteBuild.js /domains/buy: the connected refusal removed     -> "built again"
//   M15 studioBuild.js runBuild: keepPrevious not called                -> "the design before is kept"
//   M16 websiteBuild.js /interview: the cost read removed (0)           -> "route: the cap"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';

import * as I from '../lib/websiteBuilder/interview.js';
import { pagePlan, pagesFor, shopAllowed, buildStudioSite, PAGE_CHOICES } from '../lib/websiteBuilder/studioAdapter.js';
import { runBuild, siteRulesFor, serviceDetailsFor, stepsFor, keepCurrentDesign, CAP_NOTE, PUT_BACK_WORDS, checkSite } from '../lib/websiteBuilder/studioBuild.js';
import { siteRulesText } from '../lib/websiteBuilder/callEmitter.js';
import { interviewSince } from '../lib/websiteBuilder/siteBuildMeter.js';
import { createShopProducts } from '../lib/websiteBuilder/oliverShop.js';
import { estimateCostUsd, callAnthropic } from '../lib/websiteBuilder/anthropicClient.js';
import { PROVIDER_COSTS } from '../lib/argus/callWrapper.js';
import { getEmitter } from '../lib/websiteBuilder/emitterRegistry.js';
import { createWebsiteBuildRouter, buildDeps, cleanInputs, connectedDomain, updateAddress } from '../routes/websiteBuild.js';
import * as Domains from '../lib/websiteBuilder/domainBuy.js';

const TENANT = 'a0000001-0000-0000-0000-000000000001';
const SITE_ID = '11111111-1111-1111-1111-111111111111';
const GAME = {
  name: 'IA Game Lab', industry: 'Online Board Game Software', services: ['board game retail', 'custom board game software'],
  description: 'As a self proclaimed board game nerd I wanted to find a way to add custom details to the board games my friends and I love.',
  phone: '7122497509', email: 'hello@iagamelab.com',
};
const EM_DASH = /[—–]/;

/* ── Plans, pages and the upsell ──────────────────────────────────────── */

test('the Shop is Pro and up: locked below Pro with the upgrade words, never an em dash', () => {
  assert.deepEqual(['lite', 'standard', 'pro', 'business', 'enterprise', '', undefined].map(shopAllowed), [false, false, true, true, true, false, false]);
  const lite = pagesFor('lite').find((p) => p.id === 'shop');
  assert.equal(lite.locked, true);
  assert.equal(lite.upgrade.plan, 'pro');
  assert.match(lite.upgrade.text, /Comes with ARION Pro/);
  assert.doesNotMatch(lite.upgrade.text, EM_DASH);
  const pro = pagesFor('pro').find((p) => p.id === 'shop');
  assert.deepEqual([pro.locked, pro.upgrade], [false, null]);
  assert.ok(PAGE_CHOICES.some((p) => p.id === 'shop' && p.ticked === false));
  // The plan decides on the server too: a Shop picked below Pro is not built.
  assert.ok(!pagePlan({ picked: ['home', 'shop'], tier: 'standard' }).some((p) => p.kind === 'shop'));
  assert.ok(!pagePlan({ picked: ['home', 'shop'] }).some((p) => p.kind === 'shop'), 'a plan that is not named has no shop');
  const plan = pagePlan({ picked: ['home', 'shop', 'contact'], tier: 'pro' });
  assert.deepEqual(plan.map((p) => [p.id, p.href, p.inMenu !== false]), [['home', '/', true], ['shop', '/shop/', true], ['product', '/product/', false], ['contact', '/contact/', true]]);
});

/* ── The interview: body, stop rules, prompt, strict JSON ─────────────── */

const ok = (data, extra = {}) => ({ ok: true, data, text: JSON.stringify(data), inputTokens: 1200, outputTokens: 80, model: 'claude-haiku-5-5', latencyMs: 5, ...extra });
const model = (answer) => { const calls = []; const fn = async (a) => { calls.push(a); return typeof answer === 'function' ? answer(a, calls.length) : answer; }; fn.calls = calls; return fn; };

test('the interview body: a business name, only the conversation, never too long', () => {
  assert.match(I.cleanInterviewBody({ business: {} }).problem, /business name/);
  const b = I.cleanInterviewBody({ business: GAME, pages: ['home', 'nope', 'shop'], messages: [{ from: 'argus', text: ' What  is it? ' }, { from: 'system', text: 'x' }, { from: 'owner', text: '' }, 'junk', { from: 'owner', text: 'Dice' }], skip: 'yes' }, ['home', 'shop']);
  assert.deepEqual(b.pages, ['home', 'shop']);
  assert.deepEqual(b.messages, [{ from: 'argus', text: 'What is it?' }, { from: 'owner', text: 'Dice' }]);
  assert.equal(b.skip, false, 'skip is exactly true');
  assert.match(I.cleanInterviewBody({ business: GAME, messages: Array.from({ length: 17 }, () => ({ from: 'owner', text: 'x' })) }).problem, /longer/);
});

test('skip: done now with the owner\'s answers, no model call', async () => {
  const m = model(ok({ kind: 'question', text: 'Never asked?', choices: [], topic: 'other' }));
  const messages = [{ from: 'argus', text: 'What does a customer get with custom board game software?' }, { from: 'owner', text: 'I design custom pieces and rule cards for your favorite games' }];
  const out = await I.runInterview({ business: GAME, messages, skip: true, tier: 'pro' }, { callModel: m });
  assert.equal(m.calls.length, 0);
  assert.equal(out.turn.kind, 'done');
  assert.equal(out.turn.reason, 'owner_skipped');
  assert.deepEqual(out.turn.summary.services, [{ name: 'custom board game software', details: 'I design custom pieces and rule cards for your favorite games' }]);
  assert.equal(out.asked, 1);
  assert.equal(out.max, 6);
});

test('the cap: at $5 of AI cost the interview is done now, no more questions', async () => {
  const m = model(ok({ kind: 'question', text: 'Another one?', choices: [], topic: 'other' }));
  const out = await I.runInterview({ business: GAME, messages: [], tier: 'pro', costUsd: 5 }, { callModel: m });
  assert.deepEqual([out.turn.kind, out.turn.reason, m.calls.length], ['done', 'cost_cap', 0]);
  const under = await I.runInterview({ business: GAME, messages: [], tier: 'pro', costUsd: 4.99 }, { callModel: m });
  assert.equal(under.turn.kind, 'question');
});

test('at most 6 answers: the 6th answer gets the summary, never a 7th question', async () => {
  const messages = [];
  for (let i = 0; i < 6; i++) messages.push({ from: 'argus', text: `Question ${i}?` }, { from: 'owner', text: `We sell dice sets number ${i}` });
  const m = model(ok({ kind: 'question', text: 'One more?', choices: [], topic: 'other' }));
  const out = await I.runInterview({ business: GAME, messages, tier: 'pro' }, { callModel: m });
  assert.match(m.calls[0].user, /No questions are left/);
  assert.deepEqual([out.turn.kind, out.turn.reason, out.asked], ['done', 'max_questions', 6]);
  assert.ok(out.turn.summary.lines.length > 0, 'the owner\'s answers are the summary');
});

test('the prompt: what the form has (never asked again), the conversation, the plan\'s shop, the cheap model with thinking off', async () => {
  const p = I.interviewPrompt({ business: GAME, pages: ['home', 'services'], messages: [{ from: 'argus', text: 'Who buys?' }, { from: 'owner', text: 'Gamers' }], tier: 'standard' });
  assert.match(p.system, /NEVER ask for anything the form already has/);
  assert.match(p.system, /NEVER INVENT/);
  assert.match(p.system, /no em dashes/);
  assert.match(p.user, /Services: board game retail; custom board game software/);
  assert.match(p.user, /Phone: given/);
  assert.doesNotMatch(p.user, /7122497509/, 'the phone number itself is not needed to ask questions');
  assert.match(p.user, /OWNER: Gamers/);
  assert.match(p.user, /NOT in this plan \(it comes with ARION Pro\)/);
  assert.match(p.user, /1 of at most 6/);
  const m = model(ok({ kind: 'done', summary: { lines: [], services: [], shop: null, notes: '' } }));
  await I.runInterview({ business: GAME, messages: [], tier: 'pro' }, { callModel: m });
  assert.equal(m.calls[0].model, 'claude-sonnet-5-5', 'the interview asks with Sonnet 5.5 (the eval)');
  assert.equal(m.calls[0].thinking, I.thinkingFor('claude-sonnet-5-5'));
  assert.equal(I.interviewModelFrom({ ARION_INTERVIEW_MODEL: 'claude-haiku-5-5' }), 'claude-haiku-5-5');
  assert.equal(I.thinkingFor('claude-haiku-5-5'), 'off');
  assert.equal(m.calls[0].responseFormat, 'json');
  assert.equal(I.thinkingFor('claude-sonnet-5-5'), 'between_tools', 'Sonnet 5.5 refuses "disabled"');
});

test('strict JSON: a broken answer is never shown; quick picks, topics and services are checked', () => {
  const ctx = { business: GAME, messages: [{ from: 'argus', text: 'Who are your customers?' }], tier: 'pro' };
  for (const bad of [null, [], 'text', { kind: 'chat' }, { kind: 'question', text: 'No question mark' }, { kind: 'question', text: 'Hi?' }, { kind: 'question', text: 'Which tenant are you?' }, { kind: 'question', text: 'Who are your customers?' }]) {
    assert.equal(I.parseTurn(bad, ctx).ok, false, JSON.stringify(bad));
  }
  const t = I.parseTurn({ kind: 'question', text: 'What does a customer get — exactly?', choices: ['Pieces', 'pieces', 'Rules', 'Boxes', 'Art', 'More', 7], topic: 'service', service: 'Custom Board Game Software' }, ctx).turn;
  assert.equal(t.text, 'What does a customer get, exactly?');
  assert.deepEqual(t.choices, ['Pieces', 'Rules', 'Boxes', 'Art']);
  assert.equal(t.service, 'custom board game software', 'the service as the owner listed it');
  assert.equal(I.parseTurn({ kind: 'question', text: 'Do you sell lamps?', choices: [], topic: 'weird', service: 'lamps' }, ctx).turn.topic, 'other');
  assert.equal(I.parseTurn({ kind: 'question', text: 'What is lamp care?', choices: [], topic: 'service', service: 'lamp care' }, ctx).turn.service, undefined, 'a service not listed is never named');
});

test('the upsell: a shop question below Pro carries the upgrade words; Pro and up never; the model never sets it', () => {
  const q = { kind: 'question', text: 'Do you want to sell your games online?', choices: ['Yes', 'No'], topic: 'shop', upsell: { feature: 'shop', plan: 'business', text: 'made up' } };
  const lite = I.parseTurn(q, { business: GAME, tier: 'lite' }).turn;
  assert.deepEqual(lite.upsell, { feature: 'shop', plan: 'pro', text: I.SHOP_UPSELL.text });
  assert.doesNotMatch(lite.upsell.text, EM_DASH);
  assert.equal(I.parseTurn(q, { business: GAME, tier: 'pro' }).turn.upsell, undefined);
  assert.equal(I.parseTurn({ ...q, topic: 'audience' }, { business: GAME, tier: 'lite' }).turn.upsell, undefined);
});

test('never invent: a summary line that is not the owner\'s is dropped; the owner\'s words stay', () => {
  const messages = [
    { from: 'argus', text: 'What does a customer get with custom board game software?' },
    { from: 'owner', text: 'I 3D print custom pieces and design rule cards for games you already own' },
    { from: 'argus', text: 'Do you want to sell online?' },
    { from: 'owner', text: 'Yes, I sell game upgrade kits' },
  ];
  const r = I.parseTurn({ kind: 'done', summary: {
    lines: ['3D prints custom pieces and designs rule cards for games you already own', 'Award winning designer with 20 years of experience', 'Sells game upgrade kits'],
    services: [{ name: 'Custom Board Game Software', details: 'Custom 3D printed pieces and rule cards for games you own' }, { name: 'Lamp repair', details: 'fixes lamps' }, { name: 'board game retail', details: 'Ships worldwide in 2 days with a lifetime guarantee' }],
    shop: { wanted: true, allowed: false }, notes: 'Trusted by thousands of happy customers',
  } }, { business: GAME, messages, tier: 'standard' });
  assert.ok(r.ok);
  const s = r.turn.summary;
  assert.deepEqual(s.lines, ['3D prints custom pieces and designs rule cards for games you already own', 'Sells game upgrade kits']);
  assert.deepEqual(s.services, [{ name: 'custom board game software', details: 'Custom 3D printed pieces and rule cards for games you own' }]);
  assert.deepEqual(s.shop, { wanted: true, allowed: false }, 'allowed is the plan\'s, never the model\'s');
  assert.equal(s.notes, '');
  assert.ok(r.dropped.includes('Award winning designer with 20 years of experience'));
  // Nothing the owner said survived: their answers as typed.
  const none = I.parseTurn({ kind: 'done', summary: { lines: ['Industry leader since 1999'], services: [], shop: null } }, { business: GAME, messages, tier: 'pro' }).turn.summary;
  assert.ok(none.lines.includes('Yes, I sell game upgrade kits'));
});

test('a model that fails or answers nonsense: done with the owner\'s answers; the call is still recorded at its cost (IA pays)', async () => {
  const logged = [];
  const m = model({ ok: false, inputTokens: 900, outputTokens: 0, model: 'claude-haiku-5-5', latencyMs: 3, error: { code: 'http_529', message: 'overloaded' } });
  const out = await I.runInterview({ business: GAME, messages: [{ from: 'argus', text: 'Who buys?' }, { from: 'owner', text: 'Local gamers and game cafes' }], tier: 'pro' }, { callModel: m, logUsage: async (u) => logged.push(u) });
  assert.deepEqual([out.turn.kind, out.turn.reason], ['done', 'enough']);
  assert.deepEqual(out.turn.summary.lines, ['Local gamers and game cafes']);
  assert.equal(logged.length, 1);
  assert.deepEqual([logged[0].ok, logged[0].errorCode, logged[0].model], [false, 'http_529', 'claude-haiku-5-5']);
  assert.ok(logged[0].costUsd > 0);
  const bad = await I.runInterview({ business: GAME, messages: [], tier: 'pro' }, { callModel: model(ok({ kind: 'question', text: 'Which tenant?' })), logUsage: async (u) => logged.push(u) });
  assert.equal(bad.turn.kind, 'done');
  assert.equal(logged.at(-1).errorCode, 'bad_words');
});

test('the owner\'s answers as typed: a service\'s answer is its details; yes to the shop question; empty answers left out', () => {
  const s = I.answersSummary({ business: GAME, tier: 'lite', messages: [
    { from: 'argus', text: 'What is board game retail for you?' }, { from: 'owner', text: 'New and used games at our store and online' },
    { from: 'argus', text: 'Do you want to sell online with a shop?' }, { from: 'owner', text: 'yes' },
    { from: 'argus', text: 'What makes you different?' }, { from: 'owner', text: 'skip' },
    { from: 'argus', text: 'Any photos?' }, { from: 'owner', text: 'Lots of photos of our game nights' },
  ] });
  assert.deepEqual(s.services, [{ name: 'board game retail', details: 'New and used games at our store and online' }]);
  assert.deepEqual(s.shop, { wanted: true, allowed: false });
  assert.deepEqual(s.lines, ['Lots of photos of our game nights']);
});

test('the dev stand-in asks about the first services, then is done; never on a database that is not local', async () => {
  assert.equal(I.maybeDevInterviewModel({ ARION_AI_DEV_STUB: '1', SERVICES_SQL_SERVER: 'iadm-prod.database.windows.net' }), null);
  const dev = I.maybeDevInterviewModel({ ARION_AI_DEV_STUB: '1', SERVICES_SQL_SERVER: 'localhost,1433' });
  const q = await I.runInterview({ business: GAME, messages: [], tier: 'pro' }, { callModel: dev });
  assert.equal(q.turn.text, 'What does a customer get with board game retail?');
});

test('the interview is counted from the last day, or from the website\'s latest build when that is later', () => {
  const now = Date.parse('2026-11-06T18:00:00Z');
  assert.equal(interviewSince(null, now).toISOString(), '2026-11-05T18:00:00.000Z');
  assert.equal(interviewSince({ created_at: '2026-11-06T17:00:00Z' }, now).toISOString(), '2026-11-06T17:00:00.000Z');
  assert.equal(interviewSince({ created_at: '2026-10-01T00:00:00Z' }, now).toISOString(), '2026-11-05T18:00:00.000Z');
});

test('the interview\'s models are priced (a model without a price never reaches the cap)', () => {
  assert.ok(PROVIDER_COSTS['claude-haiku-5-5'] && PROVIDER_COSTS['claude-sonnet-5-5']);
  assert.equal(estimateCostUsd({ model: 'claude-haiku-5-5', inputTokens: 1_000_000, outputTokens: 1_000_000 }), 0.6);
  assert.equal(estimateCostUsd({ model: 'claude-sonnet-5-5', inputTokens: 1_000_000, outputTokens: 1_000_000 }), 12);
});

test('Sonnet 5.5 is asked with thinking between_tools ("disabled" is refused there)', async () => {
  const saved = globalThis.fetch;
  const savedKey = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = savedKey || 'test-key-not-real';
  const bodies = [];
  globalThis.fetch = async (_u, o) => { bodies.push(JSON.parse(o.body)); return new Response(JSON.stringify({ content: [{ type: 'text', text: '{"a":1}' }], usage: { input_tokens: 1, output_tokens: 1 }, model: 'claude-sonnet-5-5' }), { status: 200 }); };
  try {
    await callAnthropic({ model: 'claude-sonnet-5-5', system: 's', user: 'u', responseFormat: 'json', thinking: 'between_tools' });
    await callAnthropic({ model: 'claude-haiku-5-5', system: 's', user: 'u', responseFormat: 'json', thinking: 'off' });
  } finally { globalThis.fetch = saved; if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = savedKey; }
  assert.deepEqual(bodies.map((b) => b.thinking), [{ type: 'between_tools' }, { type: 'disabled' }]);
});

/* ── StartInputs: interview and shop ──────────────────────────────────── */

test('start inputs: the interview summary kept (never its cost from the browser); shop products checked; the Shop only on Pro and up', () => {
  const body = {
    business: GAME, brand: { colors: { primary: '#14532d' } }, look: 'classic', pages: ['home', 'shop'],
    interview: { costUsd: 0, summary: { lines: ['We 3D print custom pieces — for your games', 7], services: [{ name: 'Custom Board Game Software', details: 'Custom pieces' }, { name: 'Lamps', details: 'x' }], shop: { wanted: true, allowed: true }, notes: 'n' }, messages: [{ from: 'owner', text: 'hi' }] },
    shop: { products: [{ name: 'Meeple pack', priceCents: 1250, description: 'Ten wooden meeples', imageUrl: 'https://cdn.example.com/m.png', assetId: 'asset_1' }, { name: 'Dice', priceCents: 500, imageUrl: 'data:image/png;base64,AAA' }] },
  };
  const lite = cleanInputs(body, { arion_tier: 'lite' }).inputs;
  assert.deepEqual(lite.pages, ['home']);
  assert.equal(lite.shop, undefined);
  assert.deepEqual(lite.interview.summary.shop, { wanted: true, allowed: false });
  const pro = cleanInputs(body, { arion_tier: 'pro' }).inputs;
  assert.deepEqual(pro.pages, ['home', 'shop']);
  assert.deepEqual(pro.interview.summary.lines, ['We 3D print custom pieces, for your games']);
  assert.deepEqual(pro.interview.summary.services, [{ name: 'custom board game software', details: 'Custom pieces' }]);
  assert.equal('costUsd' in pro.interview, false, 'the cost is read on the server');
  assert.deepEqual(pro.shop.products, [{ name: 'Meeple pack', priceCents: 1250, description: 'Ten wooden meeples', imageUrl: 'https://cdn.example.com/m.png', assetId: 'asset_1' }, { name: 'Dice', priceCents: 500 }]);
  assert.match(cleanInputs({ ...body, shop: { products: [{ name: 'Dice', priceCents: 10 }] } }, { arion_tier: 'pro' }).problem, /at least \$0\.50/);
  assert.match(cleanInputs({ ...body, shop: { products: [{ priceCents: 500 }] } }, { arion_tier: 'pro' }).problem, /Product 1 needs a name/);
});

/* ── The summary in every writing call ─────────────────────────────────── */

const SUMMARY = {
  lines: ['I 3D print custom pieces and design rule cards for games you already own', 'Game nights every Friday at the shop'],
  services: [{ name: 'custom board game software', details: 'Custom 3D printed pieces and rule cards for games you own' }],
  shop: { wanted: true, allowed: true }, notes: '',
};

test('the SITE RULES carry WHAT THE OWNER TOLD US, a service page its own details, and the shop link when there is a Shop', () => {
  const plan = pagePlan({ picked: ['home', 'services', 'shop', 'contact'], services: GAME.services, tier: 'pro' });
  const page = plan.find((p) => p.title === 'Custom Board Game Software');
  const rules = siteRulesFor(plan, GAME, page, SUMMARY);
  assert.deepEqual(rules.owner_told, SUMMARY.lines);
  assert.equal(rules.service_details, 'Custom 3D printed pieces and rule cards for games you own');
  assert.equal(rules.shop_href, '/shop/');
  assert.ok(!rules.links.includes('/product/'), 'the product page is opened from the shop only');
  const text = siteRulesText(rules);
  assert.match(text, /WHAT THE OWNER TOLD US/);
  assert.match(text, /\* Game nights every Friday at the shop/);
  assert.match(text, /WHAT THE OWNER SAID ABOUT "Custom Board Game Software"/);
  assert.match(text, /online shop at \/shop\//);
  assert.doesNotMatch(text, /Never link to or mention a shop/);
  assert.equal(serviceDetailsFor(SUMMARY, 'Board Game Retail'), '');
  // Without an interview the rules are as they were.
  const plain = siteRulesText(siteRulesFor(pagePlan({ services: GAME.services }), GAME, null, null));
  assert.doesNotMatch(plain, /WHAT THE OWNER/);
  assert.match(plain, /Never link to or mention a shop/);
});

const COLORS = { primary: '#14532D', secondary: '#F59E0B', accent: '#0F766E' };
const SITE = { site_id: SITE_ID, tenant_id: TENANT, arion_tier: 'pro' };
const INPUTS = { business: GAME, brand: { colors: COLORS }, look: 'classic', pages: ['home', 'services', 'about', 'contact'], siteType: 'static', address: { kind: 'free', label: 'iagamelab' }, tier: 'pro' };

function deps(over = {}) {
  const calls = [];
  const progress = [];
  const order = [];
  return {
    calls, progress, order,
    store: { saveProgress: async (_p, _id, x) => { progress.push(JSON.parse(JSON.stringify(x))); } },
    callEmitter: async ({ kind, sectionContext }) => { calls.push({ kind, ctx: sectionContext }); const e = getEmitter(kind); return { ok: true, block: e.validate(e.example).data, costUsd: 0.01 }; },
    saveBusiness: async () => {}, saveBrand: async () => {},
    setUpAddress: async () => { order.push('address'); return { url: 'http://127.0.0.1:5190/__site/ai-iagamelab/', note: 'iagamelab.ia-dm.com' }; },
    setUpWordpress: async () => { order.push('wordpress'); return { note: 'wp' }; },
    makePictures: async () => { order.push('pictures'); return { pictures: {}, problems: [], skipped: null }; },
    keepPrevious: async () => { order.push('keep'); return null; },
    putDesign: async (_p, d) => { order.push('design'); over.onDesign?.(JSON.parse(d.text)); },
    ...over,
  };
}

test('every writing call is handed the summary; each service page its own details', async () => {
  const d = deps();
  const r = await runBuild({ pool: {}, build: { build_id: 'b1', steps: [] }, site: SITE, inputs: { ...INPUTS, interview: { summary: SUMMARY, messages: [], costUsd: 0.002 } } }, d);
  assert.ok(r.ok, r.error);
  assert.ok(d.calls.length > 10);
  assert.ok(d.calls.every((c) => JSON.stringify(c.ctx.site_rules.owner_told) === JSON.stringify(SUMMARY.lines)), 'a writing call without what the owner told us');
  const own = d.calls.filter((c) => c.ctx.site_rules.service_focus === 'Custom Board Game Software');
  assert.equal(own.length, 4);
  assert.ok(own.every((c) => c.ctx.site_rules.service_details === SUMMARY.services[0].details));
  assert.ok(d.calls.filter((c) => c.ctx.site_rules.service_focus === 'Board Game Retail').every((c) => !c.ctx.site_rules.service_details));
  assert.equal(r.result.aiCost.capped, false);
});

test('the $5 cap: at the cap no new AI work starts, the build finishes with what it has, the step says so', async () => {
  const d = deps({ callEmitter: async ({ kind, sectionContext }) => { d.calls.push({ kind, ctx: sectionContext }); const e = getEmitter(kind); return { ok: true, block: e.validate(e.example).data, costUsd: 1.5 }; } });
  const r = await runBuild({ pool: {}, build: { build_id: 'b2', steps: [] }, site: SITE, inputs: INPUTS }, d);
  assert.ok(r.ok, r.error);
  assert.equal(d.calls.length, 4, '4 calls at $1.50 reach $6; no 5th call starts');
  const last = d.progress.at(-1);
  assert.equal(last.status, 'ready');
  const services = last.steps.find((s) => s.id === 'services');
  assert.equal(services.note, CAP_NOTE);
  assert.doesNotMatch(CAP_NOTE, EM_DASH);
  assert.match(last.steps.find((s) => s.id === 'pictures').note, /AI budget for this build \(\$5\) was reached/);
  assert.ok(!d.order.includes('pictures'), 'no AI pictures at the cap');
  assert.equal(last.result.aiCost.capped, true);
  assert.ok(last.result.aiCost.skipped.length > 0);
  assert.ok(last.result.warnings.some((w) => w.note === CAP_NOTE));
});

test('the interview\'s cost counts toward the cap, and the cost read from lumen.ai_usage wins when it is higher', async () => {
  const d = deps();
  const r = await runBuild({ pool: {}, build: { build_id: 'b3', steps: [] }, site: SITE, inputs: { ...INPUTS, interview: { summary: SUMMARY, messages: [], costUsd: 4.995 } } }, d);
  assert.ok(r.ok, r.error);
  assert.equal(d.calls.length, 1, '$4.995 + one $0.01 call reaches $5');
  const read = deps({ buildCost: async () => ({ costUsd: 5.2 }) });
  const r2 = await runBuild({ pool: {}, build: { build_id: 'b4', steps: [], created_at: '2026-11-06T18:00:00Z' }, site: SITE, inputs: INPUTS }, read);
  assert.equal(r2.ok, false, 'nothing could be written: the Home page is missing');
  assert.equal(read.calls.length, 0);
  assert.match(r2.error, /AI budget for this build was used up before the Home page/);
});

/* ── The Shop page ─────────────────────────────────────────────────────── */

test('a Shop page is the Website Studio shop widget; the product page and the cart; the products go to OLIVER', async () => {
  let design = null;
  const sent = [];
  const d = deps({
    onDesign: (x) => { design = x; },
    createShopProducts: async (a) => { sent.push(a); return { ok: true, shopKey: 'shp_0123456789abcdef0123', created: [{ name: 'Meeple pack' }], existing: [], problems: [] }; },
  });
  const products = [{ name: 'Meeple pack', priceCents: 1250 }];
  const r = await runBuild({ pool: {}, build: { build_id: 'b5', steps: [] }, site: SITE, inputs: { ...INPUTS, pages: ['home', 'shop', 'contact'], shop: { products } } }, d);
  assert.ok(r.ok, r.error);
  assert.deepEqual(sent, [{ tenantId: TENANT, products }]);
  const types = (page) => page.sections.flatMap((s) => s.columns.flatMap((c) => c.widgets.map((w) => w.type)));
  const shopPage = design.pages.find((p) => p.id === 'shop');
  assert.ok(types(shopPage).includes('shop-grid'));
  const grid = shopPage.sections.flatMap((s) => s.columns.flatMap((c) => c.widgets)).find((w) => w.type === 'shop-grid');
  assert.deepEqual(grid.content.product_page, { href: '/product/' });
  assert.equal(grid.content.shop, '', 'the business\'s own shop');
  assert.deepEqual(types(design.pages.find((p) => p.id === 'product')), ['shop-product']);
  const header = design.parts.find((p) => p.kind === 'header');
  assert.ok(header.sections.flatMap((s) => s.columns.flatMap((c) => c.widgets.map((w) => w.type))).includes('shop-cart'));
  const menu = header.sections.flatMap((s) => s.columns.flatMap((c) => c.widgets)).find((w) => w.type === 'nav-menu').content.items.map((i) => i.label);
  assert.deepEqual(menu, ['Home', 'Shop', 'Contact']);
  assert.ok(d.calls.filter((c) => c.ctx.site_rules.links.includes('/shop/')).length === d.calls.length);
  assert.equal(r.result.shop.shopKey, 'shp_0123456789abcdef0123');
  assert.match(d.progress.at(-1).steps.find((s) => s.id === 'shop').note, /1 product in your shop/);
  assert.deepEqual(checkSite(design).problems.filter((p) => p.page === 'Product'), [], 'the product widget is the product page\'s main heading');
  assert.deepEqual(stepsFor({ siteType: 'static', plan: pagePlan({ picked: ['home', 'shop', 'contact'], tier: 'pro' }) }).map((s) => s.label).filter((l) => /Writing|shop/.test(l)), ['Writing your Home page', 'Writing Shop and Contact', 'Adding your shop products']);
});

test('OLIVER not set up or failing: a plain warning; the Shop page is still built', async () => {
  for (const createShopProducts of [undefined, async () => ({ ok: false, error: 'the shop is not reachable from this server yet', notConfigured: true }), async () => { throw new Error('boom'); }]) {
    let design = null;
    const d = deps({ onDesign: (x) => { design = x; }, ...(createShopProducts ? { createShopProducts } : {}) });
    const r = await runBuild({ pool: {}, build: { build_id: 'b6', steps: [] }, site: SITE, inputs: { ...INPUTS, pages: ['home', 'shop', 'contact'], shop: { products: [{ name: 'Dice', priceCents: 500 }] } } }, d);
    assert.ok(r.ok, r.error);
    assert.ok(design.pages.some((p) => p.id === 'shop'));
    const note = d.progress.at(-1).steps.find((s) => s.id === 'shop').note;
    assert.match(note, /Your Shop page is built, but your products could not be added/);
    assert.doesNotMatch(note, EM_DASH);
  }
});

test('the OLIVER client: not configured is said plainly; the token and body; OLIVER\'s own sentence; never throws', async () => {
  assert.deepEqual(await createShopProducts({ tenantId: TENANT, products: [] }, {}), { ok: false, notConfigured: true, error: 'the shop is not reachable from this server yet' });
  const seen = [];
  const env = { OLIVER_API_BASE_URL: 'https://oliver.example/', PLATFORM_INTERNAL_TOKEN: 'tok-1,tok-2' };
  const out = await createShopProducts({ tenantId: TENANT, products: [{ name: 'Dice', priceCents: 500 }] }, env, async (url, o) => { seen.push({ url, o }); return new Response(JSON.stringify({ data: { shopKey: 'shp_x', created: [{ name: 'Dice' }], existing: [], problems: [] } }), { status: 200 }); });
  assert.equal(seen[0].url, 'https://oliver.example/internal/shop/products');
  assert.equal(seen[0].o.headers['x-internal-token'], 'tok-1');
  assert.deepEqual(JSON.parse(seen[0].o.body), { tenantId: TENANT, products: [{ name: 'Dice', priceCents: 500 }] });
  assert.deepEqual([out.ok, out.shopKey, out.created.length], [true, 'shp_x', 1]);
  const refused = await createShopProducts({ tenantId: TENANT, products: [] }, env, async () => new Response(JSON.stringify({ error: 'feature_not_in_plan', message: 'Not in your plan. This needs OLIVER Payments.' }), { status: 403 }));
  assert.deepEqual(refused, { ok: false, error: 'Not in your plan. This needs OLIVER Payments' });
  assert.equal((await createShopProducts({ tenantId: TENANT, products: [] }, env, async () => { throw new Error('ECONNREFUSED'); })).error, 'the shop did not answer');
});

/* ── A website built again ─────────────────────────────────────────────── */

test('the design before is kept as a version (before the new design is saved); the result says where to put it back', async () => {
  const d = deps({ keepPrevious: async () => { d.order.push('keep'); return { designVersionId: '41', designSavedAt: '2026-11-01T10:00:00Z', releaseId: 'r-7', releaseVersion: 7, putBack: PUT_BACK_WORDS }; } });
  const r = await runBuild({ pool: {}, build: { build_id: 'b7', steps: [] }, site: SITE, inputs: INPUTS }, d);
  assert.ok(r.ok, r.error);
  assert.ok(d.order.indexOf('keep') < d.order.indexOf('design'), 'kept before the new design is saved');
  assert.deepEqual(r.result.previous, { designVersionId: '41', designSavedAt: '2026-11-01T10:00:00Z', releaseId: 'r-7', releaseVersion: 7, putBack: PUT_BACK_WORDS });
  assert.match(PUT_BACK_WORDS, /Website Studio, press Versions/);
  assert.doesNotMatch(PUT_BACK_WORDS, EM_DASH);
  // Could not be confirmed: said, and the build goes on (every save is a version already).
  const broken = deps({ keepPrevious: async () => { throw new Error('db down'); } });
  const r2 = await runBuild({ pool: {}, build: { build_id: 'b8', steps: [] }, site: SITE, inputs: INPUTS }, broken);
  assert.ok(r2.ok);
  assert.ok(r2.result.warnings.some((w) => /could not confirm a copy/.test(w.note)));
});

test('keepCurrentDesign: the design there now is a version (not kept twice), and the live release is named', async () => {
  const queries = [];
  const pool = { request() { const inputs = {}; const q = { input(n, _t, v) { inputs[n] = v; return q; }, async query(text) {
    queries.push(text);
    if (/FROM arion\.site_design WHERE/.test(text)) return { recordset: [{ site_id: SITE_ID, env: 'production', design_json: '{"schema":"ia-design-site","pages":[]}', content_hash: 'h1', updated_at: '2026-11-01T10:00:00Z' }] };
    if (/SELECT TOP 1 version_id/.test(text)) return { recordset: [{ version_id: 41, content_hash: 'h1', kind: 'autosave', saved_by: 'pat', saved_at: '2026-11-01T10:00:00Z' }] };
    if (/site_publish_release/.test(text)) return { recordset: [{ release_id: 'r-7', version: 7 }] };
    return { recordset: [] };
  } }; return q; } };
  const kept = await keepCurrentDesign(pool, { site_id: SITE_ID });
  assert.deepEqual(kept, { designVersionId: '41', designSavedAt: '2026-11-01T10:00:00Z', releaseId: 'r-7', releaseVersion: 7, putBack: PUT_BACK_WORDS });
  assert.ok(!queries.some((t) => /INSERT INTO arion\.site_design_version/.test(t)), 'the same design is not kept twice');
  const first = { request() { const q = { input() { return q; }, async query() { return { recordset: [] }; } }; return q; } };
  assert.equal(await keepCurrentDesign(first, { site_id: SITE_ID }), null, 'a first build has nothing to keep');
});

test('a website already at its own domain: kept (pure)', () => {
  const site = { domain: 'iagamelab.com', publish_mode: 'static' };
  assert.deepEqual(connectedDomain({ site, target: { kind: 'sftp', public_url: 'https://www.iagamelab.com/' } }), { domain: 'iagamelab.com', url: 'https://www.iagamelab.com/', siteType: 'static' });
  assert.equal(connectedDomain({ site, target: { kind: 'sftp', public_url: 'https://iagamelab.ia-dm.com/' } }), null, 'still on the free address');
  assert.ok(connectedDomain({ site, target: { kind: 'sftp', public_url: 'https://iagamelab.ia-dm.com/' }, order: { status: 'set_up' } }));
  assert.equal(connectedDomain({ site, target: { kind: 'sftp', public_url: 'https://x.ia-dm.com/' }, order: { status: 'awaiting_payment' } }), null);
  assert.equal(connectedDomain({ site: { domain: '' }, target: { kind: 'wordpress' } }), null);
  assert.equal(connectedDomain({ site, target: null }), null);
  assert.equal(connectedDomain({ site: { domain: 'oldsite.com', publish_mode: 'wordpress' }, target: { kind: 'wordpress', public_url: null } }).siteType, 'wordpress');
});

test('a connected website: the address step keeps it (nothing set up), no WordPress set up again', async () => {
  const d = deps();
  const r = await runBuild({ pool: {}, build: { build_id: 'b9', steps: [] }, site: SITE, inputs: { ...INPUTS, siteType: 'wordpress', address: { kind: 'connected', domain: 'iagamelab.com', url: 'https://iagamelab.com/', label: '' } } }, d);
  assert.ok(r.ok, r.error);
  assert.ok(!d.order.includes('address') && !d.order.includes('wordpress'));
  const last = d.progress.at(-1);
  assert.equal(last.steps.find((s) => s.id === 'address').note, 'Your website stays at iagamelab.com. Nothing was bought or changed.');
  assert.ok(!last.steps.some((s) => s.id === 'wordpress'));
  assert.equal(last.previewUrl, 'https://iagamelab.com/');
});

/* ── The routes, on fakes ──────────────────────────────────────────────── */

function routePool(state) {
  return {
    request() {
      const inputs = {};
      const r = {
        input(n, _t, v) { inputs[n] = v; return r; },
        async query(q) {
          state.queries.push({ q, inputs });
          if (/FROM arion\.signup_session/.test(q)) return { recordset: inputs.s === 'cs_test_ok' ? [{ tenant_id: TENANT, site_id: SITE_ID, email: 'owner@iagamelab.com' }] : [] };
          if (/SELECT \* FROM arion\.site WHERE tenant_id/.test(q)) return { recordset: [state.site] };
          if (/SELECT TOP 1 site_id FROM arion\.site/.test(q)) return { recordset: [{ site_id: SITE_ID }] };
          if (/UPDATE arion\.site SET publish_mode/.test(q)) { state.site.publish_mode = inputs.m; return { recordset: [] }; }
          return { recordset: [] };
        },
      };
      return r;
    },
  };
}

async function withApp({ mode = 'session', site = {}, builds = [], target = null, orders = [], design = null } = {}, fn) {
  const state = { queries: [], site: { site_id: SITE_ID, tenant_id: TENANT, arion_tier: 'pro', publish_mode: 'static', domain: '', ...site }, builds: [...builds], runs: [], published: [], logged: [], modelCalls: [], interviewCost: 0, bought: [] };
  const saved = { ...buildDeps };
  const row = (x) => ({ build_id: '22222222-2222-2222-2222-222222222222', site_id: SITE_ID, tenant_id: TENANT, status: 'queued', path: 'self_serve', site_type: 'static', look: 'classic', steps_json: '[]', created_at: '2026-11-06T18:00:00Z', ...x });
  Object.assign(buildDeps, {
    // The sign-in-at-payment deps read the platform database; a stub keeps this file off the real pool (an open pool kept the run from ending).
    givenBusinessName: async () => 'Summit Lawn',
    ownerSignInMade: async () => true,
    getPool: async () => routePool(state),
    prefill: {
      readPrefill: async () => ({ business: { name: 'IA Game Lab', industry: 'Board games', kind: '' }, brand: { colors: { primary: '#14532D', secondary: '#F59E0B', accent: '#F8FAF5' } }, readProblems: [] }),
      saveBusiness: async () => {}, saveBrand: async () => {},
    },
    store: {
      latestBuild: async () => state.builds.at(-1) || null,
      getBuild: async () => state.builds.at(-1) || null,
      createBuild: async (_p, x) => { const b = row({ steps_json: JSON.stringify(x.steps), site_type: x.siteType, look: x.look, path: x.path, inputs_json: JSON.stringify(x.inputs) }); state.builds.push(b); return b; },
      saveProgress: async (_p, _id, x) => { Object.assign(state.builds.at(-1), { status: x.status || state.builds.at(-1).status, steps_json: x.steps ? JSON.stringify(x.steps) : state.builds.at(-1).steps_json }); },
      stamp: async () => state.builds.at(-1),
      viewOf: saved.store.viewOf,
    },
    runBuild: async (args, d) => { state.runs.push({ ...args, deps: d }); return { ok: true }; },
    background: (fn) => fn(),
    publishSite: async (a) => { state.published.push(a); return { url: 'https://iagamelab.com/', files: a.files.size }; },
    getDesign: async () => design,
    domains: { ...Domains, orderFor: async (_p, _s, d) => orders.find((o) => o.domain === d) || null, buyDomain: async (_p, a) => { state.bought.push(a.domain); return { order: { domain: a.domain } }; } },
    getTarget: async () => target,
    interviewModel: () => async (a) => { state.modelCalls.push(a); return ok({ kind: 'question', text: 'What does a customer get with custom board game software?', choices: ['Pieces', 'Rules'], topic: 'service', service: 'custom board game software' }); },
    interviewCost: async (_p, a) => { state.interviewCostAsked = a; return { costUsd: state.interviewCost, calls: 1 }; },
    logUsage: async (_p, u) => { state.logged.push(u); },
  });
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  if (mode === 'tenant') {
    app.use((req, _res, next) => { req.tenant = { tenantId: TENANT }; req.tenantRole = 'admin'; req.user = { email: 'owner@iagamelab.com' }; next(); });
    app.use('/arion/website-build', createWebsiteBuildRouter({ mode: 'tenant' }));
  } else {
    app.use('/onboarding/build', createWebsiteBuildRouter({ mode: 'session' }));
  }
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}${mode === 'tenant' ? '/arion/website-build' : '/onboarding/build'}`;
  try { await fn({ base, state }); } finally { Object.assign(buildDeps, saved); server.close(); }
}

const post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const STEPS_AE = { session_id: 'cs_test_ok', business: GAME, brand: { colors: { primary: '#14532D' } }, look: 'classic', pages: ['home', 'services', 'about', 'contact'], siteType: 'static', address: { kind: 'free', label: 'iagamelab' } };

test('route: POST /interview answers { turn, asked, max }; the call is recorded on IA (sub_kind interview, the site), never the client\'s usage', async () => {
  await withApp({}, async ({ base, state }) => {
    const r = await post(`${base}/interview`, { session_id: 'cs_test_ok', business: GAME, pages: ['home', 'services'], messages: [] });
    assert.equal(r.status, 200);
    const d = (await r.json()).data;
    assert.deepEqual([d.turn.kind, d.turn.service, d.asked, d.max], ['question', 'custom board game software', 0, 6]);
    assert.equal(state.modelCalls.length, 1);
    assert.equal(state.logged.length, 1);
    assert.deepEqual([state.logged[0].surface, state.logged[0].subKind, state.logged[0].meta.site_id, state.logged[0].tenantId], ['arion.website_builder', 'interview', SITE_ID, TENANT]);
    assert.ok(!state.queries.some((x) => /argus\./i.test(x.q)), 'nothing touches the client\'s AI usage');
    assert.equal((await post(`${base}/interview`, { session_id: 'cs_test_ok', business: {} })).status, 400);
    assert.equal((await post(`${base}/interview`, { business: GAME })).status, 400, 'the signup session is the key');
  });
});

test('route: the cap is read on the server (the browser cannot lower it); skip is done now', async () => {
  await withApp({}, async ({ base, state }) => {
    state.interviewCost = 5.01;
    const d = (await (await post(`${base}/interview`, { session_id: 'cs_test_ok', business: GAME, messages: [], costUsd: 0 })).json()).data;
    assert.deepEqual([d.turn.kind, d.turn.reason], ['done', 'cost_cap']);
    assert.equal(state.modelCalls.length, 0);
    assert.equal(state.interviewCostAsked.siteId, SITE_ID);
    state.interviewCost = 0;
    const s = (await (await post(`${base}/interview`, { session_id: 'cs_test_ok', business: GAME, messages: [{ from: 'argus', text: 'Who buys?' }, { from: 'owner', text: 'Gamers' }], skip: true })).json()).data;
    assert.deepEqual([s.turn.kind, s.turn.reason, s.asked], ['done', 'owner_skipped', 1]);
    assert.equal(state.modelCalls.length, 0);
  });
});

test('route: the prefill locks the Shop below Pro, with the upgrade words', async () => {
  await withApp({ site: { arion_tier: 'standard' } }, async ({ base }) => {
    const d = (await (await fetch(`${base}/prefill?session_id=cs_test_ok`)).json()).data;
    const shop = d.pages.find((p) => p.id === 'shop');
    assert.deepEqual([shop.locked, shop.upgrade.plan], [true, 'pro']);
    assert.equal(d.site.connectedDomain, null);
  });
});

test('route: start stores the interview (its cost read on the server) and the shop; the Shop below Pro is dropped; a bad product is refused', async () => {
  const body = { ...STEPS_AE, pages: ['home', 'shop', 'contact'], interview: { summary: SUMMARY, messages: [{ from: 'owner', text: 'hi' }], costUsd: 0 }, shop: { products: [{ name: 'Meeple pack', priceCents: 1250 }] } };
  await withApp({}, async ({ base, state }) => {
    state.interviewCost = 0.004;
    assert.equal((await post(`${base}/start`, body)).status, 202);
    const inputs = state.runs[0].inputs;
    assert.equal(inputs.interview.costUsd, 0.004);
    assert.deepEqual(inputs.interview.summary.lines, SUMMARY.lines);
    assert.deepEqual(inputs.shop.products, [{ name: 'Meeple pack', priceCents: 1250 }]);
    assert.ok(state.runs[0].deps.createShopProducts && state.runs[0].deps.buildCost, 'the build reaches OLIVER and reads its own cost');
    assert.ok(JSON.parse(state.builds[0].steps_json).some((s) => s.id === 'shop'));
  });
  await withApp({ site: { arion_tier: 'lite' } }, async ({ base, state }) => {
    assert.equal((await post(`${base}/start`, body)).status, 202);
    assert.deepEqual(state.runs[0].inputs.pages, ['home', 'contact']);
    assert.equal(state.runs[0].inputs.shop, undefined);
  });
  await withApp({}, async ({ base }) => {
    const r = await post(`${base}/start`, { ...body, shop: { products: [{ name: 'Dice', priceCents: 5 }] } });
    assert.equal(r.status, 400);
    assert.match((await r.json()).error.message, /at least \$0\.50/);
  });
});

test('built again (signed in, "Update my whole site with AI"): a site with a finished build, a design and its own domain', async () => {
  const done = { build_id: '33333333-3333-3333-3333-333333333333', site_id: SITE_ID, tenant_id: TENANT, status: 'ready', path: 'self_serve', site_type: 'static', look: 'classic', steps_json: '[]', created_at: '2026-11-01T10:00:00Z' };
  const design = { design_json: '{"schema":"ia-design-site","pages":[]}', content_hash: 'h1', updated_at: '2026-11-01T10:00:00Z' };
  await withApp({ mode: 'tenant', site: { domain: 'iagamelab.com', publish_mode: 'static' }, builds: [done], target: { kind: 'sftp', public_url: 'https://iagamelab.com/' }, design }, async ({ base, state }) => {
    const pre = (await (await fetch(`${base}/prefill`)).json()).data;
    assert.equal(pre.site.connectedDomain, 'iagamelab.com');
    assert.equal(pre.latestBuild.status, 'ready');
    // No second purchase, ever.
    const buy = await post(`${base}/domains/buy`, { domain: 'iagamelab.net', confirmTotal: 0 });
    assert.equal(buy.status, 409);
    assert.equal((await buy.json()).error.code, 'ALREADY_CONNECTED');
    assert.deepEqual(state.bought, []);
    // Built again: no 409 for "already built"; the address is kept, whatever step E sent.
    const r = await post(`${base}/start`, { ...STEPS_AE, session_id: undefined, address: { kind: 'buy', domain: 'iagamelab.net' }, siteType: 'wordpress' });
    assert.equal(r.status, 202);
    const view = (await r.json()).data.build;
    assert.equal(state.runs.length, 1);
    assert.deepEqual(state.runs[0].inputs.address, { kind: 'connected', label: '', domain: 'iagamelab.com', url: 'https://iagamelab.com/' });
    assert.equal(state.runs[0].inputs.siteType, 'static', 'the website keeps its type');
    assert.equal(view.steps.find((s) => s.id === 'address').label, 'Keeping your address (iagamelab.com)');
    assert.ok(!view.steps.some((s) => s.id === 'wordpress'));
    assert.equal(state.runs[0].deps.keepPrevious, undefined, 'the build keeps the design with keepCurrentDesign');
    // The other signed-in routes on the same site.
    assert.equal((await fetch(`${base}/status`)).status, 200);
    assert.equal((await fetch(`${base}/design`)).status, 200);
    state.builds.at(-1).status = 'ready';
    const pub = await post(`${base}/publish-preview`, { buildId: state.builds.at(-1).build_id, files: { 'index.html': '<!doctype html><title>x</title>' } });
    assert.equal(pub.status, 200);
    assert.equal(state.published[0].env, 'production');
  });
});

test('a question may have a line after it ("Tell me in your own words."), or be a "Tell me ..."; the model is a setting', () => {
  assert.equal(I.parseTurn({ kind: 'question', text: 'What makes you different? Tell me in your own words.', choices: [], topic: 'difference' }, { business: GAME, tier: 'pro' }).ok, true);
  assert.equal(I.parseTurn({ kind: 'question', text: 'Tell me what makes you different from other CPAs.', choices: [], topic: 'difference' }, { business: GAME, tier: 'pro' }).ok, true);
  assert.equal(I.interviewModelFrom({}), 'claude-sonnet-5-5');
  assert.equal(I.interviewModelFrom({ ARION_INTERVIEW_MODEL: 'claude-sonnet-5-5' }), 'claude-sonnet-5-5');
  assert.equal(I.interviewModelFrom({ ARION_INTERVIEW_MODEL: 'claude-opus-5-5' }), 'claude-sonnet-5-5', 'only the two priced interview models');
  // A paraphrase close to the owner's words stays; praise the owner never gave does not.
  const stems = I.sourceStems('Clients book a free 20 minute call first.');
  assert.equal(I.groundedLine('New clients start by booking a free 20 minute call.', stems), true);
  assert.equal(I.groundedLine('Clients love our award winning free consultations.', stems), false);
});

test('the eval script runs the interview to its summary with scripted answers, and adds up the cost', async () => {
  const { SAMPLES, runSample, scriptedAnswer } = await import('../scripts/dev/interview-eval.mjs');
  assert.deepEqual(SAMPLES.map((s) => s.id), ['board-games', 'lawn-care', 'accountant']);
  assert.deepEqual(SAMPLES[0].business.services, ['board game retail', 'custom board game software']);
  assert.equal(SAMPLES[0].business.industry, 'Online Board Game Software');
  assert.match(SAMPLES[0].business.description, /^As a self proclaimed board game nerd I wanted to find a way to add custom details to the board games my friends and I love/);
  assert.equal(scriptedAnswer(SAMPLES[1], { topic: 'service', service: 'aeration', text: 'x?' }), SAMPLES[1].answers.aeration);
  let n = 0;
  const fake = async () => (++n < 3
    ? ok({ kind: 'question', text: `Question number ${n}?`, choices: [], topic: 'difference' })
    : ok({ kind: 'done', summary: { lines: ['Everything is tested at our own game nights'], services: [], shop: null, notes: '' } }));
  const r = await runSample(SAMPLES[0], 'claude-haiku-5-5', fake);
  assert.ok(r.lines.some((l) => /DONE \(enough\) after 2 answers/.test(l)));
  assert.ok(r.lines.some((l) => /- Everything is tested at our own game nights/.test(l)));
  assert.equal(r.usage.calls, 3);
  assert.ok(r.usage.costUsd > 0);
});

test('a correction in the interview wins: every writing call gets the question with the answer and the owner-wins rule (dev click 6 Nov 2026: "Bismarck\'s trusted crew" after the owner said "Des Moines area")', async () => {
  const { answeredPairs, siteRulesFor } = await import('../lib/websiteBuilder/studioBuild.js');
  const { siteRulesText } = await import('../lib/websiteBuilder/callEmitter.js');
  const messages = [
    { from: 'argus', text: 'The form says Bismarck, but your service area lists Des Moines. Which towns do you actually serve?' },
    { from: 'owner', text: 'Des Moines area' },
    { from: 'argus', text: 'How do customers usually book you?' },
  ];
  const pairs = answeredPairs(messages);
  assert.deepEqual(pairs.map((x) => x.a), ['Des Moines area'], 'an unanswered question is not a fact');
  const rules = siteRulesFor([{ href: '/', kind: 'home' }], { name: 'Summit' }, { kind: 'home' }, { lines: ['Des Moines area'], answered: pairs });
  const text = siteRulesText(rules);
  assert.match(text, /Asked "The form says Bismarck[^"]*" - the owner answered: Des Moines area/);
  assert.match(text, /the owner is right: use the owner's answer and never repeat what it corrected/);
});

// Demo defect 13 Nov 2026 (#3 in the recording notes): "Update my whole site with AI" on a website that has a
// domain but is not live at it. The wizard says "Your website stays at goldenhour.example.com" and sends
// { mode: 'update', address: { kind: 'buy', domain: <the site's domain> } }; Build answered 409 "Buy the domain
// first (step E)" (the update has no step E). MUTATION CHECK: the `kept` branch in /start removed -> RED (409).
test('update my whole site: a website with a domain but no live address is built (nothing bought, the domain kept)', async () => {
  const done = { build_id: '44444444-4444-4444-4444-444444444444', site_id: SITE_ID, tenant_id: TENANT, status: 'ready', path: 'self_serve', site_type: 'static', look: 'classic', steps_json: '[]', created_at: '2026-11-01T10:00:00Z' };
  const body = { ...STEPS_AE, session_id: undefined, mode: 'update', address: { kind: 'buy', label: 'goldenhour', domain: 'goldenhour.example.com' } };
  // No publish target at all: its free address is set up, as for a first build.
  await withApp({ mode: 'tenant', site: { domain: 'goldenhour.example.com', free_address: 'goldenhour' }, builds: [done] }, async ({ base, state }) => {
    const r = await post(`${base}/start`, body);
    assert.equal(r.status, 202, 'no 409 "Buy the domain first (step E)"');
    assert.deepEqual(state.runs[0].inputs.address, { kind: 'free', label: 'goldenhour', domain: '' });
    assert.deepEqual(state.bought, [], 'nothing bought');
    assert.ok(!state.queries.some((x) => /UPDATE arion\.site SET domain/i.test(x.q)), 'the domain on the site is never changed');
  });
  // Published somewhere (its free address) but not at the domain: it keeps publishing there.
  await withApp({ mode: 'tenant', site: { domain: 'goldenhour.example.com' }, builds: [done], target: { kind: 'sftp', public_url: 'https://goldenhour.ia-dm.com/' } }, async ({ base, state }) => {
    const r = await post(`${base}/start`, body);
    assert.equal(r.status, 202);
    assert.deepEqual(state.runs[0].inputs.address, { kind: 'connected', label: '', domain: 'goldenhour.example.com', url: 'https://goldenhour.ia-dm.com/' });
    assert.equal((await r.json()).data.build.steps.find((s) => s.id === 'address').label, 'Keeping your address (goldenhour.example.com)');
  });
  // A NEW build that names a domain nobody bought is still refused (step E exists there).
  await withApp({ mode: 'tenant', site: { domain: '' } }, async ({ base }) => {
    const r = await post(`${base}/start`, { ...STEPS_AE, session_id: undefined, address: { kind: 'buy', domain: 'nobought.com' } });
    assert.equal(r.status, 409);
  });
  assert.equal(updateAddress({ site: { domain: '' }, target: null }), null);
});
