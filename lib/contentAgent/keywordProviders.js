// lib/contentAgent/keywordProviders.js
//
// Keyword research as a PLUGGABLE input, not the spine of the agent.
//
// Brandon 2026-08-24: "not everyone will have that [SE Ranking] so we need to
// incorporate RankMath or say make your agent smarter by adding SEO Tools."
//
// The agent's core loop is learn-the-business -> draft -> review -> publish.
// SEO research makes topic selection SHARPER; its absence must never make the
// agent refuse to work. So each provider declares what it actually knows
// (capabilities), qualification adapts to what is knowable, and the rationale
// says honestly what was not known — which is also where the upsell lives.
//
// FOUR TIERS, resolved per tenant:
//
//   ours        volume + KD (ours), no intent our keyword data cache
//               (lib/seoKeywordData, run 3;   (arion.seo_keyword_data): the
//               the data feed, cached 30 d)   seeds and Bing's related phrases,
//                                             bought only for a site whose rank
//                                             checks are switched on, in its cap
//   se_ranking  volume + KD + intent          the earlier tool, while both run
//                                             side by side
//   rankmath    site's own focus keywords     no volume/KD; knows what the site
//               (arion.site_content_item,      already targets, so dedup and
//               captured nightly by the        cannibalisation checks are real,
//               IA plugin snapshot)            and gaps in coverage are visible
//   none        the tenant's candidate table  business context only
//               + caller-supplied seeds
//
// 'auto' resolution order: ours if one of the business's websites has its rank
// checks switched on and the data feed account is set up (and the lookup
// answered something), else se_ranking if the tenant has a working SE Ranking
// setup, else rankmath if the IA plugin has captured focus keywords, else none.
// Detection is by PRESENCE of data, never by absence of an error — the
// dual-key 401 looks exactly like "no SE Ranking" if you probe carelessly,
// which is why auto-resolution reuses the same health probe the F1 path uses.

import sql from 'mssql';
import { getKeywordData, getKeywordSuggestions } from '../serankingData.js';
import { probeDataApi, HEALTH } from './serankingHealth.js';
import { seRankingRetired } from '../seRankingRetired.js';
import { feedConfig } from '../serpFeed.js';
import { getKeywordData as ourKeywordData } from '../seoKeywordData/cache.js';
import { getRelatedKeywords as bingRelated } from '../bingWebmaster.js';

export const PROVIDERS = {
  OURS: 'ours',
  SE_RANKING: 'se_ranking',
  RANKMATH: 'rankmath',
  NONE: 'none',
};

/** What each provider actually knows. Qualification reads this, not the name. */
export const CAPABILITIES = {
  [PROVIDERS.OURS]: { volume: true, kd: true, intent: false, label: 'our keyword data' },
  [PROVIDERS.SE_RANKING]: { volume: true, kd: true, intent: true, label: 'the earlier keyword tool' },
  [PROVIDERS.RANKMATH]: { volume: false, kd: false, intent: false, label: 'RankMath (via IA plugin)' },
  [PROVIDERS.NONE]: { volume: false, kd: false, intent: false, label: 'no SEO tool connected' },
};

export const UPSELL_LINE =
  'Search volume and difficulty were unavailable for this pick. Switch on rank checks '
  + "for the website's SEO plan to make your agent smarter about which topics can actually rank.";

/**
 * Resolve which provider a tenant actually gets.
 *
 * @returns {Promise<{provider: string, detail: string}>}
 */
export async function resolveProvider(pool, tenantId, { configured = 'auto', probe = probeDataApi, env = process.env, skip = [] } = {}) {
  // SE Ranking is retired (lib/seRankingRetired.js): a business whose settings
  // still name it gets the automatic choice below, never an empty SE Ranking run.
  const retiredChoice = configured === PROVIDERS.SE_RANKING && seRankingRetired(env);
  if (configured && configured !== 'auto' && !skip.includes(configured) && !retiredChoice) {
    return { provider: configured, detail: `chosen in the agent's settings` };
  }

  // Ours: a website of this business with its rank checks switched on, and the
  // data feed account set up (the cache answers without a call for 30 days).
  if (!skip.includes(PROVIDERS.OURS) && feedConfig(env).ok) {
    const site = await oursSite(pool, tenantId);
    if (site) return { provider: PROVIDERS.OURS, detail: 'rank checks switched on for this website', site };
  }

  // SE Ranking: a healthy Data API is a positive signal. (Per-tenant SE Ranking
  // project presence is site-level; the platform key is shared, so the probe is
  // the gate that matters for research calls.)
  const p = await probe();
  if (p.verdict === HEALTH.HEALTHY) {
    return { provider: PROVIDERS.SE_RANKING, detail: 'the earlier keyword tool answered' };
  }

  // RankMath: does the IA plugin snapshot hold focus keywords for this tenant?
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .query(`
      SELECT COUNT(*) AS n
        FROM arion.site_content_item
       WHERE tenant_id = @tenantId
         AND focus_keyword IS NOT NULL AND LEN(focus_keyword) > 0
         AND snapshot_date >= DATEADD(DAY, -14, CAST(SYSDATETIMEOFFSET() AS DATE))`);
  if (r.recordset[0].n > 0) {
    return { provider: PROVIDERS.RANKMATH, detail: `${r.recordset[0].n} focus keyword(s) captured in the last 14 days` };
  }

  return { provider: PROVIDERS.NONE, detail: `the earlier keyword tool unavailable (${p.verdict}) and no focus keywords captured from the website's search plugin` };
}

/** The business's website whose rank checks are switched on (the cost goes to it), or null. */
export async function oursSite(pool, tenantId) {
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .query(`
      IF COL_LENGTH('arion.site', 'seo_feed_on') IS NOT NULL AND OBJECT_ID('arion.seo_keyword_data', 'U') IS NOT NULL
        EXEC sp_executesql N'SELECT TOP 1 site_id, tenant_id, domain, seo_addon_tier, seo_feed_on, seo_feed_month_cap_usd,
                                  bing_api_key, bing_connected
                             FROM arion.site
                            WHERE tenant_id = @t AND seo_feed_on = 1
                              AND seo_addon_tier IS NOT NULL AND LEN(LTRIM(RTRIM(seo_addon_tier))) > 0
                            ORDER BY site_id', N'@t uniqueidentifier', @t = @tenantId`);
  return r.recordset?.[0] || null;
}

// ---------------------------------------------------------------------------
// Research functions — one per provider, same shape out
// ---------------------------------------------------------------------------
// All return Array<{keyword, volume?, difficulty?, intent?, source}>. Missing
// numbers stay ABSENT rather than being faked to zero — a fabricated zero would
// trip the volume floor and silently reject everything.

/** SE Ranking: seed expansion + enrichment. The existing full-fat path. */
export async function researchSeRanking({ seeds = [], regionId = 'us', limit = 25 }) {
  const out = [];
  for (const seed of seeds.slice(0, 5)) {
    const rows = await getKeywordSuggestions(seed, regionId, limit);
    out.push(...rows.map((r) => ({ ...r, source: 'se_ranking' })));
  }
  if (out.length === 0 && seeds.length > 0) {
    const rows = await getKeywordData(seeds, regionId);
    out.push(...rows.map((r) => ({ ...r, source: 'se_ranking' })));
  }
  return out;
}

/**
 * Ours: the seeds and Bing's related phrases for the first seeds (free, when
 * the website's Bing key is there), in one keyword data lookup through the
 * cache (lib/seoKeywordData/cache.js; bought only for a switched-on website,
 * in its cap, at most once in 30 days per keyword). Rows without a search
 * count are left out rather than faked.
 */
export async function researchOurs(pool, { site, seeds = [], limit = 25, env = process.env, deps = {} }) {
  const phrases = [...seeds.slice(0, 10)];
  const key = site?.bing_api_key || env.BING_WMT_API_KEY || null;
  if (key && site?.bing_connected) {
    const related = deps.bingRelated || bingRelated;
    for (const seed of seeds.slice(0, 3)) {
      const ideas = await related(key, seed, { limit }).catch(() => null);
      for (const r of ideas || []) phrases.push(r.query);
    }
  }
  const got = await ourKeywordData(pool, { keywords: phrases, site, mayBuy: true, deps: { env, ...deps } });
  return got.rows
    .filter((r) => r.volume != null)
    .sort((a, b) => b.volume - a.volume)
    .slice(0, Math.max(limit, 25))
    .map((r) => ({ keyword: r.keyword, volume: r.volume, difficulty: r.difficulty, cpc: r.cpc, source: 'ours' }));
}

/**
 * RankMath: the site's own focus keywords, read tenant-scoped from the nightly
 * plugin snapshot. Two uses:
 *   coveredKeywords — what the site already targets (feeds dedup/cannibalisation)
 *   candidates      — pages whose focus keyword is thin/underperforming, i.e.
 *                     topics the site has claimed but not served well; plus the
 *                     tenant's own candidate table.
 */
export async function researchRankMath(pool, tenantId, { limit = 25 } = {}) {
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('limit', sql.Int, limit)
    .query(`
      SELECT TOP (@limit) focus_keyword AS keyword,
             MAX(seo_score) AS best_seo_score,
             MAX(word_count) AS best_word_count
        FROM arion.site_content_item
       WHERE tenant_id = @tenantId
         AND focus_keyword IS NOT NULL AND LEN(focus_keyword) > 0
         AND snapshot_date = (SELECT MAX(snapshot_date) FROM arion.site_content_item WHERE tenant_id = @tenantId)
       GROUP BY focus_keyword
       ORDER BY MAX(seo_score) ASC`); // weakest coverage first — those pages need support content
  return r.recordset.map((row) => ({
    keyword: row.keyword,
    source: 'rankmath',
    rm_seo_score: row.best_seo_score,
    rm_word_count: row.best_word_count,
  }));
}

/** None: the tenant's own candidate table plus caller-supplied seeds. */
export async function researchNone(pool, tenantId, { seeds = [], limit = 25 } = {}) {
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('limit', sql.Int, limit)
    .query(`
      SELECT TOP (@limit) keyword, search_volume AS volume,
             keyword_difficulty AS difficulty, intent, source
        FROM arion.content_keyword_candidate
       WHERE tenant_id = @tenantId AND status IN ('candidate','backlog')
       ORDER BY created_at DESC`);
  const table = r.recordset.map((row) => ({ ...row, source: row.source || 'candidate_table' }));
  const seeded = seeds.map((s) => ({ keyword: s, source: 'business_context' }));
  return [...table, ...seeded];
}

/**
 * The single entry the runner calls.
 *
 * @returns {Promise<{provider, capabilities, rows, detail}>}
 */
export async function research(pool, tenantId, {
  configured = 'auto', seeds = [], regionId = 'us', limit = 25, probe = probeDataApi,
} = {}) {
  let { provider, detail, site } = await resolveProvider(pool, tenantId, { configured, probe });
  let rows;
  if (provider === PROVIDERS.OURS) {
    rows = await researchOurs(pool, { site: site || await oursSite(pool, tenantId), seeds, limit }).catch(() => []);
    if (rows.length) return { provider, capabilities: CAPABILITIES[provider], rows, detail };
    // Our data answered nothing (switched off since, the cap, the feed down):
    // the next source down answers, and the rationale says which.
    ({ provider, detail } = await resolveProvider(pool, tenantId, { configured: 'auto', probe, skip: [PROVIDERS.OURS] }));
  }
  const capabilities = CAPABILITIES[provider];

  if (provider === PROVIDERS.SE_RANKING) {
    rows = await researchSeRanking({ seeds, regionId, limit });
  } else if (provider === PROVIDERS.RANKMATH) {
    rows = await researchRankMath(pool, tenantId, { limit });
  } else {
    rows = await researchNone(pool, tenantId, { seeds, limit });
  }
  return { provider, capabilities, rows, detail };
}

export default { PROVIDERS, CAPABILITIES, UPSELL_LINE, resolveProvider, oursSite, researchOurs, researchSeRanking, researchRankMath, researchNone, research };
