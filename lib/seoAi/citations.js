// lib/seoAi/citations.js — the answer and citation parser (scope sections 3
// and 5.5: "records cited URLs"). Pure: one data feed result in, the answer
// text and its sources out. No database, no network.
//
// THE SHAPES (DataForSEO's public documentation, read 16 Oct 2026; the test
// fixtures are written from it):
//
//   Google AI Overviews: an ordinary Google results page
//     (/v3/serp/google/organic/task_get/advanced) whose result.items may hold
//     one element of type 'ai_overview': { markdown, items: [{ type:
//     'ai_overview_element', title, text, markdown, references: [...] }],
//     references: [{ type: 'ai_overview_reference', source, domain, url,
//     title, text }] }. An AI Overview can also sit inside the knowledge
//     panel as 'knowledge_graph_ai_overview_item' (same fields), which is read
//     too. A page with neither had no AI Overview.
//     WHETHER THE PLAIN PULL CARRIES IT: it does only when Google served the
//     AI Overview with the page (the provider's cache). Google often loads it
//     a moment later; the provider fetches that only when the task is sent
//     with load_async_ai_overview: true, which the provider prices at $0.002
//     more and refunds when no AI Overview is found. Our runner sends it.
//   Google AI Mode: /v3/serp/google/ai_mode/task_get/advanced, result.items
//     holds one 'ai_overview' element of the same shape.
//   ChatGPT, Gemini and Claude: /v3/ai_optimization/{chat_gpt|gemini|claude}
//     /llm_responses/live, result.items: [{ type: 'message', sections: [{
//     type: 'text', text, annotations: [{ title, url, direct_url?, ... }] }] }].
//     annotations are the sources; they are null unless web_search is on
//     (our runner always turns it on) and may be empty. Gemini's url is a
//     redirect and direct_url is the page, so direct_url wins.
//
// Markdown links written inside the answer text ([words](https://...)) count
// as sources too.

import { bareHost } from './mentions.js';

const MAX_TEXT = 60000;
const MAX_CITATIONS = 50;

function cleanUrl(u) {
  const s = String(u || '').trim();
  if (!/^https?:\/\//i.test(s)) return null;
  return s.slice(0, 1000);
}

function urlKey(u) {
  return String(u).toLowerCase().replace(/#.*$/, '').replace(/\/+$/, '');
}

function pushCitation(list, seen, { url, title = null, source = null }) {
  const u = cleanUrl(url);
  if (!u) return;
  const k = urlKey(u);
  if (seen.has(k) || list.length >= MAX_CITATIONS) return;
  seen.add(k);
  list.push({ url: u, domain: bareHost(u), title: title ? String(title).slice(0, 300) : null, source: source ? String(source).slice(0, 120) : null });
}

/** Markdown links in a text, as [{ url, title }]. Pure. */
export function markdownLinks(text) {
  const out = [];
  const re = /\[([^\]]{0,300})\]\((https?:\/\/[^)\s]+)\)/g;
  let m;
  while ((m = re.exec(String(text || ''))) !== null) out.push({ title: m[1] || null, url: m[2] });
  return out;
}

const AI_OVERVIEW_TYPES = new Set(['ai_overview', 'knowledge_graph_ai_overview_item']);

/** The first AI Overview element on a results page (top level, else inside the knowledge panel). Pure. */
export function findAiOverview(result) {
  const items = Array.isArray(result?.items) ? result.items : [];
  const top = items.find((it) => it && it.type === 'ai_overview');
  if (top) return top;
  for (const it of items) {
    if (it && it.type === 'knowledge_graph' && Array.isArray(it.items)) {
      const inner = it.items.find((x) => x && AI_OVERVIEW_TYPES.has(x.type));
      if (inner) return inner;
    }
  }
  return null;
}

/**
 * One AI Overview element -> { text, citations }. Pure.
 * text is the element's markdown, else its parts' markdown or text joined.
 */
export function parseAiOverviewElement(el) {
  if (!el || typeof el !== 'object') return { text: null, citations: [] };
  const parts = Array.isArray(el.items) ? el.items : [];
  let text = typeof el.markdown === 'string' && el.markdown.trim() ? el.markdown : null;
  if (!text) {
    const joined = parts.map((p) => (typeof p?.markdown === 'string' && p.markdown.trim() ? p.markdown
      : [p?.title, p?.text].filter((x) => typeof x === 'string' && x.trim()).join('\n'))).filter(Boolean).join('\n\n');
    text = joined || null;
  }
  const citations = [];
  const seen = new Set();
  for (const r of Array.isArray(el.references) ? el.references : []) pushCitation(citations, seen, { url: r?.url, title: r?.title, source: r?.source || r?.domain });
  for (const p of parts) {
    for (const r of Array.isArray(p?.references) ? p.references : []) pushCitation(citations, seen, { url: r?.url, title: r?.title, source: r?.source || r?.domain });
    for (const l of Array.isArray(p?.links) ? p.links : []) pushCitation(citations, seen, { url: l?.url, title: l?.title, source: l?.domain });
  }
  for (const l of markdownLinks(text)) pushCitation(citations, seen, l);
  return { text: text ? text.slice(0, MAX_TEXT) : null, citations };
}

/**
 * An AI chat result (ChatGPT, Gemini, Claude) -> { text, citations }. Pure.
 */
export function parseLlmResult(result) {
  const items = Array.isArray(result?.items) ? result.items : [];
  const texts = [];
  const citations = [];
  const seen = new Set();
  for (const it of items) {
    if (!it || it.type !== 'message') continue;
    for (const s of Array.isArray(it.sections) ? it.sections : []) {
      if (s && typeof s.text === 'string' && s.text.trim()) texts.push(s.text);
      for (const a of Array.isArray(s?.annotations) ? s.annotations : []) {
        pushCitation(citations, seen, { url: a?.direct_url || a?.url, title: a?.title, source: null });
      }
    }
  }
  const text = texts.join('\n\n') || null;
  for (const l of markdownLinks(text)) pushCitation(citations, seen, l);
  return { text: text ? text.slice(0, MAX_TEXT) : null, citations };
}

/**
 * Any engine's result -> { shown, text, citations }. Pure.
 * shown is false when the engine gave no answer for the prompt (a Google page
 * with no AI Overview, an empty chat answer).
 */
export function parseAnswer(engine, result) {
  if (engine === 'google_ai_overview' || engine === 'google_ai_mode') {
    const el = findAiOverview(result);
    if (!el) return { shown: false, text: null, citations: [] };
    const p = parseAiOverviewElement(el);
    return { shown: !!(p.text || p.citations.length), ...p };
  }
  const p = parseLlmResult(result);
  return { shown: !!p.text, ...p };
}

/** Is `host` the `domain` or one of its subdomains? Pure. */
export function sameSite(host, domain) {
  const h = bareHost(host);
  const d = bareHost(domain);
  if (!h || !d) return false;
  return h === d || h.endsWith(`.${d}`);
}

/** Do any of the sources belong to one of `domains`? Pure. */
export function citesAny(citations, domains) {
  const ds = (Array.isArray(domains) ? domains : []).map(bareHost).filter(Boolean);
  return (Array.isArray(citations) ? citations : []).some((c) => ds.some((d) => sameSite(c?.domain || c?.url, d)));
}
