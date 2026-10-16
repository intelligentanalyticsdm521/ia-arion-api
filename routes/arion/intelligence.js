// routes/arion/intelligence.js — ARION Intelligence aggregator endpoint.
//
// Brandon's locked architecture (2026-06-21):
//   Each ARION Intelligence report is SINGLE-SOURCE. No SPARK/OLIVER/GBP
//   blends. Cross-platform intelligence lives in ARGUS.
//
// GET /arion/sites/:siteId/intelligence
//   Returns: { intelligenceScore, intelligenceTier, reports:{...}, ... }
//
// POST /arion/sites/:siteId/intelligence/refresh
//   Force-recalc + cache write. Returns same shape as GET.
//
// Caches via arion.intelligence_cache with a 12-hour TTL. Soft-deleted
// rows (relocated_to IS NOT NULL) are excluded from reads — kept for
// audit trail of the cross-platform → ARGUS relocation.

import { Router } from 'express';
import sql from 'mssql';
import { getServicesPool } from '../../db/servicesPool.js';
import { getSearchConsoleDates } from '../../lib/googleServices.js';
import { siteSearchToken } from '../../lib/gbpTokenAtRest.js';
import { plugin as pluginApi } from '../../lib/pluginClient.js';
import { runAllArionIntelligence, ARION_INTEL_REPORTS } from '../../lib/intelligence/index.js';
import { CACHE_TTL_MS, siteAgeMultiplier } from '../../lib/intelligence/utils.js';
import { readOwnSeoForIntel } from '../../lib/intelligence/ownSeo.js';
import { isSwitchedOff } from '../../lib/seoOwn/switchOff.js';

const router = Router({ mergeParams: true });

// ─── helper: pull the site row scoped to the tenant ─────────────────────
async function getSiteForTenant(pool, tenantId, siteId) {
  const r = await pool.request()
    .input('tenantId', sql.UniqueIdentifier, tenantId)
    .input('siteId', sql.UniqueIdentifier, siteId)
    .query('SELECT * FROM arion.site WHERE tenant_id = @tenantId AND site_id = @siteId');
  return r.recordset[0] || null;
}

// ─── helper: gather all the single-source data the calculators need ─────
async function buildIntelContext({ site, tenantId }) {
  // SE Ranking cost gate (Brandon 2026-08-21): no SE Ranking call for a site
  // without an active paid SEO add-on. A site can still carry a project id
  // from a cancelled add-on; without seo_addon_tier the calculators must see
  // SE Ranking as not connected (they then report the "Add the IA SEO
  // package" data gap instead of spending API calls).
  const hasSeoAddon = !!site?.seo_addon_tier;
  // Once the site is switched off SE Ranking (lib/seoOwn/switchOff.js) the
  // calculators read only our tables: no SE Ranking fallback is left.
  const vendorOn = hasSeoAddon && !isSwitchedOff(site);
  const seRankingProjectId = vendorOn ? (site?.se_ranking_project_id || null) : null;
  const seRankingAuditId = vendorOn ? (site?.se_ranking_audit_id || null) : null;
  const tier = (site?.seo_addon_tier || '').toLowerCase() || 'starter';

  // OUR tables first (SEO without SE Ranking, run 3): our own rank checks
  // (keywords, competitors, readings) and our own crawl. A calculator answers
  // from these when they are there and keeps its SE Ranking read as the
  // fallback until the site's switch-off. Same add-on gate as SE Ranking.
  let ownSeo = { rank: null, audit: null, links: null };
  if (hasSeoAddon && site?.site_id) {
    try {
      const ownPool = await getServicesPool();
      ownSeo = { ...(await readOwnSeoForIntel(ownPool, { tenantId, siteId: site.site_id })), links: null };
      if (ownSeo.rank) {
        try {
          const { readOwnLinkSnapshot } = await import('../../lib/seoOwn/linkSnapshot.js');
          ownSeo.links = await readOwnLinkSnapshot(ownPool, { siteId: site.site_id });
        } catch (err) {
          console.error('[intelligence/buildIntelContext:own-links]', err?.message || err);
        }
      }
    } catch (err) {
      console.error('[intelligence/buildIntelContext:own-seo]', err?.message || err);
    }
  }

  // GSC dates — only fetched when the site has a GSC oauth refresh token
  // available. Returns array of { date, clicks, impressions, ctr, position }
  // over the last 90 days. Each calculator individually handles missing
  // data, so a null is safe.
  //
  // 2026-06-22 — Prefer site.gsc_oauth_token_ref (the GSC-specific column);
  // fall back to gbp_oauth_token_ref for legacy tenants where the same
  // refresh token was issued for both scopes during GBP-first onboarding.
  // Prefer site.gsc_site_url (the canonical form Google requires, with
  // protocol + trailing slash) over a domain-derived URL.
  let gscDates = [];
  try {
    const refreshToken = siteSearchToken(site);
    const siteUrl = site?.gsc_site_url || (site?.domain ? 'https://' + site.domain : null);
    if (refreshToken && siteUrl) {
      const gscRows = await getSearchConsoleDates(refreshToken, siteUrl, 90).catch((err) => {
        console.error('[intelligence/buildIntelContext:gsc-fetch]', err?.message || err);
        return [];
      });
      gscDates = Array.isArray(gscRows) ? gscRows : [];
    }
  } catch (err) {
    console.error('[intelligence/buildIntelContext:gsc]', err?.message || err);
    gscDates = [];
  }

  // Plugin SEO aggregate — only when the IA Plugin is reachable.
  let pluginSeoAgg = null;
  let totalPages = null;
  try {
    if (site?.domain) {
      const seo = await pluginApi.contentSeoAgg(site).catch((err) => {
        console.error('[intelligence/buildIntelContext:plugin-fetch]', err?.message || err);
        return null;
      });
      if (seo?.ok && seo.data) {
        pluginSeoAgg = seo.data;
        totalPages = Number(seo.data?.summary?.totalPosts || seo.data?.totals?.posts || 0) || null;
      }
    }
  } catch (err) {
    console.error('[intelligence/buildIntelContext:plugin]', err?.message || err);
    pluginSeoAgg = null;
  }

  // PageSpeed snapshots — read from arion.site_pagespeed_snapshot.
  let pageSpeedSnapshots = [];
  try {
    const pool = await getServicesPool();
    const psiRes = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, site.site_id)
      .query(`
        SELECT TOP 60 strategy, performance_score, lcp_ms, inp_ms, cls_score,
                      fcp_ms, tbt_ms, run_date
          FROM arion.site_pagespeed_snapshot
         WHERE tenant_id = @tenantId AND site_id = @siteId
         ORDER BY run_date DESC, snapshot_id DESC
      `);
    pageSpeedSnapshots = psiRes.recordset || [];
  } catch (err) {
    console.error('[intelligence/buildIntelContext:psi-query]', err?.message || err);
    pageSpeedSnapshots = [];
  }

  // F-Onb-D7: site-age dampener. Fresh sites (<=7d) score at 0.5x; sites
  // 30d+ score at 1.0x; linear ramp between. Applied by calculators via
  // applyAgeMultiplier() before clamp/tier derivation.
  const ageMultiplier = siteAgeMultiplier(site?.created_at);
  const siteAgeDays = site?.created_at
    ? Math.floor((Date.now() - new Date(site.created_at).getTime()) / (86400 * 1000))
    : null;

  return {
    tier,
    tenantId,
    seRankingProjectId,
    seRankingAuditId,
    ownSeo,
    gscDates,
    pluginSeoAgg,
    totalPages,
    pageSpeedSnapshots,
    siteAgeMultiplier: ageMultiplier,
    meta: { siteAgeDays },
    // 2026-06-22 — Readiness fingerprint so cache payloads + downstream
    // diagnostics know which sources were actually available at compute time.
    dataSources: {
      gscDays: Array.isArray(gscDates) ? gscDates.length : 0,
      pluginAgg: pluginSeoAgg != null,
      psiSnapshots: Array.isArray(pageSpeedSnapshots) ? pageSpeedSnapshots.length : 0,
      seRankingProject: seRankingProjectId || null,
      seRankingAudit: seRankingAuditId || null,
      ownRankChecks: !!ownSeo.rank,
      ownSiteAudit: ownSeo.audit ? ownSeo.audit.runId : null,
    },
  };
}

// ─── helper: write a calculator result into arion.intelligence_cache ────
async function writeCache(pool, { tenantId, siteId, reportKey, payload }) {
  const score = Number.isFinite(payload?.score) ? payload.score : null;
  const tier = payload?.tier || null;
  const payloadJson = JSON.stringify(payload || {});
  // 2026-06-22 — Short TTL (1 hour) for insufficient_data payloads so a
  // transient API outage or missing-data condition can self-heal on the
  // next read instead of being pinned at "no data" for 12 hours.
  const ttlMs = payload?.state === 'insufficient_data' ? 60 * 60 * 1000 : CACHE_TTL_MS;
  const expiresAt = new Date(Date.now() + ttlMs);
  try {
    await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .input('reportKey', sql.NVarChar(40), reportKey)
      .input('score', sql.Int, score)
      .input('tierGrade', sql.NVarChar(2), tier)
      .input('payloadJson', sql.NVarChar(sql.MAX), payloadJson)
      .input('expiresAt', sql.DateTime2, expiresAt)
      .query(`
        MERGE arion.intelligence_cache AS tgt
        USING (SELECT @tenantId AS tenant_id, @siteId AS site_id, @reportKey AS report_key) AS src
          ON tgt.tenant_id = src.tenant_id AND tgt.site_id = src.site_id AND tgt.report_key = src.report_key
        WHEN MATCHED THEN UPDATE SET
          score = @score,
          tier_grade = @tierGrade,
          payload_json = @payloadJson,
          last_calculated_at = SYSUTCDATETIME(),
          expires_at = @expiresAt,
          relocated_to = NULL,  -- if a fresh write lands, clear any prior relocate flag
          updated_at = SYSUTCDATETIME()
        WHEN NOT MATCHED THEN INSERT
          (tenant_id, site_id, report_key, score, tier_grade, payload_json, last_calculated_at, expires_at)
        VALUES
          (@tenantId, @siteId, @reportKey, @score, @tierGrade, @payloadJson, SYSUTCDATETIME(), @expiresAt);
      `);
  } catch (err) {
    console.error(`[intelligence/cache:write] report=${reportKey} err=${err.message}`);
  }
}

// ─── helper: read all (non-relocated) cached reports for a site ─────────
async function readCache(pool, { tenantId, siteId }) {
  try {
    const r = await pool.request()
      .input('tenantId', sql.UniqueIdentifier, tenantId)
      .input('siteId', sql.UniqueIdentifier, siteId)
      .query(`
        SELECT report_key, score, tier_grade, payload_json, last_calculated_at, expires_at
          FROM arion.intelligence_cache
         WHERE tenant_id = @tenantId AND site_id = @siteId
           AND relocated_to IS NULL
      `);
    const out = {};
    for (const row of r.recordset || []) {
      try {
        out[row.report_key] = {
          ...JSON.parse(row.payload_json || '{}'),
          cached: true,
          cached_at: row.last_calculated_at,
          expires_at: row.expires_at,
        };
      } catch (_) {
        // skip bad payload
      }
    }
    return out;
  } catch (err) {
    console.error('[intelligence/cache:read]', err.message);
    return {};
  }
}

// ─── GET /arion/sites/:siteId/intelligence ─────────────────────────────
router.get('/', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.params;
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });

    // Serve cache if all 6 reports are present + non-expired.
    const cached = await readCache(pool, { tenantId, siteId });
    const allFresh = ARION_INTEL_REPORTS.every((k) => {
      const entry = cached[k];
      if (!entry) return false;
      if (!entry.expires_at) return false;
      return new Date(entry.expires_at).getTime() > Date.now();
    });

    if (allFresh) {
      const reports = cached;
      const numericScores = ARION_INTEL_REPORTS
        .map((k) => reports[k]?.score)
        .filter((s) => typeof s === 'number' && Number.isFinite(s));
      const intelligenceScore = numericScores.length > 0
        ? Math.round(numericScores.reduce((s, n) => s + n, 0) / numericScores.length)
        : null;
      const tierGrade = intelligenceScore == null ? null
        : intelligenceScore >= 80 ? 'A'
        : intelligenceScore >= 65 ? 'B'
        : intelligenceScore >= 45 ? 'C' : 'D';
      return res.json({
        data: {
          surface: 'arion',
          reports,
          intelligenceScore,
          intelligenceTier: tierGrade,
          activeReports: numericScores.length,
          totalReports: ARION_INTEL_REPORTS.length,
          tier: (site.seo_addon_tier || '').toLowerCase() || null,
          calculated_at: new Date().toISOString(),
          source: 'cache',
        },
      });
    }

    // Cache miss/stale — recompute, store, return.
    const ctx = await buildIntelContext({ site, tenantId });
    const result = await runAllArionIntelligence(ctx);

    // Fire-and-forget cache writes — don't block the response.
    Promise.all(
      ARION_INTEL_REPORTS.map((key) =>
        writeCache(pool, { tenantId, siteId, reportKey: key, payload: result.reports[key] })
      ),
    ).catch((err) => console.error('[intelligence:cache batch]', err.message));

    return res.json({ data: { ...result, source: 'fresh' } });
  } catch (err) {
    console.error('[arion/intelligence:GET]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

// ─── POST /arion/sites/:siteId/intelligence/refresh ────────────────────
router.post('/refresh', async (req, res) => {
  const tenantId = req.tenant.tenantId;
  const { siteId } = req.params;
  try {
    const pool = await getServicesPool();
    const site = await getSiteForTenant(pool, tenantId, siteId);
    if (!site) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Site not found', status: 404 } });

    const ctx = await buildIntelContext({ site, tenantId });
    const result = await runAllArionIntelligence(ctx);

    // Sync writes — caller wants confirmation.
    for (const key of ARION_INTEL_REPORTS) {
      await writeCache(pool, { tenantId, siteId, reportKey: key, payload: result.reports[key] });
    }

    return res.json({ data: { ...result, source: 'fresh', forced: true } });
  } catch (err) {
    console.error('[arion/intelligence:refresh]', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message, status: 500 } });
  }
});

export default router;
