// lib/contentAgent/ownerVoice.js
//
// D-AI-INVENTED-FIRST-PERSON (16 Nov 2026). Drafts written "as" the owner
// (IA's Brandon's Take, the co-authored series, Build Your Business, Friday
// posts signed "Brandon") carried memories, opinions and stories the model made
// up, for example the Fri 20 Nov Facebook + Instagram post "I grew up watching
// small shops in this metro open, struggle, and sometimes close". The prompt
// has said "never invent the owner's experiences" since 27 Oct (drafting.js
// rule 9) and the model still did it, so this is a CHECK on the written words,
// not another sentence in the prompt (the guardrails.js principle: a prompt is
// a probability, a check is a guardrail).
//
// The rule, from Brandon's own project instructions ("Never invent my words"):
// anything IDA writes in a person's voice comes only from what that person
// said (their answers, their ask, their note, their project's instructions and
// documents). Every other sentence written in the first person singular (I,
// I'm, I've, me, my, myself) is replaced, run by run, with one clearly marked
// slot, "[Brandon: add your story here]", and the draft waits in Needs you
// flagged. Approve refuses a draft that still holds a slot
// (decisions.js approveOutput), so nothing goes out with a slot in it.
//
// Words inside quotation marks are not the owner speaking and are left alone.
// "We" / "our team" (the business's voice) is never touched.

/** The slot IDA leaves where only the person can tell their own story. */
export function ownerStorySlot(name) {
  const n = String(name || '').trim().replace(/[[\]\n]/g, '').slice(0, 40) || 'Owner';
  return `[${n}: add your story here]`;
}

/** Any unfilled slot, whatever name it carries. */
export const OWNER_STORY_SLOT_RE = /\[[^[\]\n]{1,40}:\s*add your story here\]/i;

/** Does this text still hold an unfilled slot? PURE. */
export function hasOwnerStorySlot(text) {
  return OWNER_STORY_SLOT_RE.test(String(text || ''));
}

/** The words an owner reads when a draft is flagged or an approval is refused. */
export const OWNER_VOICE_WORDS = Object.freeze({
  flagged: (slot) => `IDA does not write your own memories, opinions or stories. Add yours where it says ${slot}, or take that line out, then approve.`,
  refused: (slot) => `This draft still says ${slot}. Write your own words there, or take that line out, then approve.`,
});

/** The rule name stored on the draft's flags. */
export const OWNER_VOICE_RULE = 'owner_story_needed';

// "I" as a word followed by a lowercase word ("I grew", "I'm", "I've watched"),
// never a roman numeral ("Part I", "World War I.") or a capitalised word after.
const FIRST_PERSON_I = /(?<!\b(?:Part|Phase|Chapter|Section|War|Type|Level|Step|Act|Book|Volume|Tier|Stage|Class|Grade)\s)(?:^|(?<=[^A-Za-z0-9]))I(?:['’](?:m|ve|d|ll))?(?=[\s,]+[a-z])/;
const FIRST_PERSON_OTHER = /\b(?:me|my|mine|myself)\b/i;
const QUOTED = /“[^”]*”|"[^"\n]*"/g;
// The reader's own question inside a sentence ("how do I start", "can I pay by
// card", "should I build"): the reader speaking, not the owner. A question word
// needs its helper verb ("how do I"), so "why I started" and "where I think"
// stay the owner's voice.
const READER_ASKS = /\b(?:(?:how|what|where|when|why|who|which)\s+(?:do|can|should|will|would|could|did|does|shall|am|must)|can|could|should|would|will|do|does|did|am|may|must|shall)\s+I\b/gi;

/**
 * Does a sentence speak in the first person singular as the owner? Quotes are
 * left out, and so is the reader's voice: a question (an FAQ heading like "How
 * many procedures do I need before I hire my next employee?") and a reader's
 * question inside a sentence ("..., and how do I start."). PURE.
 */
export function isFirstPersonSingular(sentence) {
  const raw = String(sentence || '').trim();
  if (/\?["”’)\]]*$/.test(raw)) return false;
  const s = raw.replace(QUOTED, ' ').replace(READER_ASKS, ' ');
  return FIRST_PERSON_I.test(s) || FIRST_PERSON_OTHER.test(s);
}

const STOP = new Set(('that this with from have they them their there were what when where which while your yours about after again also because been before being both could does doing during each just more most much only other over same should some such than then these those through under very will would into onto upon here like make made really still even ever every never always often since until many').split(' '));

function contentWords(text) {
  return String(text || '').toLowerCase().replace(/[’']/g, '').match(/[a-z0-9]{4,}/g)?.filter((w) => !STOP.has(w)) || [];
}

/**
 * Is this sentence the owner's own (its words are in what the owner said)?
 * At least 60% of its content words, and at least three of them, appear in the
 * owner's words. A sentence of fewer than three content words counts only when
 * every one of them is in the owner's words. PURE.
 */
export function backedByOwner(sentence, ownerWordSet) {
  if (!ownerWordSet || !ownerWordSet.size) return false;
  const words = contentWords(sentence);
  if (!words.length) return false;
  const hits = words.filter((w) => ownerWordSet.has(w)).length;
  if (words.length < 3) return hits === words.length;
  return hits >= 3 && hits / words.length >= 0.6;
}

/** Split a line into sentences, keeping the spacing so the line can be put back together. PURE. */
function sentencesOf(line) {
  const out = [];
  const re = /[^.!?]+(?:[.!?]+["”’)]*|$)\s*/g;
  let m;
  while ((m = re.exec(line)) !== null) {
    if (!m[0]) break;
    out.push(m[0]);
    if (re.lastIndex >= line.length) break;
  }
  return out.length ? out : [line];
}

/**
 * The owner's own words, as one set of content words, from everything the
 * owner said for this piece. PURE.
 */
export function ownerWordsOf({ ownerAsk = null, plan = null, revision = null, project = null } = {}) {
  const parts = [];
  if (typeof ownerAsk === 'string') parts.push(ownerAsk);
  if (plan && typeof plan === 'object') {
    if (typeof plan.ownerNote === 'string') parts.push(plan.ownerNote);
    for (const q of Array.isArray(plan.questions) ? plan.questions : []) if (q && typeof q.a === 'string') parts.push(q.a);
  }
  if (revision && typeof revision === 'object') {
    if (typeof revision.instruction === 'string') parts.push(revision.instruction);
    for (const t of Array.isArray(revision.turns) ? revision.turns : []) if (t?.from === 'you' && typeof t.text === 'string') parts.push(t.text);
  }
  if (project && typeof project === 'object') {
    if (typeof project.instructions === 'string') parts.push(project.instructions);
    for (const d of Array.isArray(project.documents) ? project.documents : []) if (d && typeof d.text === 'string') parts.push(d.text);
  }
  return new Set(contentWords(parts.join('\n')));
}

/**
 * The first-person sentences in `text` the owner did not say. Each:
 * { sentence, line } (line index). PURE.
 */
export function inventedFirstPerson(text, ownerWordSet = new Set()) {
  const found = [];
  String(text || '').split('\n').forEach((line, i) => {
    if (hasOwnerStorySlot(line)) return;
    for (const s of sentencesOf(line)) {
      if (isFirstPersonSingular(s) && !backedByOwner(s, ownerWordSet)) found.push({ sentence: s.trim(), line: i });
    }
  });
  return found;
}

/**
 * Replace every invented first-person sentence with the slot. Neighbouring
 * invented sentences become ONE slot (a whole made-up paragraph is one slot,
 * not five). A line left empty by the change is the slot alone. PURE.
 * @returns {{ text: string, replaced: string[] }}
 */
export function withStorySlots(text, ownerWordSet, slot) {
  const replaced = [];
  const lines = String(text ?? '').split('\n');
  let lastWasSlot = false;
  const out = [];
  for (const line of lines) {
    if (!line.trim()) { out.push(line); continue; }
    if (hasOwnerStorySlot(line)) { out.push(line); lastWasSlot = true; continue; }
    let built = '';
    let lineHadText = false;
    for (const s of sentencesOf(line)) {
      if (isFirstPersonSingular(s) && !backedByOwner(s, ownerWordSet)) {
        replaced.push(s.trim());
        if (!lastWasSlot) { built += `${built && !/\s$/.test(built) ? ' ' : ''}${slot}${/\s$/.test(s) ? ' ' : ''}`; lastWasSlot = true; }
      } else {
        built += s;
        lineHadText = true;
        lastWasSlot = false;
      }
    }
    if (built.trim()) out.push(built.replace(/\s+$/, ''));
    else if (!lineHadText && !replaced.length) out.push(line);
  }
  return { text: out.join('\n'), replaced };
}

/**
 * The person's name for the slot: one the draft or the Playbook already uses
 * ("Brandon's Take", a sign-off line "- Brandon"), else "Owner". PURE.
 */
export function ownerNameFor({ draft = null, playbook = null } = {}) {
  const sources = [playbook, draft?.title, draft?.body_markdown].filter((s) => typeof s === 'string');
  for (const s of sources) {
    const take = /\b([A-Z][a-z]{1,20})['’]s Take\b/.exec(s);
    if (take) return take[1];
  }
  const body = String(draft?.body_markdown || '');
  const sign = /(?:^|\n)\s*(?:[-–—~]\s*)([A-Z][a-z]{1,20})\s*$/.exec(body.trim());
  if (sign) return sign[1];
  return 'Owner';
}

/** The public text fields of a draft that can speak as the owner. */
export const DRAFT_TEXT_FIELDS = Object.freeze(['body_markdown', 'caption_facebook', 'caption_instagram', 'caption_linkedin']);

/**
 * The check on a fresh draft (drafting.js draftContentUnit): every invented
 * first-person sentence in the body, the captions and the carousel slides
 * becomes the slot. Returns the changed draft, what was replaced and the slot.
 * PURE (the draft passed in is not changed).
 */
export function guardOwnerVoice(draft, { ownerWordSet = new Set(), name = null, playbook = null } = {}) {
  if (!draft || typeof draft !== 'object') return { draft, replaced: [], slot: null };
  const slot = ownerStorySlot(name || ownerNameFor({ draft, playbook }));
  const next = { ...draft };
  const replaced = [];
  for (const f of DRAFT_TEXT_FIELDS) {
    if (typeof next[f] !== 'string' || !next[f]) continue;
    const r = withStorySlots(next[f], ownerWordSet, slot);
    if (r.replaced.length) { next[f] = r.text; replaced.push(...r.replaced); }
  }
  if (Array.isArray(next.slides)) {
    next.slides = next.slides.map((sl) => {
      if (!sl || typeof sl !== 'object') return sl;
      const out = { ...sl };
      for (const k of ['heading', 'body']) {
        if (typeof out[k] !== 'string') continue;
        const r = withStorySlots(out[k], ownerWordSet, slot);
        if (r.replaced.length) { out[k] = r.text; replaced.push(...r.replaced); }
      }
      return out;
    });
  }
  return { draft: replaced.length ? next : draft, replaced, slot };
}

/**
 * The sentences of the owner's own section ("## Brandon's Take") that were not drawn from the owner's answers
 * (D-ARION-TAKE-ADDED-SENTENCES-UNLISTED, dev click run 9 Dec 2026; IA_Brandons_Take_Format_Spec_v1 section 6.2: every
 * sentence not drawn from his answers is listed in the review notes). A sentence is the owner's when most (more than
 * half) of its content words are in ONE answer (or in the owner's notes): words pooled from several answers do not make
 * a new sentence his. Only for a series label ("Brandon's Take", never a Take Day post); a sentence with no content
 * words is left alone. PURE. -> string[] (the sentences as written, trimmed)
 */
export const NOT_YOURS_HEADING = 'Sentences that are mine, not yours:';
export function sentencesNotFromAnswers(markdown, { label = null, answers = [] } = {}) {
  const l = String(label || '').replace(/’/g, "'").trim();
  if (!/\b[A-Z][a-z]{1,20}'s take\b/i.test(l) || /take[- ]?day/i.test(l)) return [];
  const own = (Array.isArray(answers) ? answers : []).map((a) => new Set(contentWords(a))).filter((s) => s.size);
  const lines = String(markdown || '').split('\n');
  const esc = l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const at = lines.findIndex((x) => new RegExp(`^\\s{0,3}#{1,6}\\s*${esc}\\s*$`, 'i').test(x.replace(/’/g, "'")));
  if (at < 0) return [];
  const out = [];
  for (const line of lines.slice(at + 1)) {
    if (/^\s{0,3}#{1,6}\s/.test(line) || /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) break;
    const text = line.replace(/^\s*(?:[-*•>]|\d+[.)])\s*/, '').trim();
    if (!text) continue;
    for (const raw of sentencesOf(text)) {
      const s = raw.trim();
      const words = contentWords(s);
      if (!words.length) continue;
      const his = own.some((set) => words.filter((w) => set.has(w)).length / words.length > 0.5);
      if (!his) out.push(s);
    }
  }
  return out;
}

/** The review-notes lines for them (none when there are none). PURE. */
export function notYoursNote(sentences) {
  const list = (Array.isArray(sentences) ? sentences : []).filter(Boolean);
  return list.length ? [NOT_YOURS_HEADING, ...list.map((s) => `- "${s.replace(/"/g, '\'')}"`)].join('\n') : null;
}

export default {
  ownerStorySlot, OWNER_STORY_SLOT_RE, hasOwnerStorySlot, OWNER_VOICE_WORDS, OWNER_VOICE_RULE,
  isFirstPersonSingular, backedByOwner, ownerWordsOf, inventedFirstPerson, withStorySlots,
  ownerNameFor, DRAFT_TEXT_FIELDS, guardOwnerVoice, sentencesNotFromAnswers, notYoursNote, NOT_YOURS_HEADING,
};
