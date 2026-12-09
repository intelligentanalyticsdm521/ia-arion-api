// lib/contentAgent/publicWords.js - the words a draft actually PUBLISHES, and the
// checks that read exactly those (8 Dec 2026, Brandon: "you wrote this so the
// fact that it's flagged by you/IDA is a problem" and "I re-worded it and it
// wouldn't take the fix").
//
// A social post publishes its per-network captions (and a reel's on-screen
// words), never body_markdown, which is only the writer's working text. Before
// this, the guardrails read body_markdown too, so a word in text nobody ever
// sees ("worst") held a post whose captions were clean, and the owner's fix to
// the captions could not clear it.
//
// Three jobs, all pure except rewriteWording (one metered model call):
//   publicParts       the separate public texts of a draft, each with a plain label
//   checkParts        the guardrail library on each part -> hits that say WHERE
//   rewriteWording    the writer fixes its own wording hits (one targeted rewrite)

import { checkContent, guardrailContext, heldSentence, onlyWording, isWordingHit } from '../team/guardrails.js';
import { runChecks } from '../jobChecks.js';
import { checkEscalation, ESCALATE } from './guardrails.js';
import { findPlaceholders } from './placeholders.js';

export const CHANNELS = Object.freeze(['facebook', 'instagram', 'linkedin']);
const CHANNEL_LABEL = Object.freeze({ facebook: 'Facebook caption', instagram: 'Instagram caption', linkedin: 'LinkedIn caption' });

/** Marker written into review_note when the owner approved held wording as it stands. */
export const WORDING_OVERRIDE_NOTE = 'Owner approved the wording as written.';

const isSocial = (t) => t === 'social_post' || t === 'social_carousel' || t === 'social_reel';
const str = (v) => (v == null ? '' : String(v));

/**
 * The public texts of a draft, one part each: { where, field, content: { title, meta, body } }.
 *  - blog: the article (title, summary, body or the owner's edited HTML text)
 *  - social: each network's caption; a reel's screens; the body text only when a
 *    network has no caption of its own (it is then what that network gets)
 * @param {object} p { contentType, title, meta, body, articleBody, captions, screens }
 *        articleBody: the blog's final text (already plain), else body is used
 */
export function publicParts({ contentType, title = '', meta = '', body = '', articleBody = null, captions = null, screens = null }) {
  if (!isSocial(contentType)) {
    return [{ where: 'the post', field: 'body', content: { title: str(title), meta: str(meta), body: str(articleBody ?? body) } }];
  }
  const parts = [];
  const caps = captions && typeof captions === 'object' ? captions : {};
  for (const ch of CHANNELS) {
    const text = str(caps[ch]).trim();
    if (text) parts.push({ where: `the ${CHANNEL_LABEL[ch]}`, field: `caption_${ch}`, content: { title: '', meta: '', body: text } });
  }
  const list = Array.isArray(screens) ? screens.map(str).filter((s) => s.trim()) : [];
  list.forEach((s, i) => parts.push({ where: `screen ${i + 1} of the reel`, field: `screen_${i}`, content: { title: '', meta: '', body: s } }));
  const missing = CHANNELS.some((ch) => !str(caps[ch]).trim());
  const text = str(body).trim();
  if (text && (missing || (!parts.length))) parts.push({ where: 'the post text', field: 'body_markdown', content: { title: '', meta: '', body: text } });
  return parts;
}

/** Plain sentence for hits in one part. PURE. */
export function partWords(where, hits) {
  const list = (hits || []).map((h) => h.words).filter(Boolean);
  if (!list.length) return null;
  const first = list.map((w) => w.replace(/^This /, 'it ')).join(' ');
  const flagged = (hits || []).map((h) => h.flagged).filter(Boolean);
  const fix = (hits || []).every(isWordingHit)
    ? ` Change ${flagged.length ? (flagged.length === 1 ? 'that word' : 'those words') : 'it'} in ${where}, or approve it as it is.`
    : '';
  return `Held before it went out: in ${where}, ${first}${fix}`;
}

/**
 * Run the guardrail library on each part. PURE (the context comes from the Brief).
 * @returns {{ ok, hits: Array<{ rule, words, evidence, kind, where, field, flagged? }>, held: string|null }}
 */
export function checkParts(parts, brief, extra = {}) {
  const ctx = guardrailContext(brief, { audience: 'public', ...extra });
  const hits = [];
  const sentences = [];
  for (const part of parts || []) {
    const r = checkContent(part.content, ctx);
    if (r.ok) continue;
    for (const h of r.hits) hits.push({ ...h, where: part.where, field: part.field });
    sentences.push(partWords(part.where, r.hits));
  }
  return { ok: hits.length === 0, hits, held: sentences.length ? sentences.join(' ') : null };
}

/** The stored flags for hits that still hold a draft: the rule, the plain sentence naming the caption, the words. */
export function flagsOfHits(hits) {
  const byWhere = new Map();
  for (const h of hits || []) byWhere.set(h.where, [...(byWhere.get(h.where) || []), h]);
  const out = [];
  for (const [where, list] of byWhere) {
    const detail = partWords(where, list);
    for (const h of list) out.push({ rule: `guardrail:${h.rule}`, detail, evidence: h.evidence, kind: h.kind || 'factual', where, field: h.field });
  }
  return out;
}

export { onlyWording, isWordingHit, heldSentence };

/* ── the writer fixes its own mistakes before saving ────────────────────── */

/**
 * Named checks a rewrite can fix (reword or drop the sentence). An invented fact or proof (research, a named institution, what the
 * business did, a made-up number or testimonial) is fixed the same way: it becomes plain general advice that names no one, or the
 * sentence goes (9 Dec 2026, Codex r8: a fresh draft was held for claims the writer itself made). Customer details are never
 * rewritten: only a person knows who they are.
 */
export const FIXABLE_CHECKS = Object.freeze(['placeholder', 'no_price', 'offers_from_brief_only', 'no_competitor_names', 'no_ranking_promise', 'no_invented_proof']);

const RULE_PLAIN = Object.freeze({
  'check:placeholder': 'still has a placeholder in square brackets where words were never written (take it out, or write the real words)',
  'guardrail:no_negative_wording': 'uses negative wording (an insult, a scare word, running someone down or swearing)',
  'guardrail:on_brand': 'uses a word the business never uses, names a competitor or a service it does not mention, shouts or piles up exclamation marks',
  'guardrail:no_forbidden_claims': 'makes a claim that is not allowed: an offer, discount or free item that is not in the allowed offers, a price, a guarantee or a promised place on Google',
  'check:no_price': 'puts a price in writing (prices come only from the price list)',
  'check:offers_from_brief_only': 'mentions an offer, discount or free item that is not in the allowed offers (even to say none is needed)',
  'check:no_competitor_names': 'names a competitor',
  'check:no_ranking_promise': 'promises a place on Google',
  'check:no_invented_proof': 'states a fact the business cannot back: its own practice ("we moved customers to ..."), a service, a step ("we wrap the trunks") or a result that is not in its details, or research or a named university or agency with no source given',
  regulated_advice: 'reads as legal, medical, tax or investment advice',
  claims_unshipped_feature: 'promises something that is not in production yet',
});

/**
 * What the owner does about each kind of hold, one instruction per flag (Codex 9 Dec 2026 r2: the hold said both "remove the
 * named institution" and "add proof"). Said as the last sentence of the flag, so every screen that shows it shows the same line.
 * The writer's own rewrite is told its way by REWRITE_SYSTEM, not by this.
 */
const RULE_FIX = Object.freeze({
  'check:no_invented_proof': 'Remove the claim, or name your source',
});

/** What the writer's rewrite does for a claim it cannot source (told to the model only, never shown to the owner). */
const REWRITE_HINT = Object.freeze({
  'check:no_invented_proof': 'Write it as general advice that names no institution and makes no claim about what the business did or does: no service, step or result it has not listed (no "we" doing it); if it cannot be advice, drop it',
});

const REWRITE_SYSTEM = [
  'You fix single sentences in business writing. You change only the sentences you are given.',
  'Keep the meaning and the voice. Remove the problem named for each sentence: reword it, or if it cannot be kept without the problem, return an empty string to drop it.',
  'Never add claims, prices, offers, names, sources or proof. A research or expert claim with no source becomes plain general advice with no institution named; a claim about what the business did becomes advice ("a good rule is ..."). Keep any markdown marks (## and so on) that the sentence had. Return JSON only.',
].join('\n');

/** The fields a draft publishes, each with a plain label. PURE. */
export function fieldTexts(draft, contentType) {
  if (!isSocial(contentType)) {
    return [
      { field: 'title', where: 'the title', text: str(draft.title) },
      { field: 'meta_description', where: 'the summary', text: str(draft.meta_description) },
      { field: 'body_markdown', where: 'the post', text: str(draft.body_markdown) },
    ].filter((f) => f.text.trim());
  }
  return publicParts({
    contentType, body: draft.body_markdown, screens: draft.screens,
    captions: Object.fromEntries(CHANNELS.map((ch) => [ch, draft[`caption_${ch}`]])),
  }).map((p) => ({ field: p.field, where: p.where, text: p.content.body }));
}

function getField(draft, field) {
  if (field.startsWith('screen_')) return str(draft.screens?.[Number(field.slice(7))]);
  return str(draft[field]);
}
function setField(draft, field, value) {
  if (field.startsWith('screen_')) {
    const screens = Array.isArray(draft.screens) ? [...draft.screens] : [];
    screens[Number(field.slice(7))] = value;
    return { ...draft, screens };
  }
  return { ...draft, [field]: value };
}

/**
 * The sentence (or heading line) of `text` that holds `matched`: { start, end, sentence } or null. `atIndex`, when the
 * check says where it found the words, picks THAT occurrence (8 Dec 2026: a hold named the first "discount", a negated
 * one, while the hit was a later heading). PURE.
 */
export function sentenceOf(text, matched, atIndex = null) {
  const t = str(text);
  const m = str(matched).trim();
  if (!m) return null;
  const exact = Number.isInteger(atIndex) && t.slice(atIndex, atIndex + m.length).toLowerCase() === m.toLowerCase();
  const at = exact ? atIndex : t.toLowerCase().indexOf(m.toLowerCase());
  if (at < 0) return null;
  let start = 0;
  for (let i = at - 1; i >= 0; i -= 1) { if ('.!?\n'.includes(t[i])) { start = i + 1; break; } }
  let end = t.length;
  for (let i = at + m.length; i < t.length; i += 1) { if ('.!?\n'.includes(t[i])) { end = t[i] === '\n' ? i : i + 1; break; } }
  while (start < end && /\s/.test(t[start])) start += 1;
  return { start, end, sentence: t.slice(start, end) };
}

/**
 * Every problem in a draft's published words, with the sentence it sits in.
 * The platform guardrails (wording, never-say, claims), the job's named checks
 * and (when escalationCtx is given) the escalation rules a writer can fix. PURE.
 * @returns {Array<{ rule, field, where, matched, sentence, words, kind, fixable }>}
 */
export function findProblems(draft, { contentType, brief = null, checkNames = [], checkCtx = {}, escalationCtx = null }) {
  const out = [];
  const ctx = brief ? guardrailContext(brief, { audience: 'public' }) : null;
  const seen = new Set();
  const add = (f, p, found = null) => {
    // The sentence the sweep found (read on the text with the earlier hits masked, the same length) is the one named:
    // read again from the matched words alone, a second sentence with the same phrase ("a free spring yard check" in the
    // offer and again in the ask, Codex r7 9 Dec 2026) resolved to the first, was taken for a repeat and was never held or rewritten.
    const loc = found ? { start: found.start, end: found.end, sentence: f.text.slice(found.start, found.end) } : sentenceOf(f.text, p.matched, p.at);
    const key = `${f.field}|${loc ? loc.start : p.rule}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ field: f.field, where: f.where, ...p, sentence: loc?.sentence || null, fixable: !!(p.fixable && loc) });
  };
  // Each check reports its FIRST hit; a sentence found is masked and the text read again, so every
  // flagged sentence is found in one pass (and one rewrite fixes them all).
  const sweep = (text, run, each) => {
    let t = text;
    for (let i = 0; i < 8; i += 1) {
      const hits = run(t);
      let progressed = false;
      for (const h of hits) {
        const loc = h.matched ? sentenceOf(t, h.matched, h.at) : null;
        each(h, loc);
        if (loc) { t = `${t.slice(0, loc.start)}${' '.repeat(loc.end - loc.start)}${t.slice(loc.end)}`; progressed = true; }
      }
      if (!progressed) break;
    }
  };
  for (const f of fieldTexts(draft, contentType)) {
    if (ctx) {
      sweep(f.text, (t) => checkContent({ body: t }, ctx).hits.map((h) => ({ ...h, matched: h.flagged || null })),
        (h, loc) => add(f, { rule: `guardrail:${h.rule}`, matched: h.matched, at: h.at, words: h.words, kind: h.kind, fixable: h.fixable }, loc));
    }
    if (checkNames.length) {
      sweep(f.text, (t) => runChecks(t, checkNames, checkCtx).fired.map((h) => ({ ...h, matched: h.matched || null })),
        (h, loc) => add(f, { rule: `check:${h.check}`, matched: h.matched, words: h.words, kind: 'factual', fixable: FIXABLE_CHECKS.includes(h.check) || h.fixable === true }, loc));
    }
    // A bracketed placeholder is never published words (agent output r3, 9 Dec 2026: "[Your answers go here]" in a preview).
    for (const ph of findPlaceholders(f.text)) {
      add(f, { rule: 'check:placeholder', matched: ph.text, at: ph.index, words: 'It has a placeholder in square brackets where words were never written.', kind: 'factual', fixable: true });
    }
    const esc = escalationCtx ? checkEscalation(f.text, escalationCtx) : { flags: [] };
    for (const h of esc.flags) {
      if (h.rule === ESCALATE.LEGAL_MEDICAL_FINANCIAL) add(f, { rule: 'regulated_advice', matched: h.matched || null, words: h.detail, kind: 'factual', fixable: true });
      else if (h.rule === ESCALATE.UNSHIPPED_FEATURE) add(f, { rule: 'claims_unshipped_feature', matched: h.matched || null, words: h.detail, kind: 'factual', fixable: true });
    }
  }
  return out;
}

/** The hold sentence for problems that remain: which sentence, which rule, in plain words. PURE. */
export function problemWords(problems) {
  const list = (problems || []).map((p) => {
    const why = RULE_PLAIN[p.rule] ? `it ${RULE_PLAIN[p.rule]}` : p.words;
    return `In ${p.where}${p.sentence ? `, "${p.sentence.trim().slice(0, 240)}"` : ''}: ${why}.${RULE_FIX[p.rule] ? ` ${RULE_FIX[p.rule]}.` : ''}`;
  });
  return list.length ? `Held before it went out. ${list.join(' ')}` : null;
}

/** The stored flags for problems that still hold a draft. PURE. */
export function problemFlags(problems) {
  const detailBy = new Map();
  for (const p of problems || []) detailBy.set(p.field, [...(detailBy.get(p.field) || []), p]);
  return (problems || []).map((p) => ({
    rule: p.rule, detail: problemWords([p]), evidence: p.matched || p.sentence || null, kind: p.kind || 'factual', where: p.where, field: p.field,
  }));
}

/**
 * The writer's own check on a fresh draft: the same checks Approve runs, BEFORE the
 * draft is saved. What a rewrite can fix (negative wording, never-say words, an offer
 * that is not allowed, a price, a competitor name, a promised rank, advice or an
 * unshipped promise) gets ONE targeted rewrite of just the flagged sentences, with the
 * rule named for each; then everything is checked again. Whatever still fails (and
 * every proof or customer-detail hit) is returned as `remaining` for the caller to hold.
 *
 * @param {object} draft
 * @param {object} p { contentType, brief, checkNames, checkCtx, escalationCtx, callModel }
 * @returns {Promise<{ draft, remaining, rewrote, failed }>}
 */
export const FIX_ROUNDS = 3;

export async function fixDraft(draft, { contentType, brief = null, checkNames = [], checkCtx = {}, escalationCtx = {}, callModel }) {
  const find = (d) => findProblems(d, { contentType, brief, checkNames, checkCtx, escalationCtx });
  let problems = find(draft);
  if (!problems.some((p) => p.fixable) || typeof callModel !== 'function') return { draft, remaining: problems, rewrote: [], dropped: [], failed: false };

  // The rewrite loop (9 Dec 2026, Codex r8: the writer made research and business-practice claims it cannot source and a
  // free offer, and a single rewrite that came back with another claim left the draft held for the writer's own words).
  // Up to FIX_ROUNDS rewrites, each on only what still fails; then any fixable sentence the model could not put right is taken
  // out, so a fresh draft is never held for words the writer itself can remove.
  let next = draft;
  const rewrote = [];
  let failed = false;
  for (let round = 0; round < FIX_ROUNDS; round += 1) {
    const fixable = problems.filter((p) => p.fixable);
    if (!fixable.length) break;
    const r = await rewriteRound(next, fixable, { checkCtx, callModel });
    if (r.failed) { failed = true; break; }
    next = r.draft;
    rewrote.push(...r.rewrote);
    const after = find(next);
    const progressed = JSON.stringify(after.map((p) => [p.field, p.sentence])) !== JSON.stringify(problems.map((p) => [p.field, p.sentence]));
    problems = after;
    if (!progressed) break;
  }
  const dropped = [];
  const left = problems.filter((p) => p.fixable);
  if (left.length) {
    const d = dropSentences(next, left);
    next = d.draft;
    dropped.push(...d.dropped);
    problems = find(next);
  }
  return { draft: next, remaining: problems, rewrote: [...new Set(rewrote)], dropped: [...new Set(dropped)], failed };
}

/** One targeted rewrite of the flagged sentences. -> { draft, rewrote, failed } */
async function rewriteRound(draft, fixable, { checkCtx, callModel }) {
  const items = fixable.map((p, i) => ({ id: i + 1, ...p }));
  const allowed = (checkCtx.approvedOffers || []).filter(Boolean);
  const lines = [
    'Rewrite ONLY the sentences below. For each, remove the problem named and keep everything else as it is.',
    allowed.length ? `ALLOWED OFFERS (the only offers a sentence may mention): ${allowed.join(' | ')}` : 'ALLOWED OFFERS: none. Do not mention any discount, deal or free item, not even to say none is needed.',
    '',
  ];
  for (const it of items) {
    lines.push(`SENTENCE ${it.id}`, `PROBLEM: it ${RULE_PLAIN[it.rule] || it.words}${REWRITE_HINT[it.rule] ? `. ${REWRITE_HINT[it.rule]}` : ''}${it.matched ? ` (the words: "${it.matched}")` : ''}`, `TEXT: ${it.sentence}`, '');
  }
  lines.push('Return {"items":[{"id":1,"text":"the rewritten sentence, or an empty string to drop it"}, ...]} with every id.');
  const schema = {
    type: 'object',
    properties: { items: { type: 'array', items: { type: 'object', properties: { id: { type: 'integer' }, text: { type: 'string' } }, required: ['id', 'text'], additionalProperties: false } } },
    required: ['items'], additionalProperties: false,
  };
  let answer = null;
  try {
    const text = await callModel({ systemPrefix: REWRITE_SYSTEM, userTurn: lines.join('\n'), jsonSchema: schema });
    answer = JSON.parse(String(text || '').trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
  } catch (err) {
    if (err?.name === 'CostCeilingExceeded') throw err; // the run's ceiling stops the whole run
    answer = null;
  }
  if (!answer || !Array.isArray(answer.items)) return { draft, rewrote: [], failed: true };

  const byId = new Map(answer.items.map((x) => [Number(x?.id), typeof x?.text === 'string' ? x.text.trim() : null]));
  return applyToSentences(draft, items, (i) => byId.get(i.id));
}

/**
 * Put `valueOf(item)` in place of each flagged sentence (null/same = leave it). Each sentence is found by its OWN words,
 * once each. Found by the matched phrase alone, two sentences with the same phrase ("a free spring yard check" in the
 * offer and again in the ask, Codex r7 9 Dec 2026) both resolved to the first one, and the second was left in the draft.
 * -> { draft, rewrote: [field] }
 */
function applyToSentences(draft, items, valueOf) {
  let next = draft;
  const rewrote = [];
  for (const field of [...new Set(items.map((i) => i.field))]) {
    let text = getField(next, field);
    const used = new Set();
    const mine = [];
    for (const i of items.filter((x) => x.field === field)) {
      let loc = null;
      if (i.sentence) {
        for (let from = 0; ;) {
          const at = text.indexOf(i.sentence, from);
          if (at < 0) break;
          if (!used.has(at)) { loc = { start: at, end: at + i.sentence.length, sentence: i.sentence }; break; }
          from = at + 1;
        }
      }
      if (!loc) { const f = sentenceOf(text, i.matched); if (f && !used.has(f.start)) loc = f; }
      if (loc) { used.add(loc.start); mine.push({ i, loc }); }
    }
    // Last sentence first, so earlier positions stay true.
    mine.sort((a, b) => b.loc.start - a.loc.start);
    for (const { i, loc } of mine) {
      const v = valueOf(i);
      if (v == null || v === loc.sentence) continue;
      const after = `${text.slice(0, loc.start)}${v}${text.slice(loc.end)}`.replace(/[ \t]{2,}/g, ' ');
      if (!after.trim()) continue; // never empty a whole field
      text = after;
      rewrote.push(field);
    }
    next = setField(next, field, text);
  }
  return { draft: next, rewrote };
}

/** Take each flagged sentence out (the last resort when a rewrite did not fix it). -> { draft, dropped: [field] } */
function dropSentences(draft, items) {
  const r = applyToSentences(draft, items, () => '');
  return { draft: r.draft, dropped: r.rewrote };
}

export default { CHANNELS, WORDING_OVERRIDE_NOTE, FIXABLE_CHECKS, publicParts, partWords, checkParts, flagsOfHits, fieldTexts, sentenceOf, findProblems, problemWords, problemFlags, fixDraft, FIX_ROUNDS };
