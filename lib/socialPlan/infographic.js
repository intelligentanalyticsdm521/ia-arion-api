// lib/socialPlan/infographic.js - the infographic social post, ARION's half (Brandon 7 Dec 2026: "A simple
// background picture with like 1-2 sentence that have like a fun design or that switch the sentences. I don't need
// fancy slides... either a actual graph or a background picture."; approved mockup reviews/ia-infographics).
//
// ONE frame (4:5), a background PICTURE or a REAL CHART, one or two short bold sentences, a small logo, about 8
// seconds, made to loop: an MP4 and a still PNG. Canvas Studio (the Portal: design/samples/infographicPages.ts, in
// the one generator tldrTemplates.ts) draws and encodes; this file is the other half, all CODE, never a model:
//   - the post style a business gets (styleOf: its own setting, else its plan's words, else INFOGRAPHIC; the
//     20 Nov TLDR set stays reachable: a business whose style is "tldr", or a row that names a TLDR template),
//   - what IDA is asked to write (infoPromptLines: one or two sentences, the key words, what the picture shows,
//     and a chart ONLY from a number that is in what IDA was given, with its source),
//   - which of the four looks the post gets and what is kept of what IDA wrote (resolveInfo): a chart needs a
//     real number AND its source AND the number must stand in the material IDA was given (the plan row, the
//     owner's words, the plan, the business's facts). A number IDA brought from nowhere is never drawn: the post
//     gets a picture instead. Never invents a number.
// The limits mirror the Portal's tldrParts.ts INFO_LIMITS; test/infographic-social.test.mjs reads that file when
// the Portal checkout is beside this one.
//
// Pure: no database, no clock, no model, no network.

import { cutWords, wordCount } from './tldr.js';

/** What a plan row is given when its post is an infographic (the look is chosen after IDA has written). */
export const INFO_FAMILY = 'ia-info';
// ia-info-design (10 Dec 2026, IDA voice phase 2; Brandon: "sleek modern designs, infographic style", then after IA's
// own visual round: "I don't really want to get pigeon holed into a style"): five whole designs (dark tech grid, light
// editorial, bold poster, full photo with overlay, light infographic), each a different layout family, light or dark,
// colour use and mood, with a picture, the points as a diagram, or words only. Drawn by the Portal's templates
// (design/samples/infographicPages.ts designPages) for the IDA voice calibration's two look questions.
// NOT offered to the writer yet (infoPromptLines does not name it): that waits for Brandon's approval of the designs.
export const INFO_IDS = Object.freeze(['ia-info-photo-swap', 'ia-info-photo-marker', 'ia-info-chart-ring', 'ia-info-chart-bars', 'ia-info-design']);
export const PHOTO_LOOKS = Object.freeze(['ia-info-photo-swap', 'ia-info-photo-marker', 'ia-info-design']);
/** The five designs of ia-info-design (LUMEN calibration.DESIGN_STYLES) and its picture parts. */
export const INFO_DESIGNS = Object.freeze(['tech', 'editorial', 'poster', 'overlay', 'stats']);
export const INFO_VISUALS = Object.freeze(['photo', 'diagram', 'type']);
export const isInfoId = (v) => INFO_IDS.includes(String(v || ''));
export const isInfoFamily = (v) => v === INFO_FAMILY || isInfoId(v);

/** Hard word limits (the Portal's INFO_LIMITS). Over the limit = cut at a word boundary. */
export const INFO_LIMITS = Object.freeze({ tag: 3, sentence: 12, line: 12, mark: 3, caption: 12, headline: 8, label: 6, source: 16, minBars: 2, maxBars: 4 });
export const INFO_SECONDS = 8;
/** How long IDA is ASKED to keep a sentence. INFO_LIMITS.sentence is what still fits the frame whole. */
export const SENTENCE_ASK = 9;

/** The post styles a business can have. */
export const STYLES = Object.freeze(['infographic', 'tldr']);
export const DEFAULT_STYLE = 'infographic';
/** The line a business's Social plan carries for this style (IDA reads the plan; the owner sees it on Social Hub > Plan). */
export const STYLE_PLAYBOOK_LINE = 'Social posts are infographics: a background picture or a real chart with 1-2 short sentences, 5-10 s motion; no carousels or slide decks.';
/** What the style is, in plain words (Social Hub > Plan, the post style line). */
export const STYLE_WORDS = Object.freeze({
  infographic: 'Infographics: one picture or one real chart with one or two short sentences, about 8 seconds of motion. No carousels or slide decks.',
  tldr: 'The TLDR set: carousels, step-by-step reels, checklists and count-up cards.',
});

const str = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const arr = (v) => (Array.isArray(v) ? v : []);
const has = (re, ...texts) => texts.some((t) => re.test(String(t || '')));

/**
 * A business's post style. Its own words in its plan win ("Post style: TLDR", "Social posts are infographics"),
 * then its saved setting, then infographic. PURE.
 * @param {{ setting?: string|null, playbookMd?: string }} p
 * @returns {'infographic'|'tldr'}
 */
export function styleOf({ setting = null, playbookMd = '' } = {}) {
  const own = planStyle(playbookMd);
  if (own) return own;
  const s = String(setting || '').trim().toLowerCase();
  return STYLES.includes(s) ? s : DEFAULT_STYLE;
}

/** The style a business's plan names in so many words, or null. PURE. */
export function planStyle(playbookMd) {
  const md = String(playbookMd || '');
  if (/\bpost style\s*[:=]\s*(?:the\s+)?tl;?dr\b/i.test(md) || /\bsocial posts are (?:tl;?dr|carousels)\b/i.test(md)) return 'tldr';
  if (/\bpost style\s*[:=]\s*infographics?\b/i.test(md) || /\bsocial posts are infographics\b/i.test(md)) return 'infographic';
  return null;
}

/** Where the owner's direction for the month starts inside a row's brief (lib/contentPlan/planner.js DIRECTION_LEAD). */
const DIRECTION_TAIL = /The owner's direction for this month[^]*$/i;
const TLDR_NAMED = /\btl;?dr\b|\bcarousel\b|\bslideshow\b|\bslide deck\b|\bcount[- ]?up\b|\bstat card\b|\bchecklist\b|\bbefore (?:and|&|\/) after\b|\bstep[- ]by[- ]step\b/i;
/** "no carousel", "not a slide deck", "never a checklist", "instead of a carousel": a format the words turn DOWN. */
const TLDR_REFUSED = /\b(?:no|not|never|without|instead of|rather than|nor)(?:\s+(?:a|an|any|the))?\s+(?:tl;?dr|carousels?|slideshows?|slide decks?|count[- ]?ups?|stat cards?|checklists?|before (?:and|&|\/) after|step[- ]by[- ]step)\b/gi;

/**
 * A TLDR template the row names in so many words (the set stays reachable under the infographic style): in its
 * label, or in its brief's own words. The owner's direction for the month (kept at the end of every row's brief) is
 * not the row's words, and a format the words turn down ("no carousel") is not a format asked for. PURE.
 */
export function namesTldr(row) {
  const own = (v) => String(v || '').replace(DIRECTION_TAIL, ' ').replace(TLDR_REFUSED, ' ');
  return TLDR_NAMED.test(own(row?.label)) || TLDR_NAMED.test(own(row?.brief));
}

/* ── What IDA is asked to write ──────────────────────────────────────────── */

/** The prompt lines that ask for the infographic's fields (they go in "tldr_json", one JSON object as a string). PURE. */
export function infoPromptLines({ holiday = false } = {}) {
  const L = INFO_LIMITS;
  return [
    '',
    'INFOGRAPHIC FOR THIS POST. One picture people read in two seconds: a background photo OR a real chart, with one or two short sentences on it.',
    'Canvas Studio draws it and makes it move; you write only the words. It is NOT a carousel, a slide deck or a list.',
    'Put the fields as a JSON STRING in "tldr_json" (the string holds one JSON object):',
    `{"sentences": ["...", "..."] (ONE or TWO short sentences, ${SENTENCE_ASK} words or fewer each, plain and bold; two that play off each other is best: a claim, then the answer),`,
    ` "mark": "the one or two key words of the LAST sentence, copied exactly from it",`,
    ' "picture": "what the background photo shows, in one plain sentence: a real-looking scene from this business\'s world. No words, signs, logos or faces in it.",',
    ' "chart": null,',
    '   OR, when (and ONLY when) the material you were given above holds a real number together with where it came from:',
    `   {"kind": "ring" (ONE share out of 100) or "bars" (2 to ${L.maxBars} numbers compared), "value": "ring: the number only",`,
    `    "caption": "ring: what the number counts, ${L.caption} words or fewer", "rows": [{"label": "${L.label} words or fewer", "value": "the number only"}] (bars),`,
    `    "prefix": "$ or empty", "suffix": "% or empty", "headline": "${L.headline} words or fewer: what the chart means",`,
    `    "source": "REQUIRED: who the number comes from, ${L.source} words or fewer (the business's own records, or the named publisher)"}}`,
    'NEVER invent a number or a source. A number that is not in the material you were given is not used: leave "chart" null and the post gets a picture.',
    'The sentences are NOT the caption: the caption (body_markdown) is written as usual and goes under the post.',
    'No hashtags, emoji, links or web addresses in any field.',
    ...(holiday ? ['This is a holiday post: warm and simple, a picture (never a chart), no offer, no web address, no button.'] : []),
    'The "screens" or "slides" fields are not needed for this post.',
  ];
}

/* ── What is kept of what IDA wrote ──────────────────────────────────────── */

const digitsOf = (v) => str(v).replace(/[^\d.]/g, '').replace(/^\.+|\.+$/g, '');
const numText = (v) => { const t = str(v).replace(/[^\d.,]/g, ''); return /\d/.test(t) ? t : ''; };
const numValue = (v) => Number(numText(v).replace(/,/g, ''));

/**
 * Is this number in the material IDA was given, as a number of its own (58 in "58%" or "58 percent", never the 58
 * inside 1,580)? Thousands commas are read ("1,250" finds 1250). PURE.
 */
export function numberGiven(value, material) {
  const want = digitsOf(value);
  if (!want || !/\d/.test(want)) return false;
  const text = String(material || '').replace(/(\d),(?=\d{3}\b)/g, '$1');
  const esc = want.replace(/\./g, '\\.');
  return new RegExp(`(^|[^\\d.])${esc}(?![\\d]|\\.\\d)`).test(text);
}

/**
 * A sentence that fits the frame, never chopped mid-thought (IA 15 and 17 Dec, 7 Dec 2026: "Most job costs show up
 * after the job is"). Whole when it is within the limit; else cut back to its last clause break (comma, semicolon,
 * colon, dash) inside the limit and closed with a full stop; with no such break it is not usable (''). PURE.
 */
export function fitSentence(v, limit = INFO_LIMITS.sentence) {
  const t = str(v);
  if (!t) return '';
  const words = t.split(' ');
  if (words.length <= limit) return t;
  for (let n = limit; n >= 3; n--) {
    if (/[,;:]$/.test(words[n - 1]) || /^[–—-]$/.test(words[n] || '')) return `${words.slice(0, n).join(' ').replace(/[,;:–—-]+$/, '')}.`;
  }
  return '';
}

const lettersOf = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9%$]+/g, ' ').trim();
/** The marked words, only when they stand in the sentence word for word. PURE. */
export function markIn(mark, sentence) {
  const m = cutWords(mark, INFO_LIMITS.mark);
  return m && ` ${lettersOf(sentence)} `.includes(` ${lettersOf(m)} `) ? m : '';
}

/** A post's tag (the small capitals line): the plan's own name for the slot, never a holiday or a date. PURE. */
export function tagOf(label, { holiday = false } = {}) {
  if (holiday) return '';
  const t = str(label).replace(/\s*\(.*?\)\s*/g, ' ').replace(/[:\-–—].*$/, '').trim();
  return cutWords(t, INFO_LIMITS.tag);
}

function chartOf(raw, ctx, problems) {
  const c = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
  if (!c) return null;
  if (ctx.holiday) { problems.push('a holiday post is a picture, never a chart'); return null; }
  const L = INFO_LIMITS;
  const source = cutWords(c.source, L.source);
  if (!source) { problems.push('a number with no source is not used, so the post has a picture'); return null; }
  const given = (v) => numberGiven(v, ctx.material);
  const kind = c.kind === 'bars' ? 'bars' : c.kind === 'ring' ? 'ring' : null;
  if (kind === 'ring') {
    const value = numText(c.value);
    const n = numValue(c.value);
    if (!value || !(n >= 0 && n <= 100)) { problems.push('a ring needs one share out of 100, so the post has a picture'); return null; }
    if (!given(value)) { problems.push('the number was not in what IDA was given, so it is not used and the post has a picture'); return null; }
    const caption = cutWords(c.caption, L.caption);
    if (!caption) { problems.push('the chart did not say what its number counts, so the post has a picture'); return null; }
    return { template: 'ia-info-chart-ring', fields: { value, caption, source } };
  }
  if (kind === 'bars') {
    const rows = arr(c.rows).map((x) => ({ label: cutWords(x?.label, L.label), value: numText(x?.value) })).filter((x) => x.label && x.value).slice(0, L.maxBars);
    if (rows.length < L.minBars) { problems.push('bars need at least two real numbers, so the post has a picture'); return null; }
    if (!rows.every((x) => given(x.value))) { problems.push('a number was not in what IDA was given, so the chart is not used and the post has a picture'); return null; }
    return { template: 'ia-info-chart-bars', fields: { rows, ...(str(c.prefix) ? { prefix: str(c.prefix).slice(0, 3) } : {}), ...(str(c.suffix) ? { suffix: str(c.suffix).slice(0, 4) } : {}), source } };
  }
  problems.push('the chart had no kind, so the post has a picture');
  return null;
}

/**
 * "tldr_json" from the model into the look and its fields. `ctx`: { label (the plan's name for the slot), holiday,
 * material (everything IDA was given: a chart's numbers must stand in it) }. PURE.
 * @returns {{ tldr: { template: string, fields: object } | null, note: string|null, over: string[] }}
 */
export function resolveInfo(rawJson, ctx = {}) {
  let obj = null;
  try { obj = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson; } catch { obj = null; }
  if (!obj || typeof obj !== 'object') return { tldr: null, note: 'the infographic fields could not be read', over: [] };
  const L = INFO_LIMITS;
  const problems = [];
  const over = [];
  const cut = (label, v, n) => { const o = str(v); if (wordCount(o) > n) { over.push(label); problems.push(`${label} was cut to ${n} words`); } return cutWords(o, n); };
  // Each sentence whole, or cut back to a clause break: never chopped mid-thought. One that cannot be kept is left out;
  // with none left, the post's own title (a short line by its own rule) is the one line.
  const fit = (label, v) => { const o = str(v); const kept = fitSentence(o, L.sentence); if (kept !== o) { over.push(label); problems.push(kept ? `${label} was shortened at a clause break` : `${label} was too long to put on the picture, so it is left off`); } return kept; };
  let sentences = arr(obj.sentences).slice(0, 2).map((s, i) => fit(i === 0 ? 'the first sentence' : 'the second sentence', s)).filter(Boolean);
  if (!sentences.length && ctx.title) sentences = [fitSentence(ctx.title, L.sentence)].filter(Boolean);
  const tag = tagOf(ctx.label, { holiday: !!ctx.holiday }) || undefined;
  const pictureIdea = str(obj.picture).slice(0, 300) || undefined;
  const chart = chartOf(obj.chart, ctx, problems);
  const note = problems.length ? problems.at(-1) : null;
  if (chart) {
    // The chart's one line: its own headline, else the post's last sentence.
    const headline = cut('the headline', obj.chart?.headline, L.headline) || cutWords(sentences.at(-1) || '', L.headline);
    if (chart.template === 'ia-info-chart-bars' && !headline) {
      problems.push('the chart had no headline, so the post has a picture');
    } else {
      const mark = markIn(obj.mark, headline) || undefined;
      return { tldr: { template: chart.template, fields: { ...(tag ? { tag } : {}), ...chart.fields, headline, ...(mark ? { mark } : {}) } }, note, over };
    }
  }
  if (!sentences.length) return { tldr: null, note: 'the infographic had no sentence', over };
  if (sentences.length === 2) {
    const mark = markIn(obj.mark, sentences[1]) || undefined;
    return { tldr: { template: 'ia-info-photo-swap', fields: { ...(tag ? { tag } : {}), first: sentences[0], second: sentences[1], ...(mark ? { mark } : {}), ...(pictureIdea ? { pictureIdea } : {}) } }, note: problems.at(-1) || null, over };
  }
  const line = sentences[0];
  const mark = markIn(obj.mark, line) || undefined;
  return { tldr: { template: 'ia-info-photo-marker', fields: { ...(tag ? { tag } : {}), line, ...(mark ? { mark } : {}), ...(pictureIdea ? { pictureIdea } : {}) } }, note: problems.at(-1) || null, over };
}

/**
 * Fields handed in ready-made (the preview door, a re-render): cleaned to the look's limits, a chart refused without
 * its number and source. PURE.
 * @returns {{ fields: object|null, problems: string[] }}
 */
export function cleanInfoFields(id, raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const L = INFO_LIMITS;
  const tag = cutWords(r.tag, L.tag) || undefined;
  const none = (why) => ({ fields: null, problems: [why] });
  const pictureIdea = str(r.pictureIdea).slice(0, 300) || undefined;
  switch (id) {
    case 'ia-info-photo-swap': {
      const first = fitSentence(r.first, L.sentence); const second = fitSentence(r.second, L.sentence);
      if (!first || !second) return none('two short sentences are needed');
      return { fields: { tag, first, second, mark: markIn(r.mark, second) || undefined, pictureIdea }, problems: [] };
    }
    case 'ia-info-photo-marker': {
      const line = fitSentence(r.line, L.line);
      if (!line) return none('a line is needed');
      return { fields: { tag, line, mark: markIn(r.mark, line) || undefined, pictureIdea }, problems: [] };
    }
    case 'ia-info-chart-ring': {
      const value = numText(r.value); const source = cutWords(r.source, L.source); const n = numValue(r.value);
      if (!value) return none('a number is needed');
      if (!source) return none('a number with no source is not used');
      if (!(n >= 0 && n <= 100)) return none('a ring shows a share out of 100');
      const caption = cutWords(r.caption, L.caption);
      if (!caption) return none('what the number counts is needed');
      const headline = cutWords(r.headline, L.headline);
      return { fields: { tag, value, caption, headline, mark: markIn(r.mark, headline) || undefined, source }, problems: [] };
    }
    case 'ia-info-chart-bars': {
      const source = cutWords(r.source, L.source);
      const rows = arr(r.rows).map((x) => ({ label: cutWords(x?.label, L.label), value: numText(x?.value) })).filter((x) => x.label && x.value).slice(0, L.maxBars);
      if (rows.length < L.minBars) return none(`at least ${L.minBars} bars with real numbers are needed`);
      if (!source) return none('a number with no source is not used');
      const headline = cutWords(r.headline, L.headline);
      if (!headline) return none('a headline is needed');
      return { fields: { tag, headline, mark: markIn(r.mark, headline) || undefined, rows, prefix: str(r.prefix).slice(0, 3) || undefined, suffix: str(r.suffix).slice(0, 4) || undefined, source }, problems: [] };
    }
    case 'ia-info-design': {
      const headline = fitSentence(r.headline, L.sentence);
      if (!headline) return none('a headline is needed');
      const points = arr(r.points).map((x) => cutWords(x, L.label)).filter(Boolean).slice(0, 3);
      if (points.length < 2) return none('two or three short points are needed');
      const design = INFO_DESIGNS.includes(r.design) ? r.design : 'editorial';
      const visual = INFO_VISUALS.includes(r.visual) ? r.visual : undefined;
      return { fields: { design, ...(visual ? { visual } : {}), tag, headline, mark: markIn(r.mark, headline) || undefined, points, pictureIdea }, problems: [] };
    }
    default: return none('no such look');
  }
}

/** The words on the picture, as one line (the draft's card, the review list). PURE. */
export function wordsOf(tldr) {
  const f = tldr?.fields || {};
  switch (tldr?.template) {
    case 'ia-info-photo-swap': return [f.first, f.second].filter(Boolean).join(' ');
    case 'ia-info-photo-marker': return f.line || '';
    case 'ia-info-chart-ring': return [`${f.value}% ${f.caption}`, f.headline].filter(Boolean).join(' ');
    case 'ia-info-chart-bars': return [f.headline, arr(f.rows).map((r) => `${r.label} ${f.prefix || ''}${r.value}${f.suffix || ''}`).join(', ')].filter(Boolean).join(': ');
    default: return '';
  }
}

export default { INFO_FAMILY, INFO_IDS, PHOTO_LOOKS, INFO_LIMITS, INFO_SECONDS, STYLES, DEFAULT_STYLE, STYLE_PLAYBOOK_LINE, STYLE_WORDS, SENTENCE_ASK, fitSentence, isInfoId, isInfoFamily, styleOf, planStyle, namesTldr, infoPromptLines, numberGiven, markIn, tagOf, resolveInfo, cleanInfoFields, wordsOf };
