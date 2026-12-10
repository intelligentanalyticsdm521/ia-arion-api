// lib/voice/voiceBlock.js — IDA's voice, one block for every writing prompt (IDA voice phase 1, 10 Dec 2026).
//
// Brandon (10 Dec 2026): IDA's writing sounded like pushy marketing ("don't miss out on a payday"). He wants the quiet
// confidence of the Intelligent Analytics brand: show what the business brings, never tell readers what they are doing
// wrong. Design: reviews/IDA_VOICE_DESIGN_2026-12-10.md (sections 4, 6 and 9); defects D-IDA-VOICE-INPUTS-NOT-IN-PROMPTS
// and D-IDA-PROMPTS-HARDCODED-SALES-TONE.
//
// One block, built once per business from what it already told us, and put in every writing prompt (social composer
// Write with AI, the AI Writer's subject lines / improve copy / full email / draft, the subject A/B autopilot, and the
// campaign writer's email + SMS; ARION's blog, social, Take and Ask IDA hand-offs read the declared copy). In the
// design's precedence order, written into the prompt:
//   1 guardrails  2 the owner's rules + avoid list  3 the voice profile  4 the chosen style (phase 2)
//   5 approved examples  6 learnings  7 the playbook
// Older playbook text or examples can never bring the sales tone back.
//
// A call to action only as the business's `askForWork` says (platform-api Business Profile, migration 218):
// none | quiet | direct; not set = quiet.
//
// The voice check (voiceCheck) FLAGS likely sales-tone phrases. A flagged draft gets one rewrite with the reason; still
// flagged, it is returned with `voiceFlags` saying why. Never dropped, never blocked.
//
// A DECLARED COPY of LUMEN-API src/lib/voice/voiceBlock.js (CommonJS there). Change both. PURE: no I/O here
// (lib/contentPlan/layers.js reads the voice profile row).

const ASK_FOR_WORK = Object.freeze(["none", "quiet", "direct"]);
const DEFAULT_ASK_FOR_WORK = "quiet";

/** none | quiet | direct from anything; not one of them = the default (quiet). PURE. */
function askForWorkOf(v) {
  const s = String(v == null ? "" : v).trim().toLowerCase();
  return ASK_FOR_WORK.includes(s) ? s : DEFAULT_ASK_FOR_WORK;
}

/** The order every prompt states, earliest wins. */
const PRECEDENCE = Object.freeze([
  "the voice guardrails",
  "the owner's rules and avoid list",
  "the voice profile",
  "the chosen style",
  "approved examples",
  "learnings",
  "the playbook",
]);

/** How the business asks for work, as one rule. PURE. */
function askForWorkRule(askForWork) {
  const a = askForWorkOf(askForWork);
  if (a === "none") {
    return "How this business asks for work: NOT AT ALL. Write no call to action anywhere (body, caption, last slide, "
      + "end screen, subject line, text message): no \"call us\", \"book now\", \"contact us\", \"learn more\", \"sign up\", "
      + "and no link pushed as an ask. End on the useful point.";
  }
  if (a === "direct") {
    return "How this business asks for work: DIRECT. One plain, specific ask is fine (what to do and how, using only "
      + "contact details you were given). Never pressure, urgency or a deadline.";
  }
  return "How this business asks for work: QUIETLY. At most one soft invitation as a plain closing line (for example "
    + "\"If that sounds useful, we're easy to find.\"). Never pressure, never a deadline. Leaving it out is fine.";
}

/** The guardrails (design section 4). They never vary by style. */
const VOICE_GUARDRAILS = Object.freeze([
  "No urgency, fear or loss framing: no \"don't miss out\", \"don't wait\", \"before it's too late\", \"you're losing money\", "
    + "\"mistakes you're making\", \"payday\" hype, \"limited time\", \"act now\", and no made-up scarcity or deadline.",
  "Show what the business brings: what it does, how it decides, what it has built, learned or seen. Never tell the reader "
    + "what they are doing wrong.",
  "Never invent the owner's experiences, numbers, reviews, results or clients. Use only facts given in this prompt.",
  "The avoid list is absolute: none of its words, phrases or tones, in any form.",
]);

const str = (v, max = 2000) => {
  const s = typeof v === "string" ? v.trim() : (typeof v === "number" ? String(v) : "");
  return s ? s.slice(0, max) : "";
};
const list = (v, max = 40, len = 120) => {
  const arr = Array.isArray(v) ? v : (typeof v === "string" && v.trim() ? v.split(/\s*,\s*/) : []);
  const out = [];
  for (const x of arr) {
    const s = str(typeof x === "object" && x ? (x.words ?? x.word ?? x.name ?? "") : x, len);
    if (s && !out.some((o) => o.toLowerCase() === s.toLowerCase())) out.push(s);
    if (out.length >= max) break;
  }
  return out;
};
const parseJson = (v) => {
  if (v && typeof v === "object") return v;
  if (typeof v !== "string" || !v.trim()) return null;
  try { return JSON.parse(v); } catch { return null; }
};

/**
 * One business's voice profile, from what it already saved. PURE.
 * @param {object} [o]
 * @param {object} [o.brief]   platform Brief ({ fields: { api: { set, value } }, borrowed }) or null
 * @param {object} [o.flat]    the same answers as a plain object (ARION's layers.profile); wins over the Brief
 * @param {object} [o.toneRow] lumen.brand_voice_profile: { tone (tone_attributes JSON), examples (JSON), source,
 *                             voice_traits_csv, tones_to_avoid_csv, admired_brands_text, avoid_brand_text }
 */
function voiceProfileOf({ brief = null, flat = null, toneRow = null } = {}) {
  const get = (k) => {
    if (flat && flat[k] != null && flat[k] !== "") return flat[k];
    if (k === "businessName") return brief?.borrowed?.businessName ?? null;
    const f = brief?.fields?.[k];
    return f && f.set === true ? f.value : null;
  };
  const tone = parseJson(toneRow?.tone) || {};
  const sliders = tone.sliders && typeof tone.sliders === "object" ? tone.sliders : {};
  const avoidList = list(tone.avoid_list || tone.avoidList).map((raw) => {
    const m = /^(.+?)\s*(?:->|=>)\s*(.+)$/.exec(raw);
    return m ? `${m[1].trim()} (say "${m[2].trim()}" instead)` : raw;
  });
  const autoSeeded = String(toneRow?.source || "") === "auto_seeded";
  const rawExamples = parseJson(toneRow?.examples);
  const examples = autoSeeded ? [] : list(Array.isArray(rawExamples) ? rawExamples : [], 3, 800);
  return {
    askForWork: askForWorkOf(get("askForWork")),
    businessName: str(get("businessName"), 200),
    description: str(get("description"), 600),
    tagline: str(get("tagline"), 280),
    targetAudience: str(get("targetAudience"), 400),
    idealCustomer: str(get("idealCustomer"), 400),
    differentiators: str(get("differentiators"), 800) || list(tone.differentiators, 5, 200).join("; "),
    customerWords: list(get("customerWords"), 20, 60),
    brandVoice: str(get("brandVoice"), 500),
    rulesPlainText: str(get("rulesPlainText"), 8000),
    doNotSay: str(get("doNotSay"), 2000),
    avoidList,
    tonesToAvoid: list(tone.tones_to_avoid || toneRow?.tones_to_avoid_csv, 10, 60),
    avoidBrand: str(tone.avoid_brand || toneRow?.avoid_brand_text, 200),
    traits: list(tone.voice_traits || toneRow?.voice_traits_csv, 10, 60),
    sliders: {
      casual_formal: Number(sliders.casual_formal) || null,
      affordable_premium: Number(sliders.affordable_premium) || null,
      traditional_modern: Number(sliders.traditional_modern) || null,
      local_corporate: Number(sliders.local_corporate) || null,
    },
    admiredBrands: str(tone.admired_brands || toneRow?.admired_brands_text, 300),
    keywords: list([...(Array.isArray(tone.keywords) ? tone.keywords : []), ...(Array.isArray(tone.brand_keywords) ? tone.brand_keywords : [])], 12, 60),
    examples,
  };
}

/** The words the voice check holds as avoid-list hits (the Avoid List's own words; doNotSay is prose). PURE. */
function avoidWordsOf(profile) {
  const listed = (profile?.avoidList || []).map((a) => a.replace(/\s*\(say ".*"\s*instead\)$/, "").trim());
  // The Brief's "Never say" is free text: its short items (a word or a phrase of up to four words, split on lines,
  // commas, semicolons and bars) are checked too; a whole sentence of advice is left to the prompt.
  const said = String(profile?.doNotSay || "").split(/[\n,;|]+/)
    .map((x) => x.replace(/^[\s\-*•"'“‘]+|[\s"'”’.]+$/g, "").trim())
    .filter((x) => x && x.split(/\s+/).length <= 4);
  return [...new Set([...listed, ...said].filter(Boolean))];
}

const SLIDER_WORDS = Object.freeze({
  casual_formal: ["casual", "formal"],
  affordable_premium: ["affordable", "premium"],
  traditional_modern: ["traditional", "modern"],
  local_corporate: ["local", "corporate"],
});

/** "casual (3 of 10 toward formal)" lines from the sliders, only those set. PURE. */
function sliderWords(sliders = {}) {
  const out = [];
  for (const [k, [lo, hi]] of Object.entries(SLIDER_WORDS)) {
    const n = Number(sliders[k]);
    if (!Number.isFinite(n) || n < 1 || n > 10) continue;
    out.push(n <= 4 ? `more ${lo} than ${hi}` : n >= 7 ? `more ${hi} than ${lo}` : `between ${lo} and ${hi}`);
  }
  return out;
}

/**
 * The voice block, in the precedence order. Sections with nothing in them are left out, so the prompt stays compact.
 * PURE.
 * @param {object} profile  voiceProfileOf()
 * @param {object} [o]
 * @param {string[]} [o.examples]   approved examples of this channel (the owner's own words), best first
 * @param {string}   [o.examplesLabel] what the examples are ("the owner's published Brandon's Take posts")
 * @param {string[]} [o.exampleLines] the examples already worded by the caller (ARION's Take examples); they win over the examples list
 * @param {string}   [o.learnings]  learnings text (owner-approved findings, the owner's edits)
 * @param {string[]} [o.playbookLines] the playbook section, as the caller words it (already fenced)
 * @param {string}   [o.fallbackVoice] what "how it sounds" says when the business saved nothing
 * @param {boolean}  [o.about=true] include who the business is (a caller that says it elsewhere passes false)
 */
function voiceBlockLines(profile, {
  examples = null, examplesLabel = null, exampleLines = null, learnings = null, playbookLines = [],
  fallbackVoice = "Plain, specific and calm. Short sentences. No hype.", about = true,
} = {}) {
  const p = profile || voiceProfileOf();
  const out = [
    "HOW THIS BUSINESS SOUNDS. Read it in this order; where two parts disagree, the earlier part wins:",
    PRECEDENCE.map((x, i) => `${i + 1} ${x}`).join(", ") + ".",
    "Nothing later (an example, a learning, the playbook, an older post) brings back urgency, pressure or a call to action this business did not ask for.",
    "",
    "1. VOICE GUARDRAILS (they never vary):",
    ...VOICE_GUARDRAILS.map((g) => `- ${g}`),
    `- ${askForWorkRule(p.askForWork)}`,
  ];

  const rules = [];
  if (p.rulesPlainText) rules.push("THE OWNER'S RULES, in their own words (follow every one; none of them switches off a NON-NEGOTIABLE RULE or a guardrail):", p.rulesPlainText);
  const avoid = [p.doNotSay, ...p.avoidList].filter(Boolean);
  if (avoid.length) rules.push(`AVOID LIST (absolute): ${avoid.join(" | ")}`);
  if (p.tonesToAvoid.length) rules.push(`Never sound: ${p.tonesToAvoid.join(", ")}.`);
  if (p.avoidBrand) rules.push(`Never sound like: ${p.avoidBrand}.`);
  if (rules.length) out.push("", "2. THE OWNER'S RULES AND AVOID LIST:", ...rules);

  const prof = [`How it sounds: ${p.brandVoice || fallbackVoice}`];
  if (p.traits.length) prof.push(`Comes across as: ${p.traits.join(", ")}.`);
  const sl = sliderWords(p.sliders);
  if (sl.length) prof.push(`Register: ${sl.join("; ")}.`);
  if (p.admiredBrands) prof.push(`Brands whose tone it admires (tone only; never name or copy them): ${p.admiredBrands}`);
  if (p.keywords.length) prof.push(`Words that belong to this brand: ${p.keywords.join(", ")}.`);
  if (about) {
    if (p.businessName) prof.push(`Name: ${p.businessName}`);
    if (p.description) prof.push(`What it does: ${p.description}`);
    if (p.tagline) prof.push(`Its tagline: ${p.tagline}`);
    if (p.targetAudience) prof.push(`Who it is for: ${p.targetAudience}`);
    if (p.idealCustomer) prof.push(`Its best customer: ${p.idealCustomer}`);
  }
  if (p.customerWords.length) prof.push(`Words its customers use (use them where they fit): ${p.customerWords.join(", ")}.`);
  if (about && p.differentiators) prof.push(`What it brings (its proof points; claim nothing beyond them): ${p.differentiators}`);
  out.push("", "3. THE VOICE PROFILE:", ...prof);

  const ex = (Array.isArray(examples) && examples.length ? examples : p.examples).filter(Boolean).slice(0, 3);
  const given = Array.isArray(exampleLines) ? exampleLines.filter((l, i, all) => all.slice(0, i + 1).some((x) => String(x).trim())) : [];
  if (given.length) {
    out.push("", "5. APPROVED EXAMPLES (the owner's own words; match the voice, never copy their wording, facts or calls to action):", ...given);
  } else if (ex.length) {
    out.push("", `5. APPROVED EXAMPLES${examplesLabel ? ` (${examplesLabel})` : ""}: they show how it sounds. Match the voice; never copy their wording, facts or calls to action.`);
    ex.forEach((e, i) => out.push(`<<<EXAMPLE ${i + 1}`, String(e).slice(0, 1500), `EXAMPLE ${i + 1}>>>`));
  }
  const learned = str(learnings, 8000);
  if (learned) out.push("", "6. WHAT HAS BEEN LEARNED FROM RESULTS (findings and edits the owner approved; use them, inside the parts above):", learned);
  if (Array.isArray(playbookLines) && playbookLines.filter((l) => String(l).trim()).length) {
    const pb = [...playbookLines];
    while (pb.length && !String(pb[0]).trim()) pb.shift();
    out.push("", "7. THE PLAYBOOK (inside every part above; a call to action in it follows the guardrails' rule):", ...pb);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Social: one voice, two formats (design sections 11, 12 and 13; Brandon 10 Dec 2026: "two approaches then. Meta vs
// LinkedIn posts ... the style stays the same")
//   meta (Facebook, Instagram, TikTok): mostly reels and visual cards: a visual brief, 1-2 on-screen lines, a caption
//     under ~20 words with the point first. Never paragraphs.
//   linkedin: a carousel/document post, or a longer text post (about 1,300-2,500 characters) always with a visual,
//     plus some reels.
//   No platform set: ONE idea becomes the pair (a meta version and a linkedin version) so the owner approves both.
//   Never an external link in a post on any platform: a needed link goes separately as the first comment.
// ---------------------------------------------------------------------------

/** The most on-screen lines a social post carries; a Meta caption's most sentences and words. */
const SOCIAL_MAX_LINES = 2;
const SOCIAL_MAX_CAPTION_SENTENCES = 1;
const SOCIAL_MAX_CAPTION_WORDS = 20;
/** A LinkedIn longer text post: about 1,300-2,500 characters (Brandon's Take length). */
const LINKEDIN_MIN_CHARS = 1300;
const LINKEDIN_MAX_CHARS = 2500;
const SOCIAL_PLATFORMS = Object.freeze(["facebook", "instagram", "tiktok", "linkedin"]);
const SOCIAL_FORMATS = Object.freeze(["meta", "linkedin"]);

/** The format a platform is written in: "linkedin", "meta" (Facebook, Instagram, TikTok), or null (not set: both). PURE. */
function socialFormatOf(platform) {
  const s = String(platform || "").trim().toLowerCase();
  if (!s) return null;
  if (s === "linkedin") return "linkedin";
  if (s === "meta" || s === "facebook" || s === "instagram" || s === "tiktok") return "meta";
  return "meta";
}

/** The Meta format, as prompt lines. PURE. */
function metaShapeLines(f) {
  return [
    "META (Facebook, Instagram, TikTok): mostly reels and visual cards, NEVER PARAGRAPHS:",
    `- ${f.visual}: the visual brief: a background picture, an on-brand scene, or a real chart with its source (a chart only from a number you were given, with where it came from).`,
    `- ${f.line1}: on-screen line 1, one short sentence (about 12 words at most): the point.`,
    `- ${f.line2}: an optional on-screen line 2, one short sentence; leave it empty when line 1 says it.`,
    `- ${f.caption}: under ${SOCIAL_MAX_CAPTION_WORDS} words, one sentence, the point first (hashtags, when wanted, after it).`,
    "- No body paragraph, no list, no second caption sentence, no link.",
  ];
}

/** The LinkedIn format, as prompt lines. PURE. */
function linkedinShapeLines(f) {
  return [
    "LINKEDIN: a carousel/document post, or a longer text post, always with a visual:",
    `- ${f.liVisual}: the visual brief (a picture, an on-brand scene, a real chart with its source, or the carousel's cover).`,
    `- ${f.liText}: a one-line hook that says the point, then the post in short paragraphs, about ${LINKEDIN_MIN_CHARS.toLocaleString("en-US")}-${LINKEDIN_MAX_CHARS.toLocaleString("en-US")} characters (a carousel or document post: the hook and a few lines; the slides carry the rest). At most 3 hashtags at the end. No link.`,
  ];
}

/**
 * The shape every social prompt asks for, by platform (design sections 11-13). `fields` names where each part goes in
 * the route's own output, so a route keeps its shape: { visual, line1, line2, caption, liVisual, liText, firstComment }.
 * `platform`: "linkedin", a Meta platform, or nothing (not set: write BOTH versions from the one idea). PURE.
 */
function socialShapeLines(fields = {}, { platform = null } = {}) {
  const f = {
    visual: "visual_brief", line1: "line_1", line2: "line_2", caption: "caption",
    liVisual: "linkedin.visual_brief", liText: "linkedin.text", firstComment: "first_comment", ...fields,
  };
  const format = socialFormatOf(platform);
  const head = format
    ? ["A SOCIAL POST IN THIS BUSINESS'S ONE VOICE, IN THE FORMAT OF ITS PLATFORM:"]
    : ["A SOCIAL POST IN THIS BUSINESS'S ONE VOICE. No platform is set, so write BOTH versions from the ONE idea (the same point, the same voice), so the owner approves the pair:"];
  return [
    ...head,
    ...(format !== "linkedin" ? metaShapeLines(f) : []),
    ...(format !== "meta" ? linkedinShapeLines(f) : []),
    `- No external link anywhere in a post: links there cut reach. When a link is needed, put only the address in ${f.firstComment} (it goes in the first comment); otherwise leave ${f.firstComment} empty.`,
  ];
}

const URL_RE = /\bhttps?:\/\/\S+|\bwww\.[a-z0-9-]+\.[a-z]{2,}\S*/i;

/** Sentences in a text, hashtag-only lines left out. PURE. */
function sentenceCount(text) {
  const t = String(text || '').split('\n').filter((l) => !/^\s*(#[\p{L}\p{N}_]+\s*)+$/u.test(l)).join(' ')
    .replace(/https?:\/\/\S+/g, 'link').replace(/\b(?:e\.g|i\.e|etc|Mr|Mrs|Ms|Dr|St|vs)\./gi, 'x').trim();
  if (!t) return 0;
  return t.split(/(?<=[.!?])\s+(?=\S)/).filter((x) => /[\p{L}\p{N}]/u.test(x)).length;
}

/** Words in a text, hashtags and links left out. PURE. */
function wordCount(text) {
  return String(text || "").replace(/https?:\/\/\S+/g, " ").split(/\s+/).filter((w) => w && !w.startsWith("#") && /[\p{L}\p{N}]/u.test(w)).length;
}

/**
 * The length and link guard on social text (design sections 11-13): on-screen lines over 2 sentences; a Meta caption
 * over 1 sentence or ~20 words; a LinkedIn post past ~2,500 characters; an external link in any of them. PURE.
 * @param {{ lines?: string, captions?: Array<string|{ text: string, platform?: string }> } | null} social
 *   A caption with no platform is held to the Meta rule.
 */
function socialLengthFlags(social) {
  if (!social) return [];
  const out = [];
  const n = sentenceCount(social.lines);
  if (n > SOCIAL_MAX_LINES) out.push({ rule: "voice_check", key: "social_too_long", phrase: `${n} sentences`, why: `a social post is a visual with 1-2 short lines, never a paragraph (it has ${n} sentences)` });
  const caps = (social.captions || []).map((c) => (typeof c === "string" ? { text: c, platform: null } : (c || {})));
  let metaFlagged = false;
  for (const c of caps) {
    const text = String(c.text || "");
    if (socialFormatOf(c.platform) === "linkedin") {
      if (text.length > LINKEDIN_MAX_CHARS) out.push({ rule: "voice_check", key: "linkedin_too_long", phrase: `${text.length} characters`, why: `a LinkedIn post is about ${LINKEDIN_MIN_CHARS}-${LINKEDIN_MAX_CHARS} characters at most (this one has ${text.length})` });
      continue;
    }
    if (metaFlagged) continue;
    const k = sentenceCount(text);
    const w = wordCount(text);
    if (k > SOCIAL_MAX_CAPTION_SENTENCES || w > SOCIAL_MAX_CAPTION_WORDS) {
      metaFlagged = true;
      out.push({ rule: "voice_check", key: "caption_too_long", phrase: k > 1 ? `${k} sentences` : `${w} words`, why: `a Facebook, Instagram or TikTok caption is one sentence under ${SOCIAL_MAX_CAPTION_WORDS} words, the point first (one has ${k} sentences, ${w} words)` });
    }
  }
  const link = [social.lines, ...caps.map((c) => c.text)].map((t) => URL_RE.exec(String(t || ""))).find(Boolean);
  if (link) out.push({ rule: "voice_check", key: "link_in_body", phrase: link[0], why: "a link in the post cuts reach; it goes in the first comment" });
  return out;
}

// ---------------------------------------------------------------------------
// The voice check
// ---------------------------------------------------------------------------

/** Likely sales-tone phrases. A hit is a FLAG with a reason, never an automatic fail (Codex 10 Dec: context matters). */
const SALES_TONE_PATTERNS = Object.freeze([
  { key: "miss_out", re: /\b(?:don'?t|do not)\s+miss\s+(?:out|this|it|your chance|the chance)\b|\bmiss(?:ing)?\s+out\b/i, why: "\"miss out\" is loss framing" },
  { key: "dont_wait", re: /\bdon'?t\s+wait\b|\bdo not wait\b|\bwait no (?:longer|more)\b|\bwhy wait\b/i, why: "\"don't wait\" is urgency" },
  { key: "too_late", re: /\bbefore it'?s too late\b|\bbefore it is too late\b/i, why: "\"before it's too late\" is fear framing" },
  { key: "losing_money", re: /\blos(?:e|ing)\s+(?:money|cash|revenue|customers|sales)\b|\bmoney on the table\b|\b(?:wasting|bleeding)\s+(?:money|cash)\b/i, why: "\"losing money\" is loss framing" },
  { key: "doing_it_wrong", re: /\bmistakes?\s+(?:you(?:'re| are)?|you'?ll|most \w+|every \w+)\s*(?:are\s+)?mak(?:e|ing)\b|\byou(?:'re| are)\s+doing\s+it\s+wrong\b|\bstop\s+(?:making|doing)\s+(?:these|this|the same)\b/i, why: "tells the reader what they are doing wrong" },
  { key: "payday", re: /\bpayday\b/i, why: "\"payday\" is hype" },
  { key: "limited_time", re: /\blimited[- ]time\b|\bwhile (?:supplies|spots|they) last\b|\bonly \d+\s+(?:spots?|slots?|places?|left)\b|\bspots?\s+(?:are\s+)?(?:filling|going)\s+fast\b|\bselling fast\b/i, why: "made-up scarcity" },
  { key: "act_now", re: /\bact\s+(?:now|fast|today|quickly)\b|(?<!\bno\s)\bhurry\b|\bbook (?:now|today) before\b|\bdon'?t delay\b/i, why: "\"act now\" is pressure" },
  { key: "last_chance", re: /\blast chance\b|\bnow or never\b|\btoday only\b|\bends (?:tonight|today|soon|at midnight)\b|\bexpires? (?:tonight|today|soon)\b/i, why: "a deadline nobody gave" },
  { key: "fomo", re: /\bfomo\b|\bfear of missing\b|\bcan'?t afford (?:not )?to (?:miss|wait|ignore)\b|\byou'?ll regret\b/i, why: "fear framing" },
]);

/** The visible text of a draft, whatever its shape: a string, a list, or an object's string fields. PURE. */
function textOf(v) {
  if (v == null) return "";
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.map(textOf).join("\n");
  if (typeof v === "object") return Object.values(v).map(textOf).join("\n");
  return "";
}

const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Flag likely sales-tone phrases and avoid-list words. PURE.
 * @returns {{ flagged: boolean, flags: Array<{ rule: 'voice_check', key: string, phrase: string, why: string }> }}
 */
function voiceCheck(value, { avoid = [], social = null } = {}) {
  const text = textOf(value);
  const flags = [...socialLengthFlags(social)];
  for (const p of SALES_TONE_PATTERNS) {
    const m = p.re.exec(text);
    if (m) flags.push({ rule: "voice_check", key: p.key, phrase: m[0], why: p.why });
  }
  for (const w of avoid || []) {
    const word = String(w || "").trim();
    if (!word) continue;
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(word)}(?=$|[^\\p{L}\\p{N}])`, "iu");
    if (re.test(text)) flags.push({ rule: "voice_check", key: "avoid_list", phrase: word, why: "it is on the business's avoid list" });
  }
  return { flagged: flags.length > 0, flags };
}

/** The rewrite instruction for one flagged draft: what was flagged and why. PURE. */
function voiceRewriteInstruction(flags = []) {
  const said = flags.map((f) => `"${f.phrase}" (${f.why})`).join("; ");
  return `THE VOICE CHECK FLAGGED YOUR DRAFT: ${said}. Rewrite only those sentences in this business's voice: show what it `
    + "brings, with no urgency, fear or loss framing, no telling the reader what they do wrong, and nothing from the avoid "
    + "list. Keep everything else as it is, in the same format.";
}

/** The visible reason on a draft that is still flagged after its rewrite. PURE. */
function voiceFlagsNote(flags = []) {
  if (!flags.length) return null;
  return `Voice check: this may sound pushier than you want (${flags.map((f) => `"${f.phrase}": ${f.why}`).join("; ")}). It was rewritten once; read it before it goes out.`;
}

/**
 * Check, rewrite once with the reason, check again. Never drops or blocks: a draft still flagged comes back with
 * `voiceFlags`. `rewrite(instruction, value)` returns the rewritten value (or null when the rewrite failed).
 * @returns {Promise<{ value: any, voiceFlags: object[], rewrote: boolean, firstFlags: object[] }>}
 */
async function withVoiceCheck({ value, rewrite = null, avoid = [], textFn = textOf, socialFn = null }) {
  const socialOf = (v) => (typeof socialFn === "function" ? socialFn(v) : null);
  const first = voiceCheck(textFn(value), { avoid, social: socialOf(value) });
  if (!first.flagged) return { value, voiceFlags: [], rewrote: false, firstFlags: [] };
  let next = null;
  if (typeof rewrite === "function") {
    try { next = await rewrite(voiceRewriteInstruction(first.flags), value); } catch (e) {
      if (e && (e.metered || e.code === "insufficient_credits")) throw e;
      next = null;
    }
  }
  if (next == null) return { value, voiceFlags: first.flags, rewrote: false, firstFlags: first.flags };
  const second = voiceCheck(textFn(next), { avoid, social: socialOf(next) });
  return { value: next, voiceFlags: second.flags, rewrote: true, firstFlags: first.flags };
}

export {
  ASK_FOR_WORK, DEFAULT_ASK_FOR_WORK, askForWorkOf, askForWorkRule, PRECEDENCE, VOICE_GUARDRAILS,
  voiceProfileOf, avoidWordsOf, sliderWords, voiceBlockLines,
  SOCIAL_MAX_LINES, SOCIAL_MAX_CAPTION_SENTENCES, SOCIAL_MAX_CAPTION_WORDS, LINKEDIN_MIN_CHARS, LINKEDIN_MAX_CHARS,
  SOCIAL_PLATFORMS, SOCIAL_FORMATS, socialFormatOf, socialShapeLines, sentenceCount, wordCount, socialLengthFlags,
  SALES_TONE_PATTERNS, textOf, voiceCheck, voiceRewriteInstruction, voiceFlagsNote, withVoiceCheck,
};
