// lib/contentAgent/placeholders.js - a placeholder never reaches an owner (agent output r3, 9 Dec 2026).
//
// Codex opened a planned December post in the plan preview and it ended "[Your answers go here]": the first-draft
// prompt (contentPlan/ownerQuestions.js) used to tell the writer to leave such a line where the owner's part goes. A
// bracketed placeholder is never published words, in a preview, a first draft or a draft that can be approved:
//
//   findPlaceholders   every "[words like this]" span in a text (a markdown link, a footnote number or a reference is not one)
//   stripPlaceholders  the text without them: a line that is only a placeholder goes, an inline one is cut, spaces tidied
//
// Both PURE. The writer's own check (publicWords.findProblems) holds a draft that still has one, and the first draft and the
// plan row read through stripPlaceholders, so a row saved before this shows clean too.

const SPAN = /(?<!!)\[([^\[\]\n]{3,400})\](?!\(|:|\[)/g;

const isPlaceholder = (inner) => /[A-Za-z]{2,}/.test(inner) && !/^\s*\d+\s*$/.test(inner);

/** Every placeholder in `text`: [{ text, index }]. PURE. */
export function findPlaceholders(text) {
  const out = [];
  for (const m of String(text ?? '').matchAll(SPAN)) {
    if (isPlaceholder(m[1])) out.push({ text: m[0], index: m.index });
  }
  return out;
}

/** `text` with every placeholder taken out. PURE. */
export function stripPlaceholders(text) {
  const src = String(text ?? '');
  if (!findPlaceholders(src).length) return src;
  const lines = src.split(/\r?\n/).map((line) => {
    const found = findPlaceholders(line);
    if (!found.length) return line;
    let rest = line;
    for (const f of found) rest = rest.replace(f.text, '');
    // A line that held only the placeholder (maybe with a list or heading mark) goes with it.
    if (!rest.replace(/^[\s>*#\-+•]+|[\s*_\-]+$/g, '').trim()) return null;
    return rest.replace(/[ \t]{2,}/g, ' ').replace(/\s+([,.;:!?])/g, '$1').replace(/[ \t]+$/g, '');
  }).filter((l) => l !== null);
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export default { findPlaceholders, stripPlaceholders };
