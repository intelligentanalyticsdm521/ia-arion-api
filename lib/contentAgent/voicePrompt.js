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
export default { seriesOf, voiceExampleLines, cutOwnerSection, splitReviewNotes, REVIEW_NOTES_HEADING };
