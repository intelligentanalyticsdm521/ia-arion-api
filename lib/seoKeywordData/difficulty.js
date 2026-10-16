// lib/seoKeywordData/difficulty.js - OUR keyword difficulty, 0 to 100, from
// the keyword data pull (scope section 3, Keyword research: "our own
// difficulty from the pull"). THE ONE PLACE the formula lives; the Keywords
// page prints DIFFICULTY_WORDS from the API. Pure.
//
// THE FORMULA (version kd-1):
//   difficulty = round( 0.60 x competition index
//                     + 0.25 x min(100, 100 x CPC / $15)
//                     + 0.15 x min(100, 100 x log10(1 + searches) / log10(1 + 100,000)) )
// competition index is the feed's 0-100 measure of how many advertisers bid on
// the phrase: a phrase businesses pay for is a phrase websites fight over. A
// high price per click and a large search count add to it. With no
// competition index the difficulty is not guessed: it is null (a dash).

export const DIFFICULTY_FORMULA_VERSION = 'kd-1';
export const DIFFICULTY_LABEL = 'Difficulty (ours)';
export const WEIGHTS = Object.freeze({ competition: 0.6, cpc: 0.25, volume: 0.15 });
export const CPC_CEILING_USD = 15;
export const VOLUME_CEILING = 100000;

export const DIFFICULTY_WORDS = 'Difficulty is our own figure, 0 to 100, from the keyword data: 60% how hard advertisers compete for the phrase (0 to 100), 25% its price per click (a $15 click or more counts as 100), and 15% how often it is searched (100,000 searches a month or more counts as 100). A dash means the keyword data has no competition figure for it yet.';

const clamp100 = (n) => Math.max(0, Math.min(100, n));

/**
 * @param {{ competitionIndex: number|null, cpc: number|null, searchVolume: number|null }} k
 * @returns {number|null}
 */
export function keywordDifficulty({ competitionIndex, cpc, searchVolume } = {}) {
  const ci = Number(competitionIndex);
  if (competitionIndex == null || !Number.isFinite(ci)) return null;
  const c = Number(cpc);
  const v = Number(searchVolume);
  const cpcPart = Number.isFinite(c) && c > 0 ? clamp100((100 * c) / CPC_CEILING_USD) : 0;
  const volPart = Number.isFinite(v) && v > 0 ? clamp100((100 * Math.log10(1 + v)) / Math.log10(1 + VOLUME_CEILING)) : 0;
  return Math.round(clamp100(WEIGHTS.competition * clamp100(ci) + WEIGHTS.cpc * cpcPart + WEIGHTS.volume * volPart));
}

export default { DIFFICULTY_FORMULA_VERSION, DIFFICULTY_LABEL, DIFFICULTY_WORDS, WEIGHTS, CPC_CEILING_USD, VOLUME_CEILING, keywordDifficulty };
