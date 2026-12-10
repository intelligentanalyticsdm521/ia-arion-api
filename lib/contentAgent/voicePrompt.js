// lib/contentAgent/voicePrompt.js - the owner's series and its voice-example prompt lines (9 Dec 2026).
// PURE: no imports, so drafting.js can read it with no cycle. The reader is lib/contentPlan/voiceExamples.js.

/** The series a plan label names, when the piece is written as the owner ("Brandon's Take"); else null. PURE. */
export function seriesOf(label) {
  const l = String(label || '').replace(/’/g, "'").trim();
  if (!l || /take[- ]?day/i.test(l)) return null;
  return /\b[A-Z][a-z]{1,20}'s take\b/i.test(l) ? l : null;
}

/** The prompt lines for the examples (none when there are none). PURE. */
export function voiceExampleLines(examples, label = '') {
  const list = Array.isArray(examples) ? examples.filter((e) => e && e.text) : [];
  if (!list.length) return [];
  const name = String(label || 'this series').replace(/’/g, "'");
  const out = [
    '',
    `VOICE EXAMPLES - the owner's own published ${name} posts, newest first. Match their tone, their reading level,`,
    'their sentence length and how plainly they explain things. They are examples of HOW it is written, never a',
    'source: do not copy their sentences, facts or stories, and never write as if a story in them happened again.',
  ];
  list.forEach((e, i) => {
    out.push(`<<<EXAMPLE ${i + 1}: ${e.title || 'untitled'}${e.date ? ` (${e.date})` : ''}`, e.text, `EXAMPLE ${i + 1}>>>`);
  });
  return out;
}

/**
 * A first draft with the owner's own section taken out (9 Dec 2026, Brandon: "It is answering the questions"):
 * the "## <label>" section (to the next H2 or the end) and a horizontal rule left right before it. The first draft
 * is the research part only; the owner's section is written from the owner's answers, never before them. PURE.
 * @returns {{ text: string, cut: boolean }}
 */
export function cutOwnerSection(markdown, label) {
  const series = seriesOf(label);
  const md = String(markdown || '');
  if (!series) return { text: md, cut: false };
  const want = series.toLowerCase();
  const lines = md.split('\n');
  const isOwnerHeading = (l) => {
    const m = /^\s{0,3}#{1,3}\s+(.+?)\s*#*\s*$/.exec(l);
    return !!m && m[1].replace(/[’‘]/g, "'").replace(/[*_]/g, '').trim().toLowerCase() === want;
  };
  const start = lines.findIndex(isOwnerHeading);
  if (start < 0) return { text: md, cut: false };
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^\s{0,3}#{1,2}\s+\S/.test(lines[i])) { end = i; break; }
  }
  // A horizontal rule (and blank lines) right before the section goes with it.
  let from = start;
  while (from > 0 && (/^\s*$/.test(lines[from - 1]) || /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(lines[from - 1]))) from -= 1;
  const kept = [...lines.slice(0, from), ...(end < lines.length ? ['', ...lines.slice(end)] : [])];
  return { text: kept.join('\n').replace(/\n{3,}/g, '\n\n').trim(), cut: true };
}



/** The review-notes heading the drafts carry (IA_Brandons_Take_Format_Spec_v1 section 10: "not part of the post"). */
export const REVIEW_NOTES_HEADING = '**Review notes (not part of the post)**';

/**
 * A draft split into the post and its review notes: a block that starts with a "Review notes" heading line (bold,
 * a heading, or plain), with any rule right before it, is taken off the post. PURE.
 * @returns {{ text: string, notes: string|null }}
 */
export function splitReviewNotes(markdown) {
  const md = String(markdown || '');
  const lines = md.split('\n');
  const at = lines.findIndex((l) => /^\s{0,3}(?:#{1,6}\s*)?[*_]{0,2}\s*review notes\b/i.test(l));
  if (at < 0) return { text: md, notes: null };
  let from = at;
  while (from > 0 && (/^\s*$/.test(lines[from - 1]) || /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(lines[from - 1]))) from -= 1;
  const notes = lines.slice(at + 1).join('\n').trim();
  return { text: lines.slice(0, from).join('\n').trim(), notes: notes || null };
}

/**
 * A series piece's title in the spec's form (IA_Brandons_Take_Format_Spec_v1: "Topic: What the Evidence Actually Shows"),
 * from the plan row's topic ("why cats purr" -> "Why Cats Purr: What the Evidence Actually Shows"). A topic that already
 * has a subtitle keeps only its first part. PURE.
 */
export const SERIES_TITLE_TAIL = 'What the Evidence Actually Shows';
const SMALL_WORDS = new Set(['a', 'an', 'the', 'and', 'or', 'but', 'of', 'to', 'in', 'on', 'for', 'at', 'by', 'vs', 'with', 'from', 'as']);
export function seriesTitle(topic) {
  const head = String(topic || '').replace(/’/g, "'").split(/\s*[:|–—]\s*/)[0].replace(/\s+/g, ' ').replace(/[.?!]+$/, '').trim();
  if (!head) return null;
  const words = head.split(' ').map((w, i) => (/[A-Z]/.test(w) || (i > 0 && SMALL_WORDS.has(w.toLowerCase())) ? w : w.charAt(0).toUpperCase() + w.slice(1)));
  return `${words.join(' ')}: ${SERIES_TITLE_TAIL}`;
}

/**
 * The sources a first draft's research names (D-ARION-TAKE-FINAL-STRIPS-SOURCES, e2e 9 Dec 2026: the final draft dropped
 * all four named studies because none was in SOURCES YOU MAY CITE). Each line of its "## Sources" (or References) list,
 * and what Part 1 names inline: a markdown link, a citation in brackets with a year ("(McComb et al., 2009)"), a
 * university, institute or journal. `lines` are the sources as written; `names` the parts a sentence citing one holds
 * (authors, journal, institution, title), for the source checks. A line that says no source is cited is not a source.
 * PURE. -> { lines: string[], names: string[] }
 */
const SOURCES_HEADING = /^\s{0,3}(?:#{1,6}\s*)?[*_]{0,2}\s*(?:sources|references|works cited|further reading|citations)\s*:?\s*[*_]{0,2}\s*$/i;
const NOT_A_SOURCE = /\b(?:no (?:specific|named|single|particular)\b|not cite|is cited here|general(?:ly)?,? (?:publicly )?available information)/i;
const INLINE_NAMES = [
  /\b(?:University of|Journal of)(?: the)? [A-Z][\p{L}'&-]+(?: (?:of |and |the )?[A-Z][\p{L}'&-]+){0,4}/gu,
  /\b(?:[A-Z][\p{L}'&.-]+ ){1,4}(?:University|Institute|Society|Association|Laboratory|Foundation|College|Extension|Journal|Review)\b/gu,
  /\b[A-Z][\p{L}'-]+ et al\.?/gu,
];
export function firstDraftSources(markdown) {
  const md = splitReviewNotes(markdown).text;
  const rows = md.split('\n');
  const at = rows.findIndex((l) => SOURCES_HEADING.test(l));
  const body = (at < 0 ? rows : rows.slice(0, at)).join('\n');
  const lines = [];
  const names = [];
  const addLine = (x) => { const s = String(x || '').replace(/\s+/g, ' ').trim(); if (s.length >= 4 && !NOT_A_SOURCE.test(s) && !lines.some((y) => y.toLowerCase() === s.toLowerCase())) lines.push(s); };
  const addName = (x) => {
    const s = String(x || '').replace(/^[\s,.;:'"“”‘’-]+|[\s,.;:'"“”‘’-]+$/g, '').replace(/\s+/g, ' ').trim();
    // One short word ("Rice") would let any sentence with it through: a single word needs 5 letters.
    if (s.length >= (/\s/.test(s) ? 4 : 5) && s.length <= 160 && /[A-Z]/.test(s) && /\p{L}{4,}/u.test(s) && !/^et al\.?$/i.test(s) && !names.some((y) => y.toLowerCase() === s.toLowerCase())) names.push(s);
  };
  if (at >= 0) {
    for (const raw of rows.slice(at + 1)) {
      if (/^\s{0,3}#{1,6}\s/.test(raw) || /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(raw)) break;
      const l = raw.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim();
      if (l) addLine(l);
    }
  }
  for (const m of body.matchAll(/\[([^\]]{2,200})\]\((https?:\/\/[^)\s]+)\)/g)) { addLine(`${m[1]} (${m[2]})`); addName(m[1]); addName(m[2]); }
  for (const m of body.matchAll(/\(([^()]{3,200}?\b(?:1[89]\d\d|20\d\d)[a-z]?)\)/g)) if (/[A-Z][\p{L}]{2,}/u.test(m[1])) addLine(m[1]);
  for (const re of INLINE_NAMES) for (const m of body.matchAll(re)) { addLine(m[0]); addName(m[0]); }
  for (const l of lines) {
    addName(l);
    for (const part of l.split(/[()"“”;]|,\s|\.\s|\s[–—-]\s/)) addName(part);
  }
  return { lines: lines.slice(0, 20), names };
}

/** The review note when the first draft's research named no source (D-ARION-TAKE-FINAL-STRIPS-SOURCES). */
export const NO_SOURCES_NOTE = 'No sources were verified. Add them before publishing.';
export default { seriesOf, voiceExampleLines, cutOwnerSection, splitReviewNotes, REVIEW_NOTES_HEADING, seriesTitle, firstDraftSources, NO_SOURCES_NOTE };
