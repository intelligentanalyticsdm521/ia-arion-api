// lib/seoOwn/keywordResearchData.js - the search volume and difficulty part of
// POST /seo/keywords/research (routes/arion.js), moved here so the order of
// the sources can be tested with stand-ins.
//
// OUR keyword data first (lib/seoKeywordData/research.js: the typed phrase and
// Bing's related phrases in one lookup, the cache answering for thirty days,
// bought only for a site whose switch is on, within its cap). While both
// systems run side by side, a phrase our data has nothing for is answered from
// the earlier source, EXCEPT for a site switched off the old tracker
// (lib/seoOwn/switchOff.js isSwitchedOff; arion.site.seo_se_ranking_off_at,
// migration 085): it is never sent there, and the answer says plainly that we
// have no reading of our own for the phrase yet.
import { isSwitchedOff } from './switchOff.js';

export const NO_OWN_DATA_YET_WORDS = 'We have no search volume or difficulty of our own for this phrase yet.';
export const EARLIER_FAILED_WORDS = 'Search volume and difficulty could not be read just now.';

/**
 * @param {object} p
 * @param {object} p.pool
 * @param {object|null} p.site       the arion.site row, or null (no site named)
 * @param {string} p.phrase
 * @param {string} [p.region]
 * @param {number} [p.limit]
 * @param {Array<{phrase}>} [p.related]  Bing's related phrases
 * @param {object} [p.deps]          { ours(pool, args), earlier(phrase, opts), log }
 * @returns {Promise<{ data, error, source: 'ours'|'earlier'|null, note }>}
 */
export async function keywordDataFor({ pool, site, phrase, region = 'us', limit = 25, related = [], deps = {} }) {
  const log = deps.log || console;
  let paid = { data: null, error: null, source: null, note: null };
  if (site) {
    try {
      const ours = deps.ours || (await import('../seoKeywordData/research.js')).researchFromOurData;
      const got = await ours(pool, { site, phrase, relatedPhrases: (related || []).map((r) => r?.phrase).filter(Boolean) });
      if (got?.data) paid = { data: got.data, error: null, source: 'ours', note: got.notBought?.message || null };
      else paid.note = got?.notBought?.message || null;
    } catch (e) {
      log.warn?.(`[arion/seo/keywords/research] our keyword data failed: ${e.message}`);
    }
  }
  if (paid.data) return paid;
  if (site && isSwitchedOff(site)) return { ...paid, note: paid.note || NO_OWN_DATA_YET_WORDS };
  const earlier = deps.earlier || (await import('../serankingData.js')).researchKeyword;
  try {
    const data = await earlier(phrase, { regionId: region, limit: Math.min(Number(limit) || 25, 100) });
    return { data, error: null, source: 'earlier', note: paid.note };
  } catch (e) {
    log.warn?.(`[arion/seo/keywords/research] earlier source failed: ${e.message}`);
    return { data: null, error: EARLIER_FAILED_WORDS, source: null, note: paid.note };
  }
}

export default { keywordDataFor, NO_OWN_DATA_YET_WORDS, EARLIER_FAILED_WORDS };
