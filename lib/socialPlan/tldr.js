// lib/socialPlan/tldr.js - the TLDR social templates, ARION's half (SCOPE_TLDR_SOCIAL_TEMPLATES_2026-11-20, Brandon
// 20 Nov 2026: "Yes Infographics into short reels."; every recommended option in the scope).
//
// Canvas Studio (the Portal: src/design/samples/tldrTemplates.ts) draws and encodes; this file is the other
// half, all CODE, never a model:
//   - which template a plan row gets (pickTemplate: the row's own type name, topic and brief; the plan's slot
//     words are the business's own: nothing of any one business's way of working is written here),
//   - what IDA is asked to write (fieldsPromptLines: the template's fields as JSON, with the hard word limits),
//   - what is kept of what IDA wrote (cleanFields: word limits, list lengths, a SOURCE for every number, the
//     owner's own words only when they are the owner's words, a demo only from the real list, no web address on
//     a holiday post),
//   - which files one render job makes (outputsFor).
// The limits table mirrors the Portal's tldrParts.ts LIMITS; test/tldr-social.test.mjs reads that file when the
// Portal checkout is beside this one.
//
// Pure: no database, no clock, no model, no network.

export const TLDR_IDS = Object.freeze([
  'ia-tldr-stat', 'ia-tldr-carousel', 'ia-tldr-before-after', 'ia-tldr-howto', 'ia-tldr-quote', 'ia-tldr-compare', 'ia-tldr-take',
]);

/** Word limits (scope section 3). Over the limit = IDA is asked once to shorten, then the field is cut at a word boundary. */
export const LIMITS = Object.freeze({
  stat: { eyebrow: 3, hook: 8, meaning: 8, source: 12, compareLabel: 3 },
  carousel: { hook: 10, sub: 6, headline: 7, line: 16, takeaway: 12, minPoints: 3, maxPoints: 8 },
  beforeAfter: { eyebrow: 3, title: 6, item: 5, result: 6, minItems: 2, maxItems: 4 },
  howto: { title: 8, step: 6, path: 10, minSteps: 3, maxSteps: 5 },
  quote: { words: 40 },
  compare: { title: 8, column: 3, name: 4, cell: 5, footer: 8, item: 6, minRows: 3, maxRows: 5, minItems: 3, maxItems: 6 },
  take: { title: 16, pull: 25 },
});

/** The templates with their own story frames (T8a from the stat, T8b from the how-to). */
export const STORY_FRAMES = new Set(['ia-tldr-stat', 'ia-tldr-howto']);

const str = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
export function cutWords(v, n) {
  const t = str(v);
  if (!t) return '';
  const w = t.split(' ');
  return w.length > n ? w.slice(0, n).join(' ').replace(/[,;:\-–—]+$/, '') : t;
}
export const wordCount = (v) => { const t = str(v); return t ? t.split(' ').length : 0; };
const arr = (v) => (Array.isArray(v) ? v : []);
const norm = (v) => String(v || '').toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[^a-z0-9']+/g, ' ').trim();

/** The demo videos that really exist (the platform's own list; env SOCIAL_DEMO_LINKS adds more, comma separated). */
export function demoList(env = process.env) {
  const own = String(env.SOCIAL_DEMO_LINKS || '').split(',').map((s) => s.trim()).filter(Boolean);
  return ['getida.ai/how-to/#videos', ...own];
}
const bareLink = (v) => String(v || '').trim().replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/+$/, '').toLowerCase();

/** A blog address with its tracking: utm_source=social, utm_medium=social, utm_campaign={post type}. PURE. */
export function withUtm(url, campaign) {
  const u = String(url || '').trim();
  if (!/^https?:\/\//i.test(u)) return u;
  try {
    const x = new URL(u);
    if (!x.searchParams.has('utm_source')) x.searchParams.set('utm_source', 'social');
    if (!x.searchParams.has('utm_medium')) x.searchParams.set('utm_medium', 'social');
    if (!x.searchParams.has('utm_campaign')) x.searchParams.set('utm_campaign', String(campaign || 'post').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'post');
    return x.toString();
  } catch { return u; }
}

/** The change from before to now as "+25%" (code, never the model). */
export function deltaOf(now, before) {
  const a = Number(String(now).replace(/[^\d.]/g, ''));
  const b = Number(String(before).replace(/[^\d.]/g, ''));
  if (!Number.isFinite(a) || !Number.isFinite(b) || !b) return '';
  const pct = Math.round(((a - b) / Math.abs(b)) * 100);
  return `${pct > 0 ? '+' : pct < 0 ? '-' : ''}${Math.abs(pct)}%`;
}

const num = (v) => { const t = str(v).replace(/[^\d.,]/g, ''); return /\d/.test(t) ? t : ''; };

/**
 * Keep what is allowed of the fields IDA wrote. `ctx`: { ownerText (everything the owner said for this piece),
 * demos (the real demo list), holiday, take: { url, owner } }. PURE.
 * @returns {{ fields: object|null, problems: string[], over: string[] }} over = fields that were over their limit
 *   (the writer asks IDA once to shorten before it cuts).
 */
export function cleanFields(id, raw, ctx = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const problems = [];
  const over = [];
  const cut = (label, v, n) => { const o = str(v); if (wordCount(o) > n) { over.push(label); problems.push(`${label} was cut to ${n} words`); } return cutWords(o, n); };
  const none = (why) => ({ fields: null, problems: [...problems, why], over });
  const ok = (fields) => ({ fields, problems, over });
  switch (id) {
    case 'ia-tldr-stat': {
      const L = LIMITS.stat;
      const value = num(r.value);
      const source = cut('the source', r.source, L.source);
      if (!value) return none('a number is needed');
      if (!source) return none('a number with no source is not used');
      const compare = arr(r.compare).slice(0, 2).map((c) => ({ label: cutWords(c?.label, L.compareLabel), value: num(c?.value) })).filter((c) => c.label && c.value);
      const f = { eyebrow: cut('the eyebrow', r.eyebrow, L.eyebrow), hook: cut('the hook', r.hook, L.hook), value, prefix: str(r.prefix).slice(0, 3), suffix: str(r.suffix).slice(0, 4), meaning: cut('the meaning', r.meaning, L.meaning), source, ...(compare.length ? { compare } : {}) };
      if (!f.hook) return none('a hook is needed');
      return ok(f);
    }
    case 'ia-tldr-carousel': {
      const L = LIMITS.carousel;
      const points = arr(r.points).map((p) => ({ headline: cut('a headline', p?.headline, L.headline), line: cut('a line', p?.line, L.line) })).filter((p) => p.headline).slice(0, L.maxPoints);
      if (points.length < L.minPoints) return none(`at least ${L.minPoints} points are needed`);
      const f = { hook: cut('the hook', r.hook, L.hook), sub: cut('the line under the hook', r.sub, L.sub), points, takeaway: cut('the takeaway', r.takeaway, L.takeaway), url: ctx.holiday ? undefined : (str(r.url) || undefined) };
      if (!f.hook) return none('a hook is needed');
      return ok(f);
    }
    case 'ia-tldr-before-after': {
      const L = LIMITS.beforeAfter;
      const list = (v) => arr(v).map((x) => cut('a line', x, L.item)).filter(Boolean).slice(0, L.maxItems);
      const before = list(r.before); const after = list(r.after);
      // Pictures are the owner's real photos, supplied by the owner: never made here.
      if (before.length < L.minItems || after.length < L.minItems) return none(`at least ${L.minItems} before and ${L.minItems} after lines are needed`);
      const f = { eyebrow: cut('the eyebrow', r.eyebrow, LIMITS.stat.eyebrow), title: cut('the title', r.title, L.title), before, after, result: cut('the result', r.result, L.result) };
      if (!f.title) return none('a title is needed');
      return ok(f);
    }
    case 'ia-tldr-howto': {
      const L = LIMITS.howto;
      const steps = arr(r.steps).map((s) => ({ title: cut('a step', s?.title, L.step), path: cut('a path', s?.path, L.path) })).filter((s) => s.title).slice(0, L.maxSteps);
      if (steps.length < L.minSteps) return none(`at least ${L.minSteps} steps are needed`);
      // A demo only from the real list; anything else is left off (never guessed).
      const demo = arr(ctx.demos).find((d) => bareLink(d) === bareLink(r.demo)) || '';
      if (str(r.demo) && !demo) problems.push('the demo is not on the real list, so it is left off');
      const f = { title: cut('the title', r.title, L.title), steps, demo: demo || undefined, url: str(r.url) || ctx.url || undefined };
      if (!f.title) return none('a title is needed');
      return ok(f);
    }
    case 'ia-tldr-quote': {
      const words = cut('the quote', r.words, LIMITS.quote.words);
      const s = r.source && typeof r.source === 'object' ? r.source : {};
      const kind = s.kind === 'public' ? 'public' : s.kind === 'owner' ? 'owner' : null;
      const name = str(s.name);
      if (!words) return none('the words are needed');
      if (!kind || !name) return none('a quote needs its owner or a named source');
      // The owner's words must BE the owner's words, found verbatim in what they said (never a reworded line).
      if (kind === 'owner' && !` ${norm(ctx.ownerText)} `.includes(` ${norm(words)} `)) return none("the owner's quote is not word for word in what the owner said");
      if (kind === 'public' && !str(s.link)) return none('a public quote needs its link');
      return ok({ words, source: { kind, name, role: str(s.role) || undefined, publication: str(s.publication) || undefined, date: str(s.date) || undefined, link: str(s.link) || undefined }, markLine: Number.isInteger(r.markLine) ? r.markLine : undefined });
    }
    case 'ia-tldr-compare': {
      const L = LIMITS.compare;
      const layout = r.layout === 'checklist' ? 'checklist' : 'compare';
      const title = cut('the title', r.title, L.title);
      if (!title) return none('a title is needed');
      // Never names another company (scope decision 9): a name from the business's competitor list is refused.
      const rivals = arr(ctx.competitors).map(norm).filter(Boolean);
      const hay = norm(JSON.stringify(r));
      if (rivals.some((c) => ` ${hay} `.includes(` ${c} `))) return none('a comparison never names another company');
      if (layout === 'checklist') {
        const items = arr(r.items).map((x) => cut('an item', x, L.item)).filter(Boolean).slice(0, L.maxItems);
        if (items.length < L.minItems) return none(`at least ${L.minItems} items are needed`);
        return ok({ layout, title, items });
      }
      const cols = arr(r.columns).map((c) => cutWords(c, L.column));
      const rows = arr(r.rows).map((x) => ({ name: cut('a row name', x?.name, L.name), left: cut('a cell', x?.left, L.cell), right: cut('a cell', x?.right, L.cell), tick: x?.tick === true })).filter((x) => x.name).slice(0, L.maxRows);
      if (cols.length < 2 || !cols[0] || !cols[1]) return none('two column names are needed');
      if (rows.length < L.minRows) return none(`at least ${L.minRows} rows are needed`);
      return ok({ layout, title, columns: [cols[0], cols[1]], rows, footer: cut('the footer', r.footer, L.footer) });
    }
    case 'ia-tldr-take': {
      const L = LIMITS.take;
      const title = cut('the title', r.title, L.title);
      const owner = str(ctx.take?.owner || r.owner).slice(0, 40);
      if (!title) return none("the Take's title is needed");
      if (!owner) return none("the owner's name is needed");
      // The pull line is the owner's own: kept only when it is word for word in what they said, else left off.
      let pull = cutWords(r.pull, L.pull);
      if (pull && !` ${norm(ctx.ownerText)} `.includes(` ${norm(pull)} `)) { problems.push("the pull line is not word for word in the owner's words, so it is left off"); pull = ''; }
      return ok({ title, owner, date: str(r.date).slice(0, 40) || undefined, pull: pull || undefined, url: ctx.take?.url || str(r.url) || undefined });
    }
    default: return none('no such template');
  }
}

/* ── Which template a plan row gets ──────────────────────────────────────── */

const has = (re, ...texts) => texts.some((t) => re.test(String(t || '')));

/**
 * The template for one plan row, or null (today's way: the plain reel or card). From the row's own words: its type
 * name (the business's own playbook vocabulary), topic, keyword and brief, and what the row is (a Take-day post, a
 * format). A template the row names in so many words wins. PURE.
 * @param {{ label?, topic?, keyword?, brief?, contentType?, takeDay?: boolean, hasPhotos?: boolean }} row
 */
export function pickTemplate(row) {
  const label = String(row?.label || '');
  const topic = String(row?.topic || '');
  const kw = String(row?.keyword || '');
  const brief = String(row?.brief || '');
  const all = [label, topic, kw, brief];
  const ct = row?.contentType;
  if (ct === 'blog_post') return null;
  // 1. A Take day is always the Take card (a rule, not a choice), whatever else the row says.
  if (row?.takeDay || has(/\btake[- ]?day\b/i, label)) return 'ia-tldr-take';
  // 2. A template named outright.
  if (has(/\bcount[- ]?up\b|\bstat card\b|\bbig number\b/i, label, brief)) return 'ia-tldr-stat';
  if (has(/\btl;?dr\b|\bcarousel\b|\bslideshow\b/i, label, brief) || ct === 'social_carousel') return 'ia-tldr-carousel';
  if (has(/\bbefore (?:and|&|\/) after\b/i, label, brief)) return 'ia-tldr-before-after';
  if (has(/\bchecklist\b|\bold way\b|\bwhat'?s included\b|\bwhat is included\b|\bcomparison\b/i, label, brief)) return 'ia-tldr-compare';
  // 3. The post's job: a how-to, an insight, a capability, a holiday, a number.
  if (has(/\bhow[- ]?to\b|\bstep[- ]by[- ]step\b|\bwalk ?through\b|\btutorial\b/i, label, topic, brief)) return 'ia-tldr-howto';
  if (has(/\binsight\b/i, label)) return 'ia-tldr-carousel';
  if (has(/\bcapabilit/i, label) && has(/\b\d+\s+(?:ways|tips|things|signs|reasons|steps|features|mistakes)\b|\blist\b|\btips\b/i, topic, brief, kw)) return 'ia-tldr-carousel';
  if (has(/\bcapabilit/i, label)) return 'ia-tldr-howto';
  if (row?.hasPhotos && has(/\bbuild\b|\bjob\b|\bproject\b|\bphoto\b/i, label, brief)) return 'ia-tldr-before-after';
  if (has(/\bholiday\b/i, label)) return has(/\bfact\b|\bnumber\b|\bpercent|\d/i, topic, brief) ? 'ia-tldr-stat' : null;
  if (has(/\bquote\b/i, label)) return 'ia-tldr-quote';
  if (has(/\bstat(?:s|istic)?\b|\bnumber\b|\bpercent(?:age)?\b|%/i, label, topic, kw)) return 'ia-tldr-stat';
  if (has(/\bversus\b|\bvs\.?\b/i, label, topic, kw)) return 'ia-tldr-compare';
  void all;
  return null;
}

/** What a row of that template becomes: its content type (what the drafts list shows) and the files one render job makes. PURE. */
export function outputsFor(id, contentType) {
  const story = STORY_FRAMES.has(id) ? ['story'] : [];
  if (id === 'ia-tldr-carousel') return ['slides', 'pdf', 'reel'];
  if (contentType === 'social_reel') return ['reel', ...story];
  return ['post', 'reel', ...story];
}

/** The content type a planned row takes when it has this template (a carousel is slides; a how-to is a reel). PURE. */
export function contentTypeFor(id, current) {
  if (id === 'ia-tldr-carousel') return 'social_carousel';
  if (id === 'ia-tldr-howto') return 'social_reel';
  return current === 'social_reel' || current === 'social_carousel' ? 'social_post' : current;
}

/* ── What IDA is asked to write ──────────────────────────────────────────── */

const SHAPES = {
  'ia-tldr-stat': ['{"eyebrow": "3 words", "hook": "8 words, the question or claim", "value": "the number only, e.g. 42 or 1,250", "prefix": "$ or empty", "suffix": "% or empty",', ' "meaning": "8 words: what the number means", "compare": [{"label": "3 words", "value": "number"}] (0 to 2, only real numbers you were given),', ' "source": "REQUIRED, 12 words: the business\'s own data or a named public source. No source, no card."}'],
  'ia-tldr-carousel': ['{"hook": "10 words", "sub": "6 words", "points": [{"headline": "7 words", "line": "16 words"}] (5 to 7 points; 3 to 8 allowed),', ' "takeaway": "12 words", "url": "the blog address when the plan or brief gives one, else empty"}'],
  'ia-tldr-before-after': ['{"eyebrow": "3 words", "title": "6 words", "before": ["5 words"] (2 to 4), "after": ["5 words"] (2 to 4), "result": "6 words"}'],
  'ia-tldr-howto': ['{"title": "8 words", "steps": [{"title": "6 words", "path": "the screen path from the How To, e.g. Section > Page > Button; empty when you were not given it. Never guess a path."}] (3 to 5),', ' "demo": "ONLY one of the demo links listed below, else empty", "url": "the blog address when given, else empty"}'],
  'ia-tldr-quote': ['{"words": "the sentence, up to 40 words, copied EXACTLY as the owner said it in THE OWNER\'S ANSWERS (or a named public source\'s words)", "source": {"kind": "owner" or "public", "name": "...", "role": "...", "publication": "...", "date": "...", "link": "required when public"}}'],
  'ia-tldr-compare': ['{"layout": "compare" or "checklist", "title": "8 words",', ' compare: "columns": ["3 words", "3 words"], "rows": [{"name": "4 words", "left": "5 words", "right": "5 words", "tick": true or false}] (3 to 5), "footer": "8 words";', ' checklist: "items": ["6 words"] (3 to 6). Never name another company.}'],
  'ia-tldr-take': ['{"title": "the Take\'s own title", "date": "the publish date, as words", "pull": "ONE line copied EXACTLY from THE OWNER\'S ANSWERS, or empty", "url": "empty (the address is added by code)"}'],
};

/** The prompt lines that ask for the template's fields (the whole answer stays one JSON object; these go in "tldr_json"). PURE. */
export function fieldsPromptLines(id, { demos = [] } = {}) {
  if (!SHAPES[id]) return [];
  return [
    '',
    `INFOGRAPHIC TEMPLATE FOR THIS POST: ${id}. Canvas Studio draws it (a picture, a short silent video, maybe slides) from fields you write; you write only the words.`,
    'Put the fields as a JSON STRING in "tldr_json" (the string holds one JSON object):',
    ...SHAPES[id],
    'The word limits are hard limits: over the limit, the words are cut. Short beats. Sound-off readable. No hashtags, emoji or links inside a field.',
    'Every number needs its source. Never invent a number, a quote, a name or a result; use only what the business gave you or a source you name.',
    ...(id === 'ia-tldr-howto' ? [`THE REAL DEMO LIST (use one, or leave "demo" empty): ${demos.length ? demos.join(' | ') : 'none'}`] : []),
    'The post caption (body_markdown) still goes with it as usual; the "screens" or "slides" fields are not needed for this template.',
  ];
}

/** Everything the owner said for this piece, as one text (their ask, their note, their answers). PURE. */
export function ownerTextOf({ ownerAsk = null, plan = null, revision = null } = {}) {
  const parts = [];
  if (typeof ownerAsk === 'string') parts.push(ownerAsk);
  if (plan && typeof plan === 'object') {
    if (typeof plan.ownerNote === 'string') parts.push(plan.ownerNote);
    for (const q of arr(plan.questions)) if (q && typeof q.a === 'string') parts.push(q.a);
  }
  if (revision && typeof revision === 'object') {
    if (typeof revision.instruction === 'string') parts.push(revision.instruction);
    for (const t of arr(revision.turns)) if (t?.from === 'you' && typeof t.text === 'string') parts.push(t.text);
  }
  return parts.join('\n');
}

/** "tldr_json" from the model into { template, fields }, or { template: null, note }. PURE. */
export function resolveTldr(template, rawJson, ctx = {}) {
  if (!TLDR_IDS.includes(template)) return { tldr: null, note: null, over: [] };
  let obj = null;
  try { obj = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson; } catch { obj = null; }
  if (!obj || typeof obj !== 'object') return { tldr: null, note: 'the infographic fields could not be read', over: [] };
  const c = cleanFields(template, obj, ctx);
  if (!c.fields) return { tldr: null, note: c.problems.at(-1) || 'the infographic fields were not usable', over: c.over };
  return { tldr: { template, fields: c.fields }, note: null, over: c.over };
}

export default { TLDR_IDS, LIMITS, STORY_FRAMES, cutWords, wordCount, demoList, withUtm, deltaOf, cleanFields, pickTemplate, outputsFor, contentTypeFor, fieldsPromptLines, ownerTextOf, resolveTldr };
