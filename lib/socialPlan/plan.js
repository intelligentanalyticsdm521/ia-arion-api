// lib/socialPlan/plan.js - the Social plan: what a business's ARION - Social
// Playbook says, read by code (approved 16 Nov 2026, Brandon: "yeah that
// mockup looks great ... But yes this is approved." = walks/MOCKUP_IDA_RUNS_YOUR_SOCIALS_2026-11-16
// with all 13 Recommended answers; scope SCOPE_IDA_RUNS_YOUR_SOCIALS_2026-11-16 4.2).
//
// THE SOCIAL PLAN IS THE PLAYBOOK (question 2: one document, two doors). Its
// headings are generic; the words under them are the business's own. No
// business's plan is written in this file: these are readers of the owner's
// text, and every default below is the approved mockup's question 6 default
// that any business changes in its own plan.
//
// PURE: no database, no model, no clock.

/** The plan's headings, in order (scope 4.2). Any heading may be empty. */
export const PLAN_HEADINGS = Object.freeze([
  "Who it's for",
  'What social should do',
  'Accounts',
  'Voice',
  'Series',
  'Mix',
  'When',
  'Reels',
  'Pictures',
  'Rules',
  'Approvals',
  'How we judge it',
]);

/** Question 6's defaults: every business starts here and changes them in its plan. */
export const REEL_DEFAULTS = Object.freeze({
  seconds: 10,
  sound: false,
  width: 1080,
  height: 1920,
  maxScreens: 4,
  maxWords: 8,
});

const norm = (s) => String(s || '').toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();

/**
 * The plan's sections by heading: { heading -> text }. A heading is a markdown
 * heading (#..######) or a line that is a known heading name followed by a
 * colon or on its own ("Reels:" / "**Reels.**"). Text before the first heading
 * is kept under "". PURE.
 */
export function sectionsOf(md) {
  const out = {};
  let current = '';
  const known = PLAN_HEADINGS.map(norm);
  for (const raw of String(md || '').split(/\r?\n/)) {
    const line = raw.trim();
    const h = /^#{1,6}\s+(.+?)\s*#*$/.exec(line);
    const bold = /^\*\*([^*]+?)\.?\*\*\s*(.*)$/.exec(line);
    const colon = /^([A-Za-z' ]{3,40}):\s*(.*)$/.exec(line);
    let heading = null;
    let rest = '';
    if (h) heading = h[1].replace(/[*_]/g, '').replace(/[.:]$/, '').trim();
    else if (bold && known.includes(norm(bold[1]))) { heading = bold[1].trim(); rest = bold[2]; }
    else if (colon && known.includes(norm(colon[1]))) { heading = colon[1].trim(); rest = colon[2]; }
    if (heading) {
      const k = PLAN_HEADINGS.find((x) => norm(x) === norm(heading)) || heading;
      current = k;
      out[current] = out[current] ? `${out[current]}\n${rest}`.trim() : rest.trim();
      continue;
    }
    out[current] = out[current] ? `${out[current]}\n${raw}` : raw;
  }
  for (const k of Object.keys(out)) out[k] = String(out[k]).trim();
  if (!out['']) delete out[''];
  return out;
}

/** The plan's own text under one heading ('' when it has none). PURE. */
export function sectionText(md, heading) {
  const s = sectionsOf(md);
  const k = Object.keys(s).find((x) => norm(x) === norm(heading));
  return k ? s[k] : '';
}

/**
 * AI pictures only when the plan says yes (question 5): the Pictures section
 * (or any line) says "AI pictures: yes" / "AI pictures yes" / "use AI pictures".
 * Anything else, a missing plan included, is NO: the default is Canvas Studio
 * templates and the brand kit, by code. PURE.
 */
export function aiPicturesAllowed(md) {
  const text = norm(md);
  if (!text) return false;
  if (/ai pictures?\s*[:=-]?\s*(no|none|never|off)\b/.test(text)) return false;
  return /ai pictures?\s*[:=-]?\s*(yes|on|allowed|ok)\b/.test(text) || /\buse ai pictures\b/.test(text);
}

/** The plan says NO to AI pictures in so many words (never a fallback then). PURE. */
export function aiPicturesRefused(md) {
  return /ai pictures?\s*[:=-]?\s*(no|none|never|off)\b/.test(norm(md));
}

/**
 * The reel rules the plan states, over question 6's defaults: seconds, sound,
 * screens, words a screen, the end screen's call to action and web address,
 * and a Canvas template named in the Reels section. PURE.
 */
export function reelRulesOf(md) {
  const reels = sectionText(md, 'Reels');
  const t = norm(reels);
  const out = { ...REEL_DEFAULTS, cta: null, site: null, template: null };
  const sec = /(\d{1,2})\s*(?:s\b|sec|second)/.exec(t);
  if (sec) out.seconds = Math.min(60, Math.max(5, Number(sec[1])));
  if (/\bwith sound\b|\bmusic\b/.test(t) && !/\bno sound\b|\bwithout sound\b|\bsilent\b/.test(t)) out.sound = true;
  const screens = /up to (\d)\s*screens?/.exec(t);
  if (screens) out.maxScreens = Math.min(6, Math.max(2, Number(screens[1])));
  const words = /(\d{1,2})\s*words? or (?:fewer|less)/.exec(t);
  if (words) out.maxWords = Math.min(20, Math.max(3, Number(words[1])));
  const cta = /["“]([^"”]{3,60})["”]/.exec(reels);
  if (cta) out.cta = cta[1].trim();
  const site = /\b((?:[a-z0-9-]+\.)+(?:com|ai|net|org|co|io|us|biz))\b/i.exec(reels);
  if (site) out.site = site[1].toLowerCase();
  const tpl = /template[s]?\s*[:"“]?\s*([A-Za-z][A-Za-z ,-]{2,60})/i.exec(reels);
  if (tpl) out.template = tpl[1].replace(/["”.].*$/, '').trim();
  return out;
}

/**
 * "Ask me before a week would use more than ___%" (question 10): the number the
 * owner typed, or null (empty: it never stops anything). PURE.
 */
export function askAbovePercent(md) {
  const m = /more than\s*(\d{1,3}(?:\.\d+)?)\s*%/i.exec(sectionText(md, 'Approvals') || '');
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 && n <= 100 ? n : null;
}

/**
 * A draft's screens, checked by code: at most maxScreens - 1 (the last screen
 * is the end screen code draws), each trimmed to maxWords words. PURE.
 */
export function cleanScreens(raw, rules = REEL_DEFAULTS) {
  const list = (Array.isArray(raw) ? raw : []).map((s) => String(s || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const max = Math.max(1, (rules.maxScreens || REEL_DEFAULTS.maxScreens) - 1);
  return list.slice(0, max).map((s) => {
    const words = s.split(' ');
    return words.length > rules.maxWords ? words.slice(0, rules.maxWords).join(' ') : s;
  });
}

/** Which content type a plan row's format names (reel / post / carousel). PURE. */
export function contentTypeForFormat(format) {
  const f = norm(format);
  if (f.startsWith('reel') || f === 'video') return 'social_reel';
  if (f.startsWith('carousel')) return 'social_carousel';
  return 'social_post';
}

export default { PLAN_HEADINGS, REEL_DEFAULTS, sectionsOf, sectionText, aiPicturesAllowed, aiPicturesRefused, reelRulesOf, askAbovePercent, cleanScreens, contentTypeForFormat };
