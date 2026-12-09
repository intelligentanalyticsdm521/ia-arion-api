// lib/contentAgent/readingEase.js - how easy a draft is to read (Flesch reading ease),
// and the reading-ease target the role's playbook sets (9 Dec 2026).
//
// Brandon, 9 Dec 2026 (IA, Brandon's Take drafts in Ask IDA): "the article is beyond
// technical and not my branding or voice style". His spec (IA_Brandons_Take_Format_Spec_v1,
// section 9) sets "Reading ease above 60 (Flesch)". The number is the PLAYBOOK's: nothing
// about one business is written here. A playbook that names no reading-ease target gets no
// check (the drafting is exactly as before).
//
// The draft is scored once after it is written. Below the target it is rewritten ONCE with
// that instruction and scored again; the scores go in the draft's review notes. Never a loop.
//
// PURE.

/** Markdown/HTML to the plain words a reader reads (headings, links, lists and marks taken off). */
export function plainWords(text) {
  return String(text || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+.*$/gm, ' ')        // headings are not sentences
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '')
    .replace(/[*_`>|]/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

/** Syllables in one English word (the usual vowel-group count; close enough for a reading-ease score). */
export function syllables(word) {
  let w = String(word || '').toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return 0;
  if (w.length <= 3) return 1;
  w = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  const groups = w.match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups ? groups.length : 1);
}

/**
 * Flesch reading ease of a draft: 206.835 - 1.015 (words / sentences) - 84.6 (syllables / words).
 * Higher is easier; 60 to 70 is plain English. null when there is nothing to score.
 */
export function fleschReadingEase(text) {
  const plain = plainWords(text);
  const words = plain.match(/[A-Za-z][A-Za-z'’-]*/g) || [];
  if (words.length < 20) return null;
  // A sentence ends at . ! ? or a line break (a list item or a short line is its own sentence).
  const sentences = plain.split(/[.!?]+(?=\s|$)|\n+/).map((s) => s.trim()).filter((s) => /[A-Za-z]/.test(s)).length || 1;
  const syl = words.reduce((n, w) => n + syllables(w), 0);
  const score = 206.835 - 1.015 * (words.length / sentences) - 84.6 * (syl / words.length);
  return Math.round(score * 10) / 10;
}

/**
 * The reading-ease target the playbook sets, or null. Reads the owner's own words:
 * "Reading ease above 60 (Flesch)", "Flesch reading ease of at least 60", "Flesch score over 65".
 */
export function readingTargetOf(playbookMd) {
  const t = String(playbookMd || '');
  const m = t.match(/reading[- ]ease\s*(?:score\s*)?(?:\(flesch\)\s*)?(?:of\s*)?(?:above|over|at least|min(?:imum)?|>=?|greater than)\s*(\d{2})\b/i)
    || t.match(/flesch[^.\n|]{0,40}?(?:above|over|at least|min(?:imum)?|>=?|greater than)\s*(\d{2})\b/i);
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 30 && n <= 90 ? n : null;
}

/** The prompt lines that ask for the target (none without one). */
export function readingTargetLines(target) {
  if (!target) return [];
  return [
    '',
    `READING LEVEL (the playbook's rule): Flesch reading ease above ${target}. Short sentences (about 15 words on`,
    'average), everyday words, no jargon: when a technical term is needed, say what it means in plain words the first',
    'time. Write for a curious reader who is not in the field. Your draft is scored after you write it.',
  ];
}

/** The instruction for the one rewrite when a draft scores under the target. */
export function readingRewriteInstruction(score, target) {
  return [
    `YOUR DRAFT SCORED ${score} ON FLESCH READING EASE; THE PLAYBOOK SAYS ABOVE ${target}.`,
    'Rewrite it once so it reads easily: shorter sentences, everyday words, explain or drop jargon. Keep every fact,',
    'name, number, source and heading exactly as they are; add nothing new; change only how it is said.',
  ].join('\n');
}

/** The review-notes line for a draft's score. */
export function readingNote({ first, final, target, rewrote }) {
  if (!target || first == null) return null;
  if (!rewrote) return `Reading ease (Flesch): ${first} (target above ${target}).`;
  return `Reading ease (Flesch): ${first} on the first pass, under the target of ${target}, so it was rewritten once for plain reading: now ${final ?? 'not scored'}${final != null && final <= target ? ' (still under the target: please read it with that in mind)' : ''}.`;
}

export default { plainWords, syllables, fleschReadingEase, readingTargetOf, readingTargetLines, readingRewriteInstruction, readingNote };
