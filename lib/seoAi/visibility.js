// lib/seoAi/visibility.js — OUR AI visibility score, written in one place
// (scope SCOPE_SEO_TOOLS_WITHOUT_SERANKING_2026-10-09.md sections 3 and 5.5:
// "scores visibility per engine with a formula we publish").
//
// The runner (lib/seoAi/runner.js) scores every answer with answerVisibility()
// and stores it in arion.seo_ai_answer.visibility_score; the AI Search page
// reads VISIBILITY_FORMULA_WORDS from the route and prints them under "How we
// score it". The score is ours and is labelled ours; no other company's score
// is quoted. Change the numbers here and the words change with them.

export const VISIBILITY_FORMULA = Object.freeze({
  version: 'ours-v1',
  /** points when the answer names the business */
  named: 50,
  /** extra points by where the business is named among the businesses the answer names */
  positionBonus: Object.freeze({ 1: 30, 2: 20, 3: 10 }),
  /** points when one of the business's own pages is among the answer's sources */
  cited: 20,
  max: 100,
});

/**
 * Our score for ONE answer, 0 to 100. Pure.
 * @param {{ mentioned: boolean, position: number|null, linked: boolean }} a
 */
export function answerVisibility({ mentioned, position, linked } = {}) {
  const f = VISIBILITY_FORMULA;
  let score = 0;
  if (mentioned) {
    score += f.named;
    const p = Number(position);
    if (Number.isInteger(p) && p > 0 && f.positionBonus[p] != null) score += f.positionBonus[p];
  }
  if (linked) score += f.cited;
  return Math.max(0, Math.min(f.max, score));
}

/** The average of some scores, to one decimal; null when there are none. Pure. */
export function averageVisibility(scores) {
  const nums = (Array.isArray(scores) ? scores : []).map((s) => (s == null ? NaN : Number(s))).filter((n) => Number.isFinite(n));
  if (!nums.length) return null;
  return Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10;
}

/** The formula in plain words, built from the numbers above (shown on the AI Search page). */
export function visibilityFormulaWords() {
  const f = VISIBILITY_FORMULA;
  const b = f.positionBonus;
  return [
    `Each answer starts at 0. It gets ${f.named} points when it names the business.`,
    `It gets ${b[1]} more points when the business is the first business named, ${b[2]} when it is second and ${b[3]} when it is third.`,
    `It gets ${f.cited} points when one of the business's own pages is listed as a source.`,
    `The most an answer can score is ${f.max}.`,
    'An engine\'s score is the average of its answers in the period. The page score is the average of the engines that were checked.',
  ];
}

export const VISIBILITY_FORMULA_WORDS = Object.freeze(visibilityFormulaWords());
export const VISIBILITY_LABEL = 'Our visibility score';
