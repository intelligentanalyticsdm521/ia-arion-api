// lib/seoKeywordData/research.js - SEO > Keywords > Keyword Research from our
// own keyword data (Brandon's decision 8 of 10 and 11 Oct 2026: the route keeps
// its per-tier daily cap and swaps its source to DataForSEO keyword data plus
// Bing's free keyword tool).
//
// The phrase the person typed and Bing's related phrases for it (free, from
// lib/seoOwn/keywordResearchFree.js) go into ONE keyword data lookup (one task
// carries up to 1,000 keywords for $0.06), answered from the cache when it is
// younger than thirty days. The answer has the shape the page has always read
// ({ seed, overview, suggestions, related, longtail, questions }), with our
// difficulty labelled ours.

import { getKeywordData, normKeyword } from './cache.js';
import { DIFFICULTY_LABEL, DIFFICULTY_WORDS, DIFFICULTY_FORMULA_VERSION } from './difficulty.js';

const QUESTION_RE = /^(how|what|why|when|where|who|which|can|do|does|is|are|should|will)\b/i;
export const MAX_RESEARCH_PHRASES = 50;

const toResearchRow = (r) => ({
  keyword: r.keyword,
  volume: r.volume,
  difficulty: r.difficulty,
  cpc: r.cpc,
  competition: r.competition,
});

/** Split phrases into the page's four tabs. Pure. */
export function groupResearch(seed, rows) {
  const seedNorm = normKeyword(seed);
  const seedWords = seedNorm.split(' ').filter(Boolean);
  const others = rows.filter((r) => normKeyword(r.keyword) !== seedNorm)
    .sort((a, b) => (Number(b.volume) || 0) - (Number(a.volume) || 0));
  const hasAll = (k) => { const w = new Set(normKeyword(k).split(' ')); return seedWords.every((x) => w.has(x)); };
  return {
    suggestions: others.filter((r) => hasAll(r.keyword)).map(toResearchRow),
    related: others.filter((r) => !hasAll(r.keyword)).map(toResearchRow),
    longtail: others.filter((r) => normKeyword(r.keyword).split(' ').length >= 4).map(toResearchRow),
    questions: others.filter((r) => QUESTION_RE.test(String(r.keyword).trim())).map(toResearchRow),
  };
}

/**
 * @param {object} pool
 * @param {{ site, phrase, relatedPhrases?: string[], placeKey?, deps? }} args
 * @returns {Promise<{ data: object|null, notBought: { code, message } | null, usd: number }>}
 *   data is null when our keyword data holds nothing for the phrase (the route
 *   then answers from the earlier source while both run side by side).
 */
export async function researchFromOurData(pool, { site, phrase, relatedPhrases = [], placeKey = '', deps = {} }) {
  const phrases = [...new Map([phrase, ...relatedPhrases].map((p) => [normKeyword(p), String(p).trim()])).values()]
    .filter(Boolean).slice(0, MAX_RESEARCH_PHRASES);
  const got = await getKeywordData(pool, { keywords: phrases, placeKey, site, mayBuy: true, deps });
  const withData = got.rows.filter((r) => r.volume != null || r.cpc != null || r.difficulty != null);
  const seedRow = withData.find((r) => normKeyword(r.keyword) === normKeyword(phrase)) || null;
  if (!withData.length) return { data: null, notBought: got.notBought, usd: got.usd };
  return {
    data: {
      seed: phrase,
      overview: seedRow ? toResearchRow(seedRow) : null,
      ...groupResearch(phrase, withData),
      difficultyLabel: DIFFICULTY_LABEL,
      difficultyFormula: { version: DIFFICULTY_FORMULA_VERSION, words: DIFFICULTY_WORDS },
      fetchedOn: seedRow?.fetchedOn || withData[0].fetchedOn || null,
      dataSource: 'ours',
    },
    notBought: got.notBought,
    usd: got.usd,
  };
}

export default { researchFromOurData, groupResearch, MAX_RESEARCH_PHRASES };
