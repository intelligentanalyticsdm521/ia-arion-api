// lib/seoOwn/competitorPageSuggestions.js - Market Monitor's competitor page
// suggestions (GET /seo/market-monitor/suggestions in routes/arion.js), moved
// here so the order of the reads can be tested with stand-ins.
//
// THE COMPETITOR LIST: our tables first (active competitors our own checks
// have read; lib/seoOwn/rankRead.js hasOwnCompetitors, the Competitors page's
// rule); the old rank tracker's project list is the fallback only while the
// site has a project there and is NOT switched off it.
//
// EACH COMPETITOR: its homepage, then (only while the site is not switched off
// the old tracker, and only when its data key is set) the old tracker's top
// pages for that website, then a content hub found on the homepage (a plain
// fetch of the competitor's own website, no vendor).
//
// SWITCHED OFF (lib/seoOwn/switchOff.js isSwitchedOff; arion.site
// .seo_se_ranking_off_at, migration 085): the old tracker is never called, not
// for the list and not for the top pages.
import { isSwitchedOff } from './switchOff.js';
import { seRankingRetired } from '../seRankingRetired.js';

const OLD_TOP_PAGES_URL = 'https://api.seranking.com/v1/domain/overview';

/** May the old tracker be asked anything for this site? */
export function oldTrackerOn(site) {
  return !!(site && site.se_ranking_project_id) && !isSwitchedOff(site);
}

/**
 * @param {object} p
 * @param {object} p.pool
 * @param {object} p.site            the arion.site row
 * @param {string} p.tenantId
 * @param {string} p.siteId
 * @param {object} [p.deps]          { readOurs: { hasOwnCompetitors, readCompetitorList }, oldRaw(method, path), fetchImpl, env, log }
 * @returns {Promise<Array<object>>} the competitor suggestions, unsorted
 */
export async function competitorPageSuggestions({ pool, site, tenantId, siteId, deps = {} }) {
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const env = deps.env || process.env;
  const log = deps.log || console;
  const readOurs = deps.readOurs || await import('./rankRead.js');
  // SE Ranking is retired (lib/seRankingRetired.js): the old tracker is never asked.
  const oldOn = oldTrackerOn(site) && !seRankingRetired(env);

  let competitors = null;
  try {
    if (await readOurs.hasOwnCompetitors(pool, { tenantId, siteId })) {
      competitors = (await readOurs.readCompetitorList(pool, { tenantId, siteId })).map((c) => ({ domain: c.domain }));
    }
  } catch (e) {
    log.warn?.(`[mm/suggestions] our competitor list could not be read${oldOn ? '; the earlier list is used' : ''}: ${e.message}`);
  }

  const out = [];
  try {
    if (!competitors) {
      if (!oldOn) return out;
      const oldRaw = deps.oldRaw || (await import('../seranking.js')).rawRequest;
      const projectId = site.se_ranking_project_id;
      const positionsRaw = await oldRaw('GET', `/sites/${encodeURIComponent(projectId)}/positions`);
      const engineBlocks = Array.isArray(positionsRaw?.data) ? positionsRaw.data : [];
      const firstEngineId = engineBlocks[0]?.site_engine_id;
      const compsRaw = firstEngineId
        ? await oldRaw('GET', `/sites/${encodeURIComponent(projectId)}/competitors?se_id=${encodeURIComponent(firstEngineId)}`)
        : { ok: false };
      competitors = compsRaw?.ok && Array.isArray(compsRaw.data) ? compsRaw.data : [];
    }

    for (const c of competitors) {
      const compDomain = String(c.url || c.domain || '').toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '');
      if (!compDomain) continue;
      const compOrigin = `https://${compDomain}`;
      const perCompetitor = [{
        pageUrl: `${compOrigin}/`,
        pageType: 'competitor',
        competitorDomain: compDomain,
        reason: 'Competitor homepage (baseline)',
        priority: 100,
      }];

      // The old tracker's top pages for the website: only while the site is
      // not switched off it. Endpoint shape varies per plan; a miss is a no-op.
      const dataKey = env.SERANKING_DATA_API_KEY || env.SE_RANKING_DATA_API_KEY;
      if (oldOn && dataKey) {
        try {
          const resp = await fetchImpl(`${OLD_TOP_PAGES_URL}?domain=${encodeURIComponent(compDomain)}`, {
            headers: { Authorization: `Token ${dataKey}` },
          });
          if (resp.ok) {
            const body = await resp.json().catch(() => null);
            const topPages = Array.isArray(body?.top_pages) ? body.top_pages
              : Array.isArray(body?.pages) ? body.pages
                : [];
            for (const tp of topPages.slice(0, 3)) {
              const u = String(tp.url || tp.page || '').trim();
              if (!u || !/^https?:/.test(u)) continue;
              perCompetitor.push({
                pageUrl: u,
                pageType: 'competitor',
                competitorDomain: compDomain,
                reason: `Top traffic page${tp.traffic ? ` (~${tp.traffic} monthly visits)` : ''}`,
                priority: 90 - perCompetitor.length,
              });
            }
          }
        } catch (e) {
          log.warn?.(`[mm/suggestions] top pages could not be read for ${compDomain}: ${e.message}`);
        }
      }

      // A content hub (/blog/, /resources/ ...) found on the competitor's own homepage.
      try {
        const homeResp = await fetchImpl(compOrigin, {
          headers: { 'User-Agent': 'IADM-ARION-Suggestions/1.0' },
          signal: AbortSignal.timeout(8000),
        });
        if (homeResp.ok) {
          const html = await homeResp.text();
          const blogMatch = html.match(/href=["']([^"']*\/(?:blog|resources|insights|news)\/?)["']/i);
          if (blogMatch) {
            let blogHref = blogMatch[1];
            if (blogHref.startsWith('/')) blogHref = compOrigin + blogHref;
            if (!perCompetitor.some((p) => p.pageUrl === blogHref)) {
              perCompetitor.push({
                pageUrl: blogHref,
                pageType: 'competitor',
                competitorDomain: compDomain,
                reason: 'Content hub (change = new content published)',
                priority: 80,
              });
            }
          }
        }
      } catch {
        // a homepage that does not answer in time is skipped
      }

      out.push(...perCompetitor);
    }
  } catch (e) {
    log.warn?.(`[mm/suggestions] competitor lookup failed: ${e.message}`);
  }
  return out;
}

export default { competitorPageSuggestions, oldTrackerOn };
