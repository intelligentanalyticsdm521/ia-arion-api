// lib/seoAi/read.js — what the AI Search Results and AI Prompts pages show,
// built from OUR tables (arion.seo_prompt, arion.seo_ai_answer). Pure: rows
// in, the pages' answers out. The SQL is in routes/arion/seoAi.js.
//
// The AI Search answer keeps the shape the page has always read (engines with
// current / prior / delta / recentPrompts, and the aggregate with top source
// pages and competitor mentions), and adds what our own checks know: the
// answer text, whether Google showed an answer at all, the date of each check,
// whether anything has been checked yet (checked: false = "No check yet",
// never a made-up zero), and our formula's words. A number with no answers
// behind it is null.

import { AI_ENGINES, aiEngineGate } from '../seoOwn/engines.js';
import { averageVisibility, VISIBILITY_FORMULA, VISIBILITY_FORMULA_WORDS, VISIBILITY_LABEL } from './visibility.js';
import { runnerEnginesFor, aiCadenceDays, nextDueDay, ymd } from './cadence.js';

/** The engine keys the page has always used (SE Ranking's words), by our engine key. */
export const PAGE_ENGINE_KEY = Object.freeze({
  google_ai_overview: 'ai_overview',
  google_ai_mode: 'ai_mode',
  chatgpt: 'chatgpt',
  gemini: 'gemini',
  claude: 'claude',
});

export const NO_CHECK_YET = 'No check yet';

/** The period ending today and the one before it, from a range code ('7d', '30d', '90d'). Pure. */
export function aiRange(code, now = new Date()) {
  const m = /^(\d{1,3})d$/i.exec(String(code || '30d').trim());
  const days = Math.min(365, Math.max(1, m ? Number(m[1]) : 30));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const day = 86400000;
  const cs = new Date(end.getTime() - (days - 1) * day);
  const pe = new Date(cs.getTime() - day);
  const ps = new Date(pe.getTime() - (days - 1) * day);
  const f = (d) => d.toISOString().slice(0, 10);
  return { code: `${days}d`, days, current: { start: f(cs), end: f(end) }, prior: { start: f(ps), end: f(pe) } };
}

function parseJson(s, fallback) {
  if (s == null || s === '') return fallback;
  try {
    const v = JSON.parse(s);
    return v == null ? fallback : v;
  } catch {
    return fallback;
  }
}

/** One stored answer row -> what the pages show for it. Pure. */
export function answerView(row) {
  const citations = parseJson(row.cited_urls_json, []);
  const competitors = parseJson(row.competitor_mentions_json, []);
  return {
    answerId: row.answer_id != null ? String(row.answer_id) : null,
    promptId: String(row.seo_prompt_id),
    prompt: row.prompt_text || '',
    engine: row.engine,
    date: ymd(row.checked_for),
    shown: row.answer_text != null && String(row.answer_text).trim() !== '',
    answerText: row.answer_text || null,
    mentioned: row.brand_mentioned === true || Number(row.brand_mentioned) === 1,
    position: row.brand_position == null ? null : Number(row.brand_position),
    linked: row.brand_linked === true || Number(row.brand_linked) === 1,
    sentiment: row.sentiment || null,
    visibilityScore: row.visibility_score == null ? null : Number(row.visibility_score),
    citations: Array.isArray(citations) ? citations : [],
    citationUrls: (Array.isArray(citations) ? citations : []).map((c) => c && c.url).filter(Boolean),
    competitorMentions: Array.isArray(competitors) ? competitors : [],
    competitors: (Array.isArray(competitors) ? competitors : []).filter((c) => c && c.mentioned).map((c) => c.name || c.domain),
  };
}

function inRange(date, r) {
  return !!date && date >= r.start && date <= r.end;
}

function periodStats(answers) {
  const mentioned = answers.filter((a) => a.mentioned);
  const positions = mentioned.map((a) => a.position).filter((p) => p != null);
  return {
    answers: answers.length,
    mentions: mentioned.length,
    linkedCount: answers.filter((a) => a.linked).length,
    promptsCount: new Set(answers.map((a) => a.promptId)).size,
    avgPosition: positions.length ? Math.round((positions.reduce((x, y) => x + y, 0) / positions.length) * 10) / 10 : null,
    visibilityScore: averageVisibility(answers.map((a) => a.visibilityScore)),
  };
}

/** The latest answer per prompt in a list (newest first by date, then id). Pure. */
function latestPerPrompt(answers) {
  const by = new Map();
  for (const a of answers) {
    const cur = by.get(a.promptId);
    if (!cur || a.date > cur.date || (a.date === cur.date && Number(a.answerId) > Number(cur.answerId))) by.set(a.promptId, a);
  }
  return [...by.values()];
}

/**
 * The AI Search Results answer. Pure.
 * @param {{ answers: object[], prompts: object[], rung: string, range: object, feed: object }} input
 *   answers: arion.seo_ai_answer rows (joined to prompt_text) in the current and prior periods
 *   prompts: the site's active arion.seo_prompt rows
 */
export function buildAiSearch({ answers = [], prompts = [], rung, range, feed = null }) {
  const views = answers.map(answerView);
  const engines = AI_ENGINES.map((e) => {
    const mine = views.filter((a) => a.engine === e.key);
    const cur = mine.filter((a) => inRange(a.date, range.current));
    const pri = mine.filter((a) => inRange(a.date, range.prior));
    const current = periodStats(cur);
    const prior = periodStats(pri);
    const gate = aiEngineGate(rung, e.key);
    const lastCheckedFor = mine.reduce((m, a) => (a.date && (!m || a.date > m) ? a.date : m), null);
    return {
      engineId: e.key,
      baseName: PAGE_ENGINE_KEY[e.key],
      label: e.label,
      region: null,
      lang: null,
      unlocked: gate === 'available',
      tierRequired: e.minRung,
      checked: !!lastCheckedFor,
      lastCheckedFor,
      current,
      prior,
      delta: {
        mentions: current.answers || prior.answers ? current.mentions - prior.mentions : null,
        visibilityScore: current.visibilityScore != null && prior.visibilityScore != null
          ? Math.round((current.visibilityScore - prior.visibilityScore) * 10) / 10 : null,
        avgPosition: current.avgPosition != null && prior.avgPosition != null
          ? Math.round((prior.avgPosition - current.avgPosition) * 10) / 10 : null,
      },
      recentPrompts: latestPerPrompt(cur).sort((a, b) => (b.mentioned ? 1 : 0) - (a.mentioned ? 1 : 0) || b.date.localeCompare(a.date)),
    };
  });

  const currentViews = views.filter((a) => inRange(a.date, range.current));
  const sources = new Map();
  const comps = new Map();
  for (const a of currentViews) {
    const label = AI_ENGINES.find((e) => e.key === a.engine)?.label || a.engine;
    for (const c of a.citations) {
      const k = String(c.url).toLowerCase().replace(/\/+$/, '');
      const s = sources.get(k) || { url: c.url, citationCount: 0, engines: new Set() };
      s.citationCount += 1;
      s.engines.add(label);
      sources.set(k, s);
    }
    for (const c of a.competitorMentions) {
      if (!c || !(c.mentioned || c.cited)) continue;
      const name = c.name || c.domain;
      const x = comps.get(name) || { competitor: name, domain: c.domain || null, count: 0, cited: 0, engines: new Set() };
      if (c.mentioned) x.count += 1;
      if (c.cited) x.cited += 1;
      x.engines.add(label);
      comps.set(name, x);
    }
  }
  const checkedEngines = engines.filter((e) => e.current.visibilityScore != null);
  const checked = views.length > 0;
  const mentionedPrompts = new Set(currentViews.filter((a) => a.mentioned).map((a) => `${a.engine}:${a.promptId}`));
  return {
    connected: true,
    source: 'ours',
    tier: rung,
    tierGated: false,
    checked,
    noCheckYet: checked ? null : NO_CHECK_YET,
    range,
    feed,
    formula: { label: VISIBILITY_LABEL, version: VISIBILITY_FORMULA.version, words: [...VISIBILITY_FORMULA_WORDS] },
    engines,
    aggregate: {
      totalMentions: currentViews.filter((a) => a.mentioned).length,
      uniquePromptsMentioned: mentionedPrompts.size,
      totalPromptsTracked: prompts.length,
      visibilityScore: checkedEngines.length ? averageVisibility(checkedEngines.map((e) => e.current.visibilityScore)) : null,
      topSourcePages: [...sources.values()].map((s) => ({ url: s.url, citationCount: s.citationCount, engines: [...s.engines] }))
        .sort((a, b) => b.citationCount - a.citationCount).slice(0, 25),
      competitorMentions: [...comps.values()].map((c) => ({ competitor: c.competitor, domain: c.domain, count: c.count, cited: c.cited, engines: [...c.engines] }))
        .sort((a, b) => b.count - a.count || b.cited - a.cited).slice(0, 25),
    },
  };
}

/**
 * The AI Prompts answer: each prompt, and on each engine the add-on includes,
 * its latest check (or null: "No check yet") and the day it is next due. Pure.
 * @param {{ prompts: object[], latest: object[], rung: string, cap: number, today: string, feed: object }} input
 *   latest: the newest arion.seo_ai_answer row per (prompt, engine)
 */
export function buildAiPrompts({ prompts = [], latest = [], rung, cap, today, feed = null }) {
  const engines = runnerEnginesFor(rung).map((key) => ({ key, label: AI_ENGINES.find((e) => e.key === key)?.label || key }));
  const views = latest.map(answerView);
  const days = aiCadenceDays(rung, 'tier');
  // A due day is only said while checks can run: with the data feed account
  // not set up or the site's switch off, nothing is due (no rolling date).
  const running = !feed || (feed.configured === true && feed.switchOn === true);
  return {
    source: 'ours',
    tier: rung,
    cap,
    engines,
    cadenceDays: days,
    checked: views.length > 0,
    feed,
    prompts: prompts.map((p) => {
      const perEngine = {};
      const ownEngines = runnerEnginesFor(rung, p.engines);
      const pDays = aiCadenceDays(rung, p.cadence);
      for (const e of engines) {
        if (!ownEngines.includes(e.key)) { perEngine[e.key] = null; continue; }
        const v = views.find((a) => a.promptId === String(p.seo_prompt_id) && a.engine === e.key) || null;
        perEngine[e.key] = {
          checked: !!v,
          lastCheckedFor: v ? v.date : null,
          nextDue: running ? nextDueDay(v ? v.date : null, today, pDays) : null,
          shown: v ? v.shown : null,
          mentioned: v ? v.mentioned : null,
          position: v ? v.position : null,
          linked: v ? v.linked : null,
          visibilityScore: v ? v.visibilityScore : null,
        };
      }
      return {
        promptId: String(p.seo_prompt_id),
        prompt: p.prompt_text,
        cadence: p.cadence,
        source: p.source,
        createdAt: p.created_at ? new Date(p.created_at).toISOString() : null,
        engines: perEngine,
      };
    }),
  };
}
