/**
 * lib/websiteBuilder/interview.js — the AI website interview (scope
 * SCOPE_AI_WEBSITE_INTERVIEW_2026-11-06, approved by Brandon 6 Nov 2026).
 *
 * After step A (the basic form), ARGUS reads what the owner gave and asks only
 * what changes the website and is not already answered: what a vague service
 * actually is, how people buy, book or get it, whether "retail" or products
 * means an online shop, what makes the business different, what pictures they
 * have. One question at a time. Then a summary in the owner's own words that
 * every writing call of the build is handed ("WHAT THE OWNER TOLD US").
 *
 * Stop rules: at most MAX_ANSWERS owner answers; the owner's "Skip the rest
 * and build" is done now; the build's AI cost cap (COST_CAP_USD, IA pays) is
 * done now. Upsell rule: a question about a shop below ARION Pro carries the
 * upgrade words (catalog arion_website_shop: included from ARION Pro, the Online Store add-on below it, 10 Nov 2026).
 *
 * NEVER INVENT (memory feedback_ai_website_quality_rules): the interview only
 * asks; a summary line that is not in the owner's answers or the profile is
 * dropped (groundedLine). When the model cannot be used (skip, the cap, a
 * failed or broken answer) the summary is the owner's answers as typed.
 *
 * Pure except runInterview, whose model call and usage log are injected.
 */

import { callAnthropic, estimateCostUsd } from './anthropicClient.js';
import { serviceTitle, shopAllowed, TIER_LADDER, SHOP_LOCKED } from './studioAdapter.js';
import { devStubActive } from './aiDevStub.js';

// Sonnet 5.5 (Brandon, 6 Nov 2026: "I'd think haiku could probably handle this but if we need sonnet then use sonnet"):
// the eval (scratchpad eval2.txt) had Haiku 5.5 repeat questions and once claim an answer the owner never gave;
// Sonnet asked better follow-ups for about 1 to 2 cents an interview. ARION_INTERVIEW_MODEL can still pick Haiku.
export const INTERVIEW_MODEL = 'claude-sonnet-5-5';
/** The models the interview may be switched to (ARION_INTERVIEW_MODEL); anything else is the default. */
export const INTERVIEW_MODELS = Object.freeze(['claude-haiku-5-5', 'claude-sonnet-5-5']);

/** The interview's model from the setting ARION_INTERVIEW_MODEL (Brandon's call after the eval), else Sonnet 5.5. Pure. */
export function interviewModelFrom(env = process.env) {
  const m = String(env.ARION_INTERVIEW_MODEL || '').trim();
  return INTERVIEW_MODELS.includes(m) ? m : INTERVIEW_MODEL;
}
export const MAX_ANSWERS = 6;
/** The build's AI cost cap in dollars, interview included (IA pays; never the client's AI usage). */
export const COST_CAP_USD = 5;
export const TOPICS = Object.freeze(['service', 'shop', 'audience', 'difference', 'pictures', 'other']);
export const DONE_REASONS = Object.freeze(['enough', 'max_questions', 'cost_cap', 'owner_skipped']);
export const SUB_KIND = 'interview';

/** The upgrade words a shop question carries below Pro (no em dashes, plain). */
export const SHOP_UPSELL = Object.freeze({
  feature: 'shop',
  plan: 'pro',
  text: 'An online shop comes with ARION Pro. Move up to Pro to sell your products on your website, or build without a shop for now.',
});
export { shopAllowed, TIER_LADDER, SHOP_LOCKED };

/** Words a customer sees: no em or en dashes, single spaces. Pure. */
export function plainWords(s) {
  return String(s ?? '').replace(/\s*[—–]\s*/g, ', ').replace(/\s+/g, ' ').trim();
}

const str = (v, max) => plainWords(typeof v === 'string' ? v : '').slice(0, max);

/** The body of POST /interview, checked. Pure. -> { business, pages, messages, skip } | { problem } */
export function cleanInterviewBody(body, pageIds = []) {
  const b = body && typeof body === 'object' ? body : {};
  const business = b.business && typeof b.business === 'object' && !Array.isArray(b.business) ? b.business : {};
  if (String(business.name || '').trim().length < 2) return { problem: 'Your business name is needed (step A).' };
  const pages = (Array.isArray(b.pages) ? b.pages : []).map(String).filter((p) => !pageIds.length || pageIds.includes(p));
  const raw = Array.isArray(b.messages) ? b.messages : [];
  if (raw.length > MAX_ANSWERS * 2 + 4) return { problem: 'The conversation is longer than an interview can be. Start it again.' };
  const messages = [];
  for (const m of raw) {
    if (!m || typeof m !== 'object' || !['argus', 'owner'].includes(m.from)) continue;
    const text = String(m.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 1000);
    if (text) messages.push({ from: m.from, text });
  }
  return {
    business: {
      ...business,
      name: String(business.name).trim(),
      services: (Array.isArray(business.services) ? business.services : []).map((s) => String(typeof s === 'string' ? s : s?.name || '').trim()).filter(Boolean).slice(0, 12),
    },
    pages,
    messages,
    skip: b.skip === true,
  };
}

export const ownerAnswers = (messages) => (messages || []).filter((m) => m.from === 'owner').length;

/** Why the interview is done before any model call, or null. Pure. */
export function stopBefore({ asked, skip, costUsd }) {
  if (skip) return 'owner_skipped';
  if (Number(costUsd) >= COST_CAP_USD) return 'cost_cap';
  return null;
}

/** The profile as the prompt reads it: only what the owner gave. Pure. */
export function profileLines(business = {}) {
  const area = business.serviceArea || {};
  const places = [...(area.cities || []), ...(area.states || [])].filter(Boolean);
  const out = [];
  const add = (label, v) => { const t = String(v || '').replace(/\s+/g, ' ').trim(); if (t) out.push(`${label}: ${t}`); };
  add('Business name', business.name);
  add('Industry', business.industry);
  add('Kind of business', business.kind);
  add('Description', business.description);
  add('Tagline', business.tagline);
  add('Who it is for', business.targetAudience);
  add('What makes it different', business.differentiators);
  add('Services', (business.services || []).join('; '));
  add('Where it works', places.join(', ') || area.note || '');
  add('Licenses', business.licenses);
  add('Reviews address', business.reviewsUrl);
  if (business.phone) out.push('Phone: given');
  if (business.email) out.push('Email: given');
  if (business.address && (typeof business.address === 'string' ? business.address : business.address.line1 || business.address.city)) out.push('Address: given');
  if (business.hours && Object.keys(business.hours).length) out.push('Hours: given');
  if (Array.isArray(business.team) && business.team.length) out.push(`Team: ${business.team.map((t) => t?.name).filter(Boolean).join(', ')}`);
  return out;
}

/** The thinking setting the interview's model takes (Sonnet 5.5 refuses "disabled"). Pure. */
export function thinkingFor(model) {
  return /^claude-sonnet-5-5/.test(String(model || '')) ? 'between_tools' : 'off';
}

/**
 * The prompts. Pure.
 * @param {object} a  { business, pages, messages, tier, asked, mustFinish }
 */
export function interviewPrompt({ business, pages = [], messages = [], tier, asked = ownerAnswers(messages), mustFinish = false }) {
  const left = Math.max(0, MAX_ANSWERS - asked);
  const system = [
    'You are ARGUS, helping a small business owner get a website built. You see what the owner put in the form and the conversation so far.',
    'Your job: either ask ONE short question whose answer changes what the website says or does, or finish with a summary.',
    'ASK ONLY about what the form does not already answer and the website needs:',
    '- what a vague service actually is (what the customer gets, who it is for);',
    '- how people buy, book or get it (call, visit, order online, book a time);',
    '- whether selling products or "retail" means they want an online shop on the website;',
    '- what makes the business different, in their words;',
    '- what photos of their work, products or place they have.',
    'NEVER ask for anything the form already has (name, phone, email, address, hours, the list of services, the service area). Never ask the same thing twice; when an answer did not answer your question, move on or finish. Never ask about prices, colors, fonts or the domain.',
    'Ask about an online shop only when the form or the owner says the business sells products, and only once. A business that sells services is never asked about a shop.',
    'Write like a friendly person: one plain question, under 25 words, no jargon, no em dashes. Never use the word "tenant". Never mention AI, models or Claude.',
    'Give up to 4 short quick-pick choices (each under 6 words) when the answer is likely one of a few; otherwise an empty list.',
    'Stop as soon as you know enough to write a good, true website (usually after 2 to 4 answers). Most small businesses need few questions.',
    'NEVER INVENT. The summary holds only facts the owner gave in the form or in their answers, in their own words where possible. No guesses, no praise, no claims they did not make. Leave out what you do not know.',
    'Answer with JSON only, one of:',
    '{"kind":"question","text":"...","choices":["..."],"topic":"service|shop|audience|difference|pictures|other","service":"<a service name exactly as listed, only when topic is service>"}',
    '{"kind":"done","summary":{"lines":["<one fact per line, the owner\'s words>"],"services":[{"name":"<a service name exactly as listed>","details":"<what the owner said about it>"}],"shop":{"wanted":true}|null,"notes":"<anything else the owner said that the website should reflect, or empty>","area":"anywhere"|""}}',
    'Set "area":"anywhere" ONLY when the owner said they serve customers anywhere, online, or not just in their town (for example "anyone who loves board games, not just people in Des Moines"). Otherwise leave "area" empty. Never guess it.',
  ].join('\n');
  const convo = messages.length
    ? messages.map((m) => `${m.from === 'owner' ? 'OWNER' : 'ARGUS'}: ${m.text}`).join('\n')
    : '(no questions asked yet)';
  const shop = shopAllowed(tier)
    ? 'If the business sells products, this plan can have an online shop.'
    : 'An online shop is NOT in this plan (it comes with ARION Pro). If the business sells products, you may still ask whether they want to sell online.';
  const user = [
    'THE FORM:',
    ...profileLines(business).map((l) => `- ${l}`),
    `Pages picked: ${pages.length ? pages.join(', ') : 'the usual pages'}${pages.includes('shop') ? '' : ' (no shop page picked)'}.`,
    shop,
    '',
    'THE CONVERSATION SO FAR:',
    convo,
    '',
    mustFinish
      ? 'No questions are left. Answer with kind "done" and the summary.'
      : `Owner answers so far: ${asked} of at most ${MAX_ANSWERS} (${left} left). Ask the next question, or finish if you know enough.`,
  ].join('\n');
  return { system, user };
}

/* ── Never invent: a summary line must come from what the owner gave ──── */

const STOP = new Set(('the and for with that this from they their them have has had are was were will would could should about into over your yours our ours its it\'s what when where which who whom how why than then also just only very more most some such each every both like want wants wanted need needs make makes made does doing done being been there here these those other others because while upon onto off out down under again ever even much many any all not can may might must shall get gets got give gives given take takes use uses used well really').split(' '));
// Words a plain summary uses about any business; they never make a line invented.
const GENERIC = new Set(('owner owners business businesses customer customers client clients people person website site online offer offers offering provide provides providing sell sells selling sold service services work works working help helps local area page pages shop store friends family based').split(' '));

const stem = (w) => w.replace(/(ings|ing|ies|ied|es|ed|s)$/, (m) => (m === 'ies' || m === 'ied' ? 'y' : ''));
const wordsOf = (t) => String(t || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').match(/[a-z0-9]+/g) || [];

/** The stems a source text has. Pure. */
export function sourceStems(text) {
  return new Set(wordsOf(text).map(stem));
}

/**
 * Is a summary line the owner's? At least 2 in 3 of its content words are in
 * what the owner gave (the form and their answers). Pure.
 */
export function groundedLine(line, stems) {
  const content = wordsOf(line).filter((w) => w.length >= 3 && !STOP.has(w));
  if (!content.length) return false;
  const found = content.filter((w) => GENERIC.has(w) || stems.has(stem(w)) || stems.has(w)).length;
  return found / content.length >= 2 / 3;
}

/** The words an owner uses to say they serve customers anywhere, not only in the form's town. */
const AREA_ANYWHERE = /\b(anywhere|everywhere|online|world-?wide|nation-?wide|all over|not just|not only)\b/i;

/** Did an owner message say the business serves customers anywhere? (never-invent check for summary.area) Pure. */
export function ownerSaysAnywhere(messages) {
  return (Array.isArray(messages) ? messages : []).some((m) => m && m.from === 'owner' && AREA_ANYWHERE.test(String(m.text || '')));
}

/** Everything the owner gave, as one text (the form and the answers). Pure. */
export function ownerSource(business, messages) {
  return [...profileLines(business), ...(messages || []).filter((m) => m.from === 'owner').map((m) => m.text)].join('\n');
}

/** A listed service by name (any case, title-cased or not), as the owner wrote it; null when it is not one. Pure. */
export function listedService(name, services = []) {
  const want = String(name || '').trim().toLowerCase();
  if (!want) return null;
  return services.find((s) => s.toLowerCase() === want || serviceTitle(s).toLowerCase() === want) || null;
}

const TRIVIAL = /^(skip|no|nope|none|n\/?a|not sure|idk|i don'?t know|nothing|no thanks)\.?$/i;
const YES = /^(yes|yep|yeah|sure|please|definitely|absolutely|i do|we do|i would|we would)\b/i;
const NO = /^(no|nope|not now|not yet|no thanks|maybe later)\b/i;

/**
 * The summary from the owner's answers as typed (no model): skip, the cap, or
 * a model that failed. Each answer is a line; an answer to a question that
 * named a service is that service's details. Pure.
 */
export function answersSummary({ business, messages = [], pages = [], tier }) {
  const services = business.services || [];
  const lines = [];
  const details = new Map();
  let shop = null;
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.from !== 'owner') continue;
    const answer = plainWords(m.text).slice(0, 300);
    if (!answer || TRIVIAL.test(answer)) {
      const q = messages[i - 1]?.from === 'argus' ? messages[i - 1].text : '';
      if (/\b(shop|sell online|online store|store)\b/i.test(q) && NO.test(answer)) shop = { wanted: false, allowed: shopAllowed(tier) };
      continue;
    }
    const q = messages[i - 1]?.from === 'argus' ? messages[i - 1].text.toLowerCase() : '';
    if (/\b(shop|sell online|online store)\b/.test(q)) {
      if (YES.test(answer)) shop = { wanted: true, allowed: shopAllowed(tier) };
      else if (NO.test(answer)) shop = { wanted: false, allowed: shopAllowed(tier) };
    }
    if (/^(yes|yep|yeah|sure|no|nope)[.!]?$/i.test(answer)) continue;
    const named = services.find((s) => q.includes(s.toLowerCase()));
    if (named && !details.has(named)) details.set(named, answer);
    else lines.push(answer);
  }
  if (pages.includes('shop')) shop = { wanted: true, allowed: shopAllowed(tier) };
  return {
    lines: lines.slice(0, 12),
    services: [...details].map(([name, d]) => ({ name, details: d })),
    shop,
    notes: '',
  };
}

/**
 * The model's answer, checked (strict). Pure.
 * -> { ok: true, turn, dropped } | { ok: false, error }
 * The upsell is the server's rule, never the model's; a summary line that is
 * not the owner's is dropped (counted in `dropped`).
 */
export function parseTurn(data, { business, messages = [], tier, pages = [] }) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, error: 'not_an_object' };
  const services = business.services || [];
  if (data.kind === 'question') {
    const text = str(data.text, 300);
    // A question, with a short lead-in or a line after it ("Tell me in your own words.") allowed.
    if (text.length < 5 || !(/\?/.test(text) || /^(tell|describe|share)\b/i.test(text))) return { ok: false, error: 'bad_question' };
    if (/\btenant/i.test(text)) return { ok: false, error: 'bad_words' };
    const asked = new Set(messages.filter((m) => m.from === 'argus').map((m) => m.text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()));
    if (asked.has(text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim())) return { ok: false, error: 'repeat' };
    const choices = [];
    for (const c of Array.isArray(data.choices) ? data.choices : []) {
      const t = str(c, 60);
      if (t && !/\btenant/i.test(t) && !choices.some((x) => x.toLowerCase() === t.toLowerCase())) choices.push(t);
      if (choices.length === 4) break;
    }
    const topic = TOPICS.includes(data.topic) ? data.topic : 'other';
    const turn = { kind: 'question', text, choices, topic };
    if (topic === 'service') {
      const s = listedService(data.service, services);
      if (s) turn.service = s;
    }
    if (topic === 'shop' && !shopAllowed(tier)) turn.upsell = { ...SHOP_UPSELL };
    return { ok: true, turn, dropped: [] };
  }
  if (data.kind === 'done') {
    const s = data.summary && typeof data.summary === 'object' ? data.summary : {};
    const stems = sourceStems(ownerSource(business, messages));
    const dropped = [];
    const lines = [];
    for (const l of Array.isArray(s.lines) ? s.lines : []) {
      const t = str(l, 300);
      if (!t) continue;
      if (groundedLine(t, stems)) { if (!lines.includes(t)) lines.push(t); } else dropped.push(t);
      if (lines.length === 12) break;
    }
    const svc = [];
    for (const x of Array.isArray(s.services) ? s.services : []) {
      const name = listedService(x?.name, services);
      const details = str(x?.details, 600);
      if (!name || !details || svc.some((y) => y.name === name)) continue;
      if (groundedLine(details, stems)) svc.push({ name, details }); else dropped.push(details);
    }
    let shop = null;
    if (s.shop && typeof s.shop === 'object' && typeof s.shop.wanted === 'boolean') shop = { wanted: s.shop.wanted, allowed: shopAllowed(tier) };
    if (pages.includes('shop')) shop = { wanted: true, allowed: shopAllowed(tier) };
    let notes = str(s.notes, 500);
    if (notes && !groundedLine(notes, stems)) { dropped.push(notes); notes = ''; }
    const summary = { lines, services: svc, shop, notes, ...(s.area === 'anywhere' && ownerSaysAnywhere(messages) ? { area: 'anywhere' } : {}) };
    // Nothing the owner said survived: their answers as typed.
    if (!lines.length && !svc.length && ownerAnswers(messages)) {
      const typed = answersSummary({ business, messages, pages, tier });
      return { ok: true, turn: { kind: 'done', summary: { ...typed, shop: shop || typed.shop, ...(summary.area ? { area: summary.area } : {}) } }, dropped };
    }
    return { ok: true, turn: { kind: 'done', summary }, dropped };
  }
  return { ok: false, error: 'unknown_kind' };
}

/**
 * The interview as /start takes it (StartInputs.interview): the summary the
 * owner saw and kept (their "Change" is their own words, so it is not checked
 * against the answers again), and the conversation. Never a cost: that is read
 * on the server. Pure. -> { summary, messages } | null
 */
export function cleanStartInterview(v, { business = {}, tier } = {}) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const s = v.summary && typeof v.summary === 'object' ? v.summary : {};
  const services = (business.services || []).map((x) => String(typeof x === 'string' ? x : x?.name || '').trim()).filter(Boolean);
  const lines = [];
  for (const l of Array.isArray(s.lines) ? s.lines : []) { const t = str(l, 300); if (t && !lines.includes(t)) lines.push(t); if (lines.length === 12) break; }
  const svc = [];
  for (const x of Array.isArray(s.services) ? s.services : []) {
    const name = listedService(x?.name, services);
    const details = str(x?.details, 600);
    if (name && details && !svc.some((y) => y.name === name)) svc.push({ name, details });
  }
  const shop = s.shop && typeof s.shop === 'object' && typeof s.shop.wanted === 'boolean' ? { wanted: s.shop.wanted, allowed: shopAllowed(tier) } : null;
  const messages = cleanInterviewBody({ business: { name: business.name || 'xx' }, messages: Array.isArray(v.messages) ? v.messages.slice(0, MAX_ANSWERS * 2 + 4) : [] }).messages || [];
  // The area correction is kept only when an owner message in this conversation says it (never taken on the client's word).
  const area = s.area === 'anywhere' && ownerSaysAnywhere(messages) ? { area: 'anywhere' } : {};
  return { summary: { lines, services: svc, shop, notes: str(s.notes, 500), ...area }, messages };
}

/** A picture address a product can keep: http(s) only, never a data: picture. Pure. */
export function productImageUrl(v) {
  const t = String(v || '').trim();
  if (!t || t.length > 500) return null;
  try { const u = new URL(t); return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null; } catch { return null; }
}

export const MAX_PRODUCTS = 50;

/** The shop form's products (StartInputs.shop), checked. Pure. -> { products } | { problem } */
export function cleanShopProducts(v) {
  const list = Array.isArray(v?.products) ? v.products : [];
  if (list.length > MAX_PRODUCTS) return { problem: `Your shop form can hold up to ${MAX_PRODUCTS} products. Add the rest in Website, Shop after the build.` };
  const products = [];
  for (let i = 0; i < list.length; i++) {
    const p = list[i] && typeof list[i] === 'object' ? list[i] : {};
    const name = str(p.name, 200);
    if (!name) return { problem: `Product ${i + 1} needs a name (your shop products).` };
    const cents = Number(p.priceCents);
    if (!Number.isInteger(cents) || cents < 50) return { problem: `${name} needs a price of at least $0.50 (your shop products).` };
    if (cents > 10000000) return { problem: `The price of ${name} is too large. Check it (your shop products).` };
    products.push({
      name, priceCents: cents,
      ...(str(p.description, 2000) ? { description: str(p.description, 2000) } : {}),
      ...(productImageUrl(p.imageUrl) ? { imageUrl: productImageUrl(p.imageUrl) } : {}),
      ...(typeof p.assetId === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(p.assetId) ? { assetId: p.assetId } : {}),
    });
  }
  return { products };
}

/** A done turn. Pure. */
export const doneTurn = (reason, summary) => ({ kind: 'done', reason, summary });

/**
 * One turn of the interview. Never throws.
 *
 * @param {object} a       { business, pages, messages, skip, tier, costUsd (the build's AI cost so far, interview included) }
 * @param {object} [deps]  { callModel (callAnthropic-shaped), model, logUsage({ model, inputTokens, outputTokens, latencyMs, costUsd, ok, errorCode }) }
 * @returns {Promise<{ turn, asked, max, costUsd, dropped, modelUsed: boolean }>}
 */
export async function runInterview({ business, pages = [], messages = [], skip = false, tier, costUsd = 0 }, deps = {}) {
  const asked = ownerAnswers(messages);
  const base = { asked, max: MAX_ANSWERS, costUsd: 0, dropped: [], modelUsed: false };
  const typed = () => answersSummary({ business, messages, pages, tier });
  const stop = stopBefore({ asked, skip, costUsd });
  if (stop) return { ...base, turn: doneTurn(stop, typed()) };
  const mustFinish = asked >= MAX_ANSWERS;
  const model = deps.model || interviewModelFrom();
  const { system, user } = interviewPrompt({ business, pages, messages, tier, asked, mustFinish });
  let ai;
  try {
    ai = await (deps.callModel || callAnthropic)({ model, system, user, maxTokens: 800, responseFormat: 'json', thinking: thinkingFor(model), timeoutMs: 30_000 });
  } catch (e) {
    ai = { ok: false, inputTokens: 0, outputTokens: 0, model, latencyMs: 0, error: { code: 'call_threw', message: e?.message || 'the call failed' } };
  }
  const spent = estimateCostUsd({ model: ai.model || model, inputTokens: ai.inputTokens || 0, outputTokens: ai.outputTokens || 0 }) || 0;
  const parsed = ai.ok ? parseTurn(ai.data, { business, messages, tier, pages }) : { ok: false, error: ai.error?.code || 'call_failed' };
  try {
    if (deps.logUsage) await deps.logUsage({ model: ai.model || model, inputTokens: ai.inputTokens || 0, outputTokens: ai.outputTokens || 0, latencyMs: ai.latencyMs || 0, costUsd: spent, ok: !!(ai.ok && parsed.ok), errorCode: ai.ok ? (parsed.ok ? null : parsed.error) : (ai.error?.code || 'call_failed') });
  } catch { /* the usage row never fails the interview */ }
  const out = { ...base, costUsd: spent, modelUsed: true };
  if (!parsed.ok) return { ...out, turn: doneTurn(mustFinish ? 'max_questions' : 'enough', typed()), error: parsed.error };
  if (parsed.turn.kind === 'question' && mustFinish) return { ...out, turn: doneTurn('max_questions', typed()) };
  if (parsed.turn.kind === 'question') return { ...out, turn: parsed.turn };
  return { ...out, turn: doneTurn(mustFinish ? 'max_questions' : 'enough', parsed.turn.summary), dropped: parsed.dropped };
}

/**
 * The dev stand-in for the interview's model (ARION_AI_DEV_STUB on a local
 * database only, aiDevStub's guardrails): asks about the first services, then
 * finishes with the owner's answers. Free and deterministic. Null elsewhere.
 */
export function maybeDevInterviewModel(env = process.env) {
  if (!devStubActive(env)) return null;
  return async ({ user }) => {
    const answers = (user.match(/^OWNER: /gm) || []).length;
    const services = (/^- Services: (.*)$/m.exec(user)?.[1] || '').split('; ').filter(Boolean);
    const data = answers < Math.min(2, services.length)
      ? { kind: 'question', text: `What does a customer get with ${services[answers]}?`, choices: [], topic: 'service', service: services[answers] }
      : { kind: 'done', summary: { lines: [], services: [], shop: null, notes: '' } };
    return { ok: true, data, text: JSON.stringify(data), inputTokens: 0, outputTokens: 0, model: 'dev-stub', latencyMs: 0 };
  };
}

export default { runInterview, parseTurn, interviewPrompt, cleanInterviewBody, answersSummary, groundedLine, shopAllowed, stopBefore, MAX_ANSWERS, COST_CAP_USD, INTERVIEW_MODEL };
