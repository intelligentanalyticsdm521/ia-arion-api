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
  // Round 2 (10 Dec 2026 real-output test): the old rule quoted a sample closing sentence and the model copied it word
  // for word into 3 of 4 drafts. The invitation is described, never quoted.
  return "How this business asks for work: QUIETLY. At most one soft invitation, as a plain closing line written fresh in "
    + "this business's own words: it says the business is around if the reader wants it, without telling them to act, "
    + "without a deadline and without announcing that there is no pressure. Leaving it out is fine.";
}

/**
 * How approved examples are read (round 2, 10 Dec 2026: two drafts turned an example's details into facts about the
 * business, "we time our work to the soil"). Examples show HOW it sounds, never WHAT is true.
 */
const EXAMPLES_RULE = "They show HOW this business sounds (sentence length, rhythm, plainness, word choice) and nothing "
  + "else. They are NOT a source of facts: never take a claim, a method, a detail, a season or a phrase from them, and "
  + "never repeat their sentences. What is true about the business comes only from section 3 and the task.";

/** The guardrails (design section 4). They never vary by style. */
const VOICE_GUARDRAILS = Object.freeze([
  "No urgency, fear or loss framing: no \"don't miss out\", \"don't wait\", \"before it's too late\", \"you're losing money\", "
    + "\"mistakes you're making\", \"payday\" hype, \"limited time\", \"act now\", no made-up scarcity, and no seasonal or "
    + "soft deadline (\"before the freeze\", \"before winter\", \"before the rush\", \"book today\"). Facts can frame "
    + "by fear too: failure, closure or loss figures used to set the piece up (\"half are gone in five years\") are fear "
    + "framing, wherever they come from.",
  // D-IDA-BLOG-OPENS-ON-FAILURE-STATS (12 Dec 2026): IA's playbook asks the opening for "a specific, concrete fact ... with
  // real numbers"; with no rule for WHICH fact, a monthly-numbers blog opened on business-closure rates. The opening is
  // the reader's own situation; a fact the playbook asks for is chosen to describe it.
  "Open on the reader's own situation, in this business's voice: what they are working on or what they see in a normal "
    + "week, said plainly and without blame, then what helps. When the playbook asks the opening for a fact or a number, "
    + "pick a fact it allows (sourced, about the topic) that describes that situation, never a new claim about the business.",
  "Show what the business brings: what it does, how it decides, what it has built, learned or seen. Never tell the reader "
    + "what they are doing wrong, what they need, or what their home or business needs; no guilt (\"we miss you\").",
  "No pressure by denial: never write \"no pressure\", \"no strings attached\" or \"no obligation\"; quiet writing does not "
    + "announce that it is quiet.",
  "Claims about the business (what it does, how it works, its methods, timing, results, customers, people) come ONLY from "
    + "the voice profile's \"What it does\", \"Its tagline\", \"What it sells\", \"What it brings\" and \"Proof the owner "
    + "allows\", and from the services, offers and proof named in the task. If a claim is not written there, leave it out. The approved examples are never a source of facts.",
  "The avoid list is absolute: none of its words, phrases or tones, in any form.",
  "Write every sentence fresh: never copy a sentence from these instructions or from the approved examples.",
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
function voiceProfileOf({ brief = null, flat = null, toneRow = null, calibration = null } = {}) {
  const get = (k) => {
    if (flat && flat[k] != null && flat[k] !== "") return flat[k];
    if (k === "businessName") return brief?.borrowed?.businessName ?? null;
    const f = brief?.fields?.[k];
    return f && f.set === true ? f.value : null;
  };
  // IDA voice phase 2 (10 Dec 2026): the calibration (lumen.voice_calibration) and its interview answers. What the
  // Brief or the Voice page already says wins; the interview fills what is empty, and its avoid words join the list.
  const cal = calibrationOf(calibration);
  const iv = cal ? cal.interview : null;
  const tone = parseJson(toneRow?.tone) || {};
  // The sliders: the JSON, else the columns Brand Intake mirrors them into (migration 066).
  const sliders = tone.sliders && typeof tone.sliders === "object" ? tone.sliders : {
    casual_formal: toneRow?.slider_casual_formal, affordable_premium: toneRow?.slider_affordable_premium,
    traditional_modern: toneRow?.slider_traditional_modern, local_corporate: toneRow?.slider_local_corporate,
  };
  const avoidList = list(tone.avoid_list || tone.avoidList).map((raw) => {
    const m = /^(.+?)\s*(?:->|=>)\s*(.+)$/.exec(raw);
    return m ? `${m[1].trim()} (say "${m[2].trim()}" instead)` : raw;
  });
  const autoSeeded = String(toneRow?.source || "") === "auto_seeded";
  const rawExamples = parseJson(toneRow?.examples);
  const examples = autoSeeded ? [] : list(Array.isArray(rawExamples) ? rawExamples : [], 3, 800);
  return {
    askForWork: askForWorkOf(get("askForWork") ?? (iv && iv.ask) ?? null),
    businessName: str(get("businessName"), 200),
    description: str(get("description"), 600),
    tagline: str(get("tagline"), 280),
    targetAudience: str(get("targetAudience"), 400),
    idealCustomer: str(get("idealCustomer"), 400) || str(iv && iv.who, 400),
    differentiators: str(get("differentiators"), 800) || list(tone.differentiators, 5, 200).join("; "),
    customerWords: list(get("customerWords"), 20, 60),
    // Round 2 (10 Dec 2026): what it sells and the proof the owner allows ride in the profile, so every route (the
    // composer and AI Writer too) has true things to say; the round 1 LinkedIn posts padded with invented ones.
    services: list((Array.isArray(get("services")) ? get("services") : []).map((x) => (x && typeof x === "object" ? x.name : x)), 12, 80),
    proof: list((Array.isArray(get("proofAllowed")) ? get("proofAllowed") : []).map((x) => (x && typeof x === "object" ? x.words : x)), 10, 300),
    brandVoice: str(get("brandVoice"), 500),
    rulesPlainText: str(get("rulesPlainText"), 8000),
    doNotSay: str(get("doNotSay"), 2000),
    avoidList: list([...avoidList, ...((iv && iv.avoid) || [])], 40, 120),
    tonesToAvoid: list(tone.tones_to_avoid || toneRow?.tones_to_avoid_csv, 10, 60),
    avoidBrand: str(tone.avoid_brand || toneRow?.avoid_brand_text, 200),
    // The Voice page saves its traits as "attributes" (VoiceProfileEditorModal); Brand Intake as "voice_traits".
    traits: list(tone.voice_traits || tone.attributes || toneRow?.voice_traits_csv, 10, 60).length
      ? list(tone.voice_traits || tone.attributes || toneRow?.voice_traits_csv, 10, 60) : list(iv && iv.across, 3, 60),
    sliders: {
      casual_formal: Number(sliders.casual_formal) || null,
      affordable_premium: Number(sliders.affordable_premium) || null,
      traditional_modern: Number(sliders.traditional_modern) || null,
      local_corporate: Number(sliders.local_corporate) || null,
    },
    admiredBrands: str(tone.admired_brands || toneRow?.admired_brands_text, 300),
    keywords: list([...(Array.isArray(tone.keywords) ? tone.keywords : []), ...(Array.isArray(tone.brand_keywords) ? tone.brand_keywords : [])], 12, 60),
    examples,
    // Phase 2: "I" or "we", what the owner brings (each item OK for social or not) and the ranked styles and looks.
    person: iv && iv.person ? iv.person : null,
    bring: iv ? iv.bring : [],
    calibration: cal,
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
 * @param {object}   [o.style]      the chosen style card for this draft ({ key, name, what }); phase 2
 * @param {string}   [o.channel]    "social" | "blog": with no `style`, one is picked from the owner's ranking by weight
 * @param {function} [o.random]     the picker's random source (a test passes a fixed one)
 * @param {string}   [o.lastStyleKey] the style this channel used last (never twice in a row when there is a choice)
 */
function voiceBlockLines(profile, {
  examples = null, examplesLabel = null, exampleLines = null, learnings = null, playbookLines = [],
  fallbackVoice = "Plain, specific and calm. Short sentences. No hype.", about = true,
  style = null, channel = null, random = Math.random, lastStyleKey = null,
} = {}) {
  const p = profile || voiceProfileOf();
  const chosen = style || (channel ? pickStyle(p, channel, { random, lastStyleKey }) : null);
  const out = [
    "HOW THIS BUSINESS SOUNDS. Read it in this order; where two parts disagree, the earlier part wins:",
    PRECEDENCE.map((x, i) => `${i + 1} ${x}`).join(", ") + ".",
    "Nothing later (an example, a learning, the playbook, an older post) brings back urgency, pressure, fear or loss framing, or a call to action this business did not ask for; where the playbook asks for a fact, part 1 decides which fact.",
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
  // Phase 2: what the owner sent back while ranking samples, and the topics they would not post about.
  const cal = p.calibration;
  if (cal && cal.avoidNotes.length) rules.push(`While ranking sample posts the owner sent these back; avoid what they describe: ${cal.avoidNotes.join(" | ")}`);
  if (cal && cal.skippedTopics.length) rules.push(`Topics the owner would not post about (never plan or write on them): ${cal.skippedTopics.join(" | ")}`);
  if (rules.length) out.push("", "2. THE OWNER'S RULES AND AVOID LIST:", ...rules);

  const prof = [`How it sounds: ${p.brandVoice || fallbackVoice}`];
  if (p.traits.length) prof.push(`Comes across as: ${p.traits.join(", ")}.`);
  const sl = sliderWords(p.sliders);
  if (sl.length) prof.push(`Register: ${sl.join("; ")}.`);
  if (p.admiredBrands) prof.push(`Brands whose tone it admires (tone only; never name or copy them): ${p.admiredBrands}`);
  if (p.keywords.length) prof.push(`Words that belong to this brand: ${p.keywords.join(", ")}.`);
  if (p.person) prof.push(`It talks about itself as ${PERSON_WORDS[p.person] || PERSON_WORDS.we}.`);
  if (about) {
    if (p.businessName) prof.push(`Name: ${p.businessName}`);
    if (p.description) prof.push(`What it does: ${p.description}`);
    if (p.tagline) prof.push(`Its tagline: ${p.tagline}`);
    if (p.targetAudience) prof.push(`Who it is for: ${p.targetAudience}`);
    if (p.idealCustomer) prof.push(`Its best customer: ${p.idealCustomer}`);
  }
  if (p.customerWords.length) prof.push(`Words its customers use (use them where they fit): ${p.customerWords.join(", ")}.`);
  if (about && p.services && p.services.length) prof.push(`What it sells: ${p.services.join(", ")}.`);
  if (about && p.differentiators) prof.push(`What it brings (its proof points; claim nothing beyond them): ${p.differentiators}`);
  if (about && p.proof && p.proof.length) prof.push(`Proof the owner allows (use these as written; add none): ${p.proof.join(" | ")}`);
  if (about && Array.isArray(p.bring) && p.bring.length) {
    const ok = p.bring.filter((b) => b.social).map((b) => b.text);
    const off = p.bring.filter((b) => !b.social).map((b) => b.text);
    if (ok.length) prof.push(`What it brings, in the owner's words (fine anywhere): ${ok.join(" | ")}`);
    if (off.length) prof.push(`What it brings, NOT for social posts (blog and email only): ${off.join(" | ")}`);
  }
  out.push("", "3. THE VOICE PROFILE:", ...prof);
  if (chosen) out.push("", ...styleBlockLines(chosen));

  const ex = (Array.isArray(examples) && examples.length ? examples : p.examples).filter(Boolean).slice(0, 3);
  const given = Array.isArray(exampleLines) ? exampleLines.filter((l, i, all) => all.slice(0, i + 1).some((x) => String(x).trim())) : [];
  if (given.length) {
    out.push("", `5. APPROVED EXAMPLES (the owner's own words). ${EXAMPLES_RULE}`, ...given);
  } else if (ex.length) {
    out.push("", `5. APPROVED EXAMPLES${examplesLabel ? ` (${examplesLabel})` : ""}. ${EXAMPLES_RULE}`);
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
/** Under this a LinkedIn longer post is flagged as too short (round 2: 896 and 1,077 characters came back unflagged). */
const LINKEDIN_FLAG_UNDER_CHARS = 1300;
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

/** The LinkedIn format, as prompt lines. `short`: the owner asked for a short post. PURE. */
function linkedinShapeLines(f, { short = false } = {}) {
  const range = `${LINKEDIN_MIN_CHARS.toLocaleString("en-US")}-${LINKEDIN_MAX_CHARS.toLocaleString("en-US")}`;
  return [
    "LINKEDIN: a carousel/document post, or a longer text post, always with a visual:",
    `- ${f.liVisual}: the visual brief (a picture, an on-brand scene, a real chart with its source, or the carousel's cover).`,
    short
      ? `- ${f.liText}: the owner asked for a SHORT LinkedIn post: a one-line hook that says the point, then a few short lines. At most 3 hashtags at the end. No link.`
      : `- ${f.liText}: a one-line hook of its own (not the Meta caption again) that says the point, then the post in short paragraphs. It MUST be ${range} characters (about 220-420 words): a post under ${LINKEDIN_MIN_CHARS.toLocaleString("en-US")} characters is wrong. The length comes from explaining what the business does, how and why, from its profile and proof points; never from invented detail or general advice. (A carousel or document post: the hook and a few lines; the slides carry the rest.) At most 3 hashtags at the end. No link.`,
  ];
}

/**
 * The shape every social prompt asks for, by platform (design sections 11-13). `fields` names where each part goes in
 * the route's own output, so a route keeps its shape: { visual, line1, line2, caption, liVisual, liText, firstComment }.
 * `platform`: "linkedin", a Meta platform, or nothing (not set: write BOTH versions from the one idea). PURE.
 */
function socialShapeLines(fields = {}, { platform = null, linkedinShort = false, visualPreference = null } = {}) {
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
    ...(format !== "meta" ? linkedinShapeLines(f, { short: linkedinShort }) : []),
    // Phase 2: the owner's ranked looks steer the visual brief, as a preference only.
    ...(visualPreference ? [`- For the visual brief: ${visualPreference}`] : []),
    `- No external link anywhere in a post: links there cut reach. When a link is needed, put only the address in ${f.firstComment} (it goes in the first comment); otherwise leave ${f.firstComment} empty.`,
  ];
}

const URL_RE = /\bhttps?:\/\/\S+|\bwww\.[a-z0-9-]+\.[a-z]{2,}\S*/i;

/** Sentences in a text, hashtags left out (a hashtag-only line, or the run of hashtags that ends a line). PURE. */
function sentenceCount(text) {
  const t = String(text || '').split('\n').filter((l) => !/^\s*(#[\p{L}\p{N}_]+\s*)+$/u.test(l))
    .map((l) => l.replace(/(?:\s+#[\p{L}\p{N}_]+)+\s*$/u, '')).join(' ')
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
function socialLengthFlags(social, { linkedinShortOk = false } = {}) {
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
      else if (!linkedinShortOk && text.trim() && text.length < LINKEDIN_FLAG_UNDER_CHARS) out.push({ rule: "voice_check", key: "linkedin_too_short", phrase: `${text.length} characters`, why: `a LinkedIn longer post is ${LINKEDIN_MIN_CHARS}-${LINKEDIN_MAX_CHARS} characters (this one has ${text.length}); short only when the owner asked for it` });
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

/**
 * Likely sales-tone phrases. A hit is a FLAG with a reason, never an automatic fail (Codex 10 Dec: context matters).
 * Round 2 (10 Dec 2026 real-output test): the first ten caught none of "before the freeze", "your yard needs us",
 * "no pressure", "no strings attached", "we miss you" or "book today"; the last five keys are for those.
 */
const SALES_TONE_PATTERNS = Object.freeze([
  { key: "miss_out", re: /\b(?:don'?t|do not)\s+miss\s+(?:out|this|it|your chance|the chance)\b|\bmiss(?:ing)?\s+out\b/i, why: "\"miss out\" is loss framing" },
  { key: "dont_wait", re: /\bdon'?t\s+wait\b|\bdo not wait\b|\bwait no (?:longer|more)\b|\bwhy wait\b/i, why: "\"don't wait\" is urgency" },
  { key: "too_late", re: /\bbefore it'?s too late\b|\bbefore it is too late\b/i, why: "\"before it's too late\" is fear framing" },
  { key: "losing_money", re: /\blos(?:e|ing)\s+(?:money|cash|revenue|customers|sales)\b|\bmoney on the table\b|\b(?:wasting|bleeding)\s+(?:money|cash)\b/i, why: "\"losing money\" is loss framing" },
  { key: "doing_it_wrong", re: /\bmistakes?\s+(?:you(?:'re| are)?|you'?ll|most \w+|every \w+)\s*(?:are\s+)?mak(?:e|ing)\b|\byou(?:'re| are)\s+doing\s+it\s+wrong\b|\bstop\s+(?:making|doing)\s+(?:these|this|the same)\b|\bmake\s+the\s+(?:same\s+)?mistake\s+of\b/i, why: "tells the reader what they are doing wrong" },
  { key: "payday", re: /\bpayday\b/i, why: "\"payday\" is hype" },
  { key: "limited_time", re: /\blimited[- ]time\b|\bwhile (?:supplies|spots|they) last\b|\bonly \d+\s+(?:spots?|slots?|places?|left)\b|\bspots?\s+(?:are\s+)?(?:filling|going)\s+(?:up\s+)?fast\b|\bselling fast\b/i, why: "made-up scarcity" },
  { key: "act_now", re: /\bact\s+(?:now|fast|today|quickly)\b|(?<!\bno\s)\bhurry\b|\bbook (?:now|today) before\b|\bdon'?t delay\b/i, why: "\"act now\" is pressure" },
  { key: "last_chance", re: /\blast chance\b|\bnow or never\b|\btoday only\b|\bends (?:tonight|today|soon|at midnight)\b|\bexpires? (?:tonight|today|soon)\b/i, why: "a deadline nobody gave" },
  { key: "fomo", re: /\bfomo\b|\bfear of missing\b|\bcan'?t afford (?:not )?to (?:miss|wait|ignore)\b|\byou'?ll regret\b/i, why: "fear framing" },
  { key: "soft_deadline", re: /\bbefore\s+(?:the\s+)?(?:(?:first\s+)?(?:hard\s+)?(?:freeze|frost|snow(?:fall)?|cold snap)|ground\s+(?:freezes|hardens)|winter(?:\s+(?:sets in|hits|arrives|comes))?|the\s+(?:rush|busy season|holidays?\s+rush)|spots?\s+(?:fill|run out|are gone)|(?:it|they)(?:'s| is|'re| are)\s+gone|prices?\s+(?:go|goes)\s+up|the\s+season\s+ends|(?:it|the\s+\w+)\s+(?:gets|get)\s+worse)\b/i, why: "a seasonal or soft deadline is pressure the business did not ask for" },
  { key: "now_today", re: /\b(?:book|call|schedule|scheduling|booking|order|sign up|reserve|claim|grab|buy|reply|text us|contact us|reach out|get (?:yours|started|on the (?:list|schedule)))\b[^.!?\n]{0,30}?\b(?:now|today|tonight|right away|asap|immediately)\b|\b(?:this week|this weekend|today|tonight)\s+only\b|\bright now\b/i, why: "\"now\" or \"today\" with an ask is urgency" },
  { key: "needs_us", re: /\byour\s+(?:[\p{L}'-]+\s+){0,2}needs?\s+(?:us|you|attention|help|work|this|it|either|one|a|an|some|our)\b|(?<!\b(?:everything|all|what|whatever|anything)\s)\byou\s+(?:really\s+|definitely\s+|probably\s+|may\s+|might\s+)?need\s+(?:to|a|an|our|us|this|some|help)\b/iu, why: "tells the reader what they or their place need (need framing)" },
  { key: "guilt", re: /\bwe(?:'ve|\s+have)?\s+miss(?:ed)?\s+you\b|\bhaven'?t\s+(?:heard from|seen)\s+you\b|\bwhere have you been\b|\bit'?s been too long\b/i, why: "guilt framing" },
  { key: "pressure_denial", re: /\bno\s+(?:pressure|strings(?:\s+attached)?|obligation|commitment|hard sell|catch|guilt(?:[\s-]+trip(?:ping)?)?)\b|\bzero pressure\b|\bwithout\s+(?:any\s+)?(?:pressure|obligation)\b/i, why: "announcing \"no pressure\" is a sales habit; quiet writing does not say it" },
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

// ---------------------------------------------------------------------------
// Copied text (round 2: the sample closing line was copied word for word into 3 of 4 drafts; an approved example's
// sentence came back as a fact). Six words in a row taken from the prompt's own instructions or from an approved
// example is a flag.
// ---------------------------------------------------------------------------

const ECHO_WORDS = 6;
const normWords = (t) => String(t || "").toLowerCase().replace(/[‘’]/g, "'")
  .replace(/[^\p{L}\p{N}' ]+/gu, " ").split(/\s+/).filter(Boolean);

/** The fixed instruction text the voice block and the social shape put in every prompt. */
let _instructionTexts = null;
function instructionTexts() {
  if (!_instructionTexts) {
    _instructionTexts = [
      ...VOICE_GUARDRAILS, ...ASK_FOR_WORK.map((a) => askForWorkRule(a)), EXAMPLES_RULE,
      ...socialShapeLines({}, {}), ...socialShapeLines({}, { platform: "linkedin" }),
    ];
  }
  return _instructionTexts;
}

/** The first run of ECHO_WORDS words the draft shares with a source, extended to its full length; null when none. PURE. */
function sharedRun(draftWords, sources) {
  const grams = new Map();
  for (const src of sources) {
    const w = normWords(src);
    for (let i = 0; i + ECHO_WORDS <= w.length; i += 1) grams.set(w.slice(i, i + ECHO_WORDS).join(" "), true);
  }
  if (!grams.size) return null;
  for (let i = 0; i + ECHO_WORDS <= draftWords.length; i += 1) {
    if (!grams.has(draftWords.slice(i, i + ECHO_WORDS).join(" "))) continue;
    let j = i + ECHO_WORDS;
    while (j < draftWords.length && grams.has(draftWords.slice(j - ECHO_WORDS + 1, j + 1).join(" "))) j += 1;
    return draftWords.slice(i, j).join(" ");
  }
  return null;
}

/**
 * Sentences copied from the prompt's own instructions or from an approved example. PURE.
 * @param {string} text
 * @param {{ instructions?: string[], examples?: string[] }} [echo] extra instruction text; the examples the prompt showed
 */
function echoFlags(text, { instructions = [], examples = [] } = {}) {
  const words = normWords(text);
  const out = [];
  const fromPrompt = sharedRun(words, [...instructionTexts(), ...(instructions || [])]);
  if (fromPrompt) out.push({ rule: "voice_check", key: "copied_instruction", phrase: fromPrompt, why: "copied word for word from the writing instructions, not written fresh" });
  const fromExample = sharedRun(words, (examples || []).filter((e) => typeof e === "string"));
  if (fromExample) out.push({ rule: "voice_check", key: "copied_example", phrase: fromExample, why: "taken from an approved example: examples show how the business sounds, they are not facts or lines to reuse" });
  return out;
}

/**
 * Flag likely sales-tone phrases, avoid-list words, social length and links, and copied text. PURE.
 * @returns {{ flagged: boolean, flags: Array<{ rule: 'voice_check', key: string, phrase: string, why: string }> }}
 */
function voiceCheck(value, { avoid = [], social = null, echo = null, linkedinShortOk = false } = {}) {
  const text = textOf(value);
  const flags = [...socialLengthFlags(social, { linkedinShortOk })];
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
  flags.push(...echoFlags(text, echo || {}));
  return { flagged: flags.length > 0, flags };
}

// ---------------------------------------------------------------------------
// The judge (design section 4 "voice gate"; round 2). One small, cheap model call (Haiku class) per draft, only when
// the patterns pass: it reads the draft against the guardrails and the business's own facts and answers
// { pass, reasons }. It never rewrites. LUMEN's brand check (src/lib/brandCheck) is a no-AI style-fit score; it cannot
// tell an invented claim from a true one, so it stays a style signal beside this judge.
// ---------------------------------------------------------------------------

const JUDGE_KINDS = Object.freeze(["pressure", "tells_reader_wrong", "invented_claim", "avoid_list", "copied"]);
const JUDGE_MAX_TOKENS = 600;

/** The facts a draft may claim about the business: the profile's own words plus the route's (services, offers, proof). PURE. */
function factSourcesOf(profile, extra = []) {
  const p = profile || {};
  const out = [];
  if (p.businessName) out.push(`Name: ${p.businessName}`);
  if (p.description) out.push(`What it does: ${p.description}`);
  if (p.tagline) out.push(`Tagline: ${p.tagline}`);
  if (p.targetAudience) out.push(`Who it is for: ${p.targetAudience}`);
  if (p.idealCustomer) out.push(`Best customer: ${p.idealCustomer}`);
  if (p.services && p.services.length) out.push(`What it sells: ${p.services.join(", ")}`);
  if (p.differentiators) out.push(`What it brings (proof points): ${p.differentiators}`);
  if (p.proof && p.proof.length) out.push(`Proof the owner allows: ${p.proof.join(" | ")}`);
  for (const x of extra || []) if (typeof x === "string" && x.trim()) out.push(x.trim());
  return out;
}

/**
 * The judge's prompt. PURE.
 * @param {object} o
 * @param {string} o.text      the draft's visible words
 * @param {object} o.profile   voiceProfileOf()
 * @param {string[]} [o.facts] the route's own facts (services, area, offers, proof) as lines
 * @param {string[]} [o.avoid] avoidWordsOf(profile)
 */
function judgePrompt({ text, profile = null, facts = [], avoid = [] }) {
  const p = profile || {};
  const sources = factSourcesOf(p, facts);
  const system = [
    "You check ONE draft written for a small business against its voice rules. You never rewrite it.",
    "Find only real problems of these kinds:",
    "- pressure: urgency, a deadline or a seasonal deadline (\"before the freeze\"), scarcity, guilt (\"we miss you\"), announcing \"no pressure\"/\"no strings attached\", or an ask stronger than this rule allows: " + askForWorkRule(p.askForWork),
    "- tells_reader_wrong: telling the reader what they do wrong, what they or their home or business need, or warning what goes wrong if they do not act; this includes opening or framing the piece on failure, closure or loss figures (fear by statistics).",
    "- invented_claim: a claim about THIS business (what it does, how it works, its methods, timing, results, customers, people, places) that the SOURCES do not support. General facts about the topic that are not claims about the business are fine. A claim the sources support in other words is fine.",
    avoid.length ? `- avoid_list: any of these words or phrases: ${avoid.join(" | ")}` : "- avoid_list: (none saved)",
    // Round 2 calibration (10 Dec 2026 real output): the judge failed a plain "It's been a while" in two win-backs,
    // which the win-back instruction itself asks for ("acknowledge time has passed without guilt-tripping").
    "NOT problems: plainly saying time has passed since the last visit or order (\"it has been a while\") without "
      + "blaming the reader; a real date the business gave (an order window, a due date); the one ask this rule allows; "
      + "an approved offer stated plainly; the business describing its own work.",
    // 10 Dec 2026 round 4: the judge failed a general trade fact as "telling the reader what is wrong".
    "Inform vs blame: a general fact about the trade that informs the reader is fine (\"Hail damage is not always "
      + "obvious from the driveway\" passes). It is tells_reader_wrong only when it says the reader is doing something "
      + "wrong or failing (\"Most homeowners make the mistake of ignoring their roof\" fails).",
    "",
    "SOURCES (everything true about the business):",
    ...(sources.length ? sources.map((s) => `- ${s}`) : ["- (nothing saved beyond the name)"]),
    "",
    "Answer ONLY one JSON object, no fences: {\"pass\": boolean, \"reasons\": [{\"kind\": one of " + JSON.stringify(JUDGE_KINDS.slice(0, 4)) + ", \"quote\": the exact words from the draft, \"why\": a short reason}]}. pass is true only when reasons is empty. Do not report style preferences.",
  ].join("\n");
  return { system, user: `THE DRAFT:\n<<<\n${String(text || "").slice(0, 12000)}\n>>>` };
}

/** The judge's answer read, or null when it cannot be read (an unreadable judge never fails a draft). PURE. */
function parseJudge(text) {
  let j = null;
  try { const m = String(text || "").match(/\{[\s\S]*\}/); j = m ? JSON.parse(m[0]) : null; } catch { j = null; }
  if (!j || typeof j !== "object") return null;
  const reasons = (Array.isArray(j.reasons) ? j.reasons : [])
    .filter((r) => r && typeof r === "object")
    .map((r) => ({ kind: JUDGE_KINDS.includes(r.kind) ? r.kind : "pressure", quote: String(r.quote || "").slice(0, 300), why: String(r.why || "").slice(0, 300) }))
    .filter((r) => r.quote || r.why)
    .slice(0, 6);
  return { pass: reasons.length === 0 && j.pass !== false, reasons };
}

/** The judge's reasons as voice flags. PURE. */
function judgeFlags(judged) {
  if (!judged || judged.pass) return [];
  return (judged.reasons.length ? judged.reasons : [{ kind: "pressure", quote: "", why: "the judge failed the draft without a reason" }])
    .map((r) => ({ rule: "voice_judge", key: `judge_${r.kind}`, phrase: r.quote, why: r.why }));
}

/**
 * A judge function for withVoiceCheck from a route's own metered call. `call({ system, user, maxTokens })` returns the
 * model's text (Haiku class); the route meters it on its own action with meta.step 'voice_judge'.
 */
function makeJudge({ call, profile = null, facts = [], avoid = [] }) {
  if (typeof call !== "function") return null;
  return async (text) => {
    const p = judgePrompt({ text, profile, facts, avoid });
    return parseJudge(await call({ ...p, maxTokens: JUDGE_MAX_TOKENS }));
  };
}

/**
 * The rewrite instruction for one flagged draft: what was flagged and why. With `linkedin` (the draft has a LinkedIn
 * longer post the owner did not ask to keep short) the post must stay 1,300-2,500 characters: round 3 cut "No pressure"
 * and dropped a 1,326-character post to 1,241. PURE.
 */
function voiceRewriteInstruction(flags = [], { linkedin = false } = {}) {
  const said = flags.map((f) => (f.phrase ? `"${f.phrase}" (${f.why})` : f.why)).join("; ");
  return `THE VOICE CHECK FLAGGED YOUR DRAFT: ${said}. Rewrite only what was flagged, in this business's voice: show what `
    + "it brings, with no urgency, deadline, guilt or \"no pressure\" line, no telling the reader what they do or need, "
    + "nothing from the avoid list, no sentence copied from the instructions or the examples, and no claim about the "
    + "business that its profile does not give (drop the claim rather than reword it). Keep everything else as it is, "
    + "in the same format and length."
    + (linkedin
      ? ` The LinkedIn post must stay ${LINKEDIN_MIN_CHARS.toLocaleString("en-US")}-${LINKEDIN_MAX_CHARS.toLocaleString("en-US")} `
        + "characters: replace removed sentences with substance from the profile (what the business does, how and why, its "
        + "proof points), don't just delete them."
      : "");
}

/** True when a draft carries a LinkedIn longer post with words in it. PURE. */
function hasLinkedinPost(social) {
  return !!(social && (social.captions || []).some((c) => c && typeof c === "object" && socialFormatOf(c.platform) === "linkedin" && String(c.text || "").trim()));
}

/** The visible reason on a draft that is still flagged after its rewrite. PURE. */
function voiceFlagsNote(flags = []) {
  if (!flags.length) return null;
  return `Voice check: this may sound pushier, or claim more, than you want (${flags.map((f) => (f.phrase ? `"${f.phrase}": ${f.why}` : f.why)).join("; ")}). It was rewritten once; read it before it goes out.`;
}

/**
 * Only "not enough credits" stops a draft that was already written (Gate E 12 Dec 2026): a judge or rewrite call
 * that times out, fails at the provider or is held by the plan is treated as no answer, never as a failed draft.
 */
function outOfCredits(e) {
  return !!(e && (e.code === "insufficient_credits" || (e.metered && e.metered.code === "insufficient_credits")));
}

/**
 * Check, rewrite once with the reason, check again. Never drops or blocks: a draft still flagged comes back with
 * `voiceFlags`. `rewrite(instruction, value)` returns the rewritten value (or null when the rewrite failed).
 * `judge(text)` (makeJudge) always reads the FINAL draft, at most 2 calls per draft:
 *   - the first version passes the patterns: the judge reads it; a fail is rewritten once with its reasons, and the
 *     rewrite is pattern-checked and judged again;
 *   - the first version is pattern-flagged: it is rewritten once, and the rewrite is pattern-checked and judged;
 *   - no rewrite is possible: the kept draft is judged.
 * A LinkedIn post's rewrite is told to keep 1,300-2,500 characters (unless the owner asked for short).
 * @returns {Promise<{ value, voiceFlags: object[], rewrote: boolean, firstFlags: object[], judged: object|null, judgeCalls: number }>}
 */
async function withVoiceCheck({ value, rewrite = null, avoid = [], textFn = textOf, socialFn = null, judge = null, echo = null, linkedinShortOk = false }) {
  const socialOf = (v) => (typeof socialFn === "function" ? socialFn(v) : null);
  const check = (v) => voiceCheck(textFn(v), { avoid, social: socialOf(v), echo, linkedinShortOk });
  let judgeCalls = 0;
  const runJudge = async (v) => {
    if (typeof judge !== "function") return null;
    // An answer with no words is never judged (10 Dec 2026: an empty composer reply was judged "pass", a paid call for nothing).
    if (!textOf(textFn(v)).trim()) return null;
    judgeCalls += 1;
    try { return await judge(textOf(textFn(v))); } catch (e) {
      if (outOfCredits(e)) throw e;
      return null;
    }
  };
  const first = check(value);
  let judged = null;
  let reasonFlags = first.flags;
  if (!first.flagged) {
    judged = await runJudge(value);
    if (!judged || judged.pass) return { value, voiceFlags: [], rewrote: false, firstFlags: [], judged, judgeCalls };
    reasonFlags = judgeFlags(judged);
  }
  let next = null;
  if (typeof rewrite === "function") {
    const linkedin = !linkedinShortOk && hasLinkedinPost(socialOf(value));
    try { next = await rewrite(voiceRewriteInstruction(reasonFlags, { linkedin }), value); } catch (e) {
      if (outOfCredits(e)) throw e;
      next = null;
    }
  }
  // The judge always reads the FINAL draft (10 Dec 2026 round 3): a pattern flag on the first draft no longer skips it,
  // so an invented line cannot ride through behind a length or deadline flag. At most 2 judge calls per draft.
  if (next == null) {
    if (judged) return { value, voiceFlags: reasonFlags, rewrote: false, firstFlags: reasonFlags, judged, judgeCalls };
    judged = await runJudge(value);
    return { value, voiceFlags: [...reasonFlags, ...judgeFlags(judged)], rewrote: false, firstFlags: reasonFlags, judged, judgeCalls };
  }
  const second = check(next);
  judged = await runJudge(next);
  const voiceFlags = [...second.flags, ...judgeFlags(judged)];
  return { value: next, voiceFlags, rewrote: true, firstFlags: reasonFlags, judged, judgeCalls };
}

// ---------------------------------------------------------------------------
// IDA voice phase 2: the simple style calibration (10 Dec 2026, reviews/IDA_VOICE_SIMPLE_CALIBRATION_2026-12-10.md,
// approved by Brandon). The owner ranks 5 text styles per topic (social, then blog), then for the social visual and the
// blog featured image two questions: the picture type and the design style. LUMEN (src/lib/voice/calibration.js)
// turns the saved ranks into an order with weights (40/25/15/12/8 to start; ties split their combined weight; close
// calls and ties are low confidence) and stores it in lumen.voice_calibration.state_json (migration 374). Here it is
// READ: a draft picks its style, picture type and design by weight, so drafts vary but lean to the favourites; redo
// notes and skipped topics go on the avoid side. NO PIGEONHOLING (Brandon 10 Dec 2026, "I don't really want to get
// pigeon holed into a style"): a share of posts (MIX_SHARES by the owner's "Mix it up" setting) tries a style outside
// the top two and says so ("trying something new"); the owner's approvals, edits and send-backs move the weights
// (learned_json, migration 376, written by ARION when a person decides; LEARNED weights are added here).
// ---------------------------------------------------------------------------

const PERSON_WORDS = Object.freeze({ i: "\"I\" (one person)", we: "\"we\" (the business)", both: "\"I\" or \"we\", whichever fits the post" });
const CAL_STYLE_KEYS = Object.freeze(["A", "B", "C", "D", "E"]);
/** The ranked sets a draft can pick from (calibration.CHANNELS). */
const CAL_CHANNELS = Object.freeze(["social", "blog", "socialPicture", "socialDesign", "blogPicture", "blogDesign"]);
/** "Mix it up more / less": the share of drafts that try a style outside the top two (about 15-20% by default). */
const MIX_SHARES = Object.freeze({ less: 0.08, normal: 0.17, more: 0.3 });
/** The words the owner sees on a draft that tries a style outside the top two. */
const TRYING_NEW = "Trying something new";

/** One ranked list ({ order: [...] }) as style cards with weights; empty when nothing was ranked. PURE. */
function rankedCards(part) {
  const order = part && Array.isArray(part.order) ? part.order : [];
  if (!order.some((o) => o && o.n > 0)) return [];
  return order
    .filter((o) => o && CAL_STYLE_KEYS.includes(o.key) && Number(o.weight) > 0)
    .map((o) => ({ key: o.key, name: str(o.name, 80), what: str(o.what, 300), weight: Number(o.weight), low: !!o.low, ...(o.design ? { design: str(o.design, 20) } : {}) }))
    .filter((o) => o.name);
}

/**
 * The calibration as the writing prompts use it, from the stored state (JSON text or object), or null when there is
 * nothing. A re-run with nothing ranked yet keeps using the previous run's result. PURE.
 * The learned moves (approvals, edits, send-backs) ride in as state.learnedLive (ARION reads learned_json beside
 * state_json) and count only for the run they were learned on.
 * @returns {null | { interview, social, blog, pictureSocial, designSocial, pictureBlog, designBlog, visualSocial,
 *   visualBlog, mix, learned, avoidNotes, skippedTopics, provisionalVisuals }}
 */
function calibrationOf(input) {
  if (input && input._calibration === true) return input;
  const st = parseJson(input);
  if (!st || typeof st !== "object") return null;
  const ivRaw = st.interview && typeof st.interview === "object" ? st.interview : {};
  const interview = {
    across: list(ivRaw.across, 3, 40),
    avoid: list(ivRaw.avoid, 30, 80),
    person: ["i", "we", "both"].includes(ivRaw.person) ? ivRaw.person : null,
    bring: (Array.isArray(ivRaw.bring) ? ivRaw.bring : [])
      .map((b) => ({ text: str(b && b.text, 300), social: !(b && b.social === false) }))
      .filter((b) => b.text).slice(0, 10),
    who: str(ivRaw.who, 600),
    ask: ASK_FOR_WORK.includes(ivRaw.ask) ? ivRaw.ask : null,
  };
  const pick = (r) => (r && typeof r === "object" ? r : {});
  let res = pick(st.result);
  const any = (r) => [...CAL_CHANNELS, "socialVisual", "blogVisual"].some((k) => rankedCards(r[k]).length);
  let runId = st.runId || null;
  if (!any(res) && st.previous && any(pick(st.previous.result))) { res = pick(st.previous.result); runId = null; }
  const lr = parseJson(st.learnedLive);
  const learned = {};
  if (lr && typeof lr === "object" && runId && lr.runId === runId) {
    for (const ch of CAL_CHANNELS) {
      const m = lr[ch] && typeof lr[ch] === "object" ? lr[ch] : {};
      const one = {};
      for (const k of CAL_STYLE_KEYS) if (Number.isFinite(Number(m[k])) && Number(m[k]) !== 0) one[k] = Number(m[k]);
      if (Object.keys(one).length) learned[ch] = one;
    }
  }
  // The first look rounds (one question) read as the picture order until the two questions are ranked.
  const pictureSocial = rankedCards(res.socialPicture).length ? rankedCards(res.socialPicture) : rankedCards(res.socialVisual);
  const pictureBlog = rankedCards(res.blogPicture).length ? rankedCards(res.blogPicture) : rankedCards(res.blogVisual);
  return {
    _calibration: true,
    // The run the order came from (null when drafts use the previous run's result): a draft's pick names it, so what
    // the owner does with the draft teaches only that run.
    runId,
    interview,
    social: rankedCards(res.social),
    blog: rankedCards(res.blog),
    pictureSocial,
    designSocial: rankedCards(res.socialDesign),
    pictureBlog,
    designBlog: rankedCards(res.blogDesign),
    // Older readers: the picture order is "the looks".
    visualSocial: pictureSocial,
    visualBlog: pictureBlog,
    mix: ["less", "normal", "more"].includes(st.mix) ? st.mix : (["less", "normal", "more"].includes(res.mix) ? res.mix : "normal"),
    learned,
    avoidNotes: list(res.avoidNotes, 12, 300),
    skippedTopics: list(res.skippedTopics, 12, 200),
    provisionalVisuals: res.provisionalVisuals !== false,
  };
}

/** The cards a channel picks from (blog falls back to social when blog was not ranked). PURE. */
function cardsFor(cal, channel) {
  const or = (a, b) => (a && a.length ? a : b || []);
  switch (channel) {
    case "blog": return or(cal.blog, cal.social);
    case "socialPicture": return or(cal.pictureSocial, []);
    case "socialDesign": return or(cal.designSocial, []);
    case "blogPicture": return or(cal.pictureBlog, cal.pictureSocial);
    case "blogDesign": return or(cal.designBlog, cal.designSocial);
    default: return cal.social || [];
  }
}

/**
 * The style for one draft (a text style, a picture type or a design), picked by the owner's weights plus what they
 * taught IDA since (approvals, edits, send-backs). Most drafts lean to the favourites; a share of them (MIX_SHARES by
 * the owner's "Mix it up" setting) tries one outside the top two and is marked `exploring` ("Trying something new"),
 * so no business is pigeonholed. The style used last on the channel is left out when there is another. null when
 * nothing was ranked. Most drafts (1 - share) pick within the top two by weight; the rest pick by weight among the
 * others. `random` is the test's seam: its first draw decides a try (a draw at or above 1 - share), its second picks
 * by weight inside the group (0 = the heaviest first). PURE.
 * @returns {null | { key, name, what, weight, low, exploring: boolean, channel }}
 */
function pickStyle(profile, channel, { random = Math.random, lastStyleKey = null } = {}) {
  const cal = profile && profile.calibration;
  if (!cal) return null;
  const ch = CAL_CHANNELS.includes(channel) ? channel : "social";
  // The moves are read from the channel the pick is saved under (learnFromDecision writes learned[channel]): a blog that
  // falls back to the social cards still learns from blog decisions (Gate E 12 Dec 2026: it read learned.social).
  const moves = (cal.learned && cal.learned[ch]) || {};
  const all = cardsFor(cal, ch).map((c) => ({ ...c, weight: Math.max(1, c.weight + (Number(moves[c.key]) || 0)) }));
  if (!all.length) return null;
  const draw = () => Math.min(Math.max(Number(random()) || 0, 0), 0.999999);
  const byWeight = all.slice().sort((a, b) => b.weight - a.weight);
  const top = byWeight.slice(0, 2);
  const others = byWeight.slice(2);
  const share = MIX_SHARES[cal.mix] ?? MIX_SHARES.normal;
  const exploring = others.length > 0 && draw() >= 1 - share;
  let group = exploring ? others : top;
  if (lastStyleKey && group.length > 1) group = group.filter((c) => c.key !== lastStyleKey);
  const total = group.reduce((t, c) => t + c.weight, 0);
  let r = draw() * total;
  for (const c of group) {
    if (r < c.weight) return { ...c, exploring, channel: ch };
    r -= c.weight;
  }
  return { ...group[group.length - 1], exploring, channel: ch };
}

/**
 * One post's look: its picture type and its design, each picked like a style (so a share of posts try something new),
 * for whatever makes the social visual ("social") or the featured image ("blog"). null when nothing was ranked. PURE.
 */
function visualPickOf(profile, channel = "social", { random = Math.random } = {}) {
  const blog = channel === "blog";
  const picture = pickStyle(profile, blog ? "blogPicture" : "socialPicture", { random });
  const design = pickStyle(profile, blog ? "blogDesign" : "socialDesign", { random });
  if (!picture && !design) return null;
  return { picture, design, exploring: !!((picture && picture.exploring) || (design && design.exploring)) };
}

/** One post's chosen look as a line for the visual or image prompt; null with no pick. PURE. */
function visualPickLine(pick) {
  if (!pick) return null;
  const parts = [];
  if (pick.design) parts.push(`design: ${pick.design.name}${pick.design.what ? ` (${pick.design.what})` : ""}`);
  if (pick.picture) parts.push(`picture: ${pick.picture.name}${pick.picture.what ? ` (${pick.picture.what})` : ""}`);
  if (!parts.length) return null;
  return `this post's look, picked from the owner's ranking (the post's own subject and the owner's real photos still come first): ${parts.join("; ")}. ${VISUAL_DESIGN_RULE}`;
}

/**
 * What the owner did with a draft, as a move on its weights: "approved" (as written), "edited" (approved after
 * changes) or "rejected". Capped, per run (a re-run starts again). PURE.
 */
const LEARN_STEPS = Object.freeze({ approved: 3, edited: 1, rejected: -3 });
const LEARN_CAP = Object.freeze({ min: -20, max: 30 });
function learnedAfter(learned, { runId = null, channel, key, outcome } = {}) {
  const base = learned && typeof learned === "object" && (!runId || learned.runId === runId) ? learned : { runId };
  if (!CAL_CHANNELS.includes(channel) || !CAL_STYLE_KEYS.includes(key) || !(outcome in LEARN_STEPS)) return base;
  const ch = { ...(base[channel] || {}) };
  ch[key] = Math.max(LEARN_CAP.min, Math.min(LEARN_CAP.max, (Number(ch[key]) || 0) + LEARN_STEPS[outcome]));
  return { ...base, runId: runId || base.runId || null, [channel]: ch };
}

/** Section 4 of the voice block: the chosen style. PURE. */
function styleBlockLines(style) {
  if (!style || !style.name) return [];
  return [
    "4. THE CHOSEN STYLE FOR THIS DRAFT (picked from the owner's own ranking of sample posts; write this draft in it, inside every part above):",
    `${style.name}${style.what ? `: ${style.what}` : ""}`,
  ];
}

/**
 * The owner's ranked looks as one preference line for whatever makes the visual ("social") or the featured image
 * ("blog"); null when no look was ranked. Never a rule: the post's own subject and the owner's real photos come first. PURE.
 */
/**
 * How every visual IDA makes should look (Brandon, 10 Dec 2026: "for the visual pieces we want sleek modern designs,
 * infographic style"; on drawn looks: "They look very cheap and clip arty").
 */
const VISUAL_DESIGN_RULE = "Sleek modern infographic style: a clean designed frame, a clear headline, one strong visual idea, "
  + "data or diagram elements where they fit, generous white space. Never clip art; a full-bleed photo only under a designed overlay, never words put on a stock photo.";

function visualPreferenceLine(profile, channel = "social") {
  const cal = profile && profile.calibration ? profile.calibration : calibrationOf(profile);
  if (!cal) return null;
  const blog = channel === "blog";
  const pictures = cardsFor(cal, blog ? "blogPicture" : "socialPicture");
  const designs = cardsFor(cal, blog ? "blogDesign" : "socialDesign");
  if (!pictures.length && !designs.length) return null;
  const listOf = (cards) => cards.map((c, i) => `${i + 1} ${c.name}${c.what ? ` (${c.what})` : ""}`).join("; ");
  const parts = [];
  if (pictures.length) parts.push(`picture types, most liked first: ${listOf(pictures)}`);
  if (designs.length) parts.push(`designs, most liked first: ${listOf(designs)}`);
  return "the owner's preferred looks (a preference, not a rule: the post's own subject and the owner's real photos "
    + "come first; a chart only from a real number; vary them, never one look every time): " + parts.join(". ") + ". " + VISUAL_DESIGN_RULE;
}

export {
  VISUAL_DESIGN_RULE,
  ASK_FOR_WORK, DEFAULT_ASK_FOR_WORK, askForWorkOf, askForWorkRule, PRECEDENCE, VOICE_GUARDRAILS, EXAMPLES_RULE,
  voiceProfileOf, avoidWordsOf, sliderWords, voiceBlockLines,
  SOCIAL_MAX_LINES, SOCIAL_MAX_CAPTION_SENTENCES, SOCIAL_MAX_CAPTION_WORDS, LINKEDIN_MIN_CHARS, LINKEDIN_MAX_CHARS,
  LINKEDIN_FLAG_UNDER_CHARS,
  SOCIAL_PLATFORMS, SOCIAL_FORMATS, socialFormatOf, socialShapeLines, sentenceCount, wordCount, socialLengthFlags,
  SALES_TONE_PATTERNS, textOf, echoFlags, voiceCheck,
  JUDGE_KINDS, JUDGE_MAX_TOKENS, factSourcesOf, judgePrompt, parseJudge, judgeFlags, makeJudge,
  voiceRewriteInstruction, hasLinkedinPost, voiceFlagsNote, withVoiceCheck,
  PERSON_WORDS, CAL_STYLE_KEYS, CAL_CHANNELS, MIX_SHARES, TRYING_NEW, LEARN_STEPS, LEARN_CAP,
  calibrationOf, cardsFor, pickStyle, visualPickOf, visualPickLine, learnedAfter, styleBlockLines, visualPreferenceLine,
};
